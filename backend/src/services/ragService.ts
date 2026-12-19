import crypto from 'crypto';
import { getSupabase } from '../config/supabase';
import { SourceCitation } from '../types';
import { EmbeddingService } from './embeddingService';

interface RetrievedChunk {
  chunkId: number;
  content: string;
  similarity: number;
  document: {
    id: number;
    title: string;
    category: string;
    source_name: string | null;
    source_url: string | null;
    processing_status: string;
  };
}

interface ChatTurn {
  role: string;
  content: string;
}

export class RAGService {
  private embedder = new EmbeddingService();
  private baseUrl = 'https://generativelanguage.googleapis.com';

  private get apiKey(): string | undefined {
    return process.env.GEMINI_API_KEY?.trim();
  }

  private get model(): string {
    let model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
    if (model === 'gemini-2.5-flash' || !model) {
      model = 'gemini-3.5-flash-lite';
    }
    return model;
  }

  private get similarityThreshold(): number {
    return parseFloat(process.env.RAG_SIMILARITY_THRESHOLD || '0.15');
  }

  private get topK(): number {
    return parseInt(process.env.RAG_TOP_K || '4', 10);
  }

  async ask(question: string, sessionId?: string | null, userId?: number | null) {
    const cleanQuestion = question.trim();
    if (!cleanQuestion) {
      return {
        success: false,
        answer: 'Please provide a valid question about Ethiopian tourist destinations.',
        sources: [],
        session_id: sessionId || null,
      };
    }

    const activeSessionId = sessionId?.trim() || `sess_${crypto.randomBytes(6).toString('hex')}`;
    const supabase = getSupabase();

    // 0. Handle standalone greetings and conversational small talk without RAG retrieval
    const conversationalReply = this.handleConversationalMessage(cleanQuestion);
    if (conversationalReply) {
      await this.logChatMessages(activeSessionId, cleanQuestion, conversationalReply, [], userId);
      return {
        success: true,
        answer: conversationalReply,
        sources: [],
        session_id: activeSessionId,
      };
    }

    // 1. Fetch recent conversation history
    const chatHistory = await this.getRecentChatHistory(activeSessionId, 6);

    // 2. Check if knowledge base has any completed documents
    const { count: completedDocCount } = await supabase
      .from('documents')
      .select('id', { count: 'exact', head: true })
      .eq('processing_status', 'completed');

    if (!completedDocCount || completedDocCount === 0) {
      const emptyMsg =
        'Your tourism knowledge base is empty. Upload your first tourism document to get started.';
      await this.logChatMessages(activeSessionId, cleanQuestion, emptyMsg, [], userId);
      return {
        success: true,
        answer: emptyMsg,
        sources: [],
        session_id: activeSessionId,
      };
    }

    // 3. Contextualize follow-up question
    const retrievalQuery = await this.reformulateQuestionForRetrieval(cleanQuestion, chatHistory);

    // 4. Generate query embedding
    const questionVector = await this.embedder.generateEmbedding(retrievalQuery, 'RETRIEVAL_QUERY');

    // 5. Retrieve relevant chunks
    const relevantChunks = await this.retrieveRelevantChunks(questionVector);

    if (relevantChunks.length === 0) {
      const fallbackMsg = this.buildNotFoundMessage(retrievalQuery || cleanQuestion);
      await this.logChatMessages(activeSessionId, cleanQuestion, fallbackMsg, [], userId);
      return {
        success: true,
        answer: fallbackMsg,
        sources: [],
        session_id: activeSessionId,
      };
    }

    // 6. Build context & sources
    const contextBlocks: string[] = [];
    let sources: SourceCitation[] = [];
    const seenDocIds = new Set<number>();

    for (const item of relevantChunks) {
      const doc = item.document;
      contextBlocks.push(`--- Document: ${doc.title} (Category: ${doc.category}) ---\n${item.content}`);

      if (!seenDocIds.has(doc.id)) {
        seenDocIds.add(doc.id);
        sources.push({
          document_id: doc.id,
          title: doc.title,
          category: doc.category,
          source_name: doc.source_name,
          source_url: doc.source_url,
          similarity: Math.round(item.similarity * 1000) / 1000,
        });
      }
    }

    const contextText = contextBlocks.join('\n\n');

    // 7. Generate grounded answer
    const answer = await this.generateGroundedAnswer(cleanQuestion, contextText, sources, chatHistory);

    // 8. Suppress source citations when knowledge base lacks sufficient information
    if (this.isInsufficientInformationResponse(answer)) {
      sources = [];
    }

    // 9. Persist chat messages
    await this.logChatMessages(activeSessionId, cleanQuestion, answer, sources, userId);

    return {
      success: true,
      answer,
      sources,
      session_id: activeSessionId,
    };
  }

  private async retrieveRelevantChunks(questionVector: number[]): Promise<RetrievedChunk[]> {
    const supabase = getSupabase();

    // Fetch embeddings joined with chunk and document
    const { data: rows, error } = await supabase
      .from('embeddings')
      .select(`
        embedding,
        chunk:document_chunks!inner (
          id,
          content,
          document:documents!inner (
            id,
            title,
            category,
            source_name,
            source_url,
            processing_status
          )
        )
      `);

    if (error || !rows) {
      console.error('Failed to query embeddings:', error?.message);
      return [];
    }

    const scored: RetrievedChunk[] = [];

    for (const row of rows as unknown as Array<{
      embedding: number[];
      chunk: {
        id: number;
        content: string;
        document: {
          id: number;
          title: string;
          category: string;
          source_name: string | null;
          source_url: string | null;
          processing_status: string;
        };
      };
    }>) {
      if (!row.chunk || !row.chunk.document) continue;
      if (row.chunk.document.processing_status !== 'completed') continue;
      if (!Array.isArray(row.embedding) || row.embedding.length === 0) continue;

      const similarity = this.embedder.cosineSimilarity(questionVector, row.embedding);
      if (similarity >= this.similarityThreshold) {
        scored.push({
          chunkId: row.chunk.id,
          content: row.chunk.content,
          similarity,
          document: row.chunk.document,
        });
      }
    }

    scored.sort((a, b) => b.similarity - a.similarity);
    return scored.slice(0, this.topK);
  }

  private async getRecentChatHistory(sessionId: string, limit = 6): Promise<ChatTurn[]> {
    if (!sessionId) return [];
    const supabase = getSupabase();

    const { data } = await supabase
      .from('chat_messages')
      .select('role, content, created_at')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (!data) return [];
    return data.reverse().map((m) => ({ role: m.role, content: m.content }));
  }

  private async reformulateQuestionForRetrieval(question: string, chatHistory: ChatTurn[]): Promise<string> {
    if (chatHistory.length === 0 || !this.apiKey) {
      return question;
    }

    const historyText = chatHistory
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 300)}`)
      .join('\n');

    const prompt = `You are a search query reformulator for an Ethiopian tourism and travel assistant.
Given the previous conversation turns and the user's latest follow-up question, rewrite the question into a single standalone search query that explicitly mentions the specific destination, hotel, resort, historic church, or entity being discussed.
If the question is already fully standalone, return it as-is.
Return ONLY the standalone search query without any explanation, markdown, or quotation marks.

Conversation History:
${historyText}

Follow-up Question: ${question}
Standalone Query:`;

    const candidates = Array.from(
      new Set([this.model, 'gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-flash-lite-latest'])
    ).filter(Boolean);

    for (const candidateModel of candidates) {
      try {
        const data = await this.callGeminiGenerate(candidateModel, prompt, 0.0, 80, 12_000);
        const rewritten = this.extractCandidateText(data?.candidates?.[0]).trim();
        if (rewritten.length > 3) {
          return rewritten;
        }
      } catch (err: unknown) {
        console.warn(`Query reformulation on ${candidateModel} skipped:`, err instanceof Error ? err.message : err);
      }
    }

    return question;
  }

  private async generateGroundedAnswer(
    question: string,
    context: string,
    sources: SourceCitation[],
    chatHistory: ChatTurn[]
  ): Promise<string> {
    if (!this.apiKey) {
      const titles = sources.map((s) => s.title).join(', ');
      return `Based on your uploaded tourism knowledge base (${titles}):\n\nHere is the relevant excerpt retrieved from your documents:\n\n${context.slice(0, 500)}...\n\n*(Configure GEMINI_API_KEY in backend/.env for AI synthesized responses).*`;
    }

    let historyBlock = '';
    if (chatHistory.length > 0) {
      const lines = chatHistory.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`);
      historyBlock = `CONVERSATION HISTORY (RECENT TURNS):\n=========================================\n${lines.join('\n')}\n=========================================\n\n`;
    }

    const systemPrompt = `You are the Ethiopian Tourist Destination Assistant, a warm, highly knowledgeable, and accurate AI travel guide for Ethiopia.

Your job is to answer user questions about Ethiopian tourist destinations, historic sites, national parks, lakes, cultural events, hotels, resorts, and travel agencies.

CONVERSATIONAL MEMORY & GROUNDING INSTRUCTIONS:
1. You have access to recent CONVERSATION HISTORY. Maintain natural conversational continuity across turns.
2. If the user asks a follow-up question referencing a destination or entity discussed earlier (using pronouns such as "it", "its", "their", "the hotel", "the park", "that place"), resolve the reference using the CONVERSATION HISTORY.
3. Base all factual information (names, locations, addresses, phone numbers, ratings, historical facts) STRICTLY on the RETRIEVED TOURISM DOCUMENTS provided below.
4. Do not invent facts, destinations, or contact details not supported by the context.
5. If the retrieved context does not contain enough information to answer the question, explicitly acknowledge the specific topic, place, or subject the user asked about using this format:
   "I couldn't find sufficient information about <specific topic or place asked> in my current tourism knowledge base. Please try another question or check back after more documents have been added."

CRITICAL FORMATTING RULES (STRICT COMPLIANCE REQUIRED):
- DO NOT use double asterisks "**" anywhere in your response. Never write "**Historical Significance:**", "**Location:**", "**Note:**", or "**Hotel Name**".
- DO NOT nest asterisks like "*   **Title:**".
- To emphasize titles, names, or section headers, write them as clean, capitalized headings on their own line followed by a colon (for example: "Historical Significance:", "Location and Accessibility:", "Contact Information:").
- For lists and key points, use clean single dashes with a space ("- Point 1") or numbered lists ("1.", "2.").
- Write in clean, elegant, readable prose with generous paragraph spacing.
- Provide a warm, welcoming tone reflecting authentic Ethiopian hospitality.`;

    const userPrompt = `${historyBlock}CONTEXT FROM RETRIEVED TOURISM DOCUMENTS:
=========================================
${context}
=========================================

LATEST USER QUESTION:
${question}`;

    const modelsToTry = Array.from(
      new Set([
        this.model,
        'gemini-3.5-flash-lite',
        'gemini-3-flash-preview',
        'gemini-flash-lite-latest',
        'gemini-3.5-flash',
      ])
    ).filter(Boolean);

    let lastError = '';

    for (const candidateModel of modelsToTry) {
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const data = await this.callGeminiGenerate(
            candidateModel,
            `${systemPrompt}\n\n${userPrompt}`,
            0.2,
            4096,
            30_000
          );
          const candidateText = this.extractCandidateText(data?.candidates?.[0]).trim();
          if (candidateText) {
            return this.sanitizeOutputText(candidateText);
          }
        } catch (err: unknown) {
          lastError = err instanceof Error ? err.message : String(err);
          const lower = lastError.toLowerCase();
          const is503 = lastError.includes('503') || lower.includes('high demand');
          const is429 =
            lastError.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota');

          if ((is503 || is429) && attempt < maxAttempts) {
            console.warn(`Gemini 503/429 on ${candidateModel} (attempt ${attempt}/${maxAttempts}), retrying...`);
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          console.warn(`Gemini generation on ${candidateModel} failed: ${lastError}`);
          break;
        }
      }
    }

    console.error(`All Gemini generation models failed: ${lastError}`);
    const sourceTitles = Array.from(new Set(sources.map((s) => s.title))).join(', ') || 'Ethiopian Tourism Documents';
    const cleanExcerpt = this.sanitizeOutputText(context).slice(0, 1000);

    return `Here is the relevant information retrieved directly from your tourism knowledge base (${sourceTitles}):\n\n${cleanExcerpt}...\n\n- Notice: AI synthesis is currently experiencing temporary high demand on Google servers. The above information was retrieved directly from your verified documents.`;
  }

  private async callGeminiGenerate(
    model: string,
    promptText: string,
    temperature: number,
    maxOutputTokens: number,
    timeoutMs: number
  ): Promise<{ candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> }> {
    const url = `${this.baseUrl}/v1beta/models/${model}:generateContent?key=${this.apiKey}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: promptText }] }],
          generationConfig: { temperature, maxOutputTokens },
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errBody = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${errBody}`);
      }

      return (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private extractCandidateText(
    candidate?: { content?: { parts?: Array<{ text?: string; thought?: boolean }> } }
  ): string {
    const parts = candidate?.content?.parts;
    if (!Array.isArray(parts)) return '';

    return parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('');
  }

  private isInsufficientInformationResponse(answer: string): boolean {
    const normalized = answer.trim().toLowerCase();
    const strongPhrases = [
      "couldn't find sufficient information",
      'could not find sufficient information',
      'do not have sufficient information',
      "don't have sufficient information",
      'insufficient information about this topic',
      "couldn't find any information",
      'could not find any information',
      'knowledge base is empty',
    ];

    if (strongPhrases.some((p) => normalized.includes(p))) {
      return true;
    }

    if (normalized.length < 350) {
      const shortPhrases = [
        'not contain enough information',
        'not mentioned in the',
        'no information about',
        'not found in my current',
      ];
      if (shortPhrases.some((p) => normalized.includes(p))) {
        return true;
      }
    }

    return false;
  }

  /**
   * Handle standalone greetings, thanks, farewells, and assistant-capability questions cleanly.
   */
  private handleConversationalMessage(question: string): string | null {
    const normalized = question
      .toLowerCase()
      .replace(/[!?.~,]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (/^(hi|hello|hey|selam|salam|tena yistilign|howdy|greetings|good morning|good afternoon|good evening)(\s+(there|assistant|guide|bot|friend))?$/.test(normalized)) {
      return 'Selam and welcome! I am the Ethiopian Tourist Destination Assistant. How can I help you explore Ethiopia today? Feel free to ask about historic sites like Lalibela or Aksum, national parks, lakes, cultural festivals, hotels, or travel agencies.';
    }

    if (/^(how are you|how are you doing|how is it going|how's it going|what's up|whats up)$/.test(normalized)) {
      return 'I am doing wonderfully, thank you for asking! I am ready to help you discover Ethiopia\'s incredible destinations, wildlife, culture, and hospitality. What would you like to explore today?';
    }

    if (/^(who are you|what are you|what can you do|how can you help|help|help me)$/.test(normalized)) {
      return [
        'I am the Ethiopian Tourist Destination Assistant, your AI travel guide powered by our verified Ethiopian tourism knowledge base.',
        '',
        'You can ask me about:',
        '- UNESCO World Heritage and historic sites (such as Lalibela, Aksum, Gondar, and Harar)',
        '- National parks, wildlife, and nature reserves',
        '- Lakes, waterfalls, mountains, and scenic destinations',
        '- Hotels, resorts, and travel agencies',
        '',
        'What destination or travel topic would you like to learn about?',
      ].join('\n');
    }

    if (/^(thanks|thank you|thank you very much|thanks a lot|thx|ty|appreciate it|ameseginalehu|betam ameseginalehu)$/.test(normalized)) {
      return 'You are very welcome! Let me know anytime if you would like more information about Ethiopian tourist destinations, accommodations, or travel planning.';
    }

    if (/^(bye|goodbye|see you|see you later|good night|take care|ciao)$/.test(normalized)) {
      return 'Goodbye and safe travels! Feel free to return anytime you want to explore more of Ethiopia\'s wonders.';
    }

    return null;
  }

  /**
   * Build a personalized fallback message acknowledging the user's requested topic.
   */
  private buildNotFoundMessage(query: string): string {
    const topic = this.extractTopicPhrase(query);
    const subject = topic ? topic : 'this topic';
    return `I couldn't find sufficient information about ${subject} in my current tourism knowledge base. Please try another question or check back after more documents have been added.`;
  }

  /**
   * Extract a clean topic phrase from a user question for natural acknowledgment.
   */
  private extractTopicPhrase(query: string): string {
    let cleaned = query
      .trim()
      .replace(/[?!.]+$/g, '')
      .replace(/\s+/g, ' ');

    const prefixPatterns = [
      /^(can you |could you |please |kindly )?(tell me|explain|describe|share|give me)( more)?( details| information| info)?( about| on| regarding)?\s+/i,
      /^(what is|what are|where is|where are|who is|when is|how is|how do i|do you know|do you have)( information| info| details)?( about| on)?\s+/i,
      /^(information|info|details|overview)\s+(about|on|of|regarding)\s+/i,
    ];

    for (const pattern of prefixPatterns) {
      cleaned = cleaned.replace(pattern, '').trim();
    }

    cleaned = cleaned.replace(/\s+located$/i, '').trim();

    if (!cleaned || cleaned.length > 100) {
      return '';
    }

    return cleaned;
  }

  private sanitizeOutputText(text: string): string {
    return text
      .replace(/^\s*[*+-]\s+\*\*(.*?)\*\*:?/gm, '- $1:')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/\*\*/g, '')
      .replace(/^\s*\*\s+/gm, '- ')
      .trim();
  }

  private async logChatMessages(
    sessionId: string,
    question: string,
    answer: string,
    sources: SourceCitation[],
    userId?: number | null
  ): Promise<void> {
    if (!sessionId) return;
    const supabase = getSupabase();

    try {
      const { data: existingSession } = await supabase
        .from('chat_sessions')
        .select('id, user_id')
        .eq('session_id', sessionId)
        .maybeSingle();

      if (!existingSession) {
        await supabase.from('chat_sessions').insert({
          session_id: sessionId,
          user_id: userId || null,
          title: question.slice(0, 50),
        });
      } else if (userId && !existingSession.user_id) {
        await supabase
          .from('chat_sessions')
          .update({ user_id: userId, updated_at: new Date().toISOString() })
          .eq('id', existingSession.id);
      } else {
        await supabase
          .from('chat_sessions')
          .update({ updated_at: new Date().toISOString() })
          .eq('id', existingSession.id);
      }

      await supabase.from('chat_messages').insert([
        {
          session_id: sessionId,
          role: 'user',
          content: question,
          sources: null,
        },
        {
          session_id: sessionId,
          role: 'assistant',
          content: answer,
          sources,
        },
      ]);
    } catch (err: unknown) {
      console.warn('Could not persist chat message:', err instanceof Error ? err.message : err);
    }
  }
}

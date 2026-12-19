import crypto from 'crypto';

export class EmbeddingService {
  private baseUrl = 'https://generativelanguage.googleapis.com';

  private get apiKey(): string | undefined {
    return process.env.GEMINI_API_KEY?.trim();
  }

  private get embeddingModel(): string {
    let model = process.env.GEMINI_EMBEDDING_MODEL?.trim() || 'gemini-embedding-001';
    if (model === 'text-embedding-004' || !model) {
      model = 'gemini-embedding-001';
    }
    return model;
  }

  getModelName(): string {
    return this.embeddingModel;
  }

  async generateEmbedding(text: string, taskType = 'RETRIEVAL_DOCUMENT'): Promise<number[]> {
    const cleanText = text.trim();
    if (!cleanText) return [];

    if (!this.apiKey) {
      return this.generateFallbackEmbedding(cleanText);
    }

    const maxRetries = 4;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const vector = await this.callSingleEmbedApi(cleanText, taskType);
        if (vector.length > 0) return vector;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (this.isRateLimitMessage(msg) && attempt < maxRetries) {
          const delayMs = this.cappedDelayMs(msg, attempt);
          await this.sleep(delayMs);
          continue;
        }
        console.warn(`Gemini single embedding failed (attempt ${attempt}): ${msg}`);
        if (attempt === maxRetries) break;
      }
    }

    return this.generateFallbackEmbedding(cleanText);
  }

  async generateBatchEmbeddings(texts: string[], taskType = 'RETRIEVAL_DOCUMENT'): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (!this.apiKey) {
      return texts.map((t) => this.generateFallbackEmbedding(t));
    }

    const results: number[][] = [];
    const batchSize = 50;

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const batchVectors = await this.processBatchWithFallback(batch, taskType);
      results.push(...batchVectors);
    }

    return results;
  }

  private async processBatchWithFallback(batch: string[], taskType: string): Promise<number[][]> {
    const maxRetries = 4;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.callBatchEmbedApi(batch, taskType);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (this.isRateLimitMessage(msg) && attempt < maxRetries) {
          const delayMs = this.cappedDelayMs(msg, attempt);
          await this.sleep(delayMs);
          continue;
        }
        if (attempt === maxRetries) break;
      }
    }

    // Fallback to individual embedding calls
    const results: number[][] = [];
    for (const text of batch) {
      results.push(await this.generateEmbedding(text, taskType));
    }
    return results;
  }

  private async callBatchEmbedApi(texts: string[], taskType: string): Promise<number[][]> {
    const url = `${this.baseUrl}/v1beta/models/${this.embeddingModel}:batchEmbedContents?key=${this.apiKey}`;
    const requests = texts.map((text) => ({
      model: `models/${this.embeddingModel}`,
      content: { parts: [{ text }] },
      taskType,
    }));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${errText}`);
      }

      const data = (await resp.json()) as { embeddings?: { values?: number[] }[] };
      if (!data.embeddings || data.embeddings.length !== texts.length) {
        throw new Error('Unexpected batchEmbedContents response shape');
      }

      return data.embeddings.map((e) => e.values || []);
    } finally {
      clearTimeout(timer);
    }
  }

  private async callSingleEmbedApi(text: string, taskType: string): Promise<number[]> {
    const url = `${this.baseUrl}/v1beta/models/${this.embeddingModel}:embedContent?key=${this.apiKey}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: `models/${this.embeddingModel}`,
          content: { parts: [{ text }] },
          taskType,
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${errText}`);
      }

      const data = (await resp.json()) as { embedding?: { values?: number[] } };
      return data.embedding?.values || [];
    } finally {
      clearTimeout(timer);
    }
  }

  cosineSimilarity(vecA: number[], vecB: number[]): number {
    const len = Math.min(vecA.length, vecB.length);
    if (len === 0) return 0;

    let dot = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < len; i++) {
      const a = vecA[i];
      const b = vecB[i];
      dot += a * b;
      normA += a * a;
      normB += b * b;
    }

    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
  }

  private isRateLimitMessage(msg: string): boolean {
    const lower = msg.toLowerCase();
    return msg.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota');
  }

  private cappedDelayMs(msg: string, attempt: number): number {
    const match = msg.match(/retry\s+in\s+(\d+(?:\.\d+)?)s/i);
    if (match) {
      return Math.min(Math.ceil(parseFloat(match[1]) * 1000) + 1000, 15_000);
    }
    return Math.min(Math.pow(2, attempt) * 1500, 12_000);
  }

  private generateFallbackEmbedding(text: string): number[] {
    const dimensions = 64;
    const vector = new Array<number>(dimensions).fill(0);
    const words = text.toLowerCase().match(/\w+/g) || [];

    for (const word of words) {
      if (word.length < 2) continue;
      const digest = crypto.createHash('md5').update(word).digest();
      const idx = digest.readUInt32BE(0) % dimensions;
      vector[idx] += 1.0;
    }

    const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
    if (norm > 0) {
      return vector.map((v) => v / norm);
    }
    return vector;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

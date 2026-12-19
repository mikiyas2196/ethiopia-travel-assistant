import fs from 'fs';
import path from 'path';
import { getSupabase } from '../config/supabase';
import { DocumentRecord } from '../types';
import { ChunkingService } from './chunkingService';
import { EmbeddingService } from './embeddingService';
import { ExcelExtractionService } from './excelExtractionService';
import { PdfExtractionService } from './pdfExtractionService';

export function resolveStoredFilePath(storedFilePath: string): string {
  const candidates = [
    path.resolve(process.cwd(), 'storage', storedFilePath),
    path.resolve(process.cwd(), 'storage', 'app', 'private', storedFilePath),
    path.resolve(process.cwd(), 'storage', 'app', storedFilePath),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  // Default path for newly stored files
  return candidates[0];
}

export class DocumentProcessingService {
  private pdfExtractor = new PdfExtractionService();
  private excelExtractor = new ExcelExtractionService();
  private chunker = new ChunkingService();
  private embedder = new EmbeddingService();

  async process(documentId: number): Promise<void> {
    const supabase = getSupabase();

    const { data: docData, error: fetchError } = await supabase
      .from('documents')
      .select('*')
      .eq('id', documentId)
      .single();

    if (fetchError || !docData) {
      console.error(`Document ${documentId} not found for processing.`);
      return;
    }

    const doc = docData as DocumentRecord;

    try {
      await supabase
        .from('documents')
        .update({
          processing_status: 'processing',
          processing_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', doc.id);

      const absolutePath = resolveStoredFilePath(doc.stored_file_path);
      if (!fs.existsSync(absolutePath)) {
        throw new Error(`Uploaded file missing at: ${absolutePath}`);
      }

      const fileType = doc.file_type.toLowerCase();
      let extractedText = '';

      if (fileType === 'pdf') {
        extractedText = await this.pdfExtractor.extractText(absolutePath);
      } else if (['xlsx', 'xls', 'csv'].includes(fileType)) {
        extractedText = this.excelExtractor.extractText(absolutePath, fileType);
      } else {
        throw new Error(`Unsupported file format: ${fileType}`);
      }

      await supabase
        .from('documents')
        .update({
          extracted_content: extractedText,
          updated_at: new Date().toISOString(),
        })
        .eq('id', doc.id);

      // Clear previous chunks (cascade removes embeddings)
      await supabase.from('document_chunks').delete().eq('document_id', doc.id);

      const chunksData = this.chunker.chunk(extractedText, {
        document_title: doc.title,
        category: doc.category,
        file_type: doc.file_type,
      });

      if (chunksData.length === 0) {
        throw new Error('Document text could not be segmented into valid chunks.');
      }

      const batchSize = 40;
      const embeddingModel = this.embedder.getModelName();

      for (let i = 0; i < chunksData.length; i += batchSize) {
        const batch = chunksData.slice(i, i + batchSize);
        const contents = batch.map((c) => c.content);
        const vectors = await this.embedder.generateBatchEmbeddings(contents, 'RETRIEVAL_DOCUMENT');

        // Insert chunks and retrieve generated IDs
        const chunkRowsToInsert = batch.map((c) => ({
          document_id: doc.id,
          chunk_index: c.chunk_index,
          content: c.content,
          metadata: c.metadata,
          token_count: c.token_count,
        }));

        const { data: insertedChunks, error: chunkInsertErr } = await supabase
          .from('document_chunks')
          .insert(chunkRowsToInsert)
          .select('id, chunk_index');

        if (chunkInsertErr || !insertedChunks) {
          throw new Error(`Failed to insert chunks: ${chunkInsertErr?.message || 'Unknown error'}`);
        }

        // Map chunk_index -> inserted id
        const idByIndex = new Map<number, number>();
        for (const row of insertedChunks) {
          idByIndex.set(row.chunk_index, row.id);
        }

        const embeddingRowsToInsert = batch
          .map((c, idx) => {
            const chunkId = idByIndex.get(c.chunk_index);
            const vector = vectors[idx] || [];
            if (!chunkId || vector.length === 0) return null;
            return {
              chunk_id: chunkId,
              embedding: vector,
              embedding_model: embeddingModel,
              dimensions: vector.length,
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);

        if (embeddingRowsToInsert.length > 0) {
          const { error: embInsertErr } = await supabase
            .from('embeddings')
            .insert(embeddingRowsToInsert);

          if (embInsertErr) {
            throw new Error(`Failed to insert embeddings: ${embInsertErr.message}`);
          }
        }
      }

      await supabase
        .from('documents')
        .update({
          chunk_count: chunksData.length,
          processing_status: 'completed',
          processing_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', doc.id);

      console.info(`Document ${doc.id} (${doc.title}) processed: ${chunksData.length} chunks.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Document processing failed for ID ${doc.id}: ${msg}`);

      await supabase
        .from('documents')
        .update({
          processing_status: 'failed',
          processing_error: msg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', doc.id);
    }
  }

  async deleteDocument(doc: DocumentRecord): Promise<void> {
    const supabase = getSupabase();

    if (doc.stored_file_path) {
      const absolutePath = resolveStoredFilePath(doc.stored_file_path);
      if (fs.existsSync(absolutePath)) {
        await fs.promises.unlink(absolutePath).catch(() => {});
      }
    }

    await supabase.from('documents').delete().eq('id', doc.id);
  }
}

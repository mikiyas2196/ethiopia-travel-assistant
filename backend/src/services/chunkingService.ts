export interface ChunkResult {
  chunk_index: number;
  content: string;
  metadata: Record<string, unknown>;
  token_count: number;
}

export class ChunkingService {
  private targetChunkSize: number;
  private overlapSize: number;

  constructor(targetChunkSize = 3200, overlapSize = 300) {
    this.targetChunkSize = targetChunkSize;
    this.overlapSize = overlapSize;
  }

  chunk(text: string, baseMetadata: Record<string, unknown> = {}): ChunkResult[] {
    const trimmed = text.trim();
    if (!trimmed) return [];

    if (trimmed.includes('Record 1 |')) {
      return this.chunkRecords(trimmed, baseMetadata);
    }

    const paragraphs = trimmed.split(/\n{2,}/);
    const chunks: ChunkResult[] = [];
    let currentChunk = '';
    let chunkIndex = 0;

    for (const para of paragraphs) {
      const cleanPara = para.trim();
      if (!cleanPara) continue;

      if (cleanPara.length > this.targetChunkSize) {
        if (currentChunk.trim() !== '') {
          chunks.push(this.formatChunk(currentChunk.trim(), chunkIndex++, baseMetadata));
          currentChunk = '';
        }

        const subBlocks = this.splitLongBlock(cleanPara);
        for (const sub of subBlocks) {
          chunks.push(this.formatChunk(sub, chunkIndex++, baseMetadata));
        }
        continue;
      }

      if (currentChunk.length + cleanPara.length + 2 <= this.targetChunkSize) {
        currentChunk += (currentChunk === '' ? '' : '\n\n') + cleanPara;
      } else {
        chunks.push(this.formatChunk(currentChunk.trim(), chunkIndex++, baseMetadata));
        const overlap = this.extractOverlap(currentChunk);
        currentChunk = (overlap ? overlap + '\n\n' : '') + cleanPara;
      }
    }

    if (currentChunk.trim() !== '') {
      chunks.push(this.formatChunk(currentChunk.trim(), chunkIndex, baseMetadata));
    }

    return chunks;
  }

  private chunkRecords(text: string, baseMetadata: Record<string, unknown>): ChunkResult[] {
    const lines = text.split('\n');
    const chunks: ChunkResult[] = [];
    let currentChunk = '';
    let currentHeader = '';
    let chunkIndex = 0;

    for (const line of lines) {
      const cleanLine = line.trim();
      if (!cleanLine) continue;

      if (cleanLine.startsWith('Sheet: ')) {
        currentHeader = cleanLine;
        continue;
      }

      const lineWithContext = currentHeader && !currentChunk ? `${currentHeader}\n${cleanLine}` : cleanLine;

      if (currentChunk.length + lineWithContext.length + 1 <= this.targetChunkSize) {
        currentChunk += (currentChunk === '' ? '' : '\n') + lineWithContext;
      } else {
        chunks.push(this.formatChunk(currentChunk.trim(), chunkIndex++, baseMetadata));
        currentChunk = currentHeader ? `${currentHeader}\n${cleanLine}` : cleanLine;
      }
    }

    if (currentChunk.trim() !== '') {
      chunks.push(this.formatChunk(currentChunk.trim(), chunkIndex, baseMetadata));
    }

    return chunks;
  }

  private splitLongBlock(block: string): string[] {
    const sentences = block.split(/(?<=[.!?])\s+/);
    const subChunks: string[] = [];
    let buffer = '';

    for (const sentence of sentences) {
      if (buffer.length + sentence.length + 1 <= this.targetChunkSize) {
        buffer += (buffer === '' ? '' : ' ') + sentence;
      } else {
        if (buffer !== '') {
          subChunks.push(buffer.trim());
        }

        if (sentence.length > this.targetChunkSize) {
          for (let i = 0; i < sentence.length; i += this.targetChunkSize - this.overlapSize) {
            subChunks.push(sentence.slice(i, i + this.targetChunkSize));
          }
          buffer = '';
        } else {
          buffer = sentence;
        }
      }
    }

    if (buffer.trim() !== '') {
      subChunks.push(buffer.trim());
    }

    return subChunks;
  }

  private extractOverlap(text: string): string {
    if (text.length <= this.overlapSize) return text;
    let slice = text.slice(-this.overlapSize);
    const firstSpace = slice.indexOf(' ');
    if (firstSpace !== -1) {
      slice = slice.slice(firstSpace + 1);
    }
    return slice.trim();
  }

  private formatChunk(content: string, index: number, meta: Record<string, unknown>): ChunkResult {
    return {
      chunk_index: index,
      content,
      metadata: { ...meta, chunk_index: index },
      token_count: Math.ceil(content.length / 4),
    };
  }
}

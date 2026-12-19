import fs from 'fs';
import pdfParse from 'pdf-parse';

export class PdfExtractionService {
  /**
   * Extract readable text from a PDF file.
   */
  async extractText(filePath: string): Promise<string> {
    if (!fs.existsSync(filePath)) {
      throw new Error(`PDF file not found at path: ${filePath}`);
    }

    const buffer = await fs.promises.readFile(filePath);
    const data = await pdfParse(buffer);
    const text = this.cleanText(data.text || '');

    if (!text) {
      throw new Error(
        'No readable text could be extracted from this PDF. It may be a scanned/image-only document requiring OCR.'
      );
    }

    const pageCount = data.numpages || 1;
    const minExpectedChars = Math.min(pageCount * 10, 50);
    if (text.length < minExpectedChars) {
      throw new Error(
        'Insufficient readable text found in PDF. The document appears to be scanned or image-based.'
      );
    }

    return text;
  }

  /**
   * Clean extracted text while preserving paragraph structure.
   */
  private cleanText(text: string): string {
    return text
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
}

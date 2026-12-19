import fs from 'fs';
import * as XLSX from 'xlsx';

export class ExcelExtractionService {
  /**
   * Extract structured readable text from .xlsx, .xls, or .csv files.
   */
  extractText(filePath: string, fileType = 'xlsx'): string {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Spreadsheet file not found at path: ${filePath}`);
    }

    const workbook = XLSX.readFile(filePath, {
      type: 'file',
      codepage: 65001,
    });

    const sheetNames = workbook.SheetNames;
    if (!sheetNames || sheetNames.length === 0) {
      throw new Error('The spreadsheet contains no readable worksheets.');
    }

    const extractedSections: string[] = [];

    for (const sheetName of sheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: false,
      });

      if (!rows || rows.length === 0) continue;

      const rawHeaders = rows[0] || [];
      const headers = rawHeaders.map((h, idx) => {
        const val = String(h ?? '').trim();
        return val !== '' ? val : `Column_${idx + 1}`;
      });

      const sheetLines: string[] = [`Sheet: ${sheetName}`];
      let validRowsCount = 0;

      for (let i = 1; i < rows.length; i++) {
        const row = rows[i] || [];
        const recordParts: string[] = [];

        for (let colIdx = 0; colIdx < headers.length; colIdx++) {
          const val = String(row[colIdx] ?? '').trim();
          if (val !== '') {
            recordParts.push(`${headers[colIdx]}: ${val}`);
          }
        }

        if (recordParts.length > 0) {
          sheetLines.push(`Record ${validRowsCount + 1} | ${recordParts.join(' | ')}`);
          validRowsCount++;
        }
      }

      if (validRowsCount > 0) {
        extractedSections.push(sheetLines.join('\n'));
      }
    }

    const fullText = extractedSections.join('\n\n').trim();
    if (!fullText) {
      throw new Error('The uploaded spreadsheet or CSV file contains no valid data rows.');
    }

    return fullText;
  }

  /**
   * Return structured worksheets (headers & rows) for the in-browser spreadsheet viewer.
   */
  getStructuredData(filePath: string, _fileType = 'xlsx'): {
    sheets: { name: string; headers: string[]; rows: string[][] }[];
  } {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Spreadsheet file not found at path: ${filePath}`);
    }

    const workbook = XLSX.readFile(filePath, {
      type: 'file',
      codepage: 65001,
    });

    const sheets: { name: string; headers: string[]; rows: string[][] }[] = [];

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: false,
      });

      if (!rows || rows.length === 0) continue;

      const headers = (rows[0] || []).map((h, idx) => {
        const val = String(h ?? '').trim();
        return val !== '' ? val : `Column ${idx + 1}`;
      });

      const dataRows: string[][] = [];
      for (let i = 1; i < rows.length; i++) {
        const row = rows[i] || [];
        const formatted = headers.map((_, colIdx) => String(row[colIdx] ?? '').trim());
        if (formatted.some((v) => v !== '')) {
          dataRows.push(formatted);
        }
      }

      sheets.push({
        name: sheetName,
        headers,
        rows: dataRows,
      });
    }

    return { sheets };
  }
}

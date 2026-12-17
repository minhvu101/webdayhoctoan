import JSZip from 'jszip';
import mammoth from 'mammoth';
import ExcelJS from 'exceljs';

export interface ExtractedMatrixDocument {
  structuredText: string;
  multimodalFile?: {
    fileName: string;
    mimeType: string;
    dataBase64: string;
  };
  fileKind: 'docx' | 'xlsx' | 'pdf' | 'image' | 'csv' | 'json' | 'text';
  tableCount: number;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

/**
 * Extracts text from a single Word paragraph XML fragment, preserving both
 * standard <w:t> runs and Office Math <m:t> runs as well as tabs/linebreaks.
 */
function extractWordParagraphText(pXml: string): string {
  // Replace explicit breaks/tabs with spaces
  const withBreaks = pXml
    .replace(/<w:br\b[^>]*\/>/g, ' ')
    .replace(/<w:tab\b[^>]*\/>/g, ' ');
  const parts: string[] = [];
  const tokenRe = /<(?:w:t|m:t)\b[^>]*>([\s\S]*?)<\/(?:w:t|m:t)>/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(withBreaks)) !== null) {
    parts.push(decodeXmlEntities(m[1]));
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Extracts all balanced occurrences of a specific XML tag at the top nesting level
 * (handling nested tables safely without regex backtracking bugs).
 */
function extractTopLevelElements(xml: string, tagNames: string[]): Array<{ tag: string; content: string }> {
  const results: Array<{ tag: string; content: string }> = [];
  const openPattern = new RegExp(`<(${tagNames.join('|')})(?:\\s[^>]*)?>`, 'g');
  let cursor = 0;

  while (cursor < xml.length) {
    openPattern.lastIndex = cursor;
    const match = openPattern.exec(xml);
    if (!match) break;

    const tag = match[1];
    const startIdx = match.index;
    const openEnd = openPattern.lastIndex;

    // Self-closing tag check
    if (xml[openEnd - 2] === '/') {
      cursor = openEnd;
      continue;
    }

    // Walk forward tracking nesting depth of this same tag
    const sameTagRe = new RegExp(`<(\\/?)${tag}(?:\\s[^>]*)?(\\/?)>`, 'g');
    sameTagRe.lastIndex = openEnd;
    let depth = 1;
    let endIdx = xml.length;
    let innerMatch: RegExpExecArray | null;
    while ((innerMatch = sameTagRe.exec(xml)) !== null) {
      const isClose = innerMatch[1] === '/';
      const isSelfClose = innerMatch[2] === '/';
      if (isSelfClose) continue;
      if (isClose) {
        depth--;
        if (depth === 0) {
          endIdx = sameTagRe.lastIndex;
          break;
        }
      } else {
        depth++;
      }
    }

    results.push({ tag, content: xml.slice(startIdx, endIdx) });
    cursor = endIdx;
  }

  return results;
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\|/g, '/').replace(/\r?\n/g, ' ; ').replace(/\s+/g, ' ').trim();
}

/**
 * Parses a Word <w:tbl> into a fully expanded 2D grid resolving BOTH
 * horizontal colspans (<w:gridSpan>) and vertical rowspans (<w:vMerge>)
 * so multi-level headers and vertically merged Chương/Chủ đề cells are
 * explicitly preserved on every single row!
 */
function parseWordTableToMarkdown(tblXml: string, tableNumber: number): string {
  // Strip outer <w:tbl ...> wrapper to find top-level <w:tr> rows
  const firstClose = tblXml.indexOf('>');
  const lastOpen = tblXml.lastIndexOf('</w:tbl>');
  const innerTbl = firstClose >= 0 && lastOpen > firstClose ? tblXml.slice(firstClose + 1, lastOpen) : tblXml;

  const trElements = extractTopLevelElements(innerTbl, ['w:tr']);
  if (trElements.length === 0) return '';

  const grid: string[][] = [];
  // Track active vertical merges per column index
  const activeVMerge: Record<number, string> = {};

  for (const trEl of trElements) {
    const trFirstClose = trEl.content.indexOf('>');
    const trLastOpen = trEl.content.lastIndexOf('</w:tr>');
    const innerTr =
      trFirstClose >= 0 && trLastOpen > trFirstClose
        ? trEl.content.slice(trFirstClose + 1, trLastOpen)
        : trEl.content;

    const tcElements = extractTopLevelElements(innerTr, ['w:tc']);
    const rowCells: string[] = [];
    let colIdx = 0;

    for (const tcEl of tcElements) {
      const tcXml = tcEl.content;
      const tcPrMatch = tcXml.match(/<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/);
      const tcPr = tcPrMatch ? tcPrMatch[1] : '';

      // Horizontal span (<w:gridSpan w:val="N"/>)
      const gridSpanMatch = tcPr.match(/<w:gridSpan\b[^>]*w:val="(\d+)"[^>]*\/?>/);
      const span = gridSpanMatch ? Math.max(1, Math.min(30, parseInt(gridSpanMatch[1], 10))) : 1;

      // Vertical merge (<w:vMerge w:val="restart"/> or <w:vMerge/> / <w:vMerge w:val="continue"/>)
      const vMergeMatch = tcPr.match(/<w:vMerge\b([^>]*)\/?>/);
      const isVMergeRestart = Boolean(vMergeMatch && /w:val="restart"/i.test(vMergeMatch[1]));
      const isVMergeContinue = Boolean(vMergeMatch && !isVMergeRestart);

      // Extract paragraphs inside this cell (ignoring nested table paragraphs separately if any)
      const tcFirstClose = tcXml.indexOf('>');
      const tcLastOpen = tcXml.lastIndexOf('</w:tc>');
      const innerTc =
        tcFirstClose >= 0 && tcLastOpen > tcFirstClose ? tcXml.slice(tcFirstClose + 1, tcLastOpen) : tcXml;
      const cellParagraphs = extractTopLevelElements(innerTc, ['w:p'])
        .map((p) => extractWordParagraphText(p.content))
        .filter((t) => t.length > 0);
      let cellText = escapeMarkdownCell(cellParagraphs.join(' ; '));

      if (isVMergeContinue) {
        // Inherit text from vertically merged parent cell so Chương/Chủ đề is never blank!
        const inherited = activeVMerge[colIdx] || '';
        cellText = cellText || inherited;
      } else if (isVMergeRestart) {
        for (let k = 0; k < span; k++) {
          activeVMerge[colIdx + k] = cellText;
        }
      } else {
        for (let k = 0; k < span; k++) {
          delete activeVMerge[colIdx + k];
        }
      }

      for (let k = 0; k < span; k++) {
        // Repeat short column-group headers across horizontal spans so AI reads exact group membership
        // (e.g., "Nhiều lựa chọn", "Đúng - Sai", "Tự luận"), but do NOT repeat long specification paragraphs
        // across 5-10 columns (prevents massive prompt bloat and Vercel 504 timeouts!).
        rowCells.push(k === 0 ? cellText : cellText && cellText.length <= 42 ? `← ${cellText}` : '');
      }
      colIdx += span;
    }

    if (rowCells.some((c) => c.length > 0)) {
      grid.push(rowCells);
    }
  }

  if (grid.length === 0) return '';

  // Trim completely empty trailing columns across all rows in the table
  let maxCols = 0;
  for (const row of grid) {
    for (let i = row.length - 1; i >= 0; i -= 1) {
      if (row[i] && row[i].length > 0) {
        if (i + 1 > maxCols) maxCols = i + 1;
        break;
      }
    }
  }
  if (maxCols === 0) return '';

  const lines: string[] = [];
  lines.push(`\n=== BẢNG #${tableNumber} (${grid.length} dòng × ${maxCols} cột) ===`);
  grid.forEach((row, rIdx) => {
    const padded = Array.from({ length: maxCols }, (_, i) => row[i] ?? '');
    lines.push(`| Dòng ${rIdx + 1} | ${padded.join(' | ')} |`);
  });
  return lines.join('\n');
}

/**
 * Extracts structured text + fully preserved 2D tables from a Word (.docx) buffer.
 */
async function extractDocxWithTables(buffer: Buffer): Promise<{ text: string; tableCount: number }> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const docFile = zip.file('word/document.xml');
    if (!docFile) {
      throw new Error('Không tìm thấy word/document.xml');
    }
    const xml = await docFile.async('string');
    const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
    const bodyXml = bodyMatch ? bodyMatch[1] : xml;

    const elements = extractTopLevelElements(bodyXml, ['w:p', 'w:tbl']);
    const chunks: string[] = [];
    let tableCount = 0;

    for (const el of elements) {
      if (el.tag === 'w:p') {
        const text = extractWordParagraphText(el.content);
        if (text) chunks.push(text);
      } else if (el.tag === 'w:tbl') {
        tableCount++;
        const mdTable = parseWordTableToMarkdown(el.content, tableCount);
        if (mdTable) chunks.push(mdTable);
      }
    }

    const joined = chunks.join('\n').trim();
    if (joined.length > 30) {
      return { text: joined, tableCount };
    }
  } catch {
    // Fallback to mammoth below
  }

  const raw = await mammoth.extractRawText({ buffer });
  return { text: raw.value || '', tableCount: 0 };
}

function excelCellToString(cell: ExcelJS.Cell): string {
  const effective = cell.isMerged && cell.master ? cell.master : cell;
  const val = effective.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text || '').join('').trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
  }
  return String(val).trim();
}

/**
 * Extracts structured 2D Markdown tables from an Excel (.xlsx) workbook,
 * resolving all merged cells (horizontal & vertical) cleanly.
 */
async function extractXlsxWithTables(buffer: Buffer): Promise<{ text: string; tableCount: number }> {
  const WorkbookCtor =
    ExcelJS?.Workbook ??
    (ExcelJS as unknown as { default?: typeof ExcelJS })?.default?.Workbook;
  const wb = new WorkbookCtor();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const sections: string[] = [];
  let tableCount = 0;

  wb.eachSheet((ws) => {
    const rowCount = ws.rowCount;
    const colCount = Math.min(ws.columnCount || 0, 30);
    if (rowCount === 0 || colCount === 0) return;

    const rows: string[][] = [];
    for (let r = 1; r <= Math.min(rowCount, 250); r++) {
      const row = ws.getRow(r);
      const cells: string[] = [];
      for (let c = 1; c <= colCount; c++) {
        const cell = row.getCell(c);
        const rawText = escapeMarkdownCell(excelCellToString(cell));
        const isHorizontalContinuation =
          cell.isMerged &&
          cell.master &&
          Number(cell.master.col) !== c &&
          Number(cell.master.row) === r;
        cells.push(isHorizontalContinuation && rawText.length > 42 ? '' : rawText);
      }
      if (cells.some((x) => x.length > 0)) {
        rows.push(cells);
      }
    }

    if (rows.length > 0) {
      let maxNonEmptyCol = 0;
      for (const r of rows) {
        for (let i = r.length - 1; i >= 0; i -= 1) {
          if (r[i]) {
            if (i + 1 > maxNonEmptyCol) maxNonEmptyCol = i + 1;
            break;
          }
        }
      }
      if (maxNonEmptyCol === 0) return;
      tableCount++;
      sections.push(`\n=== SHEET "${ws.name}" (${rows.length} dòng × ${maxNonEmptyCol} cột) ===`);
      rows.forEach((r, idx) => {
        sections.push(`| Dòng ${idx + 1} | ${r.slice(0, maxNonEmptyCol).join(' | ')} |`);
      });
    }
  });

  return { text: sections.join('\n').trim(), tableCount };
}

function guessImageMimeType(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

/**
 * Master extractor for uploaded exam matrix files (.docx, .xlsx, .pdf, images, .csv, .txt, .json)
 * or directly pasted matrix text.
 */
export async function extractMatrixDocument(params: {
  fileName?: string;
  contentBase64?: string;
  rawText?: string;
}): Promise<ExtractedMatrixDocument> {
  const fileName = params.fileName || 'matrix.txt';
  const lower = fileName.toLowerCase();

  if (params.rawText && params.rawText.trim().length > 0 && !params.contentBase64) {
    const trimmed = params.rawText.trim();
    const fileKind = trimmed.startsWith('[') || trimmed.startsWith('{') ? 'json' : 'text';
    return {
      structuredText: trimmed,
      fileKind,
      tableCount: 0,
    };
  }

  if (!params.contentBase64) {
    return {
      structuredText: '',
      fileKind: 'text',
      tableCount: 0,
    };
  }

  // Strip optional data URL prefix
  const cleanBase64 = params.contentBase64.includes(',')
    ? params.contentBase64.split(',')[1] || ''
    : params.contentBase64;

  // 1. PDF -> pass multimodally so Gemini sees the exact table layout & merged headers
  if (lower.endsWith('.pdf')) {
    return {
      structuredText: params.rawText?.trim() || '',
      multimodalFile: {
        fileName,
        mimeType: 'application/pdf',
        dataBase64: cleanBase64,
      },
      fileKind: 'pdf',
      tableCount: 1,
    };
  }

  // 2. Images (.png/.jpg/.jpeg/.webp) -> multimodal
  const imgMime = guessImageMimeType(fileName);
  if (imgMime) {
    return {
      structuredText: params.rawText?.trim() || '',
      multimodalFile: {
        fileName,
        mimeType: imgMime,
        dataBase64: cleanBase64,
      },
      fileKind: 'image',
      tableCount: 1,
    };
  }

  const buffer = Buffer.from(cleanBase64, 'base64');

  // 3. Word (.docx) -> XML table parser preserving colspans & rowspans
  if (lower.endsWith('.docx')) {
    const { text, tableCount } = await extractDocxWithTables(buffer);
    return {
      structuredText: text,
      fileKind: 'docx',
      tableCount,
    };
  }

  if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
    throw new Error(
      `Tệp "${fileName}" đang ở định dạng Word cũ (.doc). Thầy/cô vui lòng mở trong Word → Lưu dưới dạng ".docx" hoặc ".pdf" rồi tải lên để hệ thống đọc chính xác 100% bảng ma trận nhé!`
    );
  }

  // 4. Excel (.xlsx) -> ExcelJS sheet & merged-cell table extractor
  if (lower.endsWith('.xlsx')) {
    const { text, tableCount } = await extractXlsxWithTables(buffer);
    return {
      structuredText: text,
      fileKind: 'xlsx',
      tableCount,
    };
  }

  if (lower.endsWith('.xls') && !lower.endsWith('.xlsx')) {
    throw new Error(
      `Tệp "${fileName}" đang ở định dạng Excel cũ (.xls). Thầy/cô vui lòng mở trong Excel → Lưu dưới dạng ".xlsx" rồi tải lên để hệ thống đọc chính xác 100% bảng ma trận nhé!`
    );
  }

  // 5. CSV / JSON / TXT
  const text = buffer.toString('utf-8').trim();
  if (lower.endsWith('.json')) {
    return { structuredText: text, fileKind: 'json', tableCount: 0 };
  }
  if (lower.endsWith('.csv')) {
    return { structuredText: text, fileKind: 'csv', tableCount: 1 };
  }
  return { structuredText: text, fileKind: 'text', tableCount: 0 };
}

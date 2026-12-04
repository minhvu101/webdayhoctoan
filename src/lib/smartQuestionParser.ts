export interface ParsedSingleQuestion {
  didSplit: boolean;
  content: string;
  options: [string, string, string, string];
  correctIndex: number | null;
  explanation: string;
}

/**
 * Converts common MathType / LaTeX delimiters (\(...\), \[...\]) into $...$ / $$...$$
 * so KaTeX renders pasted formulas immediately.
 */
export function normalizeMathDelimiters(raw: string): string {
  return raw
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `$$${inner.trim()}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`)
    .replace(/\r\n/g, '\n');
}

/**
 * Parses a pasted Vietnamese multiple-choice Math question containing A., B., C., D.
 * (either multi-line or inline), optional "Đáp án: X", optional "*A." marker,
 * and optional "Lời giải:" / "Hướng dẫn giải:" section.
 */
export function parsePastedSingleQuestion(rawInput: string): ParsedSingleQuestion | null {
  const normalized = normalizeMathDelimiters(rawInput).trim();
  if (!normalized) return null;

  // Separate trailing explanation if present
  let mainPart = normalized;
  let explanation = '';
  const explMatch = normalized.match(
    /(?:^|\n)\s*(?:Lời giải(?:\s+chi tiết)?|Hướng dẫn giải|HDG|Giải)\s*[:.]\s*([\s\S]+)$/i
  );
  if (explMatch && typeof explMatch.index === 'number') {
    explanation = explMatch[1].trim();
    mainPart = normalized.slice(0, explMatch.index).trim();
  }

  // Extract explicit "Đáp án: B" / "Chọn C" line if present
  let explicitCorrect: number | null = null;
  const keyMatch = mainPart.match(
    /(?:^|\n)\s*(?:Đáp án(?:\s+đúng)?|Chọn|Key)\s*[:.]?\s*([A-D])\b[^\n]*/i
  );
  if (keyMatch && typeof keyMatch.index === 'number') {
    explicitCorrect = ['A', 'B', 'C', 'D'].indexOf(keyMatch[1].toUpperCase());
    mainPart = (
      mainPart.slice(0, keyMatch.index) +
      mainPart.slice(keyMatch.index + keyMatch[0].length)
    ).trim();
  }

  // Locate A., B., C., D. markers (supports "A.", "A)", "*A.", "#A.", "**A.**")
  const markerRegex = /(?:^|[\n\t]|\s{2,})(\*|\*\*|#)?\s*([A-D])\s*([.)])\s*/g;
  const hits: Array<{
    letter: 'A' | 'B' | 'C' | 'D';
    isMarkedCorrect: boolean;
    markerStart: number;
    contentStart: number;
  }> = [];

  let match: RegExpExecArray | null;
  while ((match = markerRegex.exec(mainPart)) !== null) {
    const leadingLen = match[0].startsWith('\n') || match[0].startsWith('\t') || match[0].startsWith(' ')
      ? match[0].search(/[*#A-D]/)
      : 0;
    hits.push({
      letter: match[2] as 'A' | 'B' | 'C' | 'D',
      isMarkedCorrect: Boolean(match[1]),
      markerStart: match.index + Math.max(0, leadingLen),
      contentStart: match.index + match[0].length,
    });
  }

  // Fallback for single-space separated inline options like "... A. 1 B. 2 C. 3 D. 4"
  if (hits.length < 4) {
    const inlineRegex = /(?:^|\s)(\*|\*\*|#)?([A-D])([.)])\s+/g;
    hits.length = 0;
    while ((match = inlineRegex.exec(mainPart)) !== null) {
      const leadingLen = match[0].startsWith(' ') ? 1 : 0;
      hits.push({
        letter: match[2] as 'A' | 'B' | 'C' | 'D',
        isMarkedCorrect: Boolean(match[1]),
        markerStart: match.index + leadingLen,
        contentStart: match.index + match[0].length,
      });
    }
  }

  // Find a valid ordered A -> B -> C -> D sequence
  let seq: typeof hits | null = null;
  for (let i = 0; i <= hits.length - 4; i++) {
    if (
      hits[i].letter === 'A' &&
      hits[i + 1].letter === 'B' &&
      hits[i + 2].letter === 'C' &&
      hits[i + 3].letter === 'D'
    ) {
      seq = hits.slice(i, i + 4);
      break;
    }
  }

  if (!seq) {
    // No A/B/C/D sequence detected — still return cleaned delimiters if changed
    if (normalized !== rawInput.trim()) {
      return {
        didSplit: false,
        content: normalized,
        options: ['', '', '', ''],
        correctIndex: explicitCorrect,
        explanation,
      };
    }
    return null;
  }

  const rawStem = mainPart.slice(0, seq[0].markerStart).trim();
  const cleanStem = rawStem.replace(/^(?:Câu|Bài)\s*\d+\s*[:.)-]?\s*/i, '').trim();

  const options: [string, string, string, string] = [
    mainPart.slice(seq[0].contentStart, seq[1].markerStart).trim(),
    mainPart.slice(seq[1].contentStart, seq[2].markerStart).trim(),
    mainPart.slice(seq[2].contentStart, seq[3].markerStart).trim(),
    mainPart.slice(seq[3].contentStart).trim(),
  ];

  // Clean stray trailing punctuation/tabs from option values
  for (let i = 0; i < 4; i++) {
    options[i] = options[i].replace(/\s+$/g, '');
  }

  let detectedCorrect = explicitCorrect;
  if (detectedCorrect === null) {
    const markedIdx = seq.findIndex((h) => h.isMarkedCorrect);
    if (markedIdx >= 0) detectedCorrect = markedIdx;
  }

  // Also check if explanation begins with "Chọn B" / "Đáp án C"
  if (detectedCorrect === null && explanation) {
    const explAns = explanation.match(/(?:Chọn|Đáp án(?:\s+đúng)?)\s*[:.]?\s*([A-D])\b/i);
    if (explAns) {
      detectedCorrect = ['A', 'B', 'C', 'D'].indexOf(explAns[1].toUpperCase());
    }
  }

  return {
    didSplit: true,
    content: cleanStem || rawStem,
    options,
    correctIndex: detectedCorrect,
    explanation,
  };
}

export const CURSOR_MARKER = '§';

/**
 * Inserts a LaTeX math template at the active cursor position.
 * Automatically checks whether the cursor is already inside $...$ so it never
 * produces broken nested $$...$$ delimiters, and puts the cursor inside the
 * first placeholder slot (marked by `§`).
 */
export function insertMathSnippetAtCursor(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  templateWithMarker: string
): { nextValue: string; nextCursor: number } {
  const before = value.slice(0, selectionStart);
  const selected = value.slice(selectionStart, selectionEnd);
  const after = value.slice(selectionEnd);

  // Count unescaped single $ signs before the cursor to detect if already inside math mode
  const singleDollarsBefore = (before.replace(/\$\$/g, '').match(/(?<!\\)\$/g) || []).length;
  const insideMathMode = singleDollarsBefore % 2 === 1;

  const markerIdx = templateWithMarker.indexOf(CURSOR_MARKER);
  const rawSnippet =
    markerIdx >= 0
      ? templateWithMarker.slice(0, markerIdx) + selected + templateWithMarker.slice(markerIdx + CURSOR_MARKER.length)
      : templateWithMarker;

  const inserted = insideMathMode ? rawSnippet : `$${rawSnippet}$`;
  const nextValue = before + inserted + after;

  let nextCursor: number;
  if (markerIdx >= 0) {
    const offsetInside = markerIdx + selected.length;
    nextCursor = before.length + (insideMathMode ? offsetInside : 1 + offsetInside);
  } else {
    nextCursor = before.length + inserted.length;
  }

  return { nextValue, nextCursor };
}

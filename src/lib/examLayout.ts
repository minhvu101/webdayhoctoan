/**
 * Adaptive MCQ option layout helper for Vietnamese THPT Math exams.
 * Used consistently by both Word (.docx) export and Web Exam Paper preview:
 * - 4 columns: A, B, C, D on 1 line when all 4 options are short
 * - 2 columns: A, B on line 1; C, D on line 2 when 1 line is too tight
 * - 1 column: each option on its own line when any option is long or multi-line
 */

function findClosingBrace(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i += 1) {
    if (s[i] === '\\') {
      i += 1;
      continue;
    }
    if (s[i] === '{') depth += 1;
    else if (s[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Estimates rendered horizontal character width of an option string containing mixed Vietnamese prose and LaTeX math,
 * so compact stacked math like `\frac{2x+1}{x-3}` or `\mathbb{R}` is measured by its visual width rather than raw LaTeX length.
 */
export function estimateOptionVisualWidth(raw: string): number {
  let s = String(raw ?? '').trim();
  if (!s) return 0;

  // Strip accidental leading label like "A." / "B)"
  s = s.replace(/^[A-D]\s*[.):]\s*/i, '').trim();

  // Replace \dfrac{num}{den} / \frac{num}{den} / \tfrac{num}{den} with a placeholder of width max(num, den) + 2
  for (let pass = 0; pass < 6; pass += 1) {
    const m = s.match(/\\(?:d|t)?frac\s*\{/);
    if (!m || typeof m.index !== 'number') break;
    const open1 = m.index + m[0].length - 1;
    const close1 = findClosingBrace(s, open1);
    if (close1 === -1) break;
    let j = close1 + 1;
    while (j < s.length && s[j] === ' ') j += 1;
    if (s[j] !== '{') break;
    const close2 = findClosingBrace(s, j);
    if (close2 === -1) break;
    const numW = estimateOptionVisualWidth(s.slice(open1 + 1, close1));
    const denW = estimateOptionVisualWidth(s.slice(j + 1, close2));
    const width = Math.max(2, Math.ceil(Math.max(numW, denW)) + 1);
    s = s.slice(0, m.index) + 'x'.repeat(width) + s.slice(close2 + 1);
  }

  // Strip $ delimiters and sizing directives
  s = s
    .replace(/\$\$/g, '')
    .replace(/\$/g, '')
    .replace(/\\(?:left|right|limits|nolimits|displaystyle|textstyle|big|Big|bigg|Bigg)(?![a-zA-Z])/g, '')
    .replace(/\\(?:text|textbf|mathrm|mathbf|operatorname|overline|underline|widehat|widetilde|vec|overrightarrow)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\sqrt(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g, '√$1')
    .replace(/\\mathbb\{([A-Z])\}/g, '$1')
    .replace(/\\(?:infty|pi|alpha|beta|gamma|delta|Delta|theta|varphi|phi|omega|Omega|lambda|sigma|mu|varepsilon)(?![a-zA-Z])/g, 'α')
    .replace(/\\(?:leq|le|geq|ge|neq|ne|approx|equiv|sim|pm|mp|times|cdot|div|in|notin|subset|subseteq|supset|cup|cap|bigcap|bigcup|emptyset|varnothing|forall|exists|Rightarrow|Leftarrow|Leftrightarrow|rightarrow|leftarrow|to|mapsto|perp|parallel|angle|triangle|circ|setminus)(?![a-zA-Z])/g, ' = ')
    .replace(/\\(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log|lim|max|min|exp)(?![a-zA-Z])/g, '$1')
    .replace(/\\(?:quad|qquad)/g, '  ')
    .replace(/\\[,;:!]/g, ' ')
    .replace(/\\[a-zA-Z]+/g, 'x')
    .replace(/[{}^_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return s.length;
}

/**
 * Decides optimal MCQ option grid columns for Times New Roman 13pt A4 layout:
 * - 4: A, B, C, D on 1 row
 * - 2: A, B on row 1; C, D on row 2
 * - 1: Each option on its own row
 */
export function computeMcqOptionColumns(options: readonly string[]): 4 | 2 | 1 {
  const list = (options || []).slice(0, 4).map((o) => String(o ?? '').trim());
  if (list.length === 0) return 1;

  const hasNewline = list.some((o) => /\r?\n/.test(o));
  if (hasNewline) return 1;

  const hasWideEnv = list.some((o) => /\\begin\{(?:cases|array|matrix|pmatrix|bmatrix|aligned)\}/.test(o));
  const widths = list.map((o) => estimateOptionVisualWidth(o));
  const maxW = Math.max(0, ...widths);
  const totalW = widths.reduce((sum, w) => sum + w, 0);

  // At Times New Roman 13pt on A4 (16.5cm usable width):
  // - 4 columns (~4.1cm each) comfortably fits <= 14 visual chars per option (and total <= 50)
  if (!hasWideEnv && maxW <= 14 && totalW <= 50) {
    return 4;
  }

  // - 2 columns (~8.25cm each) comfortably fits <= 34 visual chars per option
  if (maxW <= 34 && !(hasWideEnv && maxW > 26)) {
    return 2;
  }

  return 1;
}

/**
 * Strips any accidental leading option prefix like "A. " / "B) " from option text
 * so labels aren't duplicated when rendering "A. <content>".
 */
export function stripLeadingOptionPrefix(opt: string): string {
  return String(opt ?? '')
    .trim()
    .replace(/^[A-D]\s*[.):]\s*/i, '')
    .trim();
}

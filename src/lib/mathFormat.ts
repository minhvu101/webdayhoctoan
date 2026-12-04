/**
 * Centralized Math / LaTeX normalization utilities for Toán THPT Bình Long.
 * Ensures clean KaTeX rendering across SlideStudio, MaterialsView, QuestionBank,
 * LessonPlanStudio, and prevents broken formulas from unclosed $, \( \), \[ \],
 * double-escaped backslashes, Vietnamese macros (\tg, \cotg), or fused trig names (tanx).
 */

const KNOWN_TEX_COMMANDS =
  'frac|dfrac|tfrac|sqrt|neq|ne|leq|le|geq|ge|approx|equiv|sim|pm|mp|times|cdot|div|pi|infty|alpha|beta|gamma|delta|Delta|theta|varphi|phi|omega|Omega|lambda|sigma|mu|in|notin|subset|subseteq|supset|cup|cap|emptyset|forall|exists|Rightarrow|Leftarrow|Leftrightarrow|rightarrow|leftarrow|to|mapsto|perp|parallel|angle|triangle|sin|cos|tan|cot|tg|cotg|arcsin|arccos|arctan|arctg|csc|sec|ln|log|lim|int|iint|sum|prod|vec|overrightarrow|overline|underline|widehat|widetilde|hat|tilde|bar|mathbb|mathrm|mathbf|mathcal|text|textbf|operatorname|left|right|begin|end|quad|qquad|dots|cdots|ldots';

const DOUBLE_BACKSLASH_CMD_RE = new RegExp(`\\\\\\\\(${KNOWN_TEX_COMMANDS})\\b`, 'g');

const BARE_LATEX_INDICATOR_RE = new RegExp(
  `\\\\(?:${KNOWN_TEX_COMMANDS})(?:\\s*\\{|\\b)`,
  'g'
);

/**
 * Normalizes a single TeX expression (already stripped of outer delimiters) so KaTeX
 * renders Vietnamese high-school math accurately with proper upright functions.
 */
export function normalizeTexExpression(rawTex: string): string {
  let s = String(rawTex ?? '').trim();
  if (!s) return '';

  // Strip accidental nested/repeated outer delimiters ($...$, $$...$$, \(...\), \[...\])
  for (let i = 0; i < 3; i += 1) {
    if (s.startsWith('$$') && s.endsWith('$$') && s.length > 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('$') && s.endsWith('$') && s.length > 2) {
      s = s.slice(1, -1).trim();
    } else if (s.startsWith('\\[') && s.endsWith('\\]') && s.length > 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('\\(') && s.endsWith('\\)') && s.length > 4) {
      s = s.slice(2, -2).trim();
    } else {
      break;
    }
  }

  // Strip stray leading/trailing solitary $ inside a formula
  s = s.replace(/^\$+/, '').replace(/\$+$/, '').trim();
  if (!s) return '';

  // Repair double-escaped LaTeX commands from JSON over-escaping (e.g. \\frac -> \frac)
  // Does NOT touch row breaks "\\" followed by whitespace/newline/number inside cases/aligned.
  s = s.replace(DOUBLE_BACKSLASH_CMD_RE, '\\$1');

  // Map Vietnamese textbook LaTeX macros unsupported by default KaTeX
  s = s
    .replace(/\\cotg\b/g, '\\cot')
    .replace(/\\tg\b/g, '\\tan')
    .replace(/\\arctg\b/g, '\\arctan')
    .replace(/\\arccotg\b/g, '\\operatorname{arccot}')
    .replace(/\\arccot\b/g, '\\operatorname{arccot}')
    .replace(/\\cosec\b/g, '\\csc')
    .replace(/\\R(?![a-zA-Z])/g, '\\mathbb{R}')
    .replace(/\\N(?![a-zA-Z])/g, '\\mathbb{N}')
    .replace(/\\Z(?![a-zA-Z])/g, '\\mathbb{Z}')
    .replace(/\\Q(?![a-zA-Z])/g, '\\mathbb{Q}');

  // Normalize Unicode math symbols that occasionally sneak into TeX
  s = s
    .replace(/−/g, '-')
    .replace(/≠/g, '\\neq ')
    .replace(/≤/g, '\\le ')
    .replace(/≥/g, '\\ge ')
    .replace(/±/g, '\\pm ')
    .replace(/×/g, '\\times ')
    .replace(/∞/g, '\\infty ')
    .replace(/π/g, '\\pi ')
    .replace(/∈/g, '\\in ')
    .replace(/∉/g, '\\notin ')
    .replace(/∀/g, '\\forall ')
    .replace(/∃/g, '\\exists ')
    .replace(/⇒/g, '\\Rightarrow ')
    .replace(/⇔/g, '\\Leftrightarrow ')
    .replace(/→/g, '\\to ')
    .replace(/⊥/g, '\\perp ')
    .replace(/ℝ/g, '\\mathbb{R}');

  // Fix fused trig/log function names lacking backslash (e.g., "tanx", "sin2x", "cosx", "cotx", "lnx")
  // Avoid matching inside \text{...} or already-slashed \tan / \sin / \cos.
  s = s.replace(
    /(^|[^\\a-zA-Z])(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log|lim)(?=(?:\^|\s*[a-zA-Z0-9(\\|]))/g,
    (_m, lead: string, fn: string) => `${lead}\\${fn} `
  );
  // Also handle standalone unslashed trig/log at end or before space/operator (e.g., "y = tan x")
  s = s.replace(
    /(^|[^\\a-zA-Z])(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log|lim)\b/g,
    (_m, lead: string, fn: string) => `${lead}\\${fn}`
  );

  // Clean up accidental double space after \fn before ^ or _ (e.g. "\sin ^2 x" -> "\sin^2 x")
  s = s.replace(/\\(sin|cos|tan|cot|ln|log)\s+([_^])/g, '\\$1$2');

  // Balance unclosed curly braces safely so KaTeX never errors on truncated braces
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\') {
      i += 1;
      continue;
    }
    if (s[i] === '{') depth += 1;
    else if (s[i] === '}') depth = Math.max(0, depth - 1);
  }
  if (depth > 0 && depth <= 4) {
    s += '}'.repeat(depth);
  }

  return s.trim();
}

/**
 * Safely wraps a standalone display formula (like slide.mathFormula) into $$...$$
 * without ever creating $$$...$$$ or $$$$...$$$$.
 */
export function wrapDisplayFormula(rawFormula: string): string {
  const cleaned = normalizeTexExpression(rawFormula);
  return cleaned ? `$$${cleaned}$$` : '';
}

/**
 * Wraps bare LaTeX expressions inside a plain text segment (outside $...$) into $...$
 * so raw \frac, \neq, \pi, \mathbb{R}, etc. never leak visibly to students.
 */
function wrapBareLatexInPlainSegment(segment: string): string {
  if (!segment || !segment.includes('\\')) return segment;

  // Repair double-escaped commands inside bare text first
  let text = segment.replace(DOUBLE_BACKSLASH_CMD_RE, '\\$1');
  BARE_LATEX_INDICATOR_RE.lastIndex = 0;
  if (!BARE_LATEX_INDICATOR_RE.test(text)) return segment;

  // Match contiguous math phrases containing at least one LaTeX backslash command
  // Stops at Vietnamese diacritic characters or sentence punctuation followed by space + words.
  const bareMathRunRe =
    /(?:[a-zA-Z0-9_()[\]{}^/+=<>.,|'-]*\\[a-zA-Z]+(?:\{[^{}]*\})*(?:[a-zA-Z0-9_()[\]{}^/+=<>.,|'\s-]*\\[a-zA-Z]+(?:\{[^{}]*\})*)*[a-zA-Z0-9_()[\]{}^/+=<>|'-]*)/g;

  text = text.replace(bareMathRunRe, (match) => {
    const trimmed = match.trim();
    if (!trimmed) return match;
    BARE_LATEX_INDICATOR_RE.lastIndex = 0;
    if (!BARE_LATEX_INDICATOR_RE.test(trimmed)) return match;
    // Preserve trailing punctuation like "." or "," or ";" outside math
    const trailMatch = trimmed.match(/([.,;:!?]+)$/);
    const trail = trailMatch ? trailMatch[1] : '';
    const core = trail ? trimmed.slice(0, -trail.length).trim() : trimmed;
    if (!core) return match;
    const leadSpace = match.startsWith(' ') ? ' ' : '';
    const tailSpace = match.endsWith(' ') ? ' ' : '';
    return `${leadSpace}$${core}$${trail}${tailSpace}`;
  });

  return text;
}

/**
 * Normalizes mixed Vietnamese prose + math text before tokenization:
 * 1. Converts \[...\] -> $$...$$ and \(...\) -> $...$
 * 2. Repairs accidental unclosed $ around a LaTeX formula (e.g. "$x \neq \pi/2 + k\pi")
 * 3. Wraps bare LaTeX commands outside $...$ into $...$
 */
export function normalizeMathText(raw: string): string {
  if (!raw) return '';

  // 1. Normalize line endings & convert \[...\], \(...\) delimiters
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `$$${inner.trim()}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);

  // 2. Fix per-line unclosed single '$' when it clearly starts a math formula
  const fixedLines = text.split('\n').map((line) => {
    // Ignore lines that contain $$ (handled by block matcher)
    if (line.includes('$$')) return line;
    // Count unescaped '$'
    const dollarIndices: number[] = [];
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === '$' && (i === 0 || line[i - 1] !== '\\')) {
        dollarIndices.push(i);
      }
    }
    if (dollarIndices.length % 2 === 1) {
      const lastDollar = dollarIndices[dollarIndices.length - 1];
      const tail = line.slice(lastDollar + 1);
      // If the trailing part contains math syntax (backslash, ^, _, =, /, trig, etc.), close it cleanly!
      if (/[\\^_=+\-*/<>]|(?:sin|cos|tan|cot|pi)\b/i.test(tail)) {
        // Trim trailing ellipsis or sentence punctuation outside closing $
        const endPunct = tail.match(/(\s*(?:…|\.{3}|[.,;:!?]))\s*$/);
        if (endPunct && typeof endPunct.index === 'number') {
          const core = tail.slice(0, endPunct.index).trimEnd();
          const punct = endPunct[1];
          return core ? `${line.slice(0, lastDollar)}$${core}$${punct}` : line.slice(0, lastDollar);
        }
        return `${line.slice(0, lastDollar)}$${tail.trim()}$`;
      }
    }
    return line;
  });
  text = fixedLines.join('\n');

  // 3. Process plain segments outside $$...$$ / $...$ to catch bare LaTeX commands
  const parts = text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts
    .map((part) => {
      if (
        (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) ||
        (part.startsWith('$') && part.endsWith('$') && part.length > 2)
      ) {
        return part;
      }
      return wrapBareLatexInPlainSegment(part);
    })
    .join('');
}

/**
 * Truncates text to maxLen without EVER cutting inside a $...$ or $$...$$ math formula.
 */
export function safeMathTruncate(raw: string, maxLen: number): string {
  const s = String(raw || '').trim();
  if (s.length <= maxLen) return s;

  // Find all math spans so we never cut inside one
  const spans: Array<[number, number]> = [];
  const re = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    spans.push([m.index, m.index + m[0].length]);
  }

  let cut = maxLen;
  for (const [start, end] of spans) {
    if (cut > start && cut < end) {
      // If including the complete formula is modest (+22 chars), keep it whole; otherwise stop before it
      if (end <= maxLen + 22) {
        cut = end;
      } else {
        cut = start;
      }
      break;
    }
  }

  // Avoid cutting mid-word if not right at a formula end
  if (cut < s.length && cut > 12 && !spans.some(([, end]) => end === cut)) {
    const lastSpace = s.lastIndexOf(' ', cut);
    if (lastSpace > cut * 0.6) cut = lastSpace;
  }

  const sliced = s.slice(0, cut).trim().replace(/[,;:\-–—]+$/, '').trim();
  return sliced.length < s.length ? `${sliced}…` : sliced;
}

/**
 * Splits a bullet string into { heading, body } ONLY when the separator (: / — / – / -)
 * occurs OUTSIDE any $...$ math formula.
 */
export function splitBulletMathSafe(
  bullet: string
): { heading: string; body: string } | null {
  const clean = bullet.trim();
  if (!clean) return null;

  let inMath = false;
  for (let i = 0; i < Math.min(clean.length, 56); i += 1) {
    const ch = clean[i];
    if (ch === '$' && (i === 0 || clean[i - 1] !== '\\')) {
      inMath = !inMath;
      continue;
    }
    if (inMath) continue;

    if (i >= 3 && (ch === ':' || ch === '—' || ch === '–')) {
      const heading = clean.slice(0, i).trim();
      const body = clean.slice(i + 1).trim();
      if (heading.length >= 3 && body.length >= 2) {
        return { heading, body };
      }
    }
    if (i >= 4 && ch === '-' && clean[i - 1] === ' ' && clean[i + 1] === ' ') {
      const heading = clean.slice(0, i).trim();
      const body = clean.slice(i + 1).trim();
      if (heading.length >= 3 && body.length >= 2) {
        return { heading, body };
      }
    }
  }
  return null;
}

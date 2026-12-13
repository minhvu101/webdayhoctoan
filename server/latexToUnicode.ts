import type PptxGenJS from 'pptxgenjs';
import { normalizeMathText, normalizeTexExpression } from '../src/lib/mathFormat.ts';

// Clean LaTeX -> Unicode math symbols & rich PowerPoint runs (with true superscripts, subscripts & stacked fractions)
const LATEX_SYMBOLS_PRE_SCRIPTS: Array<[RegExp, string]> = [
  [/\\Rightarrow|\\rArr/g, '⇒'],
  [/\\Leftrightarrow|\\hArr/g, '⇔'],
  [/\\Leftarrow|\\lArr/g, '⇐'],
  [/\\rightarrow|\\rarr|\\to/g, '→'],
  [/\\leftarrow|\\larr/g, '←'],
  [/\\mapsto/g, '↦'],
  [/\\leq|\\le/g, '≤'],
  [/\\geq|\\ge/g, '≥'],
  [/\\neq|\\ne/g, '≠'],
  [/\\approx/g, '≈'],
  [/\\equiv/g, '≡'],
  [/\\sim/g, '∼'],
  [/\\pm/g, '±'],
  [/\\mp/g, '∓'],
  [/\\times/g, '×'],
  [/\\cdot/g, '·'],
  [/\\div/g, '÷'],
  [/\\infty/g, '∞'],
  [/\\forall/g, '∀'],
  [/\\exists/g, '∃'],
  [/\\notin/g, '∉'],
  [/\\in/g, '∈'],
  [/\\subseteq/g, '⊆'],
  [/\\subset/g, '⊂'],
  [/\\supset/g, '⊃'],
  [/\\bigcup|\\cup/g, '∪'],
  [/\\bigcap|\\cap/g, '∩'],
  [/\\varnothing|\\emptyset/g, '∅'],
  [/\\mathbb\{R\}/g, 'ℝ'],
  [/\\mathbb\{N\}/g, 'ℕ'],
  [/\\mathbb\{Z\}/g, 'ℤ'],
  [/\\mathbb\{Q\}/g, 'ℚ'],
  [/\\mathbb\{C\}/g, 'ℂ'],
  [/\\alpha/g, 'α'],
  [/\\beta/g, 'β'],
  [/\\gamma/g, 'γ'],
  [/\\delta/g, 'δ'],
  [/\\Delta/g, 'Δ'],
  [/\\theta/g, 'θ'],
  [/\\lambda/g, 'λ'],
  [/\\mu/g, 'μ'],
  [/\\pi/g, 'π'],
  [/\\sigma/g, 'σ'],
  [/\\varphi|\\phi/g, 'φ'],
  [/\\omega/g, 'ω'],
  [/\\Omega/g, 'Ω'],
  [/\\int/g, '∫'],
  [/\\iint/g, '∬'],
  [/\\sum/g, '∑'],
  [/\\prod/g, '∏'],
  [/\\partial/g, '∂'],
  [/\\nabla/g, '∇'],
  [/\\angle/g, '∠'],
  [/\\perp/g, '⊥'],
  [/\\parallel/g, '∥'],
  [/\\triangle/g, '△'],
  [/\\degree|\^\\circ|\^\{\\circ\}|\\circ/g, '°'],
  [/\\cdots|\\dots|\\ldots/g, '…'],
  [/\\vec\{([^}]+)\}/g, '$1⃗'],
  [/\\overrightarrow\{([^}]+)\}/g, '$1⃗'],
  [/\\overline\{([^}]+)\}/g, '$1̄'],
  [/\\widehat\{([^}]+)\}/g, '$1̂'],
  [/\\text\{([^}]+)\}/g, '$1'],
  [/\\textbf\{([^}]+)\}/g, '$1'],
  [/\\mathrm\{([^}]+)\}/g, '$1'],
  [/\\operatorname\{([^}]+)\}/g, '$1'],
  [/\\left\(/g, '('],
  [/\\right\)/g, ')'],
  [/\\left\[/g, '['],
  [/\\right\]/g, ']'],
  [/\\left\\\{/g, '{'],
  [/\\right\\\}/g, '}'],
  [/\\left\|/g, '|'],
  [/\\right\|/g, '|'],
  [/\\left\./g, ''],
  [/\\right\./g, ''],
  [/\\,/g, ' '],
  [/\\;/g, ' '],
  [/\\qquad/g, '   '],
  [/\\quad/g, '  '],
  [/\\(?:no)?limits(?![a-zA-Z])/g, ''],
  [/\\(arcsin|arccos|arctan|csc|sec|sin|cos|tan|cot|ln|log|lim|max|min|exp)(?![a-zA-Z])/g, '$1'],
];

const SUPERSCRIPTS: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  'a': 'ᵃ', 'b': 'ᵇ', 'c': 'ᶜ', 'd': 'ᵈ', 'e': 'ᵉ', 'f': 'ᶠ', 'g': 'ᵍ',
  'h': 'ʰ', 'i': 'ⁱ', 'j': 'ʲ', 'k': 'ᵏ', 'l': 'ˡ', 'm': 'ᵐ', 'n': 'ⁿ',
  'o': 'ᵒ', 'p': 'ᵖ', 'r': 'ʳ', 's': 'ˢ', 't': 'ᵗ', 'u': 'ᵘ', 'v': 'ᵛ',
  'w': 'ʷ', 'x': 'ˣ', 'y': 'ʸ', 'z': 'ᶻ',
};

const SUBSCRIPTS: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  'a': 'ₐ', 'e': 'ₑ', 'h': 'ₕ', 'i': 'ᵢ', 'j': 'ⱼ', 'k': 'ₖ', 'l': 'ₗ',
  'm': 'ₘ', 'n': 'ₙ', 'o': 'ₒ', 'p': 'ₚ', 'r': 'ᵣ', 's': 'ₛ', 't': 'ₜ',
  'u': 'ᵤ', 'v': 'ᵥ', 'x': 'ₓ',
};

function toScript(str: string, map: Record<string, string>): string | null {
  let out = '';
  for (const ch of str) {
    if (!map[ch]) return null;
    out += map[ch];
  }
  return out;
}

function findMatchingBrace(str: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i += 1) {
    if (str[i] === '\\') {
      i += 1;
      continue;
    }
    if (str[i] === '{') depth += 1;
    else if (str[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Formats an inline numerator or denominator cleanly, only wrapping in parens when compound.
 */
function formatInlineFracPart(part: string, isDenominator: boolean): string {
  const clean = part.trim();
  if (!clean) return clean;
  if (/^[a-zA-Z0-9πΔ]+$/.test(clean)) {
    // Multi-factor denominator like 2a or 4a benefits from parens in inline mode (-b/(2a))
    if (isDenominator && /[0-9].*[a-zA-Z]|[a-zA-Z]{2,}/.test(clean)) {
      return `(${clean})`;
    }
    return clean;
  }
  return `(${clean})`;
}

function replaceLatexSymbolsPreservingScripts(tex: string): string {
  let s = normalizeTexExpression(tex);
  if (!s) return '';

  for (let pass = 0; pass < 2; pass += 1) {
    for (const [pattern, replacement] of LATEX_SYMBOLS_PRE_SCRIPTS) {
      s = s.replace(pattern, replacement);
    }
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
  }
  return s;
}

function flattenFracsInTex(tex: string): string {
  let s = tex;
  for (let pass = 0; pass < 4; pass += 1) {
    const match = s.match(/\\(?:d|t)?frac\s*\{/);
    if (!match || typeof match.index !== 'number') break;
    const open1 = match.index + match[0].length - 1;
    const close1 = findMatchingBrace(s, open1);
    if (close1 === -1) break;
    let j = close1 + 1;
    while (j < s.length && s[j] === ' ') j += 1;
    if (s[j] !== '{') break;
    const close2 = findMatchingBrace(s, j);
    if (close2 === -1) break;
    const num = s.slice(open1 + 1, close1).trim();
    const den = s.slice(j + 1, close2).trim();
    const inlineFrac = `${formatInlineFracPart(num, false)}/${formatInlineFracPart(den, true)}`;
    s = s.slice(0, match.index) + inlineFrac + s.slice(close2 + 1);
  }
  return s;
}

export function latexToReadableMath(input: string): string {
  let s = replaceLatexSymbolsPreservingScripts(input);
  if (!s) return '';
  s = flattenFracsInTex(s);

  // Convert simple ^{...} and ^c to Unicode superscripts
  s = s.replace(/\^\{([^{}]+)\}/g, (_, inner: string) => toScript(inner, SUPERSCRIPTS) ?? `^(${inner})`);
  s = s.replace(/\^([a-zA-Z0-9])/g, (_, ch: string) => SUPERSCRIPTS[ch] ?? `^${ch}`);

  // Convert simple _{...} and _c to Unicode subscripts
  s = s.replace(/_\{([^{}]+)\}/g, (_, inner: string) => toScript(inner, SUBSCRIPTS) ?? `_${inner}`);
  s = s.replace(/_([a-zA-Z0-9])/g, (_, ch: string) => SUBSCRIPTS[ch] ?? `_${ch}`);

  s = s.replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

export function convertTextWithLatexToUnicode(text: string): string {
  const normalized = normalizeMathText(String(text ?? ''));
  return normalized
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, math: string) => latexToReadableMath(math))
    .replace(/\$([^$\n]+?)\$/g, (_, math: string) => latexToReadableMath(math));
}

/**
 * Converts a single normalized TeX expression (WITHOUT outer $...$) into PptxGenJS runs
 * with genuine PowerPoint `superscript: true` and `subscript: true` formatting in Cambria Math.
 */
export function texExpressionToPptxRuns(
  rawTex: string,
  baseOptions: PptxGenJS.TextPropsOptions = {}
): PptxGenJS.TextProps[] {
  let s = replaceLatexSymbolsPreservingScripts(rawTex);
  if (!s) return [];
  s = flattenFracsInTex(s);

  const runs: PptxGenJS.TextProps[] = [];
  const mathFont = (baseOptions.fontFace as string | undefined) || 'Cambria Math';
  const pushPlain = (txt: string) => {
    const cleaned = txt.replace(/[{}]/g, '');
    if (!cleaned) return;
    runs.push({
      text: cleaned,
      options: { ...baseOptions, fontFace: mathFont },
    });
  };

  let i = 0;
  let buf = '';
  while (i < s.length) {
    const ch = s[i];
    if (ch === '^' || ch === '_') {
      const isSup = ch === '^';
      let scriptRaw = '';
      let nextIdx = i + 1;
      while (nextIdx < s.length && s[nextIdx] === ' ') nextIdx += 1;

      if (s[nextIdx] === '{') {
        const closeIdx = findMatchingBrace(s, nextIdx);
        if (closeIdx > nextIdx) {
          scriptRaw = s.slice(nextIdx + 1, closeIdx);
          nextIdx = closeIdx + 1;
        }
      } else if (nextIdx < s.length && /[a-zA-Z0-9+-]/.test(s[nextIdx])) {
        scriptRaw = s[nextIdx];
        nextIdx += 1;
      }

      const scriptClean = scriptRaw.replace(/[{}]/g, '').trim();
      if (scriptClean) {
        if (buf) {
          pushPlain(buf);
          buf = '';
        }
        runs.push({
          text: scriptClean,
          options: {
            ...baseOptions,
            fontFace: mathFont,
            ...(isSup ? { superscript: true } : { subscript: true }),
          },
        });
        i = nextIdx;
        continue;
      }
    }
    buf += ch;
    i += 1;
  }
  if (buf) pushPlain(buf);
  return runs;
}

/**
 * Splits mixed Vietnamese prose + math into PptxGenJS rich text runs:
 * prose keeps the slide font, while formulas use Cambria Math with true superscripts & subscripts.
 */
export function buildPptxMathRuns(
  rawText: string,
  baseOptions: PptxGenJS.TextPropsOptions = {}
): PptxGenJS.TextProps[] {
  const normalized = normalizeMathText(String(rawText ?? ''));
  if (!normalized) return [];

  const tokens = normalized.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  const runs: PptxGenJS.TextProps[] = [];

  for (const part of tokens) {
    if (!part) continue;
    if (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) {
      runs.push(...texExpressionToPptxRuns(part.slice(2, -2), baseOptions));
    } else if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      runs.push(...texExpressionToPptxRuns(part.slice(1, -1), baseOptions));
    } else {
      runs.push({
        text: part,
        options: { ...baseOptions },
      });
    }
  }

  return runs.length > 0 ? runs : [{ text: normalized, options: { ...baseOptions } }];
}

/**
 * Builds bulleted PptxGenJS paragraph runs where each bullet supports mixed math superscripts/subscripts.
 */
export function buildPptxBulletRuns(
  bullets: string[],
  baseOptions: PptxGenJS.TextPropsOptions = {}
): PptxGenJS.TextProps[] {
  const allRuns: PptxGenJS.TextProps[] = [];
  const valid = bullets.filter((b) => b && b.trim().length > 0);
  valid.forEach((bullet, bIdx) => {
    const itemRuns = buildPptxMathRuns(bullet.trim(), baseOptions);
    if (itemRuns.length === 0) return;
    itemRuns.forEach((r, rIdx) => {
      allRuns.push({
        text: r.text,
        options: {
          ...(r.options || {}),
          ...(rIdx === 0 ? { bullet: { code: '2022' } } : {}),
          ...(rIdx === itemRuns.length - 1 && bIdx < valid.length - 1 ? { breakLine: true } : {}),
        },
      });
    });
  });
  return allRuns;
}

export type StackedFormulaToken =
  | { kind: 'text'; tex: string; displayText: string }
  | { kind: 'frac'; numTex: string; denTex: string; numDisplay: string; denDisplay: string };

/**
 * Tokenizes a display formula into top-level stacked fractions (\dfrac{A}{B}) + inline text spans
 * so PowerPoint formula boxes can render genuine vertical fractions with a horizontal bar!
 */
export function tokenizeFormulaForPptxStackedLayout(rawFormula: string): {
  canStack: boolean;
  tokens: StackedFormulaToken[];
} {
  const norm = normalizeTexExpression(rawFormula);
  if (!norm) return { canStack: false, tokens: [] };

  // Strip sizing prefixes \left / \right so parentheses pair nicely around fraction columns
  const cleaned = norm.replace(/\\left\b/g, '').replace(/\\right\b/g, '');

  const tokens: StackedFormulaToken[] = [];
  let fracCount = 0;
  let pos = 0;
  let scanFrom = 0;
  let braceDepth = 0;

  while (scanFrom < cleaned.length) {
    // Advance scanFrom until a top-level \frac / \dfrac / \tfrac at braceDepth === 0
    let matchStart = -1;
    let open1 = -1;
    for (let k = scanFrom; k < cleaned.length; k += 1) {
      if (cleaned[k] === '\\') {
        if (braceDepth === 0) {
          const m = cleaned.slice(k).match(/^\\(?:d|t)?frac\s*\{/);
          if (m) {
            matchStart = k;
            open1 = k + m[0].length - 1;
            break;
          }
        }
        k += 1;
        continue;
      }
      if (cleaned[k] === '{') braceDepth += 1;
      else if (cleaned[k] === '}') braceDepth = Math.max(0, braceDepth - 1);
    }

    if (matchStart === -1) {
      const tailTex = cleaned.slice(pos);
      if (tailTex.trim()) {
        tokens.push({
          kind: 'text',
          tex: tailTex,
          displayText: latexToReadableMath(tailTex),
        });
      }
      break;
    }

    if (matchStart > pos) {
      const leadTex = cleaned.slice(pos, matchStart);
      if (leadTex) {
        tokens.push({
          kind: 'text',
          tex: leadTex,
          displayText: latexToReadableMath(leadTex),
        });
      }
    }

    const close1 = findMatchingBrace(cleaned, open1);
    if (close1 === -1) return { canStack: false, tokens: [] };
    let j = close1 + 1;
    while (j < cleaned.length && cleaned[j] === ' ') j += 1;
    if (cleaned[j] !== '{') return { canStack: false, tokens: [] };
    const close2 = findMatchingBrace(cleaned, j);
    if (close2 === -1) return { canStack: false, tokens: [] };

    const numTex = cleaned.slice(open1 + 1, close1).trim();
    const denTex = cleaned.slice(j + 1, close2).trim();

    if (/\\(?:d|t)?frac/.test(numTex) || /\\(?:d|t)?frac/.test(denTex)) {
      return { canStack: false, tokens: [] };
    }

    fracCount += 1;
    tokens.push({
      kind: 'frac',
      numTex,
      denTex,
      numDisplay: latexToReadableMath(numTex),
      denDisplay: latexToReadableMath(denTex),
    });
    pos = close2 + 1;
    scanFrom = pos;
  }

  return {
    canStack: fracCount >= 1 && fracCount <= 4,
    tokens,
  };
}

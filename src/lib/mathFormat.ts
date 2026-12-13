/**
 * Centralized Math / LaTeX normalization utilities for Toán THPT Bình Long.
 * Ensures 100% accurate KaTeX, HTML5, Word OMML, and PowerPoint rendering:
 * - Auto-wraps bare math written without $...$ (e.g. y = ax^2 + bx + 2, x_1, h_max, 2^(x+1))
 * - Converts inline slash fractions inside TeX (-b/2a, -Δ/4a, A/B, 1/2) into stacked \dfrac{...}{...}
 * - Repairs double-escaped backslashes, Vietnamese macros (\tg, \cotg), fused trig (tanx),
 *   unbraced multi-char exponents/subscripts (10^-6, h_max, S_ABC), and unclosed delimiters.
 */

const KNOWN_TEX_COMMANDS =
  'frac|dfrac|tfrac|sqrt|neq|ne|leq|le|geq|ge|approx|equiv|sim|pm|mp|times|cdot|div|pi|infty|alpha|beta|gamma|delta|Delta|theta|varphi|phi|omega|Omega|lambda|sigma|mu|in|notin|subset|subseteq|supset|cup|cap|bigcap|bigcup|bigsqcup|bigwedge|bigvee|emptyset|varnothing|forall|exists|Rightarrow|Leftarrow|Leftrightarrow|rightarrow|leftarrow|rArr|lArr|hArr|rarr|larr|to|mapsto|perp|parallel|angle|triangle|sin|cos|tan|cot|tg|cotg|arcsin|arccos|arctan|arctg|csc|sec|ln|log|lim|limits|nolimits|int|iint|sum|prod|vec|overrightarrow|overline|underline|widehat|widetilde|hat|tilde|bar|mathbb|mathrm|mathbf|mathcal|text|textbf|operatorname|left|right|begin|end|quad|qquad|dots|cdots|ldots|max|min|binom|boxed|because|therefore';

const DOUBLE_BACKSLASH_CMD_RE = new RegExp(`\\\\\\\\(${KNOWN_TEX_COMMANDS})(?![a-zA-Z])`, 'g');

const BARE_LATEX_INDICATOR_RE = new RegExp(
  `\\\\(?:${KNOWN_TEX_COMMANDS})(?:\\s*\\{|\\b)`,
  'g'
);

const MATH_CMD_INSIDE_TEXT_RE =
  /\\(?:varnothing|emptyset|subset|subseteq|supset|in|notin|cap|cup|bigcap|bigcup|bigsqcup|bigwedge|bigvee|Rightarrow|Leftarrow|Leftrightarrow|rightarrow|leftarrow|to|mapsto|triangle|angle|perp|parallel|neq|ne|leq|le|geq|ge|approx|equiv|forall|exists|infty|mathbb|frac|dfrac|tfrac|sqrt|cdot|times|div|pm|mp|Delta|delta|alpha|beta|gamma|theta|varphi|phi|omega|Omega|lambda|sigma|pi|vec|overline|widehat)\b/;

/**
 * Repairs LaTeX commands corrupted when unescaped single backslashes (\b, \f, \t, \r, \n)
 * were parsed as JSON control characters or collapsed into whitespace (e.g. \bigcap -> \x08igcap / igcap,
 * \text -> \x09ext / ext, \triangle -> \x09riangle / riangle, \rArr -> \x0dArr / Arr, \frac -> \x0crac / rac).
 */
export function repairCorruptedLatex(raw: string): string {
  if (!raw) return '';
  let s = String(raw).replace(/\r\n/g, '\n');

  // 1. Recover control characters created by JSON.parse() on unescaped LaTeX backslashes
  // \u0008 (\b) and \u000c (\f) and standalone \u000d (\r) never appear legitimately before letters
  s = s
    .replace(/\u0008([a-zA-Z])/g, '\\b$1')
    .replace(/\u0008/g, '')
    .replace(/\u000c([a-zA-Z])/g, '\\f$1')
    .replace(/\u000c/g, '')
    .replace(/\u000d([a-zA-Z])/g, '\\r$1')
    .replace(/\u000d/g, '');

  // \u0009 (\t) followed by known TeX suffix
  s = s.replace(
    /\u0009(extbf|extit|extrm|ext|riangledown|riangleleft|riangleright|riangle|frac|heta|imes|ilde|an|au|op|o|g|herefore)(?=[^a-zA-Z]|$)/g,
    '\\t$1'
  );
  s = s.replace(/\u0009/g, ' ');

  // \n (\u000a) followed by unmistakable TeX suffix right after inline math context
  s = s.replace(
    /(^|[^\n])\n(eq|otin|abla|atural|exists|rightarrow|leftarrow)(?=$|[\s0-9{($\-+*/=.,;:])/g,
    '$1\\n$2'
  );

  // 2. Recover already-saved strings where control chars were previously stripped/collapsed to spaces
  s = s
    .replace(/(^|[^\\a-zA-Z])(igcap|igcup|igsqcup|igwedge|igvee|igotimes|igoplus|inom)\b/g, '$1\\b$2')
    .replace(/(^|[^\\a-zA-Z])riangle\b/g, '$1\\triangle')
    .replace(/(^|[^\\a-zA-Z])ext\s*\{/g, '$1\\text{')
    .replace(/(^|[^\\a-zA-Z])rac\s*\{/g, '$1\\frac{')
    .replace(/(^|[^\\a-zA-Z])orall\b/g, '$1\\forall')
    .replace(/(^|[^\\a-zA-Z])imes\b/g, '$1\\times')
    .replace(/(^|[^\\a-zA-Z])heta\b/g, '$1\\theta')
    .replace(/(^|[^\\a-zA-Z])ightarrow\b/g, '$1\\rightarrow')
    .replace(/(^|[^\\a-zA-Z])rArr\b/g, '$1\\Rightarrow')
    .replace(/(^|[^\\a-zA-Z])lArr\b/g, '$1\\Leftarrow')
    .replace(/(^|[^\\a-zA-Z])hArr\b/g, '$1\\Leftrightarrow')
    .replace(/(^|[^\\a-zA-Z])Arr(?=$|[\s,;.)\]$])/g, '$1\\Rightarrow')
    .replace(/(^|[^\\a-zA-Z])varnothing\b/g, '$1\\varnothing');

  return s;
}

/**
 * Unwraps \text{...} / \textbf{...} / \mathrm{...} when it wraps math-mode LaTeX commands
 * (e.g. \text{\varnothing} -> \varnothing, \text{ \subset } -> \subset), which otherwise cause
 * KaTeX ParseError ("Can't use function ... in text mode") and red raw-TeX error output!
 */
function unwrapMathCommandsFromTextMacro(tex: string): string {
  let s = tex;
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    let out = '';
    let i = 0;
    while (i < s.length) {
      if (s[i] === '\\') {
        const m = s.slice(i).match(/^\\(text|textbf|mathrm)\s*\{/);
        if (m) {
          const openIdx = i + m[0].length - 1;
          const closeIdx = findMatchingCloseParen(s, openIdx, '{', '}');
          if (closeIdx > openIdx) {
            const inner = s.slice(openIdx + 1, closeIdx);
            if (MATH_CMD_INSIDE_TEXT_RE.test(inner)) {
              const trimmed = inner.trim();
              out += trimmed ? ` ${trimmed} ` : ' ';
              i = closeIdx + 1;
              changed = true;
              continue;
            }
          }
        }
      }
      out += s[i];
      i += 1;
    }
    s = out;
    if (!changed) break;
  }
  return s;
}

const TEX_FUNCS_SET = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'arcsin',
  'arccos',
  'arctan',
  'csc',
  'sec',
  'ln',
  'log',
  'lim',
  'max',
  'min',
  'exp',
]);

function findMatchingOpenParen(str: string, closeIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i -= 1) {
    const ch = str[i];
    if (ch === closeCh && (i === 0 || str[i - 1] !== '\\')) depth += 1;
    else if (ch === openCh && (i === 0 || str[i - 1] !== '\\')) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingCloseParen(str: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Converts `^(...)` -> `^{...}` and `_(...)` -> `_{...}` safely with balanced parens.
 */
function convertParenScriptsToBraces(input: string): string {
  let out = '';
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if ((ch === '^' || ch === '_') && input[i + 1] === '(') {
      const closeIdx = findMatchingCloseParen(input, i + 1, '(', ')');
      if (closeIdx > i + 1) {
        const inner = input.slice(i + 2, closeIdx);
        out += `${ch}{${convertParenScriptsToBraces(inner)}}`;
        i = closeIdx + 1;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Strips one layer of outer parentheses ONLY if they enclose the entire expression cleanly.
 */
function stripBalancedOuterParens(expr: string): string {
  const s = expr.trim();
  if (s.length >= 2 && s.startsWith('(') && s.endsWith(')')) {
    const closeIdx = findMatchingCloseParen(s, 0, '(', ')');
    if (closeIdx === s.length - 1) {
      return s.slice(1, -1).trim();
    }
  }
  return s;
}

/**
 * Converts inline slash fractions inside TeX (e.g., `-b/2a`, `-\Delta/4a`, `A/B`,
 * `(x+1)/(x-1)`, `1/2`, `3\pi/2`) into crisp stacked `\dfrac{num}{den}` (or `\frac` inside scripts).
 * Skips `\text{...}`, `\operatorname{...}`, and chained multi-slash patterns like `A/B/C`.
 */
export function convertSlashFractionsInTex(raw: string): string {
  let s = raw;
  // Iteratively resolve slashes from left to right (bounded iterations for safety)
  for (let pass = 0; pass < 16; pass += 1) {
    let slashIdx = -1;
    let inBraceDepth = 0;
    let inScriptBraceDepth = 0;
    const scriptBraceStack: number[] = [];

    // Identify protected \text{...} / \operatorname{...} / \mathrm{...} ranges
    let i = 0;
    while (i < s.length) {
      if (s[i] === '\\') {
        const rest = s.slice(i);
        const skipCmd = rest.match(/^\\(?:text|textbf|textit|operatorname|url|href)\s*\{/);
        if (skipCmd) {
          const openBrace = i + skipCmd[0].length - 1;
          const closeBrace = findMatchingCloseParen(s, openBrace, '{', '}');
          if (closeBrace > openBrace) {
            i = closeBrace + 1;
            continue;
          }
        }
        i += 2;
        continue;
      }
      if (s[i] === '{') {
        inBraceDepth += 1;
        if (i > 0 && (s[i - 1] === '^' || s[i - 1] === '_')) {
          inScriptBraceDepth += 1;
          scriptBraceStack.push(inBraceDepth);
        }
      } else if (s[i] === '}') {
        if (
          scriptBraceStack.length > 0 &&
          scriptBraceStack[scriptBraceStack.length - 1] === inBraceDepth
        ) {
          scriptBraceStack.pop();
          inScriptBraceDepth = Math.max(0, inScriptBraceDepth - 1);
        }
        inBraceDepth = Math.max(0, inBraceDepth - 1);
      } else if (s[i] === '/' && (i === 0 || s[i - 1] !== '\\')) {
        slashIdx = i;
        break;
      }
      i += 1;
    }

    if (slashIdx === -1) break;

    // 1. Parse Numerator scanning LEFT from slashIdx
    let leftPos = slashIdx - 1;
    while (leftPos >= 0 && s[leftPos] === ' ') leftPos -= 1;

    let numStart = -1;
    let cur = leftPos;
    let consumedAnyFactor = false;

    while (cur >= 0) {
      const ch = s[cur];
      if (ch === ' ') {
        // Allow space between multiplicative factors only if preceding char is part of a factor (not + - = , ; : < > ( [ {)
        let prevNonSpace = cur - 1;
        while (prevNonSpace >= 0 && s[prevNonSpace] === ' ') prevNonSpace -= 1;
        if (prevNonSpace < 0) break;
        const pCh = s[prevNonSpace];
        if ('+-=<>.,;:([{|'.includes(pCh)) break;
        // Also stop at binary TeX relations/operators like \le, \ge, \neq, \times, \cdot, \pm, \to, \Rightarrow
        const sliceBefore = s.slice(Math.max(0, prevNonSpace - 18), prevNonSpace + 1);
        if (/\\(?:leq?|geq?|neq?|approx|equiv|pm|mp|times|cdot|Rightarrow|Leftrightarrow|rightarrow|leftarrow|to|in|notin|quad|qquad)$/.test(sliceBefore)) {
          break;
        }
        // Do not pull a preceding \lim_{...} / \lim\limits_{...} operator into a fraction numerator
        if (pCh === '}') {
          const matchOpen = findMatchingOpenParen(s, prevNonSpace, '{', '}');
          if (matchOpen > 0) {
            const prefixBeforeGroup = s.slice(Math.max(0, matchOpen - 20), matchOpen);
            if (/\\lim(?:\s*\\(?:no)?limits)?\s*_$/.test(prefixBeforeGroup)) {
              break;
            }
          }
        }
        cur = prevNonSpace;
        continue;
      }

      if ('+-=<>.,;:|'.includes(ch)) break;
      if (ch === '(' || ch === '[' || ch === '{') break; // unmatched opener -> stop!

      if (ch === ')' || ch === ']' || ch === '}') {
        const openCh = ch === ')' ? '(' : ch === ']' ? '[' : '{';
        const openIdx = findMatchingOpenParen(s, cur, openCh, ch);
        if (openIdx === -1) break;
        // Check if preceded by \left
        if (openIdx >= 5 && s.slice(openIdx - 5, openIdx) === '\\left') {
          cur = openIdx - 6;
        } else {
          cur = openIdx - 1;
        }
        // Check if preceded by a function name like \sin, \sqrt, f, f', \dfrac (if \frac/\dfrac stop? no, e.g. \sqrt{3}/2)
        if (cur >= 0 && s[cur] === "'") {
          while (cur >= 0 && s[cur] === "'") cur -= 1;
        }
        while (cur >= 0 && /[a-zA-Z0-9]/.test(s[cur])) {
          cur -= 1;
        }
        if (cur >= 0 && s[cur] === '\\') {
          // Check if it's \left or a binary cmd -> stop before \left or binary cmd; include \sqrt, \sin, \vec, \overline, etc.
          const cmdName = s.slice(cur + 1, openIdx).replace(/[^a-zA-Z]/g, '');
          if (['left', 'right', 'cdot', 'times', 'pm', 'mp', 'to', 'in'].includes(cmdName)) {
            cur = openIdx - 1;
            break;
          }
          cur -= 1;
        }
        consumedAnyFactor = true;
        // If there is ^ or _ immediately before? Wait, x^(2) was already converted to x^{2}
        if (cur >= 0 && (s[cur] === '^' || s[cur] === '_')) {
          cur -= 1;
          continue;
        }
        // If we consumed a standalone parenthesized numerator like `(a+b)` and before it is space/operator/start, we have our factor!
        if (cur >= 0 && s[cur] === ' ') {
          // Don't merge across space after a parenthesized group unless preceded by a coefficient? Actually 2(x+1)/3 is valid too!
          continue;
        }
        continue;
      }

      if (ch === '^' || ch === '_' || ch === "'") {
        cur -= 1;
        consumedAnyFactor = true;
        continue;
      }

      // Alphanumeric or backslash command token
      if (/[a-zA-Z0-9.]/.test(ch)) {
        const endTok = cur + 1;
        while (cur >= 0 && /[a-zA-Z0-9.]/.test(s[cur])) cur -= 1;
        if (cur >= 0 && s[cur] === '\\') {
          const cmd = s.slice(cur + 1, endTok);
          if (['le', 'leq', 'ge', 'geq', 'ne', 'neq', 'approx', 'equiv', 'pm', 'mp', 'times', 'cdot', 'Rightarrow', 'Leftrightarrow', 'rightarrow', 'leftarrow', 'to', 'in', 'notin', 'forall', 'exists', 'quad', 'qquad', 'left', 'right'].includes(cmd)) {
            cur = endTok - 1;
            break;
          }
          cur -= 1;
        }
        consumedAnyFactor = true;
        continue;
      }

      // Any other unexpected symbol stops scan
      break;
    }

    if (!consumedAnyFactor) {
      // Cannot parse numerator cleanly; escape slash temporarily or advance past? Break to avoid infinite loop
      break;
    }
    numStart = cur + 1;
    while (numStart < slashIdx && s[numStart] === ' ') numStart += 1;

    // 2. Parse Denominator scanning RIGHT from slashIdx
    let rightPos = slashIdx + 1;
    while (rightPos < s.length && s[rightPos] === ' ') rightPos += 1;
    if (rightPos >= s.length) break;

    let dCur = rightPos;
    if (s[dCur] === '-') {
      dCur += 1;
      while (dCur < s.length && s[dCur] === ' ') dCur += 1;
    }

    let consumedDen = false;
    while (dCur < s.length) {
      const ch = s[dCur];
      if (ch === ' ') {
        let nextNonSpace = dCur + 1;
        while (nextNonSpace < s.length && s[nextNonSpace] === ' ') nextNonSpace += 1;
        if (nextNonSpace >= s.length) break;
        const nCh = s[nextNonSpace];
        if ('+-=<>.,;:)]}/|'.includes(nCh)) break;
        // Stop before another LaTeX relation/operator
        const ahead = s.slice(nextNonSpace);
        if (/^\\(?:leq?|geq?|neq?|approx|equiv|pm|mp|times|cdot|Rightarrow|Leftrightarrow|rightarrow|leftarrow|to|in|notin|quad|qquad|right)\b/.test(ahead)) {
          break;
        }
        // Only merge across space if previous token was a TeX trig/log func (e.g. `\sin x`) or coefficient before `\sqrt`/`\pi`
        const soFar = s.slice(rightPos, dCur).trim();
        const endsWithTrig = /\\(?:sin|cos|tan|cot|ln|log|arcsin|arccos|arctan)$/.test(soFar);
        const startsWithCmd = /^\\(?:sqrt|pi|Delta|alpha|beta|gamma|theta|varphi|phi|omega|infty)/.test(ahead);
        if (!endsWithTrig && !startsWithCmd) break;
        dCur = nextNonSpace;
        continue;
      }

      if ('+-=<>.,;:|/'.includes(ch)) break;
      if (ch === ')' || ch === ']' || ch === '}') break;

      if (ch === '(' || ch === '[' || ch === '{') {
        const closeCh = ch === '(' ? ')' : ch === '[' ? ']' : '}';
        const closeIdx = findMatchingCloseParen(s, dCur, ch, closeCh);
        if (closeIdx === -1) break;
        dCur = closeIdx + 1;
        consumedDen = true;
        // Eat trailing ^ / _ / '
        while (dCur < s.length && (s[dCur] === '^' || s[dCur] === '_' || s[dCur] === "'")) {
          dCur += 1;
          if (dCur < s.length && s[dCur] === '{') {
            const c2 = findMatchingCloseParen(s, dCur, '{', '}');
            if (c2 !== -1) dCur = c2 + 1;
          } else if (dCur < s.length && /[a-zA-Z0-9]/.test(s[dCur])) {
            dCur += 1;
          }
        }
        continue;
      }

      if (ch === '\\') {
        const ahead = s.slice(dCur);
        if (/^\\(?:leq?|geq?|neq?|approx|equiv|pm|mp|times|cdot|Rightarrow|Leftrightarrow|rightarrow|leftarrow|to|in|notin|quad|qquad|right)\b/.test(ahead)) {
          break;
        }
        const cmdMatch = ahead.match(/^\\[a-zA-Z]+/);
        if (!cmdMatch) break;
        dCur += cmdMatch[0].length;
        consumedDen = true;
        continue;
      }

      if (ch === '^' || ch === '_' || ch === "'") {
        dCur += 1;
        continue;
      }

      if (/[a-zA-Z0-9.]/.test(ch)) {
        dCur += 1;
        consumedDen = true;
        continue;
      }

      break;
    }

    if (!consumedDen || numStart >= slashIdx) break;

    let denEnd = dCur;
    while (denEnd > slashIdx && s[denEnd - 1] === ' ') denEnd -= 1;

    // Guard against chained slashes like A/B/C/D
    let afterDen = denEnd;
    while (afterDen < s.length && s[afterDen] === ' ') afterDen += 1;
    if (s[afterDen] === '/') {
      // Skip converting chained slash patterns by temporarily exiting
      break;
    }

    const rawNum = s.slice(numStart, slashIdx).trim();
    const rawDen = s.slice(rightPos, denEnd).trim();
    if (!rawNum || !rawDen) break;

    const cleanNum = stripBalancedOuterParens(rawNum);
    const cleanDen = stripBalancedOuterParens(rawDen);
    const fracCmd = inScriptBraceDepth > 0 ? '\\frac' : '\\dfrac';
    const replacement = `${fracCmd}{${cleanNum}}{${cleanDen}}`;

    s = s.slice(0, numStart) + replacement + s.slice(denEnd);
  }

  // Upgrade plain `(...)` wrapping a \dfrac when not already prefixed by \left so tall fractions look balanced
  s = s.replace(
    /(\\left\s*)?\(([^()]*\\dfrac\{[^()]+\}\{[^()]+\}[^()]*)\)/g,
    (m, left: string | undefined, inner: string) => (left ? m : `\\left(${inner}\\right)`)
  );
  return s;
}

/**
 * Normalizes a single TeX expression (already stripped of outer delimiters) so KaTeX
 * renders Vietnamese high-school math accurately with proper upright functions & stacked fractions.
 */
export function normalizeTexExpression(rawTex: string): string {
  let s = repairCorruptedLatex(String(rawTex ?? '')).trim();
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
  s = s.replace(DOUBLE_BACKSLASH_CMD_RE, '\\$1');

  // Unwrap math commands placed inside \text{...} (e.g. \text{\varnothing}, \text{ \subset })
  s = unwrapMathCommandsFromTextMacro(s);

  // Map Vietnamese textbook & shorthand LaTeX macros unsupported by default KaTeX
  s = s
    .replace(/\\cotg\b/g, '\\cot')
    .replace(/\\tg\b/g, '\\tan')
    .replace(/\\arctg\b/g, '\\arctan')
    .replace(/\\arccotg\b/g, '\\operatorname{arccot}')
    .replace(/\\arccot\b/g, '\\operatorname{arccot}')
    .replace(/\\cosec\b/g, '\\csc')
    .replace(/\\(?:lrArr|hArr)\b/g, '\\Leftrightarrow')
    .replace(/\\rArr\b/g, '\\Rightarrow')
    .replace(/\\lArr\b/g, '\\Leftarrow')
    .replace(/\\rarr\b/g, '\\rightarrow')
    .replace(/\\larr\b/g, '\\leftarrow')
    .replace(/(?<![\\a-zA-Z])Arr(?![a-zA-Z])/g, '\\Rightarrow')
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
    .replace(/·/g, '\\cdot ')
    .replace(/÷/g, '\\div ')
    .replace(/∞/g, '\\infty ')
    .replace(/π/g, '\\pi ')
    .replace(/Δ/g, '\\Delta ')
    .replace(/δ/g, '\\delta ')
    .replace(/α/g, '\\alpha ')
    .replace(/β/g, '\\beta ')
    .replace(/γ/g, '\\gamma ')
    .replace(/θ/g, '\\theta ')
    .replace(/φ/g, '\\varphi ')
    .replace(/ω/g, '\\omega ')
    .replace(/Ω/g, '\\Omega ')
    .replace(/λ/g, '\\lambda ')
    .replace(/∈/g, '\\in ')
    .replace(/∉/g, '\\notin ')
    .replace(/⊂/g, '\\subset ')
    .replace(/⊆/g, '\\subseteq ')
    .replace(/∪/g, '\\cup ')
    .replace(/∩/g, '\\cap ')
    .replace(/∅/g, '\\emptyset ')
    .replace(/∀/g, '\\forall ')
    .replace(/∃/g, '\\exists ')
    .replace(/⇒/g, '\\Rightarrow ')
    .replace(/⇔/g, '\\Leftrightarrow ')
    .replace(/→/g, '\\to ')
    .replace(/⊥/g, '\\perp ')
    .replace(/∥/g, '\\parallel ')
    .replace(/∠/g, '\\angle ')
    .replace(/△/g, '\\triangle ')
    .replace(/ℝ/g, '\\mathbb{R}')
    .replace(/ℕ/g, '\\mathbb{N}')
    .replace(/ℤ/g, '\\mathbb{Z}')
    .replace(/ℚ/g, '\\mathbb{Q}')
    .replace(/°/g, '^\\circ ')
    .replace(/√\s*\(([^()]+)\)/g, '\\sqrt{$1}')
    .replace(/√\s*(\\[a-zA-Z]+|[a-zA-Z0-9])/g, '\\sqrt{$1}')
    .replace(/\s{2,}/g, ' ');

  // Convert parenthesized scripts like 2^(x+1) -> 2^{x+1} and a_(n+1) -> a_{n+1}
  s = convertParenScriptsToBraces(s);

  // Repair unbraced multi-character exponents/subscripts (e.g. 10^-6 -> 10^{-6}, x^10 -> x^{10}, h_max -> h_{\max})
  s = s
    .replace(/\^(-[a-zA-Z0-9]+|[a-zA-Z0-9]{2,})(?![a-zA-Z0-9}])/g, '^{$1}')
    .replace(/_(?:\{(max|min)\}|(max|min)\b)/g, (_m, a: string, b: string) => `_{\\${a || b}}`)
    .replace(/_([a-zA-Z0-9]{2,})(?![a-zA-Z0-9}])/g, '_{$1}');

  // Fix fused trig/log function names lacking backslash (e.g., "tanx", "sin2x", "cosx", "cotx", "lnx")
  s = s.replace(
    /(^|[^\\a-zA-Z])(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log|lim)(?=(?:\^|\s*[a-zA-Z0-9(\\|]))/g,
    (_m, lead: string, fn: string) => `${lead}\\${fn} `
  );
  s = s.replace(
    /(^|[^\\a-zA-Z])(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log|lim)(?![a-zA-Z])/g,
    (_m, lead: string, fn: string) => `${lead}\\${fn}`
  );

  // Clean up accidental double space after \fn before ^ or _ (e.g. "\sin ^2 x" -> "\sin^2 x")
  s = s.replace(/\\(sin|cos|tan|cot|ln|log|lim)\s+([_^])/g, '\\$1$2');

  // Always render limit subscript directly underneath "lim" (Vietnamese THPT standard), even in inline $...$ mode
  s = s.replace(/\\lim(?![a-zA-Z])(?!\s*\\(?:no)?limits)\s*_/g, '\\lim\\limits_');

  // Convert inline slash fractions (-b/2a, -Δ/4a, A/B, 1/2) into stacked \dfrac{...}{...}
  s = convertSlashFractionsInTex(s);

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

  let text = segment.replace(DOUBLE_BACKSLASH_CMD_RE, '\\$1');
  BARE_LATEX_INDICATOR_RE.lastIndex = 0;
  if (!BARE_LATEX_INDICATOR_RE.test(text)) return segment;

  const bareMathRunRe =
    /(?:[a-zA-Z0-9_()[\]{}^/+=<>.,|'-]*\\[a-zA-Z]+(?:\{[^{}]*\})*(?:[a-zA-Z0-9_()[\]{}^/+=<>.,|'\s-]*\\[a-zA-Z]+(?:\{[^{}]*\})*)*[a-zA-Z0-9_()[\]{}^/+=<>|'-]*)/g;

  text = text.replace(bareMathRunRe, (match) => {
    const trimmed = match.trim();
    if (!trimmed) return match;
    BARE_LATEX_INDICATOR_RE.lastIndex = 0;
    if (!BARE_LATEX_INDICATOR_RE.test(trimmed)) return match;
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

const PROSE_WORDS_RE =
  /^(?:cho|va|voi|khi|neu|thi|tim|tinh|biet|co|la|cua|tai|diem|dinh|ham|so|do|phuong|trinh|bat|he|gia|tri|parabol|duong|thang|mat|phang|vector|vecto|hinh|tam|giac|vuong|can|deu|tron|cau|non|tru|chop|lang|slide|hoi|dap|buoc|muc|tieu|chuong|bai|phan|trang|ngay|thang|nam|vi|du|luu|chinh|xac|dung|sai|hoac|hay|nhu|sau|tren|duoi|trong|ngoai|bang|lon|nho|nhat|cuc|dai|tieu|tien|dong|bien|nghich|khoang|doan|nua|tap|hop|nghiem|goc|canh|chu|dien|tich|the|ban|kinh|chieu|cao|truc|doi|xung|toa|hoanh|tung|elip|hypebol|and|the|for|with|from|into|let|find|has|have|are|is|was|were|or|of|when|where|not|true|false)$/i;

const VIET_DIACRITIC_RE = /[\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF]/;
const MATH_OP_SYM_RE = /[\^_=+\-*/<>√≠≤≥±×·÷∞πΔδαβγθφωΩλ∈∉⊂⊆∪∩∅∀∃⇒⇔→⊥∥∠△ℝℕℤℚ°0-9]/;

/**
 * Checks whether a plain segment token is a pure math word/identifier vs English/Vietnamese prose.
 */
function isMathIdentifierToken(word: string): boolean {
  if (!word) return false;
  if (VIET_DIACRITIC_RE.test(word)) return false;
  if (TEX_FUNCS_SET.has(word.toLowerCase())) return true;
  if (PROSE_WORDS_RE.test(word)) return false;
  // Single ASCII letter variable like x, y, a, b, P, I, A, B, f, g, h or differentials (dx, dy, dt)
  if (/^[a-zA-Z]'?$/.test(word) || /^d[xyt]$/.test(word)) return true;
  // Function call notation like f(x), P(x), h(-b/2a)
  if (/^[a-zA-Z]{1,6}'?\([^()]*$/.test(word) || /^[a-zA-Z]'?\([^()]+\)$/.test(word)) return true;
  // Short 2-3 ASCII letter algebraic monomials/segments like ax, bx, cx, xy, AB
  if (/^[a-zA-Z]{2,3}$/.test(word)) return true;
  // Standard unit/math abbreviations attached to powers
  return /^(?:cm|mm|dm|km)$/.test(word);
}

type TokenKind = 'prose' | 'op' | 'weak';

function classifyPlainToken(rawTok: string): TokenKind {
  if (!rawTok) return 'prose';
  // Never absorb URLs or file names/extensions
  if (/https?:\/\/|www\./i.test(rawTok)) return 'prose';
  if (/\.(?:png|jpg|jpeg|webp|pdf|docx|pptx|html|ts|tsx|js|json)\b/i.test(rawTok)) return 'prose';
  // Spaced lone slash ("Slide 23 / 30", "PPTX / Word") is always a prose separator
  if (rawTok === '/') return 'prose';
  // Multiple-choice labels (A., B., C., D.) or numbered list items (1., 2.)
  if (/^(?:[A-D]|\d+)\.$/.test(rawTok)) return 'prose';
  // Any Vietnamese / Latin-extended diacritic letter (excluding × \u00D7 and ÷ \u00F7) is prose
  if (VIET_DIACRITIC_RE.test(rawTok)) return 'prose';
  // Label colons like "(P):" or "là:" mark a prose boundary unless directly carrying '=' or '^'
  if (rawTok.endsWith(':') && !/[\^_=]/.test(rawTok)) return 'prose';
  // Token containing a known bare LaTeX command (e.g. \bigcap, \varnothing, \triangle, \subset, \frac)
  BARE_LATEX_INDICATOR_RE.lastIndex = 0;
  if (BARE_LATEX_INDICATOR_RE.test(rawTok)) return 'op';
  // Avoid snake_case code/theme identifiers like `royal_modern`
  const strippedTrail = rawTok.replace(/^[([]+|[.,;:!?)\]]+$/g, '');
  if (
    /^[a-z]+_[a-z]+(?:_[a-z]+)*$/i.test(strippedTrail) &&
    !/^[a-zA-Z]_(?:max|min|[a-zA-Z0-9])$/.test(strippedTrail)
  ) {
    return 'prose';
  }
  if (PROSE_WORDS_RE.test(strippedTrail) && !/[\^_=*/<>√≠≤≥±×·÷∞πΔ∀∃⇒⇔ℝℕℤℚ]/.test(rawTok)) {
    return 'prose';
  }
  if (MATH_OP_SYM_RE.test(rawTok)) return 'op';
  if (
    isMathIdentifierToken(strippedTrail) ||
    /^[()[\],;|]+$/.test(rawTok) ||
    /^[a-zA-Z]{1,6}\(/.test(rawTok)
  ) {
    return 'weak';
  }
  return 'prose';
}

function shouldWrapMathCandidate(coreMath: string, beforeCtx: string, afterCtx: string): boolean {
  if (!coreMath) return false;
  if (
    /^[a-z]+_[a-z]+(?:_[a-z]+)*$/i.test(coreMath) &&
    !/^[a-zA-Z]_(?:max|min|[a-zA-Z0-9])$/.test(coreMath)
  ) {
    return false;
  }

  BARE_LATEX_INDICATOR_RE.lastIndex = 0;
  const hasBareLatex = BARE_LATEX_INDICATOR_RE.test(coreMath);

  const hasPowerOrSub =
    /[a-zA-Z0-9)\]}]\s*\^\s*(?:\([^()]+\)|\{[^{}]+\}|-?[a-zA-Z0-9]+)/.test(coreMath) ||
    /(?:^|[^a-zA-Z0-9])(?:[a-zA-Z]|lim)\s*_\s*(?:\([^()]+\)|\{[^{}]+\}|max|min|[0-9]+|[a-zA-Z])(?![a-zA-Z0-9_])/.test(
      coreMath
    );
  const hasMathUnicode = /[√≠≤≥±∞πΔ∀∃⇒⇔ℝℕℤℚ]/.test(coreMath);
  const hasEquation =
    /[a-zA-Z0-9)\]}]\s*(?:=|<=|>=|!=|<|>)\s*[a-zA-Z0-9(\-[{√πΔ]/.test(coreMath) &&
    !/^\d+\s*=\s*\d+$/.test(coreMath);

  const isCountLabelBefore = /(?:slide|câu|trang|bài|phần|điểm|ngày|tháng|năm|lớp|tệp)\s*$/i.test(
    beforeCtx
  );
  const isCountLabelAfter = /^\s*(?:điểm|câu|trang|bài|phần|em|học sinh)\b/i.test(afterCtx);

  const hasCleanSlashFrac =
    !isCountLabelBefore &&
    !isCountLabelAfter &&
    /(?:^|[\s(=+\-,;])(?:\([^()]+\)|-?[a-zA-Z0-9πΔ]+)\s*\/\s*(?:\([^()]+\)|[0-9]*[a-zA-Z0-9πΔ]+)(?=$|[\s)=+\-,;.!?])/.test(
      coreMath
    ) &&
    !/[A-Z]{2,}\/[A-Z]{2,}/.test(coreMath) &&
    !/[a-zA-Z]{3,}\/[a-zA-Z]{3,}/.test(coreMath) &&
    !/[A-Za-z]\/[A-Za-z]\/[A-Za-z]/.test(coreMath) &&
    !/^\d+\s*\/\s*\d+$/.test(coreMath) &&
    !/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(coreMath) &&
    !/\s\/\s/.test(coreMath);

  return hasBareLatex || hasPowerOrSub || hasMathUnicode || hasEquation || hasCleanSlashFrac;
}

/**
 * Wraps unfenced plain-text math (equations with `=` and `^`/`_`, bare exponents like `ax^2`,
 * subscripts like `h_max`, `x_1`, or standalone math fractions like `-b/2a`, `A/B`, `(x+1)/(x-1)`)
 * outside `$...$` without EVER splitting Vietnamese words or touching dates/URLs/codes.
 */
function wrapUnfencedPlainMath(segment: string): string {
  if (!segment) return segment;
  if (!/[\\\^_=<>√≠≤≥±∞πΔ∀∃⇒⇔ℝℕℤℚ°/]/.test(segment)) return segment;
  if (/https?:\/\/|www\./i.test(segment)) return segment;

  // Split preserving whitespace exactly: even indices = non-space tokens, odd indices = whitespace
  const parts = segment.split(/(\s+)/);
  const kinds: TokenKind[] = parts.map((p, idx) =>
    idx % 2 === 1 ? 'prose' : classifyPlainToken(p)
  );

  const out: string[] = [];
  let i = 0;

  while (i < parts.length) {
    if (i % 2 === 1 || kinds[i] === 'prose') {
      out.push(parts[i]);
      i += 1;
      continue;
    }

    // Collect contiguous run of non-prose word tokens separated by single whitespace tokens
    let end = i;
    while (end + 2 < parts.length && kinds[end + 2] !== 'prose') {
      end += 2;
    }

    // Trim leading/trailing pure punctuation or non-op weak tokens if needed only at edges:
    // keep variable names like `y`, `f(x)`, `a` at edge when adjacent to `op`,
    // otherwise trim trailing bare commas/semicolons/unbalanced parens cleanly.
    const rawRun = parts.slice(i, end + 1).join('');
    let core = rawRun;
    let leadDelim = '';
    let trailDelim = '';

    // Balance unmatched outer '(' or ')' at boundaries (e.g. "(tính y = ax^2 + 1)" -> "(tính $y = ax^2 + 1$)")
    let openCount = 0;
    let closeCount = 0;
    for (let k = 0; k < core.length; k++) {
      if (core[k] === '(') openCount += 1;
      else if (core[k] === ')') closeCount += 1;
    }
    while (core.startsWith('(') && openCount > closeCount) {
      leadDelim += '(';
      core = core.slice(1);
      openCount -= 1;
    }
    while (core.endsWith(')') && closeCount > openCount) {
      trailDelim = `)${trailDelim}`;
      core = core.slice(0, -1);
      closeCount -= 1;
    }

    const leadPunctMatch = core.match(/^([,;:]+\s*)/);
    if (leadPunctMatch) {
      leadDelim += leadPunctMatch[1];
      core = core.slice(leadPunctMatch[1].length);
    }
    const trailPunctMatch = core.match(/([.,;:!?]+)$/);
    if (trailPunctMatch) {
      core = core.slice(0, -trailPunctMatch[1].length).trimEnd();
      trailDelim = `${trailPunctMatch[1]}${trailDelim}`;
    }

    // Re-check trailing unbalanced ')' if punctuation strip exposed it
    openCount = (core.match(/\(/g) || []).length;
    closeCount = (core.match(/\)/g) || []).length;
    while (core.endsWith(')') && closeCount > openCount) {
      trailDelim = `)${trailDelim}`;
      core = core.slice(0, -1).trimEnd();
      closeCount -= 1;
    }

    const beforeCtx = parts.slice(Math.max(0, i - 6), i).join('');
    const afterCtx = parts.slice(end + 1, Math.min(parts.length, end + 7)).join('');

    if (shouldWrapMathCandidate(core, beforeCtx, afterCtx)) {
      out.push(`${leadDelim}$${core}$${trailDelim}`);
    } else {
      out.push(rawRun);
    }

    i = end + 1;
  }

  return out.join('');
}

/**
 * Normalizes mixed Vietnamese prose + math text before tokenization:
 * 1. Converts \[...\] -> $$...$$ and \(...\) -> $...$
 * 2. Repairs accidental unclosed $ around a LaTeX formula (e.g. "$x \neq \pi/2 + k\pi")
 * 3. Wraps bare LaTeX commands and unfenced plain math (ax^2, -b/2a, h_max) into $...$
 */
export function normalizeMathText(raw: string): string {
  if (!raw) return '';

  // 1. Repair corrupted JSON escapes, unwrap \text{\cmd}, normalize line endings & convert \[...\], \(...\) delimiters
  let text = unwrapMathCommandsFromTextMacro(repairCorruptedLatex(raw))
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `$$${inner.trim()}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);

  // 2. Fix per-line unclosed single '$' when it clearly starts a math formula
  const fixedLines = text.split('\n').map((line) => {
    if (line.includes('$$')) return line;
    const dollarIndices: number[] = [];
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === '$' && (i === 0 || line[i - 1] !== '\\')) {
        dollarIndices.push(i);
      }
    }
    if (dollarIndices.length % 2 === 1) {
      const lastDollar = dollarIndices[dollarIndices.length - 1];
      const tail = line.slice(lastDollar + 1);
      if (/[\\^_=+\-*/<>]|(?:sin|cos|tan|cot|pi)\b/i.test(tail)) {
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

  // 3. Process plain segments outside $$...$$ / $...$ to catch bare LaTeX & unfenced plain math
  const parts = text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts
    .map((part) => {
      if (
        (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) ||
        (part.startsWith('$') && part.endsWith('$') && part.length > 2)
      ) {
        return part;
      }
      const afterUnfenced = wrapUnfencedPlainMath(part);
      // Fallback pass in case any bare LaTeX remained glued directly to Vietnamese prose
      const subParts = afterUnfenced.split(/(\$[^$\n]+?\$)/g);
      return subParts
        .map((sub) =>
          sub.startsWith('$') && sub.endsWith('$') && sub.length > 2
            ? sub
            : wrapBareLatexInPlainSegment(sub)
        )
        .join('');
    })
    .join('');
}

/**
 * Normalizes a full mixed prose+math string AND normalizes every $...$ / $$...$$ TeX block inside it
 * (so stored strings in slides/Word/PPTX already have stacked \dfrac, upright trig, braced scripts).
 */
export function normalizeRichMathString(raw: string): string {
  const fenced = normalizeMathText(raw);
  return fenced.replace(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g, (token) => {
    if (token.startsWith('$$') && token.endsWith('$$') && token.length > 4) {
      const inner = normalizeTexExpression(token.slice(2, -2));
      return inner ? `$$${inner}$$` : '';
    }
    if (token.startsWith('$') && token.endsWith('$') && token.length > 2) {
      const inner = normalizeTexExpression(token.slice(1, -1));
      return inner ? `$${inner}$` : '';
    }
    return token;
  });
}

/**
 * Truncates text to maxLen without EVER cutting inside a $...$ or $$...$$ math formula.
 */
export function safeMathTruncate(raw: string, maxLen: number): string {
  const s = String(raw || '').trim();
  if (s.length <= maxLen) return s;

  const spans: Array<[number, number]> = [];
  const re = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    spans.push([m.index, m.index + m[0].length]);
  }

  let cut = maxLen;
  for (const [start, end] of spans) {
    if (cut > start && cut < end) {
      if (end <= maxLen + 22) {
        cut = end;
      } else {
        cut = start;
      }
      break;
    }
  }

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

/**
 * Converts a math-containing string into clean readable Unicode plain text
 * for native <select><option>, title attributes, or browser headings where JSX/KaTeX cannot mount.
 */
export function formatMathPlainLabel(raw: string, maxLen?: number): string {
  let s = normalizeRichMathString(String(raw ?? ''))
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$\n]+?)\$/g, '$1');

  s = s
    .replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '$1/$2')
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, '√($1)')
    .replace(/\\(?:text|textbf|mathrm|operatorname|vec|overline|widehat)\s*\{([^{}]+)\}/g, '$1')
    .replace(/\\mathbb\{R\}/g, 'ℝ')
    .replace(/\\mathbb\{N\}/g, 'ℕ')
    .replace(/\\mathbb\{Z\}/g, 'ℤ')
    .replace(/\\mathbb\{Q\}/g, 'ℚ')
    .replace(/\\(?:varnothing|emptyset)\b/g, '∅')
    .replace(/\\(?:bigcap|cap)\b/g, '∩')
    .replace(/\\(?:bigcup|cup)\b/g, '∪')
    .replace(/\\subseteq\b/g, '⊆')
    .replace(/\\subset\b/g, '⊂')
    .replace(/\\notin\b/g, '∉')
    .replace(/\\in\b/g, '∈')
    .replace(/\\(?:Rightarrow|rArr)\b/g, '⇒')
    .replace(/\\(?:Leftrightarrow|hArr)\b/g, '⇔')
    .replace(/\\(?:rightarrow|rarr|to)\b/g, '→')
    .replace(/\\triangle\b/g, '△')
    .replace(/\\angle\b/g, '∠')
    .replace(/\\perp\b/g, '⊥')
    .replace(/\\parallel\b/g, '∥')
    .replace(/\\(?:neq|ne)\b/g, '≠')
    .replace(/\\(?:leq|le)\b/g, '≤')
    .replace(/\\(?:geq|ge)\b/g, '≥')
    .replace(/\\pm\b/g, '±')
    .replace(/\\times\b/g, '×')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\infty\b/g, '∞')
    .replace(/\\forall\b/g, '∀')
    .replace(/\\exists\b/g, '∃')
    .replace(/\\Delta\b/g, 'Δ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\theta\b/g, 'θ')
    .replace(/\\(?:varphi|phi)\b/g, 'φ')
    .replace(/\\omega\b/g, 'ω')
    .replace(/\\Omega\b/g, 'Ω')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\(sin|cos|tan|cot|ln|log|lim|max|min)(?![a-zA-Z])/g, '$1')
    .replace(/\\(?:left|right|limits|nolimits)(?![a-zA-Z])/g, '')
    .replace(/\^\{2\}/g, '²')
    .replace(/\^\{3\}/g, '³')
    .replace(/\^2(?![0-9])/g, '²')
    .replace(/\^3(?![0-9])/g, '³')
    .replace(/[{}]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (maxLen && s.length > maxLen) {
    return `${s.slice(0, maxLen).trimEnd()}…`;
  }
  return s;
}

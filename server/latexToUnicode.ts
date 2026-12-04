// Clean LaTeX -> readable Unicode math converter for PowerPoint slides & fallback runs
const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  [/\\Rightarrow/g, '⇒'],
  [/\\Leftrightarrow/g, '⇔'],
  [/\\rightarrow|\\to/g, '→'],
  [/\\leftarrow/g, '←'],
  [/\\le|\\leq/g, '≤'],
  [/\\ge|\\geq/g, '≥'],
  [/\\neq|\\ne/g, '≠'],
  [/\\approx/g, '≈'],
  [/\\equiv/g, '≡'],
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
  [/\\subset/g, '⊂'],
  [/\\subseteq/g, '⊆'],
  [/\\cup/g, '∪'],
  [/\\cap/g, '∩'],
  [/\\emptyset/g, '∅'],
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
  [/\\sum/g, '∑'],
  [/\\prod/g, '∏'],
  [/\\partial/g, '∂'],
  [/\\nabla/g, '∇'],
  [/\\angle/g, '∠'],
  [/\\perp/g, '⊥'],
  [/\\parallel/g, '∥'],
  [/\\triangle/g, '△'],
  [/\\degree|\^\\circ/g, '°'],
  [/\\sqrt\{([^}]+)\}/g, '√($1)'],
  [/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)'],
  [/\\dfrac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)'],
  [/\\vec\{([^}]+)\}/g, '$1⃗'],
  [/\\overrightarrow\{([^}]+)\}/g, '$1⃗'],
  [/\\overline\{([^}]+)\}/g, '$1̄'],
  [/\\text\{([^}]+)\}/g, '$1'],
  [/\\mathrm\{([^}]+)\}/g, '$1'],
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
  [/\\quad/g, '  '],
];

const SUPERSCRIPTS: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  'n': 'ⁿ', 'i': 'ⁱ', 'x': 'ˣ',
};

const SUBSCRIPTS: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  'a': 'ₐ', 'e': 'ₑ', 'i': 'ᵢ', 'n': 'ₙ', 'x': 'ₓ',
};

function toScript(str: string, map: Record<string, string>): string | null {
  let out = '';
  for (const ch of str) {
    if (!map[ch]) return null;
    out += map[ch];
  }
  return out;
}

export function latexToReadableMath(input: string): string {
  let s = input.trim();
  // Remove outer delimiters if present
  s = s.replace(/^\$\$|\$\$$/g, '').replace(/^\$|\$$/g, '').trim();

  // Apply two passes for nested frac/sqrt
  for (let pass = 0; pass < 2; pass++) {
    for (const [pattern, replacement] of LATEX_SYMBOLS) {
      s = s.replace(pattern, replacement);
    }
  }

  // Convert simple ^{...} and ^c
  s = s.replace(/\^\{([^}]+)\}/g, (_, inner) => toScript(inner, SUPERSCRIPTS) ?? `^(${inner})`);
  s = s.replace(/\^([0-9n])/g, (_, ch) => SUPERSCRIPTS[ch] ?? `^${ch}`);

  // Convert simple _{...} and _c
  s = s.replace(/_\{([^}]+)\}/g, (_, inner) => toScript(inner, SUBSCRIPTS) ?? `_${inner}`);
  s = s.replace(/_([0-9ainx])/g, (_, ch) => SUBSCRIPTS[ch] ?? `_${ch}`);

  // Clean remaining braces and backslashes on standard function names
  s = s.replace(/\\(sin|cos|tan|cot|ln|log|lim|max|min|exp)/g, '$1');
  s = s.replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

export function convertTextWithLatexToUnicode(text: string): string {
  return text
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, math) => latexToReadableMath(math))
    .replace(/\$([^$\n]+?)\$/g, (_, math) => latexToReadableMath(math));
}

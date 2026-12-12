import type { Question, QuestionType } from '../types.ts';

export const DEFAULT_PART_POINTS: Record<QuestionType, number> = {
  mcq: 0.25,
  true_false: 1.0,
  short_answer: 0.5,
  essay: 1.0,
};

function findMatchingDelimiter(str: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i += 1) {
    if (str[i] === '\\') {
      i += 1;
      continue;
    }
    if (str[i] === openCh) depth += 1;
    else if (str[i] === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Replaces LaTeX fractions (\frac{a}{b}, \dfrac{a}{b}, \tfrac{a}{b}) and \sqrt[n]{x} / \sqrt{x}
 * into parenthesized arithmetic expressions safe for recursive-descent evaluation & canonical matching.
 */
function texToCalcSyntax(raw: string): string {
  let s = String(raw ?? '')
    .trim()
    .replace(/^\$+|\$+$/g, '')
    .replace(/\\left\b/g, '')
    .replace(/\\right\b/g, '')
    .replace(/\\(?:text|mathrm|mathbf)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:cdot|times)\b/g, '*')
    .replace(/\\div\b/g, '/')
    .replace(/\\pi\b/g, 'pi')
    .replace(/\\infty\b/g, 'inf')
    .replace(/\\pm\b/g, '+-')
    .replace(/\\le(?:q)?\b/g, '<=')
    .replace(/\\ge(?:q)?\b/g, '>=')
    .replace(/\\ne(?:q)?\b/g, '!=')
    .replace(/\\cup\b/g, 'U')
    .replace(/\\cap\b/g, 'n')
    .replace(/\\(?:emptyset|varnothing)\b/g, '{}')
    .replace(/\\mathbb\{R\}/g, 'R')
    .replace(/\\tg\b/g, 'tan')
    .replace(/\\cotg\b/g, 'cot')
    .replace(/\\(sin|cos|tan|cot|ln|log)\b/g, '$1')
    .replace(/\^\{\\circ\}|\^\\circ|°/g, '')
    .replace(/−|–|—/g, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/g, 'pi')
    .replace(/∞/g, 'inf')
    .replace(/±/g, '+-')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/≠/g, '!=')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3');

  // Expand \frac / \dfrac / \tfrac cleanly up to nested depth
  for (let pass = 0; pass < 8; pass += 1) {
    const m = s.match(/\\(?:d|t)?frac\s*\{/);
    if (!m || m.index === undefined) break;
    const open1 = m.index + m[0].length - 1;
    const close1 = findMatchingDelimiter(s, open1, '{', '}');
    if (close1 === -1) break;
    let nextPos = close1 + 1;
    while (nextPos < s.length && s[nextPos] === ' ') nextPos += 1;
    if (s[nextPos] !== '{') break;
    const close2 = findMatchingDelimiter(s, nextPos, '{', '}');
    if (close2 === -1) break;
    const num = s.slice(open1 + 1, close1).trim();
    const den = s.slice(nextPos + 1, close2).trim();
    s = `${s.slice(0, m.index)}((${num})/(${den}))${s.slice(close2 + 1)}`;
  }

  // Expand \sqrt[n]{x} and \sqrt{x}
  for (let pass = 0; pass < 8; pass += 1) {
    const m = s.match(/\\sqrt\s*(?:\[([^\]]+)\])?\s*\{/);
    if (!m || m.index === undefined) break;
    const open = m.index + m[0].length - 1;
    const close = findMatchingDelimiter(s, open, '{', '}');
    if (close === -1) break;
    const inner = s.slice(open + 1, close).trim();
    const nRoot = m[1]?.trim();
    const repl = nRoot ? `((${inner})^(1/(${nRoot})))` : `sqrt(${inner})`;
    s = `${s.slice(0, m.index)}${repl}${s.slice(close + 1)}`;
  }

  // Normalize Unicode √(x) or √x (e.g. √2, √(3+1))
  s = s
    .replace(/√\s*\(([^()]+)\)/g, 'sqrt($1)')
    .replace(/√\s*([a-zA-Z0-9.]+)/g, 'sqrt($1)');

  // Convert ^{expr} -> ^(expr)
  s = s.replace(/\^\{([^{}]+)\}/g, '^($1)');

  // Convert LaTeX log_{base}{val} or log_{base}(val) -> logb(base,val)
  for (let pass = 0; pass < 4; pass += 1) {
    const m = s.match(/log_\{([^{}]+)\}\s*(?:\{([^{}]+)\}|\(([^()]+)\)|([a-zA-Z0-9.]+))/);
    if (!m || m.index === undefined) break;
    const base = m[1].trim();
    const arg = (m[2] ?? m[3] ?? m[4] ?? '').trim();
    const repl = `logb(${base},${arg})`;
    s = `${s.slice(0, m.index)}${repl}${s.slice(m.index + m[0].length)}`;
  }

  // Convert Vietnamese comma decimal (e.g. 2,5 or -0,75) into dot decimal when NOT acting as coordinate/list separator
  // Wait: in math coordinates/intervals Vietnamese uses `;`, so `,` between digits is decimal!
  s = s.replace(/(\d),(\d)/g, '$1.$2');

  return s.replace(/\s+/g, '').toLowerCase();
}

/**
 * Normalize short-answer text for forgiving comparison (comma/dot decimals, spaces, signs, LaTeX fractions/roots).
 */
export function normalizeShortAnswer(val: unknown): string {
  return texToCalcSyntax(String(val ?? '')).replace(/^\+/, '');
}

type MathToken =
  | { type: 'num'; val: number }
  | { type: 'id'; val: string }
  | { type: 'op'; val: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'bar' }
  | { type: 'comma' };

function tokenizeMathExpr(raw: string): MathToken[] | null {
  const s = texToCalcSyntax(raw);
  if (!s || s.length > 160) return null;
  if (/[;<>!=]|\+-/.test(s)) return null;

  const tokens: MathToken[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let dotCount = 0;
      while (j < s.length && /[0-9.]/.test(s[j])) {
        if (s[j] === '.') dotCount += 1;
        j += 1;
      }
      if (dotCount > 1) return null;
      const num = Number(s.slice(i, j));
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', val: num });
      i = j;
      continue;
    }
    if (/[a-z]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-z]/.test(s[j])) j += 1;
      const word = s.slice(i, j);
      tokens.push({ type: 'id', val: word });
      i = j;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      tokens.push({ type: 'op', val: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === '|') {
      tokens.push({ type: 'bar' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i += 1;
      continue;
    }
    return null;
  }

  // Insert implicit multiplication (e.g. 2pi, 2sqrt(3), 2(3+1), (a)(b), pi(2))
  const withMul: MathToken[] = [];
  const canEndFactor = (t: MathToken) =>
    t.type === 'num' || t.type === 'rparen' || (t.type === 'id' && (t.val === 'pi' || t.val === 'e'));
  const canStartFactor = (t: MathToken) =>
    t.type === 'num' || t.type === 'lparen' || t.type === 'id';

  for (let k = 0; k < tokens.length; k += 1) {
    const prev = withMul[withMul.length - 1];
    const curr = tokens[k];
    if (prev && canEndFactor(prev) && canStartFactor(curr)) {
      withMul.push({ type: 'op', val: '*' });
    }
    withMul.push(curr);
  }

  return withMul;
}

/**
 * Safely evaluates pure arithmetic / elementary THPT math expressions without eval().
 * Returns null if the expression contains unknown variables (e.g., x, m) or syntax errors.
 */
export function tryEvaluateMathExpr(raw: unknown): number | null {
  const tokens = tokenizeMathExpr(String(raw ?? ''));
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek()?.type === 'op' && ((peek() as { val: string }).val === '+' || (peek() as { val: string }).val === '-')) {
      const op = (consume() as { val: string }).val;
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return Number.isFinite(left) ? left : null;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (peek()?.type === 'op' && ((peek() as { val: string }).val === '*' || (peek() as { val: string }).val === '/')) {
      const op = (consume() as { val: string }).val;
      const right = parsePower();
      if (right === null) return null;
      if (op === '/') {
        if (Math.abs(right) < 1e-12) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return Number.isFinite(left) ? left : null;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    if (peek()?.type === 'op' && (peek() as { val: string }).val === '^') {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      const res = Math.pow(base, exp);
      return Number.isFinite(res) ? res : null;
    }
    return base;
  };

  const parseUnary = (): number | null => {
    const t = peek();
    if (t?.type === 'op' && (t.val === '+' || t.val === '-')) {
      consume();
      const val = parseUnary();
      if (val === null) return null;
      return t.val === '-' ? -val : val;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const t = peek();
    if (!t) return null;

    if (t.type === 'num') {
      consume();
      return t.val;
    }
    if (t.type === 'lparen') {
      consume();
      const val = parseExpr();
      if (val === null || peek()?.type !== 'rparen') return null;
      consume();
      return val;
    }
    if (t.type === 'bar') {
      consume();
      const val = parseExpr();
      if (val === null || peek()?.type !== 'bar') return null;
      consume();
      return Math.abs(val);
    }
    if (t.type === 'id') {
      consume();
      if (t.val === 'pi') return Math.PI;
      if (t.val === 'e') return Math.E;

      // Functions
      let arg1: number | null = null;
      let arg2: number | null = null;
      if (peek()?.type === 'lparen') {
        consume();
        arg1 = parseExpr();
        if (arg1 === null) return null;
        if (t.val === 'logb' && peek()?.type === 'comma') {
          consume();
          arg2 = parseExpr();
          if (arg2 === null) return null;
        }
        if (peek()?.type !== 'rparen') return null;
        consume();
      } else {
        // Allow compact forms like `sin0` or `ln1`
        arg1 = parsePrimary();
        if (arg1 === null) return null;
      }

      switch (t.val) {
        case 'sqrt':
          return arg1 >= 0 ? Math.sqrt(arg1) : null;
        case 'abs':
          return Math.abs(arg1);
        case 'sin':
          return Math.sin(arg1);
        case 'cos':
          return Math.cos(arg1);
        case 'tan':
          return Math.tan(arg1);
        case 'cot': {
          const tv = Math.tan(arg1);
          return Math.abs(tv) > 1e-12 ? 1 / tv : null;
        }
        case 'ln':
          return arg1 > 0 ? Math.log(arg1) : null;
        case 'log':
        case 'lg':
          return arg1 > 0 ? Math.log10(arg1) : null;
        case 'logb':
          return arg1 > 0 && arg1 !== 1 && arg2 !== null && arg2 > 0
            ? Math.log(arg2) / Math.log(arg1)
            : null;
        default:
          return null;
      }
    }
    return null;
  };

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) return null;
  return result;
}

export function isShortAnswerMatch(userVal: unknown, expected?: string): boolean {
  const normUser = normalizeShortAnswer(userVal);
  const normExp = normalizeShortAnswer(expected);
  if (!normUser || !normExp) return false;
  if (normUser === normExp) return true;

  // Support multi-value answers separated by `;` (outside intervals like (1;3) or [0;2])
  const looksLikeSet = (s: string) =>
    s.includes(';') && !(/^[([]/.test(s) && /[)\]]$/.test(s));
  if (looksLikeSet(normUser) && looksLikeSet(normExp)) {
    const partsU = normUser.split(';').filter(Boolean);
    const partsE = normExp.split(';').filter(Boolean);
    if (partsU.length === partsE.length && partsU.length > 1) {
      const unmatched = [...partsE];
      for (const u of partsU) {
        const matchIdx = unmatched.findIndex((e) => isShortAnswerMatch(u, e));
        if (matchIdx === -1) return false;
        unmatched.splice(matchIdx, 1);
      }
      return unmatched.length === 0;
    }
  }

  // Evaluate both expressions numerically (handles 3/4 === 0.75 === \frac{3}{4}, 2\sqrt{3} === 2√3, \frac{\pi}{2} === pi/2)
  const numUser = tryEvaluateMathExpr(userVal);
  const numExp = tryEvaluateMathExpr(expected);
  if (numUser !== null && numExp !== null) {
    return Math.abs(numUser - numExp) < 1e-4;
  }

  return false;
}

/**
 * Official GDPT 2018 True/False partial scoring weights:
 * 1 correct statement -> 10%, 2 -> 25%, 3 -> 50%, 4 -> 100%.
 */
export function getTrueFalseCreditRatio(correctStatements: number): number {
  switch (correctStatements) {
    case 4:
      return 1;
    case 3:
      return 0.5;
    case 2:
      return 0.25;
    case 1:
      return 0.1;
    default:
      return 0;
  }
}

export interface FourPartGradeSummary {
  part1Score: number;
  part1Max: number;
  part2Score: number;
  part2Max: number;
  part3Score: number;
  part3Max: number;
  part4Score: number;
  part4Max: number;
  totalScore: number;
  maxTotalScore: number;
  correctCount: number;
  totalQuestions: number;
  hasEssay: boolean;
  status: 'graded' | 'pending_grading';
}

export function gradeFourPartExam(
  questions: Question[],
  answers: Record<string, number | string | Array<boolean | null>>
): FourPartGradeSummary {
  const hasExplicitPts = questions.some((q) => typeof q.points === 'number' && q.points > 0);
  const hasMultipleTypes =
    new Set(questions.map((q) => q.questionType || 'mcq')).size > 1;
  const useWeightedPts = hasExplicitPts || hasMultipleTypes;

  let rawP1 = 0;
  let rawP1Max = 0;
  let rawP2 = 0;
  let rawP2Max = 0;
  let rawP3 = 0;
  let rawP3Max = 0;
  let rawP4Max = 0;
  let correctCount = 0;
  let hasEssay = false;

  for (const q of questions) {
    const qt: QuestionType = q.questionType || 'mcq';
    const qPt = useWeightedPts ? (q.points ?? DEFAULT_PART_POINTS[qt]) : 1;

    if (qt === 'mcq') {
      rawP1Max += qPt;
      if (answers[q.id] === q.correctIndex) {
        correctCount++;
        rawP1 += qPt;
      }
    } else if (qt === 'true_false') {
      rawP2Max += qPt;
      if (Array.isArray(q.trueFalseItems)) {
        const picked = Array.isArray(answers[q.id])
          ? (answers[q.id] as Array<boolean | null>)
          : [];
        let subOk = 0;
        for (let i = 0; i < 4; i++) {
          if (picked[i] === q.trueFalseItems[i]?.isTrue) subOk++;
        }
        if (subOk === 4) correctCount++;
        rawP2 += getTrueFalseCreditRatio(subOk) * qPt;
      }
    } else if (qt === 'short_answer') {
      rawP3Max += qPt;
      if (isShortAnswerMatch(answers[q.id], q.shortAnswer)) {
        correctCount++;
        rawP3 += qPt;
      }
    } else if (qt === 'essay') {
      hasEssay = true;
      rawP4Max += qPt;
    }
  }

  // If pure legacy MCQ without explicit points, scale cleanly to 10-point scale
  if (!useWeightedPts && rawP1Max > 0) {
    const scale = 10 / rawP1Max;
    const part1Score = Number((rawP1 * scale).toFixed(2));
    return {
      part1Score,
      part1Max: 10,
      part2Score: 0,
      part2Max: 0,
      part3Score: 0,
      part3Max: 0,
      part4Score: 0,
      part4Max: 0,
      totalScore: part1Score,
      maxTotalScore: 10,
      correctCount,
      totalQuestions: Math.max(1, questions.length),
      hasEssay: false,
      status: 'graded',
    };
  }

  const part1Score = Number(rawP1.toFixed(2));
  const part1Max = Number(rawP1Max.toFixed(2));
  const part2Score = Number(rawP2.toFixed(2));
  const part2Max = Number(rawP2Max.toFixed(2));
  const part3Score = Number(rawP3.toFixed(2));
  const part3Max = Number(rawP3Max.toFixed(2));
  const part4Max = Number(rawP4Max.toFixed(2));
  const totalScore = Number((part1Score + part2Score + part3Score).toFixed(2));
  const maxTotalScore = Number(Math.max(1, part1Max + part2Max + part3Max + part4Max).toFixed(2));

  return {
    part1Score,
    part1Max,
    part2Score,
    part2Max,
    part3Score,
    part3Max,
    part4Score: 0,
    part4Max,
    totalScore,
    maxTotalScore,
    correctCount,
    totalQuestions: Math.max(1, questions.length),
    hasEssay,
    status: hasEssay ? 'pending_grading' : 'graded',
  };
}

export interface AssignmentGradeSummary {
  part1Score: number;
  part1Max: number;
  part2Score: number;
  part2Max: number;
  part3Score: number;
  part3Max: number;
  mcqScore: number;
  mcqMaxScore: number;
  essayMaxScore: number;
  totalScore: number;
  maxTotalScore: number;
  hasEssays: boolean;
  status: 'graded' | 'pending_grading';
}

/**
 * Auto-grades all 3 objective parts of an Assignment:
 * - Part I: 4-option MCQ (mcq)
 * - Part II: True/False 4-statement items (true_false, GDPT 2018 10/25/50/100% scale)
 * - Part III: Short answer (short_answer, forgiving LaTeX/fraction/decimal math equivalence)
 * Only Part IV (essayPrompts) remains for teacher manual grading.
 */
export function gradeAssignmentSubmission(params: {
  objectiveQuestions: Question[];
  mcqAnswers: Record<string, number | string | Array<boolean | null>>;
  essayPrompts: Array<{ id: string; prompt: string; maxPoints: number }>;
}): AssignmentGradeSummary {
  const { objectiveQuestions, mcqAnswers, essayPrompts } = params;
  const essayMaxScore = Number(
    essayPrompts.reduce((sum, ep) => sum + (Number(ep.maxPoints) || 0), 0).toFixed(2)
  );
  const hasEssays = essayPrompts.length > 0;

  if (objectiveQuestions.length === 0) {
    return {
      part1Score: 0,
      part1Max: 0,
      part2Score: 0,
      part2Max: 0,
      part3Score: 0,
      part3Max: 0,
      mcqScore: 0,
      mcqMaxScore: 0,
      essayMaxScore,
      totalScore: 0,
      maxTotalScore: essayMaxScore,
      hasEssays,
      status: hasEssays ? 'pending_grading' : 'graded',
    };
  }

  const hasExplicitPts = objectiveQuestions.some(
    (q) => typeof q.points === 'number' && q.points > 0
  );
  const hasNonMcq = objectiveQuestions.some(
    (q) => (q.questionType || 'mcq') !== 'mcq'
  );

  let part1Score = 0;
  let part1Max = 0;
  let part2Score = 0;
  let part2Max = 0;
  let part3Score = 0;
  let part3Max = 0;

  if (hasExplicitPts || hasNonMcq) {
    const fourPart = gradeFourPartExam(objectiveQuestions, mcqAnswers);
    part1Score = fourPart.part1Score;
    part1Max = fourPart.part1Max;
    part2Score = fourPart.part2Score;
    part2Max = fourPart.part2Max;
    part3Score = fourPart.part3Score;
    part3Max = fourPart.part3Max;
  } else {
    // Pure legacy MCQ without explicit points: scale cleanly to remaining points out of 10
    const targetMcqMax = Math.max(0, Number((10 - essayMaxScore).toFixed(2))) || 10;
    let correctMcq = 0;
    for (const q of objectiveQuestions) {
      if (mcqAnswers[q.id] === q.correctIndex) correctMcq++;
    }
    part1Max = targetMcqMax;
    part1Score = Number(((correctMcq / objectiveQuestions.length) * targetMcqMax).toFixed(2));
  }

  const mcqScore = Number((part1Score + part2Score + part3Score).toFixed(2));
  const mcqMaxScore = Number((part1Max + part2Max + part3Max).toFixed(2));
  const maxTotalScore = Number((mcqMaxScore + essayMaxScore).toFixed(2));

  return {
    part1Score,
    part1Max,
    part2Score,
    part2Max,
    part3Score,
    part3Max,
    mcqScore,
    mcqMaxScore,
    essayMaxScore,
    totalScore: mcqScore,
    maxTotalScore,
    hasEssays,
    status: hasEssays ? 'pending_grading' : 'graded',
  };
}


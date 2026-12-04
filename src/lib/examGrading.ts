import type { Question, QuestionType } from '../types.ts';

export const DEFAULT_PART_POINTS: Record<QuestionType, number> = {
  mcq: 0.25,
  true_false: 1.0,
  short_answer: 0.5,
  essay: 1.0,
};

/**
 * Normalize short-answer text for forgiving comparison (comma/dot decimals, spaces, signs).
 */
export function normalizeShortAnswer(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/,/g, '.')
    .replace(/\s+/g, '')
    .replace(/^\+/, '');
}

export function isShortAnswerMatch(userVal: unknown, expected?: string): boolean {
  const normUser = normalizeShortAnswer(userVal);
  const normExp = normalizeShortAnswer(expected);
  if (!normUser || !normExp) return false;
  if (normUser === normExp) return true;
  const numUser = Number(normUser);
  const numExp = Number(normExp);
  if (Number.isFinite(numUser) && Number.isFinite(numExp)) {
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

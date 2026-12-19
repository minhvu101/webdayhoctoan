export type OmrTemplateId = 'bw_10_11' | 'color_12';

export type OmrMcqChoice = 'A' | 'B' | 'C' | 'D' | '' | 'MULTI';
export type OmrTfChoice = 'D' | 'S' | '' | 'MULTI';

export interface OmrTfAnswer {
  a: OmrTfChoice;
  b: OmrTfChoice;
  c: OmrTfChoice;
  d: OmrTfChoice;
}

export interface OmrScoringConfig {
  part1PerQuestion: number;
  part2FullScore: number;
  useMoetTieredPart2: boolean;
  part3PerQuestion: number;
}

export interface OmrTemplateConfig {
  id: OmrTemplateId;
  label: string;
  shortLabel: string;
  gradeLabel: string;
  badge: string;
  description: string;
  previewImage: string;
  sbdDigits: number;
  examCodeDigits: number;
  part1Count: number;
  part2Count: number;
  part3Count: number;
  defaultScoring: OmrScoringConfig;
  accentClass: string;
}

export const OMR_TEMPLATES: Record<OmrTemplateId, OmrTemplateConfig> = {
  bw_10_11: {
    id: 'bw_10_11',
    label: 'Khối 10 & 11 — Bản mẫu trắng đen',
    shortLabel: 'Khối 10–11 (Trắng đen)',
    gradeLabel: 'Khối 10 · 11',
    badge: '18 TN · 4 Đ/S · 6 TLN',
    description: 'SBD 6 cột · Mã đề 3 cột · Phần I: 18 câu · Phần II: 4 câu Đ/S · Phần III: 6 câu 4 ô',
    previewImage: '/assets/aistudio/image_30d5110f.png',
    sbdDigits: 6,
    examCodeDigits: 3,
    part1Count: 18,
    part2Count: 4,
    part3Count: 6,
    defaultScoring: {
      part1PerQuestion: 0.25,
      part2FullScore: 1,
      useMoetTieredPart2: true,
      part3PerQuestion: 0.25,
    },
    accentClass: 'border-slate-300 bg-slate-50 text-slate-800',
  },
  color_12: {
    id: 'color_12',
    label: 'Khối 12 — Bản mẫu màu hồng',
    shortLabel: 'Khối 12 (Bản màu)',
    gradeLabel: 'Khối 12',
    badge: '40 TN · 8 Đ/S · 6 TLN',
    description: 'SBD 8 cột · Mã đề 4 cột · Phần I: 40 câu · Phần II: 8 câu Đ/S · Phần III: 6 câu 4 ô',
    previewImage: '/assets/aistudio/image_348a5d04.png',
    sbdDigits: 8,
    examCodeDigits: 4,
    part1Count: 40,
    part2Count: 8,
    part3Count: 6,
    defaultScoring: {
      part1PerQuestion: 0.25,
      part2FullScore: 1,
      useMoetTieredPart2: true,
      part3PerQuestion: 0.5,
    },
    accentClass: 'border-rose-300 bg-rose-50 text-rose-800',
  },
};

export interface OmrScoringPreset {
  id: string;
  label: string;
  hint: string;
  scoring: OmrScoringConfig;
}

export const OMR_SCORING_PRESETS: OmrScoringPreset[] = [
  {
    id: '18_4_6_10',
    label: 'Phiếu 18/4/6 = 10đ',
    hint: 'P.I: 0,25đ · P.II: bậc thang 1đ · P.III: 0,25đ',
    scoring: {
      part1PerQuestion: 0.25,
      part2FullScore: 1,
      useMoetTieredPart2: true,
      part3PerQuestion: 0.25,
    },
  },
  {
    id: '12_4_6_10',
    label: 'Toán THPT 2025 (12/4/6 = 10đ)',
    hint: 'P.I: 0,25đ · P.II: bậc thang 1đ · P.III: 0,5đ',
    scoring: {
      part1PerQuestion: 0.25,
      part2FullScore: 1,
      useMoetTieredPart2: true,
      part3PerQuestion: 0.5,
    },
  },
  {
    id: '40_mcq_10',
    label: '40 câu trắc nghiệm = 10đ',
    hint: 'P.I: 0,25đ · Không tính P.II & P.III',
    scoring: {
      part1PerQuestion: 0.25,
      part2FullScore: 0,
      useMoetTieredPart2: true,
      part3PerQuestion: 0,
    },
  },
];

export interface OmrAnswerKey {
  examCode: string;
  part1: Record<string, Exclude<OmrMcqChoice, 'MULTI'>>;
  part2: Record<string, OmrTfAnswer>;
  part3: Record<string, string>;
}

export interface OmrExam {
  id: string;
  title: string;
  grade: '10' | '11' | '12';
  targetClass: string;
  templateId: OmrTemplateId;
  scoring: OmrScoringConfig;
  answerKeys: OmrAnswerKey[];
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface OmrExamWithStats extends OmrExam {
  resultCount: number;
  avgScore: number | null;
}

export interface OmrScanRawAnswers {
  detectedTemplate: OmrTemplateId;
  sbd: string;
  studentName: string;
  studentClass: string;
  examCode: string;
  part1: Record<string, OmrMcqChoice>;
  part2: Record<string, OmrTfAnswer>;
  part3: Record<string, string>;
  warnings: string[];
}

export interface OmrScanResult {
  id: string;
  omrExamId: string;
  sbd: string;
  studentName: string;
  studentClass: string;
  examCode: string;
  matchedExamCode: string | null;
  detectedTemplate: OmrTemplateId;
  part1: Record<string, OmrMcqChoice>;
  part2: Record<string, OmrTfAnswer>;
  part3: Record<string, string>;
  part1Correct: number;
  part1Total: number;
  part1Score: number;
  part1Max: number;
  part2Score: number;
  part2Max: number;
  part3Correct: number;
  part3Total: number;
  part3Score: number;
  part3Max: number;
  totalScore: number;
  maxTotalScore: number;
  warnings: string[];
  manuallyEdited?: boolean;
  createdAt: string;
  createdBy: string;
}

export interface OmrPart1GradeItem {
  q: number;
  student: OmrMcqChoice;
  key: string;
  status: 'correct' | 'wrong' | 'blank' | 'multi' | 'skipped';
  score: number;
  maxScore: number;
}

export interface OmrPart2GradeItem {
  q: number;
  student: OmrTfAnswer;
  key: OmrTfAnswer;
  correctSubCount: number;
  activeSubCount: number;
  score: number;
  maxScore: number;
  skipped: boolean;
}

export interface OmrPart3GradeItem {
  q: number;
  student: string;
  key: string;
  status: 'correct' | 'wrong' | 'blank' | 'multi' | 'skipped';
  score: number;
  maxScore: number;
}

export interface OmrGradedBreakdown {
  matchedExamCode: string | null;
  part1Items: OmrPart1GradeItem[];
  part2Items: OmrPart2GradeItem[];
  part3Items: OmrPart3GradeItem[];
  part1Correct: number;
  part1Total: number;
  part1Score: number;
  part1Max: number;
  part2Score: number;
  part2Max: number;
  part3Correct: number;
  part3Total: number;
  part3Score: number;
  part3Max: number;
  totalScore: number;
  maxTotalScore: number;
  warnings: string[];
}

export function roundOmrScore(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function formatOmrScore(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return roundOmrScore(value).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

export function normalizeOmrExamCode(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase();
}

export function normalizeOmrSbd(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^0-9A-Za-z]/g, '');
}

export function normalizeOmrMcq(raw: unknown): OmrMcqChoice {
  const s = String(raw || '')
    .trim()
    .toUpperCase();
  if (s === 'MULTI' || s === 'DOUBLE' || s === 'MULTIPLE' || s.length > 1 && /^[ABCD,;/\s]+$/.test(s)) {
    return 'MULTI';
  }
  if (s === 'A' || s === 'B' || s === 'C' || s === 'D') return s;
  return '';
}

export function normalizeOmrTf(raw: unknown): OmrTfChoice {
  const s = String(raw || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (s === 'MULTI' || s === 'DOUBLE' || s === 'DS' || s === 'SD') return 'MULTI';
  if (s === 'D' || s === 'DUNG' || s === 'TRUE' || s === 'T' || s === 'Đ') return 'D';
  if (s === 'S' || s === 'SAI' || s === 'FALSE' || s === 'F') return 'S';
  return '';
}

export function normalizeOmrShortAnswer(raw: string): string {
  let s = String(raw || '')
    .trim()
    .replace(/−|–|—/g, '-')
    .replace(/,/g, '.')
    .replace(/\s+/g, '');
  if (!s) return '';
  if (s.toUpperCase() === 'MULTI') return 'MULTI';

  // Canonicalize plain numeric strings so "-2.50" === "-2.5" === "-2,5" and "12.0" === "12"
  if (/^[+-]?\d+(\.\d+)?$/.test(s)) {
    const neg = s.startsWith('-');
    const clean = s.replace(/^[+-]/, '');
    const [intPartRaw, fracPartRaw] = clean.split('.');
    const intPart = intPartRaw.replace(/^0+(?=\d)/, '') || '0';
    const fracPart = (fracPartRaw || '').replace(/0+$/, '');
    const combined = fracPart ? `${intPart}.${fracPart}` : intPart;
    if (combined === '0') return '0';
    return neg ? `-${combined}` : combined;
  }
  return s.toUpperCase();
}

export function isOmrShortAnswerMatch(studentRaw: string, keyRaw: string): boolean {
  const studentNorm = normalizeOmrShortAnswer(studentRaw);
  if (!studentNorm || studentNorm === 'MULTI') return false;
  const alternatives = String(keyRaw || '')
    .split('|')
    .map((part) => normalizeOmrShortAnswer(part))
    .filter(Boolean);
  if (alternatives.length === 0) return false;
  return alternatives.includes(studentNorm);
}

export function getOmrPart2CreditRatio(correctSubCount: number): number {
  if (correctSubCount === 4) return 1;
  if (correctSubCount === 3) return 0.5;
  if (correctSubCount === 2) return 0.25;
  if (correctSubCount === 1) return 0.1;
  return 0;
}

export function createEmptyTfAnswer(): OmrTfAnswer {
  return { a: '', b: '', c: '', d: '' };
}

export function createEmptyAnswerKey(templateId: OmrTemplateId, examCode = '101'): OmrAnswerKey {
  const tpl = OMR_TEMPLATES[templateId];
  const part1: OmrAnswerKey['part1'] = {};
  for (let i = 1; i <= tpl.part1Count; i++) part1[String(i)] = '';
  const part2: OmrAnswerKey['part2'] = {};
  for (let i = 1; i <= tpl.part2Count; i++) part2[String(i)] = createEmptyTfAnswer();
  const part3: OmrAnswerKey['part3'] = {};
  for (let i = 1; i <= tpl.part3Count; i++) part3[String(i)] = '';
  return {
    examCode: normalizeOmrExamCode(examCode) || (templateId === 'color_12' ? '1201' : '101'),
    part1,
    part2,
    part3,
  };
}

export function computeAnswerKeyMaxScore(
  key: OmrAnswerKey | undefined,
  templateId: OmrTemplateId,
  scoring: OmrScoringConfig
): { part1Max: number; part2Max: number; part3Max: number; totalMax: number; p1Count: number; p2Count: number; p3Count: number } {
  if (!key) {
    return { part1Max: 0, part2Max: 0, part3Max: 0, totalMax: 0, p1Count: 0, p2Count: 0, p3Count: 0 };
  }
  const tpl = OMR_TEMPLATES[templateId];
  let p1Count = 0;
  for (let i = 1; i <= tpl.part1Count; i++) {
    const k = normalizeOmrMcq(key.part1?.[String(i)]);
    if (k && k !== 'MULTI') p1Count++;
  }
  let p2Count = 0;
  for (let i = 1; i <= tpl.part2Count; i++) {
    const ans = key.part2?.[String(i)];
    if (!ans) continue;
    const hasAny = (['a', 'b', 'c', 'd'] as const).some((sub) => {
      const v = normalizeOmrTf(ans[sub]);
      return v === 'D' || v === 'S';
    });
    if (hasAny) p2Count++;
  }
  let p3Count = 0;
  for (let i = 1; i <= tpl.part3Count; i++) {
    if (String(key.part3?.[String(i)] || '').trim()) p3Count++;
  }
  const part1Max = roundOmrScore(p1Count * (Number(scoring.part1PerQuestion) || 0));
  const part2Max = roundOmrScore(p2Count * (Number(scoring.part2FullScore) || 0));
  const part3Max = roundOmrScore(p3Count * (Number(scoring.part3PerQuestion) || 0));
  return {
    part1Max,
    part2Max,
    part3Max,
    totalMax: roundOmrScore(part1Max + part2Max + part3Max),
    p1Count,
    p2Count,
    p3Count,
  };
}

export function findMatchingAnswerKey(
  exam: OmrExam,
  rawExamCode: string
): { key: OmrAnswerKey | null; matchedCode: string | null; warning: string | null } {
  const keys = Array.isArray(exam.answerKeys) ? exam.answerKeys : [];
  if (keys.length === 0) {
    return { key: null, matchedCode: null, warning: 'Đề chấm chưa có đáp án nào.' };
  }
  const normalizedTarget = normalizeOmrExamCode(rawExamCode);
  if (normalizedTarget) {
    const exact = keys.find((k) => normalizeOmrExamCode(k.examCode) === normalizedTarget);
    if (exact) {
      return { key: exact, matchedCode: exact.examCode, warning: null };
    }
    // Try stripping leading zeros (e.g., "0101" vs "101")
    const stripped = normalizedTarget.replace(/^0+(?=\d)/, '');
    const fuzzy = keys.find(
      (k) => normalizeOmrExamCode(k.examCode).replace(/^0+(?=\d)/, '') === stripped
    );
    if (fuzzy) {
      return {
        key: fuzzy,
        matchedCode: fuzzy.examCode,
        warning: `Mã đề đọc được "${rawExamCode}" đã tự khớp với mã "${fuzzy.examCode}" — thầy kiểm tra lại giúp em.`,
      };
    }
    if (keys.length === 1) {
      return {
        key: keys[0],
        matchedCode: keys[0].examCode,
        warning: `Mã đề đọc được "${rawExamCode}" chưa khớp danh sách — tạm chấm theo mã đề duy nhất "${keys[0].examCode}".`,
      };
    }
    return {
      key: keys[0],
      matchedCode: keys[0].examCode,
      warning: `Không tìm thấy mã đề "${rawExamCode}" — đang tạm chấm theo mã "${keys[0].examCode}". Thầy chọn lại mã đề đúng nhé.`,
    };
  }

  if (keys.length === 1) {
    return {
      key: keys[0],
      matchedCode: keys[0].examCode,
      warning: 'Không đọc được Mã đề trên phiếu — đã tạm chấm theo mã đề duy nhất.',
    };
  }

  return {
    key: keys[0],
    matchedCode: keys[0].examCode,
    warning: `Không đọc được Mã đề trên phiếu — đang tạm chấm theo mã "${keys[0].examCode}". Thầy chọn lại mã đề đúng nhé.`,
  };
}

export function gradeOmrSheet(params: {
  exam: OmrExam;
  examCode: string;
  part1: Record<string, OmrMcqChoice>;
  part2: Record<string, OmrTfAnswer>;
  part3: Record<string, string>;
}): OmrGradedBreakdown {
  const { exam } = params;
  const tpl = OMR_TEMPLATES[exam.templateId];
  const scoring = exam.scoring || tpl.defaultScoring;
  const { key, matchedCode, warning: matchWarning } = findMatchingAnswerKey(exam, params.examCode);

  const warnings: string[] = [];
  if (matchWarning) warnings.push(matchWarning);

  const part1Items: OmrPart1GradeItem[] = [];
  let part1Correct = 0;
  let part1Total = 0;
  let part1ScoreRaw = 0;
  let part1MultiCount = 0;
  const p1Weight = Number(scoring.part1PerQuestion) || 0;

  for (let i = 1; i <= tpl.part1Count; i++) {
    const kStr = String(i);
    const expected = normalizeOmrMcq(key?.part1?.[kStr]);
    const student = normalizeOmrMcq(params.part1?.[kStr]);
    if (!expected || expected === 'MULTI' || p1Weight <= 0) {
      part1Items.push({
        q: i,
        student,
        key: expected === 'MULTI' ? '' : expected,
        status: 'skipped',
        score: 0,
        maxScore: 0,
      });
      continue;
    }
    part1Total++;
    if (student === 'MULTI') {
      part1MultiCount++;
      part1Items.push({ q: i, student, key: expected, status: 'multi', score: 0, maxScore: p1Weight });
    } else if (!student) {
      part1Items.push({ q: i, student, key: expected, status: 'blank', score: 0, maxScore: p1Weight });
    } else if (student === expected) {
      part1Correct++;
      part1ScoreRaw += p1Weight;
      part1Items.push({ q: i, student, key: expected, status: 'correct', score: p1Weight, maxScore: p1Weight });
    } else {
      part1Items.push({ q: i, student, key: expected, status: 'wrong', score: 0, maxScore: p1Weight });
    }
  }
  if (part1MultiCount > 0) {
    warnings.push(`Phần I có ${part1MultiCount} câu tô đúp/nghi ngờ nhiều đáp án (tính 0 điểm).`);
  }

  const part2Items: OmrPart2GradeItem[] = [];
  let part2ScoreRaw = 0;
  let part2ActiveQuestions = 0;
  let part2MultiCount = 0;
  const p2Weight = Number(scoring.part2FullScore) || 0;

  for (let i = 1; i <= tpl.part2Count; i++) {
    const kStr = String(i);
    const rawKey = key?.part2?.[kStr] || createEmptyTfAnswer();
    const rawStu = params.part2?.[kStr] || createEmptyTfAnswer();
    const normKey: OmrTfAnswer = {
      a: normalizeOmrTf(rawKey.a),
      b: normalizeOmrTf(rawKey.b),
      c: normalizeOmrTf(rawKey.c),
      d: normalizeOmrTf(rawKey.d),
    };
    const normStu: OmrTfAnswer = {
      a: normalizeOmrTf(rawStu.a),
      b: normalizeOmrTf(rawStu.b),
      c: normalizeOmrTf(rawStu.c),
      d: normalizeOmrTf(rawStu.d),
    };
    const activeSubs = (['a', 'b', 'c', 'd'] as const).filter(
      (sub) => normKey[sub] === 'D' || normKey[sub] === 'S'
    );
    if (activeSubs.length === 0 || p2Weight <= 0) {
      part2Items.push({
        q: i,
        student: normStu,
        key: normKey,
        correctSubCount: 0,
        activeSubCount: 0,
        score: 0,
        maxScore: 0,
        skipped: true,
      });
      continue;
    }
    part2ActiveQuestions++;
    let correctSubs = 0;
    for (const sub of activeSubs) {
      if (normStu[sub] === 'MULTI') {
        part2MultiCount++;
      } else if (normStu[sub] === normKey[sub]) {
        correctSubs++;
      }
    }
    const qScore = scoring.useMoetTieredPart2
      ? p2Weight * getOmrPart2CreditRatio(correctSubs)
      : p2Weight * (correctSubs / activeSubs.length);
    part2ScoreRaw += qScore;
    part2Items.push({
      q: i,
      student: normStu,
      key: normKey,
      correctSubCount: correctSubs,
      activeSubCount: activeSubs.length,
      score: roundOmrScore(qScore),
      maxScore: p2Weight,
      skipped: false,
    });
  }
  if (part2MultiCount > 0) {
    warnings.push(`Phần II có ${part2MultiCount} ý tô cả Đúng & Sai.`);
  }

  const part3Items: OmrPart3GradeItem[] = [];
  let part3Correct = 0;
  let part3Total = 0;
  let part3ScoreRaw = 0;
  const p3Weight = Number(scoring.part3PerQuestion) || 0;

  for (let i = 1; i <= tpl.part3Count; i++) {
    const kStr = String(i);
    const expected = String(key?.part3?.[kStr] || '').trim();
    const student = String(params.part3?.[kStr] || '').trim();
    if (!expected || p3Weight <= 0) {
      part3Items.push({
        q: i,
        student,
        key: expected,
        status: 'skipped',
        score: 0,
        maxScore: 0,
      });
      continue;
    }
    part3Total++;
    const normStu = normalizeOmrShortAnswer(student);
    if (normStu === 'MULTI') {
      part3Items.push({ q: i, student, key: expected, status: 'multi', score: 0, maxScore: p3Weight });
    } else if (!normStu) {
      part3Items.push({ q: i, student, key: expected, status: 'blank', score: 0, maxScore: p3Weight });
    } else if (isOmrShortAnswerMatch(student, expected)) {
      part3Correct++;
      part3ScoreRaw += p3Weight;
      part3Items.push({ q: i, student, key: expected, status: 'correct', score: p3Weight, maxScore: p3Weight });
    } else {
      part3Items.push({ q: i, student, key: expected, status: 'wrong', score: 0, maxScore: p3Weight });
    }
  }

  const part1Max = roundOmrScore(part1Total * p1Weight);
  const part2Max = roundOmrScore(part2ActiveQuestions * p2Weight);
  const part3Max = roundOmrScore(part3Total * p3Weight);
  const part1Score = roundOmrScore(part1ScoreRaw);
  const part2Score = roundOmrScore(part2ScoreRaw);
  const part3Score = roundOmrScore(part3ScoreRaw);

  return {
    matchedExamCode: matchedCode,
    part1Items,
    part2Items,
    part3Items,
    part1Correct,
    part1Total,
    part1Score,
    part1Max,
    part2Score,
    part2Max,
    part3Correct,
    part3Total,
    part3Score,
    part3Max,
    totalScore: roundOmrScore(part1Score + part2Score + part3Score),
    maxTotalScore: roundOmrScore(part1Max + part2Max + part3Max),
    warnings,
  };
}

/** Parse pasted Phần I string like "ABCDAB..." or "1A 2B 3C 4.D" */
export function parseBulkPart1Key(
  raw: string,
  maxCount: number
): Record<string, Exclude<OmrMcqChoice, 'MULTI'>> {
  const result: Record<string, Exclude<OmrMcqChoice, 'MULTI'>> = {};
  for (let i = 1; i <= maxCount; i++) result[String(i)] = '';

  const text = String(raw || '').toUpperCase();
  const numberedMatches = [...text.matchAll(/(\d{1,2})\s*[.):\-]?\s*([ABCD])/g)];
  if (numberedMatches.length >= 2) {
    for (const m of numberedMatches) {
      const idx = Number(m[1]);
      if (idx >= 1 && idx <= maxCount) {
        result[String(idx)] = m[2] as 'A' | 'B' | 'C' | 'D';
      }
    }
    return result;
  }

  const letters = text.replace(/[^ABCD]/g, '').slice(0, maxCount);
  for (let i = 0; i < letters.length; i++) {
    result[String(i + 1)] = letters[i] as 'A' | 'B' | 'C' | 'D';
  }
  return result;
}

/** Parse pasted Phần II string like "DSDS, SDDS" or "ĐSĐS SĐĐS" */
export function parseBulkPart2Key(
  raw: string,
  maxCount: number
): Record<string, OmrTfAnswer> {
  const result: Record<string, OmrTfAnswer> = {};
  for (let i = 1; i <= maxCount; i++) result[String(i)] = createEmptyTfAnswer();

  const normalized = String(raw || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/Đ/g, 'D');

  const compactTokens = normalized.split(/[\n,;|\t]+/).map((t) => t.replace(/[^DS]/g, '')).filter(Boolean);
  if (compactTokens.length >= 1 && compactTokens.every((t) => t.length === 4)) {
    for (let i = 0; i < Math.min(compactTokens.length, maxCount); i++) {
      const tok = compactTokens[i];
      result[String(i + 1)] = {
        a: tok[0] as 'D' | 'S',
        b: tok[1] as 'D' | 'S',
        c: tok[2] as 'D' | 'S',
        d: tok[3] as 'D' | 'S',
      };
    }
    return result;
  }

  const stream = normalized.replace(/[^DS]/g, '');
  for (let i = 0; i < maxCount; i++) {
    const chunk = stream.slice(i * 4, i * 4 + 4);
    if (chunk.length === 0) break;
    result[String(i + 1)] = {
      a: (chunk[0] || '') as 'D' | 'S' | '',
      b: (chunk[1] || '') as 'D' | 'S' | '',
      c: (chunk[2] || '') as 'D' | 'S' | '',
      d: (chunk[3] || '') as 'D' | 'S' | '',
    };
  }
  return result;
}

/** Parse pasted Phần III string like "-2,5; 12; 3.4; 0" */
export function parseBulkPart3Key(raw: string, maxCount: number): Record<string, string> {
  const result: Record<string, string> = {};
  for (let i = 1; i <= maxCount; i++) result[String(i)] = '';

  const tokens = String(raw || '')
    .split(/[;\n\t]+/)
    .map((t) => t.replace(/^\d{1,2}\s*[.):\-]\s*/, '').trim())
    .filter(Boolean);
  for (let i = 0; i < Math.min(tokens.length, maxCount); i++) {
    result[String(i + 1)] = tokens[i].slice(0, 12);
  }
  return result;
}

import { isShortAnswerMatch } from './examGrading.ts';
import type {
  OnlineExamAttempt,
  OnlineExamCategory,
  OnlineExamRoom,
  Question,
  QuestionType,
} from '../types.ts';

export const ONLINE_EXAM_CATEGORIES: Array<{
  id: OnlineExamCategory;
  label: string;
  shortLabel: string;
  subtitle: string;
  defaultDuration: number;
  defaultMode: 'exam' | 'practice';
  defaultTerm: string;
}> = [
  {
    id: 'quick_test',
    label: 'Kiểm tra nhanh (15 – 20 phút)',
    shortLabel: 'Kiểm tra 15–20p',
    subtitle: 'Kiểm tra thường xuyên tại lớp hoặc ở nhà · Bấm giờ chặt chẽ, tự thu bài khi hết giờ',
    defaultDuration: 20,
    defaultMode: 'exam',
    defaultTerm: 'Kiểm tra 20 phút',
  },
  {
    id: 'midterm_final',
    label: 'Ôn thi Giữa kỳ & Cuối kỳ',
    shortLabel: 'Giữa kỳ & Cuối kỳ',
    subtitle: 'Đề rèn luyện định kỳ Khối 10, 11, 12 theo Học kỳ I & Học kỳ II (45 – 90 phút)',
    defaultDuration: 90,
    defaultMode: 'practice',
    defaultTerm: 'Ôn thi Cuối kỳ',
  },
  {
    id: 'thpt_qg',
    label: 'Luyện đề THPT Quốc gia (Khối 12)',
    shortLabel: 'THPT Quốc gia 12',
    subtitle: 'Chuẩn cấu trúc Bộ GD&ĐT 90 phút: Trắc nghiệm 4 lựa chọn · Đúng/Sai · Trả lời ngắn',
    defaultDuration: 90,
    defaultMode: 'practice',
    defaultTerm: 'Thi thử THPT Quốc gia',
  },
];

export const DURATION_PRESETS = [15, 20, 45, 90] as const;

export function getCategoryMeta(cat: OnlineExamCategory) {
  return ONLINE_EXAM_CATEGORIES.find((c) => c.id === cat) ?? ONLINE_EXAM_CATEGORIES[0];
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items];
  const rand = mulberry32(hashSeed(seedStr));
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export interface PreparedExamQuestion {
  question: Question;
  /** For shuffled MCQ options: displayedIndex -> canonicalIndex */
  optionOrder: [number, number, number, number];
}

/**
 * Prepares questions for a student session in a room:
 * - Groups into official 4-part order (MCQ -> True/False -> Short Answer -> Essay)
 * - Deterministically shuffles question order within each part when room.shuffleQuestions is on
 * - Deterministically shuffles MCQ A/B/C/D order when room.shuffleOptions is on
 */
export function prepareStudentExamQuestions(
  rawQuestions: Question[],
  room: Pick<OnlineExamRoom, 'id' | 'shuffleQuestions' | 'shuffleOptions'>,
  studentKey: string
): PreparedExamQuestion[] {
  const byType: Record<QuestionType, Question[]> = {
    mcq: [],
    true_false: [],
    short_answer: [],
    essay: [],
  };

  for (const q of rawQuestions) {
    const qt: QuestionType = q.questionType || 'mcq';
    byType[qt].push(q);
  }

  const orderedParts: QuestionType[] = ['mcq', 'true_false', 'short_answer', 'essay'];
  const result: PreparedExamQuestion[] = [];

  for (const part of orderedParts) {
    const list = room.shuffleQuestions
      ? seededShuffle(byType[part], `${room.id}:${studentKey}:${part}`)
      : byType[part];

    for (const q of list) {
      let optionOrder: [number, number, number, number] = [0, 1, 2, 3];
      if (part === 'mcq' && room.shuffleOptions) {
        const shuffled = seededShuffle([0, 1, 2, 3], `${room.id}:${studentKey}:opt:${q.id}`);
        optionOrder = [shuffled[0], shuffled[1], shuffled[2], shuffled[3]];
      }
      result.push({ question: q, optionOrder });
    }
  }

  return result;
}

export function formatClockMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationVi(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs} giây`;
  if (secs === 0) return `${mins} phút`;
  return `${mins} phút ${secs} giây`;
}

export function isQuestionAnswered(
  q: Question,
  val: number | string | Array<boolean | null> | undefined,
  attachmentsCount = 0
): boolean {
  const qt: QuestionType = q.questionType || 'mcq';
  if (qt === 'mcq') return typeof val === 'number' && val >= 0 && val <= 3;
  if (qt === 'true_false') {
    return Array.isArray(val) && val.some((item) => item === true || item === false);
  }
  if (qt === 'short_answer') {
    return typeof val === 'string' && val.trim().length > 0;
  }
  // essay
  return (typeof val === 'string' && val.trim().length > 0) || attachmentsCount > 0;
}

export interface QuestionMissStat {
  questionId: string;
  index: number;
  questionType: QuestionType;
  topic: string;
  content: string;
  correctCount: number;
  wrongCount: number;
  totalAttempts: number;
  wrongRate: number;
}

export interface RoomAnalyticsSummary {
  totalAttempts: number;
  uniqueStudents: number;
  avgScore: number;
  highestScore: number;
  lowestScore: number;
  tabWarningCount: number;
  autoSubmittedCount: number;
  ratingCounts: {
    tot: number;
    kha: number;
    dat: number;
    chuaDat: number;
  };
  questionStats: QuestionMissStat[];
}

export function computeRoomAnalytics(
  questions: Question[],
  attempts: OnlineExamAttempt[]
): RoomAnalyticsSummary {
  const totalAttempts = attempts.length;
  const uniqueStudents = new Set(attempts.map((a) => a.studentId)).size;
  const scores = attempts.map((a) =>
    a.maxTotalScore > 0 ? Number(((a.totalScore / a.maxTotalScore) * 10).toFixed(2)) : a.totalScore
  );

  const avgScore =
    scores.length > 0
      ? Number((scores.reduce((acc, s) => acc + s, 0) / scores.length).toFixed(2))
      : 0;
  const highestScore = scores.length > 0 ? Math.max(...scores) : 0;
  const lowestScore = scores.length > 0 ? Math.min(...scores) : 0;
  const tabWarningCount = attempts.filter((a) => (a.tabSwitchCount ?? 0) > 0).length;
  const autoSubmittedCount = attempts.filter((a) => a.autoSubmitted).length;

  const ratingCounts = { tot: 0, kha: 0, dat: 0, chuaDat: 0 };
  for (const sc of scores) {
    if (sc >= 8) ratingCounts.tot += 1;
    else if (sc >= 6.5) ratingCounts.kha += 1;
    else if (sc >= 5) ratingCounts.dat += 1;
    else ratingCounts.chuaDat += 1;
  }

  const questionStats: QuestionMissStat[] = questions
    .filter((q) => (q.questionType || 'mcq') !== 'essay')
    .map((q, idx) => {
      const qt: QuestionType = q.questionType || 'mcq';
      let correctCount = 0;
      let wrongCount = 0;

      for (const att of attempts) {
        const ans = att.answers?.[q.id];
        let isRight = false;
        if (qt === 'mcq') {
          isRight = ans === q.correctIndex;
        } else if (qt === 'true_false' && Array.isArray(q.trueFalseItems)) {
          const picked = Array.isArray(ans) ? ans : [];
          let subOk = 0;
          for (let i = 0; i < 4; i += 1) {
            if (picked[i] === q.trueFalseItems[i]?.isTrue) subOk += 1;
          }
          isRight = subOk === 4;
        } else if (qt === 'short_answer') {
          isRight = isShortAnswerMatch(ans, q.shortAnswer);
        }

        if (isRight) correctCount += 1;
        else wrongCount += 1;
      }

      const denom = Math.max(1, correctCount + wrongCount);
      return {
        questionId: q.id,
        index: idx + 1,
        questionType: qt,
        topic: q.topic || q.chapter || 'Toán THPT',
        content: q.content,
        correctCount,
        wrongCount,
        totalAttempts: correctCount + wrongCount,
        wrongRate: totalAttempts > 0 ? Math.round((wrongCount / denom) * 100) : 0,
      };
    })
    .sort((a, b) => b.wrongRate - a.wrongRate || b.wrongCount - a.wrongCount);

  return {
    totalAttempts,
    uniqueStudents,
    avgScore,
    highestScore,
    lowestScore,
    tabWarningCount,
    autoSubmittedCount,
    ratingCounts,
    questionStats,
  };
}

export interface StudentPartInsight {
  partKey: 'part1' | 'part2' | 'part3' | 'part4';
  label: string;
  score: number;
  max: number;
  percent: number;
}

export function buildStudentWeaknessAnalysis(attempt: OnlineExamAttempt): {
  parts: StudentPartInsight[];
  weakest: StudentPartInsight | null;
  recommendation: string;
} {
  const parts: StudentPartInsight[] = [];
  if (attempt.part1Max > 0) {
    parts.push({
      partKey: 'part1',
      label: 'Phần I · Trắc nghiệm 4 lựa chọn',
      score: attempt.part1Score,
      max: attempt.part1Max,
      percent: Math.round((attempt.part1Score / attempt.part1Max) * 100),
    });
  }
  if (attempt.part2Max > 0) {
    parts.push({
      partKey: 'part2',
      label: 'Phần II · Trắc nghiệm Đúng / Sai',
      score: attempt.part2Score,
      max: attempt.part2Max,
      percent: Math.round((attempt.part2Score / attempt.part2Max) * 100),
    });
  }
  if (attempt.part3Max > 0) {
    parts.push({
      partKey: 'part3',
      label: 'Phần III · Trả lời ngắn',
      score: attempt.part3Score,
      max: attempt.part3Max,
      percent: Math.round((attempt.part3Score / attempt.part3Max) * 100),
    });
  }
  if (attempt.part4Max > 0 && attempt.status === 'graded') {
    parts.push({
      partKey: 'part4',
      label: 'Phần IV · Tự luận',
      score: attempt.part4Score,
      max: attempt.part4Max,
      percent: Math.round((attempt.part4Score / attempt.part4Max) * 100),
    });
  }

  if (parts.length === 0) {
    return { parts: [], weakest: null, recommendation: '' };
  }

  const sorted = [...parts].sort((a, b) => a.percent - b.percent);
  const weakest = sorted[0];

  let recommendation = '';
  if (weakest.percent >= 85) {
    recommendation =
      'Em làm bài rất chắc tay ở tất cả các phần! Hãy tiếp tục luyện đề bấm giờ để giữ vững phong độ và tăng tốc độ xử lý câu vận dụng cao.';
  } else if (weakest.partKey === 'part1') {
    recommendation =
      'Em cần củng cố nhanh kiến thức nền và công thức cơ bản ở Phần I để không mất điểm đáng tiếc trong 15 phút đầu làm bài.';
  } else if (weakest.partKey === 'part2') {
    recommendation =
      'Phần II (Đúng/Sai) tính điểm bậc thang rất chặt (sai 1 ý mất 50% điểm câu). Em hãy rà soát kỹ điều kiện xác định và phản ví dụ cho từng ý a, b, c, d.';
  } else if (weakest.partKey === 'part3') {
    recommendation =
      'Phần III (Trả lời ngắn) đòi hỏi tính toán chính xác kết quả cuối cùng. Em hãy kiểm tra lại bước làm tròn số, dấu âm/dương và thử lại bằng máy tính cầm tay.';
  } else {
    recommendation =
      'Em hãy chú ý trình bày đủ bước lập luận, điều kiện bài toán và kết luận rõ ràng trong phần Tự luận để đạt trọn điểm.';
  }

  return { parts, weakest, recommendation };
}

export function generateRoomAccessCode(targetClass = ''): string {
  const cleanClass = String(targetClass || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
  const num = Math.floor(10 + Math.random() * 90);
  return cleanClass ? `${cleanClass}${num}` : `BL${Math.floor(1000 + Math.random() * 9000)}`;
}

export function buildZaloRoomInviteText(room: OnlineExamRoom, originUrl: string): string {
  const catMeta = getCategoryMeta(room.category);
  const lines = [
    `[PHÒNG THI TRỰC TUYẾN — MATH THPT BÌNH LONG]`,
    `Đề thi: ${room.title}`,
    `Phân loại: ${catMeta.shortLabel} · Khối ${room.grade} (${room.targetClass})`,
    `Thời gian làm bài: ${room.durationMinutes} phút (${room.mode === 'exam' ? 'Kiểm tra 1 lượt · Tự thu bài khi hết giờ' : 'Luyện đề ôn tập'})`,
  ];
  if (room.accessCode) {
    lines.push(`Mã vào phòng: ${room.accessCode}`);
  }
  lines.push(
    ``,
    `Hướng dẫn học sinh vào thi:`,
    `1. Mở trình duyệt Chrome/Safari truy cập: ${originUrl}`,
    `2. Đăng nhập bằng Google (Gmail) của em.`,
    `3. Vào "Lớp học số" -> Chọn mục "Phòng Thi Trực Tuyến"${room.accessCode ? ` -> Nhập mã phòng "${room.accessCode}"` : ''} -> Bấm "Vào phòng thi".`
  );
  return lines.join('\n');
}

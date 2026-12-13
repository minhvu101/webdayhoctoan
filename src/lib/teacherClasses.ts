import type {
  Assignment,
  Exam,
  GradeLevel,
  HomeroomClass,
  Question,
  SubjectGradebookClass,
} from '../types.ts';

export interface TeacherClassItem {
  name: string;
  grade: GradeLevel;
  schoolYear?: string;
  gradebookClassId?: string;
  homeroomClassId?: string;
  sourceLabel: string;
}

export function normalizeClassName(raw: string): string {
  return raw.trim().replace(/^lớp\s+/i, '').replace(/\s+/g, '').toUpperCase();
}

export function inferGradeFromClassName(
  className?: string,
  fallback?: GradeLevel
): GradeLevel | null {
  if (className) {
    const clean = normalizeClassName(className);
    if (clean.startsWith('10')) return '10';
    if (clean.startsWith('11')) return '11';
    if (clean.startsWith('12')) return '12';
  }
  return fallback ?? null;
}

function naturalCompareClassName(a: string, b: string): number {
  return a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });
}

/**
 * Merges and deduplicates classes the teacher created from the start of the school year
 * across Subject Gradebook (Sổ điểm GVBM), Homeroom Classes (Lớp chủ nhiệm), and existing assignments,
 * grouped cleanly into Khối 10, Khối 11, Khối 12.
 */
export function mergeTeacherClassesByGrade(params: {
  gradebookClasses: SubjectGradebookClass[];
  homeroomClasses: HomeroomClass[];
  assignments?: Assignment[];
}): Record<GradeLevel, TeacherClassItem[]> {
  const byKey = new Map<string, TeacherClassItem>();

  const upsert = (
    rawName: string,
    grade: GradeLevel | null,
    meta: {
      schoolYear?: string;
      gradebookClassId?: string;
      homeroomClassId?: string;
      source: 'gradebook' | 'homeroom' | 'assignment';
    }
  ) => {
    const clean = normalizeClassName(rawName);
    if (!clean || !grade) return;
    const key = `${grade}::${clean}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        name: clean,
        grade,
        schoolYear: meta.schoolYear,
        gradebookClassId: meta.gradebookClassId,
        homeroomClassId: meta.homeroomClassId,
        sourceLabel:
          meta.source === 'gradebook'
            ? 'Sổ điểm GVBM'
            : meta.source === 'homeroom'
              ? 'Lớp chủ nhiệm'
              : 'Đã giao bài',
      });
      return;
    }

    if (meta.gradebookClassId) existing.gradebookClassId = meta.gradebookClassId;
    if (meta.homeroomClassId) existing.homeroomClassId = meta.homeroomClassId;
    if (meta.schoolYear && !existing.schoolYear) existing.schoolYear = meta.schoolYear;
    if (existing.gradebookClassId && existing.homeroomClassId) {
      existing.sourceLabel = 'GVBM & Chủ nhiệm';
    } else if (existing.gradebookClassId) {
      existing.sourceLabel = 'Sổ điểm GVBM';
    } else if (existing.homeroomClassId) {
      existing.sourceLabel = 'Lớp chủ nhiệm';
    }
  };

  for (const gc of params.gradebookClasses) {
    const inferred = inferGradeFromClassName(gc.className);
    upsert(gc.className, inferred, {
      schoolYear: gc.schoolYear,
      gradebookClassId: gc.id,
      source: 'gradebook',
    });
  }

  for (const hc of params.homeroomClasses) {
    const inferred = inferGradeFromClassName(hc.name);
    upsert(hc.name, inferred, {
      schoolYear: hc.schoolYear,
      homeroomClassId: hc.id,
      source: 'homeroom',
    });
  }

  for (const a of params.assignments ?? []) {
    const inferred = inferGradeFromClassName(a.className, a.grade) || a.grade;
    upsert(a.className, inferred, {
      source: 'assignment',
    });
  }

  const grouped: Record<GradeLevel, TeacherClassItem[]> = {
    '10': [],
    '11': [],
    '12': [],
  };

  for (const item of byKey.values()) {
    grouped[item.grade].push(item);
  }

  (['10', '11', '12'] as GradeLevel[]).forEach((g) => {
    grouped[g].sort((a, b) => naturalCompareClassName(a.name, b.name));
  });

  return grouped;
}

/**
 * Converts a 4-part Exam (MCQ + True/False + Short Answer + Essay) into Assignment parts:
 * - Parts I (mcq), II (true_false), and III (short_answer) stay as structured question IDs
 *   in `mcqQuestionIds` so the system auto-grades all 3 parts immediately on submission.
 * - Only Part IV (essay) goes into `essayPrompts` for teacher manual grading.
 * Strictly adheres to Firestore security rules constraints (<= 60 objective IDs, <= 10 essay prompts).
 */
export function convertExamToAssignmentParts(
  exam: Exam & { questions?: Question[] },
  allQuestions: Question[]
): {
  mcqQuestionIds: string[];
  essayPrompts: import('../types.ts').EssayPrompt[];
  summaryDescription: string;
  totalQuestionCount: number;
} {
  const qMap = new Map(allQuestions.map((q) => [q.id, q]));
  const resolvedQuestions: Question[] =
    exam.questions && exam.questions.length > 0
      ? exam.questions
      : (exam.questionIds || [])
          .map((id) => qMap.get(id))
          .filter((q): q is Question => Boolean(q));

  const mcqIds: string[] = [];
  const tfIds: string[] = [];
  const shortIds: string[] = [];
  const essayItems: Question[] = [];

  for (const q of resolvedQuestions) {
    const qt = q.questionType || 'mcq';
    if (qt === 'mcq') {
      mcqIds.push(q.id);
    } else if (qt === 'true_false') {
      tfIds.push(q.id);
    } else if (qt === 'short_answer') {
      shortIds.push(q.id);
    } else {
      essayItems.push(q);
    }
  }

  const objectiveIds = [...mcqIds, ...tfIds, ...shortIds].slice(0, 60);

  const essayPrompts: import('../types.ts').EssayPrompt[] = [];
  essayItems.slice(0, 10).forEach((q, idx) => {
    essayPrompts.push({
      id: `ep_essay_${Date.now() + idx}`,
      prompt: q.content,
      maxPoints: Math.max(0.5, Math.min(10, q.points ?? 1.5)),
      ...(q.visualSpec ? { visualSpec: q.visualSpec } : {}),
      ...(q.imageDataUrl ? { imageDataUrl: q.imageDataUrl } : {}),
      ...(q.explanation ? { solutionGuide: q.explanation } : {}),
      ...(q.solutionVisualSpec ? { solutionVisualSpec: q.solutionVisualSpec } : {}),
      ...(q.solutionImageDataUrl ? { solutionImageDataUrl: q.solutionImageDataUrl } : {}),
    });
  });

  const partsText = [
    mcqIds.length > 0 ? `${mcqIds.length} câu Trắc nghiệm` : null,
    tfIds.length > 0 ? `${tfIds.length} câu Đúng/Sai` : null,
    shortIds.length > 0 ? `${shortIds.length} câu Trả lời ngắn` : null,
    essayItems.length > 0 ? `${essayItems.length} câu Tự luận` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const autoNote =
    essayItems.length > 0
      ? 'Phần I–III máy chấm tự động ngay khi nộp; Phần IV Tự luận giáo viên chấm.'
      : 'Cả 3 phần trắc nghiệm máy chấm tự động và trả điểm ngay khi nộp.';

  const summaryDescription = `Đề kiểm tra Toán ${exam.grade} (${exam.durationMinutes} phút${partsText ? ` · ${partsText}` : ''}). ${autoNote}`;

  return {
    mcqQuestionIds: objectiveIds,
    essayPrompts,
    summaryDescription: summaryDescription.slice(0, 1000),
    totalQuestionCount: resolvedQuestions.length,
  };
}

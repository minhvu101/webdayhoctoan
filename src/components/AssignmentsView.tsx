import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ClipboardCheck,
  Plus,
  CheckCircle2,
  Clock,
  Users,
  Send,
  X,
  ArrowRight,
  FolderOpen,
  ChevronRight,
  ArrowLeft,
  Search,
  GraduationCap,
  FileText,
  BookOpen,
  Trash2,
  Loader2,
  CheckSquare,
  Square,
  School,
  Copy,
  Share2,
  AlertTriangle,
  LogIn,
  RefreshCw,
  Timer,
  Sparkles,
  ScanLine,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { apiFetch } from '../lib/api.ts';
import { publishAutoClassifiedMaterial } from '../lib/autoClassify.ts';
import { auth, isFirestoreQuotaCircuitOpen } from '../lib/firebase.ts';
import {
  createFirestoreHomeroomClass,
  deleteFirestoreAssignment,
  getStudentSubmission,
  gradeFirestoreSubmission,
  listFirestoreAssignments,
  listFirestoreExams,
  listFirestoreGradebookClasses,
  listFirestoreGradebookStudents,
  listFirestoreHomeroomClasses,
  listFirestoreHomeroomStudents,
  listFirestoreQuestions,
  listSubmissionsForTeacher,
  saveFirestoreAssignment,
  saveFirestoreSubmission,
} from '../lib/firestoreStore.ts';
import {
  getTrueFalseCreditRatio,
  gradeAssignmentSubmission,
  isShortAnswerMatch,
} from '../lib/examGrading.ts';
import {
  convertExamToAssignmentParts,
  inferGradeFromClassName,
  mergeTeacherClassesByGrade,
  normalizeClassName,
  type TeacherClassItem,
} from '../lib/teacherClasses.ts';
import { EssayAttachmentGallery, EssayWorkUploader } from './EssayWorkUploader.tsx';
import { MathDiagramPreview, type VisualStyleCategory } from './MathDiagramPreview.tsx';
import { MathFormulaInput } from './MathFormulaInput.tsx';
import { MathText } from './MathText.tsx';
import { OnlineExamRoomView } from './OnlineExamRoomView.tsx';
import { OmrGradingView } from './OmrGradingView.tsx';
import {
  parseStoredTrueFalseGrid,
  parseTrueFalsePromptBlock,
  serializeTrueFalseGrid,
  TrueFalseTable,
} from './TrueFalseTable.tsx';
import { useToast } from './ToastProvider.tsx';
import type {
  Assignment,
  EssayAttachment,
  EssayPrompt,
  Exam,
  GradeLevel,
  HomeroomClass,
  Question,
  SlideVisualSpec,
  SubjectGradebookClass,
  SubjectGradebookStudent,
  Submission,
  User,
} from '../types.ts';

export type ClassroomSubTab = 'assignments' | 'exam-rooms' | 'omr-grading';

const SEED_EXAM_IDS = new Set(['exam_12_gk1']);
const SEED_QUESTION_IDS = new Set([
  'q_12_01',
  'q_12_02',
  'q_12_03',
  'q_12_04',
  'q_12_05',
  'q_11_01',
  'q_11_02',
  'q_10_01',
]);

function readCachedFsList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(`fs_cache_v1:${key}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { value?: unknown };
    return Array.isArray(parsed?.value) ? (parsed.value as T[]) : [];
  } catch {
    return [];
  }
}

interface AssignmentsViewProps {
  user: User | null;
  onOpenAuth: (mode: 'login' | 'register', role?: 'teacher' | 'student') => void;
  onOpenMaterials?: () => void;
  initialSubTab?: ClassroomSubTab | null;
  onConsumedInitialSubTab?: () => void;
}

type EnrichedAssignment = Assignment & {
  mcqQuestions: Question[];
  submissionCount: number;
  pendingCount: number;
  gradedCount: number;
  mySubmission: Submission | null;
};

type ExamWithQuestions = Exam & { questions?: Question[] };
type AssignSourceMode = 'exam' | 'custom';

function isInAppWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Zalo|FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|MicroMessenger|TikTok/i.test(ua);
}

const GRADE_SECTIONS: Array<{
  grade: GradeLevel;
  title: string;
  subtitle: string;
  accentBg: string;
  accentIcon: string;
  accentBorder: string;
}> = [
  {
    grade: '10',
    title: 'Khối 10',
    subtitle: 'Toán 10 · Giao đề & bài tập cho các lớp khối 10',
    accentBg: 'bg-sky-50',
    accentIcon: 'text-sky-700',
    accentBorder: 'hover:border-sky-400',
  },
  {
    grade: '11',
    title: 'Khối 11',
    subtitle: 'Toán 11 · Giao đề & bài tập cho các lớp khối 11',
    accentBg: 'bg-indigo-50',
    accentIcon: 'text-indigo-700',
    accentBorder: 'hover:border-indigo-400',
  },
  {
    grade: '12',
    title: 'Khối 12',
    subtitle: 'Toán 12 · Giao đề ôn thi TN & bài tập khối 12',
    accentBg: 'bg-amber-50',
    accentIcon: 'text-amber-700',
    accentBorder: 'hover:border-amber-400',
  },
];

export const AssignmentsView: React.FC<AssignmentsViewProps> = ({
  user,
  onOpenAuth,
  onOpenMaterials,
  initialSubTab,
  onConsumedInitialSubTab,
}) => {
  const [assignments, setAssignments] = useState<EnrichedAssignment[]>([]);
  const [bankQuestions, setBankQuestions] = useState<Question[]>([]);
  const [availableExams, setAvailableExams] = useState<ExamWithQuestions[]>([]);
  const [gradebookClasses, setGradebookClasses] = useState<SubjectGradebookClass[]>([]);
  const [homeroomClasses, setHomeroomClasses] = useState<HomeroomClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');

  // Top sub-section inside Lớp Học Số: Homework/Assignments vs Online Exam Rooms vs OMR Grading
  const [classroomSubTab, setClassroomSubTab] = useState<ClassroomSubTab>(
    initialSubTab || 'assignments'
  );

  useEffect(() => {
    if (initialSubTab) {
      setClassroomSubTab(initialSubTab);
      onConsumedInitialSubTab?.();
    }
  }, [initialSubTab, onConsumedInitialSubTab]);

  // 3-Grade Folder Navigation State
  const [selectedGrade, setSelectedGrade] = useState<GradeLevel | null>(null);
  const [selectedClassFilter, setSelectedClassFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Quick Add Class inline state (inside a grade folder or inside assign modal)
  const [showAddClassBox, setShowAddClassBox] = useState(false);
  const [newClassInput, setNewClassInput] = useState('');
  const [addingClass, setAddingClass] = useState(false);

  // Teacher: Create / Assign Exam or Homework Modal
  const [showCreate, setShowCreate] = useState(false);
  const [assignMode, setAssignMode] = useState<AssignSourceMode>('exam');
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [grade, setGrade] = useState<GradeLevel>('12');
  const [selectedTargetClasses, setSelectedTargetClasses] = useState<string[]>([]);
  const [modalNewClassInput, setModalNewClassInput] = useState('');
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)
  );
  const [selectedMcqIds, setSelectedMcqIds] = useState<string[]>([]);
  const [showAllGradesQuestions, setShowAllGradesQuestions] = useState(false);
  const [essayPromptText, setEssayPromptText] = useState('');
  const [essayMaxPoints, setEssayMaxPoints] = useState(4);
  const [essayVisualSpec, setEssayVisualSpec] = useState<SlideVisualSpec | undefined>(undefined);
  const [essayImageDataUrl, setEssayImageDataUrl] = useState<string | undefined>(undefined);
  const [essaySolutionGuide, setEssaySolutionGuide] = useState('');
  const [essaySolutionVisualSpec, setEssaySolutionVisualSpec] = useState<SlideVisualSpec | undefined>(undefined);
  const [essaySolutionImageDataUrl, setEssaySolutionImageDataUrl] = useState<string | undefined>(undefined);
  const [essayGeneratingVisual, setEssayGeneratingVisual] = useState<'question' | 'solution' | 'both' | null>(null);
  const [autoPublishReview, setAutoPublishReview] = useState(true);
  const [publishedReviewPath, setPublishedReviewPath] = useState<string | null>(null);
  const [submittingAssign, setSubmittingAssign] = useState(false);
  const [assignError, setAssignError] = useState('');

  // Teacher: Inspect completion & grade essays
  const [inspecting, setInspecting] = useState<{
    assignment: EnrichedAssignment;
    submissions: Submission[];
    pendingStudents: { id: string; name: string; className: string }[];
    rosterCount: number;
  } | null>(null);
  const [gradingSub, setGradingSub] = useState<Submission | null>(null);
  const [essayScoresInput, setEssayScoresInput] = useState<Record<string, number>>({});
  const [essayFeedbackInput, setEssayFeedbackInput] = useState('');

  // Student: Solve assignment
  const [doingAssignment, setDoingAssignment] = useState<EnrichedAssignment | null>(null);
  const [mcqAnswers, setMcqAnswers] = useState<
    Record<string, number | string | Array<boolean | null>>
  >({});
  const [essayAnswers, setEssayAnswers] = useState<Record<string, string>>({});
  const [essayAttachments, setEssayAttachments] = useState<Record<string, EssayAttachment[]>>({});
  const [submitBlockingMsg, setSubmitBlockingMsg] = useState('');
  const [submittingStudentWork, setSubmittingStudentWork] = useState(false);
  const [justSubmittedResult, setJustSubmittedResult] = useState<Submission | null>(null);
  const [isRedoingAssignment, setIsRedoingAssignment] = useState(false);
  const studentModalRef = useRef<HTMLFormElement | null>(null);
  const { showToast } = useToast();

  const isTeacher = user?.role === 'teacher';
  const isAdmin =
    auth.currentUser?.email === 'minhvu101@gmail.com' ||
    user?.email?.toLowerCase() === 'minhvu101@gmail.com';
  const studentOwnGrade =
    user?.role === 'student' ? inferGradeFromClassName(user.className) : null;
  const inAppWebView = useMemo(() => isInAppWebView(), []);
  const didAutoJumpRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user) {
      didAutoJumpRef.current = null;
      return;
    }
    if (user.role === 'student' && studentOwnGrade) {
      const targetKey = `${user.id}:${studentOwnGrade}:${normalizeClassName(user.className || '')}`;
      if (didAutoJumpRef.current !== targetKey) {
        setSelectedGrade(studentOwnGrade);
        setSelectedClassFilter(user.className ? normalizeClassName(user.className) : 'all');
        didAutoJumpRef.current = targetKey;
      }
    }
  }, [user?.id, user?.role, user?.className, studentOwnGrade]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [aRes, qRes, exRes, gbRes, hrApiRes] = await Promise.all([
        apiFetch<{ assignments: EnrichedAssignment[] }>('/api/assignments').catch(() => ({
          assignments: [],
        })),
        apiFetch<{ questions: Question[] }>('/api/questions').catch(() => ({ questions: [] })),
        apiFetch<{ exams: ExamWithQuestions[] }>('/api/exams').catch(() => ({ exams: [] })),
        isTeacher
          ? apiFetch<{ classes: SubjectGradebookClass[] }>('/api/gradebook/classes').catch(() => ({
              classes: [],
            }))
          : Promise.resolve({ classes: [] as SubjectGradebookClass[] }),
        isTeacher
          ? apiFetch<{ classes: HomeroomClass[] }>('/api/homeroom/classes').catch(() => ({
              classes: [],
            }))
          : Promise.resolve({ classes: [] as HomeroomClass[] }),
      ]);

      let mergedQuestions = [...(qRes.questions || [])];
      let mergedAssignments = [...(aRes.assignments || [])];
      let mergedExams: ExamWithQuestions[] = [...(exRes.exams || [])];
      let mergedHomeroom: HomeroomClass[] = [...(hrApiRes.classes || [])];
      let mergedGradebook: SubjectGradebookClass[] = [...(gbRes.classes || [])];

      const apiHasAssignments = mergedAssignments.some((a) => a.id !== 'assign_01');
      const apiHasRealQuestions = mergedQuestions.some((q) => !SEED_QUESTION_IDS.has(q.id));
      const apiHasRealExams = mergedExams.some((ex) => !SEED_EXAM_IDS.has(ex.id));

      // Rescue any exams/questions already cached in browser storage (0 Firestore reads)
      const cachedFsQuestions = readCachedFsList<Question>('questions:all');
      const cachedFsExams = readCachedFsList<Exam>('exams:all');
      const apiQIdSet = new Set(mergedQuestions.map((q) => q.id));
      const apiExIdSet = new Set(mergedExams.map((ex) => ex.id));

      if (cachedFsQuestions.length > 0) {
        const seenQ = new Set(mergedQuestions.map((q) => q.id));
        mergedQuestions = [
          ...cachedFsQuestions.filter((q) => q?.id && !seenQ.has(q.id)),
          ...mergedQuestions,
        ];
      }
      if (cachedFsExams.length > 0) {
        const qMapCached = new Map(mergedQuestions.map((q) => [q.id, q]));
        const seenEx = new Set(mergedExams.map((ex) => ex.id));
        const extraCachedExams: ExamWithQuestions[] = cachedFsExams
          .filter((ex) => ex?.id && !seenEx.has(ex.id))
          .map((ex) => ({
            ...ex,
            questions: (ex.questionIds || [])
              .map((id) => qMapCached.get(id))
              .filter((q): q is Question => Boolean(q)),
          }));
        if (extraCachedExams.length > 0) {
          mergedExams = [...extraCachedExams, ...mergedExams];
        }
      }

      // Strictly Supabase-first once real teacher data exists in Supabase:
      // ignore default seed rows so Khối 10/11/12 exams created earlier in Firestore still appear & auto-sync!
      const shouldQueryFirestore =
        Boolean(auth.currentUser) &&
        !isFirestoreQuotaCircuitOpen() &&
        (!apiHasAssignments || (isTeacher && (!apiHasRealQuestions || !apiHasRealExams)));

      if (shouldQueryFirestore && auth.currentUser) {
        const [fsAssignments, fsQuestions, fsExams, fsHomeroom, fsGradebook] = await Promise.all([
          !apiHasAssignments
            ? listFirestoreAssignments().catch(() => [])
            : Promise.resolve([] as Assignment[]),
          !apiHasRealQuestions
            ? listFirestoreQuestions().catch(() => [])
            : Promise.resolve([] as Question[]),
          !apiHasRealExams
            ? listFirestoreExams().catch(() => [])
            : Promise.resolve([] as Exam[]),
          isTeacher && mergedHomeroom.length === 0
            ? listFirestoreHomeroomClasses(auth.currentUser.uid).catch(() => [])
            : Promise.resolve([] as HomeroomClass[]),
          isTeacher && mergedGradebook.length === 0
            ? listFirestoreGradebookClasses(auth.currentUser.uid).catch(() => [])
            : Promise.resolve([] as SubjectGradebookClass[]),
        ]);

        const seenQ = new Set(fsQuestions.map((q) => q.id));
        mergedQuestions = [...fsQuestions, ...mergedQuestions.filter((q) => !seenQ.has(q.id))];
        const qMap = new Map(mergedQuestions.map((q) => [q.id, q]));

        const enrichedFsExams: ExamWithQuestions[] = fsExams.map((ex) => ({
          ...ex,
          questions: (ex.questionIds || [])
            .map((id) => qMap.get(id))
            .filter((q): q is Question => Boolean(q)),
        }));
        const seenEx = new Set(enrichedFsExams.map((ex) => ex.id));
        mergedExams = [...enrichedFsExams, ...mergedExams.filter((ex) => !seenEx.has(ex.id))];

        const seenHr = new Set(fsHomeroom.map((c) => c.id));
        mergedHomeroom = [...fsHomeroom, ...mergedHomeroom.filter((c) => !seenHr.has(c.id))];

        const seenGb = new Set(fsGradebook.map((c) => c.id));
        mergedGradebook = [...fsGradebook, ...mergedGradebook.filter((c) => !seenGb.has(c.id))];

        const apiAssignMap = new Map(mergedAssignments.map((a) => [a.id, a]));

        const sortedFsAssignments = [...fsAssignments].sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt)
        );
        // Cap per-assignment submission fan-out in the list view to the 3 most recent assignments
        // to avoid burning Firestore daily read units; full submissions load on-demand when opened.
        const recentAssignmentIds = new Set(sortedFsAssignments.slice(0, 3).map((a) => a.id));

        const enrichedFs = await Promise.all(
          sortedFsAssignments.map(async (fa) => {
            const apiMeta = apiAssignMap.get(fa.id);
            const mcqFromMap = fa.mcqQuestionIds
              .map((id) => qMap.get(id))
              .filter((q): q is Question => Boolean(q));
            const mcqQuestions =
              mcqFromMap.length > 0 ? mcqFromMap : apiMeta?.mcqQuestions ?? [];

            let submissionCount = apiMeta?.submissionCount ?? 0;
            let pendingCount = apiMeta?.pendingCount ?? 0;
            let gradedCount = apiMeta?.gradedCount ?? 0;
            let mySubmission: Submission | null = apiMeta?.mySubmission ?? null;

            const shouldFetchSubmissions =
              !isFirestoreQuotaCircuitOpen() && recentAssignmentIds.has(fa.id);

            if (
              shouldFetchSubmissions &&
              isTeacher &&
              auth.currentUser &&
              (fa.createdBy === auth.currentUser.uid || isAdmin)
            ) {
              try {
                const subs = await listSubmissionsForTeacher(fa.id, fa.createdBy);
                const fsPending = subs.filter((s) => s.status === 'pending_grading').length;
                const fsGraded = subs.filter((s) => s.status === 'graded').length;
                submissionCount = Math.max(submissionCount, subs.length);
                pendingCount = Math.max(pendingCount, fsPending);
                gradedCount = Math.max(gradedCount, fsGraded);
              } catch {
                // ignore
              }
            } else if (shouldFetchSubmissions && auth.currentUser) {
              const fsSub = await getStudentSubmission(fa.id, auth.currentUser.uid).catch(
                () => null
              );
              if (fsSub) {
                mySubmission = fsSub;
              }
            }

            return {
              ...fa,
              mcqQuestions,
              submissionCount,
              pendingCount,
              gradedCount,
              mySubmission,
            } satisfies EnrichedAssignment;
          })
        );

        const seenA = new Set(enrichedFs.map((a) => a.id));
        mergedAssignments = [...enrichedFs, ...mergedAssignments.filter((a) => !seenA.has(a.id))];

        // Background sync: mirror any teacher Cloud assignments missing from Express/Supabase
        // so students logging in via password or Zalo fallback see them too.
        if (isTeacher && auth.currentUser) {
          const missingFs = fsAssignments.filter(
            (fa) =>
              !apiAssignMap.has(fa.id) &&
              (fa.createdBy === auth.currentUser!.uid || isAdmin)
          );
          if (missingFs.length > 0) {
            const missingMcqIds = new Set(missingFs.flatMap((a) => a.mcqQuestionIds || []));
            const referencedQuestions = mergedQuestions.filter((q) => missingMcqIds.has(q.id));
            void apiFetch('/api/assignments/sync-batch', {
              method: 'POST',
              body: JSON.stringify({
                assignments: missingFs,
                questions: referencedQuestions,
              }),
            }).catch(() => {});
          }
        }
      }

      mergedAssignments = [...mergedAssignments].sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      );
      mergedExams = [...mergedExams].sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      );

      // Silently sync any real exams & questions rescued from browser cache or Firestore to Supabase
      if (isTeacher) {
        const missingExams = mergedExams
          .filter((ex) => ex?.id && !SEED_EXAM_IDS.has(ex.id) && !apiExIdSet.has(ex.id))
          .map(({ questions: _q, ...rest }) => rest);
        const missingQuestions = mergedQuestions.filter(
          (q) => q?.id && !SEED_QUESTION_IDS.has(q.id) && !apiQIdSet.has(q.id)
        );
        if (missingExams.length > 0 || missingQuestions.length > 0) {
          void apiFetch('/api/exams/sync-batch', {
            method: 'POST',
            body: JSON.stringify({
              exams: missingExams,
              questions: missingQuestions,
            }),
          }).catch(() => undefined);
        }
      }

      setAssignments(mergedAssignments);
      setBankQuestions(mergedQuestions);
      setAvailableExams(mergedExams);
      setGradebookClasses(mergedGradebook);
      setHomeroomClasses(mergedHomeroom);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [user?.id]);

  // If Firebase Auth restores right after initial mount, reload once so real Firestore exams appear if Supabase only had seed rows
  useEffect(() => {
    let lastUid = auth.currentUser?.uid || '';
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      const nextUid = fbUser?.uid || '';
      if (nextUid && nextUid !== lastUid) {
        lastUid = nextUid;
        void loadAll();
      }
    });
    return () => unsub();
  }, [user?.id]);

  // All classes the teacher created from the start of the school year, grouped by Khối 10 / 11 / 12
  const classesByGrade = useMemo(
    () =>
      mergeTeacherClassesByGrade({
        gradebookClasses,
        homeroomClasses,
        assignments,
      }),
    [gradebookClasses, homeroomClasses, assignments]
  );

  // Per-grade summary stats for the 3 top-level Grade Cards
  const gradeStats = useMemo(() => {
    const stats: Record<
      GradeLevel,
      { assignmentCount: number; pendingGradingCount: number; studentTodoCount: number; examCount: number }
    > = {
      '10': { assignmentCount: 0, pendingGradingCount: 0, studentTodoCount: 0, examCount: 0 },
      '11': { assignmentCount: 0, pendingGradingCount: 0, studentTodoCount: 0, examCount: 0 },
      '12': { assignmentCount: 0, pendingGradingCount: 0, studentTodoCount: 0, examCount: 0 },
    };

    for (const a of assignments) {
      const g = a.grade;
      if (!stats[g]) continue;
      stats[g].assignmentCount += 1;
      stats[g].pendingGradingCount += a.pendingCount || 0;
      if (!a.mySubmission) {
        stats[g].studentTodoCount += 1;
      }
    }

    for (const ex of availableExams) {
      if (stats[ex.grade]) {
        stats[ex.grade].examCount += 1;
      }
    }

    return stats;
  }, [assignments, availableExams]);

  const enterGrade = (g: GradeLevel, classNameFilter = 'all') => {
    setSelectedGrade(g);
    setSelectedClassFilter(classNameFilter);
    setShowAddClassBox(false);
    setNewClassInput('');
  };

  const openAssignModalForGrade = (targetGrade: GradeLevel, preselectClass?: string) => {
    const gradeClasses = classesByGrade[targetGrade] || [];
    const gradeExams = availableExams.filter((e) => e.grade === targetGrade);
    setGrade(targetGrade);
    setAssignError('');
    setPublishedReviewPath(null);
    setModalNewClassInput('');
    setShowAllGradesQuestions(false);

    if (preselectClass && preselectClass !== 'all') {
      setSelectedTargetClasses([normalizeClassName(preselectClass)]);
    } else if (gradeClasses.length > 0) {
      // Pre-select all teacher's classes in this grade so teacher can assign immediately or uncheck any
      setSelectedTargetClasses(gradeClasses.map((c) => c.name));
    } else {
      setSelectedTargetClasses([]);
    }

    if (gradeExams.length > 0) {
      const firstExam = gradeExams[0];
      const parts = convertExamToAssignmentParts(firstExam, bankQuestions);
      setAssignMode('exam');
      setSelectedExamId(firstExam.id);
      setTitle(firstExam.title);
      setDescription(parts.summaryDescription);
      setSelectedMcqIds(parts.mcqQuestionIds);
      setEssayPromptText('');
    } else {
      setAssignMode('custom');
      setSelectedExamId('');
      setTitle('');
      setDescription('');
      setSelectedMcqIds([]);
      setEssayPromptText('');
    }

    setShowCreate(true);
  };

  // Handle switching grade inside the Assign Modal
  const handleModalGradeChange = (nextGrade: GradeLevel) => {
    setGrade(nextGrade);
    const nextClasses = classesByGrade[nextGrade] || [];
    setSelectedTargetClasses(nextClasses.map((c) => c.name));

    const nextExams = availableExams.filter((e) => e.grade === nextGrade);
    if (assignMode === 'exam' && nextExams.length > 0) {
      const firstExam = nextExams[0];
      const parts = convertExamToAssignmentParts(firstExam, bankQuestions);
      setSelectedExamId(firstExam.id);
      setTitle(firstExam.title);
      setDescription(parts.summaryDescription);
      setSelectedMcqIds(parts.mcqQuestionIds);
    } else if (assignMode === 'exam') {
      setSelectedExamId('');
      setTitle('');
      setDescription('');
      setSelectedMcqIds([]);
    }
  };

  const handleSelectExamInModal = (exam: ExamWithQuestions) => {
    const parts = convertExamToAssignmentParts(exam, bankQuestions);
    setSelectedExamId(exam.id);
    setTitle(exam.title);
    setDescription(parts.summaryDescription);
    setSelectedMcqIds(parts.mcqQuestionIds);
  };

  const toggleTargetClass = (clsName: string) => {
    const clean = normalizeClassName(clsName);
    setSelectedTargetClasses((prev) =>
      prev.includes(clean) ? prev.filter((c) => c !== clean) : [...prev, clean]
    );
  };

  const handleQuickCreateClass = async (
    targetGrade: GradeLevel,
    rawInput: string,
    autoSelectInModal = false
  ) => {
    const clean = normalizeClassName(rawInput);
    if (clean.length < 2) return;
    if (!clean.startsWith(targetGrade)) {
      showToast({
        variant: 'info',
        title: `Tên lớp nên bắt đầu bằng ${targetGrade}`,
        description: `Ví dụ: ${targetGrade}A1, ${targetGrade}A2, ${targetGrade}C1...`,
      });
      return;
    }

    setAddingClass(true);
    try {
      const schoolYear = '2025-2026';
      // Persist to Subject Gradebook API so it syncs with Sổ điểm GVBM
      try {
        const res = await apiFetch<{ gradebookClass: SubjectGradebookClass }>(
          '/api/gradebook/classes',
          {
            method: 'POST',
            body: JSON.stringify({
              className: clean,
              subjectName: 'Toán',
              schoolYear,
              term: 'HK1',
            }),
          }
        );
        if (res.gradebookClass) {
          setGradebookClasses((prev) => [...prev, res.gradebookClass]);
        }
      } catch {
        // Continue to Firestore fallback
      }

      // Also persist to Firestore homeroomClasses when authenticated so it survives reloads
      if (auth.currentUser && user) {
        try {
          const createdHr = await createFirestoreHomeroomClass({
            name: clean,
            schoolYear,
            teacherId: auth.currentUser.uid,
            teacherName: user.name,
          });
          setHomeroomClasses((prev) => [...prev, createdHr]);
        } catch {
          // ignore if duplicate or unavailable
        }
      }

      if (autoSelectInModal) {
        setSelectedTargetClasses((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
        setModalNewClassInput('');
      } else {
        setNewClassInput('');
        setShowAddClassBox(false);
      }

      showToast({
        variant: 'success',
        title: `Đã thêm lớp ${clean} vào Khối ${targetGrade}`,
        description: 'Lớp mới đã sẵn sàng để giao đề & bài tập và đồng bộ với Sổ điểm GVBM.',
      });
    } finally {
      setAddingClass(false);
    }
  };

  const handleGenerateEssayVisual = async (
    target: 'question' | 'solution' | 'both',
    customHint?: string,
    styleCategory?: VisualStyleCategory
  ) => {
    if (!essayPromptText.trim()) {
      showToast({
        variant: 'info',
        title: 'Chưa nhập đề bài tự luận',
        description: 'Thầy/cô vui lòng nhập đề bài tự luận trước để AI phân tích và vẽ hình chuẩn xác.',
      });
      return;
    }
    setEssayGeneratingVisual(target);
    try {
      const res = await apiFetch<{
        visualSpec?: SlideVisualSpec;
        questionVisualSpec?: SlideVisualSpec;
        solutionVisualSpec?: SlideVisualSpec;
        solutionGuide?: string;
      }>('/api/questions/generate-solution-visual', {
        method: 'POST',
        body: JSON.stringify({
          grade,
          chapter: title.trim() || `Bài tập tự luận Toán ${grade}`,
          topic: title.trim() || 'Tự luận Toán THPT',
          questionType: 'essay',
          content: essayPromptText.trim(),
          explanation: essaySolutionGuide.trim(),
          target,
          styleCategory: styleCategory || 'auto',
          customHint,
          maxPoints: essayMaxPoints,
          alsoGenerateSolutionText: !essaySolutionGuide.trim() && target === 'both',
        }),
      });
      if (target === 'question' || target === 'both') {
        const qSpec = res.questionVisualSpec || (target === 'question' ? res.visualSpec : undefined);
        if (qSpec) {
          setEssayVisualSpec(qSpec);
          setEssayImageDataUrl(undefined);
        }
      }
      if (target === 'solution' || target === 'both') {
        const sSpec = res.solutionVisualSpec || (target === 'solution' ? res.visualSpec : undefined);
        if (sSpec) {
          setEssaySolutionVisualSpec(sSpec);
          setEssaySolutionImageDataUrl(undefined);
        }
      }
      if (!essaySolutionGuide.trim() && res.solutionGuide) {
        setEssaySolutionGuide(res.solutionGuide);
      }
      showToast({
        variant: 'success',
        title:
          target === 'both'
            ? 'AI đã vẽ Hình Đề bài & Hình Đáp án tự luận'
            : target === 'question'
              ? 'AI đã vẽ Hình minh họa Đề bài'
              : 'AI đã vẽ Hình minh họa Đáp án',
        description:
          !essaySolutionGuide.trim() && res.solutionGuide
            ? 'AI cũng đã soạn sẵn hướng dẫn chấm & biểu điểm kèm theo.'
            : 'Thầy/cô xem trước ngay bên dưới và bấm Giao bài.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể tạo hình minh họa lúc này',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setEssayGeneratingVisual(null);
    }
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssignError('');
    setPublishedReviewPath(null);

    if (selectedTargetClasses.length === 0) {
      setAssignError(`Vui lòng chọn ít nhất 1 lớp trong Khối ${grade} để giao bài.`);
      return;
    }

    if (!title.trim()) {
      setAssignError('Vui lòng nhập tiêu đề bài tập hoặc chọn một đề thi.');
      return;
    }

    let finalMcqIds = [...selectedMcqIds];
    let finalEssayPrompts: EssayPrompt[] = [];
    let finalDescription = description.trim() || 'Hoàn thành phần trắc nghiệm và tự luận đúng hạn.';

    if (assignMode === 'exam') {
      const pickedExam = availableExams.find((ex) => ex.id === selectedExamId);
      if (!pickedExam) {
        setAssignError(`Vui lòng chọn 1 đề thi của Khối ${grade} hoặc chuyển sang tab Tạo bài tập mới.`);
        return;
      }
      const parts = convertExamToAssignmentParts(pickedExam, bankQuestions);
      finalMcqIds = parts.mcqQuestionIds;
      finalEssayPrompts = parts.essayPrompts;
      if (!description.trim()) {
        finalDescription = parts.summaryDescription;
      }
    } else {
      if (essayPromptText.trim()) {
        finalEssayPrompts = [
          {
            id: `ep_${Date.now()}`,
            prompt: essayPromptText.trim(),
            maxPoints: essayMaxPoints,
            ...(essayVisualSpec ? { visualSpec: essayVisualSpec } : {}),
            ...(essayImageDataUrl ? { imageDataUrl: essayImageDataUrl } : {}),
            ...(essaySolutionGuide.trim() ? { solutionGuide: essaySolutionGuide.trim() } : {}),
            ...(essaySolutionVisualSpec ? { solutionVisualSpec: essaySolutionVisualSpec } : {}),
            ...(essaySolutionImageDataUrl ? { solutionImageDataUrl: essaySolutionImageDataUrl } : {}),
          },
        ];
      }
      if (finalMcqIds.length === 0 && finalEssayPrompts.length === 0) {
        setAssignError('Vui lòng chọn ít nhất 1 câu hỏi trắc nghiệm hoặc nhập đề bài tự luận.');
        return;
      }
    }

    setSubmittingAssign(true);
    try {
      const createdList: Assignment[] = [];
      const pickedExamObj =
        assignMode === 'exam' ? availableExams.find((ex) => ex.id === selectedExamId) : undefined;
      const syncQMap = new Map<string, Question>();
      for (const q of bankQuestions) syncQMap.set(q.id, q);
      for (const q of pickedExamObj?.questions || []) syncQMap.set(q.id, q);
      const selectedQuestionsForSync = finalMcqIds
        .map((id) => syncQMap.get(id))
        .filter((q): q is Question => Boolean(q));

      for (const clsName of selectedTargetClasses) {
        if (auth.currentUser && user) {
          const created = await saveFirestoreAssignment({
            title: title.trim(),
            description: finalDescription,
            grade,
            className: clsName,
            dueDate,
            mcqQuestionIds: finalMcqIds,
            essayPrompts: finalEssayPrompts,
            createdBy: auth.currentUser.uid,
            createdByName: user.name,
          });
          createdList.push(created);
          // Best-effort mirror to Express/Supabase so students using any login method see it
          await apiFetch('/api/assignments', {
            method: 'POST',
            body: JSON.stringify({
              ...created,
              questionsData: selectedQuestionsForSync,
            }),
          }).catch(() => {});
        } else {
          const res = await apiFetch<{ assignment: Assignment }>('/api/assignments', {
            method: 'POST',
            body: JSON.stringify({
              title: title.trim(),
              description: finalDescription,
              grade,
              className: clsName,
              dueDate,
              mcqQuestionIds: finalMcqIds,
              essayPrompts: finalEssayPrompts,
              questionsData: selectedQuestionsForSync,
            }),
          });
          createdList.push(res.assignment);
        }
      }

      let autoPath = '';
      if (autoPublishReview && createdList.length > 0) {
        try {
          const firstCreated = createdList[0];
          const selectedQuestions = bankQuestions.filter((q) => finalMcqIds.includes(q.id));
          const published = await publishAutoClassifiedMaterial({
            kind: 'assignment',
            title: firstCreated.title,
            gradeHint: firstCreated.grade,
            user,
            assignment: firstCreated,
            assignmentMcqQuestions: selectedQuestions,
          });
          autoPath = published.classification.summaryPath;
          setPublishedReviewPath(autoPath);
        } catch {
          // Non-fatal: assignments were still created
        }
      }

      const classListStr = selectedTargetClasses.join(', ');
      setShowCreate(false);
      setTitle('');
      setDescription('');
      setSelectedMcqIds([]);
      setEssayPromptText('');
      setEssayVisualSpec(undefined);
      setEssayImageDataUrl(undefined);
      setEssaySolutionGuide('');
      setEssaySolutionVisualSpec(undefined);
      setEssaySolutionImageDataUrl(undefined);
      setSelectedGrade(grade);
      setSelectedClassFilter('all');

      setNotice(
        autoPath
          ? `Đã giao "${createdList[0]?.title}" cho ${selectedTargetClasses.length} lớp Khối ${grade} (${classListStr}) và tự động cập nhật lên Kho Học Liệu.`
          : `Đã giao "${createdList[0]?.title}" cho ${selectedTargetClasses.length} lớp Khối ${grade}: ${classListStr}!`
      );
      showToast({
        variant: 'success',
        title: `Đã giao cho ${selectedTargetClasses.length} lớp Khối ${grade}`,
        description: `Các lớp nhận bài: ${classListStr}. Học sinh các lớp này có thể vào làm bài ngay.`,
        actionLabel: autoPath && onOpenMaterials ? 'Xem trong Kho học liệu' : undefined,
        onAction: autoPath ? onOpenMaterials : undefined,
      });

      await loadAll();
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : 'Không thể giao bài lúc này.');
    } finally {
      setSubmittingAssign(false);
    }
  };

  const handleDeleteAssignment = async (a: EnrichedAssignment) => {
    if (!isTeacher || a.id.startsWith('assign_0')) return;
    if (auth.currentUser) {
      await deleteFirestoreAssignment(a.id).catch(() => {});
    }
    await apiFetch(`/api/assignments/${a.id}`, { method: 'DELETE' }).catch(() => {});
    setAssignments((prev) => prev.filter((item) => item.id !== a.id));
    showToast({
      variant: 'info',
      title: 'Đã xóa bài đã giao',
      description: `Đã gỡ "${a.title}" khỏi lớp ${a.className}.`,
    });
  };

  const normalizeStudentName = (name: string) =>
    name.trim().replace(/\s+/g, ' ').toLowerCase();

  const normalizeStudentAscii = (name: string) =>
    normalizeStudentName(name)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd');

  const handleCopyShareNotice = async (a: EnrichedAssignment) => {
    const appUrl = window.location.origin;
    const text = [
      `THÔNG BÁO LÀM BÀI — LỚP ${a.className} (TOÁN ${a.grade})`,
      `Bài giao: ${a.title}`,
      `Hạn nộp: ${a.dueDate}`,
      `Link làm bài: ${appUrl}`,
      `Hướng dẫn học sinh:`,
      `1. Nếu mở link từ Zalo trên điện thoại: bấm dấu 3 chấm (⋯) góc trên -> chọn "Mở bằng Safari" hoặc "Mở bằng Chrome" (để đăng nhập Google không bị chặn).`,
      `2. Bấm "Đăng nhập nhanh bằng Google (Gmail)" -> nhập đúng Họ tên & Lớp ${a.className}.`,
      `3. Vào mục "Lớp học số" -> Chọn "Khối ${a.grade}" -> Chọn "Lớp ${a.className}" -> Bấm "Làm bài tập" và "Nộp bài tập".`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast({
        variant: 'success',
        title: `Đã sao chép thông báo giao bài Lớp ${a.className}`,
        description: 'Thầy/cô chỉ cần dán (Ctrl+V) vào nhóm Zalo lớp để gửi học sinh.',
      });
    } catch {
      setNotice('Không thể sao chép tự động — thầy/cô hãy gửi đường link trang web cho học sinh.');
    }
  };

  const handleCopyPendingList = async () => {
    if (!inspecting || inspecting.pendingStudents.length === 0) return;
    const a = inspecting.assignment;
    const lines = inspecting.pendingStudents.map((st, idx) => `${idx + 1}. ${st.name}`);
    const text = [
      `DANH SÁCH CHƯA NỘP BÀI — LỚP ${a.className}`,
      `Bài giao: ${a.title} (Hạn nộp: ${a.dueDate})`,
      `Đã nộp: ${inspecting.submissions.length}/${inspecting.rosterCount || inspecting.submissions.length + inspecting.pendingStudents.length} HS · Chưa nộp (${inspecting.pendingStudents.length} HS):`,
      ...lines,
      'Các em khẩn trương vào Lớp học số hoàn thành và nộp bài đúng hạn!',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast({
        variant: 'success',
        title: `Đã sao chép danh sách ${inspecting.pendingStudents.length} HS chưa nộp`,
        description: 'Thầy/cô có thể dán ngay vào nhóm Zalo lớp để nhắc nhở.',
      });
    } catch {
      setNotice('Không thể sao chép tự động danh sách học sinh chưa nộp.');
    }
  };

  const openTeacherInspect = async (a: EnrichedAssignment) => {
    const [fsSubs, apiRes] = await Promise.all([
      auth.currentUser &&
      !a.id.startsWith('assign_0') &&
      (a.createdBy === auth.currentUser.uid || isAdmin)
        ? listSubmissionsForTeacher(a.id, a.createdBy).catch(() => [] as Submission[])
        : Promise.resolve([] as Submission[]),
      apiFetch<{
        assignment: Assignment | null;
        submissions: Submission[];
        pendingStudents: { id: string; name: string; className: string }[];
      }>(`/api/assignments/${a.id}/submissions`).catch(() => ({
        assignment: null,
        submissions: [] as Submission[],
        pendingStudents: [] as { id: string; name: string; className: string }[],
      })),
    ]);

    // Merge Firestore + Express submissions, deduplicating cross-channel duplicates for the same student
    const mergedSubs: Submission[] = [...fsSubs];
    const fsIds = new Set(fsSubs.map((s) => s.studentId));
    const fsNameClassKeys = new Set(
      fsSubs.map(
        (s) => `${normalizeStudentName(s.studentName)}::${normalizeClassName(s.studentClass)}`
      )
    );
    for (const apiSub of apiRes.submissions || []) {
      const nameClassKey = `${normalizeStudentName(apiSub.studentName)}::${normalizeClassName(
        apiSub.studentClass
      )}`;
      if (!fsIds.has(apiSub.studentId) && !fsNameClassKeys.has(nameClassKey)) {
        mergedSubs.push(apiSub);
      }
    }

    let pendingStudents: { id: string; name: string; className: string }[] = [];
    let rosterCount = 0;
    const submittedNames = new Set(mergedSubs.map((s) => normalizeStudentName(s.studentName)));
    const submittedAscii = new Set(mergedSubs.map((s) => normalizeStudentAscii(s.studentName)));
    const hasSubmittedStudent = (fullName: string) =>
      submittedNames.has(normalizeStudentName(fullName)) ||
      submittedAscii.has(normalizeStudentAscii(fullName));
    const normalizedTarget = normalizeClassName(a.className);

    if (auth.currentUser && !a.id.startsWith('assign_0')) {
      // 1. Check Subject Gradebook roster first (Firestore + Express fallback)
      const matchedGbClasses = gradebookClasses.filter(
        (c) => normalizeClassName(c.className) === normalizedTarget
      );
      for (const gbClass of matchedGbClasses) {
        try {
          let gbRoster = await listFirestoreGradebookStudents(
            gbClass.id,
            gbClass.teacherId || auth.currentUser.uid
          ).catch(() => [] as SubjectGradebookStudent[]);
          if (gbRoster.length === 0) {
            const res = await apiFetch<{ students: SubjectGradebookStudent[] }>(
              `/api/gradebook/classes/${gbClass.id}/students`
            ).catch(() => ({ students: [] as SubjectGradebookStudent[] }));
            gbRoster = res.students || [];
          }
          if (gbRoster.length > 0) {
            rosterCount = gbRoster.length;
            pendingStudents = gbRoster
              .filter((st) => !hasSubmittedStudent(st.fullName))
              .map((st) => ({
                id: st.id,
                name: st.fullName,
                className: gbClass.className,
              }));
            break;
          }
        } catch {
          // continue to next matching class or homeroom fallback
        }
      }

      // 2. Fallback to Firestore Homeroom roster if no gradebook roster found
      if (rosterCount === 0) {
        try {
          const classes = await listFirestoreHomeroomClasses(auth.currentUser.uid);
          const targetClass = classes.find(
            (c) => normalizeClassName(c.name) === normalizedTarget
          );
          if (targetClass) {
            const roster = await listFirestoreHomeroomStudents(
              targetClass.id,
              auth.currentUser.uid
            );
            if (roster.length > 0) {
              rosterCount = roster.length;
              pendingStudents = roster
                .filter((st) => !hasSubmittedStudent(st.fullName))
                .map((st) => ({ id: st.id, name: st.fullName, className: targetClass.name }));
            }
          }
        } catch {
          // ignore if teacher has no homeroom roster for this class
        }
      }
    }

    // 3. Fallback to registered students from Express API if no class roster exists
    if (rosterCount === 0 && (apiRes.pendingStudents || []).length > 0) {
      pendingStudents = apiRes.pendingStudents.filter(
        (st) => !hasSubmittedStudent(st.name)
      );
      rosterCount = mergedSubs.length + pendingStudents.length;
    }

    setInspecting({
      assignment: a,
      submissions: mergedSubs,
      pendingStudents,
      rosterCount,
    });
  };

  const handleSaveGrade = async () => {
    if (!gradingSub || !inspecting) return;
    if (
      auth.currentUser &&
      !inspecting.assignment.id.startsWith('assign_0') &&
      !gradingSub.id.startsWith('sub_')
    ) {
      await gradeFirestoreSubmission({
        assignmentId: inspecting.assignment.id,
        studentId: gradingSub.studentId,
        mcqScore: gradingSub.mcqScore,
        essayScores: essayScoresInput,
        essayFeedback: essayFeedbackInput,
      });
    } else {
      await apiFetch(`/api/submissions/${gradingSub.id}/grade`, {
        method: 'PATCH',
        body: JSON.stringify({
          essayScores: essayScoresInput,
          essayFeedback: essayFeedbackInput,
        }),
      });
    }
    setGradingSub(null);
    setNotice('Đã chấm bài tự luận và cập nhật tổng điểm cho học sinh!');
    await openTeacherInspect(inspecting.assignment);
    await loadAll();
  };

  const getPromptCategory = (ep: EssayPrompt): 'short_answer' | 'true_false' | 'essay' => {
    if (
      ep.id.startsWith('ep_short_') ||
      ep.prompt.includes('PHẦN III') ||
      ep.prompt.includes('TRẢ LỜI NGẮN')
    ) {
      return 'short_answer';
    }
    if (
      ep.id.startsWith('ep_tf_') ||
      ep.prompt.includes('PHẦN II · ĐÚNG / SAI')
    ) {
      return 'true_false';
    }
    return 'essay';
  };

  const parseShortSubQuestions = (rawPrompt: string): Array<{ label: string; stem: string }> => {
    const body = rawPrompt.replace(/^\[PHẦN III[^\]]*\]\s*\n?/i, '').trim();
    const blocks = body
      .split(/\n{2,}(?=Câu\s+\d+\s*:)/i)
      .map((b) => b.trim())
      .filter(Boolean);
    if (blocks.length <= 1) return [];
    return blocks.map((b, idx) => {
      const m = b.match(/^(Câu\s+\d+)\s*:\s*([\s\S]*)$/i);
      return m
        ? { label: m[1], stem: m[2].trim() }
        : { label: `Câu ${idx + 1}`, stem: b };
    });
  };

  const parseStoredShortSubAnswers = (rawAns: string, count: number): string[] => {
    const out = Array.from({ length: count }, () => '');
    if (!rawAns.trim()) return out;
    const lines = rawAns.split('\n');
    let matchedAny = false;
    for (const line of lines) {
      const m = line.match(/^Câu\s+(\d+)\s*:\s*(.*)$/i);
      if (m) {
        const idx = Number(m[1]) - 1;
        if (idx >= 0 && idx < count) {
          out[idx] = m[2].trim();
          matchedAny = true;
        }
      }
    }
    if (!matchedAny) out[0] = rawAns.trim();
    return out;
  };

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doingAssignment || submittingStudentWork) return;
    if (!user) {
      onOpenAuth('register', 'student');
      return;
    }

    const essayOnlyPrompts = doingAssignment.essayPrompts.filter(
      (ep) => getPromptCategory(ep) === 'essay'
    );
    const hasUploadedEssayFile = essayOnlyPrompts.some(
      (ep) => (essayAttachments[ep.id] || []).length > 0
    );

    if (essayOnlyPrompts.length > 0 && !hasUploadedEssayFile) {
      const msg =
        'Phần Tự luận bắt buộc phải bấm nút "Tải bài làm lên" (ảnh chụp vở viết tay hoặc tệp PDF/Word) thì mới nộp được bài tự luận!';
      setSubmitBlockingMsg(msg);
      showToast({
        variant: 'info',
        title: 'Chưa tải bài làm tự luận lên',
        description: msg,
      });
      return;
    }

    const hasAnyObjective = Object.values(mcqAnswers).some((val) => {
      if (typeof val === 'number') return true;
      if (typeof val === 'string') return val.trim().length > 0;
      if (Array.isArray(val)) return val.some((item) => item === true || item === false);
      return false;
    });
    const hasAnyEssayText = Object.values(essayAnswers).some((val) => val.trim().length > 0);
    const hasAnyAttachment = Object.values(essayAttachments).some((list) => list && list.length > 0);
    if (!hasAnyObjective && !hasAnyEssayText && !hasAnyAttachment) {
      showToast({
        variant: 'info',
        title: 'Bài làm đang trống',
        description:
          'Em hãy hoàn thành ít nhất 1 câu trắc nghiệm, Đúng/Sai, trả lời ngắn hoặc tải bài làm tự luận lên trước khi nộp nhé.',
      });
      return;
    }
    setSubmitBlockingMsg('');
    setSubmittingStudentWork(true);

    try {
      const assignmentMeta: Assignment = {
        id: doingAssignment.id,
        title: doingAssignment.title,
        description: doingAssignment.description,
        grade: doingAssignment.grade,
        className: doingAssignment.className,
        dueDate: doingAssignment.dueDate,
        mcqQuestionIds: doingAssignment.mcqQuestionIds,
        essayPrompts: doingAssignment.essayPrompts,
        createdBy: doingAssignment.createdBy,
        createdByName: doingAssignment.createdByName,
        createdAt: doingAssignment.createdAt,
      };

      const gradeRes = gradeAssignmentSubmission({
        objectiveQuestions: doingAssignment.mcqQuestions,
        mcqAnswers,
        essayPrompts: doingAssignment.essayPrompts,
      });

      let savedSubmission: Submission | null = null;

      if (auth.currentUser && !doingAssignment.id.startsWith('assign_0')) {
        savedSubmission = await saveFirestoreSubmission({
          assignmentId: doingAssignment.id,
          assignmentTitle: doingAssignment.title,
          assignmentOwnerId: doingAssignment.createdBy,
          studentId: auth.currentUser.uid,
          studentName: user.name,
          studentClass: user.className || doingAssignment.className,
          mcqAnswers,
          mcqScore: gradeRes.mcqScore,
          mcqMaxScore: gradeRes.mcqMaxScore,
          part1Score: gradeRes.part1Score,
          part1Max: gradeRes.part1Max,
          part2Score: gradeRes.part2Score,
          part2Max: gradeRes.part2Max,
          part3Score: gradeRes.part3Score,
          part3Max: gradeRes.part3Max,
          essayAnswers,
          essayAttachments,
          essayMaxScore: gradeRes.essayMaxScore,
          status: gradeRes.status,
        });

        // Mirror best-effort to Express/Supabase too
        await apiFetch(`/api/assignments/${doingAssignment.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({
            mcqAnswers,
            essayAnswers,
            essayAttachments,
            assignmentMeta,
            questionsData: doingAssignment.mcqQuestions,
          }),
        }).catch(() => {});
      } else {
        const apiRes = await apiFetch<{ submission: Submission }>(
          `/api/assignments/${doingAssignment.id}/submit`,
          {
            method: 'POST',
            body: JSON.stringify({
              mcqAnswers,
              essayAnswers,
              essayAttachments,
              assignmentMeta,
              questionsData: doingAssignment.mcqQuestions,
            }),
          }
        );
        savedSubmission = apiRes.submission;
      }

      if (savedSubmission) {
        setJustSubmittedResult(savedSubmission);
        setIsRedoingAssignment(false);
        setDoingAssignment((prev) =>
          prev ? { ...prev, mySubmission: savedSubmission } : prev
        );
        studentModalRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }

      const summaryToast = gradeRes.hasEssays
        ? `Máy đã chấm tự động 3 phần: ${gradeRes.mcqScore}/${gradeRes.mcqMaxScore} điểm. Phần Tự luận đã gửi thầy/cô chấm.`
        : `Máy đã chấm tự động xong! Tổng điểm của em: ${gradeRes.totalScore}/${gradeRes.maxTotalScore} điểm.`;
      setNotice(summaryToast);
      showToast({
        variant: 'success',
        title: 'Đã nộp bài & chấm tự động 3 phần!',
        description: summaryToast,
      });
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể nộp bài lúc này. Em vui lòng thử lại.';
      setSubmitBlockingMsg(msg);
      showToast({
        variant: 'error',
        title: 'Chưa thể nộp bài',
        description: msg,
      });
    } finally {
      setSubmittingStudentWork(false);
    }
  };

  // Filtered items inside currently selected grade
  const normalizedQuery = search.trim().toLowerCase();

  const currentGradeClasses: TeacherClassItem[] = selectedGrade
    ? classesByGrade[selectedGrade] || []
    : [];

  const filteredGradeAssignments = useMemo(() => {
    if (!selectedGrade) return [];
    return assignments.filter((a) => {
      if (a.grade !== selectedGrade) return false;
      if (
        selectedClassFilter !== 'all' &&
        normalizeClassName(a.className) !== normalizeClassName(selectedClassFilter)
      ) {
        return false;
      }
      if (normalizedQuery) {
        const hay = `${a.title} ${a.description} ${a.className} ${a.createdByName}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [assignments, selectedGrade, selectedClassFilter, normalizedQuery]);

  // Global search when on top-level 3-grade view
  const globalSearchAssignments = useMemo(() => {
    if (selectedGrade || !normalizedQuery) return [];
    return assignments.filter((a) => {
      const hay = `${a.title} ${a.description} ${a.className} khối ${a.grade}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [selectedGrade, normalizedQuery, assignments]);

  // Modal filtered options for the currently selected grade in modal
  const modalGradeClasses = classesByGrade[grade] || [];
  const modalGradeExams = useMemo(
    () => availableExams.filter((ex) => ex.grade === grade),
    [availableExams, grade]
  );
  const modalFilteredQuestions = useMemo(() => {
    const objectiveOnly = bankQuestions.filter((q) => (q.questionType || 'mcq') !== 'essay');
    if (showAllGradesQuestions) return objectiveOnly;
    const sameGrade = objectiveOnly.filter((q) => q.grade === grade);
    return sameGrade.length > 0 ? sameGrade : objectiveOnly;
  }, [bankQuestions, grade, showAllGradesQuestions]);

  const formatAutoPartsSummary = (sub: Submission): string => {
    const parts: string[] = [];
    if ((sub.part1Max ?? 0) > 0) parts.push(`I: ${sub.part1Score ?? 0}/${sub.part1Max}`);
    if ((sub.part2Max ?? 0) > 0) parts.push(`II: ${sub.part2Score ?? 0}/${sub.part2Max}`);
    if ((sub.part3Max ?? 0) > 0) parts.push(`III: ${sub.part3Score ?? 0}/${sub.part3Max}`);
    return parts.join(' · ');
  };

  const renderAssignmentCard = (a: EnrichedAssignment) => {
    const canDelete =
      isTeacher &&
      !a.id.startsWith('assign_0') &&
      (isAdmin || a.createdBy === auth.currentUser?.uid || a.createdBy === user?.id);

    const p1Count = a.mcqQuestions.filter((q) => (q.questionType || 'mcq') === 'mcq').length;
    const p2Count = a.mcqQuestions.filter((q) => q.questionType === 'true_false').length;
    const p3Count = a.mcqQuestions.filter((q) => q.questionType === 'short_answer').length;
    const partBadges = [
      p1Count > 0 ? `${p1Count} TN` : null,
      p2Count > 0 ? `${p2Count} Đ/S` : null,
      p3Count > 0 ? `${p3Count} TLN` : null,
      a.essayPrompts.length > 0 ? `${a.essayPrompts.length} Tự luận` : null,
    ].filter(Boolean);
    const countLabel =
      partBadges.length > 0
        ? partBadges.join(' · ')
        : `${a.mcqQuestionIds.length} trắc nghiệm · ${a.essayPrompts.length} tự luận`;

    const mySub = a.mySubmission;
    const myPartsDetail = mySub ? formatAutoPartsSummary(mySub) : '';

    return (
      <article
        key={a.id}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between gap-4 hover:border-blue-400 hover:shadow-md transition-all"
      >
        <div>
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-semibold text-blue-700 truncate">
              Lớp {a.className} · Toán {a.grade} · Hạn nộp: {a.dueDate}
            </span>
            <span className="tabular-nums shrink-0 text-slate-500">{countLabel}</span>
          </div>
          <h3 className="mt-2 font-bold text-slate-900 text-base leading-snug">{a.title}</h3>
          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed line-clamp-3">
            {a.description}
          </p>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          {isTeacher ? (
            <>
              <div className="text-xs text-slate-600 tabular-nums">
                Đã nộp: <strong className="text-slate-900">{a.submissionCount}</strong> · Chờ chấm
                tự luận: <strong className="text-amber-700">{a.pendingCount}</strong>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopyShareNotice(a)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-400 hover:text-teal-700 whitespace-nowrap shrink-0"
                  title="Sao chép hướng dẫn & link để gửi nhóm Zalo lớp"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Gửi HS
                </button>
                <button
                  type="button"
                  onClick={() => openTeacherInspect(a)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
                >
                  <Users className="h-3.5 w-3.5" />
                  Kiểm tra &amp; Chấm bài
                </button>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => handleDeleteAssignment(a)}
                    className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                    title="Gỡ bài đã giao"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="text-xs space-y-0.5">
                {mySub ? (
                  mySub.status === 'graded' ? (
                    <div className="space-y-0.5">
                      <span className="font-bold text-emerald-700 tabular-nums block">
                        Tổng điểm: {mySub.totalScore} / {mySub.maxTotalScore} điểm
                      </span>
                      {myPartsDetail && (
                        <span className="text-[11px] text-slate-500 tabular-nums block">
                          Máy chấm ({myPartsDetail})
                          {mySub.essayMaxScore > 0
                            ? ` · Tự luận: ${Number(
                                Object.values(mySub.essayScores || {})
                                  .reduce((acc, v) => acc + Number(v || 0), 0)
                                  .toFixed(2)
                              )}/${mySub.essayMaxScore}`
                            : ''}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      <span className="font-bold text-blue-700 tabular-nums block">
                        Máy chấm 3 phần: {mySub.mcqScore}/{mySub.mcqMaxScore} điểm ·{' '}
                        <span className="text-amber-700">Tự luận chờ GV chấm</span>
                      </span>
                      {myPartsDetail && (
                        <span className="text-[11px] text-slate-500 tabular-nums block">
                          Chi tiết: {myPartsDetail}
                        </span>
                      )}
                    </div>
                  )
                ) : (
                  <span className="text-slate-500 inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" /> Chưa hoàn thành
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    onOpenAuth('register', 'student');
                    return;
                  }
                  setDoingAssignment(a);
                  setMcqAnswers(a.mySubmission?.mcqAnswers ?? {});
                  setEssayAnswers(a.mySubmission?.essayAnswers ?? {});
                  setEssayAttachments(a.mySubmission?.essayAttachments ?? {});
                  setJustSubmittedResult(null);
                  setIsRedoingAssignment(false);
                  setSubmitBlockingMsg('');
                }}
                className="rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                {mySub ? 'Xem điểm & Bài làm' : 'Làm bài tập'}
              </button>
            </>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Workspace Switcher */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
              <ClipboardCheck className="h-5 w-5 text-teal-600 shrink-0" />
              Lớp Học Số — Giao Bài, Phòng Thi &amp; Chấm Phiếu T.N
            </h1>
            <p className="mt-1 text-xs text-slate-600">
              Quản lý bài tập theo Khối 10, 11, 12, tổ chức Phòng Thi Trực Tuyến bấm giờ và chấm phiếu trắc nghiệm bằng ảnh chụp (mẫu trắng đen 10–11 &amp; bản màu 12).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Primary Sub-Section Switcher inside Lớp Học Số */}
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setClassroomSubTab('assignments')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  classroomSubTab === 'assignments'
                    ? 'bg-white text-slate-950 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Giao đề &amp; Bài tập
              </button>
              <button
                type="button"
                onClick={() => setClassroomSubTab('exam-rooms')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  classroomSubTab === 'exam-rooms'
                    ? 'bg-[#0F2D7A] text-white shadow-2xs'
                    : 'text-slate-700 hover:text-[#0F2D7A]'
                }`}
              >
                <Timer className="h-3.5 w-3.5" />
                Phòng Thi Trực Tuyến
              </button>
              {isTeacher && (
                <button
                  type="button"
                  onClick={() => setClassroomSubTab('omr-grading')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    classroomSubTab === 'omr-grading'
                      ? 'bg-rose-600 text-white shadow-2xs'
                      : 'text-slate-700 hover:text-rose-700'
                  }`}
                >
                  <ScanLine className="h-3.5 w-3.5" />
                  Chấm phiếu T.N
                </button>
              )}
            </div>

            {isTeacher && classroomSubTab === 'assignments' && (
              <button
                type="button"
                onClick={() => openAssignModalForGrade(selectedGrade || '12', selectedClassFilter)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-700 shadow-xs whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                {selectedGrade ? `Giao đề / bài tập Khối ${selectedGrade}` : 'Giao đề / bài tập mới'}
              </button>
            )}
          </div>
        </div>

        {/* 1-Click Grade Switcher + Search (only in Giao đề & Bài tập tab) */}
        {classroomSubTab === 'assignments' && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedGrade(null);
                setSelectedClassFilter('all');
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selectedGrade === null
                  ? 'bg-[#0F2D7A] text-white shadow-xs'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Tất cả 3 khối
            </button>

            {GRADE_SECTIONS.map((gs) => {
              const active = selectedGrade === gs.grade;
              const classCount = (classesByGrade[gs.grade] || []).length;
              const assignCount = gradeStats[gs.grade].assignmentCount;
              return (
                <button
                  key={gs.grade}
                  type="button"
                  onClick={() => enterGrade(gs.grade, 'all')}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-teal-600 text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-700'
                  }`}
                >
                  <span>{gs.title}</span>
                  <span
                    className={`tabular-nums text-[11px] ${
                      active ? 'text-teal-100' : 'text-slate-400'
                    }`}
                  >
                    ({classCount} lớp · {assignCount} bài)
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative flex-1 min-w-[210px] max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                selectedGrade
                  ? `Tìm đề, bài tập hoặc lớp Khối ${selectedGrade}...`
                  : 'Tìm nhanh bài tập, đề thi hoặc tên lớp...'
              }
              className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-8 py-2 text-xs sm:text-sm text-slate-900 placeholder-slate-400 focus:border-teal-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        )}
      </div>

      {/* Student / Unlinked Cloud Auth Guidance Banners */}
      {!user && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/90 px-4 py-3.5 text-xs sm:text-sm text-blue-950 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <LogIn className="h-4 w-4 shrink-0 text-blue-700 mt-0.5" />
            <div>
              <div className="font-bold">
                Đăng nhập hoặc đăng ký để xem đúng bài tập Lớp của em &amp; nộp bài
              </div>
              <div className="text-xs text-blue-800 mt-0.5">
                {inAppWebView
                  ? 'Em đang mở link trong Zalo/ứng dụng khác — hãy bấm dấu 3 chấm (⋯) góc trên -> chọn "Mở bằng Safari / Chrome", sau đó đăng nhập bằng Google (Gmail) để thấy đầy đủ đề thầy/cô giao.'
                  : 'Khuyên dùng nút "Đăng nhập nhanh bằng Google (Gmail)" và nhập đúng Lớp (VD: 11A3) để tự động mở đúng bài tập lớp em.'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenAuth('register', 'student')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <LogIn className="h-3.5 w-3.5" />
            Đăng nhập / Đăng ký ngay
          </button>
        </div>
      )}

      {user && !auth.currentUser && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-xs sm:text-sm text-amber-950 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 flex-1 min-w-[240px]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">
                {inAppWebView
                  ? 'Em đang mở trong Zalo / mạng xã hội & chưa liên kết Google Cloud'
                  : 'Tài khoản mật khẩu hiện tại chưa liên kết Google Cloud'}
              </div>
              <div className="text-xs text-amber-900 leading-relaxed">
                {inAppWebView
                  ? 'Để nhận tức thì 100% đề và bài tập thầy/cô vừa giao trên Cloud, em hãy bấm dấu 3 chấm (⋯) góc trên màn hình -> chọn "Mở bằng Safari" hoặc "Mở bằng Chrome", sau đó bấm "Đăng nhập nhanh bằng Google (Gmail)".'
                  : 'Để đồng bộ tức thì 100% đề thầy/cô vừa giao và điểm chấm từ Cloud, hãy bấm nút bên cạnh để đăng nhập bằng Google (Gmail).'}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Làm mới
            </button>
            {inAppWebView && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                    showToast({
                      variant: 'success',
                      title: 'Đã chép đường link trang web',
                      description: 'Em mở ứng dụng Safari hoặc Chrome rồi dán link vào để đăng nhập Google nhé.',
                    });
                  } catch {
                    setNotice('Em hãy bấm dấu 3 chấm (⋯) góc trên rồi chọn "Mở bằng Safari / Chrome".');
                  }
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                <Copy className="h-3.5 w-3.5" />
                Chép link mở Safari
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenAuth('login', user.role)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
            >
              <LogIn className="h-3.5 w-3.5" />
              Đăng nhập Google (Gmail)
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm text-emerald-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{notice}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {publishedReviewPath && onOpenMaterials && (
              <button
                type="button"
                onClick={onOpenMaterials}
                className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-700 whitespace-nowrap"
              >
                Xem trong Kho học liệu
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setNotice('')}
              className="text-emerald-700 hover:text-emerald-950"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* PHÒNG THI TRỰC TUYẾN SUB-SECTION */}
      {classroomSubTab === 'exam-rooms' && (
        <OnlineExamRoomView
          user={user}
          availableExams={availableExams}
          bankQuestions={bankQuestions}
          classesByGrade={classesByGrade}
          onOpenAuth={onOpenAuth}
        />
      )}

      {/* CHẤM PHIẾU TRẮC NGHIỆM (OMR) SUB-SECTION */}
      {classroomSubTab === 'omr-grading' && (
        <OmrGradingView user={user} classesByGrade={classesByGrade} />
      )}

      {/* LEVEL 1: 3 GRADE SUB-SECTIONS (KHỐI 10, KHỐI 11, KHỐI 12) */}
      {classroomSubTab === 'assignments' && selectedGrade === null && (
        <div className="space-y-6">
          {/* Quick entry strip into Phòng Thi Trực Tuyến */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-[#0F2D7A] shrink-0">
                <Timer className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-950">Phòng Thi Trực Tuyến Bấm Giờ</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Kiểm tra nhanh 15–20 phút tự thu bài · Ôn thi Giữa kỳ &amp; Cuối kỳ · Phòng luyện đề THPT Quốc gia Khối 12 (90 phút).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setClassroomSubTab('exam-rooms')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2D7A] px-4 py-2 text-xs font-bold text-white hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0"
            >
              Mở Phòng Thi Trực Tuyến
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {GRADE_SECTIONS.map((gs) => {
              const gradeClasses = classesByGrade[gs.grade] || [];
              const stats = gradeStats[gs.grade];
              const isStudentGrade = studentOwnGrade === gs.grade;

              return (
                <div
                  key={gs.grade}
                  className={`rounded-2xl border bg-white p-5 shadow-xs transition-all flex flex-col justify-between gap-4 ${
                    isStudentGrade
                      ? 'border-teal-500 ring-2 ring-teal-100'
                      : `border-slate-200 ${gs.accentBorder} hover:shadow-md`
                  }`}
                >
                  <div className="space-y-4">
                    <button
                      type="button"
                      onClick={() => enterGrade(gs.grade, 'all')}
                      className="w-full text-left group"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div
                          className={`flex h-12 w-12 items-center justify-center rounded-xl ${gs.accentBg} ${gs.accentIcon} shrink-0`}
                        >
                          <FolderOpen className="h-6 w-6" />
                        </div>
                        {isStudentGrade && (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-teal-700">
                            <GraduationCap className="h-4 w-4" />
                            Khối của em
                          </span>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2">
                        <h2 className="text-xl font-extrabold text-slate-900 group-hover:text-teal-700 transition-colors">
                          {gs.title}
                        </h2>
                        <ChevronRight className="h-5 w-5 text-slate-400 group-hover:text-teal-600 group-hover:translate-x-0.5 transition-all" />
                      </div>
                      <p className="mt-1 text-xs text-slate-600">{gs.subtitle}</p>
                    </button>

                    {/* Summary stats line (Zero-Pill) */}
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums pt-2 border-t border-slate-100">
                      <span className="font-semibold text-slate-800">
                        {gradeClasses.length} lớp học
                      </span>
                      <span>·</span>
                      <span>{stats.assignmentCount} bài đã giao</span>
                      {isTeacher && stats.pendingGradingCount > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-amber-700">
                            {stats.pendingGradingCount} chờ chấm
                          </span>
                        </>
                      )}
                      {!isTeacher && stats.studentTodoCount > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-blue-700">
                            {stats.studentTodoCount} chưa làm
                          </span>
                        </>
                      )}
                    </div>

                    {/* Teacher's created classes in this grade — clickable for instant entry */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                        <School className="h-3.5 w-3.5" />
                        Các lớp {gs.title} đã tạo:
                      </div>
                      {gradeClasses.length === 0 ? (
                        <div className="text-xs text-slate-400 italic">
                          Chưa có lớp nào trong {gs.title} — bấm vào khối để thêm lớp.
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {gradeClasses.map((cls) => (
                            <button
                              key={cls.name}
                              type="button"
                              onClick={() => enterGrade(gs.grade, cls.name)}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 hover:border-teal-400 hover:bg-teal-50 hover:text-teal-800 transition-colors"
                              title={`Xem bài giao của lớp ${cls.name} (${cls.sourceLabel})`}
                            >
                              {cls.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Direct action footer on Grade Card */}
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => enterGrade(gs.grade, 'all')}
                      className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Mở thư mục {gs.title}
                    </button>
                    {isTeacher && (
                      <button
                        type="button"
                        onClick={() => openAssignModalForGrade(gs.grade)}
                        className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Giao bài {gs.title}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Instant Search Results across all 3 grades */}
          {normalizedQuery && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">
                Kết quả tìm kiếm cho &ldquo;{search.trim()}&rdquo; (
                <span className="tabular-nums">{globalSearchAssignments.length}</span> bài)
              </h2>
              {globalSearchAssignments.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                  Không tìm thấy bài tập hoặc đề giao nào khớp từ khóa.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {globalSearchAssignments.map((a) => renderAssignmentCard(a))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* LEVEL 2: INSIDE SELECTED GRADE (KHỐI 10 / KHỐI 11 / KHỐI 12) */}
      {classroomSubTab === 'assignments' && selectedGrade !== null && (
        <div className="space-y-5">
          {/* Breadcrumb */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <button
                type="button"
                onClick={() => {
                  setSelectedGrade(null);
                  setSelectedClassFilter('all');
                }}
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Lớp học số
              </button>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-bold text-slate-900">Khối {selectedGrade}</span>
              {selectedClassFilter !== 'all' && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                  <span className="font-semibold text-teal-700">Lớp {selectedClassFilter}</span>
                </>
              )}
            </div>
          </div>

          {/* Teacher's Classes Bar for this Grade */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <School className="h-4 w-4 text-teal-600" />
                <span>
                  Các lớp Khối {selectedGrade} đã tạo từ đầu năm học (
                  <span className="tabular-nums">{currentGradeClasses.length}</span> lớp)
                </span>
              </div>

              {isTeacher && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddClassBox((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-400 hover:text-teal-700 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm lớp Khối {selectedGrade}
                  </button>
                  <button
                    type="button"
                    onClick={() => openAssignModalForGrade(selectedGrade, selectedClassFilter)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Giao đề / bài tập ngay
                  </button>
                </div>
              )}
            </div>

            {showAddClassBox && isTeacher && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-teal-200 bg-teal-50/60 p-3">
                <input
                  type="text"
                  value={newClassInput}
                  onChange={(e) => setNewClassInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleQuickCreateClass(selectedGrade, newClassInput, false);
                    }
                  }}
                  placeholder={`Nhập tên lớp Khối ${selectedGrade} (VD: ${selectedGrade}A1, ${selectedGrade}A2...)`}
                  className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={addingClass || newClassInput.trim().length < 2}
                  onClick={() => handleQuickCreateClass(selectedGrade, newClassInput, false)}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {addingClass ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Lưu lớp vào Khối {selectedGrade}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddClassBox(false)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Hủy
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedClassFilter('all')}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  selectedClassFilter === 'all'
                    ? 'border-teal-600 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300'
                }`}
              >
                Tất cả lớp Khối {selectedGrade} (
                <span className="tabular-nums">
                  {assignments.filter((a) => a.grade === selectedGrade).length}
                </span>
                )
              </button>

              {currentGradeClasses.map((cls) => {
                const active =
                  selectedClassFilter !== 'all' &&
                  normalizeClassName(selectedClassFilter) === cls.name;
                const count = assignments.filter(
                  (a) => a.grade === selectedGrade && normalizeClassName(a.className) === cls.name
                ).length;

                return (
                  <button
                    key={cls.name}
                    type="button"
                    onClick={() => setSelectedClassFilter(cls.name)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-blue-600 bg-blue-50 text-blue-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
                    }`}
                    title={`${cls.name} · Nguồn: ${cls.sourceLabel}`}
                  >
                    <span>Lớp {cls.name}</span>
                    <span className="tabular-nums text-[11px] text-slate-400">({count})</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Assignments List for Selected Grade / Class */}
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="h-44 rounded-2xl border border-slate-200 bg-white/80 animate-pulse"
                />
              ))}
            </div>
          ) : filteredGradeAssignments.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-700">
                {selectedClassFilter === 'all'
                  ? `Chưa có đề hoặc bài tập nào được giao trong Khối ${selectedGrade}.`
                  : `Chưa có đề hoặc bài tập nào giao cho Lớp ${selectedClassFilter}.`}
              </div>
              {isTeacher && (
                <button
                  type="button"
                  onClick={() => openAssignModalForGrade(selectedGrade, selectedClassFilter)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-700"
                >
                  <Plus className="h-4 w-4" />
                  Giao đề / bài tập cho{' '}
                  {selectedClassFilter === 'all'
                    ? `các lớp Khối ${selectedGrade}`
                    : `Lớp ${selectedClassFilter}`}
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredGradeAssignments.map((a) => renderAssignmentCard(a))}
            </div>
          )}
        </div>
      )}

      {/* Teacher: Unified Assign Exam or Custom Homework to Multiple Grade Classes Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleCreateAssignment}
            className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-blue-200 bg-white p-6 shadow-2xl space-y-5"
          >
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>

            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Giao Đề Thi / Bài Tập — Khối {grade}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Chọn đề kiểm tra có sẵn hoặc soạn bài tập, sau đó tích chọn các lớp trong Khối {grade} để giao cùng lúc.
              </p>
            </div>

            {/* Grade Selector + Due Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Khối lớp giao bài
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['10', '11', '12'] as GradeLevel[]).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => handleModalGradeChange(g)}
                      className={`rounded-xl border py-2 text-xs font-bold transition-colors ${
                        grade === g
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-teal-400'
                      }`}
                    >
                      Khối {g}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Hạn nộp bài</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none"
                />
              </div>
            </div>

            {/* STEP 1: Choose Source (Existing Exam vs Custom Assignment) */}
            <div className="space-y-3">
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setAssignMode('exam')}
                  className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                    assignMode === 'exam'
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Chọn Đề có sẵn Khối {grade} ({modalGradeExams.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAssignMode('custom')}
                  className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                    assignMode === 'custom'
                      ? 'bg-white text-blue-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Tạo Bài tập chọn câu hỏi
                </button>
              </div>

              {assignMode === 'exam' ? (
                <div className="space-y-2">
                  {modalGradeExams.length === 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Chưa có đề kiểm tra nào trong ngân hàng cho Khối {grade}. Thầy/cô có thể chuyển sang tab Tạo bài tập chọn câu hỏi.
                      </span>
                      <button
                        type="button"
                        onClick={() => setAssignMode('custom')}
                        className="rounded-lg bg-amber-400 px-3 py-1 font-bold text-slate-950 hover:bg-amber-300"
                      >
                        Chọn câu hỏi thủ công
                      </button>
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                      {modalGradeExams.map((ex) => {
                        const isPicked = selectedExamId === ex.id;
                        const qCount = ex.questions?.length ?? ex.questionIds?.length ?? 0;
                        return (
                          <button
                            key={ex.id}
                            type="button"
                            onClick={() => handleSelectExamInModal(ex)}
                            className={`w-full text-left rounded-xl border p-3 transition-all flex items-center justify-between gap-3 ${
                              isPicked
                                ? 'border-teal-600 bg-teal-50/90 shadow-2xs'
                                : 'border-slate-200 bg-white hover:border-teal-300'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {ex.title}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                                Toán {ex.grade} · {qCount} câu hỏi · {ex.durationMinutes} phút
                              </div>
                            </div>
                            <span
                              className={`text-xs font-bold shrink-0 ${
                                isPicked ? 'text-teal-700' : 'text-slate-400'
                              }`}
                            >
                              {isPicked ? 'Đã chọn ✓' : 'Chọn đề'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-xs font-semibold text-blue-700">
                        Chọn câu hỏi chấm tự động Khối {grade} (4 đáp án · Đúng/Sai · Trả lời ngắn) — Đã chọn{' '}
                        <span className="tabular-nums">{selectedMcqIds.length}</span>:
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAllGradesQuestions((prev) => !prev)}
                        className="text-[11px] font-semibold text-slate-600 hover:text-blue-700 underline"
                      >
                        {showAllGradesQuestions ? `Chỉ hiện Khối ${grade}` : 'Hiện tất cả 3 khối'}
                      </button>
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      {modalFilteredQuestions.map((q) => {
                        const checked = selectedMcqIds.includes(q.id);
                        const typeTag =
                          q.questionType === 'true_false'
                            ? 'Đúng/Sai'
                            : q.questionType === 'short_answer'
                              ? 'Trả lời ngắn'
                              : '4 đáp án';
                        return (
                          <label
                            key={q.id}
                            className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedMcqIds((prev) =>
                                  checked ? prev.filter((id) => id !== q.id) : [...prev, q.id]
                                )
                              }
                              className="mt-1"
                            />
                            <span className="line-clamp-1">
                              <strong className="text-blue-700">[{typeTag}]</strong> [Toán {q.grade}]{' '}
                              {q.content}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2.5 rounded-xl border border-amber-200/80 bg-amber-50/35 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-bold text-amber-900">
                        Câu hỏi tự luận (giáo viên chấm — hỗ trợ Hình Đề bài &amp; Hình Đáp án)
                      </label>
                      <div className="flex items-center gap-2 text-xs text-slate-600">
                        <span>Điểm tối đa:</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={essayMaxPoints}
                          onChange={(e) => setEssayMaxPoints(Number(e.target.value))}
                          className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      value={essayPromptText}
                      onChange={(e) => setEssayPromptText(e.target.value)}
                      placeholder="Nhập đề bài tự luận (Hình học phẳng 2D, Hình không gian 3D, Đồ thị hoặc Bài toán thực tế; hỗ trợ công thức $...$)..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-slate-600">
                        Chọn loại hình (2D · 3D · Đồ thị · Thực tế) hoặc tải ảnh từ máy cho cả Đề bài &amp; Đáp án:
                      </span>
                      <button
                        type="button"
                        disabled={essayGeneratingVisual !== null || !essayPromptText.trim()}
                        onClick={() => handleGenerateEssayVisual('both')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        {essayGeneratingVisual === 'both' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {essayGeneratingVisual === 'both'
                          ? 'AI đang vẽ 2 hình & soạn đáp án...'
                          : 'AI vẽ Hình Đề & Đáp án (+ Lời giải)'}
                      </button>
                    </div>

                    <MathDiagramPreview
                      role="question"
                      spec={essayVisualSpec}
                      imageDataUrl={essayImageDataUrl}
                      canEdit
                      compact
                      generating={
                        essayGeneratingVisual === 'question' || essayGeneratingVisual === 'both'
                      }
                      onGenerate={(hint, styleCat) =>
                        handleGenerateEssayVisual('question', hint, styleCat)
                      }
                      onUploadImage={(dataUrl) => {
                        setEssayImageDataUrl(dataUrl);
                        setEssayVisualSpec(undefined);
                      }}
                      onRemove={() => {
                        setEssayVisualSpec(undefined);
                        setEssayImageDataUrl(undefined);
                      }}
                    />

                    <div className="space-y-1.5 pt-1 border-t border-amber-200/70">
                      <label className="block text-[11px] font-bold text-emerald-900">
                        Đáp án &amp; Hướng dẫn chấm tự luận (học sinh chỉ xem sau khi thầy chấm xong)
                      </label>
                      <textarea
                        rows={3}
                        value={essaySolutionGuide}
                        onChange={(e) => setEssaySolutionGuide(e.target.value)}
                        placeholder="Nhập lời giải chi tiết & biểu điểm từng bước (hoặc bấm nút AI ở trên để AI tự soạn giúp thầy)..."
                        className="w-full rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
                      />
                      <MathDiagramPreview
                        role="solution"
                        spec={essaySolutionVisualSpec}
                        imageDataUrl={essaySolutionImageDataUrl}
                        canEdit
                        compact
                        generating={
                          essayGeneratingVisual === 'solution' || essayGeneratingVisual === 'both'
                        }
                        onGenerate={(hint, styleCat) =>
                          handleGenerateEssayVisual('solution', hint, styleCat)
                        }
                        onUploadImage={(dataUrl) => {
                          setEssaySolutionImageDataUrl(dataUrl);
                          setEssaySolutionVisualSpec(undefined);
                        }}
                        onRemove={() => {
                          setEssaySolutionVisualSpec(undefined);
                          setEssaySolutionImageDataUrl(undefined);
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Title & Instructions */}
            <div className="grid grid-cols-1 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tiêu đề bài / đề giao
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={`VD: Bài tập ôn tập chương I — Toán ${grade}`}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-teal-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Hướng dẫn làm bài cho học sinh
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ghi chú yêu cầu, thời gian hoàn thành..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-teal-500 focus:outline-none"
                />
              </div>
            </div>

            {/* STEP 2: Multi-Select Teacher's Created Classes in this Grade */}
            <div className="rounded-2xl border border-teal-200 bg-teal-50/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-teal-950 flex items-center gap-1.5">
                  <School className="h-4 w-4 text-teal-700" />
                  Chọn các lớp Khối {grade} cần giao (Đã chọn{' '}
                  <span className="tabular-nums text-teal-700">{selectedTargetClasses.length}</span>{' '}
                  lớp)
                </div>

                {modalGradeClasses.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedTargetClasses.length === modalGradeClasses.length) {
                        setSelectedTargetClasses([]);
                      } else {
                        setSelectedTargetClasses(modalGradeClasses.map((c) => c.name));
                      }
                    }}
                    className="text-xs font-semibold text-teal-800 hover:underline"
                  >
                    {selectedTargetClasses.length === modalGradeClasses.length
                      ? 'Bỏ chọn tất cả'
                      : `Chọn tất cả ${modalGradeClasses.length} lớp Khối ${grade}`}
                  </button>
                )}
              </div>

              {modalGradeClasses.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {modalGradeClasses.map((cls) => {
                    const checked = selectedTargetClasses.includes(cls.name);
                    return (
                      <button
                        key={cls.name}
                        type="button"
                        onClick={() => toggleTargetClass(cls.name)}
                        className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition-all ${
                          checked
                            ? 'border-teal-600 bg-teal-600 text-white shadow-xs'
                            : 'border-slate-300 bg-white text-slate-700 hover:border-teal-400'
                        }`}
                      >
                        {checked ? (
                          <CheckSquare className="h-4 w-4 shrink-0" />
                        ) : (
                          <Square className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                        <span>Lớp {cls.name}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-slate-600">
                  Chưa có lớp nào được tạo trong Khối {grade}. Nhập tên lớp bên dưới để thêm và chọn giao ngay:
                </div>
              )}

              {/* Quick Add Missing Class right inside modal */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  value={modalNewClassInput}
                  onChange={(e) => setModalNewClassInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleQuickCreateClass(grade, modalNewClassInput, true);
                    }
                  }}
                  placeholder={`+ Thêm nhanh lớp Khối ${grade} (VD: ${grade}A1, ${grade}A2...)`}
                  className="flex-1 min-w-[180px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-teal-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={addingClass || modalNewClassInput.trim().length < 2}
                  onClick={() => handleQuickCreateClass(grade, modalNewClassInput, true)}
                  className="inline-flex items-center gap-1 rounded-xl border border-teal-600 bg-white px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {addingClass ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Thêm &amp; chọn
                </button>
              </div>
            </div>

            <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoPublishReview}
                onChange={(e) => setAutoPublishReview(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span className="text-xs font-medium text-slate-800 leading-snug">
                Đồng thời lưu 1 bản vào Kho Học Liệu (Khối {grade}) để học sinh ôn tập lại sau này
              </span>
            </label>

            {assignError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {assignError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submittingAssign || selectedTargetClasses.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-5 py-2 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {submittingAssign ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {submittingAssign
                  ? 'Đang giao bài...'
                  : `Giao ngay cho ${selectedTargetClasses.length} lớp Khối ${grade}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Teacher: Inspect Completion & Grade Modal */}
      {inspecting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl border border-blue-200 bg-white p-6 shadow-2xl space-y-5">
            <button
              type="button"
              onClick={() => {
                setInspecting(null);
                setGradingSub(null);
              }}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>

            <div>
              <div className="text-xs font-semibold text-blue-700">
                Lớp {inspecting.assignment.className} · Khối {inspecting.assignment.grade} · Hạn nộp:{' '}
                {inspecting.assignment.dueDate}
              </div>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                {inspecting.assignment.title}
              </h2>
              <p className="text-xs text-slate-500">
                Quản lý tiến độ hoàn thành &amp; chấm bài tự luận
              </p>
            </div>

            {/* Completion summary strip */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums text-slate-700">
                <span>
                  Đã nộp:{' '}
                  <strong className="text-emerald-700">{inspecting.submissions.length}</strong>
                  {inspecting.rosterCount > 0 ? ` / ${inspecting.rosterCount} HS` : ' HS'}
                </span>
                {inspecting.rosterCount > 0 && (
                  <>
                    <span>
                      Chưa nộp:{' '}
                      <strong className="text-rose-700">{inspecting.pendingStudents.length} HS</strong>
                    </span>
                    <span>
                      Tỉ lệ hoàn thành:{' '}
                      <strong className="text-blue-700">
                        {Math.min(
                          100,
                          Math.round((inspecting.submissions.length / inspecting.rosterCount) * 100)
                        )}
                        %
                      </strong>
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleCopyShareNotice(inspecting.assignment)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-400 hover:text-teal-700 whitespace-nowrap"
              >
                <Share2 className="h-3.5 w-3.5" />
                Copy thông báo gửi Zalo lớp
              </button>
            </div>

            {/* Completion status split */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2">
                <div className="text-xs font-bold text-emerald-800">
                  Học sinh ĐÃ hoàn thành (
                  <span className="tabular-nums">{inspecting.submissions.length}</span>)
                </div>
                {inspecting.submissions.length === 0 ? (
                  <div className="text-xs text-slate-500">Chưa có học sinh nào nộp bài.</div>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {inspecting.submissions.map((s) => {
                      const autoPartsLine = formatAutoPartsSummary(s);
                      const hasEssayToGrade = inspecting.assignment.essayPrompts.length > 0;
                      const essaySum = Number(
                        Object.values(s.essayScores || {})
                          .reduce((acc, v) => acc + Number(v || 0), 0)
                          .toFixed(2)
                      );
                      return (
                        <div
                          key={s.id}
                          className="rounded-xl border border-emerald-100 bg-white p-3 flex items-center justify-between gap-2 shadow-2xs"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900">
                              {s.studentName} ({s.studentClass})
                            </div>
                            <div className="text-xs text-slate-600 tabular-nums mt-0.5">
                              Máy chấm 3 phần: <strong className="text-blue-700">{s.mcqScore}/{s.mcqMaxScore}</strong>
                              {autoPartsLine ? ` (${autoPartsLine})` : ''}
                            </div>
                            <div className="text-xs text-slate-600 tabular-nums">
                              {hasEssayToGrade && (
                                <>
                                  Tự luận:{' '}
                                  {s.status === 'graded' ? (
                                    <strong className="text-emerald-700">
                                      {essaySum}/{s.essayMaxScore}
                                    </strong>
                                  ) : (
                                    <span className="text-amber-700 font-semibold">chờ chấm</span>
                                  )}{' '}
                                  ·{' '}
                                </>
                              )}
                              Tổng: <strong className="text-slate-900">{s.totalScore}/{s.maxTotalScore}</strong> ·{' '}
                              <span
                                className={
                                  s.status === 'graded'
                                    ? 'text-emerald-700 font-semibold'
                                    : 'text-amber-700 font-semibold'
                                }
                              >
                                {s.status === 'graded' ? 'Đã chấm xong' : 'Chờ chấm tự luận'}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setGradingSub(s);
                              setEssayScoresInput(s.essayScores);
                              setEssayFeedbackInput(s.essayFeedback);
                            }}
                            className={`rounded-lg px-3 py-1.5 text-xs font-bold shrink-0 ${
                              hasEssayToGrade
                                ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {hasEssayToGrade ? 'Chấm tự luận' : 'Xem & Nhận xét'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-rose-800">
                    Học sinh CHƯA hoàn thành (
                    <span className="tabular-nums">{inspecting.pendingStudents.length}</span>)
                  </div>
                  {inspecting.pendingStudents.length > 0 && (
                    <button
                      type="button"
                      onClick={handleCopyPendingList}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 whitespace-nowrap"
                    >
                      <Copy className="h-3 w-3" />
                      Copy DS chưa nộp
                    </button>
                  )}
                </div>
                {inspecting.rosterCount === 0 ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 leading-relaxed">
                    Lớp <strong>{inspecting.assignment.className}</strong> chưa có danh sách học sinh để đối chiếu. Thầy/cô hãy nhập danh sách học sinh tại mục <strong>Sổ điểm GVBM</strong> hoặc <strong>Quản lý lớp chủ nhiệm</strong> (chỉ cần nhập 1 lần từ đầu năm) để hệ thống tự động lọc rõ tên từng em chưa làm bài.
                  </div>
                ) : inspecting.pendingStudents.length === 0 ? (
                  <div className="text-xs text-emerald-700 font-medium">
                    100% học sinh trong danh sách lớp {inspecting.assignment.className} đã nộp bài!
                  </div>
                ) : (
                  <ul className="space-y-1.5 text-xs text-slate-700 max-h-72 overflow-y-auto">
                    {inspecting.pendingStudents.map((st, idx) => (
                      <li
                        key={st.id}
                        className="rounded-lg border border-rose-100 bg-white px-3 py-2 flex items-center justify-between"
                      >
                        <span className="font-medium">
                          {idx + 1}. {st.name}
                        </span>
                        <span className="text-slate-500">Lớp {st.className}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Essay Grading Box */}
            {gradingSub && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50/50 p-5 space-y-4">
                <div className="space-y-2">
                  <div className="font-bold text-amber-950 text-sm">
                    {inspecting.assignment.essayPrompts.length > 0
                      ? `Chấm phần Tự luận của ${gradingSub.studentName}`
                      : `Chi tiết kết quả & Nhận xét của ${gradingSub.studentName}`}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                    {(gradingSub.part1Max ?? 0) > 0 && (
                      <div className="rounded-xl border border-blue-200 bg-white px-3 py-2">
                        <div className="text-[11px] text-slate-500">Phần I · 4 đáp án</div>
                        <div className="font-bold text-blue-700 mt-0.5">
                          {gradingSub.part1Score ?? 0} / {gradingSub.part1Max} đ
                        </div>
                      </div>
                    )}
                    {(gradingSub.part2Max ?? 0) > 0 && (
                      <div className="rounded-xl border border-indigo-200 bg-white px-3 py-2">
                        <div className="text-[11px] text-slate-500">Phần II · Đúng/Sai</div>
                        <div className="font-bold text-indigo-700 mt-0.5">
                          {gradingSub.part2Score ?? 0} / {gradingSub.part2Max} đ
                        </div>
                      </div>
                    )}
                    {(gradingSub.part3Max ?? 0) > 0 && (
                      <div className="rounded-xl border border-teal-200 bg-white px-3 py-2">
                        <div className="text-[11px] text-slate-500">Phần III · Trả lời ngắn</div>
                        <div className="font-bold text-teal-700 mt-0.5">
                          {gradingSub.part3Score ?? 0} / {gradingSub.part3Max} đ
                        </div>
                      </div>
                    )}
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
                      <div className="text-[11px] text-emerald-800 font-medium">Máy chấm tự động</div>
                      <div className="font-extrabold text-emerald-800 mt-0.5">
                        {gradingSub.mcqScore} / {gradingSub.mcqMaxScore} đ
                      </div>
                    </div>
                  </div>
                </div>

                {inspecting.assignment.essayPrompts.length === 0 ? (
                  <div className="rounded-xl border border-emerald-200 bg-white p-3.5 text-xs text-emerald-800">
                    Đề này không có câu Tự luận — cả 3 phần trắc nghiệm đã được máy chấm tự động xong. Thầy/cô có thể nhập thêm lời nhận xét cho học sinh bên dưới nếu muốn.
                  </div>
                ) : (
                  inspecting.assignment.essayPrompts.map((ep, idx) => {
                    const category = getPromptCategory(ep);
                    const epAttachments = gradingSub.essayAttachments?.[ep.id] || [];
                    const studentText = gradingSub.essayAnswers[ep.id] || '';
                    return (
                      <div
                        key={ep.id}
                        className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
                      >
                        <div className="text-xs font-semibold text-blue-700">
                          {category === 'short_answer'
                            ? `Phần Trả lời ngắn ${idx + 1}`
                            : category === 'true_false'
                              ? `Phần Đúng / Sai ${idx + 1}`
                              : `Câu tự luận ${idx + 1}`}{' '}
                          (Tối đa {ep.maxPoints} điểm):
                        </div>
                        <div className="text-xs text-slate-700 whitespace-pre-wrap">
                          <MathText text={ep.prompt} />
                        </div>
                        <MathDiagramPreview
                          role="question"
                          spec={ep.visualSpec}
                          imageDataUrl={ep.imageDataUrl}
                          hideWhenEmpty
                          compact
                        />
                        {(ep.solutionGuide || ep.solutionVisualSpec || ep.solutionImageDataUrl) && (
                          <details className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-950">
                            <summary className="cursor-pointer font-bold text-emerald-800 hover:text-emerald-900">
                              Xem Đáp án &amp; Hình minh họa hướng dẫn chấm
                            </summary>
                            <div className="mt-2 space-y-2">
                              {ep.solutionGuide && <MathText text={ep.solutionGuide} />}
                              <MathDiagramPreview
                                role="solution"
                                spec={ep.solutionVisualSpec}
                                imageDataUrl={ep.solutionImageDataUrl}
                                hideWhenEmpty
                                compact
                              />
                            </div>
                          </details>
                        )}
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800 space-y-2">
                          {studentText ? (
                            <MathText
                              text={
                                category === 'short_answer' && /\\|\^|_/.test(studentText) && !studentText.includes('$')
                                  ? studentText
                                      .split('\n')
                                      .map((ln) => {
                                        const m = ln.match(/^(Câu\s+\d+\s*:\s*)(.+)$/i);
                                        return m ? `${m[1]}$${m[2]}$` : `$${ln}$`;
                                      })
                                      .join('\n')
                                  : studentText
                              }
                            />
                          ) : (
                            <span className="text-slate-500 italic">
                              {epAttachments.length > 0
                                ? '(Học sinh nộp qua ảnh/tệp bài làm bên dưới)'
                                : '(Học sinh bỏ trống)'}
                            </span>
                          )}
                        </div>
                        {epAttachments.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-bold text-amber-800">
                              Ảnh / Tệp bài làm học sinh đã tải lên ({epAttachments.length}):
                            </div>
                            <EssayAttachmentGallery attachments={epAttachments} />
                          </div>
                        )}
                        <div className="flex items-center gap-3">
                          <label className="text-xs font-medium text-slate-700">Điểm tự luận câu này:</label>
                          <input
                            type="number"
                            step="0.25"
                            min={0}
                            max={ep.maxPoints}
                            value={essayScoresInput[ep.id] ?? 0}
                            onChange={(e) =>
                              setEssayScoresInput((prev) => ({
                                ...prev,
                                [ep.id]: Number(e.target.value),
                              }))
                            }
                            className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    );
                  })
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Lời phê / Nhận xét của giáo viên
                  </label>
                  <textarea
                    rows={2}
                    value={essayFeedbackInput}
                    onChange={(e) => setEssayFeedbackInput(e.target.value)}
                    placeholder="Nhập nhận xét chi tiết cho học sinh..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setGradingSub(null)}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveGrade}
                    className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    Lưu điểm &amp; Gửi kết quả
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Student: Solve & Review Assignment Modal */}
      {doingAssignment && (() => {
        const activeSub = justSubmittedResult || doingAssignment.mySubmission;
        const showAutoReview = Boolean(activeSub) && !isRedoingAssignment;
        const part1Mcq = doingAssignment.mcqQuestions.filter(
          (q) => (q.questionType || 'mcq') === 'mcq'
        );
        const part2Tf = doingAssignment.mcqQuestions.filter(
          (q) => q.questionType === 'true_false'
        );
        const part3Short = doingAssignment.mcqQuestions.filter(
          (q) => q.questionType === 'short_answer'
        );
        const hasRealEssays = doingAssignment.essayPrompts.length > 0;
        const canStudentRedo =
          !activeSub ||
          activeSub.status === 'pending_grading' ||
          activeSub.essayMaxScore === 0;
        const gradedEssaySum = activeSub
          ? Number(
              Object.values(activeSub.essayScores || {})
                .reduce((acc, v) => acc + Number(v || 0), 0)
                .toFixed(2)
            )
          : 0;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
            <form
              ref={studentModalRef}
              onSubmit={handleStudentSubmit}
              className="relative w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-blue-200 bg-white p-6 shadow-2xl space-y-5"
            >
              <button
                type="button"
                onClick={() => {
                  setDoingAssignment(null);
                  setJustSubmittedResult(null);
                  setIsRedoingAssignment(false);
                }}
                className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>

              <div>
                <div className="text-xs font-semibold text-blue-700">
                  Lớp {doingAssignment.className} · Toán {doingAssignment.grade} · Hạn nộp:{' '}
                  {doingAssignment.dueDate}
                </div>
                <h2 className="text-lg font-bold text-slate-900 pr-8 mt-0.5">
                  {doingAssignment.title}
                </h2>
                <p className="text-xs text-slate-500 mt-1">{doingAssignment.description}</p>
              </div>

              {/* Instant 3-Part Auto-Grading Result Summary Card */}
              {showAutoReview && activeSub && (
                <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                      <div>
                        <div className="text-sm font-bold text-slate-950">
                          {activeSub.status === 'graded'
                            ? `Kết quả bài làm: ${activeSub.totalScore} / ${activeSub.maxTotalScore} điểm`
                            : `Đã chấm tự động 3 phần: ${activeSub.mcqScore} / ${activeSub.mcqMaxScore} điểm`}
                        </div>
                        <div className="text-xs text-slate-600">
                          {activeSub.status === 'graded'
                            ? 'Tất cả các phần đã hoàn tất chấm điểm.'
                            : 'Phần I, II, III đã có điểm ngay · Phần IV Tự luận đang chờ giáo viên chấm.'}
                        </div>
                      </div>
                    </div>
                    {canStudentRedo && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsRedoingAssignment(true);
                          setJustSubmittedResult(null);
                        }}
                        className="rounded-xl border border-blue-300 bg-white px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                      >
                        Làm lại bài
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                    {(activeSub.part1Max ?? (part1Mcq.length > 0 ? activeSub.mcqMaxScore : 0)) > 0 && (
                      <div className="rounded-xl border border-blue-200 bg-white p-3">
                        <div className="text-[11px] font-medium text-slate-500">
                          Phần I · 4 đáp án
                        </div>
                        <div className="text-base font-extrabold text-blue-700 mt-0.5">
                          {activeSub.part1Score ?? activeSub.mcqScore} /{' '}
                          {activeSub.part1Max ?? activeSub.mcqMaxScore} đ
                        </div>
                      </div>
                    )}
                    {(activeSub.part2Max ?? 0) > 0 && (
                      <div className="rounded-xl border border-indigo-200 bg-white p-3">
                        <div className="text-[11px] font-medium text-slate-500">
                          Phần II · Đúng / Sai
                        </div>
                        <div className="text-base font-extrabold text-indigo-700 mt-0.5">
                          {activeSub.part2Score ?? 0} / {activeSub.part2Max} đ
                        </div>
                      </div>
                    )}
                    {(activeSub.part3Max ?? 0) > 0 && (
                      <div className="rounded-xl border border-teal-200 bg-white p-3">
                        <div className="text-[11px] font-medium text-slate-500">
                          Phần III · Trả lời ngắn
                        </div>
                        <div className="text-base font-extrabold text-teal-700 mt-0.5">
                          {activeSub.part3Score ?? 0} / {activeSub.part3Max} đ
                        </div>
                      </div>
                    )}
                    {hasRealEssays ? (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                        <div className="text-[11px] font-medium text-amber-800">
                          Phần IV · Tự luận
                        </div>
                        {activeSub.status === 'graded' ? (
                          <div className="text-base font-extrabold text-emerald-700 mt-0.5">
                            {gradedEssaySum} / {activeSub.essayMaxScore} đ
                          </div>
                        ) : (
                          <div className="text-xs font-bold text-amber-800 mt-1">
                            Chờ GV chấm ({activeSub.essayMaxScore} đ)
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                        <div className="text-[11px] font-medium text-emerald-800">
                          Tổng điểm cuối cùng
                        </div>
                        <div className="text-base font-extrabold text-emerald-800 mt-0.5">
                          {activeSub.totalScore} / {activeSub.maxTotalScore} đ
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeSub?.essayFeedback && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">
                  <strong>Nhận xét của Giáo viên: </strong>
                  {activeSub.essayFeedback}
                </div>
              )}

              {/* PART I: 4-OPTION MCQ (AUTO-GRADED) */}
              {part1Mcq.length > 0 && (
                <div className="space-y-3">
                  <div className="text-xs font-bold text-blue-700">
                    PHẦN I. TRẮC NGHIỆM 4 ĐÁP ÁN (MÁY CHẤM TỰ ĐỘNG)
                  </div>
                  {part1Mcq.map((q, idx) => {
                    const picked = mcqAnswers[q.id];
                    const isCorrect = showAutoReview && picked === q.correctIndex;
                    return (
                      <div
                        key={q.id}
                        className={`rounded-xl border p-4 space-y-2.5 ${
                          showAutoReview
                            ? isCorrect
                              ? 'border-emerald-200 bg-emerald-50/35'
                              : 'border-rose-200 bg-rose-50/30'
                            : 'border-slate-200 bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 text-sm font-semibold text-slate-900">
                          <div>
                            Câu {idx + 1}: <MathText text={q.content} className="inline" />
                          </div>
                          {showAutoReview && (
                            <span
                              className={`text-xs font-bold shrink-0 ${
                                isCorrect ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {isCorrect
                                ? 'Đúng'
                                : `Sai · Đáp án ${['A', 'B', 'C', 'D'][q.correctIndex] || 'A'}`}
                            </span>
                          )}
                        </div>
                        <MathDiagramPreview
                          role="question"
                          spec={q.visualSpec}
                          imageDataUrl={q.imageDataUrl}
                          hideWhenEmpty
                          compact
                        />
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          {q.options.map((opt, oIdx) => {
                            const isSelected = picked === oIdx;
                            const isRightOpt = showAutoReview && oIdx === q.correctIndex;
                            const btnStyle = showAutoReview
                              ? isRightOpt
                                ? 'border-emerald-500 bg-emerald-50 text-emerald-900 font-semibold'
                                : isSelected
                                  ? 'border-rose-400 bg-rose-50 text-rose-900 font-semibold'
                                  : 'border-slate-200 bg-white text-slate-600'
                              : isSelected
                                ? 'border-blue-600 bg-blue-50 text-blue-900 font-semibold'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-blue-400';

                            return (
                              <button
                                key={oIdx}
                                type="button"
                                disabled={showAutoReview}
                                onClick={() =>
                                  setMcqAnswers((prev) => ({ ...prev, [q.id]: oIdx }))
                                }
                                className={`text-left rounded-xl border px-3 py-2 transition-colors ${btnStyle}`}
                              >
                                <span className="font-bold mr-1.5">
                                  {['A', 'B', 'C', 'D'][oIdx]}.
                                </span>
                                <MathText text={opt} className="inline" />
                              </button>
                            );
                          })}
                        </div>
                        {showAutoReview && (q.explanation || q.solutionVisualSpec || q.solutionImageDataUrl) && (
                          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-900 space-y-1.5">
                            {q.explanation && (
                              <div>
                                <strong className="mr-1">Hướng dẫn giải:</strong>
                                <MathText text={q.explanation} className="inline" />
                              </div>
                            )}
                            <MathDiagramPreview
                              role="solution"
                              spec={q.solutionVisualSpec}
                              imageDataUrl={q.solutionImageDataUrl}
                              hideWhenEmpty
                              compact
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* PART II: TRUE / FALSE 4-STATEMENT (AUTO-GRADED) */}
              {part2Tf.length > 0 && (
                <div className="space-y-3.5">
                  <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-2.5 text-xs font-extrabold text-indigo-900">
                    PHẦN II. TRẮC NGHIỆM ĐÚNG / SAI (MÁY CHẤM TỰ ĐỘNG — Tích chọn Đúng hoặc Sai cho từng ý)
                  </div>
                  {part2Tf.map((q, idx) => {
                    const items = q.trueFalseItems || [];
                    const currentArr = Array.isArray(mcqAnswers[q.id])
                      ? (mcqAnswers[q.id] as Array<boolean | null>)
                      : [null, null, null, null];
                    const subCorrectCount = showAutoReview
                      ? items.reduce(
                          (acc, st, sIdx) => acc + (currentArr[sIdx] === st.isTrue ? 1 : 0),
                          0
                        )
                      : 0;
                    const earnedPts = showAutoReview
                      ? Number((getTrueFalseCreditRatio(subCorrectCount) * (q.points ?? 1)).toFixed(2))
                      : 0;

                    return (
                      <div key={q.id} className="space-y-1.5">
                        <TrueFalseTable
                          questionLabel={`Câu ${idx + 1}`}
                          stem={q.content}
                          visualNode={
                            q.visualSpec || q.imageDataUrl ? (
                              <MathDiagramPreview
                                role="question"
                                spec={q.visualSpec}
                                imageDataUrl={q.imageDataUrl}
                                hideWhenEmpty
                                compact
                              />
                            ) : undefined
                          }
                          statements={items.map((st, sIdx) => ({
                            letter: ['a', 'b', 'c', 'd'][sIdx] || String(sIdx + 1),
                            text: st.text,
                            isTrue: st.isTrue,
                          }))}
                          choices={currentArr}
                          disabled={showAutoReview}
                          showResult={showAutoReview}
                          onSelect={(sIdx, val) => {
                            setMcqAnswers((prev) => {
                              const prevRow = Array.isArray(prev[q.id])
                                ? [...(prev[q.id] as Array<boolean | null>)]
                                : [null, null, null, null];
                              prevRow[sIdx] = val;
                              return { ...prev, [q.id]: prevRow };
                            });
                          }}
                        />
                        {showAutoReview && (
                          <div className="space-y-1.5">
                            <div className="text-right text-xs font-semibold text-indigo-800 tabular-nums px-1">
                              Đúng {subCorrectCount}/4 ý · Điểm câu này: {earnedPts} / {q.points ?? 1} đ
                            </div>
                            {(q.explanation || q.solutionVisualSpec || q.solutionImageDataUrl) && (
                              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-900 space-y-1.5">
                                {q.explanation && (
                                  <div>
                                    <strong className="mr-1">Hướng dẫn giải:</strong>
                                    <MathText text={q.explanation} className="inline" />
                                  </div>
                                )}
                                <MathDiagramPreview
                                  role="solution"
                                  spec={q.solutionVisualSpec}
                                  imageDataUrl={q.solutionImageDataUrl}
                                  hideWhenEmpty
                                  compact
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* PART III: SHORT ANSWER (AUTO-GRADED) */}
              {part3Short.length > 0 && (
                <div className="space-y-3">
                  <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs font-extrabold text-teal-900">
                    PHẦN III. TRẢ LỜI NGẮN (MÁY CHẤM TỰ ĐỘNG — Hỗ trợ phân số, căn bậc hai, số thập phân)
                  </div>
                  {part3Short.map((q, idx) => {
                    const studentVal =
                      typeof mcqAnswers[q.id] === 'string' ? (mcqAnswers[q.id] as string) : '';
                    const isMatched =
                      showAutoReview && isShortAnswerMatch(studentVal, q.shortAnswer);

                    return (
                      <div
                        key={q.id}
                        className={`rounded-xl border p-4 space-y-2.5 ${
                          showAutoReview
                            ? isMatched
                              ? 'border-emerald-200 bg-emerald-50/35'
                              : 'border-rose-200 bg-rose-50/30'
                            : 'border-teal-200 bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 text-sm text-slate-900">
                          <div>
                            <strong className="text-teal-700 mr-1.5">Câu {idx + 1}:</strong>
                            <MathText text={q.content} className="inline" />
                          </div>
                          {showAutoReview && (
                            <span
                              className={`text-xs font-bold shrink-0 tabular-nums ${
                                isMatched ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {isMatched ? `Đúng (+${q.points ?? 0.5}đ)` : 'Chưa đúng'}
                            </span>
                          )}
                        </div>

                        <MathDiagramPreview
                          role="question"
                          spec={q.visualSpec}
                          imageDataUrl={q.imageDataUrl}
                          hideWhenEmpty
                          compact
                        />

                        {showAutoReview ? (
                          <div className="space-y-2">
                            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs space-y-1">
                              <div>
                                <span className="text-slate-500">Đáp số của em: </span>
                                <strong className="text-slate-900">
                                  {studentVal ? (
                                    <MathText
                                      text={
                                        /\\|\^|_/.test(studentVal) && !studentVal.includes('$')
                                          ? `$${studentVal}$`
                                          : studentVal
                                      }
                                      className="inline"
                                    />
                                  ) : (
                                    '(Bỏ trống)'
                                  )}
                                </strong>
                              </div>
                              {!isMatched && q.shortAnswer && (
                                <div className="text-emerald-700">
                                  <span>Đáp án đúng: </span>
                                  <strong>
                                    <MathText
                                      text={
                                        /\\|\^|_/.test(q.shortAnswer) && !q.shortAnswer.includes('$')
                                          ? `$${q.shortAnswer}$`
                                          : q.shortAnswer
                                      }
                                      className="inline"
                                    />
                                  </strong>
                                </div>
                              )}
                            </div>
                            {(q.explanation || q.solutionVisualSpec || q.solutionImageDataUrl) && (
                              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-900 space-y-1.5">
                                {q.explanation && (
                                  <div>
                                    <strong className="mr-1">Hướng dẫn giải:</strong>
                                    <MathText text={q.explanation} className="inline" />
                                  </div>
                                )}
                                <MathDiagramPreview
                                  role="solution"
                                  spec={q.solutionVisualSpec}
                                  imageDataUrl={q.solutionImageDataUrl}
                                  hideWhenEmpty
                                  compact
                                />
                              </div>
                            )}
                          </div>
                        ) : (
                          <MathFormulaInput
                            compact
                            value={studentVal}
                            onChange={(nextVal) =>
                              setMcqAnswers((prev) => ({ ...prev, [q.id]: nextVal }))
                            }
                            placeholder={`Nhập đáp số Câu ${idx + 1} (VD: 12 ; -2,5 ; \\frac{3}{4})...`}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* PART IV: ESSAY (TEACHER GRADES) + LEGACY FALLBACK */}
              {doingAssignment.essayPrompts.length > 0 && (() => {
                const totalEssayBytes = Object.values(essayAttachments)
                  .flat()
                  .reduce((sum, item) => sum + item.size, 0);

                return (
                  <div className="space-y-4">
                    <div className="text-xs font-bold text-amber-700">
                      PHẦN IV. TỰ LUẬN (GIÁO VIÊN CHẤM)
                    </div>
                    {doingAssignment.essayPrompts.map((ep, idx) => {
                      const category = getPromptCategory(ep);
                      const subShortQs =
                        category === 'short_answer' ? parseShortSubQuestions(ep.prompt) : [];
                      const epFiles = essayAttachments[ep.id] || [];

                      if (category === 'short_answer') {
                        const storedSubs =
                          subShortQs.length > 0
                            ? parseStoredShortSubAnswers(essayAnswers[ep.id] || '', subShortQs.length)
                            : [];
                        return (
                          <div
                            key={ep.id}
                            className="rounded-xl border border-teal-200 bg-teal-50/35 p-4 space-y-3"
                          >
                            <div className="text-xs font-bold text-teal-800">
                              Trả lời ngắn ({ep.maxPoints} điểm) — Dùng nút công thức toán để nhập phân số, căn bậc hai, số mũ, π...
                            </div>

                            {subShortQs.length > 0 ? (
                              <div className="space-y-3">
                                {subShortQs.map((sq, sIdx) => (
                                  <div
                                    key={sq.label}
                                    className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-2.5"
                                  >
                                    <div className="text-sm text-slate-900">
                                      <strong className="text-teal-700 mr-1.5">{sq.label}:</strong>
                                      <MathText text={sq.stem} className="inline" />
                                    </div>
                                    <MathFormulaInput
                                      compact
                                      value={storedSubs[sIdx] || ''}
                                      onChange={(nextVal) => {
                                        const nextArr = [...storedSubs];
                                        nextArr[sIdx] = nextVal;
                                        const combined = subShortQs
                                          .map((item, k) => `${item.label}: ${nextArr[k] || ''}`)
                                          .join('\n');
                                        setEssayAnswers((prev) => ({ ...prev, [ep.id]: combined }));
                                      }}
                                      placeholder={`Nhập đáp số ${sq.label} (VD: 12 ; -2,5 ; \\frac{3}{4})...`}
                                    />
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <>
                                <div className="text-sm text-slate-900 whitespace-pre-wrap">
                                  <strong>Bài {idx + 1} ({ep.maxPoints} điểm): </strong>
                                  <MathText text={ep.prompt} className="inline" />
                                </div>
                                <MathFormulaInput
                                  value={essayAnswers[ep.id] || ''}
                                  onChange={(nextVal) =>
                                    setEssayAnswers((prev) => ({ ...prev, [ep.id]: nextVal }))
                                  }
                                  placeholder="Nhập đáp số hoặc bấm công thức toán bên dưới..."
                                />
                              </>
                            )}
                          </div>
                        );
                      }

                      if (category === 'true_false') {
                        const parsedTfQs = parseTrueFalsePromptBlock(ep.prompt);
                        if (parsedTfQs.length > 0) {
                          const grid = parseStoredTrueFalseGrid(
                            essayAnswers[ep.id] || '',
                            parsedTfQs
                          );
                          return (
                            <div key={ep.id} className="space-y-3.5">
                              <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-2.5 text-xs font-extrabold text-indigo-900">
                                PHẦN II. TRẮC NGHIỆM ĐÚNG / SAI ({ep.maxPoints} điểm) — Tích chọn vào ô Đúng hoặc Sai cho từng phát biểu
                              </div>
                              {parsedTfQs.map((tfQ, qIdx) => (
                                <TrueFalseTable
                                  key={`${ep.id}-${qIdx}`}
                                  questionLabel={tfQ.label}
                                  stem={tfQ.stem}
                                  statements={tfQ.statements}
                                  choices={grid[qIdx] || []}
                                  disabled={showAutoReview}
                                  onSelect={(sIdx, val) => {
                                    const nextGrid = grid.map((r) => [...r]);
                                    nextGrid[qIdx][sIdx] = val;
                                    const serialized = serializeTrueFalseGrid(parsedTfQs, nextGrid);
                                    setEssayAnswers((prev) => ({ ...prev, [ep.id]: serialized }));
                                  }}
                                />
                              ))}
                            </div>
                          );
                        }

                        return (
                          <div
                            key={ep.id}
                            className="rounded-xl border border-indigo-200 bg-indigo-50/35 p-4 space-y-2.5"
                          >
                            <div className="text-sm text-slate-900 whitespace-pre-wrap">
                              <MathText text={ep.prompt} />
                            </div>
                            <textarea
                              rows={3}
                              disabled={showAutoReview}
                              value={essayAnswers[ep.id] || ''}
                              onChange={(e) =>
                                setEssayAnswers((prev) => ({ ...prev, [ep.id]: e.target.value }))
                              }
                              placeholder="Ghi đáp án Đúng (Đ) / Sai (S) cho từng câu a, b, c, d (VD: Câu 1: a-Đ, b-S, c-Đ, d-S)..."
                              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
                            />
                          </div>
                        );
                      }

                      return (
                        <div
                          key={ep.id}
                          className="rounded-xl border border-amber-200 bg-slate-50/70 p-4 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2 text-sm text-slate-900 whitespace-pre-wrap">
                            <div>
                              <strong className="text-amber-800">
                                Bài Tự luận {idx + 1} ({ep.maxPoints} điểm):{' '}
                              </strong>
                              <MathText text={ep.prompt} className="inline" />
                            </div>
                            {showAutoReview && activeSub && (
                              <span className="text-xs font-bold shrink-0 tabular-nums">
                                {activeSub.status === 'graded' ? (
                                  <span className="text-emerald-700">
                                    {activeSub.essayScores?.[ep.id] ?? 0} / {ep.maxPoints} đ
                                  </span>
                                ) : (
                                  <span className="text-amber-700">Chờ GV chấm</span>
                                )}
                              </span>
                            )}
                          </div>

                          <MathDiagramPreview
                            role="question"
                            spec={ep.visualSpec}
                            imageDataUrl={ep.imageDataUrl}
                            hideWhenEmpty
                            compact
                          />

                          {showAutoReview ? (
                            <div className="space-y-2.5">
                              {epFiles.length > 0 && <EssayAttachmentGallery attachments={epFiles} />}
                              {essayAnswers[ep.id] && (
                                <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 whitespace-pre-wrap">
                                  <MathText text={essayAnswers[ep.id]} />
                                </div>
                              )}
                              {activeSub?.status === 'graded' &&
                                (ep.solutionGuide ||
                                  ep.solutionVisualSpec ||
                                  ep.solutionImageDataUrl) && (
                                  <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-3 text-xs text-emerald-950 space-y-2">
                                    <div className="font-bold text-emerald-900">
                                      Đáp án &amp; Hình minh họa hướng dẫn giải của giáo viên:
                                    </div>
                                    {ep.solutionGuide && <MathText text={ep.solutionGuide} />}
                                    <MathDiagramPreview
                                      role="solution"
                                      spec={ep.solutionVisualSpec}
                                      imageDataUrl={ep.solutionImageDataUrl}
                                      hideWhenEmpty
                                      compact
                                    />
                                  </div>
                                )}
                            </div>
                          ) : (
                            <>
                              <EssayWorkUploader
                                attachments={epFiles}
                                totalUsedBytesAllSections={totalEssayBytes}
                                onChange={(nextFiles) => {
                                  setEssayAttachments((prev) => ({ ...prev, [ep.id]: nextFiles }));
                                  if (nextFiles.length > 0) setSubmitBlockingMsg('');
                                }}
                              />

                              <MathFormulaInput
                                multiline
                                compact
                                rows={3}
                                value={essayAnswers[ep.id] || ''}
                                onChange={(nextVal) =>
                                  setEssayAnswers((prev) => ({ ...prev, [ep.id]: nextVal }))
                                }
                                placeholder="Ghi chú thêm hoặc gõ tóm tắt lời giải (không bắt buộc sau khi đã tải ảnh/tệp bài làm lên)..."
                              />
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {submitBlockingMsg && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                  <span>{submitBlockingMsg}</span>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDoingAssignment(null);
                    setJustSubmittedResult(null);
                    setIsRedoingAssignment(false);
                  }}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Đóng
                </button>
                {!showAutoReview && (
                  <button
                    type="submit"
                    disabled={submittingStudentWork}
                    className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {submittingStudentWork ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {submittingStudentWork ? 'Đang chấm & nộp bài...' : 'Nộp bài & Xem điểm 3 phần'}
                  </button>
                )}
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
};

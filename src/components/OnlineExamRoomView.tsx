import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  Square,
  Timer,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { apiFetch, downloadBinaryFile } from '../lib/api.ts';
import { gradeFourPartExam } from '../lib/examGrading.ts';
import {
  auth,
  isFirestoreQuotaCircuitOpen,
  isFirestoreQuotaError,
  resetFirestoreQuotaCircuit,
} from '../lib/firebase.ts';
import {
  clearFirestoreExamRoomCache,
  deleteFirestoreExamRoom,
  getFirestoreExamById,
  getFirestoreQuestionsByIds,
  gradeFirestoreExamRoomAttempt,
  listFirestoreExamRoomAttemptsForStudent,
  listFirestoreExamRoomAttemptsForTeacher,
  listFirestoreExamRooms,
  saveFirestoreExamRoom,
  saveFirestoreExamRoomAttempt,
  updateFirestoreExamRoom,
} from '../lib/firestoreStore.ts';
import {
  buildZaloRoomInviteText,
  computeRoomAnalytics,
  DURATION_PRESETS,
  formatDurationVi,
  generateRoomAccessCode,
  getCategoryMeta,
  ONLINE_EXAM_CATEGORIES,
} from '../lib/onlineExamHelpers.ts';
import type { TeacherClassItem } from '../lib/teacherClasses.ts';
import { EssayAttachmentGallery } from './EssayWorkUploader.tsx';
import { MathText } from './MathText.tsx';
import { OnlineExamTakingModal } from './OnlineExamTakingModal.tsx';
import { useToast } from './ToastProvider.tsx';
import type {
  EssayAttachment,
  Exam,
  GradeLevel,
  OnlineExamAttempt,
  OnlineExamCategory,
  OnlineExamMode,
  OnlineExamRoom,
  OnlineExamRoomStatus,
  Question,
  User,
} from '../types.ts';

type ExamWithQuestions = Exam & { questions?: Question[] };

interface EnrichedExamRoom extends OnlineExamRoom {
  attemptCount: number;
  uniqueStudentCount: number;
  myAttempts: OnlineExamAttempt[];
  attempts?: OnlineExamAttempt[];
}

interface OnlineExamRoomViewProps {
  user: User | null;
  availableExams: ExamWithQuestions[];
  bankQuestions: Question[];
  classesByGrade: Record<GradeLevel, TeacherClassItem[]>;
  onOpenAuth: (mode: 'login' | 'register', role?: 'teacher' | 'student') => void;
}

function mergeRoomAttempts(
  primary: OnlineExamAttempt[],
  secondary: OnlineExamAttempt[]
): OnlineExamAttempt[] {
  const byId = new Map<string, OnlineExamAttempt>();
  for (const a of secondary) {
    byId.set(a.id, a);
  }
  for (const a of primary) {
    byId.set(a.id, a);
  }
  // Also deduplicate mirrored entries from same student + same attemptNumber (prefer graded / primary)
  const deduped = new Map<string, OnlineExamAttempt>();
  for (const a of byId.values()) {
    const key = `${a.studentId}::${a.attemptNumber}`;
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, a);
    } else if (existing.status !== 'graded' && a.status === 'graded') {
      deduped.set(key, a);
    } else if (a.submittedAt > existing.submittedAt && existing.status === a.status) {
      deduped.set(key, a);
    }
  }
  return Array.from(deduped.values()).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
}

function compactQuestionsForBackup(questions: Question[]): Question[] {
  const cleaned = questions.map((q) => {
    const next: Question = { ...q };
    if (typeof next.imageDataUrl === 'string' && next.imageDataUrl.length > 320_000) {
      delete next.imageDataUrl;
    }
    if (
      typeof next.solutionImageDataUrl === 'string' &&
      next.solutionImageDataUrl.length > 320_000
    ) {
      delete next.solutionImageDataUrl;
    }
    return next;
  });
  // Keep payload comfortably under Vercel's 4.5MB serverless request limit
  try {
    if (JSON.stringify(cleaned).length > 2_400_000) {
      return cleaned.map((q) => {
        const light: Question = { ...q };
        delete light.imageDataUrl;
        delete light.solutionImageDataUrl;
        return light;
      });
    }
  } catch {
    return cleaned;
  }
  return cleaned;
}

export const OnlineExamRoomView: React.FC<OnlineExamRoomViewProps> = ({
  user,
  availableExams,
  bankQuestions,
  classesByGrade,
  onOpenAuth,
}) => {
  const { showToast } = useToast();
  const isTeacher = user?.role === 'teacher';

  const [fbAuthState, setFbAuthState] = useState<{
    ready: boolean;
    uid: string | null;
    email: string | null;
  }>(() => ({
    ready: Boolean(auth.currentUser),
    uid: auth.currentUser?.uid ?? null,
    email: auth.currentUser?.email ?? null,
  }));

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFbAuthState({
        ready: true,
        uid: fbUser?.uid ?? null,
        email: fbUser?.email ?? null,
      });
    });
    return () => unsub();
  }, []);

  const isAdmin =
    fbAuthState.email?.toLowerCase() === 'minhvu101@gmail.com' ||
    user?.email?.toLowerCase() === 'minhvu101@gmail.com';

  const cacheKey = `online_exam_rooms_cache_${user?.id || fbAuthState.uid || 'guest'}`;

  const [rooms, setRooms] = useState<EnrichedExamRoom[]>(() => {
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as EnrichedExamRoom[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore storage read errors
    }
    return [];
  });
  const [loading, setLoading] = useState(true);
  const [loadWarning, setLoadWarning] = useState('');
  const [loadNoticeKind, setLoadNoticeKind] = useState<'error' | 'info'>('error');
  const [activeCategory, setActiveCategory] = useState<'all' | OnlineExamCategory>('all');
  const [gradeFilter, setGradeFilter] = useState<'all' | GradeLevel>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');

  // Teacher: Create Room Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [formCategory, setFormCategory] = useState<OnlineExamCategory>('quick_test');
  const [formGrade, setFormGrade] = useState<GradeLevel>('12');
  const [formExamId, setFormExamId] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formTermLabel, setFormTermLabel] = useState('Kiểm tra 20 phút');
  const [formTargetClass, setFormTargetClass] = useState('Tất cả');
  const [formDuration, setFormDuration] = useState<number>(20);
  const [formMode, setFormMode] = useState<OnlineExamMode>('exam');
  const [formStartNow, setFormStartNow] = useState<boolean>(true);
  const [formAccessCode, setFormAccessCode] = useState('');
  const [formShuffleQuestions, setFormShuffleQuestions] = useState(true);
  const [formShuffleOptions, setFormShuffleOptions] = useState(true);
  const [formAllowRetake, setFormAllowRetake] = useState(false);
  const [formShowSolutions, setFormShowSolutions] = useState(true);
  const [formDetectTabSwitch, setFormDetectTabSwitch] = useState(true);
  const [formScheduledStart, setFormScheduledStart] = useState('');
  const [formScheduledEnd, setFormScheduledEnd] = useState('');
  const [formInstructions, setFormInstructions] = useState('');
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [createError, setCreateError] = useState('');

  // Active Taking / Review Session
  const [activeSession, setActiveSession] = useState<{
    room: EnrichedExamRoom;
    questions?: Question[];
    reviewAttempt?: OnlineExamAttempt | null;
  } | null>(null);
  const [enteringRoomId, setEnteringRoomId] = useState<string | null>(null);
  const [loadedRoomQuestions, setLoadedRoomQuestions] = useState<Record<string, Question[]>>({});
  const syncedRoomQuestionsRef = useRef<Set<string>>(new Set());
  const syncedRoomBatchRef = useRef(false);

  // Student Access Code Gate Modal
  const [codeGateRoom, setCodeGateRoom] = useState<EnrichedExamRoom | null>(null);
  const [codeGateInput, setCodeGateInput] = useState('');
  const [codeGateError, setCodeGateError] = useState('');
  const [unlockedRoomIds, setUnlockedRoomIds] = useState<Record<string, boolean>>({});

  // Teacher Monitor & Analytics Modal
  const [monitoringRoom, setMonitoringRoom] = useState<EnrichedExamRoom | null>(null);
  const [monitorAttempts, setMonitorAttempts] = useState<OnlineExamAttempt[]>([]);
  const [monitorLoading, setMonitorLoading] = useState(false);
  const [monitorTab, setMonitorTab] = useState<'scores' | 'missed'>('scores');
  const [exportingExcelId, setExportingExcelId] = useState<string | null>(null);

  // Teacher Essay Grading sub-modal inside Monitor
  const [gradingAttempt, setGradingAttempt] = useState<OnlineExamAttempt | null>(null);
  const [essayScoresInput, setEssayScoresInput] = useState<Record<string, number>>({});
  const [essayFeedbackInput, setEssayFeedbackInput] = useState('');
  const [savingGrade, setSavingGrade] = useState(false);

  // Inline Delete Confirmation (never window.confirm)
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null);

  const questionMap = useMemo(() => {
    const map = new Map<string, Question>();
    for (const q of bankQuestions) map.set(q.id, q);
    for (const ex of availableExams) {
      for (const q of ex.questions || []) map.set(q.id, q);
    }
    return map;
  }, [bankQuestions, availableExams]);

  const resolveRoomQuestions = useCallback(
    (room: OnlineExamRoom): Question[] => {
      const cachedForRoom = loadedRoomQuestions[room.id] || [];
      const fromIds = room.questionIds
        .map((id) => questionMap.get(id))
        .filter((q): q is Question => Boolean(q));
      const matchedExam = availableExams.find((ex) => ex.id === room.examId);
      const fromExam = matchedExam?.questions?.length ? matchedExam.questions : [];

      let best = fromIds;
      if (cachedForRoom.length > best.length) best = cachedForRoom;
      if (fromExam.length > best.length) best = fromExam;
      return best;
    },
    [questionMap, availableExams, loadedRoomQuestions]
  );

  const ensureRoomQuestionsLoaded = useCallback(
    async (room: OnlineExamRoom): Promise<Question[]> => {
      const localQs = resolveRoomQuestions(room);
      const targetCount = room.questionIds.length;
      if (localQs.length > 0 && (targetCount === 0 || localQs.length >= targetCount)) {
        return localQs;
      }

      const mergedById = new Map<string, Question>();
      for (const q of localQs) mergedById.set(q.id, q);

      // 1. Fetch from Express / Supabase room snapshot & backup bank (works even when Firestore quota is hit!)
      try {
        const params = new URLSearchParams();
        if (room.examId) params.set('examId', room.examId);
        if (room.questionIds.length > 0) {
          params.set('questionIds', room.questionIds.slice(0, 100).join(','));
        }
        const qsUrl = `/api/exam-rooms/${encodeURIComponent(room.id)}/questions${
          params.toString() ? `?${params.toString()}` : ''
        }`;
        const apiRes = await apiFetch<{ questions?: Question[] }>(qsUrl);
        for (const q of apiRes.questions || []) {
          if (q && q.id) mergedById.set(q.id, q);
        }
      } catch {
        // Continue to Firestore direct fallback
      }

      const orderedAfterApi =
        room.questionIds.length > 0
          ? room.questionIds.map((id) => mergedById.get(id)).filter((q): q is Question => Boolean(q))
          : Array.from(mergedById.values());

      let fetchedFromFirestore = false;
      // 2. Direct Firestore single-doc get fallback for any missing IDs (bypasses limit(120) truncation!)
      if (
        auth.currentUser &&
        !isFirestoreQuotaCircuitOpen() &&
        (orderedAfterApi.length === 0 || (targetCount > 0 && orderedAfterApi.length < targetCount))
      ) {
        let lookupIds = room.questionIds.filter((id) => !mergedById.has(id));
        if (lookupIds.length === 0 && room.examId && orderedAfterApi.length === 0) {
          const examDoc = await getFirestoreExamById(room.examId);
          if (examDoc?.questionIds?.length) {
            lookupIds = examDoc.questionIds.filter((id) => !mergedById.has(id));
          }
        }
        if (lookupIds.length > 0) {
          const fsQs = await getFirestoreQuestionsByIds(lookupIds);
          if (fsQs.length > 0) {
            fetchedFromFirestore = true;
            for (const q of fsQs) mergedById.set(q.id, q);
          }
        }
      }

      const finalQuestions =
        room.questionIds.length > 0
          ? (() => {
              const ordered = room.questionIds
                .map((id) => mergedById.get(id))
                .filter((q): q is Question => Boolean(q));
              return ordered.length > 0 ? ordered : Array.from(mergedById.values());
            })()
          : Array.from(mergedById.values());

      if (finalQuestions.length > 0) {
        setLoadedRoomQuestions((prev) => ({
          ...prev,
          [room.id]: finalQuestions,
        }));

        // If teacher's browser pulled missing questions from Firestore, opportunistically back them up to Supabase
        if (isTeacher && fetchedFromFirestore && !syncedRoomQuestionsRef.current.has(room.id)) {
          syncedRoomQuestionsRef.current.add(room.id);
          void apiFetch(`/api/exam-rooms/${encodeURIComponent(room.id)}/sync-questions`, {
            method: 'POST',
            body: JSON.stringify({
              questions: compactQuestionsForBackup(finalQuestions),
            }),
          }).catch(() => {
            syncedRoomQuestionsRef.current.delete(room.id);
          });
        }
      }

      return finalQuestions;
    },
    [resolveRoomQuestions, isTeacher]
  );

  const loadRooms = useCallback(async (forceCloudSync = false) => {
    setLoading(true);
    setLoadWarning('');
    setLoadNoticeKind('error');
    if (forceCloudSync) {
      resetFirestoreQuotaCircuit();
      clearFirestoreExamRoomCache();
      syncedRoomQuestionsRef.current.clear();
    }
    let apiFailed = false;
    let fsFailed = false;
    let fsQuotaHit = !forceCloudSync && isFirestoreQuotaCircuitOpen();

    try {
      const apiRes = await apiFetch<{ rooms: EnrichedExamRoom[] }>('/api/exam-rooms').catch(() => {
        apiFailed = true;
        return { rooms: [] as EnrichedExamRoom[] };
      });
      const mergedMap = new Map<string, EnrichedExamRoom>();
      for (const r of apiRes.rooms || []) {
        mergedMap.set(r.id, r);
      }

      // Read browser-cached rooms as a rescue source (e.g. rooms still visible on teacher's browser
      // when Supabase app_settings was previously empty and Firebase hit daily quota).
      let localCachedRooms: EnrichedExamRoom[] = [];
      try {
        const rawCache = localStorage.getItem(cacheKey);
        if (rawCache) {
          const parsed = JSON.parse(rawCache) as EnrichedExamRoom[];
          if (Array.isArray(parsed)) localCachedRooms = parsed;
        }
      } catch {
        // Ignore storage read errors
      }

      const missingRoomsToBackup: EnrichedExamRoom[] = [];
      const missingAttemptsToBackup: OnlineExamAttempt[] = [];
      for (const cached of localCachedRooms) {
        if (!cached?.id) continue;
        const existing = mergedMap.get(cached.id);
        if (!existing) {
          mergedMap.set(cached.id, cached);
          if (isTeacher && !apiFailed) {
            missingRoomsToBackup.push(cached);
            if (Array.isArray(cached.attempts) && cached.attempts.length > 0) {
              missingAttemptsToBackup.push(...cached.attempts);
            }
          }
        } else {
          // Merge any cached attempts missing from Supabase response
          const existingAttempts = existing.attempts || [];
          const cachedAttempts = Array.isArray(cached.attempts) ? cached.attempts : [];
          if (cachedAttempts.length > 0) {
            const existingAttemptIds = new Set(existingAttempts.map((a) => a.id));
            const extraAttempts = cachedAttempts.filter((a) => a?.id && !existingAttemptIds.has(a.id));
            if (extraAttempts.length > 0) {
              const mergedAtts = mergeRoomAttempts(existingAttempts, cachedAttempts);
              mergedMap.set(cached.id, {
                ...existing,
                attempts: mergedAtts,
                attemptCount: Math.max(existing.attemptCount, mergedAtts.length),
                uniqueStudentCount: Math.max(
                  existing.uniqueStudentCount,
                  new Set(mergedAtts.map((a) => a.studentId)).size
                ),
              });
              if (isTeacher && !apiFailed) {
                missingAttemptsToBackup.push(...extraAttempts);
              }
            }
          }
        }
      }

      // One-time silent rescue of cached teacher rooms & attempts into Supabase
      if (
        isTeacher &&
        !apiFailed &&
        !syncedRoomBatchRef.current &&
        (missingRoomsToBackup.length > 0 || missingAttemptsToBackup.length > 0)
      ) {
        syncedRoomBatchRef.current = true;
        void apiFetch('/api/exam-rooms/sync-batch', {
          method: 'POST',
          body: JSON.stringify({
            rooms: missingRoomsToBackup,
            attempts: missingAttemptsToBackup,
          }),
        }).catch(() => undefined);
      }

      const apiHasRooms = (apiRes.rooms || []).length > 0;
      const shouldQueryFirestoreInLobby =
        Boolean(auth.currentUser) && !fsQuotaHit && (forceCloudSync || !apiHasRooms);

      if (shouldQueryFirestoreInLobby && auth.currentUser) {
        let fsRooms: OnlineExamRoom[] = [];
        try {
          fsRooms = await listFirestoreExamRooms();
        } catch (err) {
          if (isFirestoreQuotaError(err)) {
            fsQuotaHit = true;
            fsFailed = true;
          } else {
            // Automatic single retry only on transient network/offline hiccup (never on quota)
            await new Promise((resolve) => window.setTimeout(resolve, 1200));
            try {
              fsRooms = await listFirestoreExamRooms();
            } catch (retryErr) {
              if (isFirestoreQuotaError(retryErr)) fsQuotaHit = true;
              fsFailed = true;
            }
          }
        }

        const uid = auth.currentUser.uid;
        if (!fsFailed) {
          // Only fetch per-room attempts in lobby during explicit manual cloud sync (forceCloudSync)
          // or when Supabase has no data yet for that room; Monitor & Excel fetch full attempts on-demand.
          const openOrRecentIds = new Set(fsRooms.slice(0, 3).map((rm) => rm.id));
          const fsRoomsMissingInApi: OnlineExamRoom[] = [];
          const fsAttemptsToBackup: OnlineExamAttempt[] = [];

          await Promise.all(
            fsRooms.map(async (r) => {
              const existingApi = (apiRes.rooms || []).find((x) => x.id === r.id);
              const existingMerged = mergedMap.get(r.id);
              if (!existingApi) fsRoomsMissingInApi.push(r);

              const shouldFetchLobbyAttempts =
                !isFirestoreQuotaCircuitOpen() &&
                (forceCloudSync
                  ? r.status === 'open' || openOrRecentIds.has(r.id)
                  : !existingApi && r.status === 'open');

              let fsMyAttempts: OnlineExamAttempt[] = [];
              let fsAllAttempts: OnlineExamAttempt[] | undefined;

              if (shouldFetchLobbyAttempts) {
                if (isTeacher && (r.createdBy === uid || isAdmin)) {
                  fsAllAttempts = await listFirestoreExamRoomAttemptsForTeacher(
                    r.id,
                    r.createdBy,
                    isAdmin
                  ).catch(() => []);
                  fsMyAttempts = fsAllAttempts.filter(
                    (a) => a.studentId === uid || a.studentId === user?.id
                  );
                  if (fsAllAttempts.length > 0 && !apiFailed) {
                    const existingIds = new Set((existingApi?.attempts || []).map((a) => a.id));
                    fsAttemptsToBackup.push(...fsAllAttempts.filter((a) => !existingIds.has(a.id)));
                  }
                } else {
                  fsMyAttempts = await listFirestoreExamRoomAttemptsForStudent(r.id, uid).catch(
                    () => []
                  );
                }
              }

              const mergedAllAttempts =
                fsAllAttempts || existingMerged?.attempts
                  ? mergeRoomAttempts(fsAllAttempts || [], existingMerged?.attempts || [])
                  : undefined;
              const mergedMyAttempts = mergeRoomAttempts(
                fsMyAttempts,
                existingMerged?.myAttempts || []
              ).sort((a, b) => a.attemptNumber - b.attemptNumber);

              const attemptCount = mergedAllAttempts
                ? mergedAllAttempts.length
                : Math.max(existingMerged?.attemptCount ?? 0, mergedMyAttempts.length);
              const uniqueStudentCount = mergedAllAttempts
                ? new Set(mergedAllAttempts.map((a) => a.studentId)).size
                : Math.max(
                    existingMerged?.uniqueStudentCount ?? 0,
                    mergedMyAttempts.length > 0 ? 1 : 0
                  );

              mergedMap.set(r.id, {
                ...r,
                attemptCount,
                uniqueStudentCount,
                myAttempts: mergedMyAttempts,
                attempts: mergedAllAttempts,
              });
            })
          );

          // Batch-mirror any Firestore rooms/attempts missing from Supabase in a single request
          if (
            isTeacher &&
            !apiFailed &&
            (fsRoomsMissingInApi.length > 0 || fsAttemptsToBackup.length > 0)
          ) {
            void apiFetch('/api/exam-rooms/sync-batch', {
              method: 'POST',
              body: JSON.stringify({
                rooms: fsRoomsMissingInApi,
                attempts: fsAttemptsToBackup,
              }),
            }).catch(() => undefined);
          }
        }
      }

      const sorted = Array.from(mergedMap.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );

      if (sorted.length > 0) {
        setRooms(sorted);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(sorted.slice(0, 60)));
        } catch {
          // Ignore storage quota issues
        }
        // Never show an alarming empty-backup error when rooms are visible on screen.
        if (fsQuotaHit && isTeacher && forceCloudSync) {
          setLoadNoticeKind('info');
          setLoadWarning(
            'Các phòng thi đang hiển thị và hoạt động bình thường trên Supabase / bộ nhớ máy. Lượt đọc miễn phí của Firebase tạm đầy trong ngày — sẽ tự đặt lại lúc 15:00 chiều giờ Việt Nam.'
          );
        }
      } else if (fsQuotaHit && isTeacher) {
        setLoadNoticeKind('error');
        setLoadWarning(
          'Kho Firebase tạm hết lượt đọc miễn phí trong ngày (tự làm mới lúc 15:00 chiều giờ Việt Nam) và trên Supabase chưa có phòng thi nào. Thầy hãy mở trang này trên trình duyệt đang lưu phòng cũ để hệ thống tự đồng bộ, hoặc bấm "Tạo phòng thi mới".'
        );
      } else if (fsFailed && !apiHasRooms) {
        setLoadNoticeKind('error');
        setLoadWarning(
          'Kết nối tới kho dữ liệu đám mây đang bị gián đoạn tạm thời nên chưa tải được phòng thi. Thầy/em bấm "Làm mới" nhé.'
        );
      } else if (apiFailed && !auth.currentUser) {
        setLoadNoticeKind('error');
        setLoadWarning(
          'Không thể kết nối tới máy chủ phòng thi lúc này. Vui lòng kiểm tra mạng và bấm "Làm mới".'
        );
      } else {
        setRooms(sorted);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(sorted.slice(0, 60)));
        } catch {
          // Ignore storage quota issues
        }
      }
    } finally {
      setLoading(false);
    }
  }, [isTeacher, isAdmin, user?.id, cacheKey]);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms, user?.id, fbAuthState.ready, fbAuthState.uid]);

  // Self-heal existing rooms (like 11A3) in Supabase as soon as the teacher opens this view
  useEffect(() => {
    if (!isTeacher || rooms.length === 0) return;
    const uid = auth.currentUser?.uid || user?.id;
    const candidates = rooms
      .filter(
        (r) =>
          (r.createdBy === uid || isAdmin) &&
          !syncedRoomQuestionsRef.current.has(r.id)
      )
      .slice(0, 8);
    if (candidates.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const room of candidates) {
        if (cancelled) break;
        if (syncedRoomQuestionsRef.current.has(room.id)) continue;
        syncedRoomQuestionsRef.current.add(room.id);
        const resolved = await ensureRoomQuestionsLoaded(room).catch(() => [] as Question[]);
        if (cancelled) break;
        // Always back up room metadata & cached attempts to Supabase even if questions could not be resolved due to quota
        await apiFetch('/api/exam-rooms/sync-batch', {
          method: 'POST',
          body: JSON.stringify({
            rooms: [room],
            attempts: Array.isArray(room.attempts) ? room.attempts : [],
          }),
        }).catch(() => undefined);
        if (cancelled || resolved.length === 0) continue;
        // Mirror full question snapshot so students never hit missing questions
        await apiFetch('/api/exam-rooms', {
          method: 'POST',
          body: JSON.stringify({
            id: room.id,
            title: room.title,
            category: room.category,
            mode: room.mode,
            grade: room.grade,
            targetClass: room.targetClass,
            termLabel: room.termLabel,
            examId: room.examId,
            examTitle: room.examTitle,
            questionIds: room.questionIds,
            durationMinutes: room.durationMinutes,
            accessCode: room.accessCode,
            shuffleQuestions: room.shuffleQuestions,
            shuffleOptions: room.shuffleOptions,
            allowRetake: room.allowRetake,
            showSolutionsAfterSubmit: room.showSolutionsAfterSubmit,
            detectTabSwitch: room.detectTabSwitch,
            status: room.status,
            scheduledStartAt: room.scheduledStartAt,
            scheduledEndAt: room.scheduledEndAt,
            startedAt: room.startedAt,
            instructions: room.instructions,
            createdBy: room.createdBy,
            createdByName: room.createdByName,
            createdAt: room.createdAt,
            questionsSnapshot: compactQuestionsForBackup(resolved),
          }),
        }).catch(() => undefined);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isTeacher, isAdmin, user?.id, rooms, ensureRoomQuestionsLoaded]);

  // Preset helper when teacher switches hall category inside Create Modal
  const applyCategoryDefaults = (cat: OnlineExamCategory) => {
    setFormCategory(cat);
    const meta = getCategoryMeta(cat);
    setFormDuration(meta.defaultDuration);
    setFormMode(meta.defaultMode);
    setFormTermLabel(meta.defaultTerm);
    if (cat === 'thpt_qg') {
      setFormGrade('12');
    }
    if (meta.defaultMode === 'exam') {
      setFormAllowRetake(false);
      setFormDetectTabSwitch(true);
      setFormShuffleQuestions(true);
      setFormShuffleOptions(true);
    } else {
      setFormAllowRetake(true);
      setFormDetectTabSwitch(false);
      setFormShowSolutions(true);
    }
  };

  const applyModeDefaults = (mode: OnlineExamMode) => {
    setFormMode(mode);
    if (mode === 'exam') {
      setFormAllowRetake(false);
      setFormDetectTabSwitch(true);
    } else {
      setFormAllowRetake(true);
      setFormDetectTabSwitch(false);
      setFormShowSolutions(true);
    }
  };

  const examsForSelectedGrade = useMemo(() => {
    return availableExams.filter((ex) => ex.grade === formGrade);
  }, [availableExams, formGrade]);

  const openCreateModal = (presetCategory?: OnlineExamCategory) => {
    const cat = presetCategory ?? (activeCategory === 'all' ? 'quick_test' : activeCategory);
    applyCategoryDefaults(cat);
    const targetGrade: GradeLevel = cat === 'thpt_qg' ? '12' : gradeFilter === 'all' ? '12' : gradeFilter;
    setFormGrade(targetGrade);
    const firstExam = availableExams.find((ex) => ex.grade === targetGrade) ?? null;
    setFormExamId(firstExam?.id || '');
    setFormTitle(firstExam ? firstExam.title : '');
    setFormTargetClass('Tất cả');
    setFormAccessCode(cat === 'quick_test' ? generateRoomAccessCode(targetGrade) : '');
    setFormStartNow(true);
    setFormScheduledStart('');
    setFormScheduledEnd('');
    setFormInstructions('');
    setCreateError('');
    setShowCreateModal(true);
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isTeacher) return;

    const chosenExam = availableExams.find((ex) => ex.id === formExamId);
    if (!chosenExam) {
      setCreateError('Thầy/cô vui lòng chọn một đề thi từ Ngân hàng đề.');
      return;
    }
    const qIds =
      chosenExam.questionIds && chosenExam.questionIds.length > 0
        ? chosenExam.questionIds
        : (chosenExam.questions || []).map((q) => q.id);
    if (qIds.length === 0) {
      setCreateError('Đề thi này chưa có câu hỏi. Thầy/cô hãy chọn đề khác nhé.');
      return;
    }

    const cleanTitle = formTitle.trim() || chosenExam.title;
    const status: OnlineExamRoomStatus = formStartNow ? 'open' : 'waiting';
    const roomInput: Omit<OnlineExamRoom, 'id' | 'createdAt'> = {
      title: cleanTitle,
      category: formCategory,
      mode: formMode,
      grade: formGrade,
      targetClass: formTargetClass || 'Tất cả',
      termLabel: formTermLabel.trim() || getCategoryMeta(formCategory).defaultTerm,
      examId: chosenExam.id,
      examTitle: chosenExam.title,
      questionIds: qIds,
      durationMinutes: Math.min(240, Math.max(5, Math.round(formDuration || 20))),
      accessCode: formAccessCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16),
      shuffleQuestions: formShuffleQuestions,
      shuffleOptions: formShuffleOptions,
      allowRetake: formAllowRetake,
      showSolutionsAfterSubmit: formShowSolutions,
      detectTabSwitch: formDetectTabSwitch,
      status,
      scheduledStartAt: formScheduledStart || undefined,
      scheduledEndAt: formScheduledEnd || undefined,
      startedAt: status === 'open' ? new Date().toISOString() : undefined,
      instructions: formInstructions.trim(),
      createdBy: auth.currentUser?.uid || user.id,
      createdByName: user.name,
    };

    const chosenExamQuestionMap = new Map<string, Question>();
    for (const q of chosenExam.questions || []) chosenExamQuestionMap.set(q.id, q);
    const resolvedChosenQuestions = qIds
      .map((id) => chosenExamQuestionMap.get(id) || questionMap.get(id))
      .filter((q): q is Question => Boolean(q));
    const questionsSnapshot = compactQuestionsForBackup(resolvedChosenQuestions);

    setCreatingRoom(true);
    setCreateError('');
    try {
      let created: OnlineExamRoom | null = null;
      // Supabase-first: always save directly to Express + Supabase so rooms never depend on Firebase daily quota
      try {
        const res = await apiFetch<{ room: OnlineExamRoom }>('/api/exam-rooms', {
          method: 'POST',
          body: JSON.stringify({ ...roomInput, questionsSnapshot }),
        });
        created = res.room;
      } catch {
        created = null;
      }
      if (!created && auth.currentUser && !isFirestoreQuotaCircuitOpen()) {
        created = await saveFirestoreExamRoom(roomInput);
      }
      if (!created) {
        throw new Error('Không thể lưu phòng thi lúc này. Vui lòng thử lại.');
      }

      if (resolvedChosenQuestions.length > 0) {
        syncedRoomQuestionsRef.current.add(created.id);
        setLoadedRoomQuestions((prev) => ({
          ...prev,
          [created!.id]: resolvedChosenQuestions,
        }));
      }

      setRooms((prev) => {
        const next: EnrichedExamRoom[] = [
          {
            ...created,
            attemptCount: 0,
            uniqueStudentCount: 0,
            myAttempts: [],
            attempts: [],
          },
          ...prev.filter((r) => r.id !== created.id),
        ];
        try {
          localStorage.setItem(cacheKey, JSON.stringify(next.slice(0, 60)));
        } catch {
          // Ignore
        }
        return next;
      });
      setShowCreateModal(false);
      showToast({
        variant: 'success',
        title: 'Đã tạo Phòng Thi Trực Tuyến',
        description: created.accessCode
          ? `Mã vào phòng: ${created.accessCode} · Thời lượng ${created.durationMinutes} phút.`
          : `Phòng thi ${created.durationMinutes} phút đã sẵn sàng cho học sinh.`,
      });
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Không thể tạo phòng thi lúc này. Vui lòng thử lại.'
      );
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleToggleRoomStatus = async (
    room: EnrichedExamRoom,
    nextStatus: OnlineExamRoomStatus
  ) => {
    const patch: Partial<OnlineExamRoom> = {
      status: nextStatus,
      ...(nextStatus === 'open' ? { startedAt: new Date().toISOString() } : {}),
    };
    try {
      let updatedPrimary = false;
      if (auth.currentUser && (room.createdBy === auth.currentUser.uid || isAdmin)) {
        try {
          await updateFirestoreExamRoom(room.id, patch);
          updatedPrimary = true;
        } catch {
          // Room might only exist in Express fallback
        }
      }
      if (updatedPrimary) {
        void apiFetch(`/api/exam-rooms/${room.id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }).catch(() => undefined);
      } else {
        await apiFetch(`/api/exam-rooms/${room.id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
      }
      setRooms((prev) => prev.map((r) => (r.id === room.id ? { ...r, ...patch } : r)));
      showToast({
        variant: 'success',
        title:
          nextStatus === 'open'
            ? 'Đã bắt đầu mở phòng thi'
            : nextStatus === 'closed'
              ? 'Đã đóng phòng thi'
              : 'Đã chuyển về phòng chờ',
        description:
          nextStatus === 'open'
            ? 'Học sinh đã có thể bấm "Vào phòng thi" và bắt đầu tính giờ.'
            : 'Phòng thi đã cập nhật trạng thái thành công.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể đổi trạng thái phòng thi',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    }
  };

  const handleDeleteRoom = async (room: EnrichedExamRoom) => {
    try {
      let deletedFs = false;
      if (auth.currentUser) {
        try {
          await deleteFirestoreExamRoom(room.id, room.createdBy);
          deletedFs = true;
        } catch {
          // Room may only exist in Express
        }
      }
      if (deletedFs) {
        void apiFetch(`/api/exam-rooms/${room.id}`, { method: 'DELETE' }).catch(() => undefined);
      } else {
        await apiFetch(`/api/exam-rooms/${room.id}`, { method: 'DELETE' });
      }
      setRooms((prev) => {
        const next = prev.filter((r) => r.id !== room.id);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(next.slice(0, 60)));
        } catch {
          // Ignore
        }
        return next;
      });
      setConfirmDeleteRoomId(null);
      showToast({
        variant: 'success',
        title: 'Đã xóa phòng thi',
        description: `Phòng "${room.title}" đã được gỡ khỏi danh sách.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể xóa phòng thi',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    }
  };

  const handleCopyInvite = async (room: EnrichedExamRoom) => {
    const text = buildZaloRoomInviteText(room, window.location.origin);
    try {
      await navigator.clipboard.writeText(text);
      showToast({
        variant: 'success',
        title: 'Đã sao chép thông báo phòng thi',
        description: 'Thầy chỉ cần dán vào nhóm Zalo lớp để học sinh vào thi ngay.',
      });
    } catch {
      showToast({
        variant: 'info',
        title: 'Mã phòng thi',
        description: room.accessCode
          ? `Mã phòng: ${room.accessCode}`
          : 'Học sinh vào Lớp học số -> Phòng Thi Trực Tuyến để làm bài.',
      });
    }
  };

  const handleEnterRoomAsStudent = async (
    room: EnrichedExamRoom,
    reviewAttempt: OnlineExamAttempt | null = null
  ) => {
    if (!user) {
      onOpenAuth('register', 'student');
      return;
    }
    if (enteringRoomId === room.id) return;

    if (!reviewAttempt) {
      if (room.status === 'waiting') {
        showToast({
          variant: 'info',
          title: 'Phòng thi đang ở trạng thái chờ',
          description: 'Em vui lòng đợi thầy/cô bấm "Bắt đầu làm bài" rồi nhấn Làm mới nhé.',
        });
        return;
      }

      if (room.status === 'closed' && room.myAttempts.length === 0) {
        showToast({
          variant: 'info',
          title: 'Phòng thi đã đóng',
          description: 'Phòng thi này đã hết thời gian nhận bài.',
        });
        return;
      }
    }

    setEnteringRoomId(room.id);
    let qs: Question[] = [];
    try {
      qs = await ensureRoomQuestionsLoaded(room);
    } finally {
      setEnteringRoomId(null);
    }

    if (qs.length === 0) {
      showToast({
        variant: 'error',
        title: 'Chưa tải được câu hỏi của đề thi',
        description:
          'Vui lòng bấm "Làm mới" hoặc nhờ thầy/cô mở lại trang Phòng Thi Trực Tuyến 1 lần để đồng bộ đề thi lên máy chủ dự phòng.',
      });
      return;
    }

    if (reviewAttempt) {
      setActiveSession({ room, questions: qs, reviewAttempt });
      return;
    }

    if (room.status === 'closed') {
      setActiveSession({
        room,
        questions: qs,
        reviewAttempt: room.myAttempts[room.myAttempts.length - 1],
      });
      return;
    }

    if (!room.allowRetake && room.myAttempts.length > 0) {
      setActiveSession({
        room,
        questions: qs,
        reviewAttempt: room.myAttempts[room.myAttempts.length - 1],
      });
      return;
    }

    if (room.accessCode && !unlockedRoomIds[room.id] && !isTeacher) {
      setCodeGateRoom(room);
      setCodeGateInput('');
      setCodeGateError('');
      return;
    }

    setActiveSession({ room, questions: qs, reviewAttempt: null });
  };

  const handleJoinByCodeBar = (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinCodeInput.trim().toUpperCase();
    if (!code) return;
    const found = rooms.find((r) => r.accessCode.toUpperCase() === code);
    if (!found) {
      showToast({
        variant: 'error',
        title: 'Không tìm thấy mã phòng thi',
        description: `Không có phòng thi nào khớp mã "${code}". Em kiểm tra lại mã thầy gửi nhé.`,
      });
      return;
    }
    setUnlockedRoomIds((prev) => ({ ...prev, [found.id]: true }));
    setJoinCodeInput('');
    void handleEnterRoomAsStudent(found, null);
  };

  const handleSubmitAttempt = async (
    room: EnrichedExamRoom,
    payload: {
      answers: Record<string, number | string | Array<boolean | null>>;
      essayAttachments: Record<string, EssayAttachment[]>;
      durationUsedSec: number;
      tabSwitchCount: number;
      autoSubmitted: boolean;
    }
  ): Promise<OnlineExamAttempt> => {
    if (!user) throw new Error('Vui lòng đăng nhập để nộp bài.');
    const qs =
      activeSession?.room.id === room.id && activeSession.questions?.length
        ? activeSession.questions
        : await ensureRoomQuestionsLoaded(room);
    const gradeRes = gradeFourPartExam(qs, payload.answers);
    const attemptNumber = room.myAttempts.length + 1;

    const roomSnapshot: Partial<OnlineExamRoom> = {
      id: room.id,
      title: room.title,
      category: room.category,
      mode: room.mode,
      grade: room.grade,
      targetClass: room.targetClass,
      termLabel: room.termLabel,
      examId: room.examId,
      examTitle: room.examTitle,
      questionIds: room.questionIds,
      durationMinutes: room.durationMinutes,
      accessCode: room.accessCode,
      shuffleQuestions: room.shuffleQuestions,
      shuffleOptions: room.shuffleOptions,
      allowRetake: room.allowRetake,
      showSolutionsAfterSubmit: room.showSolutionsAfterSubmit,
      detectTabSwitch: room.detectTabSwitch,
      status: room.status,
      instructions: room.instructions,
      createdBy: room.createdBy,
      createdByName: room.createdByName,
      createdAt: room.createdAt,
    };

    const gradedSnapshot = {
      part1Score: gradeRes.part1Score,
      part1Max: gradeRes.part1Max,
      part2Score: gradeRes.part2Score,
      part2Max: gradeRes.part2Max,
      part3Score: gradeRes.part3Score,
      part3Max: gradeRes.part3Max,
      part4Score: gradeRes.part4Score,
      part4Max: gradeRes.part4Max,
      totalScore: gradeRes.totalScore,
      maxTotalScore: gradeRes.maxTotalScore,
      correctCount: gradeRes.correctCount,
      totalQuestions: gradeRes.totalQuestions,
      status: gradeRes.status,
    };

    let saved: OnlineExamAttempt | null = null;
    let persistedAnywhere = false;
    let lastError: unknown = null;

    // 1. Primary save: Express + Supabase
    try {
      const res = await apiFetch<{
        attempt: OnlineExamAttempt;
        persistedToSupabase?: boolean;
        syncError?: string;
      }>(`/api/exam-rooms/${room.id}/attempts`, {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          studentClass: user.className || room.targetClass || '',
          roomSnapshot,
          gradedSnapshot,
        }),
      });
      saved = res.attempt;
      if (res.persistedToSupabase === true) {
        persistedAnywhere = true;
      }
    } catch (apiErr) {
      lastError = apiErr;
    }

    // 2. Guaranteed cloud safety net: if Supabase did not confirm persistence (e.g. missing env/error/offline),
    // also write directly to Firestore so no student submission is ever stranded in ephemeral server memory!
    if (!persistedAnywhere && auth.currentUser && !isFirestoreQuotaCircuitOpen()) {
      try {
        const fsSaved = await saveFirestoreExamRoomAttempt(
          {
            roomId: room.id,
            roomOwnerId: room.createdBy,
            roomTitle: room.title,
            examId: room.examId,
            studentId: auth.currentUser.uid,
            studentName: user.name,
            studentClass: user.className || room.targetClass || '',
            attemptNumber,
            answers: payload.answers,
            essayAttachments: payload.essayAttachments,
            part1Score: gradeRes.part1Score,
            part1Max: gradeRes.part1Max,
            part2Score: gradeRes.part2Score,
            part2Max: gradeRes.part2Max,
            part3Score: gradeRes.part3Score,
            part3Max: gradeRes.part3Max,
            part4Score: gradeRes.part4Score,
            part4Max: gradeRes.part4Max,
            essayScores: {},
            essayFeedback: '',
            totalScore: gradeRes.totalScore,
            maxTotalScore: gradeRes.maxTotalScore,
            correctCount: gradeRes.correctCount,
            totalQuestions: gradeRes.totalQuestions,
            durationUsedSec: payload.durationUsedSec,
            tabSwitchCount: payload.tabSwitchCount,
            autoSubmitted: payload.autoSubmitted,
            status: gradeRes.status,
          },
          !room.allowRetake
        );
        if (!saved) saved = fsSaved;
        persistedAnywhere = true;
      } catch (fsErr) {
        if (!lastError) lastError = fsErr;
      }
    }

    if (!saved) {
      throw lastError instanceof Error
        ? lastError
        : new Error('Không thể lưu bài làm lên máy chủ. Vui lòng chụp màn hình gửi thầy/cô và thử nộp lại.');
    }

    // 3. Store student receipt in localStorage so teacher can always recover if needed
    try {
      const receiptKey = `my_exam_attempts_v1_${user.id}`;
      const prevRaw = localStorage.getItem(receiptKey);
      const prevList = prevRaw ? (JSON.parse(prevRaw) as OnlineExamAttempt[]) : [];
      const nextList = [
        saved,
        ...(Array.isArray(prevList) ? prevList : []).filter((a) => a?.id !== saved!.id),
      ].slice(0, 40);
      localStorage.setItem(receiptKey, JSON.stringify(nextList));
    } catch {
      // Ignore storage quota issues
    }

    setRooms((prev) =>
      prev.map((r) => {
        if (r.id !== room.id) return r;
        const nextMine = [...r.myAttempts.filter((a) => a.id !== saved!.id), saved!];
        const nextAll = r.attempts
          ? [saved!, ...r.attempts.filter((a) => a.id !== saved!.id)]
          : undefined;
        return {
          ...r,
          myAttempts: nextMine,
          attempts: nextAll,
          attemptCount: nextAll ? nextAll.length : r.attemptCount + 1,
          uniqueStudentCount: nextAll
            ? new Set(nextAll.map((a) => a.studentId)).size
            : Math.max(r.uniqueStudentCount, 1),
        };
      })
    );

    if (!persistedAnywhere) {
      showToast({
        variant: 'info',
        title: 'Đã ghi nhận tạm thời trên máy — chưa đồng bộ được kho lưu trữ',
        description: `Điểm hiện tại: ${saved.totalScore}/${saved.maxTotalScore}. Em hãy chụp màn hình kết quả gửi thầy/cô để tránh thất lạc nhé.`,
      });
    } else {
      showToast({
        variant: 'success',
        title: payload.autoSubmitted ? 'Hết giờ — Đã tự động nộp bài' : 'Đã nộp bài thành công',
        description: `Điểm hiện tại: ${saved.totalScore}/${saved.maxTotalScore}.`,
      });
    }

    return saved;
  };

  const fetchMergedRoomAttempts = useCallback(
    async (room: EnrichedExamRoom): Promise<OnlineExamAttempt[]> => {
      // ALWAYS merge all 3 sources (Express/Supabase + Firestore cache/cloud + room.attempts)
      // so Monitor & Excel export NEVER drop a student who submitted to a different backend!
      const [apiRes, fsList] = await Promise.all([
        apiFetch<{ attempts: OnlineExamAttempt[]; supabaseBacked?: boolean }>(
          `/api/exam-rooms/${room.id}/attempts`
        ).catch(() => ({ attempts: [] as OnlineExamAttempt[], supabaseBacked: false })),
        auth.currentUser && !isFirestoreQuotaCircuitOpen()
          ? listFirestoreExamRoomAttemptsForTeacher(
              room.id,
              room.createdBy,
              isAdmin
            ).catch(() => [] as OnlineExamAttempt[])
          : Promise.resolve([] as OnlineExamAttempt[]),
      ]);

      const apiAttempts = apiRes.attempts || [];
      const cachedAttempts = Array.isArray(room.attempts) ? room.attempts : [];
      const merged = mergeRoomAttempts(
        mergeRoomAttempts(apiAttempts, fsList),
        cachedAttempts
      );

      // Silently rescue any missing attempts into Supabase in one batch request
      if (merged.length > 0 && isTeacher) {
        const apiIds = new Set(apiAttempts.map((a) => a.id));
        const missingInApi = merged.filter((a) => a?.id && !apiIds.has(a.id));
        if (missingInApi.length > 0) {
          void apiFetch('/api/exam-rooms/sync-batch', {
            method: 'POST',
            body: JSON.stringify({
              rooms: [room],
              attempts: missingInApi,
            }),
          }).catch(() => undefined);
        }
      }

      return merged;
    },
    [isAdmin, isTeacher]
  );

  const openTeacherMonitor = async (room: EnrichedExamRoom) => {
    setMonitoringRoom(room);
    setMonitorTab('scores');
    setMonitorLoading(true);
    try {
      const [list] = await Promise.all([
        fetchMergedRoomAttempts(room),
        ensureRoomQuestionsLoaded(room).catch(() => [] as Question[]),
      ]);
      setMonitorAttempts(list);
      setRooms((prev) =>
        prev.map((r) =>
          r.id === room.id
            ? {
                ...r,
                attempts: list,
                attemptCount: list.length,
                uniqueStudentCount: new Set(list.map((a) => a.studentId)).size,
              }
            : r
        )
      );
    } finally {
      setMonitorLoading(false);
    }
  };

  const handleExportRoomExcel = async (
    room: EnrichedExamRoom,
    explicitAttempts?: OnlineExamAttempt[]
  ) => {
    setExportingExcelId(room.id);
    try {
      const attemptsToExport = explicitAttempts ?? (await fetchMergedRoomAttempts(room));

      const qs = await ensureRoomQuestionsLoaded(room);

      // Build a lightweight payload (strip nested room.attempts, base64 essayAttachments, and question images/visualSpecs)
      // so Vercel serverless never rejects the request with HTTP 413 FUNCTION_PAYLOAD_TOO_LARGE.
      const compactRoom: OnlineExamRoom = {
        id: room.id,
        title: room.title,
        category: room.category,
        mode: room.mode,
        grade: room.grade,
        targetClass: room.targetClass,
        termLabel: room.termLabel,
        examId: room.examId,
        examTitle: room.examTitle,
        questionIds: room.questionIds,
        durationMinutes: room.durationMinutes,
        accessCode: room.accessCode,
        shuffleQuestions: room.shuffleQuestions,
        shuffleOptions: room.shuffleOptions,
        allowRetake: room.allowRetake,
        showSolutionsAfterSubmit: room.showSolutionsAfterSubmit,
        detectTabSwitch: room.detectTabSwitch,
        status: room.status,
        scheduledStartAt: room.scheduledStartAt,
        scheduledEndAt: room.scheduledEndAt,
        startedAt: room.startedAt,
        instructions: (room.instructions || '').slice(0, 500),
        createdBy: room.createdBy,
        createdByName: room.createdByName,
        createdAt: room.createdAt,
      };

      const compactAttempts: OnlineExamAttempt[] = attemptsToExport.map((att) => ({
        id: att.id,
        roomId: att.roomId,
        roomOwnerId: att.roomOwnerId,
        roomTitle: att.roomTitle,
        examId: att.examId,
        studentId: att.studentId,
        studentName: att.studentName,
        studentClass: att.studentClass,
        attemptNumber: att.attemptNumber,
        answers: att.answers || {},
        part1Score: att.part1Score,
        part1Max: att.part1Max,
        part2Score: att.part2Score,
        part2Max: att.part2Max,
        part3Score: att.part3Score,
        part3Max: att.part3Max,
        part4Score: att.part4Score,
        part4Max: att.part4Max,
        essayScores: att.essayScores || {},
        essayFeedback: (att.essayFeedback || '').slice(0, 500),
        totalScore: att.totalScore,
        maxTotalScore: att.maxTotalScore,
        correctCount: att.correctCount,
        totalQuestions: att.totalQuestions,
        durationUsedSec: att.durationUsedSec,
        tabSwitchCount: att.tabSwitchCount,
        autoSubmitted: att.autoSubmitted,
        status: att.status,
        submittedAt: att.submittedAt,
        gradedAt: att.gradedAt,
      }));

      const compactQuestions = qs.map((q) => ({
        id: q.id,
        grade: q.grade,
        chapter: q.chapter,
        topic: q.topic,
        difficulty: q.difficulty,
        questionType: q.questionType,
        content: (q.content || '').slice(0, 400),
        options: q.options,
        correctIndex: q.correctIndex,
        trueFalseItems: q.trueFalseItems,
        shortAnswer: q.shortAnswer,
        points: q.points,
      }));

      const safeName =
        (room.targetClass || `Khoi${room.grade}`).replace(/[^a-zA-Z0-9_-]/g, '') || 'PhongThi';
      await downloadBinaryFile(
        `/api/exam-rooms/${room.id}/export-excel`,
        `BangDiem-PhongThi-${safeName}-${room.durationMinutes}p.xlsx`,
        {
          method: 'POST',
          body: JSON.stringify({
            room: compactRoom,
            attempts: compactAttempts,
            questions: compactQuestions,
          }),
        }
      );
      showToast({
        variant: 'success',
        title: 'Đã xuất bảng điểm Excel (.xlsx)',
        description:
          'File gồm 2 trang tính: Bảng điểm từng học sinh (dễ nhập vào Sổ điểm GVBM) và Thống kê câu sai nhiều nhất.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Lỗi xuất Excel phòng thi',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setExportingExcelId(null);
    }
  };

  const handleSaveEssayGrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!monitoringRoom || !gradingAttempt) return;
    setSavingGrade(true);
    try {
      const part4Score = Number(
        Object.values(essayScoresInput)
          .reduce((acc, v) => acc + (Number(v) || 0), 0)
          .toFixed(2)
      );
      const totalScore = Number(
        (
          gradingAttempt.part1Score +
          gradingAttempt.part2Score +
          gradingAttempt.part3Score +
          part4Score
        ).toFixed(2)
      );

      let gradedFs = false;
      if (auth.currentUser) {
        try {
          await gradeFirestoreExamRoomAttempt(
            monitoringRoom.id,
            gradingAttempt.id,
            essayScoresInput,
            part4Score,
            essayFeedbackInput,
            totalScore
          );
          gradedFs = true;
        } catch {
          // Attempt may live on Express API only
        }
      }
      if (gradedFs) {
        void apiFetch(
          `/api/exam-rooms/${monitoringRoom.id}/attempts/${gradingAttempt.id}/grade`,
          {
            method: 'POST',
            body: JSON.stringify({
              essayScores: essayScoresInput,
              part4Score,
              essayFeedback: essayFeedbackInput,
            }),
          }
        ).catch(() => undefined);
      } else {
        await apiFetch(
          `/api/exam-rooms/${monitoringRoom.id}/attempts/${gradingAttempt.id}/grade`,
          {
            method: 'POST',
            body: JSON.stringify({
              essayScores: essayScoresInput,
              part4Score,
              essayFeedback: essayFeedbackInput,
            }),
          }
        );
      }

      const updated: OnlineExamAttempt = {
        ...gradingAttempt,
        essayScores: essayScoresInput,
        part4Score,
        essayFeedback: essayFeedbackInput,
        totalScore,
        status: 'graded',
        gradedAt: new Date().toISOString(),
      };
      setMonitorAttempts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setGradingAttempt(null);
      showToast({
        variant: 'success',
        title: 'Đã lưu điểm tự luận',
        description: `Tổng điểm của ${updated.studentName}: ${updated.totalScore}/${updated.maxTotalScore}.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Lỗi lưu điểm tự luận',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setSavingGrade(false);
    }
  };

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rooms.filter((r) => {
      if (activeCategory !== 'all' && r.category !== activeCategory) return false;
      if (gradeFilter !== 'all' && r.grade !== gradeFilter) return false;
      if (q) {
        const hay = `${r.title} ${r.termLabel} ${r.targetClass} ${r.accessCode} ${r.examTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rooms, activeCategory, gradeFilter, searchQuery]);

  const categoryCounts = useMemo(() => {
    const counts: Record<'all' | OnlineExamCategory, number> = {
      all: rooms.length,
      quick_test: 0,
      midterm_final: 0,
      thpt_qg: 0,
    };
    for (const r of rooms) counts[r.category] += 1;
    return counts;
  }, [rooms]);

  const monitorAnalytics = useMemo(() => {
    if (!monitoringRoom) return null;
    return computeRoomAnalytics(resolveRoomQuestions(monitoringRoom), monitorAttempts);
  }, [monitoringRoom, monitorAttempts, resolveRoomQuestions]);

  const monitorEssayQuestions = useMemo(() => {
    if (!monitoringRoom) return [];
    return resolveRoomQuestions(monitoringRoom).filter((q) => q.questionType === 'essay');
  }, [monitoringRoom, resolveRoomQuestions]);

  const teacherClassesForFormGrade = classesByGrade[formGrade] || [];

  return (
    <div className="space-y-5">
      {/* Lobby Top Bar: 3 Halls + Create Room + Join by Code */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg sm:text-xl font-bold text-slate-950 flex items-center gap-2">
              <Timer className="h-5 w-5 text-[#0F2D7A] shrink-0" />
              Phòng Thi Trực Tuyến
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
              Rèn luyện đề Giữa kỳ, Cuối kỳ, đề thi thử THPT Quốc gia Khối 12 (90 phút) và kiểm tra
              nhanh 15–20 phút bấm giờ tự thu bài.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadRooms(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
            {isTeacher && (
              <button
                type="button"
                onClick={() => openCreateModal()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2D7A] px-4 py-2 text-xs sm:text-sm font-bold text-white hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                Tạo phòng thi mới
              </button>
            )}
          </div>
        </div>

        {/* 3-Hall Interactive Segmented Switcher */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-100">
          <button
            type="button"
            onClick={() => setActiveCategory('all')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              activeCategory === 'all'
                ? 'bg-white text-slate-950 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tất cả phòng ({categoryCounts.all})
          </button>
          {ONLINE_EXAM_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                activeCategory === cat.id
                  ? 'bg-white text-[#0F2D7A] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {cat.shortLabel} ({categoryCounts[cat.id]})
            </button>
          ))}
        </div>

        {/* Grade filter + Search + Join by Access Code */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', '10', '11', '12'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGradeFilter(g)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  gradeFilter === g
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {g === 'all' ? 'Tất cả khối' : `Khối ${g}`}
              </button>
            ))}

            <div className="relative min-w-[200px]">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên phòng, lớp..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Quick Join by Room Code */}
          <form onSubmit={handleJoinByCodeBar} className="flex items-center gap-2">
            <div className="relative">
              <KeyRound className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                placeholder="Nhập mã phòng (VD: 12A1)"
                className="w-44 sm:w-52 rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs font-mono font-semibold uppercase text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
            >
              Vào bằng mã
            </button>
          </form>
        </div>
      </div>

      {/* Connection Notice Banner */}
      {loadWarning && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 ${
            loadNoticeKind === 'info'
              ? 'border-sky-200 bg-sky-50 text-sky-950'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex items-center gap-2">
            {loadNoticeKind === 'info' ? (
              <CheckCircle2 className="h-4 w-4 text-sky-700 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
            )}
            <span>{loadWarning}</span>
          </div>
          {loadNoticeKind === 'info' ? (
            <button
              type="button"
              onClick={() => setLoadWarning('')}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-white px-2.5 py-1 text-xs font-semibold text-sky-800 hover:bg-sky-100 whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5" />
              Ẩn
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void loadRooms(false)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Thử tải lại
            </button>
          )}
        </div>
      )}

      {/* Room List */}
      {loading && rooms.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
          Đang tải danh sách phòng thi trực tuyến...
        </div>
      ) : filteredRooms.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
            <Timer className="h-6 w-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900">
            Chưa có phòng thi nào trong mục này
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
            {isTeacher
              ? 'Thầy/cô bấm "Tạo phòng thi mới", chọn đề có sẵn từ Ngân hàng đề và bấm chọn thời gian 15, 20, 45 hoặc 90 phút để mở phòng ngay.'
              : 'Khi thầy/cô mở phòng kiểm tra 20 phút hoặc phòng luyện đề THPT Quốc gia, phòng thi sẽ hiển thị ngay tại đây.'}
          </p>
          {isTeacher && (
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2D7A] px-4 py-2 text-xs font-bold text-white hover:bg-blue-900"
            >
              <Plus className="h-4 w-4" />
              Tạo phòng thi đầu tiên
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredRooms.map((room) => {
            const catMeta = getCategoryMeta(room.category);
            const canManage =
              isTeacher &&
              (room.createdBy === user?.id ||
                room.createdBy === auth.currentUser?.uid ||
                isAdmin);
            const latestMine =
              room.myAttempts.length > 0
                ? room.myAttempts[room.myAttempts.length - 1]
                : null;
            const bestMineScore =
              room.myAttempts.length > 0
                ? Math.max(...room.myAttempts.map((a) => a.totalScore))
                : null;

            return (
              <article
                key={room.id}
                className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4 hover:border-slate-300 transition-colors"
              >
                <div className="space-y-3">
                  {/* Top unboxed metadata row (Zero-Pill) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="text-slate-600 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-semibold text-[#0F2D7A]">{catMeta.shortLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>Khối {room.grade}</span>
                      <span aria-hidden="true">·</span>
                      <span>Lớp {room.targetClass}</span>
                    </div>

                    {/* Non-hue-only status signal */}
                    {room.status === 'open' ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Đang mở thi
                      </span>
                    ) : room.status === 'waiting' ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                        <Clock className="h-3.5 w-3.5" />
                        Phòng chờ
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-500">
                        <Lock className="h-3.5 w-3.5" />
                        Đã đóng phòng
                      </span>
                    )}
                  </div>

                  {/* Title & Exam metadata */}
                  <div>
                    <h3 className="text-base font-bold text-slate-950 leading-snug">
                      {room.title}
                    </h3>
                    <div className="mt-1.5 text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                        <Timer className="h-3.5 w-3.5 text-slate-500" />
                        {room.durationMinutes} phút
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{room.questionIds.length} câu</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {room.mode === 'exam' ? 'Kiểm tra 1 lượt' : 'Luyện đề nhiều lượt'}
                      </span>
                      {room.accessCode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-bold text-slate-900">
                            Mã: {room.accessCode}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Feature summary line */}
                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {room.shuffleQuestions && <span>Trộn thứ tự câu</span>}
                    {room.shuffleQuestions && room.shuffleOptions && <span aria-hidden="true">·</span>}
                    {room.shuffleOptions && <span>Trộn đáp án A/B/C/D</span>}
                    {(room.shuffleQuestions || room.shuffleOptions) && room.detectTabSwitch && (
                      <span aria-hidden="true">·</span>
                    )}
                    {room.detectTabSwitch && <span>Theo dõi rời màn hình</span>}
                  </div>
                </div>

                {/* Footer Controls */}
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  {isTeacher ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <Users className="h-3.5 w-3.5 text-slate-400" />
                          Đã nộp: <strong className="text-slate-900">{room.attemptCount}</strong>{' '}
                          lượt ({room.uniqueStudentCount} HS)
                        </span>
                        <span>GV: {room.createdByName}</span>
                      </div>

                      {confirmDeleteRoomId === room.id ? (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                          <span>Xóa phòng thi và điểm đã lưu?</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRoomId(null)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700"
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteRoom(room)}
                              className="rounded-md bg-rose-600 px-2.5 py-1 font-bold text-white hover:bg-rose-700"
                            >
                              Xóa hẳn
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          {canManage && room.status === 'waiting' && (
                            <button
                              type="button"
                              onClick={() => void handleToggleRoomStatus(room, 'open')}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 whitespace-nowrap"
                            >
                              <Play className="h-3.5 w-3.5" />
                              Bắt đầu thi
                            </button>
                          )}
                          {canManage && room.status === 'open' && (
                            <button
                              type="button"
                              onClick={() => void handleToggleRoomStatus(room, 'closed')}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Square className="h-3 w-3" />
                              Đóng phòng
                            </button>
                          )}
                          {canManage && room.status === 'closed' && (
                            <button
                              type="button"
                              onClick={() => void handleToggleRoomStatus(room, 'open')}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                            >
                              <Play className="h-3 w-3" />
                              Mở lại
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void openTeacherMonitor(room)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#0F2D7A] px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-900 whitespace-nowrap"
                          >
                            <BarChart3 className="h-3.5 w-3.5" />
                            Bảng điểm &amp; Phân tích
                          </button>

                          <button
                            type="button"
                            disabled={exportingExcelId === room.id}
                            onClick={() => void handleExportRoomExcel(room)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 whitespace-nowrap"
                          >
                            {exportingExcelId === room.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FileSpreadsheet className="h-3.5 w-3.5" />
                            )}
                            Xuất Excel
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleCopyInvite(room)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            title="Copy thông báo + mã phòng gửi nhóm Zalo"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                            Gửi Zalo
                          </button>

                          {canManage && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRoomId(room.id)}
                              className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Xóa phòng thi"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs tabular-nums">
                        {latestMine ? (
                          <span className="font-semibold text-emerald-700">
                            Đã làm {room.myAttempts.length} lượt · Cao nhất: {bestMineScore}/
                            {latestMine.maxTotalScore} điểm
                          </span>
                        ) : (
                          <span className="text-slate-500">Chưa tham gia phòng thi này</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {latestMine && (
                          <button
                            type="button"
                            disabled={enteringRoomId === room.id}
                            onClick={() => void handleEnterRoomAsStudent(room, latestMine)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                          >
                            Xem kết quả
                          </button>
                        )}
                        {(room.allowRetake || !latestMine) && room.status === 'open' && (
                          <button
                            type="button"
                            disabled={enteringRoomId === room.id}
                            onClick={() => void handleEnterRoomAsStudent(room, null)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#0F2D7A] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-60 whitespace-nowrap"
                          >
                            {enteringRoomId === room.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                            {enteringRoomId === room.id
                              ? 'Đang tải đề...'
                              : latestMine
                                ? 'Luyện lại'
                                : 'Vào phòng thi'}
                          </button>
                        )}
                        {room.status === 'waiting' && (
                          <span className="text-xs font-semibold text-amber-700">
                            Chờ thầy/cô bấm Bắt đầu
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* ================================================= */}
      {/* TEACHER CREATE ROOM MODAL                         */}
      {/* ================================================= */}
      {showCreateModal && isTeacher && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl my-6 overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-lg font-bold text-slate-950">Tạo Phòng Thi Trực Tuyến</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Chọn đề từ Ngân hàng đề, đặt đồng hồ đếm ngược và mở ngay cho học sinh.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateRoom} className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
              {createError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  {createError}
                </div>
              )}

              {/* 1. Hall Category */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  1. Chọn sảnh phòng thi
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {ONLINE_EXAM_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => applyCategoryDefaults(cat.id)}
                      className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        formCategory === cat.id
                          ? 'border-[#0F2D7A] bg-blue-50/70 text-[#0F2D7A]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-bold">{cat.shortLabel}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Mặc định {cat.defaultDuration} phút
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Grade & Pick Exam from Bank */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3 space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">Khối lớp</label>
                  <select
                    value={formGrade}
                    onChange={(e) => {
                      const nextG = e.target.value as GradeLevel;
                      setFormGrade(nextG);
                      const first = availableExams.find((ex) => ex.grade === nextG);
                      setFormExamId(first?.id || '');
                      setFormTitle(first?.title || '');
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="10">Khối 10</option>
                    <option value="11">Khối 11</option>
                    <option value="12">Khối 12</option>
                  </select>
                </div>

                <div className="sm:col-span-9 space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">
                    2. Chọn đề thi từ Ngân hàng đề ({examsForSelectedGrade.length} đề Khối {formGrade})
                  </label>
                  <select
                    value={formExamId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setFormExamId(nextId);
                      const ex = availableExams.find((item) => item.id === nextId);
                      if (ex) setFormTitle(ex.title);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    {examsForSelectedGrade.length === 0 ? (
                      <option value="">Chưa có đề Khối {formGrade} trong Ngân hàng đề</option>
                    ) : (
                      examsForSelectedGrade.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          [Khối {ex.grade}] {ex.title} ({ex.questionIds?.length || ex.questions?.length || 0} câu · {ex.durationMinutes}p)
                        </option>
                      ))
                    )}
                  </select>
                  {examsForSelectedGrade.length === 0 && (
                    <p className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      Chưa thấy đề Khối {formGrade} đã đồng bộ trên máy chủ. Thầy vui lòng mở tab <strong>Ngân hàng đề</strong> để hệ thống tự đồng bộ đề Khối {formGrade} (hoặc tạo đề Khối {formGrade} mới) rồi quay lại giao đề nhé.
                    </p>
                  )}
                </div>
              </div>

              {/* Room Title & Target Class */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-8 space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">Tên phòng thi</label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="VD: Kiểm tra 20 phút Chương 1 — Lớp 12A1"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4 space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">Giao cho lớp</label>
                  <select
                    value={formTargetClass}
                    onChange={(e) => setFormTargetClass(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="Tất cả">Tất cả lớp Khối {formGrade}</option>
                    {teacherClassesForFormGrade.map((cls) => (
                      <option key={cls.name} value={cls.name}>
                        Lớp {cls.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 3. Timer Presets ("Nút nhảy giờ") */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-800">
                  3. Đặt thời gian đếm ngược (nút nhảy giờ)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {DURATION_PRESETS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setFormDuration(mins)}
                      className={`rounded-lg border px-3.5 py-2 text-xs font-bold tabular-nums transition-colors ${
                        formDuration === mins
                          ? 'border-[#0F2D7A] bg-[#0F2D7A] text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {mins} phút
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5 ml-1">
                    <span className="text-xs text-slate-600">Tự nhập:</span>
                    <input
                      type="number"
                      min={5}
                      max={240}
                      value={formDuration}
                      onChange={(e) => setFormDuration(Number(e.target.value))}
                      className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                    <span className="text-xs text-slate-600">phút</span>
                  </div>
                </div>
              </div>

              {/* 4. Mode & Start Trigger */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">4. Chế độ thi</label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100">
                    <button
                      type="button"
                      onClick={() => applyModeDefaults('exam')}
                      className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                        formMode === 'exam'
                          ? 'bg-white text-slate-950 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Kiểm tra (1 lượt)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyModeDefaults('practice')}
                      className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                        formMode === 'practice'
                          ? 'bg-white text-slate-950 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Luyện đề (nhiều lượt)
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">
                    Thời điểm mở phòng
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100">
                    <button
                      type="button"
                      onClick={() => setFormStartNow(true)}
                      className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                        formStartNow
                          ? 'bg-white text-emerald-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Mở thi ngay
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormStartNow(false)}
                      className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                        !formStartNow
                          ? 'bg-white text-amber-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Phòng chờ (GV bấm mở)
                    </button>
                  </div>
                </div>
              </div>

              {/* Access Code & Options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">
                    Mã vào phòng (để trống nếu không cần mã)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={formAccessCode}
                      onChange={(e) => setFormAccessCode(e.target.value.toUpperCase())}
                      placeholder="VD: 12A120"
                      maxLength={16}
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono font-bold uppercase text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setFormAccessCode(
                          generateRoomAccessCode(
                            formTargetClass === 'Tất cả' ? `K${formGrade}` : formTargetClass
                          )
                        )
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Tạo mã
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">
                    Nhãn kỳ thi / đợt kiểm tra
                  </label>
                  <input
                    type="text"
                    value={formTermLabel}
                    onChange={(e) => setFormTermLabel(e.target.value)}
                    placeholder="VD: Kiểm tra 20 phút, Giữa kỳ I, THPT QG..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Optional Schedule Window */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">
                    Khung giờ mở phòng (không bắt buộc)
                  </label>
                  <input
                    type="datetime-local"
                    value={formScheduledStart}
                    onChange={(e) => setFormScheduledStart(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">
                    Khung giờ đóng phòng (không bắt buộc)
                  </label>
                  <input
                    type="datetime-local"
                    value={formScheduledEnd}
                    onChange={(e) => setFormScheduledEnd(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Checkboxes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formShuffleQuestions}
                    onChange={(e) => setFormShuffleQuestions(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Trộn thứ tự câu hỏi trong từng phần
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formShuffleOptions}
                    onChange={(e) => setFormShuffleOptions(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Trộn thứ tự đáp án A / B / C / D
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formAllowRetake}
                    onChange={(e) => setFormAllowRetake(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Cho phép học sinh làm lại nhiều lượt
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formShowSolutions}
                    onChange={(e) => setFormShowSolutions(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Hiện đáp án &amp; lời giải ngay sau khi nộp
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={formDetectTabSwitch}
                    onChange={(e) => setFormDetectTabSwitch(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Bật ghi nhận số lần học sinh rời khỏi màn hình thi (chuyển tab)
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  Dặn dò học sinh (không bắt buộc)
                </label>
                <textarea
                  rows={2}
                  value={formInstructions}
                  onChange={(e) => setFormInstructions(e.target.value)}
                  placeholder="VD: Các em làm bài nghiêm túc trong 20 phút, hết giờ hệ thống tự thu bài..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={creatingRoom || examsForSelectedGrade.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2D7A] px-5 py-2 text-xs sm:text-sm font-bold text-white hover:bg-blue-900 disabled:opacity-60"
                >
                  {creatingRoom ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  Tạo phòng thi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================= */}
      {/* STUDENT ACCESS CODE GATE MODAL                    */}
      {/* ================================================= */}
      {codeGateRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-950">Nhập mã vào phòng thi</h3>
                <p className="text-xs text-slate-600 mt-1">{codeGateRoom.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setCodeGateRoom(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (codeGateInput.trim().toUpperCase() === codeGateRoom.accessCode.toUpperCase()) {
                  const target = codeGateRoom;
                  setUnlockedRoomIds((prev) => ({ ...prev, [target.id]: true }));
                  setCodeGateRoom(null);
                  setActiveSession({
                    room: target,
                    questions: resolveRoomQuestions(target),
                    reviewAttempt: null,
                  });
                } else {
                  setCodeGateError('Mã phòng chưa đúng. Em kiểm tra lại mã thầy/cô cung cấp nhé.');
                }
              }}
              className="space-y-3"
            >
              <input
                type="text"
                autoFocus
                value={codeGateInput}
                onChange={(e) => {
                  setCodeGateInput(e.target.value.toUpperCase());
                  setCodeGateError('');
                }}
                placeholder="Nhập mã phòng thi..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono font-bold uppercase tracking-wider text-slate-900 focus:border-blue-500 focus:outline-none"
              />
              {codeGateError && <p className="text-xs font-medium text-rose-700">{codeGateError}</p>}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCodeGateRoom(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#0F2D7A] px-4 py-2 text-xs font-bold text-white hover:bg-blue-900"
                >
                  Vào thi ngay
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================= */}
      {/* TEACHER LIVE MONITORING, ANALYTICS & EXCEL EXPORT */}
      {/* ================================================= */}
      {monitoringRoom && monitorAnalytics && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-5xl rounded-2xl border border-slate-200 bg-white shadow-xl my-6 overflow-hidden">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
              <div className="min-w-0">
                <div className="text-xs text-slate-500">
                  Khối {monitoringRoom.grade} · Lớp {monitoringRoom.targetClass} ·{' '}
                  {monitoringRoom.durationMinutes} phút
                  {monitoringRoom.accessCode ? ` · Mã: ${monitoringRoom.accessCode}` : ''}
                </div>
                <h3 className="text-lg font-bold text-slate-950 truncate">
                  {monitoringRoom.title}
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void openTeacherMonitor(monitoringRoom)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${monitorLoading ? 'animate-spin' : ''}`} />
                  Cập nhật
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyInvite(monitoringRoom)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy mời Zalo
                </button>
                <button
                  type="button"
                  disabled={exportingExcelId === monitoringRoom.id}
                  onClick={() => void handleExportRoomExcel(monitoringRoom, monitorAttempts)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {exportingExcelId === monitoringRoom.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Xuất Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMonitoringRoom(null);
                    setGradingAttempt(null);
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
              {/* 4-column KPI strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="text-xs text-slate-500">Tổng lượt nộp bài</div>
                  <div className="mt-1 text-2xl font-extrabold text-slate-950">
                    {monitorAnalytics.totalAttempts}
                    <span className="text-xs font-medium text-slate-500 ml-1.5">
                      ({monitorAnalytics.uniqueStudents} HS)
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="text-xs text-slate-500">Điểm trung bình (thang 10)</div>
                  <div className="mt-1 text-2xl font-extrabold text-[#0F2D7A]">
                    {monitorAnalytics.avgScore}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="text-xs text-slate-500">Cao nhất / Thấp nhất</div>
                  <div className="mt-1 text-2xl font-extrabold text-slate-950">
                    <span className="text-emerald-700">{monitorAnalytics.highestScore}</span>
                    <span className="text-slate-300 mx-1">/</span>
                    <span className="text-rose-700">{monitorAnalytics.lowestScore}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="text-xs text-slate-500">Cảnh báo rời màn hình</div>
                  <div className="mt-1 text-2xl font-extrabold text-amber-700">
                    {monitorAnalytics.tabWarningCount}
                    <span className="text-xs font-medium text-slate-500 ml-1.5">lượt</span>
                  </div>
                </div>
              </div>

              {/* Rating summary line */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 border-b border-slate-200 pb-4 tabular-nums">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    Tốt (≥8,0): <strong className="text-emerald-700">{monitorAnalytics.ratingCounts.tot}</strong>
                  </span>
                  <span>
                    Khá (6,5–7,9): <strong className="text-blue-700">{monitorAnalytics.ratingCounts.kha}</strong>
                  </span>
                  <span>
                    Đạt (5,0–6,4): <strong className="text-amber-700">{monitorAnalytics.ratingCounts.dat}</strong>
                  </span>
                  <span>
                    Chưa đạt (&lt;5,0): <strong className="text-rose-700">{monitorAnalytics.ratingCounts.chuaDat}</strong>
                  </span>
                </div>
                <div className="text-slate-500">
                  Điểm được lưu an toàn trên Cloud — thầy bấm <strong>Xuất Excel</strong> để tải
                  về và nhập vào Sổ điểm GVBM bất cứ lúc nào.
                </div>
              </div>

              {/* Monitor Sub-Tabs */}
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 w-fit">
                <button
                  type="button"
                  onClick={() => setMonitorTab('scores')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    monitorTab === 'scores'
                      ? 'bg-white text-slate-950 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Bảng điểm học sinh ({monitorAttempts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMonitorTab('missed')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    monitorTab === 'missed'
                      ? 'bg-white text-rose-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Câu sai nhiều nhất ({monitorAnalytics.questionStats.length})
                </button>
              </div>

              {monitorLoading ? (
                <div className="py-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                  Đang tải dữ liệu bài nộp...
                </div>
              ) : monitorTab === 'scores' ? (
                monitorAttempts.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
                    Chưa có học sinh nào nộp bài trong phòng thi này.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <th className="py-2.5 px-3 font-semibold">STT</th>
                          <th className="py-2.5 px-3 font-semibold">Học sinh</th>
                          <th className="py-2.5 px-3 font-semibold text-center">Lớp</th>
                          <th className="py-2.5 px-3 font-semibold text-center">TN / Đ-S / TLN</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Tổng điểm</th>
                          <th className="py-2.5 px-3 font-semibold text-center">Thời gian</th>
                          <th className="py-2.5 px-3 font-semibold text-center">Rời tab</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {monitorAttempts.map((att, idx) => (
                          <tr key={att.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 text-slate-500">{idx + 1}</td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900">{att.studentName}</div>
                              <div className="text-[11px] text-slate-500">
                                Lần #{att.attemptNumber}
                                {att.autoSubmitted ? ' · Hết giờ tự thu' : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center text-slate-700">
                              {att.studentClass || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center text-xs text-slate-600">
                              {att.part1Score} / {att.part2Score} / {att.part3Score}
                            </td>
                            <td className="py-2.5 px-3 text-right font-extrabold text-[#0F2D7A]">
                              {att.totalScore} / {att.maxTotalScore}
                            </td>
                            <td className="py-2.5 px-3 text-center text-xs text-slate-600">
                              {formatDurationVi(att.durationUsedSec)}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              {att.tabSwitchCount > 0 ? (
                                <span className="inline-flex items-center gap-1 font-bold text-rose-700">
                                  <ShieldAlert className="h-3.5 w-3.5" />
                                  {att.tabSwitchCount}
                                </span>
                              ) : (
                                <span className="text-slate-400">0</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {att.part4Max > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGradingAttempt(att);
                                    setEssayScoresInput(att.essayScores || {});
                                    setEssayFeedbackInput(att.essayFeedback || '');
                                  }}
                                  className="rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
                                >
                                  {att.status === 'pending_grading'
                                    ? 'Chấm tự luận'
                                    : 'Sửa điểm TL'}
                                </button>
                              ) : (
                                <span className="text-xs font-semibold text-emerald-700">
                                  Đã chấm
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                /* Top Missed Questions Tab */
                <div className="space-y-3">
                  {monitorAnalytics.questionStats.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
                      Chưa có dữ liệu thống kê câu hỏi.
                    </div>
                  ) : (
                    monitorAnalytics.questionStats.map((qs) => (
                      <div
                        key={qs.questionId}
                        className="rounded-xl border border-slate-200 bg-white p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="font-bold text-slate-900">
                            Câu {qs.index} ·{' '}
                            <span className="font-medium text-slate-600">{qs.topic}</span>
                          </div>
                          <div className="tabular-nums flex items-center gap-2">
                            <span className="text-emerald-700 font-semibold">
                              Đúng: {qs.correctCount}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-rose-700 font-bold">
                              Sai: {qs.wrongCount} ({qs.wrongRate}%)
                            </span>
                          </div>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              qs.wrongRate >= 50
                                ? 'bg-rose-600'
                                : qs.wrongRate >= 25
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(3, qs.wrongRate))}%` }}
                          />
                        </div>
                        <div className="text-xs sm:text-sm text-slate-700 line-clamp-2">
                          <MathText text={qs.content} />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Inline Essay Grading Panel inside Monitor Modal */}
              {gradingAttempt && (
                <form
                  onSubmit={handleSaveEssayGrade}
                  className="rounded-xl border border-amber-300 bg-amber-50/50 p-5 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-slate-950 flex items-center gap-2">
                      <Trophy className="h-4 w-4 text-amber-600" />
                      Chấm tự luận cho {gradingAttempt.studentName}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setGradingAttempt(null)}
                      className="text-slate-500 hover:text-slate-900"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {monitorEssayQuestions.map((eq, idx) => {
                    const files = gradingAttempt.essayAttachments?.[eq.id] || [];
                    const note = String(gradingAttempt.answers?.[eq.id] || '');
                    return (
                      <div
                        key={eq.id}
                        className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-3 text-xs sm:text-sm">
                          <div>
                            <strong>Câu tự luận {idx + 1}: </strong>
                            <MathText text={eq.content} className="inline" />
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="number"
                              step="0.25"
                              min={0}
                              max={eq.points ?? 2}
                              value={essayScoresInput[eq.id] ?? 0}
                              onChange={(e) =>
                                setEssayScoresInput((prev) => ({
                                  ...prev,
                                  [eq.id]: Number(e.target.value),
                                }))
                              }
                              className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-bold tabular-nums text-slate-900"
                            />
                            <span className="text-xs text-slate-500">/ {eq.points ?? 1}đ</span>
                          </div>
                        </div>
                        {files.length > 0 && <EssayAttachmentGallery attachments={files} />}
                        {note && (
                          <div className="text-xs text-slate-600 bg-slate-50 rounded p-2">
                            Ghi chú của HS: {note}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-800">
                      Lời phê / nhận xét của thầy/cô
                    </label>
                    <textarea
                      rows={2}
                      value={essayFeedbackInput}
                      onChange={(e) => setEssayFeedbackInput(e.target.value)}
                      placeholder="Nhập nhận xét bài làm..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setGradingAttempt(null)}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700"
                    >
                      Đóng
                    </button>
                    <button
                      type="submit"
                      disabled={savingGrade}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2D7A] px-4 py-2 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-60"
                    >
                      {savingGrade && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Lưu điểm tự luận
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================= */}
      {/* FULL-SCREEN TIMED EXAM TAKING / REVIEW MODAL      */}
      {/* ================================================= */}
      {activeSession && user && (
        <OnlineExamTakingModal
          room={activeSession.room}
          questions={
            activeSession.questions && activeSession.questions.length > 0
              ? activeSession.questions
              : resolveRoomQuestions(activeSession.room)
          }
          user={user}
          previousAttempts={activeSession.room.myAttempts}
          initialReviewAttempt={activeSession.reviewAttempt ?? null}
          onSubmitAttempt={(payload) => handleSubmitAttempt(activeSession.room, payload)}
          onClose={() => setActiveSession(null)}
        />
      )}
    </div>
  );
};

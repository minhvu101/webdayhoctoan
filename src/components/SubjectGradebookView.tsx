import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  Plus,
  Trash2,
  Download,
  Upload,
  Copy,
  Check,
  RefreshCw,
  Loader2,
  ClipboardPaste,
  BookOpenCheck,
  Wand2,
  X,
  Save,
  CloudCheck,
  AlertCircle,
  Pencil,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile } from '../lib/api.ts';
import { auth, isFirestoreQuotaCircuitOpen } from '../lib/firebase.ts';
import {
  batchCreateFirestoreGradebookStudents,
  batchDeleteFirestoreGradebookStudents,
  batchReplaceFirestoreGradebookStudents,
  batchUpdateFirestoreGradebookComments,
  computeSubjectGradebookMetrics,
  createFirestoreGradebookClass,
  deleteFirestoreGradebookClass,
  deleteFirestoreGradebookStudent,
  listFirestoreGradebookClasses,
  listFirestoreGradebookStudents,
  updateFirestoreGradebookClassTerm,
  updateFirestoreGradebookStudent,
} from '../lib/firestoreStore.ts';
import { useToast } from './ToastProvider.tsx';
import type {
  GradebookCommentStyle,
  GradebookTerm,
  MoetRating,
  SubjectGradebookClass,
  SubjectGradebookStudent,
  User,
} from '../types.ts';

interface SubjectGradebookViewProps {
  user: User | null;
  onRequireTeacherLogin: () => void;
}

type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

const RATING_BADGE: Record<MoetRating, string> = {
  Tốt: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Khá: 'bg-blue-50 text-blue-700 border-blue-200',
  Đạt: 'bg-amber-50 text-amber-800 border-amber-200',
  'Chưa đạt': 'bg-rose-50 text-rose-700 border-rose-200',
};

const STYLE_OPTIONS: Array<{ id: GradebookCommentStyle; label: string }> = [
  { id: 'concise_vnedu', label: 'Ngắn gọn, động viên chuẩn vnEdu / Học bạ (1–2 câu, ≤ 18 tiếng)' },
  { id: 'detailed_encouraging', label: 'Ấm áp, khen ngợi & khích lệ tiến bộ (1–2 câu, ≤ 18 tiếng)' },
  { id: 'competency_2018', label: 'Khen ngợi phẩm chất & năng lực GDPT 2018 (1–2 câu, ≤ 18 tiếng)' },
];

const TERM_OPTIONS: Array<{ id: GradebookTerm; label: string }> = [
  { id: 'HK1', label: 'Học kỳ I' },
  { id: 'HK2', label: 'Học kỳ II' },
  { id: 'CN', label: 'Cả năm' },
];

const STARTER_SAMPLE_ROWS: Array<Partial<SubjectGradebookStudent>> = [
  {
    studentCode: 'BL1201',
    fullName: 'Trần Hoàng Bảo Ngọc',
    tx1: 9.0,
    tx2: 9.5,
    tx3: 9.0,
    tx4: 9.5,
    tx5: null,
    gk: 9.0,
    ck: 9.5,
    hk1Avg: 9.1,
    aiComment:
      'Nắm vững kiến thức trọng tâm, tư duy Toán học sắc bén và ổn định qua các bài kiểm tra. Phát huy tốt khả năng giải các bài toán vận dụng cao.',
  },
  {
    studentCode: 'BL1202',
    fullName: 'Lê Quốc Khánh',
    tx1: 7.0,
    tx2: 7.5,
    tx3: 8.0,
    tx4: null,
    tx5: null,
    gk: 7.5,
    ck: 8.5,
    hk1Avg: 7.4,
    aiComment:
      'Có ý thức học tập tốt và tiến bộ rõ rệt ở bài kiểm tra cuối kỳ. Cần tiếp tục phát huy sự cẩn thận khi trình bày để giữ vững kết quả cao.',
  },
  {
    studentCode: 'BL1203',
    fullName: 'Phạm Minh Quân',
    tx1: 6.5,
    tx2: 6.0,
    tx3: null,
    tx4: null,
    tx5: null,
    gk: 6.0,
    ck: null,
    hk1Avg: 6.2,
    aiComment: '',
  },
];

function parseScoreField(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || n > 10) return null;
  return Math.round(n * 100) / 100;
}

function calcLocalMetrics(
  st: Pick<SubjectGradebookStudent, 'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5' | 'gk' | 'ck' | 'hk1Avg'>,
  term: GradebookTerm
): {
  termAvg: number | null;
  yearAvg: number | null;
  rating: MoetRating | null;
  isComplete: boolean;
} {
  const { termAvg, yearAvg, rating } = computeSubjectGradebookMetrics(st, term);
  const effective = term === 'CN' ? yearAvg : termAvg;
  return { termAvg, yearAvg, rating, isComplete: effective !== null };
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function normalizeTextKey(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
}

function isVnEduStatsOrFooterRow(fullName: string, studentCode?: string): boolean {
  const norm = normalizeTextKey(fullName);
  const codeNorm = normalizeTextKey(studentCode || '');
  if (!norm) return true;
  if (
    norm.startsWith('thongke') ||
    norm.includes('thongkehocky') ||
    norm.includes('thongkehocki') ||
    norm.includes('thongkecanam') ||
    norm.includes('bangthongke') ||
    norm.includes('sohocsinhdat') ||
    norm.includes('sohsdat') ||
    norm.includes('soluongtile') ||
    norm.includes('soluongtyle') ||
    norm.includes('tilephantram') ||
    norm.includes('tylephantram') ||
    norm.includes('tongso') ||
    norm.includes('tongcong') ||
    norm.includes('giaovien') ||
    norm.includes('hieutruong') ||
    norm.includes('kyten') ||
    norm.includes('hovaten') ||
    norm === 'hoten' ||
    norm === 'tenhocsinh'
  ) {
    return true;
  }
  if (
    norm === 'tot' ||
    norm === 'kha' ||
    norm === 'dat' ||
    norm === 'chua' ||
    norm === 'chuadat' ||
    norm === 'gioi' ||
    norm === 'yeu' ||
    norm === 'kem'
  ) {
    return true;
  }
  if (codeNorm && codeNorm === norm && /\s/.test(fullName.trim())) {
    return true;
  }
  return false;
}

export const SubjectGradebookView: React.FC<SubjectGradebookViewProps> = ({
  user,
  onRequireTeacherLogin,
}) => {
  const { showToast } = useToast();
  const isTeacher = user?.role === 'teacher';
  const useFirestore = Boolean(
    isTeacher && user && auth.currentUser && auth.currentUser.uid === user.id
  );

  const [classes, setClasses] = useState<SubjectGradebookClass[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [students, setStudents] = useState<SubjectGradebookStudent[]>([]);
  const [loading, setLoading] = useState(false);

  // Save status
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);

  // Controls
  const [commentStyle, setCommentStyle] = useState<GradebookCommentStyle>('concise_vnedu');
  const [autoAiOnComplete, setAutoAiOnComplete] = useState(true);
  const [generatingIds, setGeneratingIds] = useState<Record<string, boolean>>({});
  const [batchGenerating, setBatchGenerating] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);

  // Modals
  const [showNewClassModal, setShowNewClassModal] = useState(false);
  const [newClassName, setNewClassName] = useState('');
  const [newSubjectName, setNewSubjectName] = useState('Toán');
  const [newSchoolYear, setNewSchoolYear] = useState('2025-2026');
  const [newTerm, setNewTerm] = useState<GradebookTerm>('HK2');

  const [showAddStudent, setShowAddStudent] = useState(false);
  const [addCode, setAddCode] = useState('');
  const [addName, setAddName] = useState('');

  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const [classPendingDelete, setClassPendingDelete] = useState<SubjectGradebookClass | null>(null);
  const [deletingClass, setDeletingClass] = useState(false);

  const [pendingImport, setPendingImport] = useState<{
    sourceLabel: string;
    rows: Array<Partial<SubjectGradebookStudent>>;
  } | null>(null);
  const [applyingImport, setApplyingImport] = useState(false);

  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [editingNameValue, setEditingNameValue] = useState('');
  const [cleaningStatsRows, setCleaningStatsRows] = useState(false);

  const excelInputRef = useRef<HTMLInputElement>(null);
  const debounceTimersRef = useRef<Record<string, number>>({});
  const dirtyIdsRef = useRef<Set<string>>(new Set());
  const autoAiRef = useRef(autoAiOnComplete);
  const styleRef = useRef(commentStyle);
  const studentsRef = useRef<SubjectGradebookStudent[]>(students);
  const classesRef = useRef<SubjectGradebookClass[]>(classes);
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    studentsRef.current = students;
  }, [students]);

  useEffect(() => {
    classesRef.current = classes;
  }, [classes]);

  useEffect(() => {
    autoAiRef.current = autoAiOnComplete;
  }, [autoAiOnComplete]);

  useEffect(() => {
    styleRef.current = commentStyle;
  }, [commentStyle]);

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === selectedClassId) ?? null,
    [classes, selectedClassId]
  );

  const markSavedNow = useCallback(() => {
    setSaveStatus('saved');
    setLastSavedAt(formatNowTime());
  }, []);

  const persistSingleStudent = useCallback(
    async (classObj: SubjectGradebookClass, st: SubjectGradebookStudent): Promise<SubjectGradebookStudent> => {
      if (useFirestore) {
        return await updateFirestoreGradebookStudent(classObj.id, st, classObj.term);
      }
      const saved = await apiFetch<{ student: SubjectGradebookStudent }>(
        `/api/gradebook/students/${st.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            tx1: st.tx1,
            tx2: st.tx2,
            tx3: st.tx3,
            tx4: st.tx4,
            tx5: st.tx5 ?? null,
            gk: st.gk,
            ck: st.ck,
            hk1Avg: st.hk1Avg,
            aiComment: st.aiComment,
          }),
        }
      );
      return saved.student;
    },
    [useFirestore]
  );

  const flushDirtyEdits = useCallback(
    async (classObj: SubjectGradebookClass | null) => {
      Object.values(debounceTimersRef.current).forEach((t) => window.clearTimeout(t));
      debounceTimersRef.current = {};

      if (!classObj || dirtyIdsRef.current.size === 0) return;

      const idsToSave = Array.from(dirtyIdsRef.current);
      const targets = idsToSave
        .map((id) => studentsRef.current.find((s) => s.id === id))
        .filter((s): s is SubjectGradebookStudent => Boolean(s));

      if (targets.length === 0) {
        dirtyIdsRef.current.clear();
        return;
      }

      setSaveStatus('saving');
      const updatedMap = new Map<string, SubjectGradebookStudent>();
      await Promise.all(
        targets.map(async (st) => {
          const saved = await persistSingleStudent(classObj, st);
          dirtyIdsRef.current.delete(st.id);
          updatedMap.set(st.id, saved);
        })
      );
      if (updatedMap.size > 0) {
        setStudents((prev) => prev.map((s) => updatedMap.get(s.id) ?? s));
      }
      if (dirtyIdsRef.current.size === 0) {
        markSavedNow();
      }
    },
    [markSavedNow, persistSingleStudent]
  );

  const loadClasses = useCallback(async () => {
    if (!isTeacher || !user) return;
    setLoading(true);
    try {
      if (useFirestore && !isFirestoreQuotaCircuitOpen()) {
        try {
          let loaded = await listFirestoreGradebookClasses(user.id);
          const seedKey = `gb_seeded_v1_${user.id}`;
          if (loaded.length === 0) {
            let alreadySeeded = false;
            try {
              alreadySeeded = Boolean(localStorage.getItem(seedKey));
            } catch {
              alreadySeeded = false;
            }
            if (!alreadySeeded) {
              try {
                localStorage.setItem(seedKey, '1');
              } catch {
                // ignore storage quota
              }
              const starter = await createFirestoreGradebookClass({
                className: '12A1',
                subjectName: 'Toán',
                schoolYear: '2025-2026',
                term: 'HK2',
                teacherId: user.id,
                teacherName: user.name,
              });
              await batchCreateFirestoreGradebookStudents(
                starter.id,
                user.id,
                starter.term,
                STARTER_SAMPLE_ROWS
              );
              loaded = [starter];
            }
          } else {
            try {
              localStorage.setItem(seedKey, '1');
            } catch {
              // ignore
            }
          }
          setClasses(loaded);
          setSelectedClassId((prev) =>
            prev && loaded.some((c) => c.id === prev) ? prev : loaded[0]?.id ?? ''
          );
          return;
        } catch {
          // Fall back to Express/Supabase API when Firestore quota is exceeded
        }
      }
      const res = await apiFetch<{ classes: SubjectGradebookClass[] }>('/api/gradebook/classes');
      setClasses(res.classes);
      setSelectedClassId((prev) =>
        prev && res.classes.some((c) => c.id === prev) ? prev : res.classes[0]?.id ?? ''
      );
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể tải Sổ Điểm GVBM',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setLoading(false);
    }
  }, [isTeacher, user, useFirestore, showToast]);

  const loadStudents = useCallback(
    async (classId: string) => {
      if (!isTeacher || !user || !classId) return;
      try {
        if (useFirestore && !isFirestoreQuotaCircuitOpen()) {
          try {
            const list = await listFirestoreGradebookStudents(classId, user.id);
            setStudents(list);
            setScoreDrafts({});
            dirtyIdsRef.current.clear();
            setSaveStatus((prev) => (prev === 'error' ? 'idle' : prev));
            return;
          } catch {
            // Fall back to Express/Supabase API when Firestore quota is exceeded
          }
        }
        const res = await apiFetch<{ students: SubjectGradebookStudent[] }>(
          `/api/gradebook/classes/${classId}/students`
        );
        setStudents(res.students);
        setScoreDrafts({});
        dirtyIdsRef.current.clear();
      } catch (err) {
        showToast({
          variant: 'error',
          title: 'Không thể tải danh sách điểm',
          description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
        });
      }
    },
    [isTeacher, user, useFirestore, showToast]
  );

  useEffect(() => {
    loadClasses();
  }, [loadClasses]);

  useEffect(() => {
    if (selectedClassId) {
      loadStudents(selectedClassId);
    } else {
      setStudents([]);
    }
  }, [selectedClassId, loadStudents]);

  useEffect(() => {
    return () => {
      Object.values(debounceTimersRef.current).forEach((t) => window.clearTimeout(t));
    };
  }, []);

  if (!isTeacher || !user) {
    return (
      <div className="rounded-2xl border border-blue-200 bg-white p-8 text-center shadow-sm space-y-3">
        <BookOpenCheck className="h-10 w-10 text-blue-600 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900">Sổ Điểm &amp; Nhận Xét AI Dành Cho Giáo Viên Bộ Môn</h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Tính năng này được bảo mật riêng cho từng tài khoản Giáo viên. Vui lòng đăng nhập bằng tài khoản Gmail Giáo viên để nhập điểm và sử dụng AI tự động viết nhận xét.
        </p>
        <button
          type="button"
          onClick={onRequireTeacherLogin}
          className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-700 transition-colors"
        >
          Đăng nhập tài khoản Giáo viên
        </button>
      </div>
    );
  }

  const triggerAiForStudent = async (classObj: SubjectGradebookClass, studentId: string) => {
    setGeneratingIds((prev) => ({ ...prev, [studentId]: true }));
    try {
      const res = await apiFetch<{
        generatedCount: number;
        updatedStudents: SubjectGradebookStudent[];
      }>(`/api/gradebook/classes/${classObj.id}/ai-comments`, {
        method: 'POST',
        body: JSON.stringify({
          studentIds: [studentId],
          style: styleRef.current,
          overwriteExisting: true,
          classMeta: classObj,
          students: studentsRef.current,
        }),
      });
      if (res.updatedStudents.length > 0) {
        if (useFirestore) {
          await batchUpdateFirestoreGradebookComments(classObj.id, res.updatedStudents);
        }
        const updatedMap = new Map(res.updatedStudents.map((s) => [s.id, s]));
        setStudents((prev) => prev.map((s) => updatedMap.get(s.id) ?? s));
        markSavedNow();
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'AI chưa thể viết nhận xét',
        description: err instanceof Error ? err.message : 'Thầy/cô vui lòng thử lại.',
      });
    } finally {
      setGeneratingIds((prev) => {
        const next = { ...prev };
        delete next[studentId];
        return next;
      });
    }
  };

  const handleSelectClassTab = async (nextClassId: string) => {
    if (nextClassId === selectedClassId) return;
    if (selectedClass && dirtyIdsRef.current.size > 0) {
      try {
        await flushDirtyEdits(selectedClass);
      } catch {
        // Proceed even if flush failed; toast shown inside flush or fallback
      }
    }
    setSelectedClassId(nextClassId);
  };

  const handleScoreChange = (
    studentId: string,
    field: 'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5' | 'gk' | 'ck' | 'hk1Avg',
    rawValue: string
  ) => {
    if (!selectedClass) return;
    const trimmed = rawValue.trim();
    if (trimmed !== '' && !/^\d{0,2}([.,]\d{0,2})?$/.test(trimmed)) {
      return;
    }

    const draftKey = `${studentId}:${field}`;
    const isTrailingSeparator = trimmed.endsWith('.') || trimmed.endsWith(',');
    const parsed = parseScoreField(rawValue);

    if (trimmed !== '' && parsed === null && !isTrailingSeparator) {
      return;
    }

    setScoreDrafts((prev) => ({ ...prev, [draftKey]: rawValue }));

    if (isTrailingSeparator) {
      return;
    }

    const currentStudent = studentsRef.current.find((s) => s.id === studentId);
    if (!currentStudent) return;

    const updatedLocal: SubjectGradebookStudent = {
      ...currentStudent,
      [field]: parsed,
    };
    const metrics = calcLocalMetrics(updatedLocal, selectedClass.term);
    updatedLocal.termAvg = metrics.termAvg;
    updatedLocal.yearAvg = metrics.yearAvg;
    updatedLocal.rating = metrics.rating;

    setStudents((prev) => prev.map((s) => (s.id === studentId ? updatedLocal : s)));
    dirtyIdsRef.current.add(studentId);
    setSaveStatus('dirty');

    if (debounceTimersRef.current[studentId]) {
      window.clearTimeout(debounceTimersRef.current[studentId]);
    }

    const classSnapshot = selectedClass;

    debounceTimersRef.current[studentId] = window.setTimeout(async () => {
      delete debounceTimersRef.current[studentId];
      const latestStudent = studentsRef.current.find((s) => s.id === studentId);
      if (!latestStudent) return;
      setSaveStatus('saving');
      try {
        const savedStudent = await persistSingleStudent(classSnapshot, latestStudent);
        dirtyIdsRef.current.delete(studentId);
        setStudents((prev) => prev.map((s) => (s.id === studentId ? savedStudent : s)));
        if (dirtyIdsRef.current.size === 0) {
          markSavedNow();
        }

        const savedMetrics = calcLocalMetrics(savedStudent, classSnapshot.term);
        if (autoAiRef.current && savedMetrics.isComplete) {
          await triggerAiForStudent(classSnapshot, studentId);
        }
      } catch (err) {
        setSaveStatus('error');
        showToast({
          variant: 'error',
          title: 'Lỗi lưu điểm',
          description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
        });
      }
    }, 650);
  };

  const handleScoreBlur = (
    studentId: string,
    field: 'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5' | 'gk' | 'ck' | 'hk1Avg'
  ) => {
    const draftKey = `${studentId}:${field}`;
    setScoreDrafts((prev) => {
      if (!(draftKey in prev)) return prev;
      const next = { ...prev };
      delete next[draftKey];
      return next;
    });
  };

  const handleCommentEdit = (studentId: string, text: string) => {
    dirtyIdsRef.current.add(studentId);
    setSaveStatus('dirty');
    setStudents((prev) =>
      prev.map((s) => (s.id === studentId ? { ...s, aiComment: text } : s))
    );
  };

  const handleCommentBlur = async (student: SubjectGradebookStudent) => {
    if (!selectedClass) return;
    setSaveStatus('saving');
    try {
      const saved = await persistSingleStudent(selectedClass, student);
      dirtyIdsRef.current.delete(student.id);
      setStudents((prev) => prev.map((s) => (s.id === student.id ? saved : s)));
      if (dirtyIdsRef.current.size === 0) {
        markSavedNow();
      }
    } catch {
      setSaveStatus('error');
    }
  };

  const handleSaveAllNow = async () => {
    if (!selectedClass || savingAll) return;
    setSavingAll(true);
    setScoreDrafts({});
    try {
      // Flush all pending debounced / edited rows, or verify/persist existing state
      if (dirtyIdsRef.current.size === 0 && studentsRef.current.length > 0 && useFirestore) {
        // Also touch any edited or verify all current rows cleanly
        setSaveStatus('saving');
        await flushDirtyEdits(selectedClass);
        markSavedNow();
      } else {
        await flushDirtyEdits(selectedClass);
      }
      showToast({
        variant: 'success',
        title: `Đã lưu toàn bộ bảng điểm lớp ${selectedClass.className}`,
        description:
          'Mọi thao tác nhập danh sách từ Excel, thêm học sinh và sửa điểm đều được tự động lưu ngay lập tức lên đám mây.',
      });
    } catch (err) {
      setSaveStatus('error');
      showToast({
        variant: 'error',
        title: 'Chưa thể lưu thay đổi',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setSavingAll(false);
    }
  };

  const handleBatchAiComments = async (overwriteExisting: boolean) => {
    if (!selectedClass) return;
    setBatchGenerating(true);
    setBatchProgress(null);
    let totalGenerated = 0;
    let totalEligible = 0;
    let failedChunks = 0;
    let lastErrorMessage = '';

    try {
      await flushDirtyEdits(selectedClass);

      const snapshot = studentsRef.current;
      const eligible = snapshot.filter((st) => {
        const metrics = computeSubjectGradebookMetrics(st, selectedClass.term);
        const effectiveAvg =
          selectedClass.term === 'CN' ? metrics.yearAvg ?? metrics.termAvg : metrics.termAvg;
        if (effectiveAvg === null || !metrics.rating) return false;
        if (!overwriteExisting && st.aiComment.trim()) return false;
        return true;
      });

      totalEligible = eligible.length;
      if (totalEligible === 0) {
        showToast({
          variant: 'warning',
          title: 'Không có học sinh cần viết nhận xét',
          description: overwriteExisting
            ? 'Chưa có học sinh nào đủ điểm thành phần (ít nhất 1 điểm TX + GK + CK).'
            : 'Tất cả học sinh đủ điểm đều đã có nhận xét. Thầy/cô có thể bấm "Viết lại cả lớp" để làm mới.',
        });
        return;
      }

      const CHUNK_SIZE = 10;
      const chunks: SubjectGradebookStudent[][] = [];
      for (let i = 0; i < eligible.length; i += CHUNK_SIZE) {
        chunks.push(eligible.slice(i, i + CHUNK_SIZE));
      }

      const usedSamples: string[] = overwriteExisting
        ? []
        : snapshot
            .map((s) => s.aiComment.trim())
            .filter(Boolean)
            .slice(0, 16);

      setBatchProgress({ done: 0, total: totalEligible });

      const requestChunk = async (chunk: SubjectGradebookStudent[]) => {
        const payload = JSON.stringify({
          style: commentStyle,
          overwriteExisting: true,
          studentIds: chunk.map((s) => s.id),
          classMeta: selectedClass,
          students: chunk,
          existingCommentsSample: usedSamples.slice(-14),
        });
        return apiFetch<{
          generatedCount: number;
          updatedStudents: SubjectGradebookStudent[];
        }>(`/api/gradebook/classes/${selectedClass.id}/ai-comments`, {
          method: 'POST',
          body: payload,
        });
      };

      const isTransientError = (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err ?? '');
        return /504|503|502|429|timeout|quá thời gian|quá tải|network|fetch|failed to fetch|bận/i.test(
          msg
        );
      };

      let processedCount = 0;
      for (let idx = 0; idx < chunks.length; idx++) {
        const chunk = chunks[idx];
        let res: {
          generatedCount: number;
          updatedStudents: SubjectGradebookStudent[];
        } | null = null;

        try {
          res = await requestChunk(chunk);
        } catch (firstErr) {
          if (isTransientError(firstErr)) {
            await new Promise((resolve) => setTimeout(resolve, 1200));
            try {
              res = await requestChunk(chunk);
            } catch (retryErr) {
              lastErrorMessage =
                retryErr instanceof Error ? retryErr.message : 'Vui lòng thử lại sau ít giây.';
              failedChunks += 1;
            }
          } else {
            lastErrorMessage =
              firstErr instanceof Error ? firstErr.message : 'Vui lòng kiểm tra điểm thành phần.';
            failedChunks += 1;
          }
        }

        if (res && res.updatedStudents.length > 0) {
          if (useFirestore) {
            await batchUpdateFirestoreGradebookComments(selectedClass.id, res.updatedStudents);
          }
          const updatedMap = new Map(res.updatedStudents.map((s) => [s.id, s]));
          setStudents((prev) => prev.map((s) => updatedMap.get(s.id) ?? s));
          for (const st of res.updatedStudents) {
            const c = st.aiComment?.trim();
            if (c) usedSamples.push(c);
          }
          totalGenerated += res.updatedStudents.length;
          markSavedNow();
        }

        processedCount += chunk.length;
        setBatchProgress({ done: processedCount, total: totalEligible });
      }

      if (failedChunks === 0) {
        showToast({
          variant: 'success',
          title: `AI đã viết & lưu xong ${totalGenerated} nhận xét`,
          description: `Từng học sinh lớp ${selectedClass.className} đã có nhận xét cá nhân hóa đúng diễn biến điểm thành phần.`,
        });
      } else if (totalGenerated > 0) {
        showToast({
          variant: 'warning',
          title: `Đã lưu ${totalGenerated}/${totalEligible} nhận xét`,
          description: `Một vài nhóm học sinh chưa hoàn tất (${lastErrorMessage}). Thầy/cô bấm lại nút "AI viết nhận xét học sinh chưa có" để bổ sung phần còn lại nhé.`,
        });
      } else {
        showToast({
          variant: 'error',
          title: 'Chưa thể viết nhận xét hàng loạt',
          description: lastErrorMessage || 'Vui lòng kiểm tra điểm thành phần.',
        });
      }
    } catch (err) {
      if (totalGenerated > 0) {
        showToast({
          variant: 'warning',
          title: `Đã lưu ${totalGenerated}/${totalEligible} nhận xét`,
          description:
            err instanceof Error
              ? `${err.message} Thầy/cô bấm lại để viết tiếp các học sinh còn thiếu.`
              : 'Thầy/cô bấm lại để viết tiếp các học sinh còn thiếu.',
        });
      } else {
        showToast({
          variant: 'error',
          title: 'Chưa thể viết nhận xét hàng loạt',
          description: err instanceof Error ? err.message : 'Vui lòng kiểm tra điểm thành phần.',
        });
      }
    } finally {
      setBatchProgress(null);
      setBatchGenerating(false);
    }
  };

  const handleTermChange = async (term: GradebookTerm) => {
    if (!selectedClass || selectedClass.term === term) return;
    try {
      await flushDirtyEdits(selectedClass);
      if (useFirestore) {
        const updatedStudents = await updateFirestoreGradebookClassTerm(
          selectedClass.id,
          user.id,
          term,
          studentsRef.current
        );
        setClasses((prev) =>
          prev.map((c) => (c.id === selectedClass.id ? { ...c, term } : c))
        );
        setStudents(updatedStudents);
        markSavedNow();
      } else {
        const res = await apiFetch<{ gradebookClass: SubjectGradebookClass }>(
          `/api/gradebook/classes/${selectedClass.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ term }),
          }
        );
        setClasses((prev) =>
          prev.map((c) => (c.id === selectedClass.id ? res.gradebookClass : c))
        );
        await loadStudents(selectedClass.id);
        markSavedNow();
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể đổi học kỳ',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    }
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClassName.trim()) return;
    try {
      if (selectedClass && dirtyIdsRef.current.size > 0) {
        await flushDirtyEdits(selectedClass);
      }
      let created: SubjectGradebookClass;
      if (useFirestore) {
        created = await createFirestoreGradebookClass({
          className: newClassName.trim(),
          subjectName: newSubjectName.trim() || 'Toán',
          schoolYear: newSchoolYear.trim() || '2025-2026',
          term: newTerm,
          teacherId: user.id,
          teacherName: user.name,
        });
      } else {
        const res = await apiFetch<{ gradebookClass: SubjectGradebookClass }>(
          '/api/gradebook/classes',
          {
            method: 'POST',
            body: JSON.stringify({
              className: newClassName.trim(),
              subjectName: newSubjectName.trim() || 'Toán',
              schoolYear: newSchoolYear.trim() || '2025-2026',
              term: newTerm,
            }),
          }
        );
        created = res.gradebookClass;
      }
      setClasses((prev) => [...prev, created]);
      setSelectedClassId(created.id);
      setShowNewClassModal(false);
      setNewClassName('');
      markSavedNow();
      showToast({
        variant: 'success',
        title: `Đã tạo & lưu sổ điểm lớp ${created.className}`,
        description: 'Thầy/cô có thể thêm học sinh, dán từ Excel hoặc nhập file .xlsx ngay.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể tạo lớp mới',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    }
  };

  const handleConfirmDeleteClass = async () => {
    if (!classPendingDelete || deletingClass) return;
    const target = classPendingDelete;
    setDeletingClass(true);
    try {
      Object.values(debounceTimersRef.current).forEach((t) => window.clearTimeout(t));
      debounceTimersRef.current = {};
      dirtyIdsRef.current.clear();

      if (useFirestore) {
        await deleteFirestoreGradebookClass(target.id, user.id);
      } else {
        await apiFetch(`/api/gradebook/classes/${target.id}`, { method: 'DELETE' });
      }

      const remaining = classes.filter((c) => c.id !== target.id);
      setClasses(remaining);
      if (selectedClassId === target.id) {
        setSelectedClassId(remaining[0]?.id ?? '');
        setStudents([]);
        setScoreDrafts({});
      }
      setClassPendingDelete(null);
      markSavedNow();
      showToast({
        variant: 'success',
        title: `Đã xóa sổ điểm lớp ${target.className}`,
        description:
          remaining.length > 0
            ? `Đang chuyển sang lớp ${remaining[0].className}.`
            : 'Thầy/cô có thể bấm "Thêm lớp dạy" để tạo sổ điểm mới bất kỳ lúc nào.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể xóa lớp',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setDeletingClass(false);
    }
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !addName.trim()) return;
    setSaveStatus('saving');
    try {
      let created: SubjectGradebookStudent;
      if (useFirestore) {
        const list = await batchCreateFirestoreGradebookStudents(
          selectedClass.id,
          user.id,
          selectedClass.term,
          [{ studentCode: addCode.trim(), fullName: addName.trim() }]
        );
        created = list[0];
      } else {
        const res = await apiFetch<{ student: SubjectGradebookStudent }>(
          `/api/gradebook/classes/${selectedClass.id}/students`,
          {
            method: 'POST',
            body: JSON.stringify({
              studentCode: addCode.trim(),
              fullName: addName.trim(),
              classMeta: selectedClass,
            }),
          }
        );
        created = res.student;
      }
      if (created) {
        setStudents((prev) => [...prev, created]);
      }
      setAddCode('');
      setAddName('');
      setShowAddStudent(false);
      markSavedNow();
      showToast({
        variant: 'success',
        title: `Đã thêm & tự động lưu học sinh ${created?.fullName || ''}`,
        description: `Thầy/cô có thể nhập điểm cho em ${created?.fullName || ''} ngay trên bảng điểm.`,
      });
    } catch (err) {
      setSaveStatus('error');
      showToast({
        variant: 'error',
        title: 'Không thể thêm học sinh',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    }
  };

  const handleDeleteStudent = async (id: string) => {
    if (!selectedClass) return;
    if (debounceTimersRef.current[id]) {
      window.clearTimeout(debounceTimersRef.current[id]);
      delete debounceTimersRef.current[id];
    }
    dirtyIdsRef.current.delete(id);
    setSaveStatus('saving');
    try {
      if (useFirestore) {
        await deleteFirestoreGradebookStudent(selectedClass.id, id);
      } else {
        await apiFetch(`/api/gradebook/students/${id}`, { method: 'DELETE' });
      }
      setStudents((prev) => prev.filter((s) => s.id !== id));
      markSavedNow();
    } catch (err) {
      setSaveStatus('error');
      showToast({
        variant: 'error',
        title: 'Không thể xóa học sinh',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    }
  };

  const commitImportedRows = async (
    rowsToImport: Array<Partial<SubjectGradebookStudent>>,
    replaceExisting: boolean,
    sourceLabel: string
  ) => {
    if (!selectedClass || rowsToImport.length === 0) return;
    setApplyingImport(true);
    setSaveStatus('saving');
    try {
      let savedStudents: SubjectGradebookStudent[];
      if (useFirestore) {
        savedStudents = replaceExisting
          ? await batchReplaceFirestoreGradebookStudents(
              selectedClass.id,
              user.id,
              selectedClass.term,
              rowsToImport
            )
          : await batchCreateFirestoreGradebookStudents(
              selectedClass.id,
              user.id,
              selectedClass.term,
              rowsToImport
            );
      } else {
        const saved = await apiFetch<{ addedCount: number; students: SubjectGradebookStudent[] }>(
          `/api/gradebook/classes/${selectedClass.id}/students/batch`,
          {
            method: 'POST',
            body: JSON.stringify({
              students: rowsToImport,
              replaceExisting,
              classMeta: selectedClass,
            }),
          }
        );
        savedStudents = saved.students;
      }

      if (replaceExisting) {
        dirtyIdsRef.current.clear();
        setScoreDrafts({});
        setStudents(savedStudents);
      } else {
        setStudents((prev) => [...prev, ...savedStudents]);
      }
      setPendingImport(null);
      markSavedNow();
      showToast({
        variant: 'success',
        title: replaceExisting
          ? `Đã cập nhật đủ ${savedStudents.length} học sinh (${sourceLabel})`
          : `Đã nhập & tự động lưu ${savedStudents.length} học sinh (${sourceLabel})`,
        description:
          'Danh sách đầy đủ Họ và tên kèm điểm đã được lưu an toàn lên đám mây.',
      });
    } catch (err) {
      setSaveStatus('error');
      showToast({
        variant: 'error',
        title: 'Lỗi lưu danh sách học sinh',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setApplyingImport(false);
    }
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedClass) return;
    setImportingExcel(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          resolve(result.split(',')[1] || '');
        };
        reader.onerror = () => reject(new Error('Không thể đọc tệp Excel.'));
        reader.readAsDataURL(file);
      });

      const parsed = await apiFetch<{ rows: Array<Partial<SubjectGradebookStudent>> }>(
        '/api/gradebook/parse-excel',
        {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, contentBase64: base64 }),
        }
      );

      if (studentsRef.current.length > 0) {
        setPendingImport({ sourceLabel: 'từ Excel', rows: parsed.rows });
      } else {
        await commitImportedRows(parsed.rows, false, 'từ Excel');
      }
    } catch (err) {
      setSaveStatus('error');
      showToast({
        variant: 'error',
        title: 'Lỗi nhập tệp Excel',
        description: err instanceof Error ? err.message : 'Vui lòng kiểm tra định dạng .xlsx.',
      });
    } finally {
      setImportingExcel(false);
    }
  };

  const handlePasteImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !pasteText.trim()) return;
    const rawLines = pasteText
      .split(/\r?\n/)
      .map((l) => l.replace(/\r/g, ''))
      .filter((l) => l.trim().length > 0);

    const matrix = rawLines.map((line) => line.split('\t').map((c) => c.trim()));
    if (matrix.length === 0) return;

    // Detect optional leading STT column (1, 2, 3...)
    const sttLikeCount = matrix.filter((cols) => cols.length >= 2 && /^\d{1,3}$/.test(cols[0])).length;
    const hasLeadingStt = sttLikeCount >= Math.max(1, Math.ceil(matrix.length * 0.5));
    const nameColIdx = hasLeadingStt ? 1 : 0;

    // Detect whether name is split across [Họ và tên đệm | Tên]
    const splitNameLikeCount = matrix.filter((cols) => {
      const nextVal = cols[nameColIdx + 1] ?? '';
      return (
        cols.length > nameColIdx + 1 &&
        nextVal.length > 0 &&
        parseScoreField(nextVal) === null &&
        /[a-zA-ZÀ-ỹ]/.test(nextVal)
      );
    }).length;
    const hasSplitNameCols = splitNameLikeCount >= Math.max(1, Math.ceil(matrix.length * 0.5));
    const scoreStartIdx = nameColIdx + (hasSplitNameCols ? 2 : 1);

    const parsedRows: Array<Partial<SubjectGradebookStudent>> = [];
    for (const cols of matrix) {
      const firstCellNorm = normalizeTextKey(cols[0] ?? '');
      const secondCellNorm = normalizeTextKey(cols[1] ?? '');
      if (firstCellNorm.startsWith('thongke') || secondCellNorm.startsWith('thongke')) {
        if (parsedRows.length > 0) break;
        continue;
      }

      const part1 = cols[nameColIdx] ?? '';
      const part2 = hasSplitNameCols ? cols[nameColIdx + 1] ?? '' : '';
      const fullName = `${part1} ${part2}`.replace(/\s+/g, ' ').trim();
      if (!fullName || fullName.length < 2) continue;

      const normCheck = normalizeTextKey(fullName);
      if (
        normCheck.includes('hovaten') ||
        normCheck === 'hoten' ||
        normCheck.includes('hodem') ||
        isVnEduStatsOrFooterRow(fullName)
      ) {
        continue;
      }

      parsedRows.push({
        fullName,
        tx1: parseScoreField(cols[scoreStartIdx] ?? ''),
        tx2: parseScoreField(cols[scoreStartIdx + 1] ?? ''),
        tx3: parseScoreField(cols[scoreStartIdx + 2] ?? ''),
        tx4: parseScoreField(cols[scoreStartIdx + 3] ?? ''),
        tx5: parseScoreField(cols[scoreStartIdx + 4] ?? ''),
        gk: parseScoreField(cols[scoreStartIdx + 5] ?? ''),
        ck: parseScoreField(cols[scoreStartIdx + 6] ?? ''),
        hk1Avg: parseScoreField(cols[scoreStartIdx + 7] ?? ''),
      });
    }

    if (parsedRows.length === 0) return;
    setPasteText('');
    setShowPasteModal(false);

    if (studentsRef.current.length > 0) {
      setPendingImport({ sourceLabel: 'dán từ Excel', rows: parsedRows });
    } else {
      await commitImportedRows(parsedRows, false, 'dán từ Excel');
    }
  };

  const handleSaveEditedName = async (st: SubjectGradebookStudent) => {
    const clean = editingNameValue.replace(/\s+/g, ' ').trim();
    setEditingNameId(null);
    if (!selectedClass || !clean || clean === st.fullName) return;
    const updatedLocal: SubjectGradebookStudent = { ...st, fullName: clean };
    setStudents((prev) => prev.map((item) => (item.id === st.id ? updatedLocal : item)));
    setSaveStatus('saving');
    try {
      const saved = await persistSingleStudent(selectedClass, updatedLocal);
      setStudents((prev) => prev.map((item) => (item.id === st.id ? saved : item)));
      markSavedNow();
    } catch (err) {
      setSaveStatus('error');
      showToast({
        variant: 'error',
        title: 'Không thể cập nhật tên học sinh',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    }
  };

  const handleExportExcel = async () => {
    if (!selectedClass) return;
    setExporting(true);
    try {
      await flushDirtyEdits(selectedClass);
      await downloadBinaryFile(
        `/api/gradebook/classes/${selectedClass.id}/export-excel`,
        `SoDiem-GVBM-${selectedClass.className}-${selectedClass.term}.xlsx`,
        {
          method: 'POST',
          body: JSON.stringify({
            classMeta: selectedClass,
            students: studentsRef.current,
          }),
        }
      );
      showToast({
        variant: 'success',
        title: 'Đã xuất file Excel Sổ Điểm GVBM',
        description: 'File gồm đầy đủ 5 cột TX (TX1–TX5), GK, CK, ĐTB Thông tư 22 và cột Nhận xét AI khớp vnEdu.vn.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Lỗi xuất Excel',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleCopyOne = (st: SubjectGradebookStudent) => {
    if (!st.aiComment.trim()) return;
    navigator.clipboard.writeText(st.aiComment.trim());
    setCopiedId(st.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleCopyAllComments = () => {
    const lines = students.map((s) => s.aiComment.trim() || '');
    navigator.clipboard.writeText(lines.join('\n'));
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 2000);
    showToast({
      variant: 'success',
      title: 'Đã chép toàn bộ cột Nhận xét',
      description: 'Thầy/cô chỉ cần bấm Ctrl+V vào ô đầu tiên của cột Nhận xét trên Excel / vnEdu!',
    });
  };

  const detectedStatsRows = useMemo(
    () => students.filter((s) => isVnEduStatsOrFooterRow(s.fullName, s.studentCode)),
    [students]
  );

  const handleCleanDetectedStatsRows = async () => {
    if (!selectedClass || detectedStatsRows.length === 0 || cleaningStatsRows) return;
    setCleaningStatsRows(true);
    setSaveStatus('saving');
    try {
      const targetIds = detectedStatsRows.map((s) => s.id);
      if (useFirestore) {
        await batchDeleteFirestoreGradebookStudents(selectedClass.id, targetIds);
      } else {
        await Promise.all(
          targetIds.map((id) => apiFetch(`/api/gradebook/students/${id}`, { method: 'DELETE' }))
        );
      }
      const removeSet = new Set(targetIds);
      setStudents((prev) => prev.filter((s) => !removeSet.has(s.id)));
      markSavedNow();
      showToast({
        variant: 'success',
        title: `Đã dọn sạch ${targetIds.length} dòng thống kê`,
        description: 'Bảng điểm chỉ giữ lại danh sách học sinh thực tế.',
      });
    } catch (err) {
      setSaveStatus('error');
      showToast({
        variant: 'error',
        title: 'Chưa thể xóa các dòng thống kê',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setCleaningStatsRows(false);
    }
  };

  const stats = useMemo(() => {
    const term = selectedClass?.term ?? 'HK2';
    let complete = 0;
    let commented = 0;
    let tot = 0;
    let kha = 0;
    let dat = 0;
    let chuaDat = 0;
    const validStudents = students.filter((s) => !isVnEduStatsOrFooterRow(s.fullName, s.studentCode));
    validStudents.forEach((s) => {
      const m = calcLocalMetrics(s, term);
      if (m.isComplete) complete += 1;
      if (s.aiComment.trim()) commented += 1;
      if (m.rating === 'Tốt') tot += 1;
      else if (m.rating === 'Khá') kha += 1;
      else if (m.rating === 'Đạt') dat += 1;
      else if (m.rating === 'Chưa đạt') chuaDat += 1;
    });
    const ratedCount = tot + kha + dat + chuaDat;
    return {
      studentCount: validStudents.length,
      complete,
      commented,
      tot,
      kha,
      dat,
      chuaDat,
      ratedCount,
    };
  }, [students, selectedClass]);

  const isYearMode = selectedClass?.term === 'CN';

  return (
    <div className="space-y-5">
      {/* Header & Class / Term Switcher */}
      <section className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                Sổ Điểm GVBM &amp; AI Tự Viết Nhận Xét
              </h1>
              {/* Auto-Save Status Indicator */}
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                  saveStatus === 'saving'
                    ? 'border-blue-200 bg-blue-50 text-blue-700'
                    : saveStatus === 'error'
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : saveStatus === 'dirty'
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                }`}
              >
                {saveStatus === 'saving' ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Đang tự động lưu...
                  </>
                ) : saveStatus === 'error' ? (
                  <>
                    <AlertCircle className="h-3 w-3" />
                    Chưa lưu — bấm Lưu ngay
                  </>
                ) : saveStatus === 'dirty' ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Đang đồng bộ thay đổi...
                  </>
                ) : (
                  <>
                    <CloudCheck className="h-3.5 w-3.5" />
                    {lastSavedAt
                      ? `Tự động lưu · Đã lưu lúc ${lastSavedAt}`
                      : 'Tự động lưu mọi thay đổi'}
                  </>
                )}
              </span>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-slate-600">
              Danh sách tải từ Excel và điểm thành phần (ít nhất 1 điểm TX + GK + CK{isYearMode ? ' + ĐTB HK1' : ''}) đều được <strong>tự động lưu</strong> ngay lập tức — AI tự tính ĐTB chuẩn Thông tư 22 và viết nhận xét cá nhân hóa.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNewClassModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100 transition-colors"
            >
              <Plus className="h-4 w-4" />
              Thêm lớp dạy
            </button>
            <button
              type="button"
              disabled={!selectedClass || deletingClass}
              onClick={() => selectedClass && setClassPendingDelete(selectedClass)}
              title={selectedClass ? `Xóa sổ điểm lớp ${selectedClass.className}` : 'Chưa chọn lớp'}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-45 transition-colors"
            >
              <Trash2 className="h-4 w-4" />
              Xóa lớp
            </button>
            <button
              type="button"
              disabled={!selectedClass || savingAll}
              onClick={handleSaveAllNow}
              title="Lưu ngay toàn bộ danh sách và điểm đã nhập"
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-600 bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors shadow-xs"
            >
              {savingAll ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Lưu ngay
            </button>
            <button
              type="button"
              onClick={handleCopyAllComments}
              disabled={students.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 disabled:opacity-45 transition-colors"
              title="Sao chép cả cột nhận xét để dán 1 phát vào Excel hoặc vnEdu"
            >
              {copiedAll ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
              {copiedAll ? 'Đã chép cột nhận xét' : 'Chép cả cột nhận xét'}
            </button>
            <button
              type="button"
              disabled={exporting || !selectedClass}
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
            >
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Xuất Excel (.xlsx)
            </button>
          </div>
        </div>

        {/* Class tabs + Term switcher + AI Settings */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {classes.map((cls) => (
              <button
                key={cls.id}
                type="button"
                onClick={() => handleSelectClassTab(cls.id)}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-bold border transition-colors ${
                  cls.id === selectedClassId
                    ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300'
                }`}
              >
                Lớp {cls.className} · {cls.subjectName}
              </button>
            ))}
          </div>

          {selectedClass && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
                {TERM_OPTIONS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleTermChange(t.id)}
                    className={`rounded-lg px-3 py-1 text-xs font-bold transition-colors ${
                      selectedClass.term === t.id
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* AI Control Bar */}
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs font-bold text-indigo-950">
              <input
                type="checkbox"
                checked={autoAiOnComplete}
                onChange={(e) => setAutoAiOnComplete(e.target.checked)}
                className="h-4 w-4 rounded border-indigo-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Tự động gọi AI viết nhận xét ngay khi nhập đủ điểm thành phần</span>
            </label>

            <select
              value={commentStyle}
              onChange={(e) => setCommentStyle(e.target.value as GradebookCommentStyle)}
              className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
            >
              {STYLE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  Văn phong: {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={batchGenerating || !selectedClass}
              onClick={() => handleBatchAiComments(false)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:brightness-110 disabled:opacity-50 transition-all"
            >
              {batchGenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              )}
              {batchGenerating && batchProgress
                ? `Đang viết nhận xét ${batchProgress.done}/${batchProgress.total}...`
                : 'AI viết nhận xét học sinh chưa có'}
            </button>
            <button
              type="button"
              disabled={batchGenerating || !selectedClass}
              onClick={() => handleBatchAiComments(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 transition-colors"
              title="Viết lại toàn bộ nhận xét cho tất cả học sinh đủ điểm theo văn phong đang chọn"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Viết lại cả lớp
            </button>
          </div>
        </div>

        {/* Summary KPI Strip & Quick Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 tabular-nums">
            <span>
              Sĩ số: <strong className="text-slate-900">{stats.studentCount}</strong>
            </span>
            <span>·</span>
            <span>
              Đủ điểm: <strong className="text-blue-700">{stats.complete}/{stats.studentCount}</strong>
            </span>
            <span>·</span>
            <span>
              Đã có nhận xét: <strong className="text-emerald-700">{stats.commented}</strong>
            </span>
            <span>·</span>
            {(() => {
              const pct = (count: number) =>
                stats.ratedCount > 0 ? ` (${((count / stats.ratedCount) * 100).toFixed(1)}%)` : '';
              return (
                <>
                  <span className="text-emerald-700 font-semibold">
                    Tốt: {stats.tot}
                    {pct(stats.tot)}
                  </span>
                  <span className="text-blue-700 font-semibold">
                    Khá: {stats.kha}
                    {pct(stats.kha)}
                  </span>
                  <span className="text-amber-700 font-semibold">
                    Đạt: {stats.dat}
                    {pct(stats.dat)}
                  </span>
                  <span className="text-rose-700 font-semibold">
                    Chưa đạt: {stats.chuaDat}
                    {pct(stats.chuaDat)}
                  </span>
                </>
              );
            })()}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx"
              onChange={handleExcelUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={importingExcel || !selectedClass}
              onClick={() => excelInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors"
            >
              {importingExcel ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Nhập từ Excel (.xlsx)
            </button>
            <button
              type="button"
              disabled={!selectedClass}
              onClick={() => setShowPasteModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              Dán nhanh từ Excel
            </button>
            <button
              type="button"
              disabled={!selectedClass}
              onClick={() => setShowAddStudent(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm học sinh
            </button>
          </div>
        </div>
      </section>

      {detectedStatsRows.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-950 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Phát hiện {detectedStatsRows.length} dòng thống kê vnEdu</strong> bị nhập nhầm từ lần tải lên trước (như <em>THỐNG KÊ HỌC KỲ 1</em>, <em>Số học sinh đạt</em>...). Từ nay hệ thống tự động lọc bỏ khi tải Excel, thầy/cô bấm nút bên cạnh để xóa nhanh các dòng thừa này.
            </div>
          </div>
          <button
            type="button"
            disabled={cleaningStatsRows}
            onClick={handleCleanDetectedStatsRows}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-55 whitespace-nowrap shrink-0"
          >
            {cleaningStatsRows ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            Xóa {detectedStatsRows.length} dòng thống kê
          </button>
        </div>
      )}

      {/* Main Gradebook Spreadsheet Table */}
      <section className="rounded-2xl border border-blue-200 bg-white shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Đang tải sổ điểm...</div>
        ) : !selectedClass ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-sm font-semibold text-slate-800">
              Thầy/cô chưa có lớp sổ điểm nào.
            </div>
            <p className="text-xs text-slate-500">
              Bấm <strong>Thêm lớp dạy</strong> ở góc trên để tạo sổ điểm mới cho lớp mình phụ trách.
            </p>
            <button
              type="button"
              onClick={() => setShowNewClassModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              Thêm lớp dạy ngay
            </button>
          </div>
        ) : students.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-800">
              Lớp {selectedClass.className} chưa có học sinh nào.
            </div>
            <p className="text-xs text-slate-500">
              Thầy/cô có thể bấm <strong>Thêm học sinh</strong>, <strong>Dán nhanh từ Excel</strong> hoặc <strong>Nhập từ Excel (.xlsx)</strong> ở phía trên. Danh sách sẽ được tự động lưu ngay khi tải lên.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-2.5 text-center w-10">STT</th>
                  <th className="py-3 px-3 min-w-[180px]">Họ và tên học sinh</th>
                  <th className="py-3 px-1.5 text-center w-14">TX1</th>
                  <th className="py-3 px-1.5 text-center w-14">TX2</th>
                  <th className="py-3 px-1.5 text-center w-14">TX3</th>
                  <th className="py-3 px-1.5 text-center w-14">TX4</th>
                  <th className="py-3 px-1.5 text-center w-14">TX5</th>
                  <th className="py-3 px-1.5 text-center w-16 text-blue-700">GK (×2)</th>
                  <th className="py-3 px-1.5 text-center w-16 text-indigo-700">CK (×3)</th>
                  {isYearMode && (
                    <th className="py-3 px-1.5 text-center w-18 text-purple-700">ĐTB HK1</th>
                  )}
                  <th className="py-3 px-2 text-center w-20 bg-blue-50/70 text-blue-900">
                    {isYearMode ? 'ĐTB CN' : 'ĐTB Môn'}
                  </th>
                  <th className="py-3 px-2 text-center w-24">Mức TT22</th>
                  <th className="py-3 px-3 min-w-[330px]">Nhận xét GVBM (AI tự viết theo điểm)</th>
                  <th className="py-3 px-2 text-center w-12">Xóa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {students.map((st, idx) => {
                  const metrics = calcLocalMetrics(st, selectedClass.term);
                  const finalAvg = isYearMode ? metrics.yearAvg ?? metrics.termAvg : metrics.termAvg;
                  const isBusy = Boolean(generatingIds[st.id]);

                  const renderScoreInput = (
                    field: 'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5' | 'gk' | 'ck' | 'hk1Avg',
                    highlightClass = ''
                  ) => {
                    const draftKey = `${st.id}:${field}`;
                    const fieldVal = st[field];
                    const value =
                      draftKey in scoreDrafts
                        ? scoreDrafts[draftKey]
                        : fieldVal !== null && fieldVal !== undefined
                          ? String(fieldVal)
                          : '';
                    return (
                      <input
                        type="text"
                        inputMode="decimal"
                        value={value}
                        onChange={(e) => handleScoreChange(st.id, field, e.target.value)}
                        onBlur={() => handleScoreBlur(st.id, field)}
                        placeholder="–"
                        className={`w-13 rounded-lg border border-slate-200 px-1.5 py-1.5 text-center text-xs font-semibold tabular-nums text-slate-900 focus:border-blue-500 focus:bg-blue-50/30 focus:outline-none ${highlightClass}`}
                      />
                    );
                  };

                  return (
                    <tr key={st.id} className="hover:bg-slate-50/70 transition-colors align-top">
                      <td className="py-2.5 px-2.5 text-center text-slate-500 font-semibold tabular-nums pt-3.5">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 pt-3">
                        {editingNameId === st.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              autoFocus
                              value={editingNameValue}
                              onChange={(e) => setEditingNameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleSaveEditedName(st);
                                } else if (e.key === 'Escape') {
                                  setEditingNameId(null);
                                }
                              }}
                              onBlur={() => void handleSaveEditedName(st)}
                              className="w-full min-w-[150px] rounded-lg border border-blue-400 bg-white px-2 py-1 text-xs font-bold text-slate-900 focus:outline-none"
                            />
                          </div>
                        ) : (
                          <div className="group flex items-center gap-1.5">
                            <span className="font-bold text-slate-900">{st.fullName}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNameId(st.id);
                                setEditingNameValue(st.fullName);
                              }}
                              title="Sửa họ và tên học sinh"
                              className="opacity-50 group-hover:opacity-100 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-blue-700 transition-opacity"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                        {st.studentCode && (
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                            {st.studentCode}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-1 text-center">{renderScoreInput('tx1')}</td>
                      <td className="py-2.5 px-1 text-center">{renderScoreInput('tx2')}</td>
                      <td className="py-2.5 px-1 text-center">{renderScoreInput('tx3')}</td>
                      <td className="py-2.5 px-1 text-center">{renderScoreInput('tx4')}</td>
                      <td className="py-2.5 px-1 text-center">{renderScoreInput('tx5')}</td>
                      <td className="py-2.5 px-1 text-center">
                        {renderScoreInput('gk', 'border-blue-200 bg-blue-50/20')}
                      </td>
                      <td className="py-2.5 px-1 text-center">
                        {renderScoreInput('ck', 'border-indigo-200 bg-indigo-50/20')}
                      </td>
                      {isYearMode && (
                        <td className="py-2.5 px-1 text-center">
                          {renderScoreInput('hk1Avg', 'border-purple-200 bg-purple-50/20')}
                        </td>
                      )}
                      <td className="py-2.5 px-2 text-center bg-blue-50/35 pt-3.5">
                        {finalAvg !== null ? (
                          <span className="text-sm font-extrabold text-blue-900 tabular-nums">
                            {finalAvg.toFixed(1)}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Chưa đủ</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-center pt-3">
                        {metrics.rating ? (
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-bold ${RATING_BADGE[metrics.rating]}`}
                          >
                            {metrics.rating}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <div className="flex items-start gap-1.5">
                          <div className="relative flex-1">
                            <textarea
                              rows={2}
                              value={st.aiComment}
                              onChange={(e) => handleCommentEdit(st.id, e.target.value)}
                              onBlur={() => handleCommentBlur(st)}
                              placeholder={
                                metrics.isComplete
                                  ? 'Bấm nút cây đũa AI bên cạnh để viết nhận xét...'
                                  : `Nhập đủ ít nhất 1 TX + GK + CK${isYearMode ? ' + HK1' : ''} để AI tự viết nhận xét...`
                              }
                              className="w-full resize-y rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 leading-relaxed focus:border-blue-500 focus:outline-none"
                            />
                            {isBusy && (
                              <div className="absolute inset-0 flex items-center justify-center gap-1.5 rounded-lg bg-white/85 text-xs font-semibold text-blue-700">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                AI đang viết nhận xét...
                              </div>
                            )}
                          </div>
                          <div className="flex flex-col gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={!metrics.isComplete || isBusy}
                              onClick={() => triggerAiForStudent(selectedClass, st.id)}
                              title="AI viết / viết lại nhận xét cho học sinh này"
                              className="rounded-lg border border-indigo-200 bg-indigo-50 p-1.5 text-indigo-700 hover:bg-indigo-100 disabled:opacity-35 transition-colors"
                            >
                              <Wand2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={!st.aiComment.trim()}
                              onClick={() => handleCopyOne(st)}
                              title="Sao chép nhận xét này"
                              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-blue-300 hover:text-blue-700 disabled:opacity-35 transition-colors"
                            >
                              {copiedId === st.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-center pt-3">
                        <button
                          type="button"
                          onClick={() => handleDeleteStudent(st.id)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                          title="Xóa dòng học sinh này"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modal: Create new teaching class */}
      {showNewClassModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
          <form
            onSubmit={handleCreateClass}
            className="w-full max-w-md rounded-2xl border border-blue-200 bg-white p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Tạo sổ điểm lớp giảng dạy mới</h3>
              <button
                type="button"
                onClick={() => setShowNewClassModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tên lớp *</label>
                <input
                  type="text"
                  required
                  value={newClassName}
                  onChange={(e) => setNewClassName(e.target.value)}
                  placeholder="VD: 12A2"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Môn học</label>
                <input
                  type="text"
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="Toán"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Năm học</label>
                <input
                  type="text"
                  value={newSchoolYear}
                  onChange={(e) => setNewSchoolYear(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kỳ đánh giá</label>
                <select
                  value={newTerm}
                  onChange={(e) => setNewTerm(e.target.value as GradebookTerm)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  {TERM_OPTIONS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewClassModal(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                Tạo sổ điểm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add single student */}
      {showAddStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
          <form
            onSubmit={handleAddStudent}
            className="w-full max-w-md rounded-2xl border border-blue-200 bg-white p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Thêm học sinh vào lớp {selectedClass?.className}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddStudent(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Họ và tên học sinh *
                </label>
                <input
                  type="text"
                  required
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder="VD: Nguyễn Minh Anh"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mã học sinh (không bắt buộc)
                </label>
                <input
                  type="text"
                  value={addCode}
                  onChange={(e) => setAddCode(e.target.value)}
                  placeholder="VD: BL1205"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddStudent(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                Thêm học sinh
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Quick Paste from Excel / vnEdu */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
          <form
            onSubmit={handlePasteImport}
            className="w-full max-w-xl rounded-2xl border border-blue-200 bg-white p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Dán nhanh danh sách &amp; điểm từ Excel / vnEdu
              </h3>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Thầy/cô có thể bôi đen và copy trực tiếp từ Excel / vnEdu theo thứ tự cột:{' '}
              <strong>Họ tên [Tab] TX1 [Tab] TX2 [Tab] TX3 [Tab] TX4 [Tab] TX5 [Tab] GK [Tab] CK</strong> (hoặc chỉ dán riêng cột <strong>Họ tên</strong> mỗi dòng 1 em).
            </p>
            <textarea
              rows={7}
              required
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'Nguyễn Văn An\t8.5\t9.0\t8.0\t8.5\t9.0\t8.5\t9.0\nTrần Thị Bình\t7.0\t7.5\t8.0\t\t\t7.0\t8.0'}
              className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                Nhập vào sổ điểm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Replace vs Append when class already has students */}
      {pendingImport && selectedClass && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl border border-blue-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Xác nhận nhập {pendingImport.rows.length} học sinh ({pendingImport.sourceLabel})
              </h3>
              <button
                type="button"
                disabled={applyingImport}
                onClick={() => setPendingImport(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs">
              <div className="font-semibold text-slate-700">
                Xem trước họ tên đã ghép đủ (5 học sinh đầu):
              </div>
              <ul className="space-y-0.5 text-slate-800 font-medium">
                {pendingImport.rows.slice(0, 5).map((r, i) => (
                  <li key={i}>
                    {i + 1}. {r.fullName}
                  </li>
                ))}
                {pendingImport.rows.length > 5 && (
                  <li className="text-slate-500 italic">
                    ... và {pendingImport.rows.length - 5} học sinh khác
                  </li>
                )}
              </ul>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Lớp <strong>{selectedClass.className}</strong> hiện đang có{' '}
              <strong>{students.length} học sinh</strong>. Thầy/cô muốn thay thế toàn bộ danh sách cũ (khuyên dùng để xóa danh sách thiếu tên trước đó) hay thêm vào cuối?
            </p>

            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={applyingImport}
                onClick={() => setPendingImport(null)}
                className="rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={applyingImport}
                onClick={() =>
                  commitImportedRows(pendingImport.rows, false, pendingImport.sourceLabel)
                }
                className="rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-55"
              >
                Thêm vào cuối ({students.length + pendingImport.rows.length} HS)
              </button>
              <button
                type="button"
                disabled={applyingImport}
                onClick={() =>
                  commitImportedRows(pendingImport.rows, true, pendingImport.sourceLabel)
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-55"
              >
                {applyingImport && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Thay thế danh sách cũ ({pendingImport.rows.length} HS)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm delete teaching class */}
      {classPendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Xác nhận xóa lớp {classPendingDelete.className}
              </h3>
              <button
                type="button"
                disabled={deletingClass}
                onClick={() => setClassPendingDelete(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Thầy/cô có chắc chắn muốn xóa sổ điểm lớp{' '}
              <strong className="text-slate-900">
                {classPendingDelete.className} · {classPendingDelete.subjectName}
              </strong>{' '}
              ({classPendingDelete.schoolYear}) và toàn bộ điểm, nhận xét học sinh của lớp này không? Thao tác này không thể hoàn tác.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingClass}
                onClick={() => setClassPendingDelete(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingClass}
                onClick={handleConfirmDeleteClass}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-55"
              >
                {deletingClass ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Xóa lớp này
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

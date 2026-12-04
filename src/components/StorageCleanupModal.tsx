import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CheckSquare,
  Download,
  HardDrive,
  Loader2,
  Lock,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { auth } from '../lib/firebase.ts';
import {
  deleteFirestoreExam,
  deleteFirestoreMaterial,
  deleteFirestoreQuestion,
  listFirestoreExams,
  listFirestoreMaterials,
  listFirestoreQuestions,
} from '../lib/firestoreStore.ts';
import { useToast } from './ToastProvider.tsx';
import type { DigitalMaterial, Exam, Question, User } from '../types.ts';

export type CleanupScope = 'questions' | 'exams' | 'materials';
type AgeFilter = 'all' | '90d' | '180d' | '365d' | '730d';

interface StorageCleanupModalProps {
  isOpen: boolean;
  defaultScope: CleanupScope;
  user: User | null;
  questions?: Question[];
  exams?: (Exam & { questions?: Question[] })[];
  materials?: DigitalMaterial[];
  cloudQuestionIds?: Set<string>;
  cloudExamIds?: Set<string>;
  cloudMaterialIds?: Set<string>;
  onClose: () => void;
  onCleaned: () => Promise<void> | void;
  onOpenAuth: (mode: 'login' | 'register', role?: 'teacher' | 'student') => void;
}

interface NormalizedCleanupItem {
  id: string;
  scope: CleanupScope;
  title: string;
  subtitle: string;
  grade: string;
  groupTag: string;
  createdAt: string;
  ageDays: number;
  estimatedBytes: number;
  usageLabel: string;
  isUnusedOrSmall: boolean;
  isCloud: boolean;
  canDelete: boolean;
  raw: Question | Exam | DigitalMaterial;
}

const SPARK_FREE_BYTES = 1024 * 1024 * 1024; // 1 GiB

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function estimateJsonBytes(value: unknown): number {
  try {
    return new Blob([JSON.stringify(value)]).size;
  } catch {
    return 512;
  }
}

function computeAgeDays(isoDate: string): number {
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, Math.floor((Date.now() - ts) / 86400000));
}

function formatAgeLabel(ageDays: number, isoDate: string): string {
  const d = new Date(isoDate);
  const dateText = Number.isNaN(d.getTime())
    ? 'Không rõ ngày'
    : d.toLocaleDateString('vi-VN');
  if (ageDays >= 365) return `${dateText} · ${Math.floor(ageDays / 365)} năm trước`;
  if (ageDays >= 30) return `${dateText} · ${Math.floor(ageDays / 30)} tháng trước`;
  if (ageDays >= 1) return `${dateText} · ${ageDays} ngày trước`;
  return `${dateText} · Hôm nay`;
}

function stripLatexInline(text: string): string {
  return text.replace(/\$+/g, '').replace(/\s+/g, ' ').trim();
}

export const StorageCleanupModal: React.FC<StorageCleanupModalProps> = ({
  isOpen,
  defaultScope,
  user,
  questions: passedQuestions,
  exams: passedExams,
  materials: passedMaterials,
  cloudQuestionIds: passedCloudQIds,
  cloudExamIds: passedCloudExIds,
  cloudMaterialIds: passedCloudMatIds,
  onClose,
  onCleaned,
  onOpenAuth,
}) => {
  const [scope, setScope] = useState<CleanupScope>(defaultScope);
  const [ageFilter, setAgeFilter] = useState<AgeFilter>('all');
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [onlyUnused, setOnlyUnused] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [fetchedQuestions, setFetchedQuestions] = useState<Question[]>([]);
  const [fetchedExams, setFetchedExams] = useState<Exam[]>([]);
  const [fetchedMaterials, setFetchedMaterials] = useState<DigitalMaterial[]>([]);
  const [fetchedCloudQIds, setFetchedCloudQIds] = useState<Set<string>>(new Set());
  const [fetchedCloudExIds, setFetchedCloudExIds] = useState<Set<string>>(new Set());
  const [fetchedCloudMatIds, setFetchedCloudMatIds] = useState<Set<string>>(new Set());
  const [loadingExtra, setLoadingExtra] = useState(false);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<{ done: number; total: number } | null>(null);
  const [backedUpOnce, setBackedUpOnce] = useState(false);
  const [error, setError] = useState('');

  const { showToast } = useToast();

  useEffect(() => {
    if (!isOpen) return;
    setScope(defaultScope);
    setAgeFilter('all');
    setGradeFilter('all');
    setGroupFilter('all');
    setOnlyUnused(false);
    setSearchText('');
    setSelectedIds(new Set());
    setConfirmingDelete(false);
    setBackedUpOnce(false);
    setError('');
  }, [isOpen, defaultScope]);

  // Lazily fetch any scope data not supplied by the parent view
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const loadMissing = async () => {
      const needQ = !passedQuestions;
      const needEx = !passedExams;
      const needMat = !passedMaterials;
      if (!needQ && !needEx && !needMat) return;

      setLoadingExtra(true);
      try {
        const tasks: Promise<void>[] = [];

        if (needQ) {
          tasks.push(
            (async () => {
              const apiRes = await apiFetch<{ questions: Question[] }>('/api/questions');
              let list = [...apiRes.questions];
              const cIds = new Set<string>();
              if (auth.currentUser) {
                try {
                  const fsQ = await listFirestoreQuestions();
                  fsQ.forEach((q) => cIds.add(q.id));
                  list = [...fsQ, ...list.filter((q) => !cIds.has(q.id))];
                } catch {
                  // ignore
                }
              }
              if (!cancelled) {
                setFetchedQuestions(list);
                setFetchedCloudQIds(cIds);
              }
            })()
          );
        }

        if (needEx) {
          tasks.push(
            (async () => {
              const apiRes = await apiFetch<{ exams: Exam[] }>('/api/exams');
              let list = [...apiRes.exams];
              const cIds = new Set<string>();
              if (auth.currentUser) {
                try {
                  const fsEx = await listFirestoreExams();
                  fsEx.forEach((ex) => cIds.add(ex.id));
                  list = [...fsEx, ...list.filter((ex) => !cIds.has(ex.id))];
                } catch {
                  // ignore
                }
              }
              if (!cancelled) {
                setFetchedExams(list);
                setFetchedCloudExIds(cIds);
              }
            })()
          );
        }

        if (needMat) {
          tasks.push(
            (async () => {
              const apiRes = await apiFetch<{ materials: DigitalMaterial[] }>('/api/materials');
              let list = [...apiRes.materials];
              const cIds = new Set<string>();
              if (auth.currentUser) {
                try {
                  const fsMat = await listFirestoreMaterials(auth.currentUser.uid);
                  fsMat.forEach((m) => cIds.add(m.id));
                  list = [...fsMat, ...list.filter((m) => !cIds.has(m.id))];
                } catch {
                  // ignore
                }
              }
              if (!cancelled) {
                setFetchedMaterials(list);
                setFetchedCloudMatIds(cIds);
              }
            })()
          );
        }

        await Promise.all(tasks);
      } finally {
        if (!cancelled) setLoadingExtra(false);
      }
    };

    loadMissing();
    return () => {
      cancelled = true;
    };
  }, [isOpen, passedQuestions, passedExams, passedMaterials]);

  const activeQuestions = passedQuestions ?? fetchedQuestions;
  const activeExams = passedExams ?? fetchedExams;
  const activeMaterials = passedMaterials ?? fetchedMaterials;

  const cloudQIds = passedCloudQIds ?? fetchedCloudQIds;
  const cloudExIds = passedCloudExIds ?? fetchedCloudExIds;
  const cloudMatIds = passedCloudMatIds ?? fetchedCloudMatIds;

  const isTeacher = user?.role === 'teacher';
  const currentUid = auth.currentUser?.uid || user?.id;
  const isAdmin =
    auth.currentUser?.email === 'minhvu101@gmail.com' || user?.email === 'minhvu101@gmail.com';

  const referencedQuestionIds = useMemo(() => {
    const set = new Set<string>();
    for (const ex of activeExams) {
      for (const qid of ex.questionIds || []) {
        set.add(qid);
      }
    }
    return set;
  }, [activeExams]);

  const normalizedByScope = useMemo<Record<CleanupScope, NormalizedCleanupItem[]>>(() => {
    const qItems: NormalizedCleanupItem[] = activeQuestions.map((q) => {
      const isCloud = cloudQIds.has(q.id);
      const canDelete = isTeacher && (!isCloud || isAdmin || q.createdBy === currentUid);
      const isUnused = !referencedQuestionIds.has(q.id);
      const ageDays = computeAgeDays(q.createdAt);
      const groupTag = q.source?.trim() || 'Câu hỏi biên soạn';
      return {
        id: q.id,
        scope: 'questions',
        title: stripLatexInline(q.content).slice(0, 140) || q.topic,
        subtitle: `${q.chapter} · ${q.topic} · ${q.difficulty}`,
        grade: q.grade,
        groupTag,
        createdAt: q.createdAt,
        ageDays,
        estimatedBytes: estimateJsonBytes(q),
        usageLabel: isUnused ? 'Chưa nằm trong đề thi' : 'Đang dùng trong đề thi',
        isUnusedOrSmall: isUnused,
        isCloud,
        canDelete,
        raw: q,
      };
    });

    const exItems: NormalizedCleanupItem[] = activeExams.map((ex) => {
      const isCloud = cloudExIds.has(ex.id);
      const canDelete = isTeacher && (!isCloud || isAdmin || ex.createdBy === currentUid);
      const count = ex.questionIds?.length || 0;
      const isSmall = count <= 5;
      const ageDays = computeAgeDays(ex.createdAt);
      return {
        id: ex.id,
        scope: 'exams',
        title: ex.title,
        subtitle: `${count} câu hỏi · Thời lượng ${ex.durationMinutes} phút · ${ex.createdByName}`,
        grade: ex.grade,
        groupTag: count <= 5 ? 'Đề ngắn / nháp' : 'Đề hoàn chỉnh',
        createdAt: ex.createdAt,
        ageDays,
        estimatedBytes: estimateJsonBytes({ ...ex, questions: undefined }),
        usageLabel: isSmall ? `Đề ngắn (${count} câu)` : `${count} câu trắc nghiệm`,
        isUnusedOrSmall: isSmall,
        isCloud,
        canDelete,
        raw: ex,
      };
    });

    const matItems: NormalizedCleanupItem[] = activeMaterials.map((m) => {
      const isCloud = cloudMatIds.has(m.id);
      const canDelete = isTeacher && (!isCloud || isAdmin || m.authorId === currentUid);
      const completedCount = m.completedByStudentIds?.length || 0;
      const isUnused = completedCount === 0;
      const ageDays = computeAgeDays(m.createdAt);
      return {
        id: m.id,
        scope: 'materials',
        title: m.title,
        subtitle: `${m.chapter} · ${m.category} · ${m.authorName}`,
        grade: m.grade,
        groupTag: m.category,
        createdAt: m.createdAt,
        ageDays,
        estimatedBytes: estimateJsonBytes(m),
        usageLabel: isUnused ? '0 lượt học sinh mở học' : `${completedCount} học sinh đã học`,
        isUnusedOrSmall: isUnused,
        isCloud,
        canDelete,
        raw: m,
      };
    });

    // Oldest first by default so old items appear right at the top for cleanup!
    const sortByOldest = (a: NormalizedCleanupItem, b: NormalizedCleanupItem) =>
      b.ageDays - a.ageDays || a.createdAt.localeCompare(b.createdAt);

    return {
      questions: qItems.sort(sortByOldest),
      exams: exItems.sort(sortByOldest),
      materials: matItems.sort(sortByOldest),
    };
  }, [
    activeQuestions,
    activeExams,
    activeMaterials,
    cloudQIds,
    cloudExIds,
    cloudMatIds,
    isTeacher,
    isAdmin,
    currentUid,
    referencedQuestionIds,
  ]);

  const currentItems = normalizedByScope[scope];

  const availableGroups = useMemo(() => {
    const set = new Set<string>();
    for (const item of currentItems) {
      if (item.groupTag) set.add(item.groupTag);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [currentItems]);

  const filteredItems = useMemo(() => {
    const minDays =
      ageFilter === '90d'
        ? 90
        : ageFilter === '180d'
          ? 180
          : ageFilter === '365d'
            ? 365
            : ageFilter === '730d'
              ? 730
              : 0;
    const q = searchText.trim().toLowerCase();

    return currentItems.filter((item) => {
      if (minDays > 0 && item.ageDays < minDays) return false;
      if (gradeFilter !== 'all' && item.grade !== gradeFilter) return false;
      if (groupFilter !== 'all' && item.groupTag !== groupFilter) return false;
      if (onlyUnused && !item.isUnusedOrSmall) return false;
      if (q) {
        const hay = `${item.title} ${item.subtitle} ${item.groupTag}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [currentItems, ageFilter, gradeFilter, groupFilter, onlyUnused, searchText]);

  const storageStats = useMemo(() => {
    const allItems = [
      ...normalizedByScope.questions,
      ...normalizedByScope.exams,
      ...normalizedByScope.materials,
    ];
    const totalBytes = allItems.reduce((sum, item) => sum + item.estimatedBytes, 0);
    const scopeBytes = currentItems.reduce((sum, item) => sum + item.estimatedBytes, 0);
    const selectedItems = currentItems.filter((item) => selectedIds.has(item.id));
    const selectedBytes = selectedItems.reduce((sum, item) => sum + item.estimatedBytes, 0);
    const quotaPct = Math.min(100, (totalBytes / SPARK_FREE_BYTES) * 100);
    return {
      totalItems: allItems.length,
      totalBytes,
      scopeBytes,
      selectedCount: selectedItems.length,
      selectedBytes,
      quotaPct,
    };
  }, [normalizedByScope, currentItems, selectedIds]);

  const deletableFiltered = useMemo(
    () => filteredItems.filter((item) => item.canDelete),
    [filteredItems]
  );

  const allDeletableSelected =
    deletableFiltered.length > 0 &&
    deletableFiltered.every((item) => selectedIds.has(item.id));

  const switchScope = (nextScope: CleanupScope) => {
    setScope(nextScope);
    setGroupFilter('all');
    setSelectedIds(new Set());
    setConfirmingDelete(false);
    setError('');
  };

  const toggleSelectOne = (id: string) => {
    setConfirmingDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setConfirmingDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allDeletableSelected) {
        for (const item of deletableFiltered) next.delete(item.id);
      } else {
        for (const item of deletableFiltered) next.add(item.id);
      }
      return next;
    });
  };

  const handleDownloadBackup = () => {
    const itemsToExport =
      selectedIds.size > 0
        ? currentItems.filter((item) => selectedIds.has(item.id))
        : filteredItems;

    if (itemsToExport.length === 0) {
      setError('Không có mục nào trong bộ lọc hiện tại để sao lưu.');
      return;
    }

    const payload = {
      school: 'THPT Bình Long',
      exportedAt: new Date().toISOString(),
      scope,
      count: itemsToExport.length,
      estimatedBytes: itemsToExport.reduce((s, i) => s + i.estimatedBytes, 0),
      items: itemsToExport.map((i) => i.raw),
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `SaoLuu-${scope}-THPT-BinhLong-${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setBackedUpOnce(true);
    setError('');
    showToast({
      variant: 'info',
      title: 'Đã tải bản sao lưu dữ liệu',
      description: `Đã lưu ${itemsToExport.length} mục về máy tính dưới dạng tệp JSON để thầy lưu trữ lâu dài.`,
    });
  };

  const handleExecuteCleanup = async () => {
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return;
    }
    const targets = currentItems.filter((item) => selectedIds.has(item.id) && item.canDelete);
    if (targets.length === 0) {
      setError('Vui lòng chọn ít nhất 1 mục hợp lệ để xóa.');
      return;
    }

    setDeleting(true);
    setDeleteProgress({ done: 0, total: targets.length });
    setError('');

    try {
      const cloudTargets = targets.filter((t) => t.isCloud);
      const localTargets = targets.filter((t) => !t.isCloud);
      let done = 0;

      // 1. Delete Firestore items in chunks of 10
      const CHUNK = 10;
      for (let i = 0; i < cloudTargets.length; i += CHUNK) {
        const batch = cloudTargets.slice(i, i + CHUNK);
        await Promise.all(
          batch.map((item) => {
            if (scope === 'questions') return deleteFirestoreQuestion(item.id);
            if (scope === 'exams') return deleteFirestoreExam(item.id);
            return deleteFirestoreMaterial(item.id);
          })
        );
        done += batch.length;
        setDeleteProgress({ done, total: targets.length });
      }

      // 2. Batch-delete server-local items in 1 request
      if (localTargets.length > 0) {
        const localIds = localTargets.map((t) => t.id);
        const endpoint =
          scope === 'questions'
            ? '/api/questions/batch-delete'
            : scope === 'exams'
              ? '/api/exams/batch-delete'
              : '/api/materials/batch-delete';
        await apiFetch(endpoint, {
          method: 'POST',
          body: JSON.stringify({ ids: localIds }),
        });
        done += localTargets.length;
        setDeleteProgress({ done, total: targets.length });
      }

      const deletedIds = new Set(targets.map((t) => t.id));
      if (scope === 'questions' && fetchedQuestions.length > 0) {
        setFetchedQuestions((prev) => prev.filter((q) => !deletedIds.has(q.id)));
      }
      if (scope === 'exams' && fetchedExams.length > 0) {
        setFetchedExams((prev) => prev.filter((e) => !deletedIds.has(e.id)));
      }
      if (scope === 'materials' && fetchedMaterials.length > 0) {
        setFetchedMaterials((prev) => prev.filter((m) => !deletedIds.has(m.id)));
      }

      const freedSizeLabel = formatBytes(
        targets.reduce((sum, item) => sum + item.estimatedBytes, 0)
      );
      const scopeName =
        scope === 'questions' ? 'câu hỏi' : scope === 'exams' ? 'đề thi' : 'bài giảng / học liệu';

      setSelectedIds(new Set());
      setConfirmingDelete(false);
      await onCleaned();

      showToast({
        variant: 'success',
        title: 'Đã dọn dẹp dữ liệu cũ',
        description: `Đã xóa ${targets.length} ${scopeName} cũ và giải phóng khoảng ${freedSizeLabel} dung lượng lưu trữ.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi xóa dữ liệu cũ.');
    } finally {
      setDeleting(false);
      setDeleteProgress(null);
    }
  };

  if (!isOpen) return null;

  const unusedLabel =
    scope === 'questions'
      ? 'Chưa thuộc đề thi nào'
      : scope === 'exams'
        ? 'Đề ngắn / nháp (≤ 5 câu)'
        : 'Chưa có học sinh mở học (0 lượt)';

  const groupSelectLabel =
    scope === 'questions'
      ? 'Tất cả nguồn đề'
      : scope === 'exams'
        ? 'Tất cả trạng thái đề'
        : 'Tất cả loại học liệu';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-blue-200 bg-white shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Archive className="h-5 w-5 text-blue-600 shrink-0" />
              Quản Lý Dung Lượng & Dọn Dẹp Dữ Liệu Cũ
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Lọc theo thời gian lưu trữ, nguồn đề hoặc mức độ sử dụng · Tải bản sao lưu JSON trước khi xóa để giải phóng dung lượng an toàn.
            </p>
          </div>
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-50"
            aria-label="Đóng hộp thoại dọn dẹp"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Storage Quota Summary & Scope Switcher */}
        <div className="px-6 py-3.5 border-b border-slate-200 bg-white space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-[260px] flex-1">
              <div className="h-9 w-9 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
                <HardDrive className="h-4 w-4 text-blue-600" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="font-semibold text-slate-800">
                    Ước tính dữ liệu chữ hiện có ({storageStats.totalItems} mục)
                  </span>
                  <span className="font-mono tabular-nums font-bold text-blue-700">
                    {formatBytes(storageStats.totalBytes)} / 1.00 GB miễn phí
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/70">
                  <div
                    className="h-full bg-blue-600 transition-all duration-300"
                    style={{ width: `${Math.max(1.5, storageStats.quotaPct)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Scope Tabs */}
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200 shrink-0 overflow-x-auto">
              {(
                [
                  { id: 'questions', label: `Câu hỏi (${normalizedByScope.questions.length})` },
                  { id: 'exams', label: `Đề thi (${normalizedByScope.exams.length})` },
                  { id: 'materials', label: `Học liệu (${normalizedByScope.materials.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={deleting}
                  onClick={() => switchScope(t.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    scope === t.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {!isTeacher && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  Thầy/cô cần đăng nhập tài khoản <strong>Giáo viên</strong> để xóa dữ liệu cũ khỏi hệ thống.
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenAuth('login', 'teacher')}
                className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
              >
                Đăng nhập Giáo viên
              </button>
            </div>
          )}

          {/* Age Presets + Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 rounded-xl bg-slate-50 p-1 border border-slate-200 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'Tất cả thời gian' },
                  { id: '90d', label: 'Cũ > 3 tháng' },
                  { id: '180d', label: 'Cũ > 6 tháng' },
                  { id: '365d', label: 'Cũ > 1 năm' },
                  { id: '730d', label: 'Cũ > 2 năm' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setAgeFilter(preset.id);
                    setSelectedIds(new Set());
                    setConfirmingDelete(false);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    ageFilter === preset.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">Tất cả khối</option>
              <option value="12">Toán 12</option>
              <option value="11">Toán 11</option>
              <option value="10">Toán 10</option>
            </select>

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="max-w-[220px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">{groupSelectLabel}</option>
              {availableGroups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyUnused}
                onChange={(e) => setOnlyUnused(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>{unusedLabel}</span>
            </label>

            <div className="relative flex-1 min-w-[180px]">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Tìm tên đề, chuyên đề, nguồn..."
                className="w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Select-all strip */}
        <div className="px-6 py-2.5 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={deletableFiltered.length === 0 || deleting}
              onClick={toggleSelectAllFiltered}
              className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:text-blue-800 disabled:opacity-40"
            >
              {allDeletableSelected ? (
                <CheckSquare className="h-4 w-4" />
              ) : (
                <Square className="h-4 w-4" />
              )}
              {allDeletableSelected
                ? `Bỏ chọn tất cả (${deletableFiltered.length})`
                : `Chọn tất cả mục đang lọc (${deletableFiltered.length})`}
            </button>
            <span className="text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="text-slate-600 tabular-nums">
              Hiển thị {filteredItems.length} / {currentItems.length} mục (sắp xếp cũ nhất lên đầu)
            </span>
          </div>

          <div className="text-slate-600 tabular-nums">
            Dung lượng mục đang xem:{' '}
            <strong className="text-slate-900">
              {formatBytes(filteredItems.reduce((s, i) => s + i.estimatedBytes, 0))}
            </strong>
          </div>
        </div>

        {/* Items List */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2 bg-slate-50/30">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          {loadingExtra ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
              <span>Đang tải danh sách dữ liệu...</span>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white py-12 px-6 text-center text-sm text-slate-500">
              Không tìm thấy mục nào khớp điều kiện lọc (gợi ý: chọn &quot;Tất cả thời gian&quot; hoặc bỏ bớt bộ lọc).
            </div>
          ) : (
            filteredItems.map((item) => {
              const checked = selectedIds.has(item.id);
              return (
                <div
                  key={`${item.scope}-${item.id}`}
                  onClick={() => item.canDelete && !deleting && toggleSelectOne(item.id)}
                  className={`rounded-xl border px-4 py-3 transition-colors flex items-start gap-3 ${
                    !item.canDelete
                      ? 'border-slate-200 bg-slate-50/70 opacity-75 cursor-not-allowed'
                      : checked
                        ? 'border-blue-400 bg-blue-50/60 cursor-pointer'
                        : 'border-slate-200 bg-white hover:border-blue-300 cursor-pointer'
                  }`}
                >
                  <div className="pt-0.5 shrink-0">
                    {!item.canDelete ? (
                      <Lock className="h-4 w-4 text-slate-400" />
                    ) : checked ? (
                      <CheckSquare className="h-4 w-4 text-blue-600" />
                    ) : (
                      <Square className="h-4 w-4 text-slate-400" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {item.title}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span className="font-medium text-blue-700">Toán {item.grade}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.groupTag}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.usageLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatAgeLabel(item.ageDays, item.createdAt)}
                      </span>
                      {!item.canDelete && isTeacher && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 font-medium">Thuộc GV khác</span>
                        </>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                      {item.subtitle}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-xs font-mono tabular-nums font-semibold text-slate-700">
                      {formatBytes(item.estimatedBytes)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {item.isCloud ? 'Đám mây' : 'Máy chủ'}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600 tabular-nums">
            {deleteProgress ? (
              <span className="font-semibold text-blue-700 inline-flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Đang dọn dẹp {deleteProgress.done}/{deleteProgress.total} mục...
              </span>
            ) : storageStats.selectedCount > 0 ? (
              <span>
                Đã chọn <strong className="text-rose-700">{storageStats.selectedCount}</strong> mục ·
                Sẽ giải phóng{' '}
                <strong className="text-blue-700">
                  {formatBytes(storageStats.selectedBytes)}
                </strong>
              </span>
            ) : (
              <span>Chọn các đề/tài liệu cũ hoặc bấm Sao lưu để xuất về máy trước khi dọn.</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={deleting || filteredItems.length === 0}
              onClick={handleDownloadBackup}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {backedUpOnce ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {storageStats.selectedCount > 0
                ? `Sao lưu ${storageStats.selectedCount} mục (.json)`
                : `Sao lưu bộ lọc (.json)`}
            </button>

            {!confirmingDelete ? (
              <button
                type="button"
                disabled={deleting || storageStats.selectedCount === 0 || !isTeacher}
                onClick={() => setConfirmingDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-4 w-4" />
                Xóa đã chọn ({storageStats.selectedCount})
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5">
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                <span className="text-xs font-semibold text-rose-900">
                  Xóa vĩnh viễn {storageStats.selectedCount} mục?
                </span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmingDelete(false)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleExecuteCleanup}
                  className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {deleting ? 'Đang xóa...' : 'Xác nhận xóa'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

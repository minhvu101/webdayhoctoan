import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Edit3,
  Eye,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ScanLine,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile } from '../lib/api.ts';
import {
  OMR_SCORING_PRESETS,
  OMR_TEMPLATES,
  computeAnswerKeyMaxScore,
  createEmptyAnswerKey,
  createEmptyTfAnswer,
  formatOmrScore,
  gradeOmrSheet,
  normalizeOmrExamCode,
  parseBulkPart1Key,
  parseBulkPart2Key,
  parseBulkPart3Key,
  roundOmrScore,
  type OmrAnswerKey,
  type OmrExam,
  type OmrExamWithStats,
  type OmrMcqChoice,
  type OmrScanResult,
  type OmrScoringConfig,
  type OmrTemplateId,
  type OmrTfAnswer,
  type OmrTfChoice,
} from '../lib/omrTypes.ts';
import type { TeacherClassItem } from '../lib/teacherClasses.ts';
import { useToast } from './ToastProvider.tsx';
import type { GradeLevel, User } from '../types.ts';

interface OmrGradingViewProps {
  user: User | null;
  classesByGrade?: Record<GradeLevel, TeacherClassItem[]>;
}

type StudioMode = 'list' | 'editor' | 'workspace';

async function compressSheetImage(file: File): Promise<{ base64: string; mimeType: string; dataUrl: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Không đọc được ảnh "${file.name}".`));
      el.src = objectUrl;
    });

    const maxSide = 1600;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxSide || height > maxSide) {
      const scale = maxSide / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ nén ảnh.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    if (dataUrl.length > 4_000_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    }
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
    return { base64, mimeType: 'image/jpeg', dataUrl };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const OmrGradingView: React.FC<OmrGradingViewProps> = ({ user, classesByGrade }) => {
  const { showToast } = useToast();
  const isTeacher = user?.role === 'teacher';

  const [mode, setMode] = useState<StudioMode>('list');
  const [exams, setExams] = useState<OmrExamWithStats[]>([]);
  const [loadingExams, setLoadingExams] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Template lightbox
  const [lightboxTpl, setLightboxTpl] = useState<OmrTemplateId | null>(null);

  // Exam editor state
  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftGrade, setDraftGrade] = useState<GradeLevel>('10');
  const [draftClass, setDraftClass] = useState('');
  const [draftTemplateId, setDraftTemplateId] = useState<OmrTemplateId>('bw_10_11');
  const [draftScoring, setDraftScoring] = useState<OmrScoringConfig>(
    OMR_TEMPLATES.bw_10_11.defaultScoring
  );
  const [draftKeys, setDraftKeys] = useState<OmrAnswerKey[]>([
    createEmptyAnswerKey('bw_10_11', '101'),
  ]);
  const [activeKeyIdx, setActiveKeyIdx] = useState(0);
  const [newCodeInput, setNewCodeInput] = useState('');
  const [savingExam, setSavingExam] = useState(false);
  const [showBulkPaste, setShowBulkPaste] = useState(false);
  const [bulkP1, setBulkP1] = useState('');
  const [bulkP2, setBulkP2] = useState('');
  const [bulkP3, setBulkP3] = useState('');

  // Active exam workspace (scan + results + review)
  const [activeExam, setActiveExam] = useState<OmrExam | null>(null);
  const [results, setResults] = useState<OmrScanResult[]>([]);
  const [loadingResults, setLoadingResults] = useState(false);
  const [examCodeOverride, setExamCodeOverride] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ current: number; total: number; fileName: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [searchResult, setSearchResult] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'sbd' | 'score_desc' | 'score_asc'>('recent');

  // Session-only preview images for side-by-side verification (keeps Supabase super lightweight)
  const [sessionPreviews, setSessionPreviews] = useState<Record<string, string>>({});

  // Review / manual override state
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<OmrScanResult | null>(null);
  const [savingReview, setSavingReview] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const classSuggestions = useMemo(() => {
    if (!classesByGrade) return [];
    const list = classesByGrade[draftGrade] || [];
    return list.map((c) => c.name);
  }, [classesByGrade, draftGrade]);

  const loadExams = useCallback(async () => {
    if (!isTeacher) return;
    setLoadingExams(true);
    setLoadError('');
    try {
      const res = await apiFetch<{ exams: OmrExamWithStats[] }>('/api/omr/exams');
      setExams(Array.isArray(res.exams) ? res.exams : []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Không tải được danh sách đề chấm phiếu.');
    } finally {
      setLoadingExams(false);
    }
  }, [isTeacher]);

  useEffect(() => {
    void loadExams();
  }, [loadExams]);

  const openNewExam = (templateId: OmrTemplateId) => {
    const defaultGrade: GradeLevel = templateId === 'color_12' ? '12' : '10';
    const defaultCode = templateId === 'color_12' ? '1201' : '101';
    setEditingExamId(null);
    setDraftTitle('');
    setDraftGrade(defaultGrade);
    setDraftClass('');
    setDraftTemplateId(templateId);
    setDraftScoring({ ...OMR_TEMPLATES[templateId].defaultScoring });
    setDraftKeys([createEmptyAnswerKey(templateId, defaultCode)]);
    setActiveKeyIdx(0);
    setNewCodeInput('');
    setBulkP1('');
    setBulkP2('');
    setBulkP3('');
    setShowBulkPaste(false);
    setMode('editor');
  };

  const openEditExam = (exam: OmrExam) => {
    setEditingExamId(exam.id);
    setDraftTitle(exam.title);
    setDraftGrade(exam.grade);
    setDraftClass(exam.targetClass || '');
    setDraftTemplateId(exam.templateId);
    setDraftScoring({ ...exam.scoring });
    const clonedKeys = (exam.answerKeys || []).map((k) => ({
      examCode: k.examCode,
      part1: { ...k.part1 },
      part2: Object.fromEntries(
        Object.entries(k.part2 || {}).map(([q, v]) => [q, { ...v }])
      ),
      part3: { ...k.part3 },
    }));
    setDraftKeys(
      clonedKeys.length > 0
        ? clonedKeys
        : [createEmptyAnswerKey(exam.templateId, exam.templateId === 'color_12' ? '1201' : '101')]
    );
    setActiveKeyIdx(0);
    setNewCodeInput('');
    setShowBulkPaste(false);
    setMode('editor');
  };

  const openWorkspace = async (exam: OmrExam) => {
    setActiveExam(exam);
    setMode('workspace');
    setLoadingResults(true);
    setReviewingId(null);
    setReviewDraft(null);
    setExamCodeOverride('');
    try {
      const res = await apiFetch<{ exam: OmrExam; results: OmrScanResult[] }>(
        `/api/omr/exams/${encodeURIComponent(exam.id)}/results`
      );
      setActiveExam(res.exam);
      setResults(Array.isArray(res.results) ? res.results : []);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không tải được bảng điểm',
        description: err instanceof Error ? err.message : 'Thầy thử lại giúp em nhé.',
      });
    } finally {
      setLoadingResults(false);
    }
  };

  const handleSwitchTemplate = (tplId: OmrTemplateId) => {
    if (tplId === draftTemplateId) return;
    setDraftTemplateId(tplId);
    setDraftScoring({ ...OMR_TEMPLATES[tplId].defaultScoring });
    if (tplId === 'color_12') setDraftGrade('12');
    else if (draftGrade === '12') setDraftGrade('10');
    setDraftKeys((prev) =>
      prev.map((k, idx) => {
        const next = createEmptyAnswerKey(tplId, k.examCode || (tplId === 'color_12' ? `120${idx + 1}` : `10${idx + 1}`));
        Object.keys(next.part1).forEach((q) => {
          if (k.part1[q]) next.part1[q] = k.part1[q];
        });
        Object.keys(next.part2).forEach((q) => {
          if (k.part2[q]) next.part2[q] = { ...k.part2[q] };
        });
        Object.keys(next.part3).forEach((q) => {
          if (k.part3[q]) next.part3[q] = k.part3[q];
        });
        return next;
      })
    );
  };

  const activeDraftKey = draftKeys[activeKeyIdx] || draftKeys[0];
  const activeDraftTpl = OMR_TEMPLATES[draftTemplateId];
  const activeDraftMax = useMemo(
    () => computeAnswerKeyMaxScore(activeDraftKey, draftTemplateId, draftScoring),
    [activeDraftKey, draftTemplateId, draftScoring]
  );

  const updateDraftKey = (updater: (key: OmrAnswerKey) => OmrAnswerKey) => {
    setDraftKeys((prev) =>
      prev.map((k, idx) => (idx === activeKeyIdx ? updater(k) : k))
    );
  };

  const handleAddCode = (duplicate = false) => {
    const cleaned = normalizeOmrExamCode(newCodeInput);
    const fallbackNum =
      draftTemplateId === 'color_12'
        ? String(1201 + draftKeys.length)
        : String(101 + draftKeys.length);
    const code = cleaned || fallbackNum;
    if (draftKeys.some((k) => normalizeOmrExamCode(k.examCode) === code)) {
      showToast({
        variant: 'warning',
        title: 'Mã đề đã tồn tại',
        description: `Mã đề "${code}" đã có trong danh sách rồi thầy nhé.`,
      });
      return;
    }
    const base =
      duplicate && activeDraftKey
        ? {
            examCode: code,
            part1: { ...activeDraftKey.part1 },
            part2: Object.fromEntries(
              Object.entries(activeDraftKey.part2).map(([q, v]) => [q, { ...v }])
            ),
            part3: { ...activeDraftKey.part3 },
          }
        : createEmptyAnswerKey(draftTemplateId, code);
    setDraftKeys((prev) => [...prev, base]);
    setActiveKeyIdx(draftKeys.length);
    setNewCodeInput('');
  };

  const handleRemoveCode = (idx: number) => {
    if (draftKeys.length <= 1) return;
    setDraftKeys((prev) => prev.filter((_, i) => i !== idx));
    setActiveKeyIdx((prev) => Math.max(0, prev >= idx ? prev - 1 : prev));
  };

  const handleApplyBulkPaste = () => {
    updateDraftKey((key) => {
      const next: OmrAnswerKey = {
        ...key,
        part1: { ...key.part1 },
        part2: { ...key.part2 },
        part3: { ...key.part3 },
      };
      if (bulkP1.trim()) {
        const parsed1 = parseBulkPart1Key(bulkP1, activeDraftTpl.part1Count);
        Object.entries(parsed1).forEach(([q, val]) => {
          if (val) next.part1[q] = val;
        });
      }
      if (bulkP2.trim()) {
        const parsed2 = parseBulkPart2Key(bulkP2, activeDraftTpl.part2Count);
        Object.entries(parsed2).forEach(([q, val]) => {
          if (val.a || val.b || val.c || val.d) next.part2[q] = val;
        });
      }
      if (bulkP3.trim()) {
        const parsed3 = parseBulkPart3Key(bulkP3, activeDraftTpl.part3Count);
        Object.entries(parsed3).forEach(([q, val]) => {
          if (val) next.part3[q] = val;
        });
      }
      return next;
    });
    setShowBulkPaste(false);
    setBulkP1('');
    setBulkP2('');
    setBulkP3('');
    showToast({
      variant: 'success',
      title: 'Đã điền nhanh đáp án',
      description: `Thầy kiểm tra lại các ô của mã đề ${activeDraftKey?.examCode} rồi bấm Lưu nhé.`,
    });
  };

  const handleSaveExam = async (andOpenScanner = false) => {
    if (!draftTitle.trim()) {
      showToast({
        variant: 'warning',
        title: 'Thiếu tên đề chấm',
        description: 'Thầy nhập tên đợt kiểm tra (ví dụ: Kiểm tra giữa kỳ 1 - Khối 10) giúp em nhé.',
      });
      return;
    }
    if (activeDraftMax.totalMax <= 0) {
      showToast({
        variant: 'warning',
        title: 'Chưa có đáp án nào',
        description: 'Thầy chọn ít nhất 1 đáp án đúng trước khi lưu nhé.',
      });
      return;
    }
    setSavingExam(true);
    try {
      const res = await apiFetch<{ exam: OmrExam }>('/api/omr/exams', {
        method: 'POST',
        body: JSON.stringify({
          id: editingExamId || undefined,
          title: draftTitle.trim(),
          grade: draftGrade,
          targetClass: draftClass.trim(),
          templateId: draftTemplateId,
          scoring: draftScoring,
          answerKeys: draftKeys,
        }),
      });
      showToast({
        variant: 'success',
        title: editingExamId ? 'Đã cập nhật đề & đáp án' : 'Đã tạo đề chấm phiếu',
        description: 'Sẵn sàng chụp ảnh bài làm học sinh để chấm ngay.',
      });
      await loadExams();
      if (andOpenScanner) {
        await openWorkspace(res.exam);
      } else {
        setMode('list');
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể lưu đề chấm',
        description: err instanceof Error ? err.message : 'Thầy thử lại sau ít giây nhé.',
      });
    } finally {
      setSavingExam(false);
    }
  };

  const handleDeleteExam = async (exam: OmrExamWithStats) => {
    try {
      await apiFetch(`/api/omr/exams/${encodeURIComponent(exam.id)}`, { method: 'DELETE' });
      setExams((prev) => prev.filter((e) => e.id !== exam.id));
      if (activeExam?.id === exam.id) {
        setActiveExam(null);
        setResults([]);
        setMode('list');
      }
      showToast({
        variant: 'success',
        title: 'Đã xóa đề chấm phiếu',
        description: `Đã xóa "${exam.title}" và ${exam.resultCount} bài đã chấm.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Lỗi xóa đề chấm',
        description: err instanceof Error ? err.message : 'Không thể xóa lúc này.',
      });
    }
  };

  const handleProcessFiles = async (fileList: FileList | File[]) => {
    if (!activeExam) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      showToast({
        variant: 'warning',
        title: 'Chưa chọn ảnh bài làm',
        description: 'Thầy vui lòng chụp hoặc chọn tệp ảnh JPG, PNG hoặc WebP.',
      });
      return;
    }

    setScanning(true);
    let successCount = 0;
    let lastResult: OmrScanResult | null = null;
    let lastPreviewUrl: string | null = null;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setScanProgress({ current: i + 1, total: files.length, fileName: file.name });
      try {
        const compressed = await compressSheetImage(file);
        const res = await apiFetch<{ result: OmrScanResult }>(
          `/api/omr/exams/${encodeURIComponent(activeExam.id)}/scan`,
          {
            method: 'POST',
            body: JSON.stringify({
              imageBase64: compressed.base64,
              mimeType: compressed.mimeType,
              examCodeOverride: examCodeOverride || undefined,
            }),
          }
        );
        successCount++;
        lastResult = res.result;
        lastPreviewUrl = compressed.dataUrl;
        setResults((prev) => [res.result, ...prev]);
        setSessionPreviews((prev) => ({ ...prev, [res.result.id]: compressed.dataUrl }));
      } catch (err) {
        showToast({
          variant: 'error',
          title: `Lỗi chấm ảnh "${file.name}"`,
          description: err instanceof Error ? err.message : 'Không đọc được ảnh này.',
        });
      }
    }

    setScanning(false);
    setScanProgress(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (fileInputRef.current) fileInputRef.current.value = '';

    if (successCount > 0 && lastResult) {
      setReviewingId(lastResult.id);
      setReviewDraft(structuredClone(lastResult));
      if (lastPreviewUrl) {
        setSessionPreviews((prev) => ({ ...prev, [lastResult!.id]: lastPreviewUrl! }));
      }
      showToast({
        variant: 'success',
        title: `Đã chấm xong ${successCount}/${files.length} phiếu`,
        description:
          files.length === 1
            ? `Điểm ngay: ${formatOmrScore(lastResult.totalScore)}/${formatOmrScore(lastResult.maxTotalScore)} đ${lastResult.sbd ? ` · SBD ${lastResult.sbd}` : ''}.`
            : 'Thầy bấm từng dòng để rà soát ảnh và chỉnh nhanh nếu có ô tô mờ.',
      });
      void loadExams();
    }
  };

  const handleOpenReview = (res: OmrScanResult) => {
    setReviewingId(res.id);
    setReviewDraft(structuredClone(res));
  };

  const liveReviewBreakdown = useMemo(() => {
    if (!activeExam || !reviewDraft) return null;
    return gradeOmrSheet({
      exam: activeExam,
      examCode: reviewDraft.matchedExamCode || reviewDraft.examCode,
      part1: reviewDraft.part1,
      part2: reviewDraft.part2,
      part3: reviewDraft.part3,
    });
  }, [activeExam, reviewDraft]);

  const handleSaveReview = async () => {
    if (!activeExam || !reviewDraft) return;
    setSavingReview(true);
    try {
      const res = await apiFetch<{ result: OmrScanResult }>(
        `/api/omr/exams/${encodeURIComponent(activeExam.id)}/results/${encodeURIComponent(reviewDraft.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            sbd: reviewDraft.sbd,
            studentName: reviewDraft.studentName,
            studentClass: reviewDraft.studentClass,
            examCode: reviewDraft.matchedExamCode || reviewDraft.examCode,
            part1: reviewDraft.part1,
            part2: reviewDraft.part2,
            part3: reviewDraft.part3,
          }),
        }
      );
      setResults((prev) => prev.map((r) => (r.id === res.result.id ? res.result : r)));
      setReviewDraft(structuredClone(res.result));
      showToast({
        variant: 'success',
        title: 'Đã lưu & chấm lại bài làm',
        description: `Điểm mới: ${formatOmrScore(res.result.totalScore)}/${formatOmrScore(res.result.maxTotalScore)} đ.`,
      });
      void loadExams();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể lưu chỉnh sửa',
        description: err instanceof Error ? err.message : 'Thầy thử lại giúp em nhé.',
      });
    } finally {
      setSavingReview(false);
    }
  };

  const handleDeleteResult = async (resultId: string) => {
    if (!activeExam) return;
    try {
      await apiFetch(
        `/api/omr/exams/${encodeURIComponent(activeExam.id)}/results/${encodeURIComponent(resultId)}`,
        { method: 'DELETE' }
      );
      setResults((prev) => prev.filter((r) => r.id !== resultId));
      if (reviewingId === resultId) {
        setReviewingId(null);
        setReviewDraft(null);
      }
      void loadExams();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không xóa được bài làm',
        description: err instanceof Error ? err.message : 'Thầy thử lại giúp em nhé.',
      });
    }
  };

  const handleExportExcel = async () => {
    if (!activeExam) return;
    setExportingExcel(true);
    try {
      const safeName =
        activeExam.title
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/Đ/g, 'D')
          .replace(/[^a-zA-Z0-9]+/g, '_')
          .slice(0, 36) || 'BangDiem';
      await downloadBinaryFile(
        `/api/omr/exams/${encodeURIComponent(activeExam.id)}/export-excel`,
        `OMR_${safeName}.xlsx`,
        { method: 'POST' }
      );
      showToast({
        variant: 'success',
        title: 'Đã tải tệp Excel bảng điểm',
        description: 'Gồm 2 trang: Bảng điểm tổng hợp và Chi tiết từng câu.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Lỗi xuất Excel',
        description: err instanceof Error ? err.message : 'Không thể xuất tệp lúc này.',
      });
    } finally {
      setExportingExcel(false);
    }
  };

  const filteredResults = useMemo(() => {
    const q = searchResult.trim().toLowerCase();
    const base = q
      ? results.filter(
          (r) =>
            (r.sbd || '').toLowerCase().includes(q) ||
            (r.studentName || '').toLowerCase().includes(q) ||
            (r.studentClass || '').toLowerCase().includes(q) ||
            (r.matchedExamCode || r.examCode || '').toLowerCase().includes(q)
        )
      : results;
    return [...base].sort((a, b) => {
      if (sortBy === 'sbd') return (a.sbd || 'zzz').localeCompare(b.sbd || 'zzz', 'vi');
      if (sortBy === 'score_desc') return b.totalScore - a.totalScore;
      if (sortBy === 'score_asc') return a.totalScore - b.totalScore;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }, [results, searchResult, sortBy]);

  const resultStats = useMemo(() => {
    if (results.length === 0) return { count: 0, avg: 0, max: 0, min: 0 };
    const scores = results.map((r) => r.totalScore);
    return {
      count: results.length,
      avg: roundOmrScore(scores.reduce((a, b) => a + b, 0) / scores.length),
      max: roundOmrScore(Math.max(...scores)),
      min: roundOmrScore(Math.min(...scores)),
    };
  }, [results]);

  if (!isTeacher) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <ScanLine className="mx-auto h-10 w-10 text-slate-400" />
        <h2 className="mt-3 text-base font-bold text-slate-900">
          Khu vực Chấm phiếu trắc nghiệm dành riêng cho Giáo viên
        </h2>
        <p className="mt-1 text-xs text-slate-600">
          Thầy/cô đăng nhập tài khoản giáo viên để tạo đáp án, chụp ảnh phiếu học sinh và xuất bảng điểm Excel.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* ==================== MODE 1: LIST & TEMPLATE PICKER ==================== */}
      {mode === 'list' && (
        <>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-950 flex items-center gap-2">
                  <ScanLine className="h-5 w-5 text-[#0F2D7A]" />
                  Chấm Phiếu Trắc Nghiệm Bằng Ảnh Chụp (OMR)
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Hỗ trợ đúng 2 mẫu phiếu của trường · Chụp trực tiếp bằng điện thoại hoặc tải nhiều ảnh cùng lúc để có điểm ngay · Lưu trữ trên máy chủ Supabase (không tốn hạn mức Firebase).
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadExams()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingExams ? 'animate-spin' : ''}`} />
                Làm mới
              </button>
            </div>

            {/* 2 Actual Template Cards */}
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              {(['bw_10_11', 'color_12'] as const).map((tplId) => {
                const tpl = OMR_TEMPLATES[tplId];
                const isPink = tplId === 'color_12';
                return (
                  <div
                    key={tplId}
                    className={`rounded-2xl border p-4 flex gap-4 items-center transition-colors ${
                      isPink
                        ? 'border-rose-200 bg-rose-50/40 hover:border-rose-300'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setLightboxTpl(tplId)}
                      className="group relative h-32 w-24 shrink-0 overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xs"
                      title="Bấm để phóng to xem mẫu phiếu"
                    >
                      <img
                        src={tpl.previewImage}
                        alt={tpl.label}
                        className="h-full w-full object-cover object-top"
                      />
                      <span className="absolute inset-0 bg-slate-950/0 group-hover:bg-slate-950/35 flex items-center justify-center transition-colors">
                        <ZoomIn className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                      </span>
                    </button>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div>
                        <span
                          className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${
                            isPink
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-200 text-slate-800'
                          }`}
                        >
                          {tpl.badge}
                        </span>
                        <h3 className="mt-1.5 text-sm font-bold text-slate-950">
                          {tpl.label}
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
                          {tpl.description}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => openNewExam(tplId)}
                          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-white transition-colors ${
                            isPink
                              ? 'bg-rose-600 hover:bg-rose-700'
                              : 'bg-[#0F2D7A] hover:bg-blue-900'
                          }`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Tạo đề chấm mẫu này
                        </button>
                        <button
                          type="button"
                          onClick={() => setLightboxTpl(tplId)}
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Xem mẫu
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {loadError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{loadError}</span>
            </div>
          )}

          {/* Saved Exams List */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Danh sách đợt chấm đã lưu ({exams.length})
            </h3>
            {loadingExams ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Đang tải danh sách đợt chấm...
              </div>
            ) : exams.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center space-y-2">
                <Camera className="mx-auto h-8 w-8 text-slate-300" />
                <p className="text-sm font-semibold text-slate-700">
                  Thầy chưa tạo đợt chấm phiếu nào
                </p>
                <p className="text-xs text-slate-500">
                  Bấm &ldquo;Tạo đề chấm mẫu này&rdquo; ở Khối 10–11 (Trắng đen) hoặc Khối 12 (Bản màu) phía trên để nhập đáp án và chấm ngay.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {exams.map((exam) => {
                  const tpl = OMR_TEMPLATES[exam.templateId];
                  const isPink = exam.templateId === 'color_12';
                  return (
                    <div
                      key={exam.id}
                      className="rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3 hover:border-blue-300 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                            <span
                              className={`rounded-md px-2 py-0.5 ${
                                isPink
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-slate-200 text-slate-800'
                              }`}
                            >
                              {tpl.shortLabel}
                            </span>
                            <span className="text-slate-500">
                              Khối {exam.grade}
                              {exam.targetClass ? ` · Lớp ${exam.targetClass}` : ''}
                            </span>
                          </div>
                          <h4 className="mt-1.5 text-sm font-bold text-slate-950 truncate">
                            {exam.title}
                          </h4>
                          <p className="mt-1 text-xs text-slate-600 tabular-nums">
                            {exam.answerKeys.length} mã đề ({exam.answerKeys.map((k) => k.examCode).slice(0, 5).join(', ')})
                            {' · '}
                            <strong className="text-slate-800">{exam.resultCount}</strong> bài đã chấm
                            {exam.avgScore !== null && (
                              <>
                                {' · TB: '}
                                <strong className="text-[#0F2D7A]">{formatOmrScore(exam.avgScore)}đ</strong>
                              </>
                            )}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteExam(exam)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 shrink-0"
                          title="Xóa đợt chấm"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => void openWorkspace(exam)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F2D7A] px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-900"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          Chụp &amp; chấm ngay
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditExam(exam)}
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Sửa đáp án
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* ==================== MODE 2: ANSWER KEY & SCORING EDITOR ==================== */}
      {mode === 'editor' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMode('list')}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Quay lại
              </button>
              <h2 className="text-base font-bold text-slate-950">
                {editingExamId ? 'Chỉnh sửa đề chấm & đáp án' : 'Tạo đề chấm & nhập đáp án'}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-xl px-3 py-1.5 text-xs font-bold tabular-nums ${
                  Math.abs(activeDraftMax.totalMax - 10) < 0.01
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                Tổng thang điểm mã {activeDraftKey?.examCode}: {formatOmrScore(activeDraftMax.totalMax)}đ
              </span>
              <button
                type="button"
                disabled={savingExam}
                onClick={() => void handleSaveExam(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2D7A] px-4 py-2 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-60"
              >
                {savingExam ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Lưu &amp; Mở chụp chấm
              </button>
            </div>
          </div>

          {/* Exam metadata + template switch */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
            <div className="md:col-span-5">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tên đợt kiểm tra *
              </label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="VD: Kiểm tra giữa kỳ 1 — Toán 10A2"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0F2D7A] focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Khối</label>
              <select
                value={draftGrade}
                onChange={(e) => setDraftGrade(e.target.value as GradeLevel)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0F2D7A] focus:outline-none"
              >
                <option value="10">Khối 10</option>
                <option value="11">Khối 11</option>
                <option value="12">Khối 12</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Lớp (tùy chọn)</label>
              <input
                type="text"
                list="omr-class-suggestions"
                value={draftClass}
                onChange={(e) => setDraftClass(e.target.value)}
                placeholder="VD: 10A2"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0F2D7A] focus:outline-none"
              />
              <datalist id="omr-class-suggestions">
                {classSuggestions.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mẫu phiếu</label>
              <select
                value={draftTemplateId}
                onChange={(e) => handleSwitchTemplate(e.target.value as OmrTemplateId)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#0F2D7A] focus:outline-none"
              >
                <option value="bw_10_11">Khối 10–11 (Trắng đen · 18/4/6)</option>
                <option value="color_12">Khối 12 (Bản màu · 40/8/6)</option>
              </select>
            </div>
          </div>

          {/* Scoring Config */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">Thang điểm từng phần</span>
              <div className="flex flex-wrap gap-1.5">
                {OMR_SCORING_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setDraftScoring({ ...preset.scoring })}
                    title={preset.hint}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0F2D7A] hover:text-[#0F2D7A]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="flex items-center justify-between gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs">
                <span className="text-slate-700 font-medium">P.I (điểm / câu)</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  max="10"
                  value={draftScoring.part1PerQuestion}
                  onChange={(e) =>
                    setDraftScoring((prev) => ({
                      ...prev,
                      part1PerQuestion: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-right tabular-nums font-bold"
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs">
                <span className="text-slate-700 font-medium">P.II (tối đa / câu)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={draftScoring.part2FullScore}
                  onChange={(e) =>
                    setDraftScoring((prev) => ({
                      ...prev,
                      part2FullScore: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-right tabular-nums font-bold"
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs">
                <span className="text-slate-700 font-medium">P.III (điểm / câu)</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  max="10"
                  value={draftScoring.part3PerQuestion}
                  onChange={(e) =>
                    setDraftScoring((prev) => ({
                      ...prev,
                      part3PerQuestion: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-right tabular-nums font-bold"
                />
              </label>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={draftScoring.useMoetTieredPart2}
                onChange={(e) =>
                  setDraftScoring((prev) => ({ ...prev, useMoetTieredPart2: e.target.checked }))
                }
                className="h-3.5 w-3.5 accent-[#0F2D7A]"
              />
              Áp dụng tính điểm bậc thang Bộ GD&amp;ĐT cho Phần II Đúng/Sai (1 ý = 10%, 2 ý = 25%, 3 ý = 50%, 4 ý = 100%)
            </label>
          </div>

          {/* Exam Code Tabs */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {draftKeys.map((k, idx) => (
                  <div
                    key={`${k.examCode}-${idx}`}
                    className={`inline-flex items-center rounded-xl border text-xs font-bold ${
                      idx === activeKeyIdx
                        ? 'border-[#0F2D7A] bg-[#0F2D7A] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveKeyIdx(idx)}
                      className="px-3 py-1.5"
                    >
                      Mã {k.examCode}
                    </button>
                    {draftKeys.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveCode(idx)}
                        className="pr-2 pl-0.5 opacity-70 hover:opacity-100"
                        title="Xóa mã đề"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={newCodeInput}
                  onChange={(e) => setNewCodeInput(e.target.value)}
                  placeholder={draftTemplateId === 'color_12' ? 'VD: 1202' : 'VD: 102'}
                  className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => handleAddCode(false)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Thêm mã đề
                </button>
                <button
                  type="button"
                  onClick={() => handleAddCode(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Nhân bản
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulkPaste((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-bold text-[#0F2D7A] hover:bg-blue-100"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Dán nhanh đáp án
                </button>
              </div>
            </div>

            {showBulkPaste && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Phần I (chuỗi VD: ABCDABCD... hoặc 1A 2B 3C)
                    </label>
                    <textarea
                      rows={2}
                      value={bulkP1}
                      onChange={(e) => setBulkP1(e.target.value)}
                      placeholder="ABCDAB..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Phần II (VD: DSDS, SDDS, ĐSĐS...)
                    </label>
                    <textarea
                      rows={2}
                      value={bulkP2}
                      onChange={(e) => setBulkP2(e.target.value)}
                      placeholder="DSDS, SDDS, DDSD, SSDD"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Phần III (cách bằng dấu ; hoặc xuống dòng)
                    </label>
                    <textarea
                      rows={2}
                      value={bulkP3}
                      onChange={(e) => setBulkP3(e.target.value)}
                      placeholder="-2,5; 12; 0.75; 4"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkPaste(false)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyBulkPaste}
                    className="rounded-lg bg-[#0F2D7A] px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Áp dụng vào mã {activeDraftKey?.examCode}
                  </button>
                </div>
              </div>
            )}

            {/* Interactive Answer Key Grids */}
            {activeDraftKey && (
              <div className="space-y-4">
                {/* PHẦN I */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-900">
                      PHẦN I — Trắc nghiệm A/B/C/D ({activeDraftMax.p1Count}/{activeDraftTpl.part1Count} câu có đáp án · tối đa {formatOmrScore(activeDraftMax.part1Max)}đ)
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      Bấm lại chữ đang chọn để bỏ trống câu không dùng
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2">
                    {Array.from({ length: activeDraftTpl.part1Count }, (_, idx) => {
                      const q = String(idx + 1);
                      const val = activeDraftKey.part1[q] || '';
                      return (
                        <div
                          key={q}
                          className={`flex items-center justify-between gap-1 rounded-lg border px-2 py-1.5 ${
                            val ? 'border-blue-200 bg-blue-50/40' : 'border-slate-200 bg-white'
                          }`}
                        >
                          <span className="w-5 text-[11px] font-bold tabular-nums text-slate-600">
                            {q}
                          </span>
                          <div className="flex gap-1">
                            {(['A', 'B', 'C', 'D'] as const).map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() =>
                                  updateDraftKey((k) => ({
                                    ...k,
                                    part1: {
                                      ...k.part1,
                                      [q]: k.part1[q] === opt ? '' : opt,
                                    },
                                  }))
                                }
                                className={`h-6 w-6 rounded-full text-[11px] font-bold transition-colors ${
                                  val === opt
                                    ? 'bg-[#0F2D7A] text-white'
                                    : 'border border-slate-300 bg-white text-slate-600 hover:border-blue-400'
                                }`}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* PHẦN II */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-900">
                    PHẦN II — Đúng / Sai ({activeDraftMax.p2Count}/{activeDraftTpl.part2Count} câu có đáp án · tối đa {formatOmrScore(activeDraftMax.part2Max)}đ)
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {Array.from({ length: activeDraftTpl.part2Count }, (_, idx) => {
                      const q = String(idx + 1);
                      const ans = activeDraftKey.part2[q] || createEmptyTfAnswer();
                      return (
                        <div key={q} className="rounded-xl border border-slate-200 p-2.5 space-y-1.5">
                          <div className="text-xs font-bold text-slate-800">Câu {q}</div>
                          {(['a', 'b', 'c', 'd'] as const).map((sub) => (
                            <div key={sub} className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-slate-600 w-5">{sub})</span>
                              <div className="flex gap-1.5">
                                {(['D', 'S'] as const).map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() =>
                                      updateDraftKey((k) => {
                                        const cur = k.part2[q] || createEmptyTfAnswer();
                                        return {
                                          ...k,
                                          part2: {
                                            ...k.part2,
                                            [q]: {
                                              ...cur,
                                              [sub]: cur[sub] === opt ? '' : opt,
                                            },
                                          },
                                        };
                                      })
                                    }
                                    className={`rounded-md px-2.5 py-0.5 text-[11px] font-bold transition-colors ${
                                      ans[sub] === opt
                                        ? opt === 'D'
                                          ? 'bg-emerald-600 text-white'
                                          : 'bg-rose-600 text-white'
                                        : 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                                    }`}
                                  >
                                    {opt === 'D' ? 'Đúng' : 'Sai'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* PHẦN III */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-900">
                      PHẦN III — Trả lời ngắn ({activeDraftMax.p3Count}/{activeDraftTpl.part3Count} câu có đáp án · tối đa {formatOmrScore(activeDraftMax.part3Max)}đ)
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      Chấp nhận cả dấu phẩy và dấu chấm (VD: -2,5 = -2.5)
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    {Array.from({ length: activeDraftTpl.part3Count }, (_, idx) => {
                      const q = String(idx + 1);
                      return (
                        <div key={q} className="rounded-xl border border-slate-200 p-2.5">
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Câu {q}
                          </label>
                          <input
                            type="text"
                            value={activeDraftKey.part3[q] || ''}
                            onChange={(e) =>
                              updateDraftKey((k) => ({
                                ...k,
                                part3: { ...k.part3, [q]: e.target.value },
                              }))
                            }
                            placeholder="VD: -2,5"
                            className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-center text-xs font-bold tabular-nums focus:border-[#0F2D7A] focus:outline-none"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== MODE 3: CAMERA SCAN + LIVE SCORE + REVIEW + TABLE ==================== */}
      {mode === 'workspace' && activeExam && (
        <div className="space-y-4">
          {/* Top Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setMode('list');
                  setReviewingId(null);
                  setReviewDraft(null);
                  void loadExams();
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Danh sách
              </button>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                  <span
                    className={`rounded-md px-2 py-0.5 ${
                      activeExam.templateId === 'color_12'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-slate-200 text-slate-800'
                    }`}
                  >
                    {OMR_TEMPLATES[activeExam.templateId].shortLabel}
                  </span>
                  <span className="text-slate-500">
                    Khối {activeExam.grade}
                    {activeExam.targetClass ? ` · Lớp ${activeExam.targetClass}` : ''}
                  </span>
                </div>
                <h2 className="mt-1 text-base font-bold text-slate-950 truncate">
                  {activeExam.title}
                </h2>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openEditExam(activeExam)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Sửa đáp án
              </button>
              <button
                type="button"
                disabled={exportingExcel || results.length === 0}
                onClick={() => void handleExportExcel()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {exportingExcel ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                )}
                Xuất Excel (.xlsx)
              </button>
            </div>
          </div>

          {/* Camera / Multi-upload Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) void handleProcessFiles(e.dataTransfer.files);
            }}
            className={`rounded-2xl border-2 border-dashed p-5 transition-colors ${
              isDragging
                ? 'border-[#0F2D7A] bg-blue-50/70'
                : 'border-slate-300 bg-white'
            }`}
          >
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void handleProcessFiles(e.target.files);
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void handleProcessFiles(e.target.files);
              }}
            />

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-950 flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-amber-500" />
                  Chụp hoặc tải ảnh bài làm học sinh để có điểm ngay
                </h3>
                <p className="text-xs text-slate-600">
                  Mẹo để đọc chính xác nhất: chụp thẳng góc từ trên xuống, đủ sáng, rõ đủ 4 góc định vị màu đen của phiếu.
                </p>
                {activeExam.answerKeys.length > 1 && (
                  <div className="pt-1.5 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-600 font-medium">Mã đề:</span>
                    <select
                      value={examCodeOverride}
                      onChange={(e) => setExamCodeOverride(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
                    >
                      <option value="">Tự đọc mã đề trên phiếu</option>
                      {activeExam.answerKeys.map((k) => (
                        <option key={k.examCode} value={k.examCode}>
                          Cố định mã {k.examCode}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0F2D7A] px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-60"
                >
                  <Camera className="h-4 w-4" />
                  Chụp bằng Camera
                </button>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                >
                  <Upload className="h-4 w-4" />
                  Tải nhiều ảnh phiếu
                </button>
              </div>
            </div>

            {scanning && scanProgress && (
              <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 flex items-center gap-3 text-xs font-semibold text-[#0F2D7A]">
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                <span>
                  Đang đọc &amp; chấm phiếu {scanProgress.current}/{scanProgress.total} ({scanProgress.fileName})...
                </span>
              </div>
            )}
          </div>

          {/* Split Instant Review & Override Panel */}
          {reviewDraft && liveReviewBreakdown && (
            <div className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-950 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Kết quả &amp; Rà soát bài làm
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Bấm trực tiếp vào ô đáp án nếu AI đọc nhầm — điểm tự cập nhật tức thì!
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingReview}
                    onClick={() => void handleSaveReview()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {savingReview ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    Lưu &amp; Chấm lại
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReviewingId(null);
                      setReviewDraft(null);
                    }}
                    className="rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                {/* Left: Photo + Student Metadata */}
                <div className="xl:col-span-4 space-y-3">
                  <div className="rounded-xl bg-[#0F2D7A] text-white p-4 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] font-semibold text-blue-200 uppercase tracking-wide">
                        Tổng điểm
                      </div>
                      <div className="text-3xl font-extrabold tabular-nums">
                        {formatOmrScore(liveReviewBreakdown.totalScore)}
                        <span className="text-base font-semibold text-blue-200">
                          /{formatOmrScore(liveReviewBreakdown.maxTotalScore)}
                        </span>
                      </div>
                    </div>
                    <div className="text-right text-[11px] space-y-0.5 tabular-nums text-blue-100">
                      <div>P.I: <strong>{formatOmrScore(liveReviewBreakdown.part1Score)}</strong>/{formatOmrScore(liveReviewBreakdown.part1Max)}</div>
                      <div>P.II: <strong>{formatOmrScore(liveReviewBreakdown.part2Score)}</strong>/{formatOmrScore(liveReviewBreakdown.part2Max)}</div>
                      <div>P.III: <strong>{formatOmrScore(liveReviewBreakdown.part3Score)}</strong>/{formatOmrScore(liveReviewBreakdown.part3Max)}</div>
                    </div>
                  </div>

                  {reviewDraft.warnings && reviewDraft.warnings.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900 space-y-1">
                      {reviewDraft.warnings.map((w, i) => (
                        <div key={i} className="flex items-start gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Số báo danh</label>
                      <input
                        type="text"
                        value={reviewDraft.sbd}
                        onChange={(e) => setReviewDraft({ ...reviewDraft, sbd: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Mã đề</label>
                      <select
                        value={reviewDraft.matchedExamCode || reviewDraft.examCode}
                        onChange={(e) =>
                          setReviewDraft({
                            ...reviewDraft,
                            examCode: e.target.value,
                            matchedExamCode: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                      >
                        {activeExam.answerKeys.map((k) => (
                          <option key={k.examCode} value={k.examCode}>
                            Mã {k.examCode}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Họ và tên học sinh</label>
                      <input
                        type="text"
                        value={reviewDraft.studentName}
                        onChange={(e) => setReviewDraft({ ...reviewDraft, studentName: e.target.value })}
                        placeholder="Nhập họ tên nếu phiếu bỏ trống..."
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                      />
                    </div>
                  </div>

                  {sessionPreviews[reviewDraft.id] && (
                    <button
                      type="button"
                      onClick={() => setZoomPhoto(sessionPreviews[reviewDraft.id])}
                      className="group relative block w-full overflow-hidden rounded-xl border border-slate-300 bg-slate-100"
                    >
                      <img
                        src={sessionPreviews[reviewDraft.id]}
                        alt="Ảnh bài làm học sinh"
                        className="w-full max-h-96 object-contain"
                      />
                      <span className="absolute bottom-2 right-2 rounded-lg bg-slate-900/75 px-2.5 py-1 text-[11px] font-semibold text-white flex items-center gap-1">
                        <ZoomIn className="h-3.5 w-3.5" />
                        Phóng to
                      </span>
                    </button>
                  )}
                </div>

                {/* Right: Color-coded Interactive Grading Grid */}
                <div className="xl:col-span-8 space-y-4">
                  {/* Phần I */}
                  {liveReviewBreakdown.part1Items.some((i) => i.status !== 'skipped') && (
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 mb-2">
                        PHẦN I ({liveReviewBreakdown.part1Correct}/{liveReviewBreakdown.part1Total} câu đúng)
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                        {liveReviewBreakdown.part1Items
                          .filter((i) => i.status !== 'skipped')
                          .map((item) => {
                            const bg =
                              item.status === 'correct'
                                ? 'border-emerald-200 bg-emerald-50/60'
                                : item.status === 'multi' || item.status === 'blank'
                                  ? 'border-amber-200 bg-amber-50/60'
                                  : 'border-rose-200 bg-rose-50/60';
                            return (
                              <div key={item.q} className={`rounded-lg border px-2 py-1.5 space-y-1 ${bg}`}>
                                <div className="flex items-center justify-between text-[11px] font-bold">
                                  <span className="text-slate-700 tabular-nums">Câu {item.q}</span>
                                  <span className="text-slate-500">ĐA: {item.key}</span>
                                </div>
                                <div className="flex items-center gap-1">
                                  {(['A', 'B', 'C', 'D'] as const).map((opt) => {
                                    const chosen = item.student === opt;
                                    const isKey = item.key === opt;
                                    return (
                                      <button
                                        key={opt}
                                        type="button"
                                        onClick={() =>
                                          setReviewDraft((prev) =>
                                            prev
                                              ? {
                                                  ...prev,
                                                  part1: {
                                                    ...prev.part1,
                                                    [String(item.q)]:
                                                      prev.part1[String(item.q)] === opt ? '' : (opt as OmrMcqChoice),
                                                  },
                                                }
                                              : prev
                                          )
                                        }
                                        className={`h-6 w-6 rounded-full text-[11px] font-bold transition-colors ${
                                          chosen && isKey
                                            ? 'bg-emerald-600 text-white'
                                            : chosen && !isKey
                                              ? 'bg-rose-600 text-white'
                                              : isKey
                                                ? 'border border-emerald-500 bg-white text-emerald-700'
                                                : 'border border-slate-300 bg-white text-slate-600'
                                        }`}
                                      >
                                        {opt}
                                      </button>
                                    );
                                  })}
                                  {item.student === 'MULTI' && (
                                    <span className="text-[10px] font-bold text-amber-800 ml-0.5">ĐÚP</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {/* Phần II */}
                  {liveReviewBreakdown.part2Items.some((i) => !i.skipped) && (
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 mb-2">
                        PHẦN II — Đúng / Sai ({formatOmrScore(liveReviewBreakdown.part2Score)}/{formatOmrScore(liveReviewBreakdown.part2Max)}đ)
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {liveReviewBreakdown.part2Items
                          .filter((i) => !i.skipped)
                          .map((item) => (
                            <div key={item.q} className="rounded-xl border border-slate-200 p-2.5 space-y-1.5">
                              <div className="flex items-center justify-between text-xs font-bold">
                                <span>Câu {item.q}</span>
                                <span className="text-[11px] tabular-nums text-[#0F2D7A]">
                                  {formatOmrScore(item.score)}/{formatOmrScore(item.maxScore)}đ
                                </span>
                              </div>
                              {(['a', 'b', 'c', 'd'] as const).map((sub) => {
                                const kVal = item.key[sub];
                                if (!kVal) return null;
                                const sVal = item.student[sub];
                                const ok = sVal === kVal;
                                return (
                                  <div key={sub} className="flex items-center justify-between text-[11px]">
                                    <span className={`font-bold ${ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                                      {sub}) {sVal === 'MULTI' ? '?' : ''}
                                    </span>
                                    <div className="flex gap-1">
                                      {(['D', 'S'] as const).map((opt) => (
                                        <button
                                          key={opt}
                                          type="button"
                                          onClick={() =>
                                            setReviewDraft((prev) => {
                                              if (!prev) return prev;
                                              const cur: OmrTfAnswer = prev.part2[String(item.q)] || createEmptyTfAnswer();
                                              const nextVal: OmrTfChoice = cur[sub] === opt ? '' : opt;
                                              return {
                                                ...prev,
                                                part2: {
                                                  ...prev.part2,
                                                  [String(item.q)]: { ...cur, [sub]: nextVal },
                                                },
                                              };
                                            })
                                          }
                                          className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                                            sVal === opt
                                              ? opt === kVal
                                                ? 'bg-emerald-600 text-white'
                                                : 'bg-rose-600 text-white'
                                              : opt === kVal
                                                ? 'border border-emerald-500 text-emerald-700 bg-white'
                                                : 'border border-slate-300 text-slate-500 bg-white'
                                          }`}
                                        >
                                          {opt === 'D' ? 'Đ' : 'S'}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* Phần III */}
                  {liveReviewBreakdown.part3Items.some((i) => i.status !== 'skipped') && (
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 mb-2">
                        PHẦN III — Trả lời ngắn ({liveReviewBreakdown.part3Correct}/{liveReviewBreakdown.part3Total} câu đúng)
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                        {liveReviewBreakdown.part3Items
                          .filter((i) => i.status !== 'skipped')
                          .map((item) => (
                            <div
                              key={item.q}
                              className={`rounded-xl border p-2 ${
                                item.status === 'correct'
                                  ? 'border-emerald-200 bg-emerald-50/60'
                                  : item.status === 'multi' || item.status === 'blank'
                                    ? 'border-amber-200 bg-amber-50/60'
                                    : 'border-rose-200 bg-rose-50/60'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] font-bold mb-1">
                                <span>C.{item.q}</span>
                                <span className="text-slate-500">{item.key}</span>
                              </div>
                              <input
                                type="text"
                                value={reviewDraft.part3[String(item.q)] || ''}
                                onChange={(e) =>
                                  setReviewDraft((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          part3: { ...prev.part3, [String(item.q)]: e.target.value },
                                        }
                                      : prev
                                  )
                                }
                                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-center text-xs font-bold tabular-nums"
                              />
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Results Summary & Table */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-50 p-3">
                <div className="text-[11px] font-semibold text-slate-500">Đã chấm</div>
                <div className="mt-0.5 text-xl font-extrabold text-slate-950 tabular-nums">
                  {resultStats.count} bài
                </div>
              </div>
              <div className="rounded-xl bg-blue-50/70 p-3">
                <div className="text-[11px] font-semibold text-slate-600">Điểm trung bình</div>
                <div className="mt-0.5 text-xl font-extrabold text-[#0F2D7A] tabular-nums">
                  {resultStats.count ? formatOmrScore(resultStats.avg) : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 p-3">
                <div className="text-[11px] font-semibold text-emerald-700">Cao nhất</div>
                <div className="mt-0.5 text-xl font-extrabold text-emerald-700 tabular-nums">
                  {resultStats.count ? formatOmrScore(resultStats.max) : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-rose-50/70 p-3">
                <div className="text-[11px] font-semibold text-rose-700">Thấp nhất</div>
                <div className="mt-0.5 text-xl font-extrabold text-rose-700 tabular-nums">
                  {resultStats.count ? formatOmrScore(resultStats.min) : '—'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchResult}
                  onChange={(e) => setSearchResult(e.target.value)}
                  placeholder="Tìm SBD, họ tên, mã đề..."
                  className="w-full rounded-xl border border-slate-200 pl-8 pr-3 py-1.5 text-xs"
                />
              </div>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="recent">Mới chấm nhất</option>
                <option value="sbd">Theo Số báo danh</option>
                <option value="score_desc">Điểm cao → thấp</option>
                <option value="score_asc">Điểm thấp → cao</option>
              </select>
            </div>

            {loadingResults ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Đang tải bảng điểm...
              </div>
            ) : filteredResults.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Chưa có bài nào được chấm. Thầy bấm &ldquo;Chụp bằng Camera&rdquo; hoặc tải ảnh bài làm lên phía trên nhé.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600 text-left">
                      <th className="py-2 px-2.5 font-bold">SBD</th>
                      <th className="py-2 px-2.5 font-bold">Họ và tên</th>
                      <th className="py-2 px-2.5 font-bold text-center">Mã đề</th>
                      <th className="py-2 px-2.5 font-bold text-right">P.I</th>
                      <th className="py-2 px-2.5 font-bold text-right">P.II</th>
                      <th className="py-2 px-2.5 font-bold text-right">P.III</th>
                      <th className="py-2 px-2.5 font-bold text-right">Tổng</th>
                      <th className="py-2 px-2.5 font-bold text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredResults.map((r) => (
                      <tr
                        key={r.id}
                        className={`border-b border-slate-100 hover:bg-slate-50 ${
                          reviewingId === r.id ? 'bg-blue-50/50' : ''
                        }`}
                      >
                        <td className="py-2.5 px-2.5 font-bold tabular-nums text-slate-900">
                          {r.sbd || '—'}
                        </td>
                        <td className="py-2.5 px-2.5 text-slate-800">
                          <div className="font-semibold flex items-center gap-1.5">
                            <span>{r.studentName || 'Chưa ghi tên'}</span>
                            {r.warnings?.length > 0 && (
                              <span
                                title={r.warnings.join(' | ')}
                                className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-100 text-amber-700"
                              >
                                <AlertTriangle className="h-2.5 w-2.5" />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-center font-semibold text-slate-700">
                          {r.matchedExamCode || r.examCode || '—'}
                        </td>
                        <td className="py-2.5 px-2.5 text-right tabular-nums text-slate-600">
                          {formatOmrScore(r.part1Score)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right tabular-nums text-slate-600">
                          {formatOmrScore(r.part2Score)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right tabular-nums text-slate-600">
                          {formatOmrScore(r.part3Score)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right tabular-nums font-extrabold text-[#0F2D7A]">
                          {formatOmrScore(r.totalScore)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleOpenReview(r)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:text-[#0F2D7A] mr-1"
                          >
                            <Eye className="h-3 w-3" />
                            Rà soát
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteResult(r.id)}
                            className="inline-flex items-center rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Xóa bài"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Template Preview Lightbox */}
      {lightboxTpl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setLightboxTpl(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-auto p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {OMR_TEMPLATES[lightboxTpl].label}
              </h3>
              <button
                type="button"
                onClick={() => setLightboxTpl(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={OMR_TEMPLATES[lightboxTpl].previewImage}
              alt={OMR_TEMPLATES[lightboxTpl].label}
              className="w-full rounded-xl border border-slate-200"
            />
          </div>
        </div>
      )}

      {/* Zoomed Student Photo Modal */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setZoomPhoto(null)}
        >
          <div className="relative max-w-4xl max-h-[92vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setZoomPhoto(null)}
              className="absolute -top-3 -right-3 rounded-full bg-white p-2 text-slate-800 shadow-md"
            >
              <X className="h-4 w-4" />
            </button>
            <img src={zoomPhoto} alt="Ảnh phiếu học sinh" className="max-h-[88vh] rounded-xl bg-white" />
          </div>
        </div>
      )}
    </div>
  );
};

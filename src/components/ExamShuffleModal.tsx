import React, { useEffect, useMemo, useState } from 'react';
import {
  Shuffle,
  X,
  Download,
  FileArchive,
  FileText,
  Copy,
  Check,
  Loader2,
  Eye,
  Table as TableIcon,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile } from '../lib/api.ts';
import { computeMcqOptionColumns, stripLeadingOptionPrefix } from '../lib/examLayout.ts';
import { prepareQuestionsWithDiagramPngs } from '../lib/mathDiagramSvg.ts';
import { MathDiagramPreview, type VisualStyleCategory } from './MathDiagramPreview.tsx';
import { MathText } from './MathText.tsx';
import { useToast } from './ToastProvider.tsx';
import type {
  Exam,
  ExamShuffleMode,
  Question,
  ShuffledExamVariant,
  SlideVisualSpec,
} from '../types.ts';

interface ExamShuffleModalProps {
  exam: Exam | null;
  questions: Question[];
  availableExams?: Array<Exam & { questions?: Question[] }>;
  onSelectExam?: (exam: Exam & { questions?: Question[] }) => void;
  canDrawVisuals?: boolean;
  generatingVisualIds?: Set<string>;
  onGenerateVisual?: (
    q: Question,
    target?: 'question' | 'solution' | 'both',
    customHint?: string,
    styleCategory?: VisualStyleCategory
  ) => Promise<SlideVisualSpec | null>;
  onUploadVisual?: (
    q: Question,
    role: 'question' | 'solution',
    dataUrl: string
  ) => Promise<void>;
  onRemoveVisual?: (q: Question, role?: 'question' | 'solution') => Promise<void>;
  onClose: () => void;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

const SHUFFLE_MODES: Array<{ id: ExamShuffleMode; label: string; desc: string }> = [
  {
    id: 'group_by_difficulty',
    label: 'Trộn theo từng mức độ (NB → TH → VD → VDC)',
    desc: 'Chuẩn đề thi THPT: giữ trật tự dễ đến khó, chỉ đảo vị trí câu trong cùng mức độ.',
  },
  {
    id: 'full_random',
    label: 'Trộn ngẫu nhiên toàn bộ câu hỏi',
    desc: 'Hoán vị hoàn toàn thứ tự tất cả các câu hỏi trong đề.',
  },
  {
    id: 'keep_order',
    label: 'Giữ nguyên thứ tự câu, chỉ đảo đáp án A/B/C/D',
    desc: 'Thứ tự câu 1, 2, 3... giữ nguyên như đề gốc, chỉ trộn phương án lựa chọn.',
  },
];

export const ExamShuffleModal: React.FC<ExamShuffleModalProps> = ({
  exam,
  questions,
  availableExams = [],
  onSelectExam,
  canDrawVisuals = false,
  generatingVisualIds,
  onGenerateVisual,
  onUploadVisual,
  onRemoveVisual,
  onClose,
}) => {
  const { showToast } = useToast();

  const [variantCount, setVariantCount] = useState(4);
  const [startCode, setStartCode] = useState(101);
  const [customCodesText, setCustomCodesText] = useState('');
  const [shuffleMode, setShuffleMode] = useState<ExamShuffleMode>('group_by_difficulty');
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [includeKeyInEachDocx, setIncludeKeyInEachDocx] = useState(false);

  const [variants, setVariants] = useState<ShuffledExamVariant[]>([]);
  const [activeTab, setActiveTab] = useState<'matrix' | 'preview'>('matrix');
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [exportingKey, setExportingKey] = useState(false);
  const [exportingSingle, setExportingSingle] = useState<string | null>(null);
  const [copiedMatrix, setCopiedMatrix] = useState(false);
  const [error, setError] = useState('');

  const handleGenerateVariants = async (opts?: {
    count?: number;
    start?: number;
    custom?: string;
    mode?: ExamShuffleMode;
    permOpts?: boolean;
  }) => {
    if (!exam || questions.length === 0) return;
    setLoading(true);
    setError('');
    try {
      const customRaw = opts?.custom ?? customCodesText;
      const customCodes = customRaw
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await apiFetch<{ variants: ShuffledExamVariant[]; questionCount: number }>(
        '/api/exams/shuffle-preview',
        {
          method: 'POST',
          body: JSON.stringify({
            exam,
            questions,
            variantCount: opts?.count ?? variantCount,
            startCode: opts?.start ?? startCode,
            customCodes: customCodes.length > 0 ? customCodes : undefined,
            shuffleMode: opts?.mode ?? shuffleMode,
            shuffleOptions: opts?.permOpts ?? shuffleOptions,
          }),
        }
      );

      setVariants(res.variants);
      if (res.variants.length > 0) {
        setSelectedCode(res.variants[0].code);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể sinh mã đề lúc này.');
    } finally {
      setLoading(false);
    }
  };

  // Automatically generate 4 starter codes (101–104) whenever the selected exam changes
  useEffect(() => {
    if (exam && questions.length > 0) {
      handleGenerateVariants({ count: variantCount, start: startCode, custom: customCodesText });
    } else {
      setVariants([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam?.id, questions.length]);

  // Sync updated question & solution visuals from parent into already-generated variants without reshuffling
  useEffect(() => {
    if (variants.length === 0 || questions.length === 0) return;
    const parentById = new Map(questions.map((q) => [q.id, q]));
    setVariants((prev) =>
      prev.map((v) => ({
        ...v,
        questions: v.questions.map((vq) => {
          const src = parentById.get(vq.id);
          if (!src) return vq;
          if (
            vq.visualSpec === src.visualSpec &&
            vq.imageDataUrl === src.imageDataUrl &&
            vq.solutionVisualSpec === src.solutionVisualSpec &&
            vq.solutionImageDataUrl === src.solutionImageDataUrl
          ) {
            return vq;
          }
          return {
            ...vq,
            visualSpec: src.visualSpec,
            imageDataUrl: src.imageDataUrl,
            solutionVisualSpec: src.solutionVisualSpec,
            solutionImageDataUrl: src.solutionImageDataUrl,
          };
        }),
      }))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions]);

  const activeVariant = useMemo(
    () => variants.find((v) => v.code === selectedCode) ?? variants[0] ?? null,
    [variants, selectedCode]
  );

  if (!exam) return null;

  const handleDownloadZip = async () => {
    if (variants.length === 0) return;
    setExportingZip(true);
    try {
      const safeId = exam.id.replace(/[^a-zA-Z0-9_-]/g, '');
      const originalWithPngs = await prepareQuestionsWithDiagramPngs(questions);
      const imgById = new Map(
        originalWithPngs.map((q) => [
          q.id,
          {
            imageDataUrl: q.imageDataUrl,
            solutionImageDataUrl: q.solutionImageDataUrl,
          },
        ])
      );
      const variantsWithPngs = variants.map((v) => ({
        ...v,
        questions: v.questions.map((vq) => {
          const imgs = imgById.get(vq.id);
          if (!imgs) return vq;
          return {
            ...vq,
            ...(imgs.imageDataUrl ? { imageDataUrl: imgs.imageDataUrl } : {}),
            ...(imgs.solutionImageDataUrl ? { solutionImageDataUrl: imgs.solutionImageDataUrl } : {}),
          };
        }),
      }));
      await downloadBinaryFile(
        '/api/exams/export-variants-zip',
        `BoMaDe-${safeId}-${variants.length}Ma.zip`,
        {
          method: 'POST',
          body: JSON.stringify({
            exam,
            originalQuestions: originalWithPngs,
            variants: variantsWithPngs,
            includeKeyInEachDocx,
          }),
        }
      );
      showToast({
        variant: 'success',
        title: `Đã tải trọn bộ ${variants.length} mã đề (.zip)`,
        description:
          'Gói ZIP gồm từng file Word mã đề riêng, đề gốc kèm lời giải & hình vẽ minh họa, bảng đáp án Word và Excel.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Lỗi xuất gói ZIP mã đề',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setExportingZip(false);
    }
  };

  const handleDownloadAnswerKey = async () => {
    if (variants.length === 0) return;
    setExportingKey(true);
    try {
      const originalWithPngs = await prepareQuestionsWithDiagramPngs(questions);
      await downloadBinaryFile(
        '/api/exams/export-answer-key-docx',
        `BangDapAn-${variants.length}MaDe.docx`,
        {
          method: 'POST',
          body: JSON.stringify({
            exam,
            variants,
            originalQuestions: originalWithPngs,
          }),
        }
      );
      showToast({
        variant: 'success',
        title: 'Đã tải Bảng Đáp Án Tổng Hợp (.docx)',
        description: `Gồm bảng đáp án đủ ${variants.length} mã đề, hướng dẫn giải chi tiết và hình vẽ minh họa đề gốc.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Lỗi xuất bảng đáp án',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setExportingKey(false);
    }
  };

  const handleDownloadSingleCode = async (variant: ShuffledExamVariant) => {
    setExportingSingle(variant.code);
    try {
      const variantWithPngs = {
        ...variant,
        questions: await prepareQuestionsWithDiagramPngs(variant.questions),
      };
      await downloadBinaryFile(
        '/api/exams/export-variant-docx',
        `MaDe-${variant.code}.docx`,
        {
          method: 'POST',
          body: JSON.stringify({
            exam,
            variant: variantWithPngs,
            includeAnswerKey: includeKeyInEachDocx,
          }),
        }
      );
    } catch (err) {
      showToast({
        variant: 'error',
        title: `Lỗi tải Mã đề ${variant.code}`,
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setExportingSingle(null);
    }
  };

  const handleCopyAnswerTable = () => {
    if (variants.length === 0) return;
    const header = ['Câu / Phần', ...variants.map((v) => `Mã ${v.code}`)].join('\t');
    const maxQ = Math.max(0, ...variants.map((v) => v.answerKey.length));
    const lines = [header];
    for (let i = 0; i < maxQ; i++) {
      const label = variants[0]?.answerLabels?.[i] || `Câu ${i + 1}`;
      lines.push([label, ...variants.map((v) => v.answerKey[i] ?? '')].join('\t'));
    }
    navigator.clipboard.writeText(lines.join('\n'));
    setCopiedMatrix(true);
    setTimeout(() => setCopiedMatrix(false), 2000);
    showToast({
      variant: 'success',
      title: 'Đã sao chép bảng đáp án',
      description: 'Thầy/cô có thể dán (Ctrl+V) trực tiếp vào Excel hoặc phần mềm chấm phiếu.',
    });
  };

  const maxQuestionCount = Math.max(0, ...variants.map((v) => v.answerKey.length));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-5">
      <div className="relative w-full max-w-6xl max-h-[93vh] flex flex-col overflow-hidden rounded-2xl border border-blue-200 bg-white text-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-gradient-to-r from-blue-50 via-indigo-50/70 to-amber-50/60 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-blue-800">
              <Shuffle className="h-5 w-5 shrink-0" />
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                Trộn &amp; Sinh Nhiều Mã Đề Từ Đề Gốc
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 truncate">
              Đề gốc: <strong>{exam.title}</strong> · Toán {exam.grade} · {questions.length} câu ·{' '}
              {exam.durationMinutes} phút
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-500 hover:bg-white hover:text-slate-900 transition-colors"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {availableExams.length > 1 && onSelectExam && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5">
              <label className="text-xs font-bold text-indigo-950 shrink-0">
                Chọn đề gốc cần trộn:
              </label>
              <select
                value={exam.id}
                onChange={(e) => {
                  const chosen = availableExams.find((item) => item.id === e.target.value);
                  if (chosen) onSelectExam(chosen);
                }}
                className="flex-1 min-w-[220px] rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                {availableExams.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} (Toán {item.grade} · {item.questionIds.length} câu · {item.durationMinutes} phút)
                  </option>
                ))}
              </select>
            </div>
          )}

          {questions.length === 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-center text-sm text-amber-900">
              Đề thi này chưa tải được danh sách câu hỏi chi tiết. Thầy/cô vui lòng tải lại danh sách đề rồi thử lại.
            </div>
          ) : (
            <>
              {/* Configuration Card */}
              <div className="rounded-2xl border border-blue-100 bg-slate-50/80 p-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  {/* Number of exam codes */}
                  <div className="md:col-span-4 space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      Số lượng mã đề cần sinh (2–24)
                    </label>
                    <div className="flex items-center gap-1.5">
                      {[2, 4, 6, 8].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => {
                            setVariantCount(n);
                            setCustomCodesText('');
                          }}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-bold border transition-colors ${
                            variantCount === n && !customCodesText.trim()
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-blue-400'
                          }`}
                        >
                          {n} mã
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={variantCount}
                        onChange={(e) => {
                          setVariantCount(Math.max(1, Math.min(24, Number(e.target.value) || 4)));
                          setCustomCodesText('');
                        }}
                        className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-center text-xs font-bold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Start code */}
                  <div className="md:col-span-3 space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      Mã đề bắt đầu
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={9999}
                      value={startCode}
                      onChange={(e) => setStartCode(Number(e.target.value) || 101)}
                      disabled={Boolean(customCodesText.trim())}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 tabular-nums disabled:bg-slate-100 focus:border-blue-500 focus:outline-none"
                    />
                    <div className="text-[11px] text-slate-500">
                      VD: 101 → 101, 102, 103, 104...
                    </div>
                  </div>

                  {/* Custom codes override */}
                  <div className="md:col-span-5 space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      Hoặc tự nhập danh sách mã đề riêng (tùy chọn)
                    </label>
                    <input
                      type="text"
                      value={customCodesText}
                      onChange={(e) => setCustomCodesText(e.target.value)}
                      placeholder="VD: 132, 209, 357, 485 (để trống để tự đánh số)"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Shuffle mode & Checkboxes */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 border-t border-slate-200/80 items-start">
                  <div className="lg:col-span-7 space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      Quy tắc trộn thứ tự câu hỏi
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {SHUFFLE_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setShuffleMode(m.id)}
                          className={`text-left rounded-xl border p-2.5 transition-colors ${
                            shuffleMode === m.id
                              ? 'border-blue-600 bg-blue-50/90 text-blue-950 shadow-xs'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
                          }`}
                        >
                          <div className="text-xs font-bold leading-snug">{m.label}</div>
                          <div className="mt-1 text-[11px] text-slate-500 leading-relaxed">
                            {m.desc}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-5 space-y-2.5 lg:pt-5">
                    <label className="flex items-start gap-2 cursor-pointer select-none text-xs text-slate-800">
                      <input
                        type="checkbox"
                        checked={shuffleOptions}
                        onChange={(e) => setShuffleOptions(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>
                        <strong>Hoán vị phương án A / B / C / D</strong> (tự động giữ nguyên các câu có &quot;Tất cả đều đúng&quot;, &quot;Cả A và B&quot;)
                      </span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer select-none text-xs text-slate-800">
                      <input
                        type="checkbox"
                        checked={includeKeyInEachDocx}
                        onChange={(e) => setIncludeKeyInEachDocx(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>
                        In kèm đáp án ngắn ở cuối từng file mã đề (mặc định <strong>tắt</strong> để in phát thẳng cho học sinh)
                      </span>
                    </label>

                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleGenerateVariants()}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors shadow-xs"
                    >
                      {loading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCw className="h-4 w-4" />
                      )}
                      {variants.length > 0 ? 'Trộn lại bộ mã đề mới' : 'Trộn & Sinh các mã đề ngay'}
                    </button>
                  </div>
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
                  {error}
                </div>
              )}

              {/* Results Preview Area */}
              {variants.length > 0 && (
                <div className="space-y-4">
                  {/* Switch Tabs + Quick Export Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
                      <button
                        type="button"
                        onClick={() => setActiveTab('matrix')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors ${
                          activeTab === 'matrix'
                            ? 'bg-white text-blue-700 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <TableIcon className="h-3.5 w-3.5" />
                        Bảng Đáp Án Tổng Hợp ({variants.length} mã)
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('preview')}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors ${
                          activeTab === 'preview'
                            ? 'bg-white text-blue-700 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Xem Chi Tiết Từng Mã Đề
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyAnswerTable}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700 transition-colors"
                      >
                        {copiedMatrix ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedMatrix ? 'Đã chép đáp án' : 'Chép bảng đáp án'}
                      </button>

                      <button
                        type="button"
                        disabled={exportingKey}
                        onClick={handleDownloadAnswerKey}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50 transition-colors"
                      >
                        {exportingKey ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FileText className="h-3.5 w-3.5" />
                        )}
                        Tải Word Bảng Đáp Án
                      </button>
                    </div>
                  </div>

                  {/* TAB A: COMBINED ANSWER KEY TABLE */}
                  {activeTab === 'matrix' && (
                    <div className="rounded-2xl border border-slate-200 overflow-hidden bg-white">
                      <div className="overflow-x-auto">
                        <table className="w-full text-center border-collapse text-xs">
                          <thead>
                            <tr className="bg-blue-900 text-white font-bold">
                              <th className="py-2.5 px-3 border-r border-blue-800 w-16">Câu</th>
                              {variants.map((v) => (
                                <th key={v.code} className="py-2.5 px-3 border-r border-blue-800 last:border-r-0">
                                  <div className="flex flex-col items-center gap-1">
                                    <span>Mã {v.code}</span>
                                    <button
                                      type="button"
                                      disabled={exportingSingle === v.code}
                                      onClick={() => handleDownloadSingleCode(v)}
                                      className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-white/25 transition-colors"
                                      title={`Tải riêng file Word Mã đề ${v.code}`}
                                    >
                                      {exportingSingle === v.code ? (
                                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                      ) : (
                                        <Download className="h-2.5 w-2.5" />
                                      )}
                                      .docx
                                    </button>
                                  </div>
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 tabular-nums">
                            {Array.from({ length: maxQuestionCount }).map((_, qIdx) => {
                              const label = variants[0]?.answerLabels?.[qIdx] || `Câu ${qIdx + 1}`;
                              return (
                                <tr key={qIdx} className={qIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                                  <td className="py-2 px-3 font-bold text-slate-700 border-r border-slate-100 whitespace-nowrap">
                                    {label}
                                  </td>
                                  {variants.map((v) => (
                                    <td
                                      key={v.code}
                                      className="py-2 px-3 font-extrabold text-blue-700 border-r border-slate-100 last:border-r-0 whitespace-nowrap"
                                    >
                                      {v.answerKey[qIdx] ?? '—'}
                                    </td>
                                  ))}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* TAB B: DETAILED PREVIEW PER EXAM CODE */}
                  {activeTab === 'preview' && activeVariant && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {variants.map((v) => (
                            <button
                              key={v.code}
                              type="button"
                              onClick={() => setSelectedCode(v.code)}
                              className={`rounded-xl px-3 py-1.5 text-xs font-bold border transition-colors ${
                                activeVariant.code === v.code
                                  ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-blue-400'
                              }`}
                            >
                              Mã đề {v.code}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          disabled={exportingSingle === activeVariant.code}
                          onClick={() => handleDownloadSingleCode(activeVariant)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                        >
                          {exportingSingle === activeVariant.code ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          Tải riêng Mã đề {activeVariant.code} (.docx)
                        </button>
                      </div>

                      <div className="space-y-3 max-h-[45vh] overflow-y-auto pr-1">
                        {activeVariant.questions.map((q, idx) => {
                          const qType = q.questionType || 'mcq';
                          const rowLabel = activeVariant.answerLabels?.[idx] || `Câu ${idx + 1}`;
                          const typeTag =
                            qType === 'true_false'
                              ? 'Phần II · Đúng/Sai'
                              : qType === 'short_answer'
                                ? 'Phần III · Trả lời ngắn'
                                : qType === 'essay'
                                  ? 'Phần IV · Tự luận'
                                  : 'Phần I · Trắc nghiệm';
                          return (
                            <div
                              key={`${activeVariant.code}-${q.id}-${idx}`}
                              className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="text-xs font-extrabold text-blue-900">
                                  {rowLabel}{' '}
                                  <span className="ml-1 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                                    {typeTag}
                                  </span>{' '}
                                  <span className="font-semibold text-slate-500">
                                    ({q.difficulty})
                                  </span>
                                </div>
                                <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                                  Đáp án: {activeVariant.answerKey[idx] ?? '—'}
                                </span>
                              </div>
                              <div className="text-sm text-slate-900">
                                <MathText text={q.content} />
                              </div>
                              <MathDiagramPreview
                                role="question"
                                spec={q.visualSpec}
                                imageDataUrl={q.imageDataUrl}
                                canEdit={canDrawVisuals && Boolean(onGenerateVisual)}
                                generating={Boolean(generatingVisualIds?.has(q.id))}
                                onGenerate={
                                  onGenerateVisual
                                    ? (hint, styleCat) => {
                                        void onGenerateVisual(q, 'question', hint, styleCat);
                                      }
                                    : undefined
                                }
                                onUploadImage={
                                  onUploadVisual
                                    ? (dataUrl) => {
                                        void onUploadVisual(q, 'question', dataUrl);
                                      }
                                    : undefined
                                }
                                onRemove={
                                  onRemoveVisual
                                    ? () => {
                                        void onRemoveVisual(q, 'question');
                                      }
                                    : undefined
                                }
                                hideWhenEmpty={!canDrawVisuals || (qType !== 'essay' && !q.visualSpec && !q.imageDataUrl)}
                                compact
                              />

                              {qType === 'mcq' && (() => {
                                const cols = computeMcqOptionColumns(q.options);
                                const gridCls =
                                  cols === 4
                                    ? 'grid-cols-2 sm:grid-cols-4'
                                    : cols === 2
                                      ? 'grid-cols-1 sm:grid-cols-2'
                                      : 'grid-cols-1';
                                return (
                                  <div className={`grid ${gridCls} gap-1.5 pt-1`}>
                                    {q.options.map((opt, oIdx) => {
                                      const isCorrect = oIdx === q.correctIndex;
                                      return (
                                        <div
                                          key={oIdx}
                                          className={`rounded-lg border px-2.5 py-1.5 text-xs flex items-start gap-1.5 ${
                                            isCorrect
                                              ? 'border-emerald-300 bg-emerald-50 text-emerald-950 font-semibold'
                                              : 'border-slate-200 bg-white text-slate-700'
                                          }`}
                                        >
                                          <span className="font-bold shrink-0">
                                            {OPTION_LABELS[oIdx]}.
                                          </span>
                                          <MathText
                                            text={stripLeadingOptionPrefix(opt)}
                                            className="inline"
                                          />
                                        </div>
                                      );
                                    })}
                                  </div>
                                );
                              })()}

                              {qType === 'true_false' && Array.isArray(q.trueFalseItems) && (
                                <div className="space-y-1.5 pt-1">
                                  {q.trueFalseItems.map((item, sIdx) => (
                                    <div
                                      key={sIdx}
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs flex items-center justify-between gap-2"
                                    >
                                      <div className="flex items-start gap-1.5 text-slate-800">
                                        <span className="font-bold shrink-0">
                                          {['a', 'b', 'c', 'd'][sIdx]})
                                        </span>
                                        <MathText text={item.text} className="inline" />
                                      </div>
                                      <span
                                        className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold ${
                                          item.isTrue
                                            ? 'bg-emerald-100 text-emerald-800'
                                            : 'bg-rose-100 text-rose-700'
                                        }`}
                                      >
                                        {item.isTrue ? 'Đúng' : 'Sai'}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {qType === 'short_answer' && (
                                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-950">
                                  Đáp số trả lời ngắn:{' '}
                                  <strong className="font-extrabold">{q.shortAnswer || '—'}</strong>
                                </div>
                              )}

                              {qType === 'essay' && (
                                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2 text-xs text-amber-950">
                                  <div className="font-bold text-amber-900">
                                    Hướng dẫn chấm Tự luận ({q.points ?? 1.5} điểm):
                                  </div>
                                  <MathText text={q.explanation} />
                                  <MathDiagramPreview
                                    role="solution"
                                    spec={q.solutionVisualSpec}
                                    imageDataUrl={q.solutionImageDataUrl}
                                    canEdit={canDrawVisuals && Boolean(onGenerateVisual)}
                                    generating={Boolean(generatingVisualIds?.has(q.id))}
                                    onGenerate={
                                      onGenerateVisual
                                        ? (hint, styleCat) => {
                                            void onGenerateVisual(q, 'solution', hint, styleCat);
                                          }
                                        : undefined
                                    }
                                    onUploadImage={
                                      onUploadVisual
                                        ? (dataUrl) => {
                                            void onUploadVisual(q, 'solution', dataUrl);
                                          }
                                        : undefined
                                    }
                                    onRemove={
                                      onRemoveVisual
                                        ? () => {
                                            void onRemoveVisual(q, 'solution');
                                          }
                                        : undefined
                                    }
                                    compact
                                  />
                                </div>
                              )}

                              {qType !== 'essay' && (q.solutionVisualSpec || q.solutionImageDataUrl) && (
                                <MathDiagramPreview
                                  role="solution"
                                  spec={q.solutionVisualSpec}
                                  imageDataUrl={q.solutionImageDataUrl}
                                  canEdit={canDrawVisuals && Boolean(onGenerateVisual)}
                                  generating={Boolean(generatingVisualIds?.has(q.id))}
                                  onGenerate={
                                    onGenerateVisual
                                      ? (hint, styleCat) => {
                                          void onGenerateVisual(q, 'solution', hint, styleCat);
                                        }
                                      : undefined
                                  }
                                  onUploadImage={
                                    onUploadVisual
                                      ? (dataUrl) => {
                                          void onUploadVisual(q, 'solution', dataUrl);
                                        }
                                      : undefined
                                  }
                                  onRemove={
                                    onRemoveVisual
                                      ? () => {
                                          void onRemoveVisual(q, 'solution');
                                        }
                                      : undefined
                                  }
                                  compact
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer CTA */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="text-xs text-slate-600">
            Gói tải về gồm: <strong>{variants.length} file Word mã đề</strong> (chuẩn công thức MathType) +{' '}
            <strong>Đề gốc</strong> + <strong>Bảng đáp án Word &amp; Excel</strong>.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={exportingZip || variants.length === 0}
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:brightness-110 disabled:opacity-50 transition-all"
            >
              {exportingZip ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileArchive className="h-4 w-4" />
              )}
              Tải Trọn Bộ {variants.length} Mã Đề (.zip)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

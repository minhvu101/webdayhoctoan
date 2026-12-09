import React, { useRef, useState } from 'react';
import {
  FileText,
  Download,
  Sparkles,
  Loader2,
  Lock,
  Upload,
  X,
  Image as ImageIcon,
  CheckCircle2,
  BookOpen,
  FolderCheck,
  ArrowRight,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile, uploadFileInChunksToGemini } from '../lib/api.ts';
import { publishAutoClassifiedMaterial, type AutoClassificationResult } from '../lib/autoClassify.ts';
import {
  extractDocxInBrowser,
  fileToBase64,
  prepareImageForUpload,
  prepareLargePdfForGemini,
} from '../lib/clientDocExtractor.ts';
import { MathText } from './MathText.tsx';
import { useToast } from './ToastProvider.tsx';
import type { GradeLevel, LessonPlanData, ReferenceDocumentInput, User } from '../types.ts';

interface LessonPlanStudioProps {
  user: User | null;
  onRequireTeacherLogin: () => void;
  onOpenMaterials?: () => void;
}

interface AttachedFile extends ReferenceDocumentInput {
  id: string;
  sizeBytes: number;
  kind: 'pdf' | 'image' | 'docx' | 'text';
  rawFile?: File;
  cachedTopic?: string;
}

const MAX_FILES = 3;
const MAX_FILE_SIZE_BYTES = 250 * 1024 * 1024; // 250MB per file
const INLINE_BINARY_THRESHOLD_BYTES = 1.2 * 1024 * 1024; // Files > 1.2MB stream cleanly in 3MB chunks

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const LessonPlanStudio: React.FC<LessonPlanStudioProps> = ({
  user,
  onRequireTeacherLogin,
  onOpenMaterials,
}) => {
  const [topic, setTopic] = useState('Tính đơn điệu và cực trị của hàm số');
  const [grade, setGrade] = useState<GradeLevel>('12');
  const [duration, setDuration] = useState('2 tiết (90 phút)');
  const [textbook, setTextbook] = useState('Kết nối tri thức với cuộc sống');
  const [extraNotes, setExtraNotes] = useState('');

  // Reference materials state
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  const [referenceText, setReferenceText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [strictFollowDocs, setStrictFollowDocs] = useState(true);
  const [autoPublish, setAutoPublish] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  const [plan, setPlan] = useState<LessonPlanData | null>(null);
  const [autoPublishResult, setAutoPublishResult] = useState<AutoClassificationResult | null>(null);
  const [autoPublishWarning, setAutoPublishWarning] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportSuccess, setExportSuccess] = useState('');
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { showToast } = useToast();

  const isTeacher = user?.role === 'teacher';

  const processFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError('');

    const remainingSlots = MAX_FILES - attachedFiles.length;
    if (remainingSlots <= 0) {
      setError(`Chỉ đính kèm tối đa ${MAX_FILES} tài liệu tham khảo cho mỗi lần soạn.`);
      return;
    }

    const filesToAdd = Array.from(fileList).slice(0, remainingSlots);
    const newlyAttached: AttachedFile[] = [];

    for (const file of filesToAdd) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
        setError(`Tệp "${file.name}" ở định dạng .doc cũ. Vui lòng chuyển sang .docx hoặc .pdf trước khi tải lên.`);
        continue;
      }

      const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
      const isDocx =
        file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
        lower.endsWith('.docx');
      const isImage = file.type.startsWith('image/');
      const isText =
        lower.endsWith('.txt') ||
        lower.endsWith('.md') ||
        lower.endsWith('.csv') ||
        file.type.startsWith('text/');

      if (!isPdf && !isDocx && !isImage && !isText) {
        setError(`Định dạng tệp "${file.name}" chưa hỗ trợ. Vui lòng dùng PDF, Word (.docx), Ảnh chụp (.png/.jpg) hoặc .txt/.md.`);
        continue;
      }

      if (file.size > MAX_FILE_SIZE_BYTES) {
        setError(`Tệp "${file.name}" (${formatFileSize(file.size)}) vượt quá giới hạn 250 MB/tệp.`);
        continue;
      }

      const fileId = `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      try {
        if (isDocx) {
          const extracted = await extractDocxInBrowser(file, file.name, { skipImages: true });
          if (!extracted.text.trim()) {
            setError(
              `Tệp Word "${file.name}" không có văn bản đọc được (có thể chỉ chứa ảnh chụp). Thầy/cô vui lòng lưu tệp thành .pdf để AI đọc trực tiếp nhé.`
            );
            continue;
          }
          newlyAttached.push({
            id: fileId,
            fileName: file.name,
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            rawText: extracted.text.slice(0, 55000),
            sizeBytes: file.size,
            kind: 'docx',
          });
        } else if (isText) {
          const text = await file.text();
          newlyAttached.push({
            id: fileId,
            fileName: file.name,
            mimeType: file.type || 'text/plain',
            rawText: text.slice(0, 55000),
            sizeBytes: file.size,
            kind: 'text',
          });
        } else if (isImage) {
          const prepared = await prepareImageForUpload(file, 2000, 1.0 * 1024 * 1024);
          const approxBytes = Math.round((prepared.base64.length * 3) / 4);
          if (approxBytes > INLINE_BINARY_THRESHOLD_BYTES) {
            newlyAttached.push({
              id: fileId,
              fileName: file.name,
              mimeType: file.type || 'image/jpeg',
              rawFile: file,
              sizeBytes: file.size,
              kind: 'image',
            });
          } else {
            newlyAttached.push({
              id: fileId,
              fileName: file.name,
              mimeType: prepared.mimeType,
              contentBase64: prepared.base64,
              sizeBytes: file.size,
              kind: 'image',
            });
          }
        } else {
          // Keep large PDFs as File handle and stream via chunked upload during generation
          newlyAttached.push({
            id: fileId,
            fileName: file.name,
            mimeType: 'application/pdf',
            rawFile: file,
            sizeBytes: file.size,
            kind: 'pdf',
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : `Lỗi đọc tệp ${file.name}`);
      }
    }

    if (newlyAttached.length > 0) {
      setAttachedFiles((prev) => [...prev, ...newlyAttached]);
    }
  };

  const handleRemoveFile = (id: string) => {
    setAttachedFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }
    setError('');
    setExportSuccess('');
    setAutoPublishResult(null);
    setAutoPublishWarning('');
    setUploadStatus('');
    setLoading(true);
    try {
      const preparedFiles = [...attachedFiles];
      let inlineBinaryBudgetBytes = 0;

      for (let i = 0; i < preparedFiles.length; i++) {
        const f = preparedFiles[i];
        if ((f.kind === 'pdf' || f.kind === 'image') && f.rawFile) {
          const isLargePdf = f.kind === 'pdf' && f.sizeBytes > 3 * 1024 * 1024;
          const topicKey = topic.trim().toLowerCase();
          if (f.fileUri && (!isLargePdf || f.cachedTopic === topicKey)) continue;

          const shouldUseChunkedUpload =
            f.sizeBytes > INLINE_BINARY_THRESHOLD_BYTES ||
            inlineBinaryBudgetBytes + f.sizeBytes > 1.8 * 1024 * 1024;

          if (shouldUseChunkedUpload) {
            let blobToUpload: Blob = f.rawFile;
            let uploadMime = f.mimeType || (f.kind === 'pdf' ? 'application/pdf' : 'image/jpeg');
            let pdfDigestText = f.rawText || '';

            if (isLargePdf) {
              const pdfPrep = await prepareLargePdfForGemini(f.rawFile, topic, (stageText) => {
                setUploadStatus(stageText);
              });
              blobToUpload = pdfPrep.uploadBlob;
              uploadMime = pdfPrep.uploadMimeType;
              if (pdfPrep.extractedText) {
                pdfDigestText = pdfPrep.extractedText;
              }
            }

            setUploadStatus(`Đang tải tài liệu "${f.fileName}" lên AI (0%)...`);
            try {
              const uploaded = await uploadFileInChunksToGemini(
                blobToUpload,
                f.fileName,
                uploadMime,
                (pct, phase) => {
                  setUploadStatus(
                    phase === 'processing' || pct >= 99
                      ? `AI đang lập chỉ mục tài liệu "${f.fileName}"...`
                      : `Đang tải tài liệu "${f.fileName}" lên AI (${pct}%)...`
                  );
                },
                topic
              );
              const finalText = pdfDigestText || uploaded.extractedText || f.rawText;
              preparedFiles[i] = {
                ...f,
                fileUri: uploaded.fileUri,
                mimeType: uploaded.mimeType,
                contentBase64: undefined,
                ...(finalText ? { rawText: finalText } : {}),
                cachedTopic: topicKey,
              };
              // Cache fileUri on component state so subsequent runs skip re-uploading
              const cachedId = f.id;
              setAttachedFiles((prev) =>
                prev.map((item) =>
                  item.id === cachedId
                    ? {
                        ...item,
                        fileUri: uploaded.fileUri,
                        mimeType: uploaded.mimeType,
                        ...(finalText ? { rawText: finalText } : {}),
                        cachedTopic: topicKey,
                      }
                    : item
                )
              );
            } catch (uploadErr) {
              if (pdfDigestText.trim().length >= 1200) {
                preparedFiles[i] = {
                  ...f,
                  fileUri: undefined,
                  contentBase64: undefined,
                  rawText: pdfDigestText,
                  cachedTopic: topicKey,
                };
              } else {
                throw uploadErr;
              }
            }
          } else if (!f.contentBase64) {
            const base64 = await fileToBase64(f.rawFile);
            inlineBinaryBudgetBytes += f.sizeBytes;
            preparedFiles[i] = { ...f, contentBase64: base64 };
          } else {
            inlineBinaryBudgetBytes += f.sizeBytes;
          }
        } else if (f.kind === 'image' && f.contentBase64) {
          inlineBinaryBudgetBytes += Math.round((f.contentBase64.length * 3) / 4);
        }
      }

      setUploadStatus('AI đang đọc tài liệu & soạn giáo án...');

      const referenceDocs: ReferenceDocumentInput[] = preparedFiles.map((f) => ({
        fileName: f.fileName,
        mimeType: f.mimeType,
        ...(f.fileUri ? { fileUri: f.fileUri } : {}),
        ...(f.contentBase64 && !f.fileUri ? { contentBase64: f.contentBase64 } : {}),
        ...(f.rawText ? { rawText: f.rawText } : {}),
      }));

      const hasExtractedRefText = referenceDocs.some(
        (doc) => Boolean(doc.rawText && doc.rawText.trim().length >= 500)
      );
      const retryWaitSeconds = [3, 6, 10, 14];
      let res: { plan: LessonPlanData } | null = null;
      for (let wave = 0; wave <= retryWaitSeconds.length; wave += 1) {
        const preferTextOnly = wave >= 1 && hasExtractedRefText;
        try {
          if (wave > 0) {
            setUploadStatus(
              `AI đang soạn giáo án (tự động thử lại lần ${wave + 1}/${retryWaitSeconds.length + 1}${preferTextOnly ? ' · tối ưu đọc văn bản' : ''})...`
            );
          }
          res = await apiFetch<{ plan: LessonPlanData }>('/api/ai/lesson-plan', {
            method: 'POST',
            body: JSON.stringify({
              topic,
              grade,
              duration,
              textbook,
              extraNotes,
              referenceDocs: preferTextOnly
                ? referenceDocs.map((d) =>
                    d.rawText && d.rawText.trim().length >= 500
                      ? { fileName: d.fileName, mimeType: d.mimeType, rawText: d.rawText }
                      : d
                  )
                : referenceDocs,
              referenceText: referenceText.trim() || undefined,
              strictFollowDocs,
              preferTextOnly,
            }),
          });
          break;
        } catch (waveErr) {
          const msg = (waveErr instanceof Error ? waveErr.message : String(waveErr || '')).toLowerCase();
          if (msg.includes('đường dẫn tệp ai') || msg.includes('định danh tệp')) {
            setAttachedFiles((prev) => prev.map((item) => ({ ...item, fileUri: undefined, cachedTopic: undefined })));
          }
          const transient =
            msg.includes('quá tải') ||
            msg.includes('503') ||
            msg.includes('504') ||
            msg.includes('502') ||
            msg.includes('429') ||
            msg.includes('giới hạn lượt gọi') ||
            msg.includes('quá thời gian chờ') ||
            msg.includes('gián đoạn') ||
            msg.includes('unavailable') ||
            msg.includes('high demand') ||
            msg.includes('timeout');
          if (!transient || wave === retryWaitSeconds.length) {
            throw waveErr;
          }
          const waitSec = retryWaitSeconds[wave];
          for (let sec = waitSec; sec > 0; sec -= 1) {
            setUploadStatus(`Máy chủ AI đang đông, tự động thử lại sau ${sec} giây (lần ${wave + 2}/${retryWaitSeconds.length + 1})...`);
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      }
      if (!res?.plan) {
        throw new Error('Không nhận được dữ liệu kế hoạch bài dạy từ máy chủ AI.');
      }
      setPlan(res.plan);

      if (autoPublish) {
        try {
          const published = await publishAutoClassifiedMaterial({
            kind: 'lesson-plan',
            title: res.plan.title || topic,
            gradeHint: res.plan.grade || grade,
            user,
            plan: res.plan,
          });
          setAutoPublishResult(published.classification);
          showToast({
            variant: 'success',
            title: 'Đã lưu vào Kho học liệu',
            description:
              'Kế hoạch bài dạy Word đã được lưu thành công vào Kho học liệu và tự động phân loại theo cấu trúc hệ thống.',
            classification: published.classification,
            actionLabel: onOpenMaterials ? 'Xem trong Kho học liệu' : undefined,
            onAction: onOpenMaterials,
          });
        } catch (pubErr) {
          setAutoPublishWarning(
            pubErr instanceof Error
              ? `Đã soạn xong giáo án nhưng chưa lưu tự động lên Kho học liệu: ${pubErr.message}`
              : 'Đã soạn xong giáo án nhưng chưa lưu tự động lên Kho học liệu.'
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tạo kế hoạch bài dạy.');
    } finally {
      setLoading(false);
      setUploadStatus('');
    }
  };

  const handleExportWord = async () => {
    if (!plan) return;
    setExporting(true);
    setError('');
    setExportSuccess('');
    try {
      const safeName = `KHBD-Toan-${plan.grade}-${Date.now()}.docx`;
      await downloadBinaryFile('/api/export/lesson-plan-docx', safeName, {
        method: 'POST',
        body: JSON.stringify({ plan }),
      });
      setExportSuccess(
        `Đã tải xuống tệp "${safeName}". Thầy/cô mở thư mục Tải xuống (Downloads) hoặc thanh tải về trên trình duyệt để mở bằng Microsoft Word.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất file Word.');
    } finally {
      setExporting(false);
    }
  };

  const hasAnyReference = attachedFiles.length > 0 || referenceText.trim().length > 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Configuration Form */}
      <form
        onSubmit={handleGenerate}
        className="lg:col-span-4 rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm space-y-4 h-fit"
      >
        <div>
          <h1 className="text-xl font-bold text-slate-900">Tạo Kế Hoạch Bài Dạy Word</h1>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Soạn giáo án chuẩn Công văn 5512 với công thức toán OMML bản quyền Microsoft Word — đảm bảo không lỗi font hay ký hiệu.
          </p>
        </div>

        {!isTeacher && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-amber-900">
              <Lock className="h-4 w-4 shrink-0 text-amber-600" />
              <span>Đăng nhập tài khoản Giáo viên để soạn & xuất Word</span>
            </div>
            <button
              type="button"
              onClick={onRequireTeacherLogin}
              className="rounded-lg bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
            >
              Đăng nhập GV
            </button>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Tên bài dạy / Chủ đề</label>
          <input
            type="text"
            required
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="VD: Nguyên hàm và tích phân"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Khối lớp</label>
            <select
              value={grade}
              onChange={(e) => setGrade(e.target.value as GradeLevel)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            >
              <option value="10">Toán 10</option>
              <option value="11">Toán 11</option>
              <option value="12">Toán 12</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Thời lượng</label>
            <input
              type="text"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Bộ sách giáo khoa</label>
          <select
            value={textbook}
            onChange={(e) => setTextbook(e.target.value)}
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
          >
            <option value="Kết nối tri thức với cuộc sống">Kết nối tri thức với cuộc sống</option>
            <option value="Chân trời sáng tạo">Chân trời sáng tạo</option>
            <option value="Cánh diều">Cánh diều</option>
          </select>
        </div>

        {/* Upload Reference Materials for Grounded AI Lesson Planning */}
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-bold text-blue-900">
              <BookOpen className="h-3.5 w-3.5 text-blue-600" />
              Tài liệu chuẩn cho AI tham khảo
            </label>
            <span className="text-[11px] font-medium text-blue-700">
              {attachedFiles.length}/{MAX_FILES} tệp
            </span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            Tải trang SGK, giáo án mẫu hoặc đề cương để AI soạn bám sát chính xác định nghĩa, ví dụ và chuẩn kiến thức.
          </p>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt,.md,.csv,image/png,image/jpeg,image/webp"
            onChange={(e) => {
              processFiles(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />

          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              processFiles(e.dataTransfer.files);
            }}
            className={`cursor-pointer rounded-xl border-2 border-dashed px-3 py-3 text-center transition-colors ${
              isDragging
                ? 'border-blue-500 bg-blue-100/70'
                : 'border-blue-300/80 bg-white hover:border-blue-400 hover:bg-blue-50/50'
            }`}
          >
            <Upload className="h-5 w-5 text-blue-600 mx-auto mb-1" />
            <div className="text-xs font-semibold text-blue-900">
              Nhấn để chọn hoặc kéo thả tài liệu
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Hỗ trợ PDF, Word (.docx), Ảnh SGK (PNG/JPG), TXT · Tối đa 250MB/tệp
            </div>
          </div>

          {attachedFiles.length > 0 && (
            <div className="space-y-1.5">
              {attachedFiles.map((file) => {
                const isImage = file.mimeType.startsWith('image/');
                return (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isImage ? (
                        <ImageIcon className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                      )}
                      <span className="truncate text-xs font-medium text-slate-800">
                        {file.fileName}
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0">
                        ({formatFileSize(file.sizeBytes)})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveFile(file.id)}
                      className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors shrink-0"
                      title="Gỡ tài liệu"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setShowPasteBox((v) => !v)}
              className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 underline underline-offset-2"
            >
              {showPasteBox ? 'Ẩn khung dán nội dung' : '+ Hoặc dán trực tiếp nội dung kiến thức'}
            </button>
          </div>

          {showPasteBox && (
            <textarea
              rows={3}
              value={referenceText}
              onChange={(e) => setReferenceText(e.target.value)}
              placeholder="Dán đoạn lý thuyết, định lý, ví dụ mẫu từ SGK hoặc tài liệu chuyên môn..."
              className="w-full rounded-xl border border-blue-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />
          )}

          {hasAnyReference && (
            <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={strictFollowDocs}
                onChange={(e) => setStrictFollowDocs(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-[11px] font-medium text-slate-700 leading-snug">
                Bám sát chặt chẽ định nghĩa, ký hiệu & ví dụ trong tài liệu tải lên
              </span>
            </label>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Lưu ý sư phạm thêm (tuỳ chọn)</label>
          <textarea
            rows={2}
            value={extraNotes}
            onChange={(e) => setExtraNotes(e.target.value)}
            placeholder="VD: Tập trung vào bài toán thực tế, có phiếu học tập nhóm..."
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <label className="flex items-start gap-2 rounded-xl border border-teal-200 bg-teal-50/60 p-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoPublish}
            onChange={(e) => setAutoPublish(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
          />
          <span className="text-xs font-medium text-teal-950 leading-snug">
            Tự động phân loại theo khối, chương & cập nhật lên Kho Học Liệu ngay sau khi soạn
          </span>
        </label>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] py-2.5 text-sm font-bold text-white shadow-sm hover:brightness-110 transition-all disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {loading ? uploadStatus || 'AI đang đọc tài liệu & soạn giáo án...' : 'Tạo Kế Hoạch Bài Dạy AI'}
        </button>
      </form>

      {/* Preview & Export Word Panel */}
      <section className="lg:col-span-8 rounded-2xl border border-blue-200/80 bg-white p-6 shadow-sm min-h-[540px]">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-blue-100">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-blue-600" />
            <h2 className="font-bold text-slate-900">Xem trước Kế Hoạch Bài Dạy (Công văn 5512)</h2>
          </div>

          {plan && (
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportWord}
              className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Xuất file Word (.docx chuẩn công thức)
            </button>
          )}
        </div>

        {autoPublishResult && plan && (
          <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-teal-950">
            <div className="flex items-start gap-2.5">
              <FolderCheck className="h-4 w-4 text-teal-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Đã tự động phân loại & cập nhật lên Kho Học Liệu</div>
                <div className="mt-0.5 text-[11px] font-medium text-teal-800">
                  {autoPublishResult.summaryPath}
                </div>
              </div>
            </div>
            {onOpenMaterials && (
              <button
                type="button"
                onClick={onOpenMaterials}
                className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
              >
                Xem trong Kho học liệu
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {autoPublishWarning && plan && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            {autoPublishWarning}
          </div>
        )}

        {exportSuccess && plan && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 flex items-start gap-2.5 text-xs text-emerald-900">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{exportSuccess}</span>
          </div>
        )}

        {!plan && !loading && (
          <div className="h-[420px] flex flex-col items-center justify-center text-center px-4">
            <FileText className="h-12 w-12 text-blue-200 mb-3" />
            <div className="text-base font-semibold text-slate-800">
              Chưa có kế hoạch bài dạy nào được tạo
            </div>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Nhập tên bài dạy ở cột bên trái, có thể tải thêm trang SGK/giáo án mẫu (PDF, Word, ảnh) để AI đối chiếu chính xác và nhấn "Tạo Kế Hoạch Bài Dạy AI".
            </p>
          </div>
        )}

        {loading && (
          <div className="h-[420px] flex flex-col items-center justify-center text-blue-700 gap-3 text-center px-4">
            <Loader2 className="h-8 w-8 animate-spin" />
            <div className="text-sm font-medium">
              {hasAnyReference
                ? 'AI đang đọc kỹ tài liệu tải lên, đối chiếu kiến thức và biên soạn giáo án chuẩn 5512...'
                : 'Đang biên soạn giáo án chuẩn 4 hoạt động và công thức LaTeX...'}
            </div>
          </div>
        )}

        {plan && !loading && (
          <div className="mt-5 space-y-6 text-sm text-slate-700">
            <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-4">
              <div className="text-lg font-extrabold text-blue-900">{plan.title}</div>
              <div className="mt-1 text-xs text-slate-600">
                Toán {plan.grade} · {plan.textbook} · {plan.duration}
              </div>
              {plan.referencedSources && plan.referencedSources.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 border border-teal-200 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                    <CheckCircle2 className="h-3 w-3 text-teal-600" />
                    Đã bám sát {plan.referencedSources.length} tài liệu:
                  </span>
                  {plan.referencedSources.map((src, i) => (
                    <span
                      key={i}
                      className="rounded-full bg-white border border-blue-200 px-2.5 py-0.5 text-[11px] font-medium text-blue-800"
                    >
                      {src}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <h3 className="font-bold text-blue-800 text-base">I. MỤC TIÊU</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="font-semibold text-slate-900 mb-2">1. Kiến thức</div>
                  <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                    {plan.objectives.knowledge.map((k, i) => (
                      <li key={i}><MathText text={k} /></li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="font-semibold text-slate-900 mb-2">2. Năng lực</div>
                  <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                    {plan.objectives.competencies.map((c, i) => (
                      <li key={i}><MathText text={c} /></li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="font-semibold text-slate-900 mb-2">3. Phẩm chất</div>
                  <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                    {plan.objectives.qualities.map((q, i) => (
                      <li key={i}><MathText text={q} /></li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <div>
              <h3 className="font-bold text-blue-800 text-base mb-2">II. THIẾT BỊ DẠY HỌC & HỌC LIỆU</h3>
              <ul className="space-y-1 text-xs text-slate-700 list-disc pl-5">
                {plan.equipment.map((eq, i) => (
                  <li key={i}><MathText text={eq} /></li>
                ))}
              </ul>
            </div>

            <div className="space-y-4">
              <h3 className="font-bold text-blue-800 text-base">III. TIẾN TRÌNH DẠY HỌC</h3>
              {plan.activities.map((act, idx) => (
                <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                  <div className="font-bold text-blue-900">{act.name}</div>
                  <div className="text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Mục tiêu: </span>
                    <MathText text={act.objective} className="inline" />
                  </div>
                  <div className="text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Nội dung: </span>
                    <MathText text={act.content} />
                  </div>
                  <div className="text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Sản phẩm: </span>
                    <MathText text={act.product} />
                  </div>
                  <div className="text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Tổ chức thực hiện: </span>
                    <MathText text={act.implementation} />
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-4">
              <h3 className="font-bold text-blue-800 mb-1.5">IV. HƯỚNG DẪN TỰ HỌC Ở NHÀ</h3>
              <div className="text-xs text-slate-700"><MathText text={plan.homework} /></div>
            </div>

            {exportSuccess && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 flex items-start gap-2.5 text-xs text-emerald-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{exportSuccess}</span>
              </div>
            )}

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-emerald-950">
                  Đã kiểm tra giáo án chuẩn xác?
                </div>
                <div className="text-xs text-emerald-800">
                  Nhấn tải về để lưu file Word (.docx) kèm công thức toán OMML chỉnh sửa trực tiếp trên máy tính.
                </div>
              </div>
              <button
                type="button"
                disabled={exporting}
                onClick={handleExportWord}
                className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                Tải file Word (.docx) về máy
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};

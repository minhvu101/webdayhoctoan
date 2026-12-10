import React, { useRef, useState } from 'react';
import {
  Camera,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  RotateCw,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import type { EssayAttachment } from '../types.ts';

const MAX_FILES_PER_SECTION = 4;
const MAX_TOTAL_BYTES = 550 * 1024; // Keep well below Firestore 1MB document limit
const MAX_DOC_FILE_BYTES = 320 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  return Math.floor((base64.length * 3) / 4);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Không đọc được tệp ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function compressImageFile(file: File): Promise<{ dataUrl: string; mimeType: string; size: number }> {
  const rawUrl = await readFileAsDataUrl(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new window.Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`Không thể xử lý ảnh ${file.name}`));
    el.src = rawUrl;
  });

  const maxDims = [1280, 1024, 840];
  const qualities = [0.76, 0.62, 0.48];
  let bestUrl = rawUrl;
  let bestSize = estimateDataUrlBytes(rawUrl);

  for (const maxDim of maxDims) {
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || 800) * scale));
    const height = Math.max(1, Math.round((img.height || 600) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const q of qualities) {
      const candidate = canvas.toDataURL('image/jpeg', q);
      const sz = estimateDataUrlBytes(candidate);
      bestUrl = candidate;
      bestSize = sz;
      if (sz <= 135 * 1024) {
        return { dataUrl: bestUrl, mimeType: 'image/jpeg', size: bestSize };
      }
    }
  }

  return { dataUrl: bestUrl, mimeType: 'image/jpeg', size: bestSize };
}

interface EssayImageLightboxProps {
  attachment: EssayAttachment | null;
  onClose: () => void;
}

export const EssayImageLightbox: React.FC<EssayImageLightboxProps> = ({ attachment, onClose }) => {
  const [rotation, setRotation] = useState(0);

  if (!attachment) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/85 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="relative flex flex-col max-w-5xl w-full max-h-[92vh] rounded-2xl bg-slate-900 border border-slate-700 overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-800/90 border-b border-slate-700 text-white">
          <div className="text-xs font-semibold truncate max-w-[60%]">
            {attachment.name} ({formatBytes(attachment.size)})
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-600 bg-slate-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-600"
            >
              <RotateCw className="h-3.5 w-3.5" />
              Xoay 90°
            </button>
            <a
              href={attachment.dataUrl}
              download={attachment.name}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <Download className="h-3.5 w-3.5" />
              Tải về
            </a>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-slate-950">
          <img
            src={attachment.dataUrl}
            alt={attachment.name}
            className="max-h-[78vh] max-w-full object-contain rounded-lg transition-transform duration-200"
            style={{ transform: `rotate(${rotation}deg)` }}
          />
        </div>
      </div>
    </div>
  );
};

interface EssayAttachmentGalleryProps {
  attachments: EssayAttachment[];
  onRemove?: (id: string) => void;
  emptyLabel?: string;
}

export const EssayAttachmentGallery: React.FC<EssayAttachmentGalleryProps> = ({
  attachments,
  onRemove,
  emptyLabel,
}) => {
  const [previewItem, setPreviewItem] = useState<EssayAttachment | null>(null);

  if (attachments.length === 0) {
    return emptyLabel ? (
      <div className="text-xs text-slate-500 italic">{emptyLabel}</div>
    ) : null;
  }

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {attachments.map((att) => {
          const isImage = att.mimeType.startsWith('image/');
          return (
            <div
              key={att.id}
              className="rounded-xl border border-slate-200 bg-white p-2.5 flex items-center gap-3 shadow-2xs"
            >
              {isImage ? (
                <button
                  type="button"
                  onClick={() => setPreviewItem(att)}
                  className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 group"
                  title="Bấm để phóng to ảnh bài làm"
                >
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/40 flex items-center justify-center transition-colors">
                    <ZoomIn className="h-4 w-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                  </span>
                </button>
              ) : (
                <div className="h-14 w-14 shrink-0 rounded-lg border border-blue-200 bg-blue-50 flex items-center justify-center text-blue-700">
                  <FileText className="h-6 w-6" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900 truncate">{att.name}</div>
                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {isImage ? 'Ảnh bài làm' : 'Tệp đính kèm'} · {formatBytes(att.size)}
                </div>
                <div className="flex items-center gap-2 mt-1">
                  {isImage ? (
                    <button
                      type="button"
                      onClick={() => setPreviewItem(att)}
                      className="text-[11px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                    >
                      <ImageIcon className="h-3 w-3" />
                      Xem ảnh lớn
                    </button>
                  ) : (
                    <a
                      href={att.dataUrl}
                      download={att.name}
                      className="text-[11px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                    >
                      <Download className="h-3 w-3" />
                      Tải về xem
                    </a>
                  )}
                </div>
              </div>

              {onRemove && (
                <button
                  type="button"
                  onClick={() => onRemove(att.id)}
                  title="Xóa tệp bài làm này"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors shrink-0"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <EssayImageLightbox attachment={previewItem} onClose={() => setPreviewItem(null)} />
    </>
  );
};

interface EssayWorkUploaderProps {
  attachments: EssayAttachment[];
  onChange: (next: EssayAttachment[]) => void;
  disabled?: boolean;
  totalUsedBytesAllSections?: number;
  requiredHighlight?: boolean;
}

export const EssayWorkUploader: React.FC<EssayWorkUploaderProps> = ({
  attachments,
  onChange,
  disabled = false,
  totalUsedBytesAllSections = 0,
  requiredHighlight = true,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [processing, setProcessing] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setUploadError('');
    setProcessing(true);
    try {
      const nextList = [...attachments];
      let runningBytes = Math.max(
        totalUsedBytesAllSections,
        attachments.reduce((s, a) => s + a.size, 0)
      );

      for (const file of files) {
        if (nextList.length >= MAX_FILES_PER_SECTION) {
          setUploadError(`Mỗi câu tự luận chỉ tải tối đa ${MAX_FILES_PER_SECTION} ảnh hoặc tệp.`);
          break;
        }

        const isImage =
          file.type.startsWith('image/') ||
          /\.(jpg|jpeg|png|webp|bmp|gif)$/i.test(file.name);
        const isAllowedDoc =
          /\.(pdf|doc|docx)$/i.test(file.name) ||
          file.type === 'application/pdf' ||
          file.type === 'application/msword' ||
          file.type ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

        if (!isImage && !isAllowedDoc) {
          setUploadError(
            `Tệp "${file.name}" chưa đúng định dạng. Em hãy chọn ảnh chụp bài làm (JPG, PNG, WEBP) hoặc tệp PDF, Word (.doc, .docx).`
          );
          continue;
        }

        let item: EssayAttachment;
        if (isImage) {
          const compressed = await compressImageFile(file);
          if (runningBytes + compressed.size > MAX_TOTAL_BYTES) {
            setUploadError(
              'Tổng dung lượng ảnh bài làm vượt mức tối đa (~550 KB). Em hãy xóa bớt ảnh cũ hoặc chụp gọn lại trang giấy.'
            );
            break;
          }
          item = {
            id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name.replace(/\.[^.]+$/, '') + '.jpg',
            mimeType: compressed.mimeType,
            size: compressed.size,
            dataUrl: compressed.dataUrl,
          };
        } else {
          if (file.size > MAX_DOC_FILE_BYTES) {
            setUploadError(
              `Tệp "${file.name}" nặng ${formatBytes(file.size)} (giới hạn tệp PDF/Word tối đa 320 KB). Em nên chụp ảnh bài làm tải lên sẽ tự nén nhẹ và rõ nét ngay!`
            );
            continue;
          }
          const dataUrl = await readFileAsDataUrl(file);
          const sz = estimateDataUrlBytes(dataUrl);
          if (runningBytes + sz > MAX_TOTAL_BYTES) {
            setUploadError('Tổng dung lượng tệp đính kèm vượt mức cho phép (~550 KB).');
            break;
          }
          item = {
            id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: sz,
            dataUrl,
          };
        }

        runningBytes += item.size;
        nextList.push(item);
      }

      onChange(nextList);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Không thể xử lý tệp tải lên.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div
      className={`rounded-xl border p-3.5 space-y-3 ${
        attachments.length > 0
          ? 'border-emerald-200 bg-emerald-50/40'
          : requiredHighlight
            ? 'border-amber-300 bg-amber-50/60'
            : 'border-slate-200 bg-slate-50/70'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="space-y-0.5">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <Camera className="h-4 w-4 text-amber-700 shrink-0" />
            <span>Nộp ảnh / tệp bài làm tự luận</span>
            {attachments.length > 0 ? (
              <span className="text-[11px] font-semibold text-emerald-700">
                (Đã tải {attachments.length} tệp ✓)
              </span>
            ) : (
              requiredHighlight && (
                <span className="text-[11px] font-semibold text-rose-700">
                  (Bắt buộc tải bài làm lên mới nộp được)
                </span>
              )
            )}
          </div>
          <p className="text-[11px] text-slate-600">
            Chụp ảnh bài viết tay (JPG, PNG) hoặc chọn tệp PDF / Word (.docx). Ảnh chụp từ điện thoại sẽ tự động nén nhẹ rõ nét.
          </p>
        </div>

        {!disabled && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf,.doc,.docx"
              multiple
              onChange={handleFilesSelected}
              className="hidden"
            />
            <button
              type="button"
              disabled={processing || attachments.length >= MAX_FILES_PER_SECTION}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 shadow-2xs disabled:opacity-50 shrink-0"
            >
              {processing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              {processing ? 'Đang xử lý ảnh...' : 'Tải bài làm lên'}
            </button>
          </>
        )}
      </div>

      {uploadError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {uploadError}
        </div>
      )}

      <EssayAttachmentGallery
        attachments={attachments}
        onRemove={
          disabled ? undefined : (id) => onChange(attachments.filter((item) => item.id !== id))
        }
      />
    </div>
  );
};

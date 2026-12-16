import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { compressImageFileToDataUrl } from '../lib/imageUploadHelper.ts';
import {
  hasTrue3DCoordinates,
  renderSlideVisualSvg,
  svgStringToPngDataUrl,
} from '../lib/mathDiagramSvg.ts';
import type { SlideVisualSpec, SlideVisualViewAngle } from '../types.ts';

export type VisualStyleCategory =
  | 'auto'
  | 'geometry_2d'
  | 'geometry_3d'
  | 'coordinate_graph'
  | 'real_world_model';

interface MathDiagramPreviewProps {
  spec?: SlideVisualSpec;
  imageDataUrl?: string;
  role?: 'question' | 'solution';
  title?: string;
  canEdit?: boolean;
  generating?: boolean;
  onGenerate?: (customHint?: string, styleCategory?: VisualStyleCategory) => void;
  onUploadImage?: (dataUrl: string) => void;
  onRemove?: () => void;
  compact?: boolean;
  hideWhenEmpty?: boolean;
}

const KIND_LABELS: Record<SlideVisualSpec['kind'], string> = {
  geometry_3d: 'Hình học không gian 3D',
  geometry_2d: 'Hình học phẳng / Oxy',
  real_world_model: 'Mô hình bài toán thực tế',
  coordinate_graph: 'Đồ thị hàm số',
  number_line: 'Trục xét dấu / Bảng dấu',
  flow_diagram: 'Sơ đồ bước giải',
  roadmap_stages: 'Lộ trình giải toán',
  mind_map: 'Sơ đồ tư duy',
};

const CATEGORY_OPTIONS: Array<{ value: VisualStyleCategory; label: string }> = [
  { value: 'auto', label: 'AI tự chọn' },
  { value: 'geometry_2d', label: 'Hình phẳng 2D' },
  { value: 'geometry_3d', label: 'Hình không gian 3D' },
  { value: 'coordinate_graph', label: 'Đồ thị hàm số' },
  { value: 'real_world_model', label: 'Bài toán thực tế' },
];

export const MathDiagramPreview: React.FC<MathDiagramPreviewProps> = ({
  spec,
  imageDataUrl,
  role = 'solution',
  title,
  canEdit = false,
  generating = false,
  onGenerate,
  onUploadImage,
  onRemove,
  compact = false,
  hideWhenEmpty = false,
}) => {
  const [showHintBox, setShowHintBox] = useState(false);
  const [customHint, setCustomHint] = useState('');
  const [styleCategory, setStyleCategory] = useState<VisualStyleCategory>('auto');
  const [downloadingPng, setDownloadingPng] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [azimuthShift, setAzimuthShift] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isQuestionRole = role === 'question';
  const defaultTitle =
    title || (isQuestionRole ? 'Hình minh họa đề bài' : 'Hình vẽ minh họa lời giải');

  const isInteractive3D = useMemo(
    () => !imageDataUrl && hasTrue3DCoordinates(spec),
    [spec, imageDataUrl]
  );

  const overrideView = useMemo<SlideVisualViewAngle | undefined>(() => {
    if (!isInteractive3D || azimuthShift === null) return undefined;
    const baseAz = spec?.viewAngle?.azimuthDeg ?? -28;
    return {
      azimuthDeg: baseAz + azimuthShift,
      elevationDeg: spec?.viewAngle?.elevationDeg ?? 22,
    };
  }, [isInteractive3D, azimuthShift, spec]);

  const svgMarkup = useMemo(
    () => (imageDataUrl ? null : renderSlideVisualSvg(spec, overrideView)),
    [spec, imageDataUrl, overrideView]
  );
  const svgDataUri = useMemo(() => {
    if (!svgMarkup) return null;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  }, [svgMarkup]);

  const displaySrc = imageDataUrl || svgDataUri;
  const hasVisual = Boolean(displaySrc);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadImage) return;
    setUploadError('');
    setUploading(true);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      onUploadImage(compressed);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Không thể tải hình ảnh lên.');
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadPng = async () => {
    if (!displaySrc) return;
    setDownloadingPng(true);
    try {
      const safeBase = (spec?.caption || (isQuestionRole ? 'hinh-minh-hoa-de' : 'hinh-minh-hoa-dap-an'))
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48);

      let downloadHref = imageDataUrl || '';
      if (!downloadHref && svgMarkup) {
        downloadHref = await svgStringToPngDataUrl(svgMarkup, 1280, 840);
      }
      if (!downloadHref) return;

      const a = document.createElement('a');
      a.href = downloadHref;
      a.download = `${safeBase || 'hinh-toan-hoc'}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloadingPng(false);
    }
  };

  const hiddenUploadInput = onUploadImage ? (
    <input
      ref={fileInputRef}
      type="file"
      accept="image/*"
      className="hidden"
      onChange={handleFileChange}
    />
  ) : null;

  if (!hasVisual) {
    if (hideWhenEmpty || !canEdit || (!onGenerate && !onUploadImage)) return null;
    const containerTone = isQuestionRole
      ? 'border-blue-300 bg-blue-50/50'
      : 'border-indigo-300 bg-indigo-50/50';
    const textTone = isQuestionRole ? 'text-blue-900' : 'text-indigo-900';
    const primaryBtnTone = isQuestionRole
      ? 'bg-blue-600 hover:bg-blue-700'
      : 'bg-indigo-600 hover:bg-indigo-700';

    return (
      <div className={`mt-2.5 rounded-xl border border-dashed p-3 space-y-2 ${containerTone}`}>
        {hiddenUploadInput}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`text-[11px] font-semibold ${textTone}`}>
            {isQuestionRole
              ? 'Chưa có hình minh họa đề bài (2D / 3D / Đồ thị / Thực tế)'
              : 'Chưa có hình vẽ minh họa trong đáp án / lời giải'}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {onUploadImage && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                title="Tải hình vẽ GeoGebra hoặc ảnh bài toán thực tế từ máy"
              >
                {uploading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <ImagePlus className="h-3 w-3" />
                )}
                Tải ảnh lên
              </button>
            )}
            {onGenerate && (
              <>
                <button
                  type="button"
                  onClick={() => setShowHintBox((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 whitespace-nowrap shrink-0"
                  title="Chọn loại hình (2D / 3D / Thực tế) hoặc thêm mô tả gợi ý cho AI"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  Kiểu hình / Gợi ý
                </button>
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => onGenerate(customHint.trim() || undefined, styleCategory)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[11px] font-bold text-white disabled:opacity-60 whitespace-nowrap shrink-0 ${primaryBtnTone}`}
                >
                  {generating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {generating
                    ? 'AI đang vẽ hình...'
                    : isQuestionRole
                      ? 'AI vẽ hình đề bài'
                      : 'AI vẽ hình đáp án'}
                </button>
              </>
            )}
          </div>
        </div>

        {uploadError && (
          <div className="text-[11px] font-semibold text-rose-600">{uploadError}</div>
        )}

        {showHintBox && onGenerate && (
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {CATEGORY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setStyleCategory(opt.value)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    styleCategory === opt.value
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-blue-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={customHint}
                onChange={(e) => setCustomHint(e.target.value)}
                placeholder={
                  isQuestionRole
                    ? 'VD: Hình chóp S.ABCD đáy hình vuông, SA ⊥ (ABCD), hoặc cầu vòm parabol nhịp 40m cao 8m...'
                    : 'VD: Vẽ thêm đường cao SH màu đỏ, tô màu thiết diện MNP, đánh dấu góc vuông tại H...'
                }
                className="flex-1 min-w-[220px] rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  const cardBorder = isQuestionRole ? 'border-blue-200' : 'border-emerald-200';
  const headingColor = isQuestionRole ? 'text-blue-900' : 'text-emerald-900';
  const badgeTone = isQuestionRole
    ? 'bg-blue-50 border-blue-200 text-blue-700'
    : 'bg-emerald-50 border-emerald-200 text-emerald-700';

  return (
    <div className={`mt-2.5 rounded-xl border bg-white p-3 space-y-2.5 shadow-2xs ${cardBorder}`}>
      {hiddenUploadInput}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`flex flex-wrap items-center gap-2 text-[11px] font-bold ${headingColor}`}>
          <span>{defaultTitle}</span>
          <span className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badgeTone}`}>
            {imageDataUrl
              ? 'Ảnh minh họa tải lên'
              : spec
                ? KIND_LABELS[spec.kind] || 'Hình Toán học SVG'
                : 'Hình minh họa'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isInteractive3D && (
            <div className="inline-flex items-center rounded-lg border border-blue-200 bg-blue-50/70 p-0.5">
              <button
                type="button"
                onClick={() => setAzimuthShift((v) => (v ?? 0) - 18)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-white transition-colors"
                title="Xoay góc nhìn 3D sang trái (tự tính lại nét liền/nét đứt)"
              >
                <RotateCcw className="h-3 w-3" />
                Xoay 3D
              </button>
              <button
                type="button"
                onClick={() => setAzimuthShift((v) => (v ?? 0) + 18)}
                className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-white transition-colors"
                title="Xoay góc nhìn 3D sang phải (tự tính lại nét liền/nét đứt)"
              >
                <RotateCw className="h-3 w-3" />
              </button>
              {azimuthShift !== null && azimuthShift !== 0 && (
                <button
                  type="button"
                  onClick={() => setAzimuthShift(null)}
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-white hover:text-blue-700 transition-colors"
                  title="Quay lại góc nhìn chuẩn sách giáo khoa"
                >
                  Chuẩn
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            disabled={downloadingPng}
            onClick={handleDownloadPng}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 whitespace-nowrap shrink-0"
            title="Tải hình vẽ dạng ảnh PNG độ nét cao"
          >
            {downloadingPng ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Download className="h-3 w-3" />
            )}
            Tải PNG
          </button>

          {canEdit && onUploadImage && (
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 whitespace-nowrap shrink-0"
              title="Thay bằng hình vẽ hoặc ảnh bài toán thực tế từ máy tính"
            >
              {uploading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <ImagePlus className="h-3 w-3" />
              )}
              Đổi ảnh
            </button>
          )}

          {canEdit && onGenerate && (
            <>
              <button
                type="button"
                onClick={() => setShowHintBox((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 whitespace-nowrap shrink-0"
                title="Chọn kiểu hình hoặc ghi chú thêm để AI chỉnh lại hình vẽ"
              >
                <SlidersHorizontal className="h-3 w-3" />
                Chỉnh gợi ý
              </button>
              <button
                type="button"
                disabled={generating}
                onClick={() => onGenerate(customHint.trim() || undefined, styleCategory)}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {generating ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                {generating ? 'Đang vẽ...' : 'Vẽ lại'}
              </button>
            </>
          )}

          {canEdit && onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
              title="Xóa hình vẽ minh họa này"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {uploadError && (
        <div className="text-[11px] font-semibold text-rose-600">{uploadError}</div>
      )}

      {showHintBox && canEdit && onGenerate && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setStyleCategory(opt.value)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  styleCategory === opt.value
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-blue-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={customHint}
              onChange={(e) => setCustomHint(e.target.value)}
              placeholder="VD: Vẽ rõ thêm đường cao SH màu đỏ, nét đứt mặt sau hình trụ, mở rộng trục Ox từ -4 đến 4..."
              className="flex-1 min-w-[220px] rounded-lg border border-indigo-200 bg-indigo-50/40 px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={generating}
              onClick={() => {
                onGenerate(customHint.trim() || undefined, styleCategory);
                setShowHintBox(false);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3 w-3" />
              Vẽ theo gợi ý
            </button>
          </div>
        </div>
      )}

      <div className="flex justify-center bg-slate-50/60 rounded-lg border border-slate-100 p-2">
        <img
          src={displaySrc || ''}
          alt={spec?.caption || defaultTitle}
          className={`w-full object-contain rounded-md ${
            compact ? 'max-w-[440px] max-h-[290px]' : 'max-w-[540px] max-h-[360px]'
          }`}
        />
      </div>
    </div>
  );
};

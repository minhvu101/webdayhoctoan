import React, { useMemo, useState } from 'react';
import {
  Download,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  SlidersHorizontal,
} from 'lucide-react';
import { renderSlideVisualSvg, svgStringToPngDataUrl } from '../lib/mathDiagramSvg.ts';
import type { SlideVisualSpec } from '../types.ts';

interface MathDiagramPreviewProps {
  spec?: SlideVisualSpec;
  canEdit?: boolean;
  generating?: boolean;
  onGenerate?: (customHint?: string) => void;
  onRemove?: () => void;
  compact?: boolean;
}

const KIND_LABELS: Record<SlideVisualSpec['kind'], string> = {
  geometry_3d: 'Hình học không gian 3D',
  geometry_2d: 'Hình học phẳng / Tọa độ Oxy',
  coordinate_graph: 'Đồ thị hàm số',
  number_line: 'Trục xét dấu / Bảng dấu',
  flow_diagram: 'Sơ đồ bước giải',
  roadmap_stages: 'Lộ trình giải toán',
  mind_map: 'Sơ đồ tư duy',
};

export const MathDiagramPreview: React.FC<MathDiagramPreviewProps> = ({
  spec,
  canEdit = false,
  generating = false,
  onGenerate,
  onRemove,
  compact = false,
}) => {
  const [showHintBox, setShowHintBox] = useState(false);
  const [customHint, setCustomHint] = useState('');
  const [downloadingPng, setDownloadingPng] = useState(false);

  const svgMarkup = useMemo(() => renderSlideVisualSvg(spec), [spec]);
  const svgDataUri = useMemo(() => {
    if (!svgMarkup) return null;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  }, [svgMarkup]);

  const handleDownloadPng = async () => {
    if (!svgMarkup || !spec) return;
    setDownloadingPng(true);
    try {
      const pngUrl = await svgStringToPngDataUrl(svgMarkup, 1280, 840);
      if (!pngUrl) return;
      const a = document.createElement('a');
      a.href = pngUrl;
      const safeName = (spec.caption || 'hinh-ve-dap-an')
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48);
      a.download = `${safeName || 'hinh-ve-dap-an'}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloadingPng(false);
    }
  };

  if (!svgDataUri || !spec) {
    if (!canEdit || !onGenerate) return null;
    return (
      <div className="mt-2.5 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-indigo-900">
            Chưa có hình vẽ minh họa trong lời giải này
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowHintBox((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 whitespace-nowrap shrink-0"
              title="Thêm mô tả gợi ý hình vẽ cho AI"
            >
              <SlidersHorizontal className="h-3 w-3" />
              Gợi ý vẽ
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => onGenerate(customHint.trim() || undefined)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {generating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {generating ? 'AI đang vẽ hình...' : 'AI tự vẽ hình minh họa'}
            </button>
          </div>
        </div>

        {showHintBox && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <input
              type="text"
              value={customHint}
              onChange={(e) => setCustomHint(e.target.value)}
              placeholder="VD: Vẽ hình chóp S.ABCD có SA ⊥ (ABCD), nét đứt AD, AB, SA; tô đỏ góc SCA..."
              className="flex-1 min-w-[220px] rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mt-3 rounded-xl border border-blue-200 bg-white p-3 space-y-2.5 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-bold text-blue-900">
          <span>Hình vẽ minh họa lời giải</span>
          <span className="rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
            {KIND_LABELS[spec.kind] || 'Hình Toán học SVG'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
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

          {canEdit && onGenerate && (
            <>
              <button
                type="button"
                onClick={() => setShowHintBox((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 whitespace-nowrap shrink-0"
                title="Ghi chú thêm để AI chỉnh lại hình vẽ"
              >
                <SlidersHorizontal className="h-3 w-3" />
                Chỉnh gợi ý
              </button>
              <button
                type="button"
                disabled={generating}
                onClick={() => onGenerate(customHint.trim() || undefined)}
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

      {showHintBox && canEdit && onGenerate && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={customHint}
            onChange={(e) => setCustomHint(e.target.value)}
            placeholder="VD: Vẽ rõ thêm đường cao SH màu đỏ, mở rộng trục Ox từ -4 đến 4..."
            className="flex-1 min-w-[220px] rounded-lg border border-indigo-200 bg-indigo-50/40 px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            disabled={generating}
            onClick={() => {
              onGenerate(customHint.trim() || undefined);
              setShowHintBox(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3 w-3" />
            Vẽ theo gợi ý
          </button>
        </div>
      )}

      <div className="flex justify-center bg-slate-50/60 rounded-lg border border-slate-100 p-2">
        <img
          src={svgDataUri}
          alt={spec.caption || 'Hình vẽ minh họa toán học'}
          className={`w-full object-contain rounded-md ${
            compact ? 'max-w-[440px] max-h-[290px]' : 'max-w-[540px] max-h-[360px]'
          }`}
        />
      </div>
    </div>
  );
};

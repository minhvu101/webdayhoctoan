import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileCode2,
  FileText,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  Presentation,
  StickyNote,
  CheckCircle2,
  Video,
  X,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile } from '../lib/api.ts';
import { prepareDeckImagesForPptx } from '../lib/mathDiagramSvg.ts';
import { extractSlideDeckFromMaterial } from '../lib/materialSlides.ts';
import { MathText } from './MathText.tsx';
import { SLIDE_THEMES, SlideCanvasStage } from './SlideCanvasStage.tsx';
import { useToast } from './ToastProvider.tsx';
import type { DigitalMaterial, SlideVisualTheme, User } from '../types.ts';

type ViewerMode = 'slides' | 'html5' | 'text';

interface MaterialSlidePlayerModalProps {
  material: DigitalMaterial;
  initialMode?: ViewerMode;
  user: User | null;
  canEdit: boolean;
  isCompleted: boolean;
  markingComplete: boolean;
  embedVideoUrl: string | null;
  onClose: () => void;
  onEdit: () => void;
  onMarkComplete: () => void;
}

const THEME_OPTIONS: SlideVisualTheme[] = [
  'royal_modern',
  'emerald_stem',
  'warm_editorial',
  'game_arena',
];

export const MaterialSlidePlayerModal: React.FC<MaterialSlidePlayerModalProps> = ({
  material,
  initialMode = 'slides',
  user,
  canEdit,
  isCompleted,
  markingComplete,
  embedVideoUrl,
  onClose,
  onEdit,
  onMarkComplete,
}) => {
  const { showToast } = useToast();
  const [mode, setMode] = useState<ViewerMode>(initialMode);
  const [themeId, setThemeId] = useState<SlideVisualTheme>('royal_modern');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedQuizAnswer, setSelectedQuizAnswer] = useState<number | null>(null);
  const [showNotes, setShowNotes] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [exportingPptx, setExportingPptx] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [loadingHtmlPreview, setLoadingHtmlPreview] = useState(false);
  const [htmlPreviewDoc, setHtmlPreviewDoc] = useState<string>('');
  const [htmlPreviewTheme, setHtmlPreviewTheme] = useState<SlideVisualTheme | null>(null);
  const [viewerError, setViewerError] = useState('');

  const deck = useMemo(
    () => extractSlideDeckFromMaterial(material, themeId),
    [material, themeId]
  );

  const slides = deck?.slides ?? [];
  const safeIdx = Math.min(Math.max(0, currentIdx), Math.max(0, slides.length - 1));
  const activeSlide = slides[safeIdx];

  // Reset quiz answer when changing slides
  useEffect(() => {
    setSelectedQuizAnswer(null);
  }, [safeIdx, material.id]);

  // Keyboard navigation in presentation mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFullscreen) {
          setIsFullscreen(false);
        } else {
          onClose();
        }
        return;
      }
      if (mode !== 'slides') return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        setCurrentIdx((prev) => Math.min(slides.length - 1, prev + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setCurrentIdx((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, slides.length, isFullscreen, onClose]);

  // Load interactive HTML5 standalone presentation when switching to HTML5 mode
  useEffect(() => {
    if (mode !== 'html5' || !deck) return;
    if (htmlPreviewDoc && htmlPreviewTheme === themeId) return;

    let cancelled = false;
    const loadHtmlPreview = async () => {
      setLoadingHtmlPreview(true);
      setViewerError('');
      try {
        const res = await apiFetch<{ html?: string }>('/api/export/slides-html', {
          method: 'POST',
          body: JSON.stringify({ deck: { ...deck, theme: themeId }, mode: 'preview' }),
        });
        if (!cancelled) {
          if (res?.html) {
            setHtmlPreviewDoc(res.html);
            setHtmlPreviewTheme(themeId);
          } else {
            setViewerError('Không nhận được nội dung bài giảng HTML5 tương tác.');
          }
        }
      } catch (err) {
        if (!cancelled) {
          setViewerError(
            err instanceof Error ? err.message : 'Không thể tạo bản trình chiếu HTML5 tương tác lúc này.'
          );
        }
      } finally {
        if (!cancelled) setLoadingHtmlPreview(false);
      }
    };

    void loadHtmlPreview();
    return () => {
      cancelled = true;
    };
  }, [mode, deck, themeId, htmlPreviewDoc, htmlPreviewTheme]);

  const handleDownloadPptx = async () => {
    if (!deck || exportingPptx) return;
    setExportingPptx(true);
    setViewerError('');
    try {
      const exportReadyDeck = await prepareDeckImagesForPptx({ ...deck, theme: themeId });
      const slug = deck.topic
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48);
      const fileName = `BaiGiang-Toan${deck.grade}-${slug || 'slides'}.pptx`;
      await downloadBinaryFile('/api/export/slides-pptx', fileName, {
        method: 'POST',
        body: JSON.stringify({ deck: exportReadyDeck }),
      });
      showToast({
        variant: 'success',
        title: 'Đã tải file PowerPoint (.pptx)',
        description: `${fileName} (${exportReadyDeck.slides.length} slide) sẵn sàng mở trên PowerPoint.`,
      });
    } catch (err) {
      setViewerError(err instanceof Error ? err.message : 'Không thể xuất file PowerPoint (.pptx).');
    } finally {
      setExportingPptx(false);
    }
  };

  const handleDownloadHtml = async () => {
    if (!deck || exportingHtml) return;
    setExportingHtml(true);
    setViewerError('');
    try {
      const slug = deck.topic
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48);
      const fileName = `BaiGiang-HTML5-Toan${deck.grade}-${slug || 'slides'}.html`;
      await downloadBinaryFile('/api/export/slides-html', fileName, {
        method: 'POST',
        body: JSON.stringify({ deck: { ...deck, theme: themeId }, mode: 'download' }),
      });
      showToast({
        variant: 'success',
        title: 'Đã tải bài giảng HTML5 tương tác (.html)',
        description: `Nhấp đúp mở "${fileName}" bằng trình duyệt để trình chiếu ngoại tuyến đầy đủ mô phỏng.`,
      });
    } catch (err) {
      setViewerError(err instanceof Error ? err.message : 'Không thể xuất bài giảng HTML5 (.html).');
    } finally {
      setExportingHtml(false);
    }
  };

  if (!deck || !activeSlide) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs ${
        isFullscreen ? 'p-0' : 'p-2 sm:p-4'
      }`}
    >
      <div
        className={`flex flex-col bg-white shadow-2xl overflow-hidden transition-all ${
          isFullscreen
            ? 'h-screen w-screen rounded-none'
            : 'h-[92vh] w-full max-w-6xl rounded-2xl border border-slate-200'
        }`}
      >
        {/* Top Studio Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-[#0B1E47] px-4 py-3 text-white shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[11px] font-medium text-sky-200">
              <span>Toán {material.grade}</span>
              <span>·</span>
              <span className="truncate">{material.chapter}</span>
              <span>·</span>
              <span className="tabular-nums">{slides.length} slide</span>
              <span>·</span>
              <span className="tabular-nums">{material.durationMinutes} phút</span>
            </div>
            <h3 className="text-sm sm:text-base font-bold text-white truncate mt-0.5">
              {deck.topic}
            </h3>
          </div>

          {/* Mode Segmented Switcher */}
          <div className="inline-flex items-center rounded-xl bg-white/10 p-1 border border-white/15 shrink-0">
            <button
              type="button"
              onClick={() => setMode('slides')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'slides'
                  ? 'bg-white text-[#0B1E47] shadow-xs'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              <Presentation className="h-3.5 w-3.5" />
              Trình chiếu Slide
            </button>
            <button
              type="button"
              onClick={() => setMode('html5')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'html5'
                  ? 'bg-amber-400 text-slate-950 shadow-xs'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              Trình chiếu HTML5
            </button>
            <button
              type="button"
              onClick={() => setMode('text')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'text'
                  ? 'bg-white text-[#0B1E47] shadow-xs'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Văn bản
            </button>
          </div>

          {/* Direct Export & Window Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleDownloadPptx}
              disabled={exportingPptx}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-1.5 text-xs font-bold text-slate-950 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              title="Tải file PowerPoint (.pptx)"
            >
              {exportingPptx ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Tải .PPTX
            </button>
            <button
              type="button"
              onClick={handleDownloadHtml}
              disabled={exportingHtml}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 px-3 py-1.5 text-xs font-bold text-white transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              title="Tải bài giảng HTML5 tương tác (.html)"
            >
              {exportingHtml ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileCode2 className="h-3.5 w-3.5" />
              )}
              Tải .HTML5
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((prev) => !prev)}
              className="rounded-lg border border-white/20 bg-white/10 p-1.5 text-slate-100 hover:bg-white/20 transition-colors"
              title={isFullscreen ? 'Thu gọn cửa sổ' : 'Trình chiếu toàn màn hình'}
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/20 bg-white/10 p-1.5 text-slate-100 hover:bg-rose-500/80 transition-colors"
              title="Đóng trình xem"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Error banner if any */}
        {viewerError && (
          <div className="bg-rose-50 border-b border-rose-200 px-4 py-2 text-xs text-rose-700 flex items-center justify-between gap-2 shrink-0">
            <span>{viewerError}</span>
            <button
              type="button"
              onClick={() => setViewerError('')}
              className="text-rose-500 hover:text-rose-800"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* MAIN STAGE AREA */}
        {mode === 'slides' && (
          <div className="flex-1 flex flex-col min-h-0 bg-slate-100">
            {/* Compact presentation sub-bar: theme selector + speaker notes toggle + slide counter */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 shrink-0">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <Palette className="h-3.5 w-3.5 text-slate-500" />
                <span className="font-medium text-slate-700 hidden sm:inline">Giao diện:</span>
                <div className="flex items-center gap-1">
                  {THEME_OPTIONS.map((tId) => {
                    const cfg = SLIDE_THEMES[tId];
                    const active = themeId === tId;
                    return (
                      <button
                        key={tId}
                        type="button"
                        onClick={() => setThemeId(tId)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-800'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <span className={`h-2.5 w-2.5 rounded-full bg-gradient-to-br ${cfg.swatch}`} />
                        <span className="hidden md:inline">{cfg.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {activeSlide.speakerNotes && (
                  <button
                    type="button"
                    onClick={() => setShowNotes((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      showNotes
                        ? 'border-amber-400 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <StickyNote className="h-3.5 w-3.5" />
                    Ghi chú giảng dạy
                  </button>
                )}

                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5">
                  <button
                    type="button"
                    onClick={() => setCurrentIdx((prev) => Math.max(0, prev - 1))}
                    disabled={safeIdx === 0}
                    className="rounded-md p-1 text-slate-700 hover:bg-white disabled:opacity-35"
                    title="Slide trước (←)"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="px-2 text-xs font-bold text-slate-800 tabular-nums">
                    Slide {safeIdx + 1} / {slides.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCurrentIdx((prev) => Math.min(slides.length - 1, prev + 1))}
                    disabled={safeIdx >= slides.length - 1}
                    className="rounded-md p-1 text-slate-700 hover:bg-white disabled:opacity-35"
                    title="Slide tiếp theo (→)"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Interactive Slide Canvas Stage */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-5 flex flex-col items-center justify-center">
              <div className="w-full max-w-5xl">
                <SlideCanvasStage
                  deck={deck}
                  slide={activeSlide}
                  themeId={themeId}
                  selectedQuizAnswer={selectedQuizAnswer}
                  onSelectQuizAnswer={setSelectedQuizAnswer}
                  isFullscreen={isFullscreen}
                />

                {showNotes && activeSlide.speakerNotes && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                    <div className="font-bold text-amber-900 mb-1">
                      Ghi chú sư phạm — Slide {safeIdx + 1}:
                    </div>
                    <MathText text={activeSlide.speakerNotes} />
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Slide Filmstrip */}
            <div className="border-t border-slate-200 bg-white px-4 py-2.5 overflow-x-auto shrink-0">
              <div className="flex items-center gap-2 min-w-max">
                {slides.map((s, idx) => {
                  const isActive = idx === safeIdx;
                  return (
                    <button
                      key={`${s.slideNumber}-${idx}`}
                      type="button"
                      onClick={() => setCurrentIdx(idx)}
                      className={`group flex items-center gap-2 rounded-xl border px-3 py-1.5 text-left transition-all max-w-[210px] ${
                        isActive
                          ? 'border-blue-600 bg-blue-50 text-blue-900 shadow-xs'
                          : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-md text-[11px] font-bold tabular-nums shrink-0 ${
                          isActive ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="text-xs font-medium truncate">
                        <MathText text={s.title} className="inline" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {mode === 'html5' && (
          <div className="flex-1 flex flex-col min-h-0 bg-slate-950 relative">
            {loadingHtmlPreview ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-200">
                <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
                <div className="text-sm font-semibold">
                  Đang dựng trình chiếu HTML5 tương tác (kèm đồ thị động, bảng vẽ &amp; trắc nghiệm)...
                </div>
              </div>
            ) : htmlPreviewDoc ? (
              <iframe
                title={`Trình chiếu HTML5 — ${deck.topic}`}
                srcDoc={htmlPreviewDoc}
                sandbox="allow-scripts"
                className="w-full h-full border-0 bg-slate-950"
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-300 p-6 text-center">
                <p className="text-sm">Không thể tải bản xem trước HTML5 trực tiếp.</p>
                <button
                  type="button"
                  onClick={() => setMode('slides')}
                  className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Quay lại Trình chiếu Slide tương tác
                </button>
              </div>
            )}
          </div>
        )}

        {mode === 'text' && (
          <div className="flex-1 overflow-y-auto bg-white p-5 sm:p-6 space-y-5">
            {embedVideoUrl && (
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-950 aspect-video max-w-3xl mx-auto">
                <iframe
                  src={embedVideoUrl}
                  title={material.title}
                  className="w-full h-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            )}

            {material.videoUrl && !embedVideoUrl && (
              <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900 flex items-center gap-2">
                <Video className="h-4 w-4 shrink-0" />
                <span className="font-medium">Liên kết học liệu kèm theo:</span>
                <a
                  href={material.videoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline font-semibold truncate"
                >
                  {material.videoUrl}
                </a>
              </div>
            )}

            <div className="max-w-4xl mx-auto text-sm leading-relaxed text-slate-800">
              <MathText text={material.contentMarkdown} />
            </div>
          </div>
        )}

        {/* Compact Footer Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 shrink-0">
          <div className="text-xs text-slate-600 truncate">
            Tác giả: <span className="font-semibold text-slate-800">{material.authorName}</span>
            {mode === 'slides' && (
              <span className="hidden sm:inline text-slate-400">
                {' '}· Dùng phím mũi tên ← / → để chuyển slide nhanh
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Chỉnh sửa bài giảng
              </button>
            )}
            {user?.role === 'student' && (
              <button
                type="button"
                disabled={isCompleted || markingComplete}
                onClick={onMarkComplete}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                  isCompleted
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isCompleted
                  ? 'Đã hoàn thành bài học'
                  : markingComplete
                    ? 'Đang lưu...'
                    : 'Đánh dấu đã tự học xong'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

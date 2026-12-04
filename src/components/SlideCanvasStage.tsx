import React, { useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  RotateCcw,
  Image as ImageIcon,
  X,
  Compass,
  Sparkles,
  Lightbulb,
  SlidersHorizontal,
} from 'lucide-react';
import { renderSlideVisualSvg } from '../lib/mathDiagramSvg.ts';
import { splitBulletMathSafe, wrapDisplayFormula } from '../lib/mathFormat.ts';
import { InteractiveMathSimCanvas } from './InteractiveMathSimCanvas.tsx';
import { MathText } from './MathText.tsx';
import type {
  SlideDeckData,
  SlideHighlightCard,
  SlideItem,
  SlideVisualStyle,
  SlideVisualTheme,
} from '../types.ts';

export interface SlideThemeConfig {
  id: SlideVisualTheme;
  name: string;
  desc: string;
  swatch: string;
  isDark: boolean;
  coverBg: string;
  bodyBg: string;
  headerBg: string;
  headerTitle: string;
  headerMeta: string;
  cardBg: string;
  cardAltBg: string;
  cardBorder: string;
  textPrimary: string;
  textMuted: string;
  formulaBg: string;
  calloutBg: string;
  accentTopBars: [string, string, string, string];
  accentTexts: [string, string, string, string];
  accentNodes: [string, string, string, string];
}

export const SLIDE_THEMES: Record<SlideVisualTheme, SlideThemeConfig> = {
  royal_modern: {
    id: 'royal_modern',
    name: 'Hoàng gia Hiện đại',
    desc: 'Xanh Cobalt chuẩn sư phạm & Vàng kim',
    swatch: 'from-[#0B2563] to-[#2563EB]',
    isDark: false,
    coverBg: 'bg-gradient-to-br from-[#0B2563] via-[#133585] to-[#1D4ED8] text-white',
    bodyBg: 'bg-[#F4F7FC]',
    headerBg: 'bg-[#0F2D7A] border-b-2 border-amber-400',
    headerTitle: 'text-white',
    headerMeta: 'text-amber-300',
    cardBg: 'bg-white',
    cardAltBg: 'bg-blue-50/90',
    cardBorder: 'border-slate-200',
    textPrimary: 'text-slate-900',
    textMuted: 'text-slate-600',
    formulaBg: 'bg-[#0B2563] border-amber-400 text-amber-300',
    calloutBg: 'bg-amber-50 border-amber-300 text-amber-950',
    accentTopBars: ['bg-blue-600', 'bg-teal-600', 'bg-amber-500', 'bg-indigo-600'],
    accentTexts: ['text-blue-700', 'text-teal-700', 'text-amber-700', 'text-indigo-700'],
    accentNodes: ['bg-blue-600 text-white', 'bg-teal-600 text-white', 'bg-amber-500 text-slate-950', 'bg-indigo-600 text-white'],
  },
  game_arena: {
    id: 'game_arena',
    name: 'Đấu trường Khám phá',
    desc: 'Nền vũ trụ tối sang trọng, cực lôi cuốn',
    swatch: 'from-[#090E26] to-[#38BDF8]',
    isDark: true,
    coverBg: 'bg-gradient-to-br from-[#090E26] via-[#131F48] to-[#1E1B4B] text-white',
    bodyBg: 'bg-[#0D142E]',
    headerBg: 'bg-[#131E44] border-b-2 border-amber-400',
    headerTitle: 'text-white',
    headerMeta: 'text-amber-300',
    cardBg: 'bg-[#16224C]',
    cardAltBg: 'bg-[#1C2A5A]',
    cardBorder: 'border-[#334B8F]',
    textPrimary: 'text-slate-50',
    textMuted: 'text-slate-300',
    formulaBg: 'bg-[#070B1E] border-amber-400 text-amber-300',
    calloutBg: 'bg-[#1B2A54] border-amber-400/70 text-amber-100',
    accentTopBars: ['bg-sky-400', 'bg-emerald-400', 'bg-amber-400', 'bg-pink-400'],
    accentTexts: ['text-sky-300', 'text-emerald-300', 'text-amber-300', 'text-pink-300'],
    accentNodes: ['bg-sky-400 text-slate-950', 'bg-emerald-400 text-slate-950', 'bg-amber-400 text-slate-950', 'bg-pink-400 text-slate-950'],
  },
  emerald_stem: {
    id: 'emerald_stem',
    name: 'STEM Ngọc lục bảo',
    desc: 'Tươi sáng, khoa học & dễ đọc trên máy chiếu',
    swatch: 'from-[#064E3B] to-[#10B981]',
    isDark: false,
    coverBg: 'bg-gradient-to-br from-[#064E3B] via-[#065F46] to-[#0D9488] text-white',
    bodyBg: 'bg-[#F3FAF7]',
    headerBg: 'bg-[#065F46] border-b-2 border-amber-400',
    headerTitle: 'text-white',
    headerMeta: 'text-amber-300',
    cardBg: 'bg-white',
    cardAltBg: 'bg-emerald-50/90',
    cardBorder: 'border-emerald-200',
    textPrimary: 'text-slate-900',
    textMuted: 'text-slate-600',
    formulaBg: 'bg-[#064E3B] border-amber-400 text-amber-200',
    calloutBg: 'bg-emerald-50 border-emerald-400 text-emerald-950',
    accentTopBars: ['bg-emerald-600', 'bg-sky-600', 'bg-amber-500', 'bg-violet-600'],
    accentTexts: ['text-emerald-700', 'text-sky-700', 'text-amber-700', 'text-violet-700'],
    accentNodes: ['bg-emerald-600 text-white', 'bg-sky-600 text-white', 'bg-amber-500 text-slate-950', 'bg-violet-600 text-white'],
  },
  warm_editorial: {
    id: 'warm_editorial',
    name: 'Sáng tạo Hiện đại',
    desc: 'Nền giấy thanh lịch kết hợp Navy & Cam',
    swatch: 'from-[#1E293B] to-[#EA580C]',
    isDark: false,
    coverBg: 'bg-gradient-to-br from-[#1E293B] via-[#27364E] to-[#334155] text-white',
    bodyBg: 'bg-[#FAF8F5]',
    headerBg: 'bg-[#1E293B] border-b-2 border-orange-500',
    headerTitle: 'text-white',
    headerMeta: 'text-orange-300',
    cardBg: 'bg-white',
    cardAltBg: 'bg-orange-50/80',
    cardBorder: 'border-slate-200',
    textPrimary: 'text-slate-900',
    textMuted: 'text-slate-600',
    formulaBg: 'bg-[#1E293B] border-orange-400 text-amber-300',
    calloutBg: 'bg-orange-50 border-orange-300 text-orange-950',
    accentTopBars: ['bg-orange-600', 'bg-blue-600', 'bg-teal-600', 'bg-amber-500'],
    accentTexts: ['text-orange-700', 'text-blue-700', 'text-teal-700', 'text-amber-700'],
    accentNodes: ['bg-orange-600 text-white', 'bg-blue-600 text-white', 'bg-teal-600 text-white', 'bg-amber-500 text-slate-950'],
  },
};

export const VISUAL_STYLE_LABELS: Record<SlideVisualStyle, string> = {
  bento_cards: 'Thẻ Infographic (Bento)',
  story_journey: 'Hành trình nhiều chặng',
  formula_spotlight: 'Tâm điểm Công thức',
  step_solution: 'Ví dụ giải từng bước',
  split_visual: 'Chia đôi Hình minh họa',
  quiz_arena: 'Đấu trường Trò chơi A/B/C/D',
  summary_pillars: '3 Trụ cột Tổng kết',
};

function parseBulletToCard(bullet: string, index: number, prefix: string): SlideHighlightCard {
  const clean = bullet.trim();
  const split = splitBulletMathSafe(clean);
  if (split) {
    return {
      tag: `${prefix} ${index + 1}`,
      heading: split.heading,
      body: split.body,
    };
  }
  return {
    tag: `${prefix} ${index + 1}`,
    heading: `${prefix} ${index + 1}`,
    body: clean,
  };
}

function deriveDisplayCards(slide: SlideItem, prefix = 'Ý chính'): SlideHighlightCard[] {
  if (Array.isArray(slide.highlightCards) && slide.highlightCards.length > 0) {
    return slide.highlightCards.slice(0, 4);
  }
  const bullets = (slide.bulletPoints || []).filter((b) => b.trim().length > 0);
  if (bullets.length >= 2) {
    return bullets.slice(0, 4).map((b, i) => parseBulletToCard(b, i, prefix));
  }
  const lead = bullets[0] || slide.title;
  return [
    { tag: 'Trọng tâm', heading: 'Nội dung cốt lõi', body: lead },
    {
      tag: 'Thảo luận',
      heading: 'Hoạt động tại lớp',
      body: 'Học sinh trao đổi cặp đôi 2 phút, nhận diện giả thiết và nêu hướng giải nhanh.',
    },
    {
      tag: 'Ghi nhớ',
      heading: 'Kết nối kiến thức',
      body: 'Áp dụng công thức chuẩn và tự kiểm chứng lại kết quả ngay tại bảng.',
    },
  ];
}

function getEffectiveStyle(slide: SlideItem, hasVisual: boolean): SlideVisualStyle {
  if (slide.interactiveQuestion || slide.layout === 'quiz') return 'quiz_arena';
  if (slide.visualStyle) {
    if (slide.visualStyle === 'split_visual' && !hasVisual) {
      return slide.highlightCards && slide.highlightCards.length >= 2 ? 'bento_cards' : 'step_solution';
    }
    return slide.visualStyle;
  }
  if (slide.layout === 'summary') return 'summary_pillars';
  if (hasVisual) return 'split_visual';
  if (slide.layout === 'example') return 'step_solution';
  if (slide.mathFormula?.trim()) return 'formula_spotlight';
  return 'bento_cards';
}

interface SlideCanvasStageProps {
  deck: SlideDeckData;
  slide: SlideItem;
  themeId: SlideVisualTheme;
  selectedQuizAnswer: number | null;
  onSelectQuizAnswer: (idx: number | null) => void;
  onClickUploadImage?: () => void;
  onClearImage?: () => void;
  onOpenSimPicker?: () => void;
  isFullscreen?: boolean;
}

export const SlideCanvasStage: React.FC<SlideCanvasStageProps> = ({
  deck,
  slide,
  themeId,
  selectedQuizAnswer,
  onSelectQuizAnswer,
  onClickUploadImage,
  onClearImage,
  onOpenSimPicker,
  isFullscreen = false,
}) => {
  const theme = SLIDE_THEMES[themeId] || SLIDE_THEMES.royal_modern;
  const [preferStaticSvg, setPreferStaticSvg] = useState(false);

  const hasInteractiveSpec = Boolean(!slide.imageDataUrl && slide.visualSpec);
  const renderedSvg =
    !slide.imageDataUrl && slide.visualSpec && preferStaticSvg
      ? renderSlideVisualSvg(slide.visualSpec)
      : null;
  const visualSrc = slide.imageDataUrl
    ? slide.imageDataUrl
    : renderedSvg
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderedSvg)}`
      : null;
  const visualCaption =
    slide.imageCaption || slide.visualSpec?.caption || 'Hình minh họa bài học';
  const hasVisual = Boolean(!slide.interactiveQuestion && (hasInteractiveSpec || visualSrc));

  // TITLE HERO SLIDE
  if (slide.layout === 'title') {
    const cards = deriveDisplayCards(slide, 'Mục tiêu').slice(0, 3);
    return (
      <div
        className={`relative overflow-hidden rounded-2xl border border-blue-400/30 shadow-md flex flex-col justify-between ${theme.coverBg} ${
          isFullscreen ? 'p-10 sm:p-14 min-h-[74vh]' : 'p-6 sm:p-8 min-h-[430px]'
        }`}
      >
        {/* Subtle geometric decorative rings */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full border border-white/15 bg-white/5"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-10 -right-10 h-44 w-44 rounded-full border border-amber-300/30"
        />

        <div className="relative z-10 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold tracking-wide text-amber-300">
            <span>TRƯỜNG THPT BÌNH LONG · TOÁN LỚP {deck.grade} · BÀI GIẢNG TƯƠNG TÁC</span>
            <span className="tabular-nums text-blue-200">
              01 / {String(deck.slides.length).padStart(2, '0')}
            </span>
          </div>

          <h3
            className={`font-extrabold tracking-tight text-white max-w-3xl text-balance ${
              isFullscreen ? 'text-4xl sm:text-5xl leading-tight' : 'text-2xl sm:text-3xl leading-snug'
            }`}
          >
            <MathText text={slide.title} />
          </h3>

          {deck.subtitle && (
            <p className={`text-sky-100/90 max-w-2xl ${isFullscreen ? 'text-xl' : 'text-sm sm:text-base'}`}>
              <MathText text={deck.subtitle} />
            </p>
          )}
        </div>

        <div className="relative z-10 mt-6 grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {cards.map((card, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-white/20 bg-white/10 backdrop-blur-xs overflow-hidden"
            >
              <div className={`h-1 w-full ${theme.accentTopBars[idx % 4]}`} />
              <div className="p-3.5 space-y-1">
                <div className="text-[11px] font-bold tracking-wide text-amber-300">
                  0{idx + 1} · {card.tag || 'Mục tiêu'}
                </div>
                <div className="text-sm font-bold text-white">
                  <MathText text={card.heading} />
                </div>
                <div className="text-xs text-blue-100/90 leading-relaxed">
                  <MathText text={card.body} />
                </div>
              </div>
            </div>
          ))}
        </div>

        {slide.speakerNotes && (
          <div className="relative z-10 mt-5 pt-3 border-t border-white/15 text-xs text-blue-100">
            <span className="font-semibold text-amber-300">Ghi chú giáo viên: </span>
            <MathText text={slide.speakerNotes} className="inline" />
          </div>
        )}
      </div>
    );
  }

  const effectiveStyle = getEffectiveStyle(slide, hasVisual);
  const progressPct = Math.round((slide.slideNumber / Math.max(deck.slides.length, 1)) * 100);

  const renderCallout = () =>
    slide.callout ? (
      <div
        className={`rounded-xl border px-4 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm font-semibold ${theme.calloutBg}`}
      >
        <Lightbulb className="h-4 w-4 shrink-0 text-amber-500" />
        <div className="leading-snug">
          <MathText text={slide.callout} />
        </div>
      </div>
    ) : null;

  const renderFormula = (label?: string) => {
    const wrapped = slide.mathFormula ? wrapDisplayFormula(slide.mathFormula) : '';
    if (!wrapped) return null;
    return (
      <div className={`rounded-xl border px-4 py-3 text-center ${theme.formulaBg}`}>
        {label && (
          <div className="text-[10px] font-bold tracking-widest uppercase text-sky-200 mb-1">
            {label}
          </div>
        )}
        <div className="text-base sm:text-lg font-bold">
          <MathText text={wrapped} />
        </div>
      </div>
    );
  };

  const renderVisualFrame = () =>
    hasVisual ? (
      <div
        className={`rounded-xl border overflow-hidden shadow-xs flex flex-col h-full ${
          theme.isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
        }`}
      >
        <div className="bg-[#0F2D7A] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-wide text-amber-300 inline-flex items-center gap-1.5">
            {hasInteractiveSpec && !preferStaticSvg ? (
              <>
                <SlidersHorizontal className="h-3.5 w-3.5" />
                MÔ PHỎNG TƯƠNG TÁC TRỰC TIẾP
              </>
            ) : (
              'MINH HỌA TRỰC QUAN'
            )}
          </span>
          <div className="flex items-center gap-1.5">
            {hasInteractiveSpec && (
              <button
                type="button"
                onClick={() => setPreferStaticSvg((v) => !v)}
                className="rounded-md bg-white/15 hover:bg-white/25 px-2 py-0.5 text-[11px] font-semibold text-amber-200 transition-colors whitespace-nowrap shrink-0"
                title="Chuyển giữa khung mô phỏng tương tác và hình SVG tĩnh"
              >
                {preferStaticSvg ? 'Bật tương tác' : 'Xem SVG tĩnh'}
              </button>
            )}
            {!isFullscreen && onOpenSimPicker && (
              <button
                type="button"
                onClick={onOpenSimPicker}
                className="rounded-md bg-emerald-500/80 hover:bg-emerald-500 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                Đổi mô phỏng
              </button>
            )}
            {!isFullscreen && onClickUploadImage && (
              <button
                type="button"
                onClick={onClickUploadImage}
                className="rounded-md bg-white/15 hover:bg-white/25 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                Đổi ảnh
              </button>
            )}
            {!isFullscreen && onClearImage && (
              <button
                type="button"
                onClick={onClearImage}
                className="rounded-md bg-white/15 hover:bg-rose-500/70 p-0.5 text-white transition-colors"
                title="Gỡ hình / mô phỏng"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {hasInteractiveSpec && slide.visualSpec && !preferStaticSvg ? (
          <div className="flex-1 flex flex-col">
            <InteractiveMathSimCanvas
              spec={slide.visualSpec}
              isDark={theme.isDark}
              isFullscreen={isFullscreen}
            />
          </div>
        ) : (
          <div className="flex-1 p-3 bg-slate-50 flex items-center justify-center min-h-[210px]">
            {visualSrc && (
              <img
                src={visualSrc}
                alt={visualCaption}
                referrerPolicy="no-referrer"
                className="max-h-[270px] w-auto max-w-full object-contain"
              />
            )}
          </div>
        )}

        <div
          className={`px-3 py-2 border-t text-center text-xs font-semibold ${
            theme.isDark
              ? 'bg-slate-950/70 border-slate-800 text-sky-200'
              : 'bg-blue-50/80 border-blue-100 text-blue-950'
          }`}
        >
          <MathText text={visualCaption} />
        </div>
      </div>
    ) : null;

  return (
    <div
      className={`rounded-2xl border overflow-hidden shadow-md flex flex-col justify-between ${theme.bodyBg} ${theme.cardBorder} ${
        isFullscreen ? 'min-h-[76vh]' : 'min-h-[450px]'
      }`}
    >
      {/* Top Slide Header */}
      <div className={`px-5 sm:px-7 py-3.5 ${theme.headerBg}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold tracking-wide">
          <span className={theme.headerMeta}>
            {VISUAL_STYLE_LABELS[effectiveStyle].toUpperCase()} · TOÁN {deck.grade}
          </span>
          <div className="flex items-center gap-2.5">
            {!isFullscreen && !slide.interactiveQuestion && !hasVisual && onClickUploadImage && (
              <button
                type="button"
                onClick={onClickUploadImage}
                className="inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-1 text-[11px] font-semibold text-blue-100 transition-colors whitespace-nowrap shrink-0"
              >
                <ImageIcon className="h-3.5 w-3.5 text-amber-300" />
                + Chèn hình
              </button>
            )}
            <div className="flex items-center gap-2">
              <div className="hidden sm:block w-20 h-1.5 rounded-full bg-white/20 overflow-hidden">
                <div
                  className={`h-full bg-amber-400 transition-all duration-200 ${
                    progressPct >= 95
                      ? 'w-full'
                      : progressPct >= 82
                        ? 'w-10/12'
                        : progressPct >= 66
                          ? 'w-8/12'
                          : progressPct >= 50
                            ? 'w-6/12'
                            : progressPct >= 33
                              ? 'w-4/12'
                              : progressPct >= 16
                                ? 'w-2/12'
                                : 'w-1/12'
                  }`}
                />
              </div>
              <span className="tabular-nums text-blue-100">
                {String(slide.slideNumber).padStart(2, '0')} / {String(deck.slides.length).padStart(2, '0')}
              </span>
            </div>
          </div>
        </div>
        <h3
          className={`mt-1 font-extrabold tracking-tight text-balance ${theme.headerTitle} ${
            isFullscreen ? 'text-2xl sm:text-3xl' : 'text-lg sm:text-xl'
          }`}
        >
          <MathText text={slide.title} />
        </h3>
      </div>

      {/* Main Content Stage */}
      <div className={`flex-1 flex flex-col justify-between gap-4 ${isFullscreen ? 'p-7 sm:p-9' : 'p-5 sm:p-6'}`}>
        {/* 1. QUIZ ARENA (Kahoot/Millionaire 2x2 Stage) */}
        {effectiveStyle === 'quiz_arena' && slide.interactiveQuestion && (
          <div className="space-y-4">
            <div className={`rounded-xl border p-4 sm:p-5 ${theme.formulaBg}`}>
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold tracking-wider text-amber-300 mb-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5" />
                  CÂU HỎI THỬ THÁCH TẠI LỚP
                </span>
                {selectedQuizAnswer !== null && (
                  <button
                    type="button"
                    onClick={() => onSelectQuizAnswer(null)}
                    className="inline-flex items-center gap-1 rounded-md bg-white/15 hover:bg-white/25 px-2 py-0.5 text-[11px] text-white whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Chọn lại
                  </button>
                )}
              </div>
              <div className={`font-bold text-white leading-snug ${isFullscreen ? 'text-xl' : 'text-base'}`}>
                <MathText text={slide.interactiveQuestion.question} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {slide.interactiveQuestion.options.slice(0, 4).map((opt, idx) => {
                const labels = ['A', 'B', 'C', 'D'];
                const badgeBg = ['bg-blue-600', 'bg-teal-600', 'bg-amber-500', 'bg-violet-600'][idx];
                const isSelected = selectedQuizAnswer === idx;
                const isCorrect = idx === slide.interactiveQuestion!.correctIndex;

                let tileClass = `${theme.cardBg} ${theme.cardBorder} hover:border-amber-400`;
                if (selectedQuizAnswer !== null) {
                  if (isCorrect) {
                    tileClass = theme.isDark
                      ? 'bg-emerald-900/60 border-emerald-400 ring-1 ring-emerald-400'
                      : 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500';
                  } else if (isSelected) {
                    tileClass = theme.isDark
                      ? 'bg-rose-900/60 border-rose-400'
                      : 'bg-rose-50 border-rose-400';
                  }
                }

                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onSelectQuizAnswer(idx)}
                    className={`group flex items-center gap-3.5 rounded-xl border p-3.5 text-left transition-all ${tileClass}`}
                  >
                    <span
                      className={`h-10 w-10 rounded-lg flex items-center justify-center text-base font-extrabold text-white shrink-0 ${badgeBg}`}
                    >
                      {labels[idx]}
                    </span>
                    <span className={`flex-1 font-semibold leading-snug ${theme.textPrimary} ${isFullscreen ? 'text-base' : 'text-sm'}`}>
                      <MathText text={opt} />
                    </span>
                    {selectedQuizAnswer !== null && isCorrect && (
                      <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
                    )}
                    {selectedQuizAnswer !== null && isSelected && !isCorrect && (
                      <XCircle className="h-5 w-5 text-rose-500 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>

            {selectedQuizAnswer !== null && (
              <div
                className={`rounded-xl border px-4 py-3 text-xs sm:text-sm leading-relaxed ${
                  selectedQuizAnswer === slide.interactiveQuestion.correctIndex
                    ? theme.isDark
                      ? 'bg-emerald-950/70 border-emerald-400/60 text-emerald-100'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    : theme.isDark
                      ? 'bg-amber-950/60 border-amber-400/60 text-amber-100'
                      : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}
              >
                <span className="font-bold">
                  {selectedQuizAnswer === slide.interactiveQuestion.correctIndex
                    ? 'Chính xác! '
                    : `Đáp án đúng là ${['A', 'B', 'C', 'D'][slide.interactiveQuestion.correctIndex]}. `}
                </span>
                <MathText text={slide.interactiveQuestion.explanation} />
              </div>
            )}
          </div>
        )}

        {/* 2. STORY JOURNEY (Adventure / Multi-stage Mission Track) */}
        {effectiveStyle === 'story_journey' && !hasVisual && (() => {
          const stages = deriveDisplayCards(slide, 'Chặng').slice(0, 4);
          return (
            <div className="space-y-4">
              <div className={`rounded-xl border p-4 ${theme.cardAltBg} ${theme.cardBorder}`}>
                <div className={`flex items-center gap-1.5 text-[11px] font-bold tracking-wide uppercase mb-1 ${theme.accentTexts[0]}`}>
                  <Compass className="h-3.5 w-3.5" />
                  Kịch bản & Nhiệm vụ lớp học
                </div>
                <div className={`font-bold leading-relaxed ${theme.textPrimary} ${isFullscreen ? 'text-lg' : 'text-sm'}`}>
                  <MathText text={slide.bulletPoints[0] || slide.title} />
                </div>
              </div>

              <div className="relative pt-2">
                <div
                  aria-hidden="true"
                  className="hidden md:block absolute top-6 left-10 right-10 h-1 rounded-full bg-amber-400/70"
                />
                <div
                  className={`grid grid-cols-1 gap-3.5 ${
                    stages.length === 4 ? 'md:grid-cols-4' : stages.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
                  }`}
                >
                  {stages.map((st, idx) => (
                    <div key={idx} className="relative flex flex-col items-center">
                      <div
                        className={`z-10 h-9 w-9 rounded-full flex items-center justify-center text-sm font-extrabold shadow-xs ${theme.accentNodes[idx % 4]}`}
                      >
                        {idx + 1}
                      </div>
                      <div
                        className={`mt-2.5 w-full flex-1 rounded-xl border overflow-hidden ${theme.cardBg} ${theme.cardBorder}`}
                      >
                        <div className={`h-1 w-full ${theme.accentTopBars[idx % 4]}`} />
                        <div className="p-3.5 space-y-1.5">
                          <div className={`text-[10px] font-bold uppercase tracking-wide ${theme.accentTexts[idx % 4]}`}>
                            {st.tag || `Chặng ${idx + 1}`}
                          </div>
                          <div className={`text-sm font-bold leading-snug ${theme.textPrimary}`}>
                            <MathText text={st.heading} />
                          </div>
                          <div className={`text-xs leading-relaxed ${theme.textMuted}`}>
                            <MathText text={st.body} />
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                {slide.mathFormula && (
                  <div className={slide.callout ? 'md:col-span-5' : 'md:col-span-12'}>
                    {renderFormula()}
                  </div>
                )}
                {slide.callout && (
                  <div className={slide.mathFormula ? 'md:col-span-7' : 'md:col-span-12'}>
                    {renderCallout()}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* 3. FORMULA SPOTLIGHT */}
        {effectiveStyle === 'formula_spotlight' && !hasVisual && (() => {
          const cards = deriveDisplayCards(slide, 'Lưu ý').slice(0, 3);
          return (
            <div className="space-y-4">
              {renderFormula('CÔNG THỨC & ĐỊNH LÝ CỐT LÕI')}
              <div
                className={`grid grid-cols-1 gap-3.5 ${
                  cards.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
                }`}
              >
                {cards.map((card, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border overflow-hidden ${theme.cardBg} ${theme.cardBorder}`}
                  >
                    <div className={`h-1 w-full ${theme.accentTopBars[idx % 4]}`} />
                    <div className="p-4 space-y-1.5">
                      <div className={`text-[11px] font-bold uppercase tracking-wide ${theme.accentTexts[idx % 4]}`}>
                        {card.tag || `Ứng dụng ${idx + 1}`}
                      </div>
                      <div className={`text-sm font-bold ${theme.textPrimary}`}>
                        <MathText text={card.heading} />
                      </div>
                      <div className={`text-xs leading-relaxed ${theme.textMuted}`}>
                        <MathText text={card.body} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {renderCallout()}
            </div>
          );
        })()}

        {/* 4. STEP SOLUTION */}
        {effectiveStyle === 'step_solution' && !hasVisual && (() => {
          const steps =
            slide.highlightCards && slide.highlightCards.length >= 2
              ? slide.highlightCards.slice(0, 4)
              : slide.bulletPoints.length >= 2
                ? slide.bulletPoints.slice(1, 5).map((b, i) => parseBulletToCard(b, i, 'Bước'))
                : deriveDisplayCards(slide, 'Bước').slice(0, 3);
          return (
            <div className="space-y-4">
              <div className={`rounded-xl border p-4 ${theme.cardAltBg} ${theme.cardBorder}`}>
                <div className={`text-[11px] font-bold tracking-wide uppercase mb-1 ${theme.accentTexts[0]}`}>
                  Đề bài minh họa
                </div>
                <div className={`font-bold leading-relaxed ${theme.textPrimary} ${isFullscreen ? 'text-lg' : 'text-sm'}`}>
                  <MathText text={slide.bulletPoints[0] || slide.title} />
                </div>
              </div>

              <div
                className={`grid grid-cols-1 gap-3.5 ${
                  steps.length === 4 ? 'md:grid-cols-4' : steps.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
                }`}
              >
                {steps.map((step, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border overflow-hidden ${theme.cardBg} ${theme.cardBorder}`}
                  >
                    <div className={`px-3.5 py-2 text-xs font-extrabold ${theme.accentNodes[idx % 4]}`}>
                      BƯỚC {idx + 1}
                    </div>
                    <div className="p-3.5 space-y-1.5">
                      <div className={`text-sm font-bold leading-snug ${theme.textPrimary}`}>
                        <MathText text={step.heading} />
                      </div>
                      <div className={`text-xs leading-relaxed ${theme.textMuted}`}>
                        <MathText text={step.body} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                {slide.mathFormula && (
                  <div className={slide.callout ? 'md:col-span-5' : 'md:col-span-12'}>
                    {renderFormula('KẾT QUẢ CHỐT')}
                  </div>
                )}
                {slide.callout && (
                  <div className={slide.mathFormula ? 'md:col-span-7 flex items-stretch' : 'md:col-span-12'}>
                    <div className="w-full">{renderCallout()}</div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* 5. SUMMARY PILLARS */}
        {effectiveStyle === 'summary_pillars' && !hasVisual && (() => {
          const pillars = deriveDisplayCards(slide, 'Trụ cột').slice(0, 3);
          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {pillars.map((pillar, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border overflow-hidden flex flex-col ${theme.cardBg} ${theme.cardBorder}`}
                  >
                    <div className={`px-4 py-2.5 text-xs font-extrabold tracking-wide ${theme.accentNodes[idx % 4]}`}>
                      TRỤ CỘT 0{idx + 1} · {(pillar.tag || 'Ghi nhớ').toUpperCase()}
                    </div>
                    <div className="p-4 space-y-2 flex-1">
                      <div className={`text-base font-bold ${theme.textPrimary}`}>
                        <MathText text={pillar.heading} />
                      </div>
                      <div className={`text-xs sm:text-sm leading-relaxed ${theme.textMuted}`}>
                        <MathText text={pillar.body} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {renderCallout()}
            </div>
          );
        })()}

        {/* 6. SPLIT VISUAL (Knowledge Cards / Bullets + Diagram/Photo) */}
        {(effectiveStyle === 'split_visual' || (hasVisual && effectiveStyle !== 'quiz_arena')) && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
            <div className="md:col-span-6 flex flex-col justify-between gap-3">
              {slide.highlightCards && slide.highlightCards.length >= 2 ? (
                <div className="space-y-2.5">
                  {slide.highlightCards.slice(0, 3).map((card, idx) => (
                    <div
                      key={idx}
                      className={`rounded-xl border overflow-hidden ${theme.cardBg} ${theme.cardBorder}`}
                    >
                      <div className={`h-1 w-full ${theme.accentTopBars[idx % 4]}`} />
                      <div className="px-3.5 py-2.5">
                        <div className={`text-xs font-bold ${theme.accentTexts[idx % 4]}`}>
                          {card.tag ? `${card.tag} · ` : ''}
                          <MathText text={card.heading} className="inline" />
                        </div>
                        <div className={`mt-1 text-xs leading-relaxed ${theme.textPrimary}`}>
                          <MathText text={card.body} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={`rounded-xl border p-4 flex-1 ${theme.cardBg} ${theme.cardBorder}`}>
                  <ul className={`space-y-2.5 text-sm ${theme.textPrimary}`}>
                    {slide.bulletPoints.map((bp, idx) => (
                      <li key={idx} className="flex items-start gap-2.5">
                        <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${theme.accentTopBars[idx % 4]}`} />
                        <span className="leading-relaxed">
                          <MathText text={bp} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {renderFormula()}
              {renderCallout()}
            </div>

            <div className="md:col-span-6">{renderVisualFrame()}</div>
          </div>
        )}

        {/* 7. BENTO CARDS (Default Rich Infographic Grid) */}
        {effectiveStyle === 'bento_cards' && !hasVisual && (() => {
          const cards = deriveDisplayCards(slide, 'Điểm nhấn').slice(0, 4);
          return (
            <div className="space-y-4">
              <div
                className={`grid grid-cols-1 gap-3.5 ${
                  cards.length === 4 ? 'md:grid-cols-2' : cards.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
                }`}
              >
                {cards.map((card, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border overflow-hidden ${theme.cardBg} ${theme.cardBorder}`}
                  >
                    <div className={`h-1 w-full ${theme.accentTopBars[idx % 4]}`} />
                    <div className="p-4 space-y-1.5">
                      <div className={`text-[11px] font-bold uppercase tracking-wide ${theme.accentTexts[idx % 4]}`}>
                        0{idx + 1} · {card.tag || 'Trọng tâm'}
                      </div>
                      <div className={`text-sm sm:text-base font-bold leading-snug ${theme.textPrimary}`}>
                        <MathText text={card.heading} />
                      </div>
                      <div className={`text-xs sm:text-sm leading-relaxed ${theme.textMuted}`}>
                        <MathText text={card.body} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                {slide.mathFormula && (
                  <div className={slide.callout ? 'md:col-span-5' : 'md:col-span-12'}>
                    {renderFormula()}
                  </div>
                )}
                {slide.callout && (
                  <div className={slide.mathFormula ? 'md:col-span-7' : 'md:col-span-12'}>
                    {renderCallout()}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Speaker Notes Footer */}
        {slide.speakerNotes && (
          <div className={`pt-3 border-t text-xs ${theme.cardBorder} ${theme.textMuted}`}>
            <span className={`font-bold ${theme.accentTexts[2]}`}>Ghi chú giáo viên: </span>
            <MathText text={slide.speakerNotes} className="inline" />
          </div>
        )}
      </div>
    </div>
  );
};

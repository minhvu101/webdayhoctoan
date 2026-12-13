import type {
  SlideDeckData,
  SlideHighlightCard,
  SlideItem,
  SlideVisualSpec,
  SlideVisualStyle,
  SlideVisualTheme,
} from '../src/types.ts';
import {
  normalizeRichMathString,
  normalizeTexExpression,
  safeMathTruncate,
} from '../src/lib/mathFormat.ts';

function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function sanitizeImageDataUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

const VALID_THEMES = new Set<SlideVisualTheme>([
  'royal_modern',
  'game_arena',
  'emerald_stem',
  'warm_editorial',
]);

const VALID_STYLES = new Set<SlideVisualStyle>([
  'bento_cards',
  'story_journey',
  'formula_spotlight',
  'step_solution',
  'split_visual',
  'quiz_arena',
  'summary_pillars',
]);

const VALID_LAYOUTS = new Set<SlideItem['layout']>([
  'title',
  'concept',
  'example',
  'quiz',
  'summary',
]);

function sanitizeVisualSpec(spec?: SlideVisualSpec): SlideVisualSpec | undefined {
  if (!spec || typeof spec !== 'object') return undefined;
  const validKinds = new Set([
    'coordinate_graph',
    'geometry_2d',
    'geometry_3d',
    'number_line',
    'flow_diagram',
    'roadmap_stages',
    'mind_map',
  ]);
  if (!validKinds.has(spec.kind)) return undefined;
  return {
    kind: spec.kind,
    caption: safeMathSlice(normalizeRichMathString(String(spec.caption || '')), 180),
    ...(Array.isArray(spec.xRange) && spec.xRange.length === 2
      ? { xRange: [Number(spec.xRange[0]) || -4, Number(spec.xRange[1]) || 4] as [number, number] }
      : {}),
    ...(Array.isArray(spec.yRange) && spec.yRange.length === 2
      ? { yRange: [Number(spec.yRange[0]) || -3, Number(spec.yRange[1]) || 5] as [number, number] }
      : {}),
    ...(Array.isArray(spec.curves)
      ? {
          curves: spec.curves.slice(0, 3).map((c) => ({
            expr: String(c?.expr || '').slice(0, 120),
            ...(c?.label ? { label: String(c.label).slice(0, 60) } : {}),
            ...(c?.color ? { color: String(c.color).slice(0, 24) } : {}),
          })),
        }
      : {}),
    ...(Array.isArray(spec.points)
      ? {
          points: spec.points.slice(0, 14).map((p) => ({
            label: String(p?.label || '').slice(0, 24),
            x: Number.isFinite(Number(p?.x)) ? Number(p.x) : 0,
            y: Number.isFinite(Number(p?.y)) ? Number(p.y) : 0,
          })),
        }
      : {}),
    ...(Array.isArray(spec.segments)
      ? {
          segments: spec.segments.slice(0, 20).map((s) => ({
            from: String(s?.from || '').slice(0, 24),
            to: String(s?.to || '').slice(0, 24),
            dashed: Boolean(s?.dashed),
            arrow: Boolean(s?.arrow),
            ...(s?.color ? { color: String(s.color).slice(0, 24) } : {}),
            ...(s?.label ? { label: String(s.label).slice(0, 24) } : {}),
          })),
        }
      : {}),
    ...(Array.isArray(spec.circles)
      ? {
          circles: spec.circles.slice(0, 4).map((c) => ({
            cx: Number.isFinite(Number(c?.cx)) ? Number(c.cx) : 0,
            cy: Number.isFinite(Number(c?.cy)) ? Number(c.cy) : 0,
            r: Number.isFinite(Number(c?.r)) && Number(c.r) > 0 ? Number(c.r) : 1,
            dashed: Boolean(c?.dashed),
            ...(c?.label ? { label: String(c.label).slice(0, 24) } : {}),
          })),
        }
      : {}),
    ...(Array.isArray(spec.marks)
      ? { marks: spec.marks.slice(0, 8).map((m) => String(m || '').slice(0, 24)) }
      : {}),
    ...(Array.isArray(spec.signs)
      ? { signs: spec.signs.slice(0, 9).map((s) => String(s || '').slice(0, 12)) }
      : {}),
    ...(Array.isArray(spec.steps)
      ? { steps: spec.steps.slice(0, 6).map((s) => safeMathSlice(normalizeRichMathString(String(s || '')), 140)) }
      : {}),
  };
}

function safeMathSlice(raw: unknown, maxLen: number): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.length <= maxLen) return s;
  return safeMathTruncate(s, maxLen);
}

function normMixed(raw: unknown, maxLen: number): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  return safeMathSlice(normalizeRichMathString(s), maxLen);
}

function normFormula(raw: unknown, maxLen: number): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  return safeMathSlice(normalizeTexExpression(s), maxLen);
}

function sanitizeDeckForHtml(deck: SlideDeckData, teacherName?: string) {
  const safeTheme: SlideVisualTheme = VALID_THEMES.has(deck.theme || 'royal_modern')
    ? (deck.theme as SlideVisualTheme)
    : 'royal_modern';

  const slides = (Array.isArray(deck.slides) ? deck.slides : []).slice(0, 60).map((s, idx) => {
    const layout: SlideItem['layout'] = VALID_LAYOUTS.has(s.layout) ? s.layout : idx === 0 ? 'title' : 'concept';
    const visualStyle: SlideVisualStyle | undefined =
      s.visualStyle && VALID_STYLES.has(s.visualStyle) ? s.visualStyle : undefined;
    const highlightCards: SlideHighlightCard[] = Array.isArray(s.highlightCards)
      ? s.highlightCards.slice(0, 4).map((c) => ({
          ...(c?.tag ? { tag: normMixed(c.tag, 56) } : {}),
          heading: normMixed(c?.heading || '', 160),
          body: normMixed(c?.body || '', 420),
        }))
      : [];
    const imageDataUrl = sanitizeImageDataUrl(s.imageDataUrl);
    const visualSpec = sanitizeVisualSpec(s.visualSpec);

    return {
      slideNumber: idx + 1,
      title: normMixed(s.title || `Slide ${idx + 1}`, 260),
      layout,
      visualStyle,
      bulletPoints: Array.isArray(s.bulletPoints)
        ? s.bulletPoints.slice(0, 8).map((b) => normMixed(b || '', 540))
        : [],
      highlightCards,
      callout: s.callout ? normMixed(s.callout, 360) : undefined,
      mathFormula: s.mathFormula ? normFormula(s.mathFormula, 420) : undefined,
      imageDataUrl,
      imageCaption: s.imageCaption ? normMixed(s.imageCaption, 220) : undefined,
      visualSpec,
      interactiveQuestion:
        s.interactiveQuestion &&
        s.interactiveQuestion.question &&
        Array.isArray(s.interactiveQuestion.options)
          ? {
              question: normMixed(s.interactiveQuestion.question, 850),
              options: s.interactiveQuestion.options.slice(0, 4).map((o) => normMixed(o || '', 380)),
              correctIndex: Math.min(Math.max(Number(s.interactiveQuestion.correctIndex || 0), 0), 3),
              explanation: normMixed(s.interactiveQuestion.explanation || '', 950),
            }
          : undefined,
      speakerNotes: normMixed(s.speakerNotes || '', 900),
    };
  });

  return {
    topic: normMixed(deck.topic || 'Bài giảng Toán THPT', 260),
    grade: String(deck.grade || '12').slice(0, 12),
    subtitle: normMixed(deck.subtitle || `Bài giảng Toán ${deck.grade || '12'} — THPT Bình Long`, 320),
    theme: safeTheme,
    teacherName: String(teacherName || 'Giáo viên Toán THPT Bình Long').slice(0, 120),
    optimizationSummary: deck.optimizationSummary ? normMixed(deck.optimizationSummary, 560) : undefined,
    slides,
  };
}

/**
 * Generates a rich, self-contained interactive HTML5 presentation file (.html)
 * with live animated math canvas simulations (graphs + moving tangent, interactive 3D geometry rotation,
 * trigonometry wave & projectile motion lab), step-by-step reveal, quiz arena with confetti & Web Audio,
 * chalkboard pen overlay, activity timer, speaker notes, 4 live themes, and offline-resilient math rendering.
 */
export function exportSlideDeckToHtml(deck: SlideDeckData, teacherName?: string): string {
  const safeDeck = sanitizeDeckForHtml(deck, teacherName);
  const pageTitle = escapeHtml(`${safeDeck.topic} — Bài giảng tương tác HTML5 | Toán THPT Bình Long`);
  const payloadJson = safeJsonForScript(safeDeck);

  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${pageTitle}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;600;700&family=Plus+Jakarta+Sans:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400&display=swap" rel="stylesheet" />
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous" />
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js" crossorigin="anonymous"></script>
<style>
  :root {
    --font-sans: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
    --bg-app: #090e1f;
    --stage-bg: #f4f7fc;
    --header-bg: #0f2d7a;
    --header-border: #f59e0b;
    --header-text: #ffffff;
    --header-meta: #fcd34d;
    --cover-bg: linear-gradient(135deg, #0b2563 0%, #133585 52%, #1d4ed8 100%);
    --card-bg: #ffffff;
    --card-alt: #eef4ff;
    --card-border: #dbe3f0;
    --text-main: #0f172a;
    --text-muted: #475569;
    --formula-bg: #0b2563;
    --formula-border: #fbbf24;
    --formula-text: #fde68a;
    --callout-bg: #fffbeb;
    --callout-border: #fcd34d;
    --callout-text: #78350f;
    --accent-1: #2563eb;
    --accent-2: #0d9488;
    --accent-3: #d97706;
    --accent-4: #4f46e5;
    --shadow-card: 0 8px 24px -10px rgba(15, 23, 42, 0.14);
    --dock-bg: rgba(11, 18, 38, 0.9);
    --dock-border: rgba(148, 163, 184, 0.24);
  }

  [data-theme="game_arena"] {
    --stage-bg: #0d142e;
    --header-bg: #131e44;
    --header-border: #fbbf24;
    --header-text: #ffffff;
    --header-meta: #fcd34d;
    --cover-bg: linear-gradient(135deg, #090e26 0%, #131f48 52%, #1e1b4b 100%);
    --card-bg: #16224c;
    --card-alt: #1c2a5a;
    --card-border: #334b8f;
    --text-main: #f8fafc;
    --text-muted: #cbd5e1;
    --formula-bg: #070b1e;
    --formula-border: #fbbf24;
    --formula-text: #fde68a;
    --callout-bg: #1b2a54;
    --callout-border: rgba(251, 191, 36, 0.7);
    --callout-text: #fef3c7;
    --accent-1: #38bdf8;
    --accent-2: #34d399;
    --accent-3: #fbbf24;
    --accent-4: #f472b6;
    --shadow-card: 0 12px 30px -12px rgba(0, 0, 0, 0.45);
  }

  [data-theme="emerald_stem"] {
    --stage-bg: #f3faf7;
    --header-bg: #065f46;
    --header-border: #fbbf24;
    --header-text: #ffffff;
    --header-meta: #fde68a;
    --cover-bg: linear-gradient(135deg, #064e3b 0%, #065f46 50%, #0d9488 100%);
    --card-bg: #ffffff;
    --card-alt: #ecfdf5;
    --card-border: #a7f3d0;
    --text-main: #0f172a;
    --text-muted: #475569;
    --formula-bg: #064e3b;
    --formula-border: #fbbf24;
    --formula-text: #fef08a;
    --callout-bg: #ecfdf5;
    --callout-border: #34d399;
    --callout-text: #064e3b;
    --accent-1: #059669;
    --accent-2: #0284c7;
    --accent-3: #d97706;
    --accent-4: #7c3aed;
  }

  [data-theme="warm_editorial"] {
    --stage-bg: #faf8f5;
    --header-bg: #1e293b;
    --header-border: #f97316;
    --header-text: #ffffff;
    --header-meta: #fdba74;
    --cover-bg: linear-gradient(135deg, #1e293b 0%, #27364e 55%, #334155 100%);
    --card-bg: #ffffff;
    --card-alt: #fff7ed;
    --card-border: #e5e7eb;
    --text-main: #0f172a;
    --text-muted: #475569;
    --formula-bg: #1e293b;
    --formula-border: #f97316;
    --formula-text: #fed7aa;
    --callout-bg: #fff7ed;
    --callout-border: #fb923c;
    --callout-text: #7c2d12;
    --accent-1: #ea580c;
    --accent-2: #0d9488;
    --accent-3: #2563eb;
    --accent-4: #9333ea;
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    font-family: var(--font-sans);
    background: var(--bg-app);
    color: var(--text-main);
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }

  .app-shell {
    position: relative;
    width: 100vw;
    height: 100vh;
    display: flex;
    flex-direction: column;
    background: radial-gradient(circle at 20% 0%, rgba(37, 99, 235, 0.2), transparent 45%),
                radial-gradient(circle at 85% 100%, rgba(16, 185, 129, 0.16), transparent 45%),
                #060b18;
  }

  /* Top progress bar */
  .top-progress {
    height: 4px;
    width: 100%;
    background: rgba(255, 255, 255, 0.08);
    flex-shrink: 0;
    z-index: 30;
  }
  .top-progress-fill {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, #38bdf8, #fbbf24, #34d399);
    transition: width 320ms cubic-bezier(0.16, 1, 0.3, 1);
  }

  /* Stage wrapper */
  .stage-viewport {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px 18px 80px;
    position: relative;
    perspective: 1400px;
  }

  .slide-frame {
    position: relative;
    width: min(1260px, calc(100vw - 36px));
    height: min(calc(100vh - 98px), 740px);
    background: var(--stage-bg);
    border-radius: 20px;
    overflow: hidden;
    box-shadow: 0 28px 70px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.12);
    display: flex;
    flex-direction: column;
    transform-origin: center center;
    will-change: transform, opacity;
  }

  /* Slide transitions */
  .slide-enter-smooth { animation: slideSmoothIn 360ms cubic-bezier(0.16, 1, 0.3, 1) both; }
  .slide-enter-cube   { animation: slideCubeIn 420ms cubic-bezier(0.16, 1, 0.3, 1) both; }
  .slide-enter-zoom   { animation: slideZoomIn 340ms cubic-bezier(0.16, 1, 0.3, 1) both; }
  .slide-enter-none   { animation: none; }

  @keyframes slideSmoothIn {
    from { opacity: 0; transform: translateX(36px) scale(0.985); }
    to   { opacity: 1; transform: translateX(0) scale(1); }
  }
  @keyframes slideCubeIn {
    from { opacity: 0; transform: rotateY(-12deg) translateX(48px) scale(0.96); }
    to   { opacity: 1; transform: rotateY(0deg) translateX(0) scale(1); }
  }
  @keyframes slideZoomIn {
    from { opacity: 0; transform: scale(0.93); }
    to   { opacity: 1; transform: scale(1); }
  }

  /* Reveal stagger items */
  .reveal-item {
    transition: opacity 280ms ease, transform 320ms cubic-bezier(0.16, 1, 0.3, 1);
    will-change: transform, opacity;
  }
  .reveal-item.is-hidden {
    opacity: 0.12;
    transform: translateY(14px) scale(0.985);
    filter: blur(2px);
    pointer-events: none;
  }
  .reveal-item.is-shown {
    opacity: 1;
    transform: translateY(0) scale(1);
    filter: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .slide-enter-smooth, .slide-enter-cube, .slide-enter-zoom { animation: none !important; }
    .reveal-item { transition: none !important; }
  }

  /* Cover slide */
  .cover-slide {
    position: relative;
    flex: 1;
    background: var(--cover-bg);
    color: #ffffff;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 40px 52px;
    overflow: hidden;
  }
  #cover-bg-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    opacity: 0.52;
  }
  .cover-content {
    position: relative;
    z-index: 2;
    max-width: 860px;
    margin: auto 0;
  }
  .cover-meta {
    position: relative;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    font-size: 13px;
    font-weight: 600;
    color: #fde68a;
    letter-spacing: 0.02em;
  }
  .cover-title {
    margin: 14px 0 12px;
    font-size: clamp(2rem, 3.6vw, 3.2rem);
    font-weight: 800;
    line-height: 1.15;
    text-wrap: balance;
    letter-spacing: -0.02em;
  }
  .cover-sub {
    margin: 0 0 22px;
    font-size: clamp(1rem, 1.45vw, 1.2rem);
    color: rgba(241, 245, 249, 0.9);
    line-height: 1.55;
  }
  .cover-objectives {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 12px;
    margin-top: 16px;
  }
  .cover-obj-card {
    background: rgba(255, 255, 255, 0.11);
    backdrop-filter: blur(8px);
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 14px;
    padding: 13px 16px;
    font-size: 14px;
    line-height: 1.48;
    color: #f8fafc;
  }
  .cover-footer {
    position: relative;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 13px;
    color: rgba(226, 232, 240, 0.85);
    border-top: 1px solid rgba(255, 255, 255, 0.16);
    padding-top: 14px;
  }

  /* Standard slide header */
  .slide-header {
    background: var(--header-bg);
    border-bottom: 3px solid var(--header-border);
    padding: 15px 28px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-shrink: 0;
  }
  .slide-kicker {
    font-size: 12px;
    font-weight: 700;
    color: var(--header-meta);
    letter-spacing: 0.04em;
    margin-bottom: 2px;
  }
  .slide-title {
    margin: 0;
    font-size: clamp(1.2rem, 2.05vw, 1.7rem);
    font-weight: 800;
    color: var(--header-text);
    line-height: 1.22;
    text-wrap: balance;
  }
  .slide-counter {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    font-size: 13px;
    font-weight: 700;
    color: var(--header-meta);
    white-space: nowrap;
  }

  /* Slide body */
  .slide-body {
    flex: 1;
    min-height: 0;
    padding: 20px 28px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow-y: auto;
  }

  /* Layout grids */
  .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
  .grid-4 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
  .split-layout {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1.05fr 1.15fr;
    gap: 20px;
    align-items: stretch;
  }
  .split-col {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
  }

  /* Info cards */
  .info-card {
    background: var(--card-bg);
    border: 1px solid var(--card-border);
    border-radius: 16px;
    padding: 16px 18px;
    box-shadow: var(--shadow-card);
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: transform 200ms cubic-bezier(0.16, 1, 0.3, 1), border-color 200ms ease;
  }
  .info-card:hover { transform: translateY(-2px); }
  .card-top-accent {
    position: absolute;
    top: 0; left: 0; right: 0;
    height: 4px;
  }
  .card-tag {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.03em;
    opacity: 0.9;
  }
  .card-heading {
    margin: 0;
    font-size: 16px;
    font-weight: 800;
    color: var(--text-main);
    line-height: 1.3;
  }
  .card-body {
    margin: 0;
    font-size: 14.5px;
    color: var(--text-muted);
    line-height: 1.55;
  }

  /* Formula box */
  .formula-box {
    background: var(--formula-bg);
    border: 2px solid var(--formula-border);
    color: var(--formula-text);
    border-radius: 16px;
    padding: 16px 22px;
    text-align: center;
    font-size: clamp(1.1rem, 1.75vw, 1.48rem);
    font-weight: 700;
    box-shadow: 0 12px 28px -12px rgba(0, 0, 0, 0.35);
    overflow-x: auto;
  }
  .formula-box .katex { color: var(--formula-text); font-size: 1.18em; }
  .katex { line-height: 1.35; }
  .katex .mfrac .frac-line { border-bottom-color: currentColor !important; border-bottom-width: 0.06em !important; }

  /* Bullet list */
  .bullet-list {
    background: var(--card-bg);
    border: 1px solid var(--card-border);
    border-radius: 16px;
    padding: 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: var(--shadow-card);
  }
  .bullet-row {
    display: flex;
    align-items: flex-start;
    gap: 11px;
    font-size: 15px;
    line-height: 1.55;
    color: var(--text-main);
  }
  .bullet-num {
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 700;
    color: #fff;
    margin-top: 2px;
  }

  /* Callout banner */
  .callout-banner {
    margin-top: auto;
    background: var(--callout-bg);
    border: 1px solid var(--callout-border);
    color: var(--callout-text);
    border-radius: 14px;
    padding: 12px 16px;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.48;
    display: flex;
    align-items: center;
    gap: 10px;
  }

  /* Interactive Visual / Simulation Stage */
  .sim-panel {
    background: var(--card-bg);
    border: 1px solid var(--card-border);
    border-radius: 18px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: var(--shadow-card);
    min-height: 310px;
    flex: 1;
  }
  .sim-canvas-wrap {
    position: relative;
    flex: 1;
    min-height: 240px;
    border-radius: 12px;
    overflow: hidden;
    background: #0b132b;
    border: 1px solid rgba(148, 163, 184, 0.2);
  }
  .sim-canvas-wrap canvas {
    width: 100%;
    height: 100%;
    display: block;
    cursor: grab;
  }
  .sim-canvas-wrap canvas:active { cursor: grabbing; }
  .sim-hud {
    position: absolute;
    top: 10px;
    left: 10px;
    background: rgba(15, 23, 42, 0.84);
    backdrop-filter: blur(6px);
    color: #f8fafc;
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 10px;
    padding: 6px 10px;
    font-family: var(--font-mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .sim-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    background: var(--card-alt);
    border-radius: 12px;
    border: 1px solid var(--card-border);
  }
  .sim-slider-group {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 700;
    color: var(--text-main);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }
  .sim-slider-group input[type="range"] {
    width: 82px;
    accent-color: var(--accent-1);
    cursor: pointer;
  }
  .sim-btn {
    border: 1px solid var(--card-border);
    background: var(--card-bg);
    color: var(--text-main);
    border-radius: 9px;
    padding: 6px 11px;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
    font-family: var(--font-sans);
    transition: transform 140ms ease, background 140ms ease;
    white-space: nowrap;
  }
  .sim-btn:hover { transform: translateY(-1px); }
  .sim-btn.primary {
    background: var(--accent-1);
    color: #fff;
    border-color: transparent;
  }
  .sim-caption {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-muted);
    text-align: center;
  }

  /* Interactive Roadmap / Flow / Mind-Map */
  .roadmap-track {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 12px;
    position: relative;
    padding: 6px 2px;
  }
  .roadmap-node {
    background: var(--card-bg);
    border: 1px solid var(--card-border);
    border-radius: 16px;
    padding: 14px;
    cursor: pointer;
    position: relative;
    transition: transform 200ms cubic-bezier(0.16, 1, 0.3, 1), border-color 200ms ease, box-shadow 200ms ease;
    box-shadow: var(--shadow-card);
  }
  .roadmap-node:hover, .roadmap-node.active {
    transform: translateY(-4px);
    border-color: var(--accent-1);
    box-shadow: 0 14px 28px -10px rgba(37, 99, 235, 0.35);
  }
  .roadmap-step-num {
    width: 32px; height: 32px;
    border-radius: 10px;
    display: inline-flex;
    align-items: center; justify-content: center;
    font-family: var(--font-mono);
    font-weight: 800;
    font-size: 14px;
    color: #fff;
    margin-bottom: 8px;
  }

  /* Uploaded real image display */
  .slide-photo-frame {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: var(--card-bg);
    border: 1px solid var(--card-border);
    border-radius: 16px;
    padding: 14px;
    gap: 8px;
    overflow: hidden;
  }
  .slide-photo-frame img {
    max-width: 100%;
    max-height: 360px;
    object-fit: contain;
    border-radius: 10px;
  }

  /* Quiz Arena */
  .quiz-wrap {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .quiz-question-card {
    background: var(--card-bg);
    border: 2px solid var(--accent-1);
    border-radius: 18px;
    padding: 18px 22px;
    font-size: clamp(1.05rem, 1.55vw, 1.32rem);
    font-weight: 700;
    line-height: 1.5;
    color: var(--text-main);
    box-shadow: var(--shadow-card);
  }
  .quiz-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  .quiz-opt {
    border: 2px solid var(--card-border);
    background: var(--card-bg);
    color: var(--text-main);
    border-radius: 16px;
    padding: 16px 18px;
    text-align: left;
    cursor: pointer;
    display: flex;
    align-items: flex-start;
    gap: 12px;
    font-family: var(--font-sans);
    font-size: 15.5px;
    font-weight: 600;
    line-height: 1.45;
    transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), border-color 180ms ease, background 180ms ease;
    box-shadow: var(--shadow-card);
  }
  .quiz-opt:hover:not(:disabled) {
    transform: translateY(-3px);
    border-color: var(--accent-1);
  }
  .quiz-opt-letter {
    flex-shrink: 0;
    width: 34px; height: 34px;
    border-radius: 10px;
    display: inline-flex;
    align-items: center; justify-content: center;
    font-family: var(--font-mono);
    font-weight: 800;
    font-size: 15px;
    color: #fff;
  }
  .quiz-opt.correct {
    border-color: #10b981;
    background: rgba(16, 185, 129, 0.14);
  }
  .quiz-opt.wrong {
    border-color: #ef4444;
    background: rgba(239, 68, 68, 0.14);
  }
  .quiz-feedback {
    border-radius: 14px;
    padding: 14px 18px;
    font-size: 14.5px;
    line-height: 1.55;
    border: 1px solid;
    animation: slideSmoothIn 240ms ease both;
  }
  .quiz-feedback.ok {
    background: rgba(16, 185, 129, 0.12);
    border-color: #10b981;
    color: var(--text-main);
  }
  .quiz-feedback.err {
    background: rgba(239, 68, 68, 0.12);
    border-color: #ef4444;
    color: var(--text-main);
  }

  /* Chalkboard & Confetti overlay canvases */
  #draw-canvas, #confetti-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 20;
  }
  #draw-canvas.drawing-active {
    pointer-events: auto;
    cursor: crosshair;
  }

  /* Bottom Classroom Control Dock */
  .dock {
    position: fixed;
    bottom: 12px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 40;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 10px;
    border-radius: 16px;
    background: var(--dock-bg);
    backdrop-filter: blur(14px);
    border: 1px solid var(--dock-border);
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.45);
    max-width: calc(100vw - 20px);
    overflow-x: auto;
  }
  .dock-btn {
    border: 1px solid rgba(148, 163, 184, 0.22);
    background: rgba(255, 255, 255, 0.06);
    color: #f1f5f9;
    border-radius: 10px;
    padding: 7px 11px;
    font-size: 12.5px;
    font-weight: 600;
    font-family: var(--font-sans);
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: background 150ms ease, transform 150ms ease, border-color 150ms ease;
  }
  .dock-btn:hover { background: rgba(255, 255, 255, 0.14); transform: translateY(-1px); }
  .dock-btn.active { background: #2563eb; border-color: #60a5fa; color: #fff; }
  .dock-btn.gold { background: #f59e0b; border-color: #fbbf24; color: #0f172a; font-weight: 700; }
  .dock-sep { width: 1px; height: 22px; background: rgba(148, 163, 184, 0.24); margin: 0 2px; flex-shrink: 0; }
  .dock-select {
    background: rgba(15, 23, 42, 0.9);
    color: #f8fafc;
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 10px;
    padding: 6px 8px;
    font-size: 12px;
    font-weight: 600;
    font-family: var(--font-sans);
    cursor: pointer;
  }
  .dock-page {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    font-size: 12.5px;
    font-weight: 700;
    color: #fde68a;
    padding: 0 6px;
    white-space: nowrap;
  }

  /* Drawing palette bar */
  .draw-bar {
    position: fixed;
    top: 14px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 45;
    display: none;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border-radius: 14px;
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(148, 163, 184, 0.35);
    color: #fff;
    font-size: 12px;
    font-weight: 600;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  }
  .draw-bar.open { display: flex; }
  .color-dot {
    width: 22px; height: 22px;
    border-radius: 50%;
    border: 2px solid transparent;
    cursor: pointer;
  }
  .color-dot.selected { border-color: #fff; transform: scale(1.15); }

  /* Floating Timer Widget */
  .timer-widget {
    position: fixed;
    top: 14px;
    right: 18px;
    z-index: 45;
    display: none;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    border-radius: 16px;
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(251, 191, 36, 0.5);
    color: #fff;
    box-shadow: 0 16px 36px rgba(0, 0, 0, 0.5);
    min-width: 196px;
  }
  .timer-widget.open { display: flex; }
  .timer-readout {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    font-size: 28px;
    font-weight: 800;
    text-align: center;
    color: #fde68a;
  }

  /* Speaker Notes Drawer */
  .notes-drawer {
    position: fixed;
    bottom: 66px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 38;
    width: min(820px, calc(100vw - 32px));
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(251, 191, 36, 0.4);
    color: #f8fafc;
    border-radius: 14px;
    padding: 12px 16px;
    font-size: 13.5px;
    line-height: 1.55;
    display: none;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
  }
  .notes-drawer.open { display: block; }

  /* Modal Overlay (Overview Grid & Motion Lab) */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(6, 11, 24, 0.84);
    backdrop-filter: blur(8px);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .modal-backdrop.open { display: flex; }
  .modal-card {
    width: min(1100px, 100%);
    max-height: 90vh;
    background: #0f172a;
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 20px;
    color: #f8fafc;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 28px 70px rgba(0, 0, 0, 0.65);
  }
  .modal-head {
    padding: 14px 20px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.2);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .modal-body {
    padding: 18px 20px;
    overflow-y: auto;
    flex: 1;
  }
  .overview-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 12px;
  }
  .overview-thumb {
    background: #1e293b;
    border: 2px solid rgba(148, 163, 184, 0.22);
    border-radius: 14px;
    padding: 12px;
    text-align: left;
    color: #f8fafc;
    cursor: pointer;
    transition: transform 150ms ease, border-color 150ms ease;
    font-family: var(--font-sans);
  }
  .overview-thumb:hover { transform: translateY(-2px); border-color: #38bdf8; }
  .overview-thumb.current { border-color: #fbbf24; background: #1e3a8a; }

  /* Motion Simulation Lab inside modal */
  .lab-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 14px;
  }
  .lab-layout {
    display: grid;
    grid-template-columns: 1.55fr 1fr;
    gap: 16px;
    align-items: stretch;
  }
  .lab-canvas-box {
    background: #060b18;
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 16px;
    height: 410px;
    position: relative;
    overflow: hidden;
  }
  .lab-canvas-box canvas { width: 100%; height: 100%; display: block; cursor: grab; }
  .lab-controls-box {
    background: #1e293b;
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 16px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .lab-slider {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .lab-slider-top {
    display: flex;
    justify-content: space-between;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    color: #fde68a;
  }
  .lab-slider input[type="range"] { width: 100%; accent-color: #38bdf8; cursor: pointer; }
  .lab-metric-box {
    background: #0f172a;
    border: 1px solid rgba(56, 189, 248, 0.3);
    border-radius: 12px;
    padding: 10px 12px;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    font-size: 12.5px;
    line-height: 1.65;
    color: #e2e8f0;
  }

  @media (max-width: 900px) {
    .split-layout, .grid-2, .grid-3, .grid-4, .quiz-grid, .lab-layout {
      grid-template-columns: 1fr;
    }
    .cover-slide { padding: 24px; }
    .slide-header { padding: 12px 16px; }
    .slide-body { padding: 14px 16px; }
  }
  @media print {
    .dock, .draw-bar, .timer-widget, .notes-drawer, .modal-backdrop, .top-progress { display: none !important; }
    .app-shell, .stage-viewport { height: auto; overflow: visible; background: #fff; padding: 0; }
    .slide-frame { width: 100%; height: auto; box-shadow: none; border-radius: 0; }
  }
</style>
</head>
<body>
<div class="app-shell" id="app-shell" data-theme="${escapeHtml(safeDeck.theme)}">
  <div class="top-progress"><div class="top-progress-fill" id="progress-fill"></div></div>

  <div class="stage-viewport">
    <div class="slide-frame" id="slide-frame">
      <div id="slide-mount" style="display:flex;flex-direction:column;flex:1;min-height:0;"></div>
      <canvas id="draw-canvas"></canvas>
      <canvas id="confetti-canvas"></canvas>
    </div>
  </div>

  <!-- Drawing Bar -->
  <div class="draw-bar" id="draw-bar">
    <span>Bảng viết phấn:</span>
    <button type="button" class="color-dot selected" data-color="#ef4444" style="background:#ef4444" title="Đỏ"></button>
    <button type="button" class="color-dot" data-color="#fbbf24" style="background:#fbbf24" title="Vàng"></button>
    <button type="button" class="color-dot" data-color="#38bdf8" style="background:#38bdf8" title="Xanh ngọc"></button>
    <button type="button" class="color-dot" data-color="#10b981" style="background:#10b981" title="Xanh lá"></button>
    <button type="button" class="dock-btn" id="btn-draw-clear">Xóa nét</button>
    <button type="button" class="dock-btn" id="btn-draw-close">Tắt viết</button>
  </div>

  <!-- Activity Timer Widget -->
  <div class="timer-widget" id="timer-widget">
    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:700;color:#cbd5e1;">
      <span>Đồng hồ hoạt động</span>
      <button type="button" class="dock-btn" id="btn-timer-close" style="padding:3px 7px;">Đóng</button>
    </div>
    <div class="timer-readout" id="timer-readout">00:30</div>
    <div style="display:flex;gap:5px;justify-content:center;">
      <button type="button" class="dock-btn timer-preset" data-sec="30">30s</button>
      <button type="button" class="dock-btn timer-preset" data-sec="60">1p</button>
      <button type="button" class="dock-btn timer-preset" data-sec="120">2p</button>
      <button type="button" class="dock-btn timer-preset" data-sec="300">5p</button>
    </div>
    <div style="display:flex;gap:6px;">
      <button type="button" class="dock-btn gold" id="btn-timer-toggle" style="flex:1;justify-content:center;">Bắt đầu</button>
      <button type="button" class="dock-btn" id="btn-timer-reset">Đặt lại</button>
    </div>
  </div>

  <!-- Speaker Notes Drawer -->
  <div class="notes-drawer" id="notes-drawer"></div>

  <!-- Classroom Dock -->
  <nav class="dock" aria-label="Điều khiển bài giảng">
    <button type="button" class="dock-btn" id="btn-prev" title="Slide trước (←)">◀ Trước</button>
    <span class="dock-page" id="dock-page">1 / 1</span>
    <button type="button" class="dock-btn" id="btn-next" title="Tiếp theo / Hiện ý (→ hoặc Space)">Tiếp ▶</button>
    <div class="dock-sep"></div>
    <button type="button" class="dock-btn active" id="btn-step-mode" title="Bật/tắt hiện từng ý khi bấm Space">Hiện từng ý</button>
    <button type="button" class="dock-btn gold" id="btn-open-lab" title="Mở phòng thí nghiệm mô phỏng chuyển động Toán học">Mô phỏng động</button>
    <div class="dock-sep"></div>
    <button type="button" class="dock-btn" id="btn-overview" title="Danh sách slide (G)">Mục lục</button>
    <button type="button" class="dock-btn" id="btn-draw" title="Viết/vẽ trực tiếp lên slide (D)">Bút vẽ</button>
    <button type="button" class="dock-btn" id="btn-timer" title="Đồng hồ bấm giờ lớp học (T)">Bấm giờ</button>
    <button type="button" class="dock-btn" id="btn-notes" title="Ghi chú giáo viên (N)">Ghi chú</button>
    <button type="button" class="dock-btn" id="btn-sound" title="Bật/tắt âm thanh trò chơi">Âm thanh: Bật</button>
    <div class="dock-sep"></div>
    <select class="dock-select" id="theme-select" title="Đổi giao diện trình chiếu">
      <option value="royal_modern">Hoàng gia</option>
      <option value="game_arena">Đấu trường</option>
      <option value="emerald_stem">STEM Ngọc</option>
      <option value="warm_editorial">Sáng tạo</option>
    </select>
    <select class="dock-select" id="transition-select" title="Hiệu ứng chuyển slide">
      <option value="smooth">Mượt</option>
      <option value="cube">3D Xoay</option>
      <option value="zoom">Phóng to</option>
      <option value="none">Tức thì</option>
    </select>
    <button type="button" class="dock-btn" id="btn-fullscreen" title="Toàn màn hình (F)">Toàn màn hình</button>
  </nav>

  <!-- Slide Overview Modal -->
  <div class="modal-backdrop" id="overview-modal">
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <strong style="font-size:16px;">Mục lục toàn bộ bài giảng</strong>
          <span id="overview-score" style="margin-left:12px;font-size:12.5px;color:#fde68a;font-family:var(--font-mono);"></span>
        </div>
        <button type="button" class="dock-btn" id="btn-overview-close">Đóng (Esc)</button>
      </div>
      <div class="modal-body">
        <div class="overview-grid" id="overview-grid"></div>
      </div>
    </div>
  </div>

  <!-- Interactive Math Motion Lab Modal -->
  <div class="modal-backdrop" id="lab-modal">
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <strong style="font-size:16px;">Phòng Thí Nghiệm Mô Phỏng Chuyển Động Toán Học THPT</strong>
          <div style="font-size:12px;color:#94a3b8;margin-top:2px;">Kéo thanh trượt hoặc xoay hình trực tiếp trên màn chiếu để học sinh quan sát bản chất Toán học trong thực tế</div>
        </div>
        <button type="button" class="dock-btn" id="btn-lab-close">Đóng (Esc)</button>
      </div>
      <div class="modal-body">
        <div class="lab-tabs" id="lab-tabs">
          <button type="button" class="dock-btn active" data-lab="tangent">Đồ thị &amp; Tiếp tuyến động</button>
          <button type="button" class="dock-btn" data-lab="trig">Đường tròn lượng giác &amp; Sóng Sin/Cos</button>
          <button type="button" class="dock-btn" data-lab="projectile">Chuyển động ném xiên (Parabol)</button>
          <button type="button" class="dock-btn" data-lab="solid3d">Hình học không gian 3D xoay</button>
        </div>
        <div class="lab-layout">
          <div class="lab-canvas-box">
            <canvas id="lab-canvas"></canvas>
          </div>
          <div class="lab-controls-box" id="lab-controls"></div>
        </div>
      </div>
    </div>
  </div>
</div>

<script id="deck-data" type="application/json">${payloadJson}</script>
<script>
(function () {
  'use strict';

  const DECK = JSON.parse(document.getElementById('deck-data').textContent || '{}');
  const SLIDES = Array.isArray(DECK.slides) ? DECK.slides : [];
  const ACCENTS = ['var(--accent-1)', 'var(--accent-2)', 'var(--accent-3)', 'var(--accent-4)'];
  const ACCENT_HEX = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6'];

  const state = {
    index: 0,
    revealStep: 99,
    stepMode: true,
    transition: 'smooth',
    soundOn: true,
    quizAnswers: {},
    quizScore: 0,
    quizAnsweredCount: 0,
    activeAnimCleanups: [],
    labAnimId: null,
    activeLab: 'tangent',
    labPlaying: true,
    labParams: {
      fnType: 'cubic', a: 1, b: -3, c: 0, x0: -2.2,
      omega: 1, amp: 1, angle: 0.6,
      v0: 24, launchDeg: 48, tProj: 0,
      solid: 'pyramid', yaw: 0.55, pitch: 0.38, autoSpin: true,
    },
  };

  const els = {
    shell: document.getElementById('app-shell'),
    frame: document.getElementById('slide-frame'),
    mount: document.getElementById('slide-mount'),
    progressFill: document.getElementById('progress-fill'),
    dockPage: document.getElementById('dock-page'),
    notesDrawer: document.getElementById('notes-drawer'),
    themeSelect: document.getElementById('theme-select'),
    transitionSelect: document.getElementById('transition-select'),
    btnStepMode: document.getElementById('btn-step-mode'),
    btnSound: document.getElementById('btn-sound'),
    drawCanvas: document.getElementById('draw-canvas'),
    drawBar: document.getElementById('draw-bar'),
    confettiCanvas: document.getElementById('confetti-canvas'),
    overviewModal: document.getElementById('overview-modal'),
    overviewGrid: document.getElementById('overview-grid'),
    overviewScore: document.getElementById('overview-score'),
    labModal: document.getElementById('lab-modal'),
    labCanvas: document.getElementById('lab-canvas'),
    labControls: document.getElementById('lab-controls'),
    timerWidget: document.getElementById('timer-widget'),
    timerReadout: document.getElementById('timer-readout'),
    btnTimerToggle: document.getElementById('btn-timer-toggle'),
  };

  els.themeSelect.value = DECK.theme || 'royal_modern';

  // ---- Safe HTML escaping & Dual Math Renderer (KaTeX online + clean Unicode offline fallback) ----
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function findMatchingOpen(str, closeIdx, openCh, closeCh) {
    let depth = 0;
    for (let i = closeIdx; i >= 0; i--) {
      const ch = str[i];
      if (ch === closeCh && (i === 0 || str[i - 1] !== '\\\\')) depth++;
      else if (ch === openCh && (i === 0 || str[i - 1] !== '\\\\')) {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function findMatchingClose(str, openIdx, openCh, closeCh) {
    let depth = 0;
    for (let i = openIdx; i < str.length; i++) {
      const ch = str[i];
      if (ch === '\\\\') { i++; continue; }
      if (ch === openCh) depth++;
      else if (ch === closeCh) {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function convertParenScripts(input) {
    let out = '';
    let i = 0;
    while (i < input.length) {
      const ch = input[i];
      if ((ch === '^' || ch === '_') && input[i + 1] === '(') {
        const closeIdx = findMatchingClose(input, i + 1, '(', ')');
        if (closeIdx > i + 1) {
          out += ch + '{' + convertParenScripts(input.slice(i + 2, closeIdx)) + '}';
          i = closeIdx + 1;
          continue;
        }
      }
      out += ch;
      i++;
    }
    return out;
  }

  function stripOuterParens(expr) {
    const s = expr.trim();
    if (s.length >= 2 && s.startsWith('(') && s.endsWith(')')) {
      if (findMatchingClose(s, 0, '(', ')') === s.length - 1) return s.slice(1, -1).trim();
    }
    return s;
  }

  function convertSlashFractions(raw) {
    let s = raw;
    for (let pass = 0; pass < 16; pass++) {
      let slashIdx = -1;
      let inBrace = 0;
      let inScript = 0;
      const scriptStack = [];
      let i = 0;
      while (i < s.length) {
        if (s[i] === '\\\\') {
          const skip = s.slice(i).match(/^\\\\(?:text|textbf|textit|operatorname|url|href)\\s*\\{/);
          if (skip) {
            const ob = i + skip[0].length - 1;
            const cb = findMatchingClose(s, ob, '{', '}');
            if (cb > ob) { i = cb + 1; continue; }
          }
          i += 2;
          continue;
        }
        if (s[i] === '{') {
          inBrace++;
          if (i > 0 && (s[i - 1] === '^' || s[i - 1] === '_')) { inScript++; scriptStack.push(inBrace); }
        } else if (s[i] === '}') {
          if (scriptStack.length > 0 && scriptStack[scriptStack.length - 1] === inBrace) {
            scriptStack.pop();
            inScript = Math.max(0, inScript - 1);
          }
          inBrace = Math.max(0, inBrace - 1);
        } else if (s[i] === '/' && (i === 0 || s[i - 1] !== '\\\\')) {
          slashIdx = i;
          break;
        }
        i++;
      }
      if (slashIdx === -1) break;

      let leftPos = slashIdx - 1;
      while (leftPos >= 0 && s[leftPos] === ' ') leftPos--;
      let cur = leftPos;
      let consumedNum = false;
      while (cur >= 0) {
        const ch = s[cur];
        if (ch === ' ') {
          let p = cur - 1;
          while (p >= 0 && s[p] === ' ') p--;
          if (p < 0 || '+-=<>.,;:([{|'.includes(s[p])) break;
          if (/\\\\(?:leq?|geq?|neq?|approx|equiv|pm|mp|times|cdot|Rightarrow|Leftrightarrow|rightarrow|leftarrow|to|in|notin|quad|qquad)$/.test(s.slice(Math.max(0, p - 18), p + 1))) break;
          cur = p;
          continue;
        }
        if ('+-=<>.,;:|'.includes(ch) || ch === '(' || ch === '[' || ch === '{') break;
        if (ch === ')' || ch === ']' || ch === '}') {
          const openCh = ch === ')' ? '(' : ch === ']' ? '[' : '{';
          const openIdx = findMatchingOpen(s, cur, openCh, ch);
          if (openIdx === -1) break;
          cur = (openIdx >= 5 && s.slice(openIdx - 5, openIdx) === '\\\\left') ? openIdx - 6 : openIdx - 1;
          while (cur >= 0 && s[cur] === "'") cur--;
          while (cur >= 0 && /[a-zA-Z0-9]/.test(s[cur])) cur--;
          if (cur >= 0 && s[cur] === '\\\\') {
            const cmdName = s.slice(cur + 1, openIdx).replace(/[^a-zA-Z]/g, '');
            if (['left', 'right', 'cdot', 'times', 'pm', 'mp', 'to', 'in'].includes(cmdName)) { cur = openIdx - 1; break; }
            cur--;
          }
          consumedNum = true;
          if (cur >= 0 && (s[cur] === '^' || s[cur] === '_')) { cur--; continue; }
          continue;
        }
        if (ch === '^' || ch === '_' || ch === "'") { cur--; consumedNum = true; continue; }
        if (/[a-zA-Z0-9.]/.test(ch)) {
          const endTok = cur + 1;
          while (cur >= 0 && /[a-zA-Z0-9.]/.test(s[cur])) cur--;
          if (cur >= 0 && s[cur] === '\\\\') {
            const cmd = s.slice(cur + 1, endTok);
            if (['le', 'leq', 'ge', 'geq', 'ne', 'neq', 'approx', 'equiv', 'pm', 'mp', 'times', 'cdot', 'Rightarrow', 'Leftrightarrow', 'rightarrow', 'leftarrow', 'to', 'in', 'notin', 'forall', 'exists', 'quad', 'qquad', 'left', 'right'].includes(cmd)) {
              cur = endTok - 1;
              break;
            }
            cur--;
          }
          consumedNum = true;
          continue;
        }
        break;
      }
      if (!consumedNum) break;
      let numStart = cur + 1;
      while (numStart < slashIdx && s[numStart] === ' ') numStart++;

      let rightPos = slashIdx + 1;
      while (rightPos < s.length && s[rightPos] === ' ') rightPos++;
      if (rightPos >= s.length) break;
      let dCur = rightPos;
      if (s[dCur] === '-') { dCur++; while (dCur < s.length && s[dCur] === ' ') dCur++; }
      let consumedDen = false;
      while (dCur < s.length) {
        const ch = s[dCur];
        if (ch === ' ') {
          let np = dCur + 1;
          while (np < s.length && s[np] === ' ') np++;
          if (np >= s.length || '+-=<>.,;:)]}/|'.includes(s[np])) break;
          const ahead = s.slice(np);
          if (/^\\\\(?:leq?|geq?|neq?|approx|equiv|pm|mp|times|cdot|Rightarrow|Leftrightarrow|rightarrow|leftarrow|to|in|notin|quad|qquad|right)\\b/.test(ahead)) break;
          const soFar = s.slice(rightPos, dCur).trim();
          const endsTrig = /\\\\(?:sin|cos|tan|cot|ln|log|arcsin|arccos|arctan)$/.test(soFar);
          const startsCmd = /^\\\\(?:sqrt|pi|Delta|alpha|beta|gamma|theta|varphi|phi|omega|infty)/.test(ahead);
          if (!endsTrig && !startsCmd) break;
          dCur = np;
          continue;
        }
        if ('+-=<>.,;:|/'.includes(ch) || ch === ')' || ch === ']' || ch === '}') break;
        if (ch === '(' || ch === '[' || ch === '{') {
          const closeCh = ch === '(' ? ')' : ch === '[' ? ']' : '}';
          const closeIdx = findMatchingClose(s, dCur, ch, closeCh);
          if (closeIdx === -1) break;
          dCur = closeIdx + 1;
          consumedDen = true;
          while (dCur < s.length && (s[dCur] === '^' || s[dCur] === '_' || s[dCur] === "'")) {
            dCur++;
            if (dCur < s.length && s[dCur] === '{') {
              const c2 = findMatchingClose(s, dCur, '{', '}');
              if (c2 !== -1) dCur = c2 + 1;
            } else if (dCur < s.length && /[a-zA-Z0-9]/.test(s[dCur])) {
              dCur++;
            }
          }
          continue;
        }
        if (ch === '\\\\') {
          const ahead = s.slice(dCur);
          if (/^\\\\(?:leq?|geq?|neq?|approx|equiv|pm|mp|times|cdot|Rightarrow|Leftrightarrow|rightarrow|leftarrow|to|in|notin|quad|qquad|right)\\b/.test(ahead)) break;
          const cm = ahead.match(/^\\\\[a-zA-Z]+/);
          if (!cm) break;
          dCur += cm[0].length;
          consumedDen = true;
          continue;
        }
        if (ch === '^' || ch === '_' || ch === "'") { dCur++; continue; }
        if (/[a-zA-Z0-9.]/.test(ch)) { dCur++; consumedDen = true; continue; }
        break;
      }
      if (!consumedDen || numStart >= slashIdx) break;
      let denEnd = dCur;
      while (denEnd > slashIdx && s[denEnd - 1] === ' ') denEnd--;
      let afterDen = denEnd;
      while (afterDen < s.length && s[afterDen] === ' ') afterDen++;
      if (s[afterDen] === '/') break;
      const rawNum = s.slice(numStart, slashIdx).trim();
      const rawDen = s.slice(rightPos, denEnd).trim();
      if (!rawNum || !rawDen) break;
      const fracCmd = inScript > 0 ? '\\\\frac' : '\\\\dfrac';
      s = s.slice(0, numStart) + fracCmd + '{' + stripOuterParens(rawNum) + '}{' + stripOuterParens(rawDen) + '}' + s.slice(denEnd);
    }
    s = s.replace(/(\\\\left\\s*)?\\(([^()]*\\\\dfrac\\{[^()]+\\}\\{[^()]+\\}[^()]*)\\)/g, (m, left, inner) => left ? m : '\\\\left(' + inner + '\\\\right)');
    return s;
  }

  const MATH_IN_TEXT_RE = /\\\\(?:varnothing|emptyset|subset|subseteq|supset|in|notin|cap|cup|bigcap|bigcup|bigsqcup|bigwedge|bigvee|Rightarrow|Leftarrow|Leftrightarrow|rightarrow|leftarrow|to|mapsto|triangle|angle|perp|parallel|neq|ne|leq|le|geq|ge|approx|equiv|forall|exists|infty|mathbb|frac|dfrac|tfrac|sqrt|cdot|times|div|pm|mp|Delta|delta|alpha|beta|gamma|theta|varphi|phi|omega|Omega|lambda|sigma|pi|vec|overline|widehat)\\b/;

  function repairCorruptedLatex(raw) {
    if (!raw) return '';
    let s = String(raw).replace(/\\r\\n/g, '\\n');
    s = s
      .replace(/\\u0008([a-zA-Z])/g, '\\\\b$1')
      .replace(/\\u0008/g, '')
      .replace(/\\u000c([a-zA-Z])/g, '\\\\f$1')
      .replace(/\\u000c/g, '')
      .replace(/\\u000d([a-zA-Z])/g, '\\\\r$1')
      .replace(/\\u000d/g, '')
      .replace(/\\u0009(extbf|extit|extrm|ext|riangledown|riangleleft|riangleright|riangle|frac|heta|imes|ilde|an|au|op|o|g|herefore)(?=[^a-zA-Z]|$)/g, '\\\\t$1')
      .replace(/\\u0009/g, ' ')
      .replace(/(^|[^\\n])\\n(eq|otin|abla|atural|exists|rightarrow|leftarrow)(?=$|[\\s0-9{($\\-+*/=.,;:])/g, '$1\\\\n$2');
    s = s
      .replace(/(^|[^\\\\a-zA-Z])(igcap|igcup|igsqcup|igwedge|igvee|igotimes|igoplus|inom)\\b/g, '$1\\\\b$2')
      .replace(/(^|[^\\\\a-zA-Z])riangle\\b/g, '$1\\\\triangle')
      .replace(/(^|[^\\\\a-zA-Z])ext\\s*\\{/g, '$1\\\\text{')
      .replace(/(^|[^\\\\a-zA-Z])rac\\s*\\{/g, '$1\\\\frac{')
      .replace(/(^|[^\\\\a-zA-Z])orall\\b/g, '$1\\\\forall')
      .replace(/(^|[^\\\\a-zA-Z])imes\\b/g, '$1\\\\times')
      .replace(/(^|[^\\\\a-zA-Z])heta\\b/g, '$1\\\\theta')
      .replace(/(^|[^\\\\a-zA-Z])ightarrow\\b/g, '$1\\\\rightarrow')
      .replace(/(^|[^\\\\a-zA-Z])rArr\\b/g, '$1\\\\Rightarrow')
      .replace(/(^|[^\\\\a-zA-Z])lArr\\b/g, '$1\\\\Leftarrow')
      .replace(/(^|[^\\\\a-zA-Z])hArr\\b/g, '$1\\\\Leftrightarrow')
      .replace(/(^|[^\\\\a-zA-Z])Arr(?=$|[\\s,;.)\\]$])/g, '$1\\\\Rightarrow')
      .replace(/(^|[^\\\\a-zA-Z])varnothing\\b/g, '$1\\\\varnothing');
    return s;
  }

  function unwrapMathInTextMacro(tex) {
    let s = tex;
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      let out = '';
      let i = 0;
      while (i < s.length) {
        if (s[i] === '\\\\') {
          const m = s.slice(i).match(/^\\\\(text|textbf|mathrm)\\s*\\{/);
          if (m) {
            const openIdx = i + m[0].length - 1;
            const closeIdx = findClose(s, openIdx, '{', '}');
            if (closeIdx > openIdx) {
              const inner = s.slice(openIdx + 1, closeIdx);
              if (MATH_IN_TEXT_RE.test(inner)) {
                const tr = inner.trim();
                out += tr ? ' ' + tr + ' ' : ' ';
                i = closeIdx + 1;
                changed = true;
                continue;
              }
            }
          }
        }
        out += s[i];
        i++;
      }
      s = out;
      if (!changed) break;
    }
    return s;
  }

  function normalizeTexExpr(rawTex) {
    let s = repairCorruptedLatex(String(rawTex == null ? '' : rawTex)).trim();
    if (!s) return '';
    for (let i = 0; i < 3; i++) {
      if (s.startsWith('$$') && s.endsWith('$$') && s.length > 4) s = s.slice(2, -2).trim();
      else if (s.startsWith('$') && s.endsWith('$') && s.length > 2) s = s.slice(1, -1).trim();
      else if (s.startsWith('\\\\[') && s.endsWith('\\\\]') && s.length > 4) s = s.slice(2, -2).trim();
      else if (s.startsWith('\\\\(') && s.endsWith('\\\\)') && s.length > 4) s = s.slice(2, -2).trim();
      else break;
    }
    s = s.replace(/^\\$+|\\$+$/g, '').trim();
    if (!s) return '';
    s = s.replace(/\\\\\\\\(frac|dfrac|tfrac|sqrt|neq|ne|leq|le|geq|ge|approx|equiv|pm|times|cdot|div|pi|infty|alpha|beta|gamma|delta|Delta|theta|varphi|phi|omega|Omega|lambda|sigma|in|notin|subset|subseteq|cup|cap|bigcap|bigcup|emptyset|varnothing|forall|exists|Rightarrow|Leftarrow|Leftrightarrow|rightarrow|rArr|lArr|hArr|to|perp|parallel|angle|triangle|sin|cos|tan|cot|tg|cotg|arcsin|arccos|arctan|arctg|ln|log|lim|int|sum|vec|overline|widehat|mathbb|text|operatorname|left|right|max|min)\\b/g, '\\\\$1');
    s = unwrapMathInTextMacro(s);
    s = s
      .replace(/\\\\cotg\\b/g, '\\\\cot')
      .replace(/\\\\tg\\b/g, '\\\\tan')
      .replace(/\\\\arctg\\b/g, '\\\\arctan')
      .replace(/\\\\arccotg\\b/g, '\\\\operatorname{arccot}')
      .replace(/\\\\arccot\\b/g, '\\\\operatorname{arccot}')
      .replace(/\\\\cosec\\b/g, '\\\\csc')
      .replace(/\\\\(?:lrArr|hArr)\\b/g, '\\\\Leftrightarrow')
      .replace(/\\\\rArr\\b/g, '\\\\Rightarrow')
      .replace(/\\\\lArr\\b/g, '\\\\Leftarrow')
      .replace(/\\\\rarr\\b/g, '\\\\rightarrow')
      .replace(/\\\\larr\\b/g, '\\\\leftarrow')
      .replace(/(?<![\\\\a-zA-Z])Arr(?![a-zA-Z])/g, '\\\\Rightarrow')
      .replace(/\\\\R(?![a-zA-Z])/g, '\\\\mathbb{R}')
      .replace(/\\\\N(?![a-zA-Z])/g, '\\\\mathbb{N}')
      .replace(/\\\\Z(?![a-zA-Z])/g, '\\\\mathbb{Z}')
      .replace(/\\\\Q(?![a-zA-Z])/g, '\\\\mathbb{Q}')
      .replace(/−/g, '-')
      .replace(/≠/g, '\\\\neq ')
      .replace(/≤/g, '\\\\le ')
      .replace(/≥/g, '\\\\ge ')
      .replace(/±/g, '\\\\pm ')
      .replace(/×/g, '\\\\times ')
      .replace(/·/g, '\\\\cdot ')
      .replace(/÷/g, '\\\\div ')
      .replace(/∞/g, '\\\\infty ')
      .replace(/π/g, '\\\\pi ')
      .replace(/Δ/g, '\\\\Delta ')
      .replace(/δ/g, '\\\\delta ')
      .replace(/α/g, '\\\\alpha ')
      .replace(/β/g, '\\\\beta ')
      .replace(/γ/g, '\\\\gamma ')
      .replace(/θ/g, '\\\\theta ')
      .replace(/φ/g, '\\\\varphi ')
      .replace(/ω/g, '\\\\omega ')
      .replace(/Ω/g, '\\\\Omega ')
      .replace(/λ/g, '\\\\lambda ')
      .replace(/∈/g, '\\\\in ')
      .replace(/∉/g, '\\\\notin ')
      .replace(/⊂/g, '\\\\subset ')
      .replace(/⊆/g, '\\\\subseteq ')
      .replace(/∪/g, '\\\\cup ')
      .replace(/∩/g, '\\\\cap ')
      .replace(/∅/g, '\\\\emptyset ')
      .replace(/∀/g, '\\\\forall ')
      .replace(/∃/g, '\\\\exists ')
      .replace(/⇒/g, '\\\\Rightarrow ')
      .replace(/⇔/g, '\\\\Leftrightarrow ')
      .replace(/→/g, '\\\\to ')
      .replace(/⊥/g, '\\\\perp ')
      .replace(/∥/g, '\\\\parallel ')
      .replace(/∠/g, '\\\\angle ')
      .replace(/△/g, '\\\\triangle ')
      .replace(/ℝ/g, '\\\\mathbb{R}')
      .replace(/ℕ/g, '\\\\mathbb{N}')
      .replace(/ℤ/g, '\\\\mathbb{Z}')
      .replace(/ℚ/g, '\\\\mathbb{Q}')
      .replace(/°/g, '^\\\\circ ')
      .replace(/√\\s*\\(([^()]+)\\)/g, '\\\\sqrt{$1}')
      .replace(/√\\s*(\\\\[a-zA-Z]+|[a-zA-Z0-9])/g, '\\\\sqrt{$1}')
      .replace(/\\s{2,}/g, ' ');
    s = convertParenScripts(s);
    s = s
      .replace(/\\^(-[a-zA-Z0-9]+|[a-zA-Z0-9]{2,})(?![a-zA-Z0-9}])/g, '^{$1}')
      .replace(/_(?:\\{(max|min)\\}|(max|min)\\b)/g, (_m, a, b) => '_{\\\\' + (a || b) + '}')
      .replace(/_([a-zA-Z0-9]{2,})(?![a-zA-Z0-9}])/g, '_{$1}');
    s = s.replace(/(^|[^\\\\a-zA-Z])(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log|lim)(?=(?:\\^|\\s*[a-zA-Z0-9(\\\\|]))/g, '$1\\\\$2 ');
    s = s.replace(/(^|[^\\\\a-zA-Z])(arcsin|arccos|arctan|sin|cos|tan|cot|ln|log|lim)(?![a-zA-Z])/g, '$1\\\\$2');
    s = s.replace(/\\\\(sin|cos|tan|cot|ln|log|lim)\\s+([_^])/g, '\\\\$1$2');
    s = s.replace(/\\\\lim(?![a-zA-Z])(?!\\s*\\\\(?:no)?limits)\\s*_/g, '\\\\lim\\\\limits_');
    s = convertSlashFractions(s);
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\\\') { i++; continue; }
      if (s[i] === '{') depth++;
      else if (s[i] === '}') depth = Math.max(0, depth - 1);
    }
    if (depth > 0 && depth <= 4) s += '}'.repeat(depth);
    return s.trim();
  }

  function normalizeMathText(raw) {
    let text = unwrapMathInTextMacro(repairCorruptedLatex(String(raw == null ? '' : raw)))
      .replace(/\\\\\\[([\\s\\S]*?)\\\\\\]/g, (_, inner) => '$$' + inner.trim() + '$$')
      .replace(/\\\\\\(([\\s\\S]*?)\\\\\\)/g, (_, inner) => '$' + inner.trim() + '$');
    text = text.split('\\n').map((line) => {
      if (line.includes('$$')) return line;
      const idx = [];
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '$' && (i === 0 || line[i - 1] !== '\\\\')) idx.push(i);
      }
      if (idx.length % 2 === 1) {
        const last = idx[idx.length - 1];
        const tail = line.slice(last + 1);
        if (/[\\\\^_=+\\-*/<>]|(?:sin|cos|tan|cot|pi)\\b/i.test(tail)) {
          const m = tail.match(/(\\s*(?:…|\\.{3}|[.,;:!?]))\\s*$/);
          if (m && typeof m.index === 'number') {
            const core = tail.slice(0, m.index).trimEnd();
            return core ? line.slice(0, last) + '$' + core + '$' + m[1] : line.slice(0, last);
          }
          return line.slice(0, last) + '$' + tail.trim() + '$';
        }
      }
      return line;
    }).join('\\n');
    return text;
  }

  function wrapBareLatex(seg) {
    if (!seg || !seg.includes('\\\\')) return seg;
    const t = seg.replace(/\\\\\\\\(frac|dfrac|tfrac|sqrt|neq|ne|leq|le|geq|ge|pi|infty|sin|cos|tan|cot|tg|cotg|mathbb|in|notin|subset|subseteq|cap|cup|bigcap|bigcup|emptyset|varnothing|forall|exists|pm|cdot|times|Rightarrow|Leftrightarrow|rightarrow|rArr|lArr|hArr|to|triangle)\\b/g, '\\\\$1');
    if (!/\\\\(?:frac|dfrac|tfrac|sqrt|neq|ne|leq|le|geq|ge|pi|infty|sin|cos|tan|cot|tg|cotg|mathbb|in|notin|subset|subseteq|cap|cup|bigcap|bigcup|emptyset|varnothing|forall|exists|pm|cdot|times|Rightarrow|Leftrightarrow|rightarrow|rArr|lArr|hArr|to|triangle|vec|overline|widehat)(?:\\s*\\{|\\b)/.test(t)) {
      return seg;
    }
    return t.replace(/(?:[a-zA-Z0-9_()\\[\\]{}^/+=<>.,|'-]*\\\\[a-zA-Z]+(?:\\{[^{}]*\\})*(?:[a-zA-Z0-9_()\\[\\]{}^/+=<>.,|'\\s-]*\\\\[a-zA-Z]+(?:\\{[^{}]*\\})*)*[a-zA-Z0-9_()\\[\\]{}^/+=<>|'-]*)/g, (m) => {
      const tr = m.trim();
      if (!tr || !tr.includes('\\\\')) return m;
      const pm = tr.match(/([.,;:!?]+)$/);
      const trail = pm ? pm[1] : '';
      const core = trail ? tr.slice(0, -trail.length).trim() : tr;
      if (!core) return m;
      return (m.startsWith(' ') ? ' ' : '') + '$' + core + '$' + trail + (m.endsWith(' ') ? ' ' : '');
    });
  }

  const PROSE_WORDS_RE = /^(?:cho|va|voi|khi|neu|thi|tim|tinh|biet|co|la|cua|tai|diem|dinh|ham|so|do|phuong|trinh|bat|he|gia|tri|parabol|duong|thang|mat|phang|vector|vecto|hinh|tam|giac|vuong|can|deu|tron|cau|non|tru|chop|lang|slide|hoi|dap|buoc|muc|tieu|chuong|bai|phan|trang|ngay|thang|nam|vi|du|luu|chinh|xac|dung|sai|hoac|hay|nhu|sau|tren|duoi|trong|ngoai|bang|lon|nho|nhat|cuc|dai|tieu|tien|dong|bien|nghich|khoang|doan|nua|tap|hop|nghiem|goc|canh|chu|dien|tich|the|ban|kinh|chieu|cao|truc|doi|xung|toa|hoanh|tung|elip|hypebol|and|the|for|with|from|into|let|find|has|have|are|is|was|were|or|of|when|where|not|true|false)$/i;
  const VIET_DIACRITIC_RE = /[\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u1E00-\\u1EFF]/;
  const MATH_OP_SYM_RE = /[\\^_=+\\-*/<>√≠≤≥±×·÷∞πΔδαβγθφωΩλ∈∉⊂⊆∪∩∅∀∃⇒⇔→⊥∥∠△ℝℕℤℚ°0-9]/;

  function isMathIdent(w) {
    if (!w) return false;
    if (VIET_DIACRITIC_RE.test(w)) return false;
    if (/^(?:sin|cos|tan|cot|tg|cotg|arcsin|arccos|arctan|arctg|csc|sec|ln|log|lim|max|min|exp)$/i.test(w)) return true;
    if (PROSE_WORDS_RE.test(w)) return false;
    if (/^[a-zA-Z]'?$/.test(w) || /^d[xyt]$/.test(w)) return true;
    if (/^[a-zA-Z]{1,6}'?\\([^()]*$/.test(w) || /^[a-zA-Z]'?\\([^()]+\\)$/.test(w)) return true;
    if (/^[a-zA-Z]{2,3}$/.test(w)) return true;
    return /^(?:cm|mm|dm|km)$/.test(w);
  }

  function classifyPlainTok(rawTok) {
    if (!rawTok) return 'prose';
    if (/https?:\\/\\/|www\\./i.test(rawTok)) return 'prose';
    if (/\\.(?:png|jpg|jpeg|webp|pdf|docx|pptx|html|ts|tsx|js|json)\\b/i.test(rawTok)) return 'prose';
    if (rawTok === '/') return 'prose';
    if (/^(?:[A-D]|\\d+)\\.$/.test(rawTok)) return 'prose';
    if (VIET_DIACRITIC_RE.test(rawTok)) return 'prose';
    if (rawTok.endsWith(':') && !/[\\^_=]/.test(rawTok)) return 'prose';
    if (/\\\\(?:frac|dfrac|tfrac|sqrt|neq|ne|leq|le|geq|ge|pi|infty|sin|cos|tan|cot|tg|cotg|mathbb|in|notin|subset|subseteq|cap|cup|bigcap|bigcup|emptyset|varnothing|forall|exists|pm|cdot|times|Rightarrow|Leftarrow|Leftrightarrow|rightarrow|leftarrow|rArr|lArr|hArr|to|triangle|angle|perp|parallel|vec|overline|widehat)(?:\\s*\\{|\\b)/.test(rawTok)) return 'op';
    const clean = rawTok.replace(/^[([]+|[.,;:!?)\\]]+$/g, '');
    if (/^[a-z]+_[a-z]+(?:_[a-z]+)*$/i.test(clean) && !/^[a-zA-Z]_(?:max|min|[a-zA-Z0-9])$/.test(clean)) return 'prose';
    if (PROSE_WORDS_RE.test(clean) && !/[\\^_=*/<>√≠≤≥±×·÷∞πΔ∀∃⇒⇔ℝℕℤℚ]/.test(rawTok)) return 'prose';
    if (MATH_OP_SYM_RE.test(rawTok)) return 'op';
    if (isMathIdent(clean) || /^[()[\\],;|]+$/.test(rawTok) || /^[a-zA-Z]{1,6}\\(/.test(rawTok)) return 'weak';
    return 'prose';
  }

  function shouldWrapCand(core, beforeCtx, afterCtx) {
    if (!core) return false;
    if (/^[a-z]+_[a-z]+(?:_[a-z]+)*$/i.test(core) && !/^[a-zA-Z]_(?:max|min|[a-zA-Z0-9])$/.test(core)) return false;
    const hasBareLatex = /\\\\(?:frac|dfrac|tfrac|sqrt|neq|ne|leq|le|geq|ge|pi|infty|sin|cos|tan|cot|tg|cotg|mathbb|in|notin|subset|subseteq|cap|cup|bigcap|bigcup|emptyset|varnothing|forall|exists|pm|cdot|times|Rightarrow|Leftarrow|Leftrightarrow|rightarrow|leftarrow|rArr|lArr|hArr|to|triangle|angle|perp|parallel|vec|overline|widehat)(?:\\s*\\{|\\b)/.test(core);
    const hasPowSub = /[a-zA-Z0-9)\\]}]\\s*\\^\\s*(?:\\([^()]+\\)|\\{[^{}]+\\}|-?[a-zA-Z0-9]+)/.test(core) ||
      /(?:^|[^a-zA-Z0-9])[a-zA-Z]\\s*_\\s*(?:\\([^()]+\\)|\\{[^{}]+\\}|max|min|[0-9]+|[a-zA-Z])(?![a-zA-Z0-9_])/.test(core);
    const hasUni = /[√≠≤≥±∞πΔ∀∃⇒⇔ℝℕℤℚ]/.test(core);
    const hasEq = /[a-zA-Z0-9)\\]}]\\s*(?:=|<=|>=|!=|<|>)\\s*[a-zA-Z0-9(\\-[{√πΔ]/.test(core) && !/^\\d+\\s*=\\s*\\d+$/.test(core);
    const isLabel = /(?:slide|câu|trang|bài|phần|điểm|ngày|tháng|năm|lớp|tệp)\\s*$/i.test(beforeCtx);
    const isLabelAfter = /^\\s*(?:điểm|câu|trang|bài|phần|em|học sinh)\\b/i.test(afterCtx);
    const hasFrac = !isLabel && !isLabelAfter &&
      /(?:^|[\\s(=+\\-,;])(?:\\([^()]+\\)|-?[a-zA-Z0-9πΔ]+)\\s*\\/\\s*(?:\\([^()]+\\)|[0-9]*[a-zA-Z0-9πΔ]+)(?=$|[\\s)=+\\-,;.!?])/.test(core) &&
      !/[A-Z]{2,}\\/[A-Z]{2,}/.test(core) && !/[a-zA-Z]{3,}\\/[a-zA-Z]{3,}/.test(core) &&
      !/[A-Za-z]\\/[A-Za-z]\\/[A-Za-z]/.test(core) && !/^\\d+\\s*\\/\\s*\\d+$/.test(core) &&
      !/\\b\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}\\b/.test(core) && !/\\s\\/\\s/.test(core);
    return hasBareLatex || hasPowSub || hasUni || hasEq || hasFrac;
  }

  function wrapUnfencedMath(seg) {
    if (!seg || !/[\\\\^_=<>√≠≤≥±∞πΔ∀∃⇒⇔ℝℕℤℚ°/]/.test(seg) || /https?:\\/\\/|www\\./i.test(seg)) return seg;
    const parts = seg.split(/(\\s+)/);
    const kinds = parts.map((p, idx) => idx % 2 === 1 ? 'prose' : classifyPlainTok(p));
    const out = [];
    let i = 0;
    while (i < parts.length) {
      if (i % 2 === 1 || kinds[i] === 'prose') { out.push(parts[i]); i++; continue; }
      let end = i;
      while (end + 2 < parts.length && kinds[end + 2] !== 'prose') end += 2;
      const rawRun = parts.slice(i, end + 1).join('');
      let core = rawRun, leadDelim = '', trailDelim = '';
      let oc = 0, cc = 0;
      for (let k = 0; k < core.length; k++) { if (core[k] === '(') oc++; else if (core[k] === ')') cc++; }
      while (core.startsWith('(') && oc > cc) { leadDelim += '('; core = core.slice(1); oc--; }
      while (core.endsWith(')') && cc > oc) { trailDelim = ')' + trailDelim; core = core.slice(0, -1); cc--; }
      const lp = core.match(/^([,;:\\s]+)/);
      if (lp) { leadDelim += lp[1]; core = core.slice(lp[1].length); }
      const tp = core.match(/([.,;:!?]+)$/);
      if (tp) { core = core.slice(0, -tp[1].length).trimEnd(); trailDelim = tp[1] + trailDelim; }
      oc = (core.match(/\\(/g) || []).length;
      cc = (core.match(/\\)/g) || []).length;
      while (core.endsWith(')') && cc > oc) { trailDelim = ')' + trailDelim; core = core.slice(0, -1).trimEnd(); cc--; }
      const beforeCtx = parts.slice(Math.max(0, i - 6), i).join('');
      const afterCtx = parts.slice(end + 1, Math.min(parts.length, end + 7)).join('');
      out.push(shouldWrapCand(core, beforeCtx, afterCtx) ? leadDelim + '$' + core + '$' + trailDelim : rawRun);
      i = end + 1;
    }
    return out.join('');
  }

  function offlineMathHtml(tex) {
    let s = escHtml(normalizeTexExpr(tex));
    const map = [
      [/\\\\mathbb\\{R\\}/g, 'ℝ'], [/\\\\mathbb\\{N\\}/g, 'ℕ'], [/\\\\mathbb\\{Z\\}/g, 'ℤ'], [/\\\\mathbb\\{Q\\}/g, 'ℚ'], [/\\\\mathbb\\{C\\}/g, 'ℂ'],
      [/\\\\infty(?![a-zA-Z])/g, '∞'], [/\\\\pi(?![a-zA-Z])/g, 'π'], [/\\\\alpha(?![a-zA-Z])/g, 'α'], [/\\\\beta(?![a-zA-Z])/g, 'β'], [/\\\\gamma(?![a-zA-Z])/g, 'γ'],
      [/\\\\delta(?![a-zA-Z])/g, 'δ'], [/\\\\Delta(?![a-zA-Z])/g, 'Δ'], [/\\\\theta(?![a-zA-Z])/g, 'θ'], [/\\\\(?:varphi|phi)(?![a-zA-Z])/g, 'φ'], [/\\\\omega(?![a-zA-Z])/g, 'ω'],
      [/\\\\Omega(?![a-zA-Z])/g, 'Ω'], [/\\\\lambda(?![a-zA-Z])/g, 'λ'], [/\\\\sigma(?![a-zA-Z])/g, 'σ'], [/\\\\(?:leq|le)(?![a-zA-Z])/g, '≤'], [/\\\\(?:geq|ge)(?![a-zA-Z])/g, '≥'],
      [/\\\\(?:neq|ne)(?![a-zA-Z])/g, '≠'], [/\\\\approx(?![a-zA-Z])/g, '≈'], [/\\\\equiv(?![a-zA-Z])/g, '≡'], [/\\\\pm(?![a-zA-Z])/g, '±'], [/\\\\times(?![a-zA-Z])/g, '×'], [/\\\\cdot(?![a-zA-Z])/g, '·'], [/\\\\div(?![a-zA-Z])/g, '÷'],
      [/\\\\notin(?![a-zA-Z])/g, '∉'], [/\\\\int(?![a-zA-Z])/g, '∫'], [/\\\\in(?![a-zA-Z])/g, '∈'], [/\\\\subseteq(?![a-zA-Z])/g, '⊆'], [/\\\\subset(?![a-zA-Z])/g, '⊂'], [/\\\\(?:bigcup|cup)(?![a-zA-Z])/g, '∪'], [/\\\\(?:bigcap|cap)(?![a-zA-Z])/g, '∩'], [/\\\\(?:varnothing|emptyset)(?![a-zA-Z])/g, '∅'],
      [/\\\\forall(?![a-zA-Z])/g, '∀'], [/\\\\exists(?![a-zA-Z])/g, '∃'], [/\\\\(?:Rightarrow|rArr)(?![a-zA-Z])/g, '⇒'], [/\\\\(?:Leftrightarrow|hArr)(?![a-zA-Z])/g, '⇔'],
      [/\\\\(?:rightarrow|rarr|to)(?![a-zA-Z])/g, '→'], [/\\\\perp(?![a-zA-Z])/g, '⊥'], [/\\\\parallel(?![a-zA-Z])/g, '∥'], [/\\\\angle(?![a-zA-Z])/g, '∠'], [/\\\\triangle(?![a-zA-Z])/g, '△'],
      [/\\\\circ(?![a-zA-Z])/g, '°'], [/\\\\max(?![a-zA-Z])/g, '<span style="font-style:normal;">max</span>'], [/\\\\min(?![a-zA-Z])/g, '<span style="font-style:normal;">min</span>'],
      [/\\\\sum(?![a-zA-Z])/g, '∑'], [/\\\\lim(?![a-zA-Z])/g, '<span style="font-style:normal;">lim</span>'],
      [/\\\\sin(?![a-zA-Z])/g, '<span style="font-style:normal;">sin</span>'], [/\\\\cos(?![a-zA-Z])/g, '<span style="font-style:normal;">cos</span>'],
      [/\\\\tan(?![a-zA-Z])/g, '<span style="font-style:normal;">tan</span>'], [/\\\\cot(?![a-zA-Z])/g, '<span style="font-style:normal;">cot</span>'],
      [/\\\\log(?![a-zA-Z])/g, '<span style="font-style:normal;">log</span>'], [/\\\\ln(?![a-zA-Z])/g, '<span style="font-style:normal;">ln</span>'],
      [/\\\\(?:left|right|limits|nolimits)(?![a-zA-Z])/g, ''], [/\\\\,/g, ' '], [/\\\\;/g, ' '],
    ];
    for (const [re, rep] of map) s = s.replace(re, rep);
    s = s.replace(/<span style="font-style:normal;">lim<\\/span>_\\{([^{}]+)\\}/g, '<span style="display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;line-height:1.05;margin:0 2px;"><span style="font-style:normal;">lim</span><span style="font-size:0.72em;">$1</span></span>');
    s = s.replace(/\\^\\{([^{}]+)\\}/g, '<sup>$1</sup>').replace(/\\^([a-zA-Z0-9])/g, '<sup>$1</sup>');
    s = s.replace(/_\\{([^{}]+)\\}/g, '<sub>$1</sub>').replace(/_([a-zA-Z0-9])/g, '<sub>$1</sub>');
    for (let pass = 0; pass < 3; pass++) {
      s = s.replace(/\\\\(?:d|t)?frac\\{([^{}]+)\\}\\{([^{}]+)\\}/g, '<span style="display:inline-flex;flex-direction:column;vertical-align:middle;text-align:center;font-size:0.88em;line-height:1.15;margin:0 3px;"><span style="border-bottom:1.5px solid currentColor;padding:0 4px 1px;">$1</span><span style="padding:1px 4px 0;">$2</span></span>');
    }
    s = s.replace(/\\\\sqrt\\{([^{}]+)\\}/g, '√($1)');
    s = s.replace(/\\\\(?:vec|overline)\\{([^{}]+)\\}/g, '<span style="text-decoration:overline;">$1</span>');
    s = s.replace(/\\\\(?:text|operatorname)\\{([^{}]+)\\}/g, '<span style="font-style:normal;">$1</span>');
    s = s.replace(/[{}]/g, '');
    return '<span style="font-style:italic;font-family:Georgia,serif;">' + s + '</span>';
  }

  function renderTexSnippet(tex, displayMode) {
    const clean = normalizeTexExpr(tex);
    if (!clean) return '';
    if (window.katex && typeof window.katex.renderToString === 'function') {
      try {
        const html = window.katex.renderToString(clean, {
          displayMode: Boolean(displayMode),
          throwOnError: false,
          strict: false,
          trust: false,
          maxExpand: 500,
        });
        if (!html.includes('katex-error')) return html;
      } catch (_) {}
    }
    return offlineMathHtml(clean);
  }

  function renderRichMathHtml(text) {
    const pre = normalizeMathText(text);
    const segments = pre.split(/(\\$\\$[\\s\\S]+?\\$\\$|\\$[^$\\n]+?\\$)/g).map((seg) => {
      if ((seg.startsWith('$$') && seg.endsWith('$$') && seg.length > 4) || (seg.startsWith('$') && seg.endsWith('$') && seg.length > 2)) {
        return seg;
      }
      const afterUnfenced = wrapUnfencedMath(seg);
      return afterUnfenced.split(/(\\$[^$\\n]+?\\$)/g).map((sub) => (sub.startsWith('$') && sub.endsWith('$') && sub.length > 2) ? sub : wrapBareLatex(sub)).join('');
    }).join('');
    const re = /(\\$\\$[\\s\\S]+?\\$\\$|\\$[^$\\n]+?\\$)/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(segments)) !== null) {
      if (m.index > last) out += escHtml(segments.slice(last, m.index)).replace(/\\n/g, '<br/>');
      const token = m[0];
      if (token.startsWith('$$')) {
        out += renderTexSnippet(token.slice(2, -2), true);
      } else {
        out += renderTexSnippet(token.slice(1, -1), false);
      }
      last = m.index + token.length;
    }
    if (last < segments.length) out += escHtml(segments.slice(last)).replace(/\\n/g, '<br/>');
    return out;
  }

  // ---- Safe Recursive-Descent Math Evaluator (zero eval / zero Function) ----
  function evalMathExpr(rawExpr, xVal) {
    let norm = String(rawExpr || '')
      .trim()
      .replace(/^\\$+|\\$+$/g, '')
      .replace(/^(?:y|f\\s*\\(\\s*x\\s*\\)|g\\s*\\(\\s*x\\s*\\))\\s*=\\s*/i, '')
      .replace(/\\\\cdot|\\\\times|×/g, '*')
      .replace(/[−–]/g, '-')
      .replace(/π|\\\\pi/g, 'pi')
      .replace(/\\\\cotg\\b/g, 'cot')
      .replace(/\\\\tg\\b/g, 'tan')
      .replace(/\\\\(sin|cos|tan|cot|sqrt|ln|log|abs|exp)/g, '$1')
      .replace(/\\b(sin|cos|tan|cot|ln|log)(x)\\b/gi, '$1($2)');
    for (let pass = 0; pass < 3; pass++) {
      norm = norm.replace(/\\\\(?:d|t)?frac\\s*\\{([^{}]+)\\}\\s*\\{([^{}]+)\\}/g, '(($1)/($2))');
    }
    norm = norm.replace(/\\{([^{}]+)\\}/g, '($1)').replace(/\\s+/g, '');
    if (!norm) return NaN;
    const rawTokens = [];
    let i = 0;
    while (i < norm.length) {
      const ch = norm[i];
      if (/[0-9.]/.test(ch)) {
        let s = ch; i++;
        while (i < norm.length && /[0-9.]/.test(norm[i])) s += norm[i++];
        rawTokens.push({ t: 'n', v: s });
      } else if (/[a-zA-Z]/.test(ch)) {
        let s = ch; i++;
        while (i < norm.length && /[a-zA-Z]/.test(norm[i])) s += norm[i++];
        rawTokens.push({ t: 'i', v: s.toLowerCase() });
      } else if ('+-*/^'.includes(ch)) {
        rawTokens.push({ t: 'o', v: ch }); i++;
      } else if (ch === '(') {
        rawTokens.push({ t: 'l', v: ch }); i++;
      } else if (ch === ')') {
        rawTokens.push({ t: 'r', v: ch }); i++;
      } else {
        i++;
      }
    }
    const FUNCS = { sin: Math.sin, cos: Math.cos, tan: Math.tan, cot: (v) => 1 / Math.tan(v), sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10, exp: Math.exp, cbrt: Math.cbrt };
    const toks = [];
    for (const cur of rawTokens) {
      if (toks.length) {
        const prev = toks[toks.length - 1];
        const prevEnd = prev.t === 'n' || prev.t === 'r' || (prev.t === 'i' && !FUNCS[prev.v]);
        const curStart = cur.t === 'n' || cur.t === 'l' || cur.t === 'i';
        if (prevEnd && curStart) toks.push({ t: 'o', v: '*' });
      }
      toks.push(cur);
    }
    let pos = 0;
    const peek = () => toks[pos];
    const eat = () => toks[pos++];
    function expr() {
      let v = term();
      while (peek() && peek().t === 'o' && (peek().v === '+' || peek().v === '-')) {
        const op = eat().v;
        const r = term();
        v = op === '+' ? v + r : v - r;
      }
      return v;
    }
    function term() {
      let v = unary();
      while (peek() && peek().t === 'o' && (peek().v === '*' || peek().v === '/')) {
        const op = eat().v;
        const r = unary();
        v = op === '*' ? v * r : v / r;
      }
      return v;
    }
    function unary() {
      if (peek() && peek().t === 'o' && peek().v === '-') { eat(); return -unary(); }
      if (peek() && peek().t === 'o' && peek().v === '+') { eat(); return unary(); }
      return power();
    }
    function power() {
      const b = atom();
      if (peek() && peek().t === 'o' && peek().v === '^') { eat(); return Math.pow(b, unary()); }
      return b;
    }
    function atom() {
      const tk = peek();
      if (!tk) return NaN;
      if (tk.t === 'n') { eat(); return parseFloat(tk.v); }
      if (tk.t === 'l') {
        eat();
        const v = expr();
        if (peek() && peek().t === 'r') eat();
        return v;
      }
      if (tk.t === 'i') {
        eat();
        if (tk.v === 'x' || tk.v === 't') return xVal;
        if (tk.v === 'pi') return Math.PI;
        if (tk.v === 'e') return Math.E;
        if (FUNCS[tk.v]) {
          let arg;
          if (peek() && peek().t === 'l') { eat(); arg = expr(); if (peek() && peek().t === 'r') eat(); }
          else arg = unary();
          return FUNCS[tk.v](arg);
        }
      }
      return NaN;
    }
    try { return expr(); } catch (_) { return NaN; }
  }

  // ---- Web Audio Synthesized Classroom Sounds ----
  let audioCtx = null;
  function playTone(type) {
    if (!state.soundOn) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      if (type === 'correct') {
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + i * 0.075);
          gain.gain.setValueAtTime(0.001, now + i * 0.075);
          gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.075 + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.075 + 0.28);
          osc.connect(gain); gain.connect(audioCtx.destination);
          osc.start(now + i * 0.075); osc.stop(now + i * 0.075 + 0.3);
        });
      } else if (type === 'wrong') {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(280, now);
        osc.frequency.exponentialRampToValueAtTime(190, now + 0.25);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.connect(gain); gain.connect(audioCtx.destination);
        osc.start(now); osc.stop(now + 0.3);
      } else if (type === 'bell') {
        [880, 1174.66].forEach((freq, i) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + i * 0.14);
          gain.gain.setValueAtTime(0.16, now + i * 0.14);
          gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.45);
          osc.connect(gain); gain.connect(audioCtx.destination);
          osc.start(now + i * 0.14); osc.stop(now + i * 0.14 + 0.48);
        });
      }
    } catch (_) {}
  }

  // ---- Confetti Celebration Burst ----
  function fireConfetti() {
    const c = els.confettiCanvas;
    const rect = els.frame.getBoundingClientRect();
    c.width = rect.width;
    c.height = rect.height;
    const ctx = c.getContext('2d');
    const colors = ['#38bdf8', '#fbbf24', '#34d399', '#f472b6', '#a78bfa', '#ffffff'];
    const parts = Array.from({ length: 72 }, () => ({
      x: c.width * (0.2 + Math.random() * 0.6),
      y: c.height * 0.55,
      vx: (Math.random() - 0.5) * 11,
      vy: -6 - Math.random() * 9,
      size: 5 + Math.random() * 6,
      rot: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 0.3,
      color: colors[Math.floor(Math.random() * colors.length)],
      life: 1,
    }));
    let frame = 0;
    function tick() {
      ctx.clearRect(0, 0, c.width, c.height);
      let alive = false;
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.32;
        p.rot += p.vr;
        p.life -= 0.015;
        if (p.life > 0 && p.y < c.height + 20) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
          ctx.restore();
        }
      }
      if (alive && ++frame < 120) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, c.width, c.height);
    }
    requestAnimationFrame(tick);
  }

  // ---- Animation Lifecycle Cleanup ----
  function stopSlideAnimations() {
    while (state.activeAnimCleanups.length) {
      try { state.activeAnimCleanups.pop()(); } catch (_) {}
    }
  }

  // ---- Animated Cover Background Canvas ----
  function startCoverCanvas(canvas) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let rafId = null;
    let t = 0;
    function resize() {
      const r = canvas.getBoundingClientRect();
      canvas.width = Math.max(320, r.width * (window.devicePixelRatio || 1));
      canvas.height = Math.max(200, r.height * (window.devicePixelRatio || 1));
    }
    resize();
    function loop() {
      t += 0.014;
      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      // Subtle coordinate grid
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      const step = Math.max(44, w / 18);
      for (let x = 0; x < w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y < h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
      // Animated harmonic math waves
      const waveColors = ['rgba(56,189,248,0.55)', 'rgba(251,191,36,0.45)', 'rgba(52,211,153,0.4)'];
      waveColors.forEach((col, idx) => {
        ctx.beginPath();
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.5;
        for (let x = 0; x <= w; x += 6) {
          const nx = (x / w) * Math.PI * 3.5;
          const y = h * (0.58 + idx * 0.07) + Math.sin(nx + t * (1 + idx * 0.35)) * (26 + idx * 12) * Math.cos(nx * 0.35 - t * 0.4);
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      });
      // Floating geometric polygon on right
      const cx = w * 0.84, cy = h * 0.38, rad = Math.min(w, h) * 0.16;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.35);
      ctx.strokeStyle = 'rgba(253,230,138,0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI * 2) / 6;
        const px = Math.cos(a) * rad, py = Math.sin(a) * rad;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      rafId = requestAnimationFrame(loop);
    }
    rafId = requestAnimationFrame(loop);
    state.activeAnimCleanups.push(() => { if (rafId) cancelAnimationFrame(rafId); });
  }

  // ---- Interactive Slide Visual Simulator (Canvas for Graphs / 2D / 3D / Number Line) ----
  function mountSlideVisual(container, spec) {
    if (!container || !spec) return;
    if (spec.kind === 'roadmap_stages' || spec.kind === 'flow_diagram' || spec.kind === 'mind_map') {
      const steps = Array.isArray(spec.steps) && spec.steps.length ? spec.steps : ['Bước 1', 'Bước 2', 'Bước 3'];
      const wrap = document.createElement('div');
      wrap.className = 'sim-panel';
      wrap.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;">' +
        '<strong style="font-size:13.5px;color:var(--text-main);">' + renderRichMathHtml(spec.caption || 'Sơ đồ tương tác') + '</strong>' +
        '<span style="font-size:11.5px;color:var(--text-muted);">Bấm vào từng chặng để chiếu sáng</span>' +
        '</div>' +
        '<div class="roadmap-track" id="inline-roadmap-track"></div>';
      const track = wrap.querySelector('#inline-roadmap-track');
      let activeIdx = 0;
      const nodes = [];
      steps.forEach((step, idx) => {
        const btn = document.createElement('div');
        btn.className = 'roadmap-node' + (idx === 0 ? ' active' : '');
        btn.innerHTML =
          '<div class="roadmap-step-num" style="background:' + ACCENTS[idx % 4] + ';">' + (idx + 1) + '</div>' +
          '<div style="font-size:14px;font-weight:700;line-height:1.45;color:var(--text-main);">' + renderRichMathHtml(step) + '</div>';
        btn.addEventListener('click', () => {
          activeIdx = idx;
          nodes.forEach((n, j) => n.classList.toggle('active', j === activeIdx));
        });
        nodes.push(btn);
        track.appendChild(btn);
      });
      container.appendChild(wrap);
      return;
    }

    const panel = document.createElement('div');
    panel.className = 'sim-panel';

    const wrap = document.createElement('div');
    wrap.className = 'sim-canvas-wrap';
    const canvas = document.createElement('canvas');
    const hud = document.createElement('div');
    hud.className = 'sim-hud';
    wrap.appendChild(canvas);
    wrap.appendChild(hud);
    panel.appendChild(wrap);

    const ctrl = document.createElement('div');
    ctrl.className = 'sim-controls';
    panel.appendChild(ctrl);

    if (spec.caption) {
      const cap = document.createElement('div');
      cap.className = 'sim-caption';
      cap.innerHTML = renderRichMathHtml(spec.caption);
      panel.appendChild(cap);
    }
    container.appendChild(panel);

    const ctx = canvas.getContext('2d');
    let rafId = null;

    function syncSize() {
      const r = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(360, Math.round(r.width * dpr));
      canvas.height = Math.max(240, Math.round(r.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w: r.width || 460, h: r.height || 280 };
    }

    if (spec.kind === 'coordinate_graph') {
      const xRange = spec.xRange || [-5, 5];
      const yRange = spec.yRange || [-4, 6];
      const curves = Array.isArray(spec.curves) && spec.curves.length ? spec.curves : [{ expr: 'x^2 - 2*x - 1', label: 'y = x^2 - 2x - 1' }];
      const points = Array.isArray(spec.points) ? spec.points : [];
      let scaleA = 1, shiftX = 0, shiftY = 0, playing = true, cursorX = xRange[0];

      ctrl.innerHTML =
        '<button type="button" class="sim-btn primary" id="cg-play">Tạm dừng</button>' +
        '<label class="sim-slider-group">a=<span id="cg-av">1.0</span><input type="range" id="cg-a" min="-2.5" max="2.5" step="0.1" value="1"></label>' +
        '<label class="sim-slider-group">dx=<span id="cg-xv">0.0</span><input type="range" id="cg-x" min="-3" max="3" step="0.2" value="0"></label>' +
        '<label class="sim-slider-group">dy=<span id="cg-yv">0.0</span><input type="range" id="cg-y" min="-3" max="3" step="0.2" value="0"></label>' +
        '<button type="button" class="sim-btn" id="cg-reset">Mặc định</button>';

      const btnPlay = ctrl.querySelector('#cg-play');
      const inA = ctrl.querySelector('#cg-a'), inX = ctrl.querySelector('#cg-x'), inY = ctrl.querySelector('#cg-y');
      const vA = ctrl.querySelector('#cg-av'), vX = ctrl.querySelector('#cg-xv'), vY = ctrl.querySelector('#cg-yv');
      btnPlay.addEventListener('click', () => { playing = !playing; btnPlay.textContent = playing ? 'Tạm dừng' : 'Chạy điểm'; });
      inA.addEventListener('input', () => { scaleA = parseFloat(inA.value); vA.textContent = scaleA.toFixed(1); });
      inX.addEventListener('input', () => { shiftX = parseFloat(inX.value); vX.textContent = shiftX.toFixed(1); });
      inY.addEventListener('input', () => { shiftY = parseFloat(inY.value); vY.textContent = shiftY.toFixed(1); });
      ctrl.querySelector('#cg-reset').addEventListener('click', () => {
        scaleA = 1; shiftX = 0; shiftY = 0;
        inA.value = '1'; inX.value = '0'; inY.value = '0';
        vA.textContent = '1.0'; vX.textContent = '0.0'; vY.textContent = '0.0';
      });

      function fVal(expr, x) {
        return scaleA * evalMathExpr(expr, x - shiftX) + shiftY;
      }

      function draw() {
        const { w, h } = syncSize();
        const pad = 34;
        const toPx = (x) => pad + ((x - xRange[0]) / (xRange[1] - xRange[0])) * (w - pad * 2);
        const toPy = (y) => h - pad - ((y - yRange[0]) / (yRange[1] - yRange[0])) * (h - pad * 2);

        ctx.fillStyle = '#091126';
        ctx.fillRect(0, 0, w, h);

        // Grid
        ctx.strokeStyle = 'rgba(148,163,184,0.16)';
        ctx.lineWidth = 1;
        for (let gx = Math.ceil(xRange[0]); gx <= Math.floor(xRange[1]); gx++) {
          const px = toPx(gx);
          ctx.beginPath(); ctx.moveTo(px, pad); ctx.lineTo(px, h - pad); ctx.stroke();
        }
        for (let gy = Math.ceil(yRange[0]); gy <= Math.floor(yRange[1]); gy++) {
          const py = toPy(gy);
          ctx.beginPath(); ctx.moveTo(pad, py); ctx.lineTo(w - pad, py); ctx.stroke();
        }

        // Axes
        ctx.strokeStyle = 'rgba(226,232,240,0.75)';
        ctx.lineWidth = 1.6;
        if (yRange[0] <= 0 && yRange[1] >= 0) {
          const y0 = toPy(0);
          ctx.beginPath(); ctx.moveTo(pad, y0); ctx.lineTo(w - pad, y0); ctx.stroke();
          ctx.fillStyle = '#cbd5e1'; ctx.font = '700 12px var(--font-mono)'; ctx.fillText('x', w - pad + 8, y0 + 4);
        }
        if (xRange[0] <= 0 && xRange[1] >= 0) {
          const x0 = toPx(0);
          ctx.beginPath(); ctx.moveTo(x0, pad); ctx.lineTo(x0, h - pad); ctx.stroke();
          ctx.fillStyle = '#cbd5e1'; ctx.font = '700 12px var(--font-mono)'; ctx.fillText('y', x0 + 6, pad - 6);
        }

        // Curves
        curves.forEach((c, idx) => {
          ctx.beginPath();
          ctx.strokeStyle = c.color || ACCENT_HEX[idx % 4];
          ctx.lineWidth = 2.8;
          let started = false;
          const steps = 220;
          for (let s = 0; s <= steps; s++) {
            const x = xRange[0] + (s / steps) * (xRange[1] - xRange[0]);
            const y = fVal(c.expr, x);
            if (!Number.isFinite(y) || y < yRange[0] - 4 || y > yRange[1] + 4) { started = false; continue; }
            const px = toPx(x), py = toPy(y);
            if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
          }
          ctx.stroke();
        });

        // Key points
        points.forEach((pt) => {
          const px = toPx(pt.x + shiftX), py = toPy(scaleA * pt.y + shiftY);
          ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#fbbf24'; ctx.fill();
          ctx.fillStyle = '#fef3c7'; ctx.font = '700 12px var(--font-sans)';
          ctx.fillText(pt.label, px + 7, py - 6);
        });

        // Animated tracer point + live tangent line on first curve
        const primaryExpr = curves[0].expr;
        if (playing) {
          cursorX += (xRange[1] - xRange[0]) * 0.0045;
          if (cursorX > xRange[1]) cursorX = xRange[0];
        }
        const cy = fVal(primaryExpr, cursorX);
        if (Number.isFinite(cy) && cy >= yRange[0] - 1 && cy <= yRange[1] + 1) {
          const eps = 0.002;
          const slope = (fVal(primaryExpr, cursorX + eps) - fVal(primaryExpr, cursorX - eps)) / (2 * eps);
          if (Number.isFinite(slope) && Math.abs(slope) < 40) {
            const span = (xRange[1] - xRange[0]) * 0.18;
            ctx.beginPath();
            ctx.strokeStyle = 'rgba(251,191,36,0.85)';
            ctx.lineWidth = 1.8;
            ctx.setLineDash([5, 4]);
            ctx.moveTo(toPx(cursorX - span), toPy(cy - slope * span));
            ctx.lineTo(toPx(cursorX + span), toPy(cy + slope * span));
            ctx.stroke();
            ctx.setLineDash([]);
          }
          const mpx = toPx(cursorX), mpy = toPy(cy);
          ctx.beginPath(); ctx.arc(mpx, mpy, 10, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(56,189,248,0.28)'; ctx.fill();
          ctx.beginPath(); ctx.arc(mpx, mpy, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#38bdf8'; ctx.fill();
          ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.8; ctx.stroke();
          hud.textContent = "M(" + cursorX.toFixed(2) + "; " + cy.toFixed(2) + ")  |  f'(x) ≈ " + (Number.isFinite(slope) ? slope.toFixed(2) : "—");
        }
        rafId = requestAnimationFrame(draw);
      }
      rafId = requestAnimationFrame(draw);
      state.activeAnimCleanups.push(() => { if (rafId) cancelAnimationFrame(rafId); });
      return;
    }

    if (spec.kind === 'geometry_3d' || spec.kind === 'geometry_2d') {
      const pts = Array.isArray(spec.points) && spec.points.length
        ? spec.points
        : [
            { label: 'A', x: -1.5, y: -1 }, { label: 'B', x: 1.5, y: -1 },
            { label: 'C', x: 1.8, y: 0.6 }, { label: 'D', x: -1.2, y: 0.6 }, { label: 'S', x: 0, y: 2.2 },
          ];
      const segs = Array.isArray(spec.segments) ? spec.segments : [];
      const circs = Array.isArray(spec.circles) ? spec.circles : [];
      const is3D = spec.kind === 'geometry_3d';
      let rot = 0, heightScale = 1, playing = true, buildProg = 0, dragging = false, lastX = 0;

      ctrl.innerHTML =
        '<button type="button" class="sim-btn primary" id="geo-play">' + (is3D ? 'Tạm dừng xoay' : 'Vẽ lại từng nét') + '</button>' +
        '<label class="sim-slider-group">Góc quay <span id="geo-rv">0°</span><input type="range" id="geo-r" min="-180" max="180" step="2" value="0"></label>' +
        '<label class="sim-slider-group">' + (is3D ? 'Chiều cao h' : 'Tỉ lệ k') + ' <span id="geo-hv">1.0</span><input type="range" id="geo-h" min="0.5" max="1.6" step="0.05" value="1"></label>';

      const btnPlay = ctrl.querySelector('#geo-play');
      const inR = ctrl.querySelector('#geo-r'), vR = ctrl.querySelector('#geo-rv');
      const inH = ctrl.querySelector('#geo-h'), vH = ctrl.querySelector('#geo-hv');
      btnPlay.addEventListener('click', () => {
        if (is3D) { playing = !playing; btnPlay.textContent = playing ? 'Tạm dừng xoay' : 'Tự xoay 3D'; }
        else { buildProg = 0; playing = true; }
      });
      inR.addEventListener('input', () => {
        playing = false;
        rot = (parseFloat(inR.value) * Math.PI) / 180;
        vR.textContent = inR.value + '°';
        if (is3D) btnPlay.textContent = 'Tự xoay 3D';
      });
      inH.addEventListener('input', () => {
        heightScale = parseFloat(inH.value);
        vH.textContent = heightScale.toFixed(2);
      });
      canvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; playing = false; });
      window.addEventListener('pointerup', () => { dragging = false; });
      canvas.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        rot += (e.clientX - lastX) * 0.012;
        lastX = e.clientX;
        const deg = Math.round(((rot * 180) / Math.PI) % 360);
        inR.value = String(Math.max(-180, Math.min(180, deg)));
        vR.textContent = deg + '°';
      });

      // Compute center & scale
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const cx0 = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy0 = (Math.min(...ys) + Math.max(...ys)) / 2;
      const span = Math.max(2.5, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));

      function draw() {
        const { w, h } = syncSize();
        ctx.fillStyle = '#091126';
        ctx.fillRect(0, 0, w, h);

        if (is3D && playing) {
          rot += 0.012;
          const deg = Math.round(((rot * 180) / Math.PI) % 360);
          vR.textContent = deg + '°';
        }
        if (buildProg < 1) buildProg = Math.min(1, buildProg + 0.018);

        const scale = (Math.min(w, h) * 0.66) / span;
        const proj = {};
        pts.forEach((p, idx) => {
          const dx = (p.x - cx0) * (is3D ? 1 : heightScale);
          const dy = (p.y - cy0) * heightScale;
          if (is3D) {
            const dz = (idx % 2 === 0 ? -0.55 : 0.55) * (p.label.startsWith('S') ? 0 : 1);
            const rx = dx * Math.cos(rot) - dz * Math.sin(rot);
            const rz = dx * Math.sin(rot) + dz * Math.cos(rot);
            const persp = 1 / (1 + rz * 0.12);
            proj[p.label] = { x: w / 2 + rx * scale * persp, y: h / 2 - dy * scale * persp + rz * 14 };
          } else {
            const rx = dx * Math.cos(rot) - dy * Math.sin(rot);
            const ry = dx * Math.sin(rot) + dy * Math.cos(rot);
            proj[p.label] = { x: w / 2 + rx * scale, y: h / 2 - ry * scale };
          }
        });

        // Circles
        circs.forEach((c) => {
          const rx = (c.cx - cx0) * Math.cos(rot) - (c.cy - cy0) * Math.sin(rot);
          const ry = (c.cx - cx0) * Math.sin(rot) + (c.cy - cy0) * Math.cos(rot);
          ctx.beginPath();
          if (c.dashed) ctx.setLineDash([6, 4]);
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.arc(w / 2 + rx * scale, h / 2 - ry * scale, c.r * scale, 0, Math.PI * 2 * buildProg);
          ctx.stroke();
          ctx.setLineDash([]);
        });

        // Segments with progressive construction animation
        const totalSegs = Math.max(1, segs.length);
        segs.forEach((s, idx) => {
          const p1 = proj[s.from], p2 = proj[s.to];
          if (!p1 || !p2) return;
          const localP = Math.max(0, Math.min(1, buildProg * totalSegs - idx));
          if (localP <= 0) return;
          const ex = p1.x + (p2.x - p1.x) * localP;
          const ey = p1.y + (p2.y - p1.y) * localP;
          ctx.beginPath();
          ctx.strokeStyle = s.color || (s.dashed ? 'rgba(148,163,184,0.65)' : '#38bdf8');
          ctx.lineWidth = s.dashed ? 1.8 : 2.5;
          if (s.dashed) ctx.setLineDash([6, 5]);
          ctx.moveTo(p1.x, p1.y); ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.setLineDash([]);
          if (s.label && localP > 0.85) {
            ctx.fillStyle = '#fde68a'; ctx.font = '600 12px var(--font-sans)';
            ctx.fillText(s.label, (p1.x + p2.x) / 2 + 6, (p1.y + p2.y) / 2 - 4);
          }
        });

        // Vertices
        pts.forEach((p) => {
          const pt = proj[p.label];
          if (!pt) return;
          ctx.beginPath(); ctx.arc(pt.x, pt.y, 4.8, 0, Math.PI * 2);
          ctx.fillStyle = '#fbbf24'; ctx.fill();
          ctx.fillStyle = '#f8fafc'; ctx.font = '700 13px var(--font-sans)';
          ctx.fillText(p.label, pt.x + 8, pt.y - 6);
        });

        hud.textContent = is3D ? 'Kéo chuột để xoay 3D trực tiếp' : 'Mô phỏng dựng hình trực quan';
        rafId = requestAnimationFrame(draw);
      }
      rafId = requestAnimationFrame(draw);
      state.activeAnimCleanups.push(() => { if (rafId) cancelAnimationFrame(rafId); });
      return;
    }

    if (spec.kind === 'number_line') {
      const marks = Array.isArray(spec.marks) && spec.marks.length ? spec.marks : ['-1', '2'];
      const signs = Array.isArray(spec.signs) && spec.signs.length ? spec.signs : ['+', '-', '+'];
      let testPos = 0.5;
      ctrl.innerHTML =
        '<label class="sim-slider-group" style="flex:1;">Di chuyển điểm thử x:<input type="range" id="nl-pos" min="0.04" max="0.96" step="0.01" value="0.5" style="width:160px;"></label>';
      const inPos = ctrl.querySelector('#nl-pos');
      inPos.addEventListener('input', () => { testPos = parseFloat(inPos.value); });

      function draw() {
        const { w, h } = syncSize();
        ctx.fillStyle = '#091126'; ctx.fillRect(0, 0, w, h);
        const pad = 44, y = h * 0.54, lineW = w - pad * 2;
        const n = marks.length;
        const segCount = n + 1;
        const activeSeg = Math.min(segCount - 1, Math.floor(testPos * segCount));

        // Highlight active interval
        const xStart = pad + (activeSeg / segCount) * lineW;
        const xEnd = pad + ((activeSeg + 1) / segCount) * lineW;
        const curSign = signs[activeSeg] || '+';
        ctx.fillStyle = curSign.includes('-') ? 'rgba(239,68,68,0.18)' : 'rgba(16,185,129,0.18)';
        ctx.fillRect(xStart, y - 48, xEnd - xStart, 96);

        // Axis line
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(w - pad, y); ctx.stroke();
        // Arrowhead
        ctx.beginPath(); ctx.moveTo(w - pad, y); ctx.lineTo(w - pad - 10, y - 6); ctx.lineTo(w - pad - 10, y + 6); ctx.closePath();
        ctx.fillStyle = '#e2e8f0'; ctx.fill();

        // Signs
        for (let i = 0; i < segCount; i++) {
          const sx = pad + ((i + 0.5) / segCount) * lineW;
          const sg = signs[i] || '';
          ctx.fillStyle = sg.includes('-') ? '#f87171' : '#34d399';
          ctx.font = '800 26px var(--font-mono)';
          ctx.textAlign = 'center';
          ctx.fillText(sg, sx, y - 16);
        }
        // Marks
        for (let i = 0; i < n; i++) {
          const mx = pad + ((i + 1) / segCount) * lineW;
          ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(mx, y - 12); ctx.lineTo(mx, y + 12); ctx.stroke();
          ctx.fillStyle = '#fde68a'; ctx.font = '700 14px var(--font-mono)';
          ctx.textAlign = 'center';
          ctx.fillText(marks[i], mx, y + 32);
        }
        // Test point
        const tx = pad + testPos * lineW;
        ctx.beginPath(); ctx.arc(tx, y, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8'; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        ctx.textAlign = 'left';

        const leftBound = activeSeg === 0 ? '-∞' : marks[activeSeg - 1];
        const rightBound = activeSeg === segCount - 1 ? '+∞' : marks[activeSeg];
        hud.textContent = 'Khoảng (' + leftBound + '; ' + rightBound + ') → Dấu: ' + (curSign || '0');
        rafId = requestAnimationFrame(draw);
      }
      rafId = requestAnimationFrame(draw);
      state.activeAnimCleanups.push(() => { if (rafId) cancelAnimationFrame(rafId); });
    }
  }

  // ---- Build Slide Content DOM ----
  function resolveStyle(s) {
    if (s.layout === 'title') return 'title';
    if (s.interactiveQuestion || s.layout === 'quiz') return 'quiz_arena';
    if (s.visualStyle) return s.visualStyle;
    if (s.layout === 'summary') return 'summary_pillars';
    if (s.imageDataUrl || s.visualSpec) return 'split_visual';
    if (s.mathFormula) return 'formula_spotlight';
    return 'bento_cards';
  }

  function makeCard(card, idx) {
    const el = document.createElement('div');
    el.className = 'info-card reveal-item';
    el.innerHTML =
      '<div class="card-top-accent" style="background:' + ACCENTS[idx % 4] + ';"></div>' +
      (card.tag ? '<div class="card-tag" style="color:' + ACCENTS[idx % 4] + ';">' + renderRichMathHtml(card.tag) + '</div>' : '') +
      '<h3 class="card-heading">' + renderRichMathHtml(card.heading) + '</h3>' +
      '<p class="card-body">' + renderRichMathHtml(card.body) + '</p>';
    return el;
  }

  function splitBulletSafe(bullet) {
    const clean = String(bullet || '').trim();
    if (!clean) return null;
    let inMath = false;
    for (let i = 0; i < Math.min(clean.length, 58); i++) {
      const ch = clean[i];
      if (ch === '$' && (i === 0 || clean[i - 1] !== '\\\\')) { inMath = !inMath; continue; }
      if (inMath) continue;
      if (i >= 3 && (ch === ':' || ch === '—' || ch === '–')) {
        const h = clean.slice(0, i).trim(), body = clean.slice(i + 1).trim();
        if (h.length >= 3 && body.length >= 2) return { heading: h, body: body };
      }
      if (i >= 4 && ch === '-' && clean[i - 1] === ' ' && clean[i + 1] === ' ') {
        const h = clean.slice(0, i).trim(), body = clean.slice(i + 1).trim();
        if (h.length >= 3 && body.length >= 2) return { heading: h, body: body };
      }
    }
    return null;
  }

  function buildCardsOrSynthesize(s) {
    if (Array.isArray(s.highlightCards) && s.highlightCards.length > 0) return s.highlightCards;
    const bullets = Array.isArray(s.bulletPoints) ? s.bulletPoints : [];
    const prefix = s.layout === 'example' ? 'Bước ' : 'Trọng tâm ';
    return bullets.slice(0, 4).map((b, i) => {
      const sp = splitBulletSafe(b);
      if (sp) {
        return { tag: prefix + (i + 1), heading: sp.heading, body: sp.body };
      }
      return {
        tag: prefix + (i + 1),
        heading: s.layout === 'example' ? 'Bước giải ' + (i + 1) : 'Kiến thức cốt lõi ' + (i + 1),
        body: b,
      };
    });
  }

  function renderSlide(idx, animate) {
    stopSlideAnimations();
    clearDrawing();
    state.index = Math.max(0, Math.min(SLIDES.length - 1, idx));
    const s = SLIDES[state.index];
    if (!s) return;

    const mount = els.mount;
    mount.innerHTML = '';

    // Transition animation
    els.frame.classList.remove('slide-enter-smooth', 'slide-enter-cube', 'slide-enter-zoom', 'slide-enter-none');
    if (animate !== false && state.transition !== 'none') {
      void els.frame.offsetWidth;
      els.frame.classList.add('slide-enter-' + state.transition);
    }

    const pct = SLIDES.length > 1 ? ((state.index + 1) / SLIDES.length) * 100 : 100;
    els.progressFill.style.width = pct + '%';
    els.dockPage.textContent = (state.index + 1) + ' / ' + SLIDES.length;
    els.notesDrawer.innerHTML =
      '<strong style="color:#fde68a;">Ghi chú giáo viên (Slide ' + (state.index + 1) + '):</strong> ' +
      renderRichMathHtml(s.speakerNotes || 'Giáo viên dẫn dắt và đặt câu hỏi tương tác trực tiếp cùng cả lớp.');

    const style = resolveStyle(s);

    // 1. TITLE COVER SLIDE
    if (style === 'title') {
      const cover = document.createElement('div');
      cover.className = 'cover-slide';
      cover.innerHTML =
        '<canvas id="cover-bg-canvas"></canvas>' +
        '<div class="cover-meta"><span>TOÁN THPT BÌNH LONG · LỚP ' + escHtml(DECK.grade) + '</span><span>BÀI GIẢNG TƯƠNG TÁC HTML5</span></div>' +
        '<div class="cover-content">' +
          '<h1 class="cover-title">' + renderRichMathHtml(s.title || DECK.topic) + '</h1>' +
          '<p class="cover-sub">' + renderRichMathHtml(DECK.subtitle || '') + '</p>' +
          (s.mathFormula ? '<div class="formula-box reveal-item" style="margin-bottom:16px;">' + renderTexSnippet(s.mathFormula, true) + '</div>' : '') +
          '<div class="cover-objectives">' +
            (s.bulletPoints || []).slice(0, 3).map((b, i) =>
              '<div class="cover-obj-card reveal-item"><strong style="color:#fde68a;">Mục tiêu ' + (i + 1) + ':</strong> ' + renderRichMathHtml(b) + '</div>'
            ).join('') +
          '</div>' +
        '</div>' +
        '<div class="cover-footer"><span>Giáo viên: ' + escHtml(DECK.teacherName) + '</span><span>Nhấn phím → hoặc Space để bắt đầu trình chiếu</span></div>';
      mount.appendChild(cover);
      startCoverCanvas(cover.querySelector('#cover-bg-canvas'));
      initRevealState();
      return;
    }

    // 2. HEADER FOR CONTENT SLIDES
    const layoutNames = { concept: 'KIẾN THỨC TRỌNG TÂM', example: 'VÍ DỤ & PHƯƠNG PHÁP GIẢI', quiz: 'ĐẤU TRƯỜNG TƯƠNG TÁC', summary: 'TỔNG KẾT & NHIỆM VỤ' };
    const header = document.createElement('header');
    header.className = 'slide-header';
    header.innerHTML =
      '<div><div class="slide-kicker">' + (layoutNames[s.layout] || 'BÀI GIẢNG TOÁN') + ' · LỚP ' + escHtml(DECK.grade) + '</div>' +
      '<h2 class="slide-title">' + renderRichMathHtml(s.title) + '</h2></div>' +
      '<div class="slide-counter">Slide ' + (state.index + 1) + ' / ' + SLIDES.length + '</div>';
    mount.appendChild(header);

    const body = document.createElement('div');
    body.className = 'slide-body';
    mount.appendChild(body);

    // 3. QUIZ ARENA SLIDE
    if (style === 'quiz_arena' && s.interactiveQuestion) {
      const q = s.interactiveQuestion;
      const letters = ['A', 'B', 'C', 'D'];
      const wrap = document.createElement('div');
      wrap.className = 'quiz-wrap';

      const qCard = document.createElement('div');
      qCard.className = 'quiz-question-card reveal-item';
      qCard.innerHTML = renderRichMathHtml(q.question);
      wrap.appendChild(qCard);

      const grid = document.createElement('div');
      grid.className = 'quiz-grid';
      const feedbackBox = document.createElement('div');
      const prevAns = state.quizAnswers[state.index];

      function showQuizResult(chosenIdx) {
        const isOk = chosenIdx === q.correctIndex;
        grid.querySelectorAll('.quiz-opt').forEach((btn, bIdx) => {
          btn.disabled = true;
          btn.classList.remove('correct', 'wrong');
          if (bIdx === q.correctIndex) btn.classList.add('correct');
          else if (bIdx === chosenIdx) btn.classList.add('wrong');
        });
        feedbackBox.className = 'quiz-feedback ' + (isOk ? 'ok' : 'err');
        feedbackBox.innerHTML =
          '<strong>' + (isOk ? '✓ Chính xác tuyệt vời!' : '✕ Chưa chính xác — Đáp án đúng là ' + letters[q.correctIndex]) + '</strong><br/>' +
          renderRichMathHtml(q.explanation || '');
      }

      q.options.forEach((opt, oIdx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'quiz-opt reveal-item';
        btn.innerHTML =
          '<span class="quiz-opt-letter" style="background:' + ACCENTS[oIdx % 4] + ';">' + letters[oIdx] + '</span>' +
          '<span>' + renderRichMathHtml(opt) + '</span>';
        btn.addEventListener('click', () => {
          if (state.quizAnswers[state.index] !== undefined) return;
          state.quizAnswers[state.index] = oIdx;
          state.quizAnsweredCount++;
          if (oIdx === q.correctIndex) {
            state.quizScore++;
            playTone('correct');
            fireConfetti();
          } else {
            playTone('wrong');
          }
          showQuizResult(oIdx);
        });
        grid.appendChild(btn);
      });

      wrap.appendChild(grid);
      wrap.appendChild(feedbackBox);
      if (prevAns !== undefined) showQuizResult(prevAns);
      body.appendChild(wrap);
      initRevealState();
      return;
    }

    // 4. SPLIT VISUAL SLIDE (with live interactive Canvas simulation OR real uploaded image)
    const hasVisual = Boolean(s.imageDataUrl || s.visualSpec);
    if (hasVisual && (style === 'split_visual' || style === 'step_solution' || style === 'story_journey')) {
      const split = document.createElement('div');
      split.className = 'split-layout';

      const left = document.createElement('div');
      left.className = 'split-col';
      if (s.mathFormula) {
        const fb = document.createElement('div');
        fb.className = 'formula-box reveal-item';
        fb.innerHTML = renderTexSnippet(s.mathFormula, true);
        left.appendChild(fb);
      }
      if (s.highlightCards && s.highlightCards.length > 0) {
        s.highlightCards.slice(0, 3).forEach((c, i) => left.appendChild(makeCard(c, i)));
      } else if (s.bulletPoints && s.bulletPoints.length > 0) {
        const bl = document.createElement('div');
        bl.className = 'bullet-list';
        s.bulletPoints.forEach((b, i) => {
          const row = document.createElement('div');
          row.className = 'bullet-row reveal-item';
          row.innerHTML = '<span class="bullet-num" style="background:' + ACCENTS[i % 4] + ';">' + (i + 1) + '</span><span>' + renderRichMathHtml(b) + '</span>';
          bl.appendChild(row);
        });
        left.appendChild(bl);
      }

      const right = document.createElement('div');
      right.className = 'split-col reveal-item';
      if (s.imageDataUrl) {
        const frame = document.createElement('div');
        frame.className = 'slide-photo-frame';
        const img = document.createElement('img');
        img.src = s.imageDataUrl;
        img.alt = s.imageCaption || s.title;
        frame.appendChild(img);
        if (s.imageCaption) {
          const cap = document.createElement('div');
          cap.className = 'sim-caption';
          cap.innerHTML = renderRichMathHtml(s.imageCaption);
          frame.appendChild(cap);
        }
        right.appendChild(frame);
      } else if (s.visualSpec) {
        mountSlideVisual(right, s.visualSpec);
      }

      split.appendChild(left);
      split.appendChild(right);
      body.appendChild(split);
    } else {
      // 5. FORMULA SPOTLIGHT / BENTO CARDS / STEP SOLUTION / STORY JOURNEY / SUMMARY PILLARS
      if (s.mathFormula) {
        const fb = document.createElement('div');
        fb.className = 'formula-box reveal-item';
        fb.innerHTML = renderTexSnippet(s.mathFormula, true);
        body.appendChild(fb);
      }

      const cards = buildCardsOrSynthesize(s);
      if (cards.length > 0) {
        const grid = document.createElement('div');
        grid.className = cards.length === 3 ? 'grid-3' : cards.length >= 4 ? 'grid-4' : 'grid-2';
        cards.forEach((c, i) => grid.appendChild(makeCard(c, i)));
        body.appendChild(grid);
      }

      if (s.bulletPoints && s.bulletPoints.length > 0 && s.highlightCards && s.highlightCards.length > 0) {
        const bl = document.createElement('div');
        bl.className = 'bullet-list';
        s.bulletPoints.slice(0, 3).forEach((b, i) => {
          const row = document.createElement('div');
          row.className = 'bullet-row reveal-item';
          row.innerHTML = '<span class="bullet-num" style="background:' + ACCENTS[i % 4] + ';">' + (i + 1) + '</span><span>' + renderRichMathHtml(b) + '</span>';
          bl.appendChild(row);
        });
        body.appendChild(bl);
      }

      if (s.visualSpec) {
        const vWrap = document.createElement('div');
        vWrap.className = 'reveal-item';
        mountSlideVisual(vWrap, s.visualSpec);
        body.appendChild(vWrap);
      }
    }

    if (s.callout) {
      const co = document.createElement('div');
      co.className = 'callout-banner reveal-item';
      co.innerHTML = '<span style="font-size:16px;">✦</span><span>' + renderRichMathHtml(s.callout) + '</span>';
      body.appendChild(co);
    }

    initRevealState();
  }

  // ---- Step-by-Step Progressive Reveal ----
  function getRevealItems() {
    return Array.from(els.mount.querySelectorAll('.reveal-item'));
  }

  function applyRevealVisibility() {
    const items = getRevealItems();
    items.forEach((el, i) => {
      const shown = !state.stepMode || i < state.revealStep;
      el.classList.toggle('is-shown', shown);
      el.classList.toggle('is-hidden', !shown);
    });
  }

  function initRevealState() {
    const items = getRevealItems();
    state.revealStep = state.stepMode && items.length > 1 ? 1 : items.length;
    applyRevealVisibility();
  }

  function goNext() {
    const items = getRevealItems();
    if (state.stepMode && state.revealStep < items.length) {
      state.revealStep++;
      applyRevealVisibility();
      return;
    }
    if (state.index < SLIDES.length - 1) renderSlide(state.index + 1, true);
  }

  function goPrev() {
    if (state.index > 0) renderSlide(state.index - 1, true);
  }

  // ---- Chalkboard Annotation Overlay ----
  let drawEnabled = false, isDrawing = false, penColor = '#ef4444';
  function resizeDrawCanvas() {
    const r = els.frame.getBoundingClientRect();
    els.drawCanvas.width = r.width;
    els.drawCanvas.height = r.height;
  }
  function clearDrawing() {
    const ctx = els.drawCanvas.getContext('2d');
    ctx.clearRect(0, 0, els.drawCanvas.width, els.drawCanvas.height);
  }
  function toggleDraw(force) {
    drawEnabled = typeof force === 'boolean' ? force : !drawEnabled;
    if (drawEnabled) resizeDrawCanvas();
    els.drawCanvas.classList.toggle('drawing-active', drawEnabled);
    els.drawBar.classList.toggle('open', drawEnabled);
    document.getElementById('btn-draw').classList.toggle('active', drawEnabled);
  }
  els.drawCanvas.addEventListener('pointerdown', (e) => {
    if (!drawEnabled) return;
    isDrawing = true;
    const r = els.drawCanvas.getBoundingClientRect();
    const ctx = els.drawCanvas.getContext('2d');
    ctx.strokeStyle = penColor;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(e.clientX - r.left, e.clientY - r.top);
  });
  els.drawCanvas.addEventListener('pointermove', (e) => {
    if (!drawEnabled || !isDrawing) return;
    const r = els.drawCanvas.getBoundingClientRect();
    const ctx = els.drawCanvas.getContext('2d');
    ctx.lineTo(e.clientX - r.left, e.clientY - r.top);
    ctx.stroke();
  });
  window.addEventListener('pointerup', () => { isDrawing = false; });

  els.drawBar.querySelectorAll('.color-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      penColor = dot.getAttribute('data-color') || '#ef4444';
      els.drawBar.querySelectorAll('.color-dot').forEach((d) => d.classList.remove('selected'));
      dot.classList.add('selected');
    });
  });
  document.getElementById('btn-draw-clear').addEventListener('click', clearDrawing);
  document.getElementById('btn-draw-close').addEventListener('click', () => toggleDraw(false));

  // ---- Activity Countdown Timer ----
  let timerTotal = 30, timerLeft = 30, timerHandle = null;
  function updateTimerDisplay() {
    const m = Math.floor(timerLeft / 60), s = timerLeft % 60;
    els.timerReadout.textContent = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    els.timerReadout.style.color = timerLeft <= 5 && timerLeft > 0 ? '#f87171' : '#fde68a';
  }
  function stopTimer() {
    if (timerHandle) { clearInterval(timerHandle); timerHandle = null; }
    els.btnTimerToggle.textContent = 'Bắt đầu';
  }
  els.btnTimerToggle.addEventListener('click', () => {
    if (timerHandle) { stopTimer(); return; }
    if (timerLeft <= 0) timerLeft = timerTotal;
    els.btnTimerToggle.textContent = 'Tạm dừng';
    timerHandle = setInterval(() => {
      timerLeft = Math.max(0, timerLeft - 1);
      updateTimerDisplay();
      if (timerLeft === 0) { stopTimer(); playTone('bell'); }
    }, 1000);
  });
  document.getElementById('btn-timer-reset').addEventListener('click', () => { stopTimer(); timerLeft = timerTotal; updateTimerDisplay(); });
  document.getElementById('btn-timer-close').addEventListener('click', () => els.timerWidget.classList.remove('open'));
  document.querySelectorAll('.timer-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopTimer();
      timerTotal = parseInt(btn.getAttribute('data-sec') || '30', 10);
      timerLeft = timerTotal;
      updateTimerDisplay();
    });
  });

  // ---- Slide Overview Modal ----
  function openOverview() {
    els.overviewGrid.innerHTML = '';
    const quizTotal = SLIDES.filter((x) => Boolean(x.interactiveQuestion)).length;
    els.overviewScore.textContent = quizTotal > 0 ? 'Điểm câu hỏi: ' + state.quizScore + ' / ' + quizTotal : '';
    SLIDES.forEach((s, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'overview-thumb' + (i === state.index ? ' current' : '');
      btn.innerHTML =
        '<div style="font-size:11px;font-weight:700;color:#fde68a;font-family:var(--font-mono);margin-bottom:4px;">Slide ' + (i + 1) + ' · ' + escHtml(s.layout) + '</div>' +
        '<div style="font-size:13.5px;font-weight:700;line-height:1.35;">' + renderRichMathHtml(s.title) + '</div>';
      btn.addEventListener('click', () => {
        els.overviewModal.classList.remove('open');
        renderSlide(i, true);
      });
      els.overviewGrid.appendChild(btn);
    });
    els.overviewModal.classList.add('open');
  }

  // ---- Interactive Math Motion Simulation Lab (4 Real-World Physics & Math Labs) ----
  let labDrag = false, labLastX = 0, labLastY = 0;
  els.labCanvas.addEventListener('pointerdown', (e) => { labDrag = true; labLastX = e.clientX; labLastY = e.clientY; });
  window.addEventListener('pointerup', () => { labDrag = false; });
  els.labCanvas.addEventListener('pointermove', (e) => {
    if (!labDrag || state.activeLab !== 'solid3d') return;
    state.labParams.autoSpin = false;
    state.labParams.yaw += (e.clientX - labLastX) * 0.012;
    state.labParams.pitch = Math.max(-1.1, Math.min(1.1, state.labParams.pitch + (e.clientY - labLastY) * 0.01));
    labLastX = e.clientX; labLastY = e.clientY;
  });

  function renderLabControls() {
    const p = state.labParams;
    const box = els.labControls;
    if (state.activeLab === 'tangent') {
      box.innerHTML =
        '<div style="font-size:13px;font-weight:700;color:#38bdf8;">Hàm số &amp; Tiếp tuyến chuyển động</div>' +
        '<select id="lab-fn" class="dock-select" style="width:100%;padding:8px;">' +
          '<option value="cubic">Hàm bậc ba: y = a·x³ + b·x + c</option>' +
          '<option value="quad">Parabol: y = a·x² + b·x + c</option>' +
          '<option value="sin">Lượng giác: y = a·sin(b·x) + c</option>' +
        '</select>' +
        '<label class="lab-slider"><div class="lab-slider-top"><span>Hệ số a</span><span id="lv-a">' + p.a.toFixed(1) + '</span></div><input type="range" id="ls-a" min="-2.5" max="2.5" step="0.1" value="' + p.a + '"></label>' +
        '<label class="lab-slider"><div class="lab-slider-top"><span>Hệ số b</span><span id="lv-b">' + p.b.toFixed(1) + '</span></div><input type="range" id="ls-b" min="-4" max="4" step="0.2" value="' + p.b + '"></label>' +
        '<label class="lab-slider"><div class="lab-slider-top"><span>Hệ số c</span><span id="lv-c">' + p.c.toFixed(1) + '</span></div><input type="range" id="ls-c" min="-3" max="3" step="0.2" value="' + p.c + '"></label>' +
        '<div style="display:flex;gap:8px;"><button type="button" class="dock-btn gold" id="lab-play" style="flex:1;justify-content:center;">' + (state.labPlaying ? 'Tạm dừng' : 'Chạy chuyển động') + '</button></div>' +
        '<div class="lab-metric-box" id="lab-metrics"></div>';
      const fnSel = box.querySelector('#lab-fn');
      fnSel.value = p.fnType;
      fnSel.addEventListener('change', () => { p.fnType = fnSel.value; });
      ['a', 'b', 'c'].forEach((k) => {
        const inp = box.querySelector('#ls-' + k);
        const val = box.querySelector('#lv-' + k);
        inp.addEventListener('input', () => { p[k] = parseFloat(inp.value); val.textContent = p[k].toFixed(1); });
      });
    } else if (state.activeLab === 'trig') {
      box.innerHTML =
        '<div style="font-size:13px;font-weight:700;color:#34d399;">Đường tròn lượng giác &amp; Sóng điều hòa</div>' +
        '<label class="lab-slider"><div class="lab-slider-top"><span>Biên độ A</span><span id="lv-amp">' + p.amp.toFixed(1) + '</span></div><input type="range" id="ls-amp" min="0.4" max="1.6" step="0.1" value="' + p.amp + '"></label>' +
        '<label class="lab-slider"><div class="lab-slider-top"><span>Tần số góc ω</span><span id="lv-om">' + p.omega.toFixed(1) + '</span></div><input type="range" id="ls-om" min="0.5" max="3.0" step="0.1" value="' + p.omega + '"></label>' +
        '<button type="button" class="dock-btn gold" id="lab-play" style="justify-content:center;">' + (state.labPlaying ? 'Tạm dừng quay' : 'Quay pha lượng giác') + '</button>' +
        '<div class="lab-metric-box" id="lab-metrics"></div>';
      box.querySelector('#ls-amp').addEventListener('input', (e) => { p.amp = parseFloat(e.target.value); box.querySelector('#lv-amp').textContent = p.amp.toFixed(1); });
      box.querySelector('#ls-om').addEventListener('input', (e) => { p.omega = parseFloat(e.target.value); box.querySelector('#lv-om').textContent = p.omega.toFixed(1); });
    } else if (state.activeLab === 'projectile') {
      box.innerHTML =
        '<div style="font-size:13px;font-weight:700;color:#fbbf24;">Ứng dụng Parabol: Chuyển động ném xiên</div>' +
        '<label class="lab-slider"><div class="lab-slider-top"><span>Vận tốc đầu v₀ (m/s)</span><span id="lv-v0">' + p.v0 + ' m/s</span></div><input type="range" id="ls-v0" min="10" max="38" step="1" value="' + p.v0 + '"></label>' +
        '<label class="lab-slider"><div class="lab-slider-top"><span>Góc bắn α</span><span id="lv-deg">' + p.launchDeg + '°</span></div><input type="range" id="ls-deg" min="15" max="80" step="1" value="' + p.launchDeg + '"></label>' +
        '<div style="display:flex;gap:8px;">' +
          '<button type="button" class="dock-btn gold" id="lab-play" style="flex:1;justify-content:center;">' + (state.labPlaying ? 'Tạm dừng' : 'Bắn quỹ đạo') + '</button>' +
          '<button type="button" class="dock-btn" id="lab-relaunch">Bắn lại</button>' +
        '</div>' +
        '<div class="lab-metric-box" id="lab-metrics"></div>';
      box.querySelector('#ls-v0').addEventListener('input', (e) => { p.v0 = parseFloat(e.target.value); p.tProj = 0; box.querySelector('#lv-v0').textContent = p.v0 + ' m/s'; });
      box.querySelector('#ls-deg').addEventListener('input', (e) => { p.launchDeg = parseFloat(e.target.value); p.tProj = 0; box.querySelector('#lv-deg').textContent = p.launchDeg + '°'; });
      box.querySelector('#lab-relaunch').addEventListener('click', () => { p.tProj = 0; state.labPlaying = true; });
    } else {
      box.innerHTML =
        '<div style="font-size:13px;font-weight:700;color:#f472b6;">Hình học không gian 3D tương tác (Kéo chuột để xoay)</div>' +
        '<select id="lab-solid" class="dock-select" style="width:100%;padding:8px;">' +
          '<option value="pyramid">Hình chóp S.ABCD (đường cao SH)</option>' +
          '<option value="cube">Hình lập phương ABCD.A′B′C′D′</option>' +
          '<option value="prism">Hình lăng trụ tam giác ABC.A′B′C′</option>' +
        '</select>' +
        '<button type="button" class="dock-btn gold" id="lab-play" style="justify-content:center;">' + (p.autoSpin ? 'Tạm dừng tự xoay' : 'Tự xoay 3D') + '</button>' +
        '<div class="lab-metric-box" id="lab-metrics">Kéo trực tiếp bằng chuột lên khung hình bên trái để quan sát các mặt khuất (nét đứt) và góc giữa đường thẳng với mặt phẳng.</div>';
      const sSel = box.querySelector('#lab-solid');
      sSel.value = p.solid;
      sSel.addEventListener('change', () => { p.solid = sSel.value; });
    }

    const btnPlay = box.querySelector('#lab-play');
    if (btnPlay) {
      btnPlay.addEventListener('click', () => {
        if (state.activeLab === 'solid3d') {
          p.autoSpin = !p.autoSpin;
          btnPlay.textContent = p.autoSpin ? 'Tạm dừng tự xoay' : 'Tự xoay 3D';
        } else {
          state.labPlaying = !state.labPlaying;
          btnPlay.textContent = state.labPlaying ? 'Tạm dừng' : 'Tiếp tục chạy';
        }
      });
    }
  }

  function startLabLoop() {
    stopLabLoop();
    const canvas = els.labCanvas;
    const ctx = canvas.getContext('2d');
    function frame() {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(400, Math.round(r.width * dpr));
      canvas.height = Math.max(300, Math.round(r.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = r.width || 560, h = r.height || 410;
      ctx.fillStyle = '#060b18';
      ctx.fillRect(0, 0, w, h);

      const p = state.labParams;
      const metrics = document.getElementById('lab-metrics');

      if (state.activeLab === 'tangent') {
        const evalF = (x) =>
          p.fnType === 'quad' ? p.a * x * x + p.b * x + p.c
          : p.fnType === 'sin' ? p.a * Math.sin(p.b * x) + p.c
          : p.a * 0.25 * x * x * x + p.b * 0.5 * x + p.c;
        const xMin = -5, xMax = 5, yMin = -5, yMax = 5, pad = 36;
        const px = (x) => pad + ((x - xMin) / (xMax - xMin)) * (w - pad * 2);
        const py = (y) => h - pad - ((y - yMin) / (yMax - yMin)) * (h - pad * 2);

        ctx.strokeStyle = 'rgba(148,163,184,0.14)'; ctx.lineWidth = 1;
        for (let g = -5; g <= 5; g++) {
          ctx.beginPath(); ctx.moveTo(px(g), pad); ctx.lineTo(px(g), h - pad); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(pad, py(g)); ctx.lineTo(w - pad, py(g)); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(226,232,240,0.75)'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(pad, py(0)); ctx.lineTo(w - pad, py(0)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(px(0), pad); ctx.lineTo(px(0), h - pad); ctx.stroke();

        ctx.beginPath(); ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3;
        let st = false;
        for (let i = 0; i <= 260; i++) {
          const x = xMin + (i / 260) * (xMax - xMin);
          const y = evalF(x);
          if (y < yMin - 2 || y > yMax + 2) { st = false; continue; }
          if (!st) { ctx.moveTo(px(x), py(y)); st = true; } else ctx.lineTo(px(x), py(y));
        }
        ctx.stroke();

        if (state.labPlaying) { p.x0 += 0.025; if (p.x0 > 4.2) p.x0 = -4.2; }
        const y0 = evalF(p.x0);
        const k = (evalF(p.x0 + 0.002) - evalF(p.x0 - 0.002)) / 0.004;
        ctx.beginPath(); ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2.2;
        ctx.moveTo(px(p.x0 - 1.6), py(y0 - k * 1.6));
        ctx.lineTo(px(p.x0 + 1.6), py(y0 + k * 1.6));
        ctx.stroke();

        ctx.beginPath(); ctx.arc(px(p.x0), py(y0), 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#34d399'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        if (metrics) {
          metrics.innerHTML =
            'Điểm M: (' + p.x0.toFixed(2) + '; ' + y0.toFixed(2) + ')<br/>' +
            "Hệ số góc tiếp tuyến k = f′(x₀) = " + k.toFixed(2) + "<br/>" +
            "Chiều biến thiên: " + (k > 0.05 ? "↗ Đồng biến (f′ > 0)" : k < -0.05 ? "↘ Nghịch biến (f′ < 0)" : "● Điểm dừng / Cực trị");
        }
      } else if (state.activeLab === 'trig') {
        if (state.labPlaying) p.angle = (p.angle + 0.022 * p.omega) % (Math.PI * 2);
        const cx = w * 0.25, cy = h * 0.52, R = Math.min(w * 0.16, h * 0.32) * p.amp;
        // Unit circle
        ctx.strokeStyle = 'rgba(226,232,240,0.4)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(cx - R - 20, cy); ctx.lineTo(cx + R + 20, cy); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx, cy - R - 20); ctx.lineTo(cx, cy + R + 20); ctx.stroke();
        ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

        const mx = cx + R * Math.cos(p.angle);
        const my = cy - R * Math.sin(p.angle);
        ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(mx, my); ctx.stroke();
        ctx.beginPath(); ctx.arc(mx, my, 6, 0, Math.PI * 2); ctx.fillStyle = '#fbbf24'; ctx.fill();

        // Sine wave right side
        const waveStart = w * 0.48, waveW = w * 0.48;
        ctx.strokeStyle = 'rgba(226,232,240,0.35)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(waveStart, cy); ctx.lineTo(waveStart + waveW, cy); ctx.stroke();

        // Projection dashed line from circle to wave
        ctx.strokeStyle = 'rgba(52,211,153,0.75)'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(waveStart, my); ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath(); ctx.strokeStyle = '#34d399'; ctx.lineWidth = 3;
        for (let i = 0; i <= 180; i++) {
          const t = (i / 180) * Math.PI * 3;
          const x = waveStart + (i / 180) * waveW;
          const y = cy - R * Math.sin(p.angle - t);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.beginPath(); ctx.strokeStyle = 'rgba(244,114,182,0.65)'; ctx.lineWidth = 2;
        for (let i = 0; i <= 180; i++) {
          const t = (i / 180) * Math.PI * 3;
          const x = waveStart + (i / 180) * waveW;
          const y = cy - R * Math.cos(p.angle - t);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();

        const deg = Math.round((p.angle * 180) / Math.PI);
        if (metrics) {
          metrics.innerHTML =
            'Góc α = ' + deg + '° (' + (p.angle / Math.PI).toFixed(2) + 'π rad)<br/>' +
            '<span style="color:#34d399;">sin(α) = ' + Math.sin(p.angle).toFixed(3) + '</span><br/>' +
            '<span style="color:#f472b6;">cos(α) = ' + Math.cos(p.angle).toFixed(3) + '</span>';
        }
      } else if (state.activeLab === 'projectile') {
        const g = 9.81;
        const rad = (p.launchDeg * Math.PI) / 180;
        const vx = p.v0 * Math.cos(rad), vy = p.v0 * Math.sin(rad);
        const tFlight = (2 * vy) / g;
        const range = vx * tFlight;
        const hMax = (vy * vy) / (2 * g);
        if (state.labPlaying) { p.tProj += 0.032; if (p.tProj > tFlight + 0.4) p.tProj = 0; }
        const tCur = Math.min(p.tProj, tFlight);
        const pad = 42, scale = Math.min((w - pad * 2) / Math.max(40, range * 1.08), (h - pad * 2) / Math.max(20, hMax * 1.3));
        const px = (x) => pad + x * scale;
        const py = (y) => h - pad - y * scale;

        // Ground
        ctx.strokeStyle = '#34d399'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(pad - 12, h - pad); ctx.lineTo(w - 20, h - pad); ctx.stroke();

        // Parabolic trajectory
        ctx.beginPath(); ctx.strokeStyle = 'rgba(251,191,36,0.55)'; ctx.setLineDash([6, 4]); ctx.lineWidth = 2;
        for (let i = 0; i <= 120; i++) {
          const tt = (i / 120) * tFlight;
          const x = vx * tt, y = vy * tt - 0.5 * g * tt * tt;
          if (i === 0) ctx.moveTo(px(x), py(y)); else ctx.lineTo(px(x), py(y));
        }
        ctx.stroke(); ctx.setLineDash([]);

        // Traveled arc + moving ball
        ctx.beginPath(); ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3;
        for (let i = 0; i <= 80; i++) {
          const tt = (i / 80) * tCur;
          const x = vx * tt, y = vy * tt - 0.5 * g * tt * tt;
          if (i === 0) ctx.moveTo(px(x), py(y)); else ctx.lineTo(px(x), py(y));
        }
        ctx.stroke();
        const bx = vx * tCur, by = Math.max(0, vy * tCur - 0.5 * g * tCur * tCur);
        ctx.beginPath(); ctx.arc(px(bx), py(by), 8, 0, Math.PI * 2);
        ctx.fillStyle = '#fbbf24'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();

        if (metrics) {
          metrics.innerHTML =
            'Thời gian bay t = ' + tCur.toFixed(2) + 's / ' + tFlight.toFixed(2) + 's<br/>' +
            'Tọa độ vật: x = ' + bx.toFixed(1) + 'm, y = ' + by.toFixed(1) + 'm<br/>' +
            'Độ cao cực đại Hmax = ' + hMax.toFixed(1) + 'm<br/>' +
            'Tầm bay xa L = ' + range.toFixed(1) + 'm';
        }
      } else {
        if (p.autoSpin) p.yaw += 0.012;
        const shapes = {
          pyramid: {
            v: [
              { l: 'A', x: -1.3, y: -0.9, z: -1.1 }, { l: 'B', x: 1.3, y: -0.9, z: -1.1 },
              { l: 'C', x: 1.3, y: -0.9, z: 1.1 }, { l: 'D', x: -1.3, y: -0.9, z: 1.1 },
              { l: 'S', x: 0, y: 1.5, z: 0 }, { l: 'H', x: 0, y: -0.9, z: 0 },
            ],
            e: [
              ['A', 'B', false], ['B', 'C', false], ['C', 'D', false], ['D', 'A', false],
              ['S', 'A', false], ['S', 'B', false], ['S', 'C', false], ['S', 'D', false],
              ['S', 'H', true], ['A', 'C', true], ['B', 'D', true],
            ],
          },
          cube: {
            v: [
              { l: 'A', x: -1, y: -1, z: -1 }, { l: 'B', x: 1, y: -1, z: -1 }, { l: 'C', x: 1, y: -1, z: 1 }, { l: 'D', x: -1, y: -1, z: 1 },
              { l: "A'", x: -1, y: 1, z: -1 }, { l: "B'", x: 1, y: 1, z: -1 }, { l: "C'", x: 1, y: 1, z: 1 }, { l: "D'", x: -1, y: 1, z: 1 },
            ],
            e: [
              ['A', 'B', false], ['B', 'C', false], ['C', 'D', false], ['D', 'A', false],
              ["A'", "B'", false], ["B'", "C'", false], ["C'", "D'", false], ["D'", "A'", false],
              ['A', "A'", false], ['B', "B'", false], ['C', "C'", false], ['D', "D'", false],
              ['A', "C'", true],
            ],
          },
          prism: {
            v: [
              { l: 'A', x: -1.2, y: -1.1, z: -0.8 }, { l: 'B', x: 1.2, y: -1.1, z: -0.8 }, { l: 'C', x: 0, y: -1.1, z: 1.1 },
              { l: "A'", x: -1.2, y: 1.1, z: -0.8 }, { l: "B'", x: 1.2, y: 1.1, z: -0.8 }, { l: "C'", x: 0, y: 1.1, z: 1.1 },
            ],
            e: [
              ['A', 'B', false], ['B', 'C', false], ['C', 'A', false],
              ["A'", "B'", false], ["B'", "C'", false], ["C'", "A'", false],
              ['A', "A'", false], ['B', "B'", false], ['C', "C'", false],
            ],
          },
        };
        const sh = shapes[p.solid] || shapes.pyramid;
        const sc = Math.min(w, h) * 0.25;
        const proj = {};
        sh.v.forEach((pt) => {
          const x1 = pt.x * Math.cos(p.yaw) - pt.z * Math.sin(p.yaw);
          const z1 = pt.x * Math.sin(p.yaw) + pt.z * Math.cos(p.yaw);
          const y2 = pt.y * Math.cos(p.pitch) - z1 * Math.sin(p.pitch);
          const z2 = pt.y * Math.sin(p.pitch) + z1 * Math.cos(p.pitch);
          const k = 4.2 / (4.2 + z2);
          proj[pt.l] = { x: w / 2 + x1 * sc * k, y: h / 2 - y2 * sc * k, z: z2 };
        });
        sh.e.forEach(([a, b, dashed]) => {
          const pa = proj[a], pb = proj[b];
          ctx.beginPath();
          ctx.strokeStyle = dashed ? '#fbbf24' : '#38bdf8';
          ctx.lineWidth = dashed ? 1.8 : 2.6;
          if (dashed) ctx.setLineDash([6, 5]);
          ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y);
          ctx.stroke(); ctx.setLineDash([]);
        });
        sh.v.forEach((pt) => {
          const pp = proj[pt.l];
          ctx.beginPath(); ctx.arc(pp.x, pp.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = pt.l === 'S' || pt.l === 'H' ? '#f472b6' : '#fbbf24'; ctx.fill();
          ctx.fillStyle = '#f8fafc'; ctx.font = '700 13px var(--font-sans)';
          ctx.fillText(pt.l, pp.x + 8, pp.y - 6);
        });
      }
      state.labAnimId = requestAnimationFrame(frame);
    }
    state.labAnimId = requestAnimationFrame(frame);
  }

  function stopLabLoop() {
    if (state.labAnimId) { cancelAnimationFrame(state.labAnimId); state.labAnimId = null; }
  }

  document.getElementById('lab-tabs').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeLab = btn.getAttribute('data-lab') || 'tangent';
      document.getElementById('lab-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      renderLabControls();
    });
  });

  // ---- Wire Dock Buttons & Keyboard Shortcuts ----
  document.getElementById('btn-prev').addEventListener('click', goPrev);
  document.getElementById('btn-next').addEventListener('click', goNext);
  els.btnStepMode.addEventListener('click', () => {
    state.stepMode = !state.stepMode;
    els.btnStepMode.classList.toggle('active', state.stepMode);
    els.btnStepMode.textContent = state.stepMode ? 'Hiện từng ý' : 'Hiện toàn bộ';
    if (!state.stepMode) state.revealStep = 999;
    applyRevealVisibility();
  });
  document.getElementById('btn-open-lab').addEventListener('click', () => {
    els.labModal.classList.add('open');
    renderLabControls();
    startLabLoop();
  });
  document.getElementById('btn-lab-close').addEventListener('click', () => {
    els.labModal.classList.remove('open');
    stopLabLoop();
  });
  document.getElementById('btn-overview').addEventListener('click', openOverview);
  document.getElementById('btn-overview-close').addEventListener('click', () => els.overviewModal.classList.remove('open'));
  document.getElementById('btn-draw').addEventListener('click', () => toggleDraw());
  document.getElementById('btn-timer').addEventListener('click', () => {
    els.timerWidget.classList.toggle('open');
    updateTimerDisplay();
  });
  document.getElementById('btn-notes').addEventListener('click', () => {
    els.notesDrawer.classList.toggle('open');
    document.getElementById('btn-notes').classList.toggle('active', els.notesDrawer.classList.contains('open'));
  });
  els.btnSound.addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    els.btnSound.textContent = state.soundOn ? 'Âm thanh: Bật' : 'Âm thanh: Tắt';
  });
  els.themeSelect.addEventListener('change', () => {
    els.shell.setAttribute('data-theme', els.themeSelect.value);
  });
  els.transitionSelect.addEventListener('change', () => {
    state.transition = els.transitionSelect.value;
  });
  document.getElementById('btn-fullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });

  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === 'Escape') {
      els.overviewModal.classList.remove('open');
      els.labModal.classList.remove('open');
      stopLabLoop();
      return;
    }
    if (els.overviewModal.classList.contains('open') || els.labModal.classList.contains('open')) return;
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); goNext(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goPrev(); }
    else if (e.key.toLowerCase() === 'g') { openOverview(); }
    else if (e.key.toLowerCase() === 'd') { toggleDraw(); }
    else if (e.key.toLowerCase() === 'n') { els.notesDrawer.classList.toggle('open'); }
    else if (e.key.toLowerCase() === 't') { els.timerWidget.classList.toggle('open'); updateTimerDisplay(); }
    else if (e.key.toLowerCase() === 'f') {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
    }
  });

  // Re-render current slide once deferred KaTeX script finishes loading
  window.addEventListener('load', () => { renderSlide(state.index, false); });
  renderSlide(0, false);
})();
</script>
</body>
</html>`;
}

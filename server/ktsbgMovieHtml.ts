import type { GradeLevel, SlideVisualSpec } from '../src/types.ts';

export type MovieStyle = 'trinh thám' | 'viễn tưởng vũ trụ' | 'sinh tồn' | 'phiêu lưu';
export type MovieActivity = 'Mở đầu' | 'Hình thành kiến thức' | 'Luyện tập' | 'Vận dụng';

export interface MovieQuestionData {
  format: 'mcq' | 'true_false' | 'short_answer';
  difficulty?: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng' | 'Vận dụng cao';
  prompt: string;
  options?: string[];
  correctIndex?: number;
  statements?: Array<{ text: string; isTrue: boolean }>;
  shortAnswer?: string;
  solutionSteps: string[];
  encouragingHint?: string;
  points?: number;
}

export interface MovieSceneData {
  sceneNumber: number;
  activity: MovieActivity;
  timeRange: string;
  title: string;
  lines: string[]; // max 6 concise lines per rule
  teacherNarration: string;
  studentAction: string;
  mathKey?: string;
  cliffhanger?: string;
  isPlotTwist?: boolean;
  twistLabel?: string;
  badgeReward?: string;
  visualSpec?: SlideVisualSpec;
  question?: MovieQuestionData;
}

export interface MovieSelfScore {
  label: string;
  score: number;
  note: string;
}

export interface KtsbgMovieData {
  title: string;
  grade: GradeLevel;
  textbook: string;
  durationMinutes: number;
  studentLevel: string;
  style: string;
  devices: string;
  mysteryHook: string;
  requirements: string[]; // Yêu cầu cần đạt
  competencies: string[]; // Năng lực toán học
  fictionalNote?: string;
  scenes: MovieSceneData[];
  selfScores: MovieSelfScore[];
}

function escapeHtml(input: unknown): string {
  return String(input ?? '')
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

function pickStylePalette(styleRaw: string): {
  accent: string;
  accentSoft: string;
  glow: string;
  bg1: string;
  bg2: string;
  tag: string;
} {
  const s = (styleRaw || '').toLowerCase();
  if (s.includes('vũ trụ') || s.includes('viễn tưởng')) {
    return {
      accent: '#38BDF8',
      accentSoft: 'rgba(56,189,248,0.16)',
      glow: 'rgba(56,189,248,0.32)',
      bg1: '#050816',
      bg2: '#0B1B3A',
      tag: 'VIỄN TƯỞNG VŨ TRỤ',
    };
  }
  if (s.includes('sinh tồn')) {
    return {
      accent: '#34D399',
      accentSoft: 'rgba(52,211,153,0.16)',
      glow: 'rgba(52,211,153,0.28)',
      bg1: '#05140F',
      bg2: '#0D261D',
      tag: 'SINH TỒN',
    };
  }
  if (s.includes('phiêu lưu')) {
    return {
      accent: '#F59E0B',
      accentSoft: 'rgba(245,158,11,0.16)',
      glow: 'rgba(245,158,11,0.30)',
      bg1: '#110C04',
      bg2: '#231A09',
      tag: 'PHIÊU LƯU',
    };
  }
  return {
    accent: '#FBBF24',
    accentSoft: 'rgba(251,191,36,0.15)',
    glow: 'rgba(251,191,36,0.28)',
    bg1: '#070B14',
    bg2: '#111A2E',
    tag: 'TRINH THÁM TOÁN HỌC',
  };
}

export function buildKtsbgMovieHtml(movie: KtsbgMovieData): string {
  const palette = pickStylePalette(movie.style);
  const safePayload = safeJsonForScript(movie);
  const safeTitle = escapeHtml(movie.title || 'Phim Bài Học Toán THPT');
  const safeGrade = escapeHtml(movie.grade || '10');
  const safeTextbook = escapeHtml(movie.textbook || 'Kết nối tri thức với cuộc sống (KNTT)');
  const safeDuration = Number(movie.durationMinutes) || 45;

  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle} — Phim Bài Học Toán ${safeGrade} | KTSBG</title>
<script>
window.MathJax = {
  tex: { inlineMath: [['$', '$'], ['\\\\(', '\\\\)']], displayMath: [['$$', '$$'], ['\\\\[', '\\\\]']] },
  svg: { fontCache: 'global' },
  startup: { typeset: false }
};
</script>
<script defer src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js"></script>
<style>
  :root {
    --bg1: ${palette.bg1};
    --bg2: ${palette.bg2};
    --accent: ${palette.accent};
    --accent-soft: ${palette.accentSoft};
    --glow: ${palette.glow};
    --ink: #F8FAFC;
    --muted: #94A3B8;
    --card: rgba(15, 23, 42, 0.78);
    --line: rgba(148, 163, 184, 0.22);
    --ok: #10B981;
    --warn: #F59E0B;
    --danger: #F43F5E;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: #030712; color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    overflow: hidden;
  }
  .viewport {
    width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center;
    background: radial-gradient(circle at 20% 15%, var(--glow), transparent 46%),
                radial-gradient(circle at 82% 80%, rgba(59,130,246,0.18), transparent 45%),
                linear-gradient(135deg, var(--bg1), var(--bg2));
    padding: 10px;
  }
  .stage-shell {
    position: relative; width: 100%; max-width: 1440px; aspect-ratio: 16 / 9;
    max-height: calc(100vh - 20px);
    background: rgba(6, 11, 22, 0.88);
    border: 1px solid var(--line); border-radius: 18px;
    box-shadow: 0 28px 90px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255,255,255,0.03) inset;
    display: flex; flex-direction: column; overflow: hidden;
  }
  .topbar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 9px 16px; border-bottom: 1px solid var(--line);
    background: rgba(2, 6, 23, 0.72); backdrop-filter: blur(8px);
    font-size: 12px; flex-wrap: nowrap;
  }
  .brand { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .genre-badge {
    background: var(--accent-soft); border: 1px solid var(--accent);
    color: var(--accent); font-weight: 800; font-size: 10px; letter-spacing: 0.08em;
    padding: 3px 8px; border-radius: 999px; white-space: nowrap;
  }
  .film-title { font-weight: 700; color: #F8FAFC; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .controls { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .btn {
    border: 1px solid var(--line); background: rgba(30, 41, 59, 0.72); color: var(--ink);
    padding: 5px 10px; border-radius: 8px; font-size: 11.5px; font-weight: 600;
    cursor: pointer; transition: 0.16s ease; white-space: nowrap; display: inline-flex; align-items: center; gap: 5px;
  }
  .btn:hover { border-color: var(--accent); color: #fff; background: rgba(30, 41, 59, 0.95); }
  .btn-accent { background: var(--accent); color: #0B1120; border-color: var(--accent); font-weight: 800; }
  .btn-accent:hover { filter: brightness(1.08); color: #020617; }
  .btn-on { border-color: #10B981; background: rgba(16,185,129,0.2); color: #A7F3D0; }
  .timer-pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 800; font-variant-numeric: tabular-nums;
    padding: 4px 9px; border-radius: 8px; border: 1px solid var(--line); background: rgba(15,23,42,0.9);
    color: #FDE68A; min-width: 56px; text-align: center; cursor: pointer;
  }
  .timer-pill.urgent { color: #FDA4AF; border-color: #F43F5E; animation: pulseUrgent 1s infinite; }
  @keyframes pulseUrgent { 0%,100% { opacity: 1; } 50% { opacity: 0.55; } }
  .progress-track { height: 3px; width: 100%; background: rgba(255,255,255,0.08); }
  .progress-fill { height: 100%; background: linear-gradient(90deg, var(--accent), #38BDF8); transition: width 0.35s ease; }

  .scene-body {
    flex: 1; min-height: 0; padding: 18px 24px 12px; display: flex; flex-direction: column; gap: 12px;
    overflow-y: auto; transition: opacity 0.28s ease, transform 0.28s ease;
  }
  .scene-body.anim-out { opacity: 0; transform: translateY(10px) scale(0.99); }
  body.no-fx .scene-body, body.no-fx .progress-fill, body.no-fx * { transition: none !important; animation: none !important; }

  .scene-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .act-tag {
    font-size: 10.5px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase;
    padding: 3px 9px; border-radius: 6px; background: rgba(56,189,248,0.16); color: #7DD3FC; border: 1px solid rgba(56,189,248,0.35);
  }
  .twist-tag {
    font-size: 10.5px; font-weight: 800; padding: 3px 9px; border-radius: 6px;
    background: rgba(244,63,94,0.2); color: #FDA4AF; border: 1px solid rgba(244,63,94,0.5);
  }
  .badge-tag {
    font-size: 10.5px; font-weight: 800; padding: 3px 9px; border-radius: 6px;
    background: rgba(251,191,36,0.18); color: #FDE68A; border: 1px solid rgba(251,191,36,0.45);
  }
  .time-chip { font-size: 11px; color: var(--muted); font-family: ui-monospace, monospace; }
  .scene-title {
    margin: 2px 0 0; font-size: clamp(20px, 2.35vw, 32px); line-height: 1.22; font-weight: 800;
    letter-spacing: -0.02em; color: #FFFFFF;
  }

  .scene-grid {
    flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr; gap: 16px; align-items: stretch;
  }
  .scene-grid.split { grid-template-columns: 1.02fr 1.12fr; }
  .panel {
    background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px;
    display: flex; flex-direction: column; gap: 10px; min-height: 0;
  }
  .lines { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
  .lines li {
    font-size: clamp(13.5px, 1.22vw, 16px); line-height: 1.48; color: #E2E8F0;
    padding-left: 14px; position: relative;
  }
  .lines li::before {
    content: ""; position: absolute; left: 0; top: 0.58em; width: 6px; height: 6px;
    border-radius: 50%; background: var(--accent); box-shadow: 0 0 8px var(--accent);
  }
  .math-key {
    background: linear-gradient(135deg, rgba(251,191,36,0.14), rgba(56,189,248,0.12));
    border: 1px solid rgba(251,191,36,0.45); border-radius: 12px; padding: 10px 14px;
    font-size: clamp(15px, 1.45vw, 20px); color: #FEF9C3; text-align: center;
  }
  .action-box {
    background: rgba(16,185,129,0.10); border: 1px solid rgba(16,185,129,0.34);
    border-radius: 10px; padding: 9px 12px; font-size: 13px; color: #D1FAE5; line-height: 1.42;
  }
  .narration-box {
    font-size: 12.2px; color: #CBD5E1; border-left: 3px solid var(--accent); padding-left: 10px;
    font-style: italic; line-height: 1.45; display: none;
  }
  body.show-notes .narration-box { display: block; }

  .sim-panel { padding: 10px 12px; gap: 8px; justify-content: space-between; }
  .sim-caption { font-size: 12px; color: #CBD5E1; line-height: 1.38; }
  canvas.sim-canvas {
    width: 100%; height: 265px; display: block; border-radius: 10px;
    background: #060C1A; border: 1px solid rgba(148,163,184,0.2); cursor: grab;
  }
  canvas.sim-canvas:active { cursor: grabbing; }
  .sim-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11.5px; }
  .sim-sliders { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; font-size: 11px; color: #CBD5E1; }
  .sim-sliders label { display: flex; flex-direction: column; gap: 2px; }
  .sim-sliders input[type=range] { width: 100%; accent-color: var(--accent); cursor: pointer; }
  .readout {
    margin-left: auto; font-family: ui-monospace, monospace; font-size: 11.5px; color: #FDE68A; font-weight: 700;
  }

  .step-card {
    border: 1px solid var(--line); background: rgba(15,23,42,0.75); border-radius: 10px;
    padding: 9px 12px; cursor: pointer; display: flex; align-items: center; gap: 10px;
    font-size: 13px; color: #CBD5E1; transition: 0.16s ease;
  }
  .step-card.active { border-color: var(--accent); background: var(--accent-soft); color: #FFFFFF; }
  .step-num {
    width: 24px; height: 24px; border-radius: 7px; background: rgba(148,163,184,0.2); color: #fff;
    display: inline-flex; align-items: center; justify-content: center; font-weight: 800; font-size: 12px; flex-shrink: 0;
  }
  .step-card.active .step-num { background: var(--accent); color: #0B1120; }

  .q-options { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .q-opt {
    text-align: left; border: 1px solid var(--line); background: rgba(30,41,59,0.65); color: #F1F5F9;
    padding: 10px 12px; border-radius: 10px; font-size: 13px; cursor: pointer; transition: 0.15s ease;
  }
  .q-opt:hover { border-color: var(--accent); }
  .q-opt.correct { border-color: #10B981; background: rgba(16,185,129,0.24); color: #ECFDF5; }
  .q-opt.wrong { border-color: #F59E0B; background: rgba(245,158,11,0.18); color: #FEF3C7; }
  .tf-row {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    border: 1px solid var(--line); border-radius: 9px; padding: 8px 11px; font-size: 12.8px; background: rgba(15,23,42,0.55);
  }
  .tf-btns { display: flex; gap: 6px; flex-shrink: 0; }
  .short-row { display: flex; gap: 8px; align-items: center; }
  .short-input {
    flex: 1; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line);
    background: #0B1220; color: #FFFFFF; font-size: 14px; font-family: ui-monospace, monospace;
  }
  .feedback-box {
    border-radius: 10px; padding: 8px 12px; font-size: 12.8px; line-height: 1.42;
    border: 1px solid var(--line); background: rgba(30,41,59,0.65); color: #E2E8F0;
  }
  .feedback-box.ok { border-color: #10B981; background: rgba(16,185,129,0.16); color: #D1FAE5; }
  .feedback-box.hint { border-color: #F59E0B; background: rgba(245,158,11,0.14); color: #FEF3C7; }
  .sol-step {
    border-left: 3px solid #38BDF8; padding: 6px 10px; background: rgba(56,189,248,0.1);
    border-radius: 0 8px 8px 0; font-size: 12.8px; color: #E0F2FE; margin-top: 6px;
  }

  .cliffhanger {
    padding: 8px 14px; border-radius: 10px; border: 1px dashed rgba(251,191,36,0.45);
    background: rgba(251,191,36,0.08); font-size: 12.8px; color: #FDE68A; font-weight: 600;
  }
  .bottombar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 9px 16px; border-top: 1px solid var(--line); background: rgba(2, 6, 23, 0.8);
    font-size: 12px;
  }
  .teams { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .team-chip {
    display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--line);
    border-radius: 999px; padding: 3px 9px; background: rgba(30,41,59,0.75); font-size: 11px;
  }
  .team-chip button {
    border: none; background: rgba(255,255,255,0.12); color: #fff; border-radius: 50%;
    width: 17px; height: 17px; cursor: pointer; font-weight: 800; line-height: 1; padding: 0;
  }
  .team-score { font-family: ui-monospace, monospace; font-weight: 800; color: var(--accent); min-width: 18px; text-align: center; }

  .modal-backdrop {
    position: absolute; inset: 0; background: rgba(2,6,23,0.82); backdrop-filter: blur(6px);
    display: none; align-items: center; justify-content: center; padding: 20px; z-index: 40;
  }
  .modal-backdrop.open { display: flex; }
  .modal-card {
    width: 100%; max-width: 780px; max-height: 82%; overflow-y: auto;
    background: #0F172A; border: 1px solid var(--line); border-radius: 16px; padding: 20px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.65);
  }
  .scene-list-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px; margin-top: 12px; }
  .scene-jump {
    text-align: left; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--line);
    background: rgba(30,41,59,0.6); color: #E2E8F0; cursor: pointer; font-size: 12px;
  }
  .scene-jump.current { border-color: var(--accent); background: var(--accent-soft); }
  table.rubric { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12.5px; }
  table.rubric th, table.rubric td { border: 1px solid var(--line); padding: 7px 10px; text-align: left; }
  table.rubric th { background: rgba(30,41,59,0.9); color: var(--accent); }
  @media (max-width: 900px) {
    .scene-grid.split { grid-template-columns: 1fr; }
    .stage-shell { aspect-ratio: auto; height: calc(100vh - 20px); }
    .q-options { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="viewport">
  <div class="stage-shell">
    <header class="topbar">
      <div class="brand">
        <span class="genre-badge">${escapeHtml(palette.tag)}</span>
        <span class="film-title">${safeTitle} · Toán ${safeGrade} (${safeTextbook} · ${safeDuration}p)</span>
      </div>
      <div class="controls">
        <span id="timerPill" class="timer-pill" title="Bấm để chạy/tạm dừng đồng hồ">01:00</span>
        <button class="btn" id="btnTimer30" type="button">30s</button>
        <button class="btn" id="btnTimer60" type="button">60s</button>
        <button class="btn" id="btnSound" type="button">🔊 Âm</button>
        <button class="btn" id="btnNotes" type="button">Lời dẫn</button>
        <button class="btn" id="btnFx" type="button">Bỏ qua hiệu ứng</button>
        <button class="btn" id="btnInfo" type="button">YCCĐ &amp; Chấm</button>
        <button class="btn" id="btnMap" type="button">Cảnh</button>
      </div>
    </header>
    <div class="progress-track"><div class="progress-fill" id="progressFill" style="width:0%"></div></div>
    <main class="scene-body" id="sceneBody"></main>
    <footer class="bottombar">
      <div class="teams" id="teamBar"></div>
      <div class="controls">
        <button class="btn" id="btnPrev" type="button">← Cảnh trước</button>
        <span id="counterText" style="font-family:ui-monospace,monospace;font-weight:700;color:#CBD5E1;min-width:62px;text-align:center;">1 / 1</span>
        <button class="btn btn-accent" id="btnNext" type="button">Cảnh tiếp →</button>
      </div>
    </footer>

    <div class="modal-backdrop" id="modalBackdrop">
      <div class="modal-card" id="modalCard"></div>
    </div>
  </div>
</div>

<script id="movieData" type="application/json">${safePayload}</script>
<script>
(function() {
  const MOVIE = JSON.parse(document.getElementById('movieData').textContent);
  const scenes = Array.isArray(MOVIE.scenes) && MOVIE.scenes.length ? MOVIE.scenes : [];
  let idx = 0;
  let soundOn = true;
  let fxOff = false;
  let revealedSteps = 0;
  let simRaf = 0;
  let timerSec = 60;
  let timerRunning = false;
  let timerHandle = 0;
  const teamScores = [0, 0, 0, 0];
  const badgesEarned = new Set();

  // Web Audio Synthesizer (zero external audio files)
  let audioCtx = null;
  function playTone(kind) {
    if (!soundOn) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const now = audioCtx.currentTime;
      const playNote = (freq, dur, delay, type, gainVal) => {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, now + delay);
        g.gain.setValueAtTime(0.0001, now + delay);
        g.gain.exponentialRampToValueAtTime(gainVal || 0.08, now + delay + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
        osc.connect(g); g.connect(audioCtx.destination);
        osc.start(now + delay); osc.stop(now + delay + dur + 0.02);
      };
      if (kind === 'next') { playNote(330, 0.12, 0, 'triangle', 0.045); playNote(495, 0.14, 0.05, 'triangle', 0.04); }
      else if (kind === 'correct') { playNote(523.25, 0.18, 0, 'sine', 0.09); playNote(659.25, 0.18, 0.09, 'sine', 0.09); playNote(783.99, 0.28, 0.18, 'triangle', 0.1); }
      else if (kind === 'hint') { playNote(290, 0.18, 0, 'triangle', 0.06); playNote(250, 0.22, 0.12, 'triangle', 0.05); }
      else if (kind === 'twist') { playNote(220, 0.25, 0, 'sawtooth', 0.045); playNote(311, 0.32, 0.14, 'triangle', 0.07); }
      else if (kind === 'tick') { playNote(880, 0.05, 0, 'sine', 0.03); }
      else if (kind === 'alarm') { playNote(740, 0.18, 0, 'square', 0.05); playNote(740, 0.18, 0.22, 'square', 0.05); }
    } catch (e) {}
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function evalExpr(expr, x) {
    try {
      let cleaned = String(expr || 'x^2')
        .replace(/\\s+/g, '')
        .replace(/(\\d)([a-zA-Z(])/g, '$1*$2')
        .replace(/\\^/g, '**')
        .replace(/\\bpi\\b/gi, 'Math.PI')
        .replace(/\\bsin\\(/gi, 'Math.sin(')
        .replace(/\\bcos\\(/gi, 'Math.cos(')
        .replace(/\\btan\\(/gi, 'Math.tan(')
        .replace(/\\bsqrt\\(/gi, 'Math.sqrt(')
        .replace(/\\babs\\(/gi, 'Math.abs(')
        .replace(/\\bexp\\(/gi, 'Math.exp(')
        .replace(/\\bln\\(/gi, 'Math.log(')
        .replace(/\\blog\\(/gi, 'Math.log10(');
      if (/[^0-9xX+\\-*/().,MathsincotaqrblexpPI ]/.test(cleaned)) return NaN;
      const fn = new Function('x', 'return (' + cleaned + ');');
      const v = fn(x);
      return Number.isFinite(v) ? v : NaN;
    } catch (e) { return NaN; }
  }

  function fmt(v, d = 2) {
    if (!Number.isFinite(v)) return '—';
    return (Math.abs(v) < 1e-8 ? 0 : v).toFixed(d).replace(/\\.00$/, '');
  }

  function typeset(el) {
    if (window.MathJax && window.MathJax.typesetPromise) {
      window.MathJax.typesetPromise([el]).catch(() => {});
    }
  }

  function updateTeams() {
    const bar = document.getElementById('teamBar');
    bar.innerHTML = teamScores.map((sc, i) =>
      '<span class="team-chip"><span>Đội ' + (i+1) + '</span>' +
      '<button data-team="' + i + '" data-delta="-1" type="button">−</button>' +
      '<span class="team-score">' + sc + '</span>' +
      '<button data-team="' + i + '" data-delta="1" type="button">+</button></span>'
    ).join('') + (badgesEarned.size ? '<span class="badge-tag">🏅 ' + badgesEarned.size + ' huy hiệu</span>' : '');
    bar.querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        const ti = Number(b.dataset.team);
        const dl = Number(b.dataset.delta);
        teamScores[ti] = Math.max(0, teamScores[ti] + dl);
        if (dl > 0) playTone('correct');
        updateTeams();
      };
    });
  }

  function updateTimerUI() {
    const pill = document.getElementById('timerPill');
    const mm = String(Math.floor(timerSec / 60)).padStart(2, '0');
    const ss = String(timerSec % 60).padStart(2, '0');
    pill.textContent = mm + ':' + ss;
    pill.classList.toggle('urgent', timerSec > 0 && timerSec <= 10);
  }
  function setTimer(sec) {
    clearInterval(timerHandle); timerRunning = false; timerSec = sec; updateTimerUI();
  }
  function toggleTimer() {
    if (timerRunning) { clearInterval(timerHandle); timerRunning = false; return; }
    if (timerSec <= 0) timerSec = 60;
    timerRunning = true;
    timerHandle = setInterval(() => {
      timerSec = Math.max(0, timerSec - 1);
      updateTimerUI();
      if (timerSec > 0 && timerSec <= 5) playTone('tick');
      if (timerSec === 0) { clearInterval(timerHandle); timerRunning = false; playTone('alarm'); }
    }, 1000);
  }

  function mountCoordinateGraph(container, spec) {
    const xMin = Array.isArray(spec.xRange) ? spec.xRange[0] : 0;
    const xMax = Array.isArray(spec.xRange) && spec.xRange[1] > xMin ? spec.xRange[1] : 20;
    const yMin = Array.isArray(spec.yRange) ? spec.yRange[0] : -2;
    const yMax = Array.isArray(spec.yRange) && spec.yRange[1] > yMin ? spec.yRange[1] : 10;
    const expr = (spec.curves && spec.curves[0] && spec.curves[0].expr) || '-0.05*x^2 + x + 1.5';
    const isBall = /bóng|quỹ đạo|ném|vòi|nước|bay|chiều cao|độ cao/i.test(spec.caption || '');

    let pA = 1, pH = 0, pK = 0;
    let x0 = xMin + (xMax - xMin) * 0.12;
    let playing = false;
    let showTan = !isBall;

    container.innerHTML =
      '<div class="sim-caption">' + esc(spec.caption || 'Mô phỏng đồ thị động') + '</div>' +
      '<canvas class="sim-canvas" width="760" height="320"></canvas>' +
      '<div class="sim-toolbar">' +
      '  <button class="btn btn-accent" data-act="play" type="button">▶ Chạy mô phỏng</button>' +
      '  <button class="btn" data-act="peak" type="button">★ Tới cực đại</button>' +
      '  <button class="btn" data-act="tan" type="button">Tiếp tuyến</button>' +
      '  <button class="btn" data-act="reset" type="button">↺ Đặt lại</button>' +
      '  <span class="readout" data-act="read"></span>' +
      '</div>' +
      '<div class="sim-sliders">' +
      '  <label>Hệ số a: <strong data-lbl="a">1</strong><input data-sld="a" type="range" min="-2" max="2.5" step="0.1" value="1"></label>' +
      '  <label>Dịch dọc k: <strong data-lbl="k">0</strong><input data-sld="k" type="range" min="-3" max="3" step="0.2" value="0"></label>' +
      '  <label>Vị trí x₀: <strong data-lbl="x">' + fmt(x0, 1) + '</strong><input data-sld="x" type="range" min="' + xMin + '" max="' + xMax + '" step="' + ((xMax - xMin)/120).toFixed(3) + '" value="' + x0 + '"></label>' +
      '</div>';

    const canvas = container.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const readEl = container.querySelector('[data-act="read"]');
    const playBtn = container.querySelector('[data-act="play"]');
    const xSlider = container.querySelector('[data-sld="x"]');

    const f = x => { const b = evalExpr(expr, x - pH); return Number.isFinite(b) ? pA * b + pK : NaN; };

    function findPeak() {
      let bestX = xMin, bestY = -Infinity;
      for (let i = 0; i <= 200; i++) {
        const xv = xMin + (i / 200) * (xMax - xMin);
        const yv = f(xv);
        if (Number.isFinite(yv) && yv > bestY) { bestY = yv; bestX = xv; }
      }
      return { x: bestX, y: bestY };
    }

    function draw() {
      const W = canvas.width, H = canvas.height;
      ctx.fillStyle = '#060C1A'; ctx.fillRect(0, 0, W, H);
      const padL = 46, padR = 22, padT = 24, padB = 34;
      const pw = W - padL - padR, ph = H - padT - padB;
      const toX = x => padL + ((x - xMin) / (xMax - xMin)) * pw;
      const toY = y => padT + ((yMax - y) / (yMax - yMin)) * ph;

      // Grid
      const xs = Math.max(1, Math.round((xMax - xMin) / 10));
      const ys = Math.max(1, Math.round((yMax - yMin) / 7));
      ctx.strokeStyle = 'rgba(148,163,184,0.14)'; ctx.lineWidth = 1;
      for (let gx = Math.ceil(xMin/xs)*xs; gx <= xMax; gx += xs) { ctx.beginPath(); ctx.moveTo(toX(gx), padT); ctx.lineTo(toX(gx), padT+ph); ctx.stroke(); }
      for (let gy = Math.ceil(yMin/ys)*ys; gy <= yMax; gy += ys) { ctx.beginPath(); ctx.moveTo(padL, toY(gy)); ctx.lineTo(padL+pw, toY(gy)); ctx.stroke(); }

      const ox = Math.min(Math.max(toX(0), padL), padL+pw);
      const oy = Math.min(Math.max(toY(0), padT), padT+ph);
      if (yMin <= 0 && yMax >= 0) {
        ctx.fillStyle = 'rgba(16,185,129,0.09)';
        ctx.fillRect(padL, oy, pw, padT+ph-oy);
      }
      ctx.strokeStyle = '#94A3B8'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(padL, oy); ctx.lineTo(padL+pw, oy); ctx.moveTo(ox, padT+ph); ctx.lineTo(ox, padT); ctx.stroke();

      ctx.fillStyle = '#94A3B8'; ctx.font = '600 11px ui-monospace, monospace'; ctx.textAlign = 'center';
      for (let gx = Math.ceil(xMin/xs)*xs; gx <= xMax; gx += xs) { if (gx !== 0) ctx.fillText(String(gx), toX(gx), Math.min(oy+16, H-8)); }
      ctx.textAlign = 'right';
      for (let gy = Math.ceil(yMin/ys)*ys; gy <= yMax; gy += ys) { if (gy !== 0) ctx.fillText(String(gy), Math.max(ox-6, 36), toY(gy)+4); }

      // Full curve (dashed faint)
      ctx.save(); ctx.beginPath(); ctx.rect(padL, padT, pw, ph); ctx.clip();
      ctx.strokeStyle = 'rgba(56,189,248,0.5)'; ctx.lineWidth = 2; ctx.setLineDash([6,5]);
      ctx.beginPath(); let st = false;
      for (let i = 0; i <= 260; i++) {
        const xv = xMin + (i/260)*(xMax-xMin); const yv = f(xv);
        if (!Number.isFinite(yv)) { st = false; continue; }
        if (!st) { ctx.moveTo(toX(xv), toY(yv)); st = true; } else ctx.lineTo(toX(xv), toY(yv));
      }
      ctx.stroke(); ctx.setLineDash([]);

      // Active glowing trail up to x0
      ctx.strokeStyle = '#FBBF24'; ctx.lineWidth = 3.6;
      ctx.beginPath(); st = false;
      for (let i = 0; i <= 160; i++) {
        const xv = xMin + (i/160)*Math.max(0, x0-xMin); const yv = f(xv);
        if (!Number.isFinite(yv)) { st = false; continue; }
        if (!st) { ctx.moveTo(toX(xv), toY(yv)); st = true; } else ctx.lineTo(toX(xv), toY(yv));
      }
      ctx.stroke();

      // Peak guide
      const pk = findPeak();
      if (pk.x > xMin + (xMax-xMin)*0.03 && pk.x < xMax - (xMax-xMin)*0.03) {
        const px = toX(pk.x), py = toY(pk.y);
        ctx.strokeStyle = '#10B981'; ctx.lineWidth = 1.6; ctx.setLineDash([5,4]);
        ctx.beginPath(); ctx.moveTo(px, oy); ctx.lineTo(px, py); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = '#10B981'; ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI*2); ctx.fill();
        ctx.fillStyle = '#6EE7B7'; ctx.font = '700 12px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('Đỉnh (' + fmt(pk.x, 1) + '; ' + fmt(pk.y, 2) + ')', px, Math.max(padT+14, py-11));
      }

      // Moving ball / point
      const y0 = f(x0);
      const eps = 1e-4;
      const slope = (f(x0+eps) - f(x0-eps)) / (2*eps);
      if (Number.isFinite(y0)) {
        const mx = toX(x0), my = toY(y0);
        if (showTan && Number.isFinite(slope)) {
          const dx = (xMax - xMin) * 0.26;
          ctx.strokeStyle = '#FB923C'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(toX(x0-dx), toY(y0-slope*dx)); ctx.lineTo(toX(x0+dx), toY(y0+slope*dx)); ctx.stroke();
        }
        ctx.fillStyle = 'rgba(251,191,36,0.28)'; ctx.beginPath(); ctx.arc(mx, my, 15, 0, Math.PI*2); ctx.fill();
        const grad = ctx.createRadialGradient(mx-3, my-3, 1.5, mx, my, 9);
        grad.addColorStop(0, '#FEF08A'); grad.addColorStop(1, isBall ? '#EA580C' : '#38BDF8');
        ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(mx, my, 9, 0, Math.PI*2); ctx.fill();
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; ctx.stroke();
      }
      ctx.restore();
      const phase = !Number.isFinite(slope) ? '' : Math.abs(x0 - pk.x) < (xMax-xMin)*0.025 ? ' · ĐẠT CỰC ĐẠI!' : slope > 0 ? ' · Tăng ↑' : ' · Giảm ↓';
      readEl.textContent = 'x=' + fmt(x0,1) + ' | y=' + fmt(y0,2) + phase;
    }

    function loop() {
      if (!playing) return;
      const span = xMax - xMin;
      x0 += span * 0.0085;
      if (x0 > xMax) x0 = xMin;
      xSlider.value = String(x0);
      container.querySelector('[data-lbl="x"]').textContent = fmt(x0, 1);
      draw();
      simRaf = requestAnimationFrame(loop);
    }

    playBtn.onclick = () => {
      playing = !playing;
      playBtn.textContent = playing ? '⏸ Tạm dừng' : '▶ Chạy mô phỏng';
      if (playing) loop(); else cancelAnimationFrame(simRaf);
    };
    container.querySelector('[data-act="peak"]').onclick = () => {
      playing = false; cancelAnimationFrame(simRaf); playBtn.textContent = '▶ Chạy mô phỏng';
      const pk = findPeak(); x0 = pk.x; xSlider.value = String(x0);
      container.querySelector('[data-lbl="x"]').textContent = fmt(x0, 1);
      playTone('correct'); draw();
    };
    container.querySelector('[data-act="tan"]').onclick = () => { showTan = !showTan; draw(); };
    container.querySelector('[data-act="reset"]').onclick = () => {
      playing = false; cancelAnimationFrame(simRaf); playBtn.textContent = '▶ Chạy mô phỏng';
      pA = 1; pH = 0; pK = 0; x0 = xMin + (xMax - xMin)*0.12;
      container.querySelector('[data-sld="a"]').value = '1'; container.querySelector('[data-lbl="a"]').textContent = '1';
      container.querySelector('[data-sld="k"]').value = '0'; container.querySelector('[data-lbl="k"]').textContent = '0';
      xSlider.value = String(x0); container.querySelector('[data-lbl="x"]').textContent = fmt(x0, 1);
      draw();
    };
    container.querySelector('[data-sld="a"]').oninput = e => { pA = Number(e.target.value); container.querySelector('[data-lbl="a"]').textContent = fmt(pA,1); draw(); };
    container.querySelector('[data-sld="k"]').oninput = e => { pK = Number(e.target.value); container.querySelector('[data-lbl="k"]').textContent = fmt(pK,1); draw(); };
    xSlider.oninput = e => { x0 = Number(e.target.value); container.querySelector('[data-lbl="x"]').textContent = fmt(x0,1); draw(); };
    draw();
  }

  function mountGeometry3D(container, spec) {
    let yaw = 0.65, pitch = 0.42, autoRot = true, sliceZ = 0.5;
    container.innerHTML =
      '<div class="sim-caption">' + esc(spec.caption || 'Kéo chuột để xoay mô hình 3D 360°') + '</div>' +
      '<canvas class="sim-canvas" width="760" height="320"></canvas>' +
      '<div class="sim-toolbar">' +
      '  <button class="btn btn-accent" data-act="rot" type="button">⏸ Dừng xoay</button>' +
      '  <span style="font-size:11px;color:#94A3B8;">Kéo chuột xoay 3D · Thiết diện:</span>' +
      '  <input data-sld="z" type="range" min="0.1" max="0.9" step="0.02" value="0.5" style="width:120px;accent-color:var(--accent);">' +
      '</div>';
    const canvas = container.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const rotBtn = container.querySelector('[data-act="rot"]');
    const zSld = container.querySelector('[data-sld="z"]');
    const rawPts = Array.isArray(spec.points) && spec.points.length >= 4 ? spec.points : [
      { label: 'S', x: 0, y: 2.2, z: 0 },
      { label: 'A', x: -1.4, y: -0.9, z: -1.2 },
      { label: 'B', x: 1.4, y: -0.9, z: -1.2 },
      { label: 'C', x: 1.4, y: -0.9, z: 1.2 },
      { label: 'D', x: -1.4, y: -0.9, z: 1.2 },
    ];
    const pts = rawPts.map(p => ({ label: p.label, x: Number(p.x)||0, y: Number(p.y)||0, z: Number(p.z)||0 }));
    const ptMap = new Map(pts.map(p => [p.label, p]));
    const segs = Array.isArray(spec.segments) && spec.segments.length ? spec.segments : [
      { from:'S',to:'A' },{ from:'S',to:'B' },{ from:'S',to:'C' },{ from:'S',to:'D' },
      { from:'A',to:'B',dashed:true },{ from:'B',to:'C' },{ from:'C',to:'D' },{ from:'D',to:'A',dashed:true }
    ];

    function proj(p) {
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const x1 = p.x * cy - p.z * sy;
      const z1 = p.x * sy + p.z * cy;
      const y2 = p.y * cp - z1 * sp;
      const z2 = p.y * sp + z1 * cp;
      const scale = 290 / (5.5 + z2);
      return { x: canvas.width/2 + x1 * scale, y: canvas.height/2 - y2 * scale, z: z2 };
    }

    function draw() {
      ctx.fillStyle = '#060C1A'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      // Cross-section hint ring at sliceZ
      const apex = ptMap.get('S') || pts[0];
      const base = pts.filter(p => p !== apex);
      if (base.length >= 3) {
        const sPts = base.map(b => proj({
          x: b.x + (apex.x - b.x)*sliceZ,
          y: b.y + (apex.y - b.y)*sliceZ,
          z: b.z + (apex.z - b.z)*sliceZ
        }));
        ctx.fillStyle = 'rgba(16,185,129,0.22)'; ctx.strokeStyle = '#34D399'; ctx.lineWidth = 1.8;
        ctx.beginPath(); sPts.forEach((sp, i) => i ? ctx.lineTo(sp.x, sp.y) : ctx.moveTo(sp.x, sp.y)); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      segs.forEach(s => {
        const a = ptMap.get(s.from), b = ptMap.get(s.to);
        if (!a || !b) return;
        const pa = proj(a), pb = proj(b);
        ctx.save(); ctx.strokeStyle = s.color || (s.dashed ? 'rgba(148,163,184,0.65)' : '#38BDF8');
        ctx.lineWidth = s.dashed ? 1.6 : 2.5;
        if (s.dashed) ctx.setLineDash([6,5]);
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
        ctx.restore();
      });
      pts.forEach(p => {
        const pp = proj(p);
        ctx.fillStyle = '#FBBF24'; ctx.beginPath(); ctx.arc(pp.x, pp.y, 4.5, 0, Math.PI*2); ctx.fill();
        ctx.fillStyle = '#FFFFFF'; ctx.font = '700 13px sans-serif'; ctx.fillText(p.label, pp.x + 8, pp.y - 6);
      });
    }

    let dragging = false, lx = 0, ly = 0;
    canvas.onpointerdown = e => { dragging = true; autoRot = false; rotBtn.textContent = '▶ Tự xoay'; lx = e.clientX; ly = e.clientY; };
    window.addEventListener('pointermove', e => {
      if (!dragging) return;
      yaw += (e.clientX - lx)*0.012; pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - ly)*0.012));
      lx = e.clientX; ly = e.clientY; draw();
    });
    window.addEventListener('pointerup', () => { dragging = false; });
    rotBtn.onclick = () => { autoRot = !autoRot; rotBtn.textContent = autoRot ? '⏸ Dừng xoay' : '▶ Tự xoay'; if (autoRot) spin(); };
    zSld.oninput = e => { sliceZ = Number(e.target.value); draw(); };
    function spin() { if (!autoRot) return; yaw += 0.012; draw(); simRaf = requestAnimationFrame(spin); }
    spin();
  }

  function mountVisual(container, spec) {
    cancelAnimationFrame(simRaf);
    if (spec.kind === 'coordinate_graph') return mountCoordinateGraph(container, spec);
    if (spec.kind === 'geometry_3d') return mountGeometry3D(container, spec);
    if (spec.kind === 'number_line') {
      const marks = Array.isArray(spec.marks) && spec.marks.length ? spec.marks : ['-1', '2'];
      const signs = Array.isArray(spec.signs) && spec.signs.length ? spec.signs : ['+', '-', '+'];
      container.innerHTML =
        '<div class="sim-caption">' + esc(spec.caption || 'Trục số xét dấu') + '</div>' +
        '<div style="display:flex;align-items:center;justify-content:space-around;padding:24px 10px;border:1px solid var(--line);border-radius:10px;background:#060C1A;">' +
        signs.map((sg, i) => '<span style="font-size:24px;font-weight:900;color:' + (sg === '+' ? '#34D399' : '#FB7185') + ';">' + esc(sg) + '</span>' + (i < marks.length ? '<span style="border-left:2px solid #FBBF24;padding:8px 10px;font-family:ui-monospace,monospace;font-weight:800;">' + esc(marks[i]) + '</span>' : '')).join('') +
        '</div>';
      return;
    }
    const steps = Array.isArray(spec.steps) && spec.steps.length ? spec.steps : ['Quan sát hiện tượng', 'Đặt ẩn & mô hình hóa', 'Tính toán & kiểm chứng', 'Giải mã bí ẩn'];
    let cur = 0;
    const renderSteps = () => {
      container.innerHTML = '<div class="sim-caption">' + esc(spec.caption || 'Bấm từng bước để khám phá') + '</div>' +
        steps.map((st, i) => '<div class="step-card ' + (i === cur ? 'active' : '') + '" data-st="' + i + '"><span class="step-num">' + (i+1) + '</span><div>' + esc(st) + '</div></div>').join('');
      container.querySelectorAll('[data-st]').forEach(el => {
        el.onclick = () => { cur = Number(el.dataset.st); playTone('next'); renderSteps(); typeset(container); };
      });
    };
    renderSteps();
  }

  function renderQuestion(container, q, scene) {
    let html = '<div style="font-size:11px;font-weight:800;color:var(--accent);text-transform:uppercase;">' +
      'THỬ THÁCH · ' + (q.format === 'true_false' ? 'Đúng / Sai (4 ý)' : q.format === 'short_answer' ? 'Trả lời ngắn' : 'Trắc nghiệm 4 phương án') +
      (q.difficulty ? ' · ' + esc(q.difficulty) : '') + '</div>' +
      '<div style="font-size:14.5px;font-weight:700;color:#fff;line-height:1.45;">' + esc(q.prompt) + '</div>';

    if (q.format === 'mcq' && Array.isArray(q.options)) {
      html += '<div class="q-options">' + q.options.map((o, i) =>
        '<button class="q-opt" data-opt="' + i + '" type="button"><strong>' + String.fromCharCode(65+i) + '.</strong> ' + esc(o) + '</button>'
      ).join('') + '</div>';
    } else if (q.format === 'true_false' && Array.isArray(q.statements)) {
      html += '<div style="display:flex;flex-direction:column;gap:6px;">' + q.statements.map((st, i) =>
        '<div class="tf-row"><span><strong>' + String.fromCharCode(97+i) + ')</strong> ' + esc(st.text) + '</span>' +
        '<span class="tf-btns"><button class="btn" data-tf="' + i + '" data-val="true" type="button">Đúng</button><button class="btn" data-tf="' + i + '" data-val="false" type="button">Sai</button></span></div>'
      ).join('') + '</div>';
    } else if (q.format === 'short_answer') {
      html += '<div class="short-row"><input class="short-input" id="shortAnsInput" placeholder="Nhập đáp số của đội..." />' +
        '<button class="btn btn-accent" id="shortAnsCheck" type="button">Kiểm tra</button></div>';
    }

    html += '<div id="qFeedback"></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">' +
      '  <button class="btn" id="btnNextSol" type="button">👁 Hiện bước lời giải (' + revealedSteps + '/' + ((q.solutionSteps||[]).length) + ')</button>' +
      '</div><div id="solArea"></div>';
    container.innerHTML = html;

    const fb = container.querySelector('#qFeedback');
    const showFb = (ok, msg) => {
      fb.innerHTML = '<div class="feedback-box ' + (ok ? 'ok' : 'hint') + '">' + msg + '</div>';
      playTone(ok ? 'correct' : 'hint');
      if (ok && scene.badgeReward) { badgesEarned.add(scene.badgeReward); updateTeams(); }
      typeset(fb);
    };

    container.querySelectorAll('[data-opt]').forEach(btn => {
      btn.onclick = () => {
        const pick = Number(btn.dataset.opt);
        const ok = pick === Number(q.correctIndex);
        container.querySelectorAll('[data-opt]').forEach(b => b.classList.remove('correct','wrong'));
        btn.classList.add(ok ? 'correct' : 'wrong');
        showFb(ok, ok
          ? '🎉 Chính xác! Tuyệt vời — đội trả lời đúng được cộng ' + (q.points || 10) + ' điểm!'
          : '💡 Gợi ý nhỏ để thử lại nhé: ' + esc(q.encouragingHint || 'Em hãy kiểm tra lại điều kiện và công thức chính ở bước trước rồi chọn lại!'));
      };
    });

    container.querySelectorAll('[data-tf]').forEach(btn => {
      btn.onclick = () => {
        const si = Number(btn.dataset.tf);
        const pick = btn.dataset.val === 'true';
        const truth = Boolean(q.statements[si] && q.statements[si].isTrue);
        btn.classList.toggle('btn-on', pick === truth);
        showFb(pick === truth, pick === truth
          ? '✅ Đúng rồi! Ý ' + String.fromCharCode(97+si) + ') đã được mở khóa chính xác.'
          : '🧭 Ý ' + String.fromCharCode(97+si) + ') chưa khớp — cùng kiểm tra lại lập luận với cả lớp nhé!');
      };
    });

    const saBtn = container.querySelector('#shortAnsCheck');
    if (saBtn) {
      saBtn.onclick = () => {
        const raw = (container.querySelector('#shortAnsInput').value || '').trim().replace(',', '.');
        const expected = String(q.shortAnswer || '').trim().replace(',', '.');
        const ok = raw !== '' && (raw.toLowerCase() === expected.toLowerCase() || (Number.isFinite(Number(raw)) && Number.isFinite(Number(expected)) && Math.abs(Number(raw) - Number(expected)) < 0.02));
        showFb(ok, ok
          ? '🎯 Chuẩn xác! Đáp số ' + esc(expected) + ' đã mở khóa cảnh tiếp theo!'
          : '💡 Chưa khớp lắm (' + esc(raw || 'chưa nhập') + '). ' + esc(q.encouragingHint || 'Thầy/cô cùng bấm "Hiện bước lời giải" để kiểm tra lại nhé!'));
      };
    }

    const solBtn = container.querySelector('#btnNextSol');
    const solArea = container.querySelector('#solArea');
    const drawSols = () => {
      const steps = q.solutionSteps || [];
      solBtn.textContent = revealedSteps >= steps.length
        ? 'Đã hiện đủ lời giải (' + steps.length + '/' + steps.length + ')'
        : '👁 Hiện bước lời giải (' + revealedSteps + '/' + steps.length + ')';
      solArea.innerHTML = steps.slice(0, revealedSteps).map((s, i) => '<div class="sol-step"><strong>Bước ' + (i+1) + ':</strong> ' + esc(s) + '</div>').join('');
      typeset(solArea);
    };
    solBtn.onclick = () => {
      const steps = q.solutionSteps || [];
      if (revealedSteps < steps.length) { revealedSteps += 1; playTone('next'); drawSols(); }
    };
    drawSols();
  }

  function renderScene() {
    if (!scenes.length) return;
    cancelAnimationFrame(simRaf);
    revealedSteps = 0;
    const sc = scenes[idx];
    const body = document.getElementById('sceneBody');
    if (!fxOff) body.classList.add('anim-out');
    setTimeout(() => {
      const hasRight = Boolean(sc.visualSpec || sc.question);
      body.innerHTML =
        '<div class="scene-meta">' +
        '  <span class="act-tag">' + esc(sc.activity || 'Hoạt động') + '</span>' +
        '  <span class="time-chip">Cảnh ' + sc.sceneNumber + '/' + scenes.length + (sc.timeRange ? ' · ' + esc(sc.timeRange) : '') + '</span>' +
        (sc.isPlotTwist ? '<span class="twist-tag">⚡ CÚ LẬT BẤT NGỜ: ' + esc(sc.twistLabel || 'Bẫy sai lầm phổ biến!') + '</span>' : '') +
        (sc.badgeReward ? '<span class="badge-tag">🏅 Huy hiệu: ' + esc(sc.badgeReward) + '</span>' : '') +
        '</div>' +
        '<h1 class="scene-title">' + esc(sc.title) + '</h1>' +
        '<div class="scene-grid ' + (hasRight ? 'split' : '') + '">' +
        '  <div class="panel">' +
        '    <ul class="lines">' + (sc.lines || []).slice(0, 6).map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>' +
        (sc.mathKey ? '<div class="math-key">' + esc(sc.mathKey) + '</div>' : '') +
        (sc.studentAction ? '<div class="action-box"><strong>🎬 Việc học sinh làm:</strong> ' + esc(sc.studentAction) + '</div>' : '') +
        (sc.teacherNarration ? '<div class="narration-box"><strong>Lời dẫn GV:</strong> ' + esc(sc.teacherNarration) + '</div>' : '') +
        '  </div>' +
        (hasRight ? '<div class="panel sim-panel" id="rightSlot"></div>' : '') +
        '</div>' +
        (sc.cliffhanger ? '<div class="cliffhanger">⏭ Câu hỏi bỏ lửng: ' + esc(sc.cliffhanger) + '</div>' : '');

      if (hasRight) {
        const slot = document.getElementById('rightSlot');
        if (sc.question) renderQuestion(slot, sc.question, sc);
        else if (sc.visualSpec) mountVisual(slot, sc.visualSpec);
      }

      document.getElementById('counterText').textContent = (idx + 1) + ' / ' + scenes.length;
      document.getElementById('progressFill').style.width = (((idx + 1) / scenes.length) * 100).toFixed(1) + '%';
      document.getElementById('btnPrev').disabled = idx === 0;
      document.getElementById('btnNext').disabled = idx >= scenes.length - 1;
      if (sc.isPlotTwist) playTone('twist'); else playTone('next');
      body.classList.remove('anim-out');
      typeset(body);
    }, fxOff ? 0 : 120);
  }

  function openModal(html) {
    const bd = document.getElementById('modalBackdrop');
    document.getElementById('modalCard').innerHTML = html +
      '<div style="margin-top:16px;text-align:right;"><button class="btn btn-accent" id="closeModalBtn" type="button">Đóng</button></div>';
    bd.classList.add('open');
    document.getElementById('closeModalBtn').onclick = () => bd.classList.remove('open');
    typeset(document.getElementById('modalCard'));
  }

  document.getElementById('btnPrev').onclick = () => { if (idx > 0) { idx--; renderScene(); } };
  document.getElementById('btnNext').onclick = () => { if (idx < scenes.length - 1) { idx++; renderScene(); } };
  document.getElementById('timerPill').onclick = toggleTimer;
  document.getElementById('btnTimer30').onclick = () => setTimer(30);
  document.getElementById('btnTimer60').onclick = () => setTimer(60);
  document.getElementById('btnSound').onclick = e => { soundOn = !soundOn; e.target.textContent = soundOn ? '🔊 Âm' : '🔇 Tắt'; };
  document.getElementById('btnNotes').onclick = e => { document.body.classList.toggle('show-notes'); e.target.classList.toggle('btn-on'); };
  document.getElementById('btnFx').onclick = e => { fxOff = !fxOff; document.body.classList.toggle('no-fx', fxOff); e.target.classList.toggle('btn-on', fxOff); };
  document.getElementById('btnInfo').onclick = () => {
    openModal(
      '<h2 style="margin:0 0 8px;color:var(--accent);">Yêu cầu cần đạt, Năng lực &amp; Tự chấm chất lượng</h2>' +
      (MOVIE.fictionalNote ? '<p style="font-size:12px;color:#FDE68A;"><strong>Lưu ý hư cấu:</strong> ' + esc(MOVIE.fictionalNote) + '</p>' : '') +
      '<h3 style="margin:10px 0 4px;font-size:14px;">1. Yêu cầu cần đạt</h3><ul>' + (MOVIE.requirements||[]).map(r => '<li style="font-size:13px;margin:3px 0;">' + esc(r) + '</li>').join('') + '</ul>' +
      '<h3 style="margin:10px 0 4px;font-size:14px;">2. Năng lực toán học</h3><ul>' + (MOVIE.competencies||[]).map(r => '<li style="font-size:13px;margin:3px 0;">' + esc(r) + '</li>').join('') + '</ul>' +
      '<h3 style="margin:12px 0 4px;font-size:14px;">3. Bảng tự chấm KTSBG (thang 10)</h3>' +
      '<table class="rubric"><thead><tr><th>Tiêu chí</th><th>Điểm</th><th>Ghi chú kiểm định</th></tr></thead><tbody>' +
      (MOVIE.selfScores||[]).map(s => '<tr><td>' + esc(s.label) + '</td><td style="font-weight:800;color:#34D399;">' + esc(s.score) + '/10</td><td>' + esc(s.note) + '</td></tr>').join('') +
      '</tbody></table>'
    );
  };
  document.getElementById('btnMap').onclick = () => {
    openModal(
      '<h2 style="margin:0 0 4px;color:var(--accent);">Chọn cảnh phim (' + scenes.length + ' cảnh)</h2>' +
      '<div class="scene-list-grid">' + scenes.map((s, i) =>
        '<button class="scene-jump ' + (i === idx ? 'current' : '') + '" data-jump="' + i + '" type="button">' +
        '<strong>Cảnh ' + s.sceneNumber + '</strong> · ' + esc(s.activity) + '<br/>' + esc(s.title) + '</button>'
      ).join('') + '</div>'
    );
    document.querySelectorAll('[data-jump]').forEach(b => {
      b.onclick = () => { idx = Number(b.dataset.jump); document.getElementById('modalBackdrop').classList.remove('open'); renderScene(); };
    });
  };
  document.getElementById('modalBackdrop').onclick = e => { if (e.target.id === 'modalBackdrop') e.target.classList.remove('open'); };

  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); if (idx < scenes.length - 1) { idx++; renderScene(); } }
    if (e.key === 'ArrowLeft') { e.preventDefault(); if (idx > 0) { idx--; renderScene(); } }
    if (e.key === 'Escape') document.getElementById('modalBackdrop').classList.remove('open');
  });

  updateTeams();
  updateTimerUI();
  renderScene();
})();
</script>
</body>
</html>`;
}

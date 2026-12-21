import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Eye, EyeOff, CircleDot, SlidersHorizontal } from 'lucide-react';
import { evalMathExpr } from '../lib/mathDiagramSvg.ts';
import { MathText } from './MathText.tsx';
import type { SlideItem, SlideVisualSpec } from '../types.ts';

interface InteractiveMathSimCanvasProps {
  spec: SlideVisualSpec;
  isDark?: boolean;
  isFullscreen?: boolean;
}

type Solid3DType =
  | 'pyramid_square'
  | 'pyramid_tri'
  | 'cube'
  | 'prism_tri'
  | 'cone'
  | 'cylinder';

const SOLID_LABELS: Record<Solid3DType, string> = {
  pyramid_square: 'Chóp S.ABCD',
  pyramid_tri: 'Chóp S.ABC',
  cube: 'Lập phương',
  prism_tri: 'Lăng trụ đứng',
  cone: 'Hình nón',
  cylinder: 'Hình trụ',
};

function inferInitialSolid(spec: SlideVisualSpec): Solid3DType {
  const txt = `${spec.caption || ''} ${(spec.points || []).map((p) => p.label).join(' ')}`.toLowerCase();
  if (/hình nón|khối nón|nón tròn/.test(txt)) return 'cone';
  if (/hình trụ|khối trụ|trụ tròn/.test(txt)) return 'cylinder';
  if (/lập phương|hình hộp|hộp chữ nhật/.test(txt)) return 'cube';
  if (/lăng trụ/.test(txt)) return 'prism_tri';
  if (/tứ diện|s\.abc\b/.test(txt) && !/abcd/.test(txt)) return 'pyramid_tri';
  return 'pyramid_square';
}

function hasTrigCurve(spec: SlideVisualSpec): boolean {
  return (spec.curves || []).some((c) => /sin|cos|tan|cot/i.test(c.expr || ''));
}

function isRealWorldMotionSpec(spec: SlideVisualSpec): boolean {
  const txt = `${spec.caption || ''} ${(spec.curves || []).map((c) => c.label || c.expr || '').join(' ')}`.toLowerCase();
  return /quả bóng|bóng bay|quỹ đạo|ném|đá bóng|chuyển động|độ cao|vòm cầu|cổng vòm|doanh thu|lợi nhuận|tối ưu|cực đại thực tế|chiều cao/.test(
    txt
  );
}

function isBallTrajectorySpec(spec: SlideVisualSpec): boolean {
  const txt = `${spec.caption || ''} ${(spec.curves || []).map((c) => c.label || '').join(' ')}`.toLowerCase();
  return /quả bóng|bóng bay|quỹ đạo|ném|đá bóng|chuyển động|vật thể|độ cao|chiều cao|vòm/.test(txt);
}

function formatNum(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '—';
  const rounded = Math.abs(v) < 1e-9 ? 0 : v;
  return rounded.toFixed(digits).replace(/\.00$/, '');
}

const CURVE_PALETTE_LIGHT = ['#1D4ED8', '#059669', '#D97706', '#DC2626', '#7C3AED'];
const CURVE_PALETTE_DARK = ['#38BDF8', '#34D399', '#FBBF24', '#FB7185', '#C084FC'];

// ============================================================================
// 1. COORDINATE GRAPH + MOVING TANGENT + OPTIONAL TRIG UNIT CIRCLE SIMULATOR
// ============================================================================
const CoordinateGraphSim: React.FC<{
  spec: SlideVisualSpec;
  isDark: boolean;
  isFullscreen: boolean;
}> = ({ spec, isDark, isFullscreen }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const xMin = Number.isFinite(spec.xRange?.[0]) ? spec.xRange![0] : -5;
  const xMax = Number.isFinite(spec.xRange?.[1]) && spec.xRange![1] > xMin ? spec.xRange![1] : 5;
  const yMin = Number.isFinite(spec.yRange?.[0]) ? spec.yRange![0] : -4;
  const yMax = Number.isFinite(spec.yRange?.[1]) && spec.yRange![1] > yMin ? spec.yRange![1] : 6;

  const curves = useMemo(() => {
    if (Array.isArray(spec.curves) && spec.curves.length > 0) return spec.curves;
    return [{ expr: 'x^2 - 2*x - 1', label: 'y = x^2 - 2x - 1', color: '#1D4ED8' }];
  }, [spec.curves]);

  const trigAvailable = useMemo(() => hasTrigCurve(spec), [spec]);
  const realWorldDetected = useMemo(() => isRealWorldMotionSpec(spec), [spec]);
  const ballDetected = useMemo(() => isBallTrajectorySpec(spec), [spec]);

  const [paramA, setParamA] = useState(1);
  const [paramW, setParamW] = useState(1);
  const [paramH, setParamH] = useState(0);
  const [paramK, setParamK] = useState(0);
  const [x0, setX0] = useState(() =>
    realWorldDetected ? Number((xMin + (xMax - xMin) * 0.12).toFixed(2)) : Number(((xMin + xMax) / 2 + 0.5).toFixed(2))
  );
  const [showTangent, setShowTangent] = useState(() => !realWorldDetected);
  const [motionMode, setMotionMode] = useState(() => realWorldDetected);
  const [trigCircleMode, setTrigCircleMode] = useState(false);
  const [playing, setPlaying] = useState(false);

  // Reset parameters when switching to a different slide's spec
  useEffect(() => {
    setParamA(1);
    setParamW(1);
    setParamH(0);
    setParamK(0);
    setX0(
      realWorldDetected
        ? Number((xMin + (xMax - xMin) * 0.12).toFixed(2))
        : Number(((xMin + xMax) / 2 + 0.5).toFixed(2))
    );
    setShowTangent(!realWorldDetected);
    setMotionMode(realWorldDetected);
    setTrigCircleMode(false);
    setPlaying(false);
  }, [spec, xMin, xMax, realWorldDetected]);

  // Animation loop for Play/Pause sweep
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.08);
      last = now;
      setX0((prev) => {
        const span = Math.max(1, xMax - xMin);
        const speed = span * (motionMode ? 0.28 : 0.22);
        let next = prev + speed * dt;
        const hi = motionMode ? xMax - span * 0.02 : xMax - span * 0.06;
        const lo = motionMode ? xMin + span * 0.02 : xMin + span * 0.06;
        if (next > hi) next = lo;
        return Number(next.toFixed(3));
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, xMin, xMax, motionMode]);

  const primaryExpr = curves[0]?.expr || 'x^2';
  const evalTransformed = (expr: string, x: number): number => {
    const inner = paramW * (x - paramH);
    const base = evalMathExpr(expr, inner);
    return Number.isFinite(base) ? paramA * base + paramK : Number.NaN;
  };

  // Detect interior maximum/peak point on primary curve for step-by-step guidance
  const peakPoint = useMemo(() => {
    const steps = 240;
    let bestX = Number.NaN;
    let bestY = -Infinity;
    for (let i = 0; i <= steps; i += 1) {
      const xv = xMin + (i / steps) * (xMax - xMin);
      const inner = paramW * (xv - paramH);
      const base = evalMathExpr(primaryExpr, inner);
      const yv = Number.isFinite(base) ? paramA * base + paramK : Number.NaN;
      if (Number.isFinite(yv) && yv >= yMin - 1e6 && yv > bestY) {
        bestY = yv;
        bestX = xv;
      }
    }
    if (!Number.isFinite(bestX) || !Number.isFinite(bestY)) return null;
    const isInterior = bestX > xMin + (xMax - xMin) * 0.04 && bestX < xMax - (xMax - xMin) * 0.04;
    if (!isInterior) return null;
    return { x: bestX, y: bestY };
  }, [primaryExpr, xMin, xMax, yMin, paramA, paramW, paramH, paramK]);

  const y0 = evalTransformed(primaryExpr, x0);
  const eps = 1e-4;
  const yPlus = evalTransformed(primaryExpr, x0 + eps);
  const yMinus = evalTransformed(primaryExpr, x0 - eps);
  const slope =
    Number.isFinite(yPlus) && Number.isFinite(yMinus) ? (yPlus - yMinus) / (2 * eps) : Number.NaN;

  const isNearPeak = Boolean(
    peakPoint && Math.abs(x0 - peakPoint.x) <= Math.max(0.25, (xMax - xMin) * 0.025)
  );
  const phaseLabel = !Number.isFinite(slope)
    ? ''
    : isNearPeak
      ? 'Đạt cực đại'
      : slope > 0.02
        ? 'Đang tăng ↑'
        : slope < -0.02
          ? 'Đang giảm ↓'
          : 'Điểm dừng';

  const isTransformed =
    Math.abs(paramA - 1) > 1e-3 ||
    Math.abs(paramW - 1) > 1e-3 ||
    Math.abs(paramH) > 1e-3 ||
    Math.abs(paramK) > 1e-3;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(320, Math.round(rect.width || 560));
    const H = Math.max(220, Math.round(rect.height || 300));
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background
    ctx.fillStyle = isDark ? '#0B1228' : '#F8FAFC';
    ctx.fillRect(0, 0, W, H);

    const gridColor = isDark ? 'rgba(148,163,184,0.14)' : '#E2E8F0';
    const axisColor = isDark ? '#CBD5E1' : '#334155';
    const mutedColor = isDark ? '#94A3B8' : '#64748B';
    const palette = isDark ? CURVE_PALETTE_DARK : CURVE_PALETTE_LIGHT;

    // Optional Unit Circle left zone for trig mode
    const circlePanelW = trigCircleMode ? Math.min(W * 0.38, H * 0.92) : 0;
    const padL = trigCircleMode ? circlePanelW + 26 : 40;
    const padR = 20;
    const padT = 22;
    const padB = 30;
    const plotW = Math.max(120, W - padL - padR);
    const plotH = Math.max(120, H - padT - padB);

    const toX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
    const toY = (y: number) => padT + ((yMax - y) / (yMax - yMin)) * plotH;

    // Draw gridlines
    const xStep = Math.max(1, Math.round((xMax - xMin) / 10));
    const yStep = Math.max(1, Math.round((yMax - yMin) / 8));
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = Math.ceil(xMin / xStep) * xStep; gx <= xMax; gx += xStep) {
      const px = toX(gx);
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT + plotH);
    }
    for (let gy = Math.ceil(yMin / yStep) * yStep; gy <= yMax; gy += yStep) {
      const py = toY(gy);
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
    }
    ctx.stroke();

    // Axes
    const ox = Math.min(Math.max(toX(0), padL), padL + plotW);
    const oy = Math.min(Math.max(toY(0), padT), padT + plotH);
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(padL, oy);
    ctx.lineTo(padL + plotW, oy);
    ctx.moveTo(ox, padT + plotH);
    ctx.lineTo(ox, padT);
    ctx.stroke();

    // Axis arrows
    ctx.fillStyle = axisColor;
    ctx.beginPath();
    ctx.moveTo(padL + plotW, oy);
    ctx.lineTo(padL + plotW - 7, oy - 3.5);
    ctx.lineTo(padL + plotW - 7, oy + 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(ox, padT);
    ctx.lineTo(ox - 3.5, padT + 7);
    ctx.lineTo(ox + 3.5, padT + 7);
    ctx.closePath();
    ctx.fill();

    // Axis ticks & labels
    ctx.fillStyle = mutedColor;
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    for (let gx = Math.ceil(xMin / xStep) * xStep; gx <= xMax; gx += xStep) {
      if (gx === 0) continue;
      ctx.fillText(String(gx), toX(gx), Math.min(oy + 14, H - 8));
    }
    ctx.textAlign = 'right';
    for (let gy = Math.ceil(yMin / yStep) * yStep; gy <= yMax; gy += yStep) {
      if (gy === 0) continue;
      ctx.fillText(String(gy), Math.max(ox - 6, padL + 16), toY(gy) + 3.5);
    }
    ctx.fillStyle = axisColor;
    ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('x', padL + plotW - 2, oy - 7);
    ctx.textAlign = 'left';
    ctx.fillText('y', ox + 7, padT + 10);

    // Clip to plot area for curves & tangent
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    const samples = 420;
    const drawCurve = (
      fn: (x: number) => number,
      stroke: string,
      width: number,
      dashed = false
    ) => {
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      if (dashed) ctx.setLineDash([5, 5]);
      ctx.beginPath();
      let started = false;
      let prevY = Number.NaN;
      const ySpan = yMax - yMin;

      for (let i = 0; i <= samples; i += 1) {
        const xv = xMin + (i / samples) * (xMax - xMin);
        const yv = fn(xv);
        const outOfBounds = !Number.isFinite(yv) || Math.abs(yv) > Math.max(Math.abs(yMax), Math.abs(yMin)) * 4;
        const jumpTooBig = Number.isFinite(prevY) && Math.abs(yv - prevY) > ySpan * 0.9;

        if (outOfBounds || jumpTooBig) {
          started = false;
          prevY = Number.NaN;
          continue;
        }
        const px = toX(xv);
        const py = toY(yv);
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
        prevY = yv;
      }
      ctx.stroke();
      ctx.restore();
    };

    // Ghost original primary curve when transformed
    if (isTransformed) {
      drawCurve(
        (x) => evalMathExpr(primaryExpr, x),
        isDark ? 'rgba(148,163,184,0.35)' : 'rgba(100,116,139,0.38)',
        1.5,
        true
      );
    }

    // Real-world motion mode: highlight ground strip, traced path trail, and peak height guide
    if (motionMode) {
      // Subtle ground shading below y = 0
      if (yMin <= 0 && yMax >= 0) {
        ctx.fillStyle = isDark ? 'rgba(16,185,129,0.12)' : 'rgba(16,185,129,0.10)';
        ctx.fillRect(padL, oy, plotW, padT + plotH - oy);
      }

      // Dashed vertical height line & peak marker at maximum
      if (peakPoint && peakPoint.y <= yMax + 2 && peakPoint.y >= yMin - 2) {
        const pkX = toX(peakPoint.x);
        const pkY = toY(peakPoint.y);
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = isDark ? 'rgba(52,211,153,0.75)' : '#059669';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(pkX, oy);
        ctx.lineTo(pkX, pkY);
        ctx.stroke();
        ctx.restore();

        // Peak point ring
        ctx.fillStyle = isDark ? 'rgba(16,185,129,0.28)' : 'rgba(5,150,105,0.18)';
        ctx.beginPath();
        ctx.arc(pkX, pkY, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#059669';
        ctx.beginPath();
        ctx.arc(pkX, pkY, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = isDark ? '#6EE7B7' : '#065F46';
        ctx.textAlign = 'center';
        ctx.fillText(
          `Cực đại (${formatNum(peakPoint.x, 1)}; ${formatNum(peakPoint.y, 2)})`,
          Math.min(Math.max(pkX, padL + 66), padL + plotW - 66),
          Math.max(padT + 14, pkY - 12)
        );
      }

      // Glowing traveled path from xMin to x0
      ctx.save();
      ctx.strokeStyle = isDark ? '#FBBF24' : '#EA580C';
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      let startedTrail = false;
      const trailSteps = 140;
      for (let i = 0; i <= trailSteps; i += 1) {
        const xv = xMin + (i / trailSteps) * Math.max(0, x0 - xMin);
        const yv = evalTransformed(primaryExpr, xv);
        if (!Number.isFinite(yv)) {
          startedTrail = false;
          continue;
        }
        const px = toX(xv);
        const py = toY(yv);
        if (!startedTrail) {
          ctx.moveTo(px, py);
          startedTrail = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Active curves
    curves.forEach((c, idx) => {
      const color = palette[idx % palette.length];
      drawCurve(
        (x) => evalTransformed(c.expr, x),
        color,
        motionMode && idx === 0 ? 1.8 : idx === 0 ? 2.6 : 2.0,
        motionMode && idx === 0
      );
    });

    // Spec reference points
    (spec.points || []).forEach((pt) => {
      const px = toX(pt.x + paramH);
      const py = toY(paramA * pt.y + paramK);
      ctx.fillStyle = isDark ? '#FBBF24' : '#DC2626';
      ctx.beginPath();
      ctx.arc(px, py, 3.8, 0, Math.PI * 2);
      ctx.fill();
      if (pt.label && !motionMode) {
        ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = isDark ? '#FDE68A' : '#991B1B';
        ctx.textAlign = 'left';
        ctx.fillText(pt.label, px + 6, py - 6);
      }
    });

    // Moving point M(x0, y0) or animated projectile ball & Tangent line
    if (Number.isFinite(y0) && y0 >= yMin - 3 && y0 <= yMax + 3) {
      const mx = toX(x0);
      const my = toY(y0);

      // Dashed projections to axes
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isDark ? 'rgba(251,191,36,0.55)' : 'rgba(217,119,6,0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(mx, oy);
      ctx.moveTo(mx, my);
      ctx.lineTo(ox, my);
      ctx.stroke();
      ctx.restore();

      // Ground shadow under ball when motionMode & ballDetected
      if (motionMode && ballDetected && yMin <= 0 && yMax >= 0) {
        const shadowScale = Math.max(0.45, 1 - Math.abs(y0) / Math.max(1, yMax - yMin) * 0.6);
        ctx.fillStyle = isDark ? 'rgba(15,23,42,0.5)' : 'rgba(15,23,42,0.22)';
        ctx.beginPath();
        ctx.ellipse(mx, oy, 9 * shadowScale, 3 * shadowScale, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Tangent line
      if (showTangent && Number.isFinite(slope) && Math.abs(slope) < 60) {
        const dxSpan = (xMax - xMin) * 0.28;
        const tx1 = x0 - dxSpan;
        const ty1 = y0 + slope * (tx1 - x0);
        const tx2 = x0 + dxSpan;
        const ty2 = y0 + slope * (tx2 - x0);
        ctx.strokeStyle = isDark ? '#F59E0B' : '#EA580C';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(toX(tx1), toY(ty1));
        ctx.lineTo(toX(tx2), toY(ty2));
        ctx.stroke();
      }

      if (motionMode && ballDetected) {
        // Stylized animated soccer/sports ball marker
        const ballR = isNearPeak ? 10 : 8.5;
        ctx.fillStyle = isNearPeak ? 'rgba(16,185,129,0.28)' : 'rgba(234,88,12,0.24)';
        ctx.beginPath();
        ctx.arc(mx, my, ballR + 6, 0, Math.PI * 2);
        ctx.fill();

        const grad = ctx.createRadialGradient(mx - 2.5, my - 3, 1.5, mx, my, ballR);
        grad.addColorStop(0, '#FEF08A');
        grad.addColorStop(0.55, isNearPeak ? '#10B981' : '#F97316');
        grad.addColorStop(1, isNearPeak ? '#065F46' : '#9A3412');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(mx, my, ballR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        // Glowing Point M
        ctx.fillStyle = isDark ? 'rgba(251,191,36,0.28)' : 'rgba(234,88,12,0.22)';
        ctx.beginPath();
        ctx.arc(mx, my, 10, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = isDark ? '#FBBF24' : '#EA580C';
        ctx.beginPath();
        ctx.arc(mx, my, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.fillStyle = isDark ? '#FEF3C7' : isNearPeak ? '#065F46' : '#9A3412';
      ctx.textAlign = mx > padL + plotW * 0.65 ? 'right' : 'left';
      ctx.fillText(
        `${motionMode && ballDetected ? 'Bóng' : 'M'}(${formatNum(x0, 1)}; ${formatNum(y0, 2)})`,
        mx + (mx > padL + plotW * 0.65 ? -13 : 13),
        Math.max(padT + 14, my - 10)
      );
    }

    ctx.restore();

    // Optional Unit Circle synchronized panel on the left
    if (trigCircleMode && circlePanelW > 80) {
      const cx = circlePanelW * 0.5 + 4;
      const cy = oy;
      const rad = Math.min(circlePanelW * 0.36, plotH * 0.34, Math.abs(toY(1) - toY(0)) * Math.max(0.6, Math.min(2.2, Math.abs(paramA))));
      const angle = paramW * (x0 - paramH);

      // Divider line
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(circlePanelW + 8, padT);
      ctx.lineTo(circlePanelW + 8, padT + plotH);
      ctx.stroke();

      // Circle & axes
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.35)' : '#CBD5E1';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx - rad - 12, cy);
      ctx.lineTo(cx + rad + 12, cy);
      ctx.moveTo(cx, cy - rad - 12);
      ctx.lineTo(cx, cy + rad + 12);
      ctx.stroke();

      ctx.strokeStyle = isDark ? '#38BDF8' : '#2563EB';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.stroke();

      const px = cx + rad * Math.cos(angle);
      const py = cy - rad * Math.sin(angle);

      // Angle arc
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.min(22, rad * 0.32), 0, -angle, angle > 0);
      ctx.stroke();

      // Radius vector
      ctx.strokeStyle = isDark ? '#FBBF24' : '#EA580C';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(px, py);
      ctx.stroke();

      // Projection dashed line to wave point
      if (Number.isFinite(y0)) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = isDark ? '#34D399' : '#059669';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(toX(x0), toY(y0));
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = isDark ? '#FBBF24' : '#EA580C';
      ctx.beginPath();
      ctx.arc(px, py, 4.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = mutedColor;
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`α = ${formatNum((angle * 180) / Math.PI, 0)}°`, cx, padT + 14);
    }
  }, [
    ballDetected,
    curves,
    isDark,
    isNearPeak,
    isTransformed,
    motionMode,
    paramA,
    paramH,
    paramK,
    paramW,
    peakPoint,
    primaryExpr,
    showTangent,
    slope,
    spec.points,
    trigCircleMode,
    x0,
    xMax,
    xMin,
    y0,
    yMax,
    yMin,
  ]);

  const handleReset = () => {
    setParamA(1);
    setParamW(1);
    setParamH(0);
    setParamK(0);
    setX0(
      motionMode
        ? Number((xMin + (xMax - xMin) * 0.12).toFixed(2))
        : Number(((xMin + xMax) / 2 + 0.5).toFixed(2))
    );
    setPlaying(false);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="relative flex-1 min-h-[210px]">
        <canvas
          ref={canvasRef}
          className={`w-full block ${isFullscreen ? 'h-[330px]' : 'h-[235px]'}`}
        />
        {/* Live Telemetry Readout Strip */}
        <div
          className={`absolute top-2 right-2 rounded-lg px-2.5 py-1 text-[11px] font-mono tabular-nums border backdrop-blur-xs flex items-center gap-2.5 ${
            isDark
              ? 'bg-slate-950/80 border-slate-700 text-slate-100'
              : 'bg-white/90 border-slate-200 text-slate-800 shadow-xs'
          }`}
        >
          <span>
            x₀ = <strong className="text-blue-600 dark:text-sky-400">{formatNum(x0, 2)}</strong>
          </span>
          <span>
            y₀ = <strong className="text-emerald-600 dark:text-emerald-400">{formatNum(y0, 2)}</strong>
          </span>
          {showTangent && (
            <span>
              f&apos;(x₀) = <strong className="text-amber-600 dark:text-amber-400">{formatNum(slope, 2)}</strong>
            </span>
          )}
          {motionMode && phaseLabel && (
            <span
              className={`font-sans font-bold ${
                isNearPeak ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'
              }`}
            >
              {phaseLabel}
            </span>
          )}
        </div>
      </div>

      {/* Interactive Parameter Control Deck */}
      <div
        className={`px-3 py-2.5 border-t space-y-2 ${
          isDark ? 'bg-slate-900/95 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 px-2.5 py-1 text-[11px] font-bold text-white transition-colors whitespace-nowrap shrink-0"
            >
              {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {playing ? 'Tạm dừng' : motionMode && ballDetected ? 'Chạy quỹ đạo' : 'Chạy điểm M'}
            </button>
            <button
              type="button"
              onClick={() => setMotionMode((m) => !m)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                motionMode
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                  : isDark
                    ? 'border-slate-700 bg-slate-800 text-slate-300'
                    : 'border-slate-300 bg-slate-50 text-slate-600'
              }`}
            >
              Quỹ đạo thực tế
            </button>
            {peakPoint && (
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setMotionMode(true);
                  setX0(Number(peakPoint.x.toFixed(2)));
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-900 transition-colors whitespace-nowrap shrink-0"
              >
                Tới đỉnh cực đại
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowTangent((t) => !t)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                showTangent
                  ? 'border-amber-400 bg-amber-50 text-amber-900'
                  : isDark
                    ? 'border-slate-700 bg-slate-800 text-slate-300'
                    : 'border-slate-300 bg-slate-50 text-slate-600'
              }`}
            >
              Tiếp tuyến
            </button>
            {(trigAvailable || trigCircleMode) && (
              <button
                type="button"
                onClick={() => setTrigCircleMode((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  trigCircleMode
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                    : isDark
                      ? 'border-slate-700 bg-slate-800 text-slate-300'
                      : 'border-slate-300 bg-slate-50 text-slate-600'
                }`}
              >
                <CircleDot className="h-3 w-3" />
                Đường tròn LG
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={handleReset}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
              isDark
                ? 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
                : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900'
            }`}
          >
            <RotateCcw className="h-3 w-3" />
            Đặt lại
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1.5 text-[11px]">
          <label className="flex flex-col gap-0.5">
            <span className="flex items-center justify-between font-semibold">
              <span>Hệ số a</span>
              <span className="font-mono tabular-nums text-blue-600">{formatNum(paramA, 1)}</span>
            </span>
            <input
              type="range"
              min={-3}
              max={3}
              step={0.1}
              value={paramA}
              onChange={(e) => setParamA(Number(e.target.value))}
              className="w-full accent-blue-600 h-1.5 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="flex items-center justify-between font-semibold">
              <span>Tần số ω</span>
              <span className="font-mono tabular-nums text-teal-600">{formatNum(paramW, 2)}</span>
            </span>
            <input
              type="range"
              min={0.25}
              max={3}
              step={0.05}
              value={paramW}
              onChange={(e) => setParamW(Number(e.target.value))}
              className="w-full accent-teal-600 h-1.5 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="flex items-center justify-between font-semibold">
              <span>Dịch ngang h</span>
              <span className="font-mono tabular-nums text-indigo-600">{formatNum(paramH, 1)}</span>
            </span>
            <input
              type="range"
              min={-4}
              max={4}
              step={0.1}
              value={paramH}
              onChange={(e) => setParamH(Number(e.target.value))}
              className="w-full accent-indigo-600 h-1.5 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="flex items-center justify-between font-semibold">
              <span>Dịch dọc k</span>
              <span className="font-mono tabular-nums text-emerald-600">{formatNum(paramK, 1)}</span>
            </span>
            <input
              type="range"
              min={-4}
              max={4}
              step={0.1}
              value={paramK}
              onChange={(e) => setParamK(Number(e.target.value))}
              className="w-full accent-emerald-600 h-1.5 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-0.5 col-span-2">
            <span className="flex items-center justify-between font-semibold">
              <span>Điểm trượt x₀</span>
              <span className="font-mono tabular-nums text-amber-600">{formatNum(x0, 2)}</span>
            </span>
            <input
              type="range"
              min={xMin}
              max={xMax}
              step={0.05}
              value={x0}
              onChange={(e) => {
                setPlaying(false);
                setX0(Number(e.target.value));
              }}
              className="w-full accent-amber-500 h-1.5 cursor-pointer"
            />
          </label>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. INTERACTIVE 3D GEOMETRY SIMULATOR (DRAG ROTATE + LIVE H, A, CROSS-SECTION)
// ============================================================================
const Geometry3DSim: React.FC<{
  spec: SlideVisualSpec;
  isDark: boolean;
  isFullscreen: boolean;
}> = ({ spec, isDark, isFullscreen }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [solidType, setSolidType] = useState<Solid3DType>(() => inferInitialSolid(spec));
  const [heightH, setHeightH] = useState(2.8);
  const [baseA, setBaseA] = useState(2.4);
  const [sliceRatio, setSliceRatio] = useState(0); // 0 = off, 0.05..0.95 = horizontal cross-section
  const [showHidden, setShowHidden] = useState(true);
  const [autoSpin, setAutoSpin] = useState(true);

  const rotRef = useRef({ yaw: -0.58, pitch: 0.36 });
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const [, setRenderTick] = useState(0);

  useEffect(() => {
    setSolidType(inferInitialSolid(spec));
    setHeightH(2.8);
    setBaseA(2.4);
    setSliceRatio(0);
    rotRef.current = { yaw: -0.58, pitch: 0.36 };
  }, [spec]);

  // Live volume & cross-section area formulas
  const metrics = useMemo(() => {
    const a = baseA;
    const h = heightH;
    const r = a / 2;
    let baseArea = 0;
    let volume = 0;
    let sliceArea = 0;
    const k = Math.max(0, 1 - sliceRatio);

    switch (solidType) {
      case 'pyramid_square':
        baseArea = a * a;
        volume = (baseArea * h) / 3;
        sliceArea = baseArea * k * k;
        break;
      case 'pyramid_tri':
        baseArea = (Math.sqrt(3) / 4) * a * a;
        volume = (baseArea * h) / 3;
        sliceArea = baseArea * k * k;
        break;
      case 'cube':
        baseArea = a * a;
        volume = baseArea * h;
        sliceArea = baseArea;
        break;
      case 'prism_tri':
        baseArea = (Math.sqrt(3) / 4) * a * a;
        volume = baseArea * h;
        sliceArea = baseArea;
        break;
      case 'cone':
        baseArea = Math.PI * r * r;
        volume = (baseArea * h) / 3;
        sliceArea = baseArea * k * k;
        break;
      case 'cylinder':
        baseArea = Math.PI * r * r;
        volume = baseArea * h;
        sliceArea = baseArea;
        break;
    }
    return { baseArea, volume, sliceArea };
  }, [baseA, heightH, sliceRatio, solidType]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();

    const drawFrame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.06);
      last = now;
      if (autoSpin && !dragRef.current.active) {
        rotRef.current.yaw += dt * 0.45;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const W = Math.max(300, Math.round(rect.width || 520));
      const H = Math.max(210, Math.round(rect.height || 260));
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Background
      const grad = ctx.createRadialGradient(W * 0.5, H * 0.45, 16, W * 0.5, H * 0.5, W * 0.65);
      if (isDark) {
        grad.addColorStop(0, '#132046');
        grad.addColorStop(1, '#090F24');
      } else {
        grad.addColorStop(0, '#FFFFFF');
        grad.addColorStop(1, '#EEF2F9');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      const { yaw, pitch } = rotRef.current;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      const scale = Math.min(W, H) * 0.145;
      const cx = W * 0.5;
      const cy = H * 0.56;

      type V3 = [number, number, number];
      const project = ([x, y, z]: V3) => {
        // Rotate around Y (vertical up axis is y)
        const x1 = x * cosY - z * sinY;
        const z1 = x * sinY + z * cosY;
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
        const persp = 8 / (8 - z2 * 0.55);
        return {
          x: cx + x1 * scale * persp,
          y: cy - y2 * scale * persp,
          z: z2,
        };
      };

      const halfA = baseA * 0.5;
      const yBot = -heightH * 0.42;
      const yTop = heightH * 0.58;

      const drawPoly = (
        pts3: V3[],
        fill: string,
        stroke: string,
        lineWidth = 1.6,
        dashed = false
      ) => {
        const p2 = pts3.map(project);
        ctx.save();
        ctx.beginPath();
        p2.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        if (fill !== 'none') {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        if (dashed) ctx.setLineDash([5, 5]);
        ctx.stroke();
        ctx.restore();
      };

      const drawSeg = (a: V3, b: V3, stroke: string, lineWidth = 2, dashed = false) => {
        const pa = project(a);
        const pb = project(b);
        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        if (dashed) ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
        ctx.restore();
      };

      const drawVertex = (pos: V3, label: string, color?: string) => {
        const p = project(pos);
        ctx.fillStyle = color || (isDark ? '#FBBF24' : '#DC2626');
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = isDark ? '#F8FAFC' : '#0F172A';
        ctx.textAlign = 'center';
        ctx.fillText(label, p.x + (p.x >= cx ? 10 : -10), p.y + (p.y < cy ? -8 : 14));
      };

      const edgeColor = isDark ? '#38BDF8' : '#1D4ED8';
      const hiddenColor = isDark ? 'rgba(148,163,184,0.55)' : 'rgba(71,85,105,0.48)';
      const faceFill = isDark ? 'rgba(56,189,248,0.11)' : 'rgba(37,99,235,0.08)';
      const baseFill = isDark ? 'rgba(16,185,129,0.14)' : 'rgba(16,185,129,0.12)';
      const sliceFill = isDark ? 'rgba(251,191,36,0.30)' : 'rgba(245,158,11,0.28)';
      const sliceStroke = isDark ? '#FBBF24' : '#D97706';

      // Helper: build polyhedral faces/edges or revolution shapes
      if (solidType === 'pyramid_square') {
        const A: V3 = [-halfA, yBot, -halfA];
        const B: V3 = [halfA, yBot, -halfA];
        const C: V3 = [halfA, yBot, halfA];
        const D: V3 = [-halfA, yBot, halfA];
        const S: V3 = [0, yTop, 0];
        const O: V3 = [0, yBot, 0];

        drawPoly([A, B, C, D], baseFill, edgeColor, 1.8);
        const faces: V3[][] = [
          [S, A, B],
          [S, B, C],
          [S, C, D],
          [S, D, A],
        ];
        faces.forEach((f) => drawPoly(f, faceFill, edgeColor, 1.9));

        if (showHidden) {
          drawSeg(A, C, hiddenColor, 1.2, true);
          drawSeg(B, D, hiddenColor, 1.2, true);
          drawSeg(S, O, isDark ? '#34D399' : '#059669', 1.7, true);
        }

        if (sliceRatio > 0.02) {
          const k = 1 - sliceRatio;
          const yS = yBot + sliceRatio * heightH;
          drawPoly(
            [
              [-halfA * k, yS, -halfA * k],
              [halfA * k, yS, -halfA * k],
              [halfA * k, yS, halfA * k],
              [-halfA * k, yS, halfA * k],
            ],
            sliceFill,
            sliceStroke,
            2.2
          );
        }

        drawVertex(S, 'S');
        drawVertex(A, 'A');
        drawVertex(B, 'B');
        drawVertex(C, 'C');
        drawVertex(D, 'D');
        if (showHidden) drawVertex(O, 'O', '#10B981');
      } else if (solidType === 'pyramid_tri') {
        const R = baseA / Math.sqrt(3);
        const verts: V3[] = [0, 1, 2].map((i) => {
          const ang = (i * 2 * Math.PI) / 3 - Math.PI / 6;
          return [R * Math.cos(ang), yBot, R * Math.sin(ang)];
        });
        const [A, B, C] = verts;
        const S: V3 = [0, yTop, 0];
        const G: V3 = [0, yBot, 0];

        drawPoly([A, B, C], baseFill, edgeColor, 1.8);
        [[S, A, B], [S, B, C], [S, C, A]].forEach((f) => drawPoly(f, faceFill, edgeColor, 1.9));
        if (showHidden) drawSeg(S, G, isDark ? '#34D399' : '#059669', 1.7, true);

        if (sliceRatio > 0.02) {
          const k = 1 - sliceRatio;
          const yS = yBot + sliceRatio * heightH;
          drawPoly(
            verts.map(([vx, , vz]) => [vx * k, yS, vz * k] as V3),
            sliceFill,
            sliceStroke,
            2.2
          );
        }

        drawVertex(S, 'S');
        drawVertex(A, 'A');
        drawVertex(B, 'B');
        drawVertex(C, 'C');
        if (showHidden) drawVertex(G, 'G', '#10B981');
      } else if (solidType === 'cube') {
        const bot: V3[] = [
          [-halfA, yBot, -halfA],
          [halfA, yBot, -halfA],
          [halfA, yBot, halfA],
          [-halfA, yBot, halfA],
        ];
        const top: V3[] = bot.map(([x, , z]) => [x, yTop, z]);
        drawPoly(bot, baseFill, edgeColor, 1.8);
        drawPoly(top, faceFill, edgeColor, 2);
        for (let i = 0; i < 4; i += 1) {
          drawSeg(bot[i], top[i], edgeColor, 1.9);
        }
        if (showHidden) {
          drawSeg(bot[0], top[2], isDark ? '#34D399' : '#059669', 1.5, true);
        }
        if (sliceRatio > 0.02) {
          const yS = yBot + sliceRatio * heightH;
          drawPoly(
            bot.map(([x, , z]) => [x, yS, z] as V3),
            sliceFill,
            sliceStroke,
            2.2
          );
        }
        ['A', 'B', 'C', 'D'].forEach((lbl, i) => drawVertex(bot[i], lbl));
        ["A'", "B'", "C'", "D'"].forEach((lbl, i) => drawVertex(top[i], lbl));
      } else if (solidType === 'prism_tri') {
        const R = baseA / Math.sqrt(3);
        const bot: V3[] = [0, 1, 2].map((i) => {
          const ang = (i * 2 * Math.PI) / 3 - Math.PI / 6;
          return [R * Math.cos(ang), yBot, R * Math.sin(ang)];
        });
        const top: V3[] = bot.map(([x, , z]) => [x, yTop, z]);
        drawPoly(bot, baseFill, edgeColor, 1.8);
        drawPoly(top, faceFill, edgeColor, 2);
        for (let i = 0; i < 3; i += 1) {
          drawSeg(bot[i], top[i], edgeColor, 1.9);
        }
        if (sliceRatio > 0.02) {
          const yS = yBot + sliceRatio * heightH;
          drawPoly(
            bot.map(([x, , z]) => [x, yS, z] as V3),
            sliceFill,
            sliceStroke,
            2.2
          );
        }
        ['A', 'B', 'C'].forEach((lbl, i) => drawVertex(bot[i], lbl));
        ["A'", "B'", "C'"].forEach((lbl, i) => drawVertex(top[i], lbl));
      } else {
        // Cone or Cylinder
        const r = halfA;
        const segs = 36;
        const botRing: V3[] = Array.from({ length: segs }, (_, i) => {
          const t = (i / segs) * Math.PI * 2;
          return [r * Math.cos(t), yBot, r * Math.sin(t)];
        });
        drawPoly(botRing, baseFill, edgeColor, 1.9);

        if (solidType === 'cone') {
          const S: V3 = [0, yTop, 0];
          const O: V3 = [0, yBot, 0];
          // Silhouette generators perpendicular to yaw
          const leftPt: V3 = [r * Math.cos(yaw), yBot, r * Math.sin(yaw)];
          const rightPt: V3 = [-r * Math.cos(yaw), yBot, -r * Math.sin(yaw)];
          drawPoly([S, leftPt, rightPt], faceFill, 'transparent', 0);
          drawSeg(S, leftPt, edgeColor, 2.1);
          drawSeg(S, rightPt, edgeColor, 2.1);
          if (showHidden) {
            drawSeg(S, O, isDark ? '#34D399' : '#059669', 1.7, true);
            drawSeg(O, rightPt, hiddenColor, 1.4, true);
          }
          if (sliceRatio > 0.02) {
            const k = 1 - sliceRatio;
            const yS = yBot + sliceRatio * heightH;
            const sRing: V3[] = botRing.map(([x, , z]) => [x * k, yS, z * k]);
            drawPoly(sRing, sliceFill, sliceStroke, 2.2);
          }
          drawVertex(S, 'S');
          if (showHidden) drawVertex(O, 'O', '#10B981');
        } else {
          const topRing: V3[] = botRing.map(([x, , z]) => [x, yTop, z]);
          const leftB: V3 = [r * Math.cos(yaw), yBot, r * Math.sin(yaw)];
          const rightB: V3 = [-r * Math.cos(yaw), yBot, -r * Math.sin(yaw)];
          const leftT: V3 = [leftB[0], yTop, leftB[2]];
          const rightT: V3 = [rightB[0], yTop, rightB[2]];
          drawPoly([leftB, rightB, rightT, leftT], faceFill, 'transparent', 0);
          drawPoly(topRing, faceFill, edgeColor, 2);
          drawSeg(leftB, leftT, edgeColor, 2.1);
          drawSeg(rightB, rightT, edgeColor, 2.1);
          if (showHidden) {
            drawSeg([0, yBot, 0], [0, yTop, 0], isDark ? '#34D399' : '#059669', 1.7, true);
            drawVertex([0, yBot, 0], 'O', '#10B981');
            drawVertex([0, yTop, 0], "O'", '#10B981');
          }
          if (sliceRatio > 0.02) {
            const yS = yBot + sliceRatio * heightH;
            const sRing: V3[] = botRing.map(([x, , z]) => [x, yS, z]);
            drawPoly(sRing, sliceFill, sliceStroke, 2.2);
          }
        }
      }

      // Subtle drag hint
      ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = isDark ? 'rgba(203,213,225,0.65)' : 'rgba(71,85,105,0.7)';
      ctx.textAlign = 'left';
      ctx.fillText('Kéo chuột trên hình để xoay 360°', 10, H - 9);

      if (autoSpin) {
        raf = requestAnimationFrame(drawFrame);
      }
    };

    raf = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(raf);
  }, [autoSpin, baseA, heightH, isDark, showHidden, sliceRatio, solidType]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    dragRef.current.x = e.clientX;
    dragRef.current.y = e.clientY;
    rotRef.current.yaw += dx * 0.012;
    rotRef.current.pitch = Math.max(-1.1, Math.min(1.1, rotRef.current.pitch + dy * 0.01));
    if (!autoSpin) setRenderTick((t) => t + 1);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="relative flex-1 min-h-[210px]">
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className={`w-full block cursor-grab active:cursor-grabbing touch-none ${
            isFullscreen ? 'h-[330px]' : 'h-[235px]'
          }`}
        />
        {/* Live Volume & Cross-section Readout */}
        <div
          className={`absolute top-2 right-2 rounded-lg px-2.5 py-1 text-[11px] font-mono tabular-nums border backdrop-blur-xs flex items-center gap-2.5 ${
            isDark
              ? 'bg-slate-950/80 border-slate-700 text-slate-100'
              : 'bg-white/90 border-slate-200 text-slate-800 shadow-xs'
          }`}
        >
          <span>
            V = <strong className="text-blue-600 dark:text-sky-400">{formatNum(metrics.volume, 2)}</strong>
          </span>
          {sliceRatio > 0.02 && (
            <span>
              S<sub>cắt</sub> ={' '}
              <strong className="text-amber-600 dark:text-amber-400">
                {formatNum(metrics.sliceArea, 2)}
              </strong>
            </span>
          )}
        </div>
      </div>

      {/* Control Deck */}
      <div
        className={`px-3 py-2.5 border-t space-y-2 ${
          isDark ? 'bg-slate-900/95 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Chọn khối hình không gian 3D"
              value={solidType}
              onChange={(e) => setSolidType(e.target.value as Solid3DType)}
              className={`rounded-lg border px-2 py-1 text-[11px] font-semibold focus:outline-none ${
                isDark
                  ? 'border-slate-700 bg-slate-800 text-white'
                  : 'border-slate-300 bg-slate-50 text-slate-800'
              }`}
            >
              {(Object.keys(SOLID_LABELS) as Solid3DType[]).map((k) => (
                <option key={k} value={k}>
                  {SOLID_LABELS[k]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setAutoSpin((s) => !s)}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 px-2.5 py-1 text-[11px] font-bold text-white transition-colors whitespace-nowrap shrink-0"
            >
              {autoSpin ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {autoSpin ? 'Dừng xoay' : 'Tự xoay'}
            </button>
            <button
              type="button"
              onClick={() => setShowHidden((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                showHidden
                  ? 'border-teal-400 bg-teal-50 text-teal-800'
                  : isDark
                    ? 'border-slate-700 bg-slate-800 text-slate-300'
                    : 'border-slate-300 bg-slate-50 text-slate-600'
              }`}
            >
              {showHidden ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              Trục cao
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setHeightH(2.8);
              setBaseA(2.4);
              setSliceRatio(0);
              rotRef.current = { yaw: -0.58, pitch: 0.36 };
            }}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
              isDark
                ? 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
                : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900'
            }`}
          >
            <RotateCcw className="h-3 w-3" />
            Đặt lại
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5 text-[11px]">
          <label className="flex flex-col gap-0.5">
            <span className="flex items-center justify-between font-semibold">
              <span>Chiều cao h</span>
              <span className="font-mono tabular-nums text-blue-600">{formatNum(heightH, 1)}</span>
            </span>
            <input
              type="range"
              min={1.0}
              max={4.5}
              step={0.1}
              value={heightH}
              onChange={(e) => setHeightH(Number(e.target.value))}
              className="w-full accent-blue-600 h-1.5 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="flex items-center justify-between font-semibold">
              <span>{solidType === 'cone' || solidType === 'cylinder' ? 'Đường kính 2R' : 'Cạnh đáy a'}</span>
              <span className="font-mono tabular-nums text-emerald-600">{formatNum(baseA, 1)}</span>
            </span>
            <input
              type="range"
              min={1.0}
              max={3.8}
              step={0.1}
              value={baseA}
              onChange={(e) => setBaseA(Number(e.target.value))}
              className="w-full accent-emerald-600 h-1.5 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="flex items-center justify-between font-semibold">
              <span>Thiết diện z</span>
              <span className="font-mono tabular-nums text-amber-600">
                {sliceRatio <= 0.02 ? 'Tắt' : `${Math.round(sliceRatio * 100)}%`}
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={0.92}
              step={0.02}
              value={sliceRatio}
              onChange={(e) => setSliceRatio(Number(e.target.value))}
              className="w-full accent-amber-500 h-1.5 cursor-pointer"
            />
          </label>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 3. INTERACTIVE 2D GEOMETRY (ROTATION + HOMOTHETY SCALE + STEP CONSTRUCTION)
// ============================================================================
const Geometry2DSim: React.FC<{
  spec: SlideVisualSpec;
  isDark: boolean;
  isFullscreen: boolean;
}> = ({ spec, isDark, isFullscreen }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const points = useMemo(
    () =>
      spec.points && spec.points.length >= 2
        ? spec.points
        : [
            { label: 'A', x: 0, y: 2.5 },
            { label: 'B', x: -2.2, y: -1.4 },
            { label: 'C', x: 2.4, y: -1.4 },
            { label: 'H', x: 0, y: -1.4 },
          ],
    [spec.points]
  );
  const segments = useMemo(
    () =>
      spec.segments && spec.segments.length > 0
        ? spec.segments
        : [
            { from: 'A', to: 'B' },
            { from: 'B', to: 'C' },
            { from: 'C', to: 'A' },
            { from: 'A', to: 'H', dashed: true, color: '#059669' },
          ],
    [spec.segments]
  );
  const circles = useMemo(() => spec.circles || [], [spec.circles]);
  const totalSteps = Math.max(1, segments.length + circles.length);

  const [angleDeg, setAngleDeg] = useState(0);
  const [scaleK, setScaleK] = useState(1);
  const [step, setStep] = useState(totalSteps);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setAngleDeg(0);
    setScaleK(1);
    setStep(totalSteps);
    setPlaying(false);
  }, [spec, totalSteps]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setStep((s) => (s >= totalSteps ? 1 : s + 1));
    }, 750);
    return () => window.clearInterval(id);
  }, [playing, totalSteps]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(300, Math.round(rect.width || 520));
    const H = Math.max(210, Math.round(rect.height || 260));
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = isDark ? '#0B1228' : '#F8FAFC';
    ctx.fillRect(0, 0, W, H);

    // Compute centroid & bounds
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    circles.forEach((c) => {
      xs.push(c.cx - c.r, c.cx + c.r);
      ys.push(c.cy - c.r, c.cy + c.r);
    });
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const span = Math.max(maxX - minX, maxY - minY, 2) * 1.45;
    const pxScale = (Math.min(W, H) * 0.78) / span;
    const rad = (angleDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);

    const transform = (x: number, y: number) => {
      const dx = (x - midX) * scaleK;
      const dy = (y - midY) * scaleK;
      const rx = dx * cosA - dy * sinA;
      const ry = dx * sinA + dy * cosA;
      return { x: W * 0.5 + rx * pxScale, y: H * 0.5 - ry * pxScale };
    };

    // Subtle blueprint grid
    ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.1)' : '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = 24; gx < W; gx += 32) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, H);
    }
    for (let gy = 24; gy < H; gy += 32) {
      ctx.moveTo(0, gy);
      ctx.lineTo(W, gy);
    }
    ctx.stroke();

    const pointMap = new Map(points.map((p) => [p.label, transform(p.x, p.y)]));

    let drawn = 0;
    // Draw segments up to current step
    for (const seg of segments) {
      if (drawn >= step) break;
      drawn += 1;
      const p1 = pointMap.get(seg.from);
      const p2 = pointMap.get(seg.to);
      if (!p1 || !p2) continue;
      ctx.save();
      ctx.strokeStyle =
        seg.color && /^#[0-9a-fA-F]{3,8}$/.test(seg.color)
          ? seg.color
          : isDark
            ? '#38BDF8'
            : '#1D4ED8';
      ctx.lineWidth = drawn === step && playing ? 3 : 2.1;
      if (seg.dashed) ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      if (seg.arrow) {
        const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        ctx.moveTo(p2.x, p2.y);
        ctx.lineTo(p2.x - 9 * Math.cos(ang - 0.35), p2.y - 9 * Math.sin(ang - 0.35));
        ctx.lineTo(p2.x - 9 * Math.cos(ang + 0.35), p2.y - 9 * Math.sin(ang + 0.35));
        ctx.closePath();
        ctx.fill();
      }
      if (seg.label) {
        ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = isDark ? '#FDE68A' : '#0F172A';
        ctx.textAlign = 'center';
        ctx.fillText(seg.label, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 6);
      }
      ctx.restore();
    }

    // Draw circles
    for (const c of circles) {
      if (drawn >= step) break;
      drawn += 1;
      const center = transform(c.cx, c.cy);
      const radiusPx = Math.abs(c.r * scaleK * pxScale);
      ctx.save();
      ctx.strokeStyle = isDark ? '#34D399' : '#059669';
      ctx.lineWidth = 2;
      if (c.dashed) ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(center.x, center.y, radiusPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Draw points & labels
    points.forEach((pt) => {
      const p = pointMap.get(pt.label);
      if (!p) return;
      ctx.fillStyle = isDark ? '#FBBF24' : '#DC2626';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = isDark ? '#F8FAFC' : '#0F172A';
      ctx.textAlign = 'center';
      ctx.fillText(pt.label, p.x + (p.x >= W * 0.5 ? 11 : -11), p.y - 8);
    });
  }, [angleDeg, circles, isDark, playing, points, scaleK, segments, step]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 min-h-[210px]">
        <canvas
          ref={canvasRef}
          className={`w-full block ${isFullscreen ? 'h-[330px]' : 'h-[235px]'}`}
        />
      </div>
      <div
        className={`px-3 py-2.5 border-t space-y-2 ${
          isDark ? 'bg-slate-900/95 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 px-2.5 py-1 text-[11px] font-bold text-white whitespace-nowrap shrink-0"
          >
            {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {playing ? 'Dừng dựng hình' : 'Dựng hình từng bước'}
          </button>
          <button
            type="button"
            onClick={() => {
              setAngleDeg(0);
              setScaleK(1);
              setStep(totalSteps);
              setPlaying(false);
            }}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
              isDark ? 'border-slate-700 bg-slate-800 text-slate-300' : 'border-slate-300 bg-white text-slate-600'
            }`}
          >
            <RotateCcw className="h-3 w-3" />
            Đặt lại
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2.5 text-[11px]">
          <label className="flex flex-col gap-0.5">
            <span className="flex justify-between font-semibold">
              <span>Góc quay θ</span>
              <span className="font-mono tabular-nums text-blue-600">{angleDeg}°</span>
            </span>
            <input
              type="range"
              min={-180}
              max={180}
              step={5}
              value={angleDeg}
              onChange={(e) => setAngleDeg(Number(e.target.value))}
              className="w-full accent-blue-600 h-1.5 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="flex justify-between font-semibold">
              <span>Vị tự k</span>
              <span className="font-mono tabular-nums text-emerald-600">{formatNum(scaleK, 2)}</span>
            </span>
            <input
              type="range"
              min={0.5}
              max={1.6}
              step={0.05}
              value={scaleK}
              onChange={(e) => setScaleK(Number(e.target.value))}
              className="w-full accent-emerald-600 h-1.5 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="flex justify-between font-semibold">
              <span>Bước vẽ</span>
              <span className="font-mono tabular-nums text-amber-600">
                {step}/{totalSteps}
              </span>
            </span>
            <input
              type="range"
              min={1}
              max={totalSteps}
              step={1}
              value={step}
              onChange={(e) => {
                setPlaying(false);
                setStep(Number(e.target.value));
              }}
              className="w-full accent-amber-500 h-1.5 cursor-pointer"
            />
          </label>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 4. INTERACTIVE NUMBER LINE (MOVABLE TEST POINT x WITH LIVE SIGN HIGHLIGHT)
// ============================================================================
const NumberLineSim: React.FC<{
  spec: SlideVisualSpec;
  isDark: boolean;
}> = ({ spec, isDark }) => {
  const marks = useMemo(
    () => (spec.marks && spec.marks.length > 0 ? spec.marks : ['-1', '2']),
    [spec.marks]
  );
  const signs = useMemo(
    () =>
      spec.signs && spec.signs.length >= marks.length + 1
        ? spec.signs
        : Array.from({ length: marks.length + 1 }, (_, i) => (i % 2 === 0 ? '+' : '-')),
    [marks.length, spec.signs]
  );

  // Position t in [0, marks.length + 1]
  const [pos, setPos] = useState(0.5);
  const intervalsCount = marks.length + 1;
  const activeInterval = Math.min(intervalsCount - 1, Math.max(0, Math.floor(pos)));
  const nearRootIdx = marks.findIndex((_, i) => Math.abs(pos - (i + 1)) < 0.08);
  const activeSign = nearRootIdx >= 0 ? '0' : signs[activeInterval] || '+';

  return (
    <div className="flex flex-col justify-between h-full">
      <div
        className={`flex-1 p-4 flex flex-col justify-center gap-4 min-h-[200px] ${
          isDark ? 'bg-[#0B1228] text-slate-100' : 'bg-slate-50 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold opacity-80">Kéo điểm thử x để kiểm tra dấu biểu thức</span>
          <span
            className={`font-mono font-bold px-2.5 py-0.5 rounded-md ${
              activeSign === '+'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                : activeSign === '-'
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                  : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
            }`}
          >
            {activeSign === '+'
              ? 'f(x) > 0 (Dương)'
              : activeSign === '-'
                ? 'f(x) < 0 (Âm)'
                : `x = ${marks[nearRootIdx]} ⇒ f(x) = 0`}
          </span>
        </div>

        {/* SVG Interactive Number Line */}
        <svg viewBox="0 0 560 130" className="w-full h-auto select-none">
          {/* Interval highlight bands */}
          {Array.from({ length: intervalsCount }).map((_, idx) => {
            const x1 = 44 + (idx / intervalsCount) * 472;
            const x2 = 44 + ((idx + 1) / intervalsCount) * 472;
            const isAct = nearRootIdx < 0 && idx === activeInterval;
            const sign = signs[idx] || '+';
            const fill = isAct
              ? sign === '+'
                ? 'rgba(16,185,129,0.22)'
                : 'rgba(244,63,94,0.22)'
              : 'transparent';
            return (
              <g key={idx}>
                <rect x={x1} y={32} width={x2 - x1} height={46} rx={6} fill={fill} />
                <text
                  x={(x1 + x2) / 2}
                  y={52}
                  textAnchor="middle"
                  fontSize={isAct ? '22' : '18'}
                  fontWeight="800"
                  fill={sign === '+' ? '#059669' : '#DC2626'}
                >
                  {sign}
                </text>
              </g>
            );
          })}

          {/* Axis line */}
          <line
            x1={32}
            y1={76}
            x2={528}
            y2={76}
            stroke={isDark ? '#CBD5E1' : '#1E293B'}
            strokeWidth={2.4}
          />
          <polygon
            points="532,76 520,70 520,82"
            fill={isDark ? '#CBD5E1' : '#1E293B'}
          />
          <text
            x={26}
            y={98}
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fill={isDark ? '#94A3B8' : '#64748B'}
          >
            -∞
          </text>
          <text
            x={534}
            y={98}
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fill={isDark ? '#94A3B8' : '#64748B'}
          >
            +∞
          </text>

          {/* Root marks */}
          {marks.map((m, i) => {
            const mx = 44 + ((i + 1) / intervalsCount) * 472;
            return (
              <g key={i}>
                <line
                  x1={mx}
                  y1={64}
                  x2={mx}
                  y2={88}
                  stroke={isDark ? '#38BDF8' : '#1D4ED8'}
                  strokeWidth={2.5}
                />
                <circle cx={mx} cy={76} r={5} fill="#FFFFFF" stroke="#1D4ED8" strokeWidth={2.2} />
                <text
                  x={mx}
                  y={108}
                  textAnchor="middle"
                  fontSize="13"
                  fontWeight="800"
                  fill={isDark ? '#F8FAFC' : '#0F172A'}
                >
                  {m}
                </text>
              </g>
            );
          })}

          {/* Movable test point x */}
          {(() => {
            const px = 44 + (pos / intervalsCount) * 472;
            return (
              <g>
                <line
                  x1={px}
                  y1={20}
                  x2={px}
                  y2={76}
                  stroke="#F59E0B"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                />
                <circle cx={px} cy={76} r={8.5} fill="rgba(245,158,11,0.28)" />
                <circle cx={px} cy={76} r={5.5} fill="#F59E0B" stroke="#FFFFFF" strokeWidth={2} />
                <text x={px} y={16} textAnchor="middle" fontSize="12" fontWeight="800" fill="#F59E0B">
                  x
                </text>
              </g>
            );
          })()}
        </svg>
      </div>

      <div
        className={`px-3 py-2.5 border-t ${
          isDark ? 'bg-slate-900 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
        }`}
      >
        <label className="flex items-center gap-3 text-xs font-semibold">
          <span className="whitespace-nowrap shrink-0">Vị trí điểm thử x:</span>
          <input
            type="range"
            min={0.05}
            max={intervalsCount - 0.05}
            step={0.02}
            value={pos}
            onChange={(e) => setPos(Number(e.target.value))}
            className="flex-1 accent-amber-500 h-1.5 cursor-pointer"
          />
        </label>
      </div>
    </div>
  );
};

// ============================================================================
// 5. INTERACTIVE FLOW / ROADMAP / MIND-MAP STEP EXPLORER
// ============================================================================
const InteractiveStepsDiagram: React.FC<{
  spec: SlideVisualSpec;
  isDark: boolean;
}> = ({ spec, isDark }) => {
  const steps = useMemo(
    () =>
      spec.steps && spec.steps.length > 0
        ? spec.steps
        : ['Xác định giả thiết', 'Chọn công thức chuẩn', 'Biến đổi & Tính toán', 'Kiểm tra kết luận'],
    [spec.steps]
  );
  const [activeIdx, setActiveIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setActiveIdx(0);
    setPlaying(false);
  }, [spec]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setActiveIdx((i) => (i + 1) % steps.length);
    }, 1300);
    return () => window.clearInterval(id);
  }, [playing, steps.length]);

  return (
    <div className="flex flex-col justify-between h-full">
      <div
        className={`flex-1 p-4 flex flex-col justify-center gap-2.5 min-h-[210px] ${
          isDark ? 'bg-[#0B1228]' : 'bg-slate-50'
        }`}
      >
        {steps.map((st, idx) => {
          const isActive = idx === activeIdx;
          const isDone = idx < activeIdx;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => {
                setPlaying(false);
                setActiveIdx(idx);
              }}
              className={`w-full text-left rounded-xl border px-3.5 py-2.5 flex items-center gap-3 transition-all ${
                isActive
                  ? isDark
                    ? 'bg-blue-900/60 border-sky-400 text-white shadow-xs'
                    : 'bg-blue-50 border-blue-500 text-blue-950 shadow-xs'
                  : isDark
                    ? 'bg-slate-900/70 border-slate-700 text-slate-300 hover:border-slate-500'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300'
              }`}
            >
              <span
                className={`h-7 w-7 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0 ${
                  isActive
                    ? 'bg-amber-400 text-slate-950'
                    : isDone
                      ? 'bg-emerald-600 text-white'
                      : isDark
                        ? 'bg-slate-800 text-slate-300'
                        : 'bg-slate-100 text-slate-600'
                }`}
              >
                {idx + 1}
              </span>
              <div className="text-xs sm:text-sm font-semibold leading-snug">
                <MathText text={st} />
              </div>
            </button>
          );
        })}
      </div>

      <div
        className={`px-3 py-2 border-t flex items-center justify-between text-[11px] ${
          isDark ? 'bg-slate-900 border-slate-800 text-slate-300' : 'bg-white border-slate-200 text-slate-600'
        }`}
      >
        <span className="font-semibold">
          Bấm vào từng bước để nhấn mạnh ({activeIdx + 1}/{steps.length})
        </span>
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 px-2.5 py-1 font-bold text-white whitespace-nowrap shrink-0"
        >
          {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          {playing ? 'Dừng' : 'Chạy tự động'}
        </button>
      </div>
    </div>
  );
};

// ============================================================================
// MAIN EXPORTED WRAPPER
// ============================================================================
export const InteractiveMathSimCanvas: React.FC<InteractiveMathSimCanvasProps> = ({
  spec,
  isDark = false,
  isFullscreen = false,
}) => {
  if (spec.kind === 'coordinate_graph') {
    return <CoordinateGraphSim spec={spec} isDark={isDark} isFullscreen={isFullscreen} />;
  }
  if (spec.kind === 'geometry_3d') {
    return <Geometry3DSim spec={spec} isDark={isDark} isFullscreen={isFullscreen} />;
  }
  if (spec.kind === 'geometry_2d') {
    return <Geometry2DSim spec={spec} isDark={isDark} isFullscreen={isFullscreen} />;
  }
  if (spec.kind === 'number_line') {
    return <NumberLineSim spec={spec} isDark={isDark} />;
  }
  return <InteractiveStepsDiagram spec={spec} isDark={isDark} />;
};

export interface SimulationPresetItem {
  id: string;
  label: string;
  desc: string;
  keywords?: string[];
  spec: SlideVisualSpec;
}

export const MATH_SIMULATION_PRESETS: SimulationPresetItem[] = [
  {
    id: 'projectile_ball',
    label: 'Quỹ đạo quả bóng (Parabol động)',
    desc: 'Mô phỏng bóng bay $h(x) = -0.05x^2 + x + 1.5$, dừng tại đỉnh $I(10;6.5)$',
    keywords: ['quả bóng', 'bóng', 'quỹ đạo', 'ném', 'parabol', 'bậc hai', 'độ cao', 'chuyển động', 'đỉnh', 'cực đại', 'thực tế'],
    spec: {
      kind: 'coordinate_graph',
      caption: 'Mô phỏng quỹ đạo quả bóng $h(x) = -0.05x^2 + x + 1.5$ (m): bóng đạt độ cao lớn nhất tại $I(10; 6.5)$',
      xRange: [0, 22],
      yRange: [0, 8],
      curves: [{ expr: '-0.05*x^2 + x + 1.5', label: 'h(x) = -0.05x^2 + x + 1.5', color: '#1D4ED8' }],
      points: [
        { label: 'A(0;1.5)', x: 0, y: 1.5 },
        { label: 'I(10;6.5)', x: 10, y: 6.5 },
      ],
    },
  },
  {
    id: 'revenue_optimization',
    label: 'Tối ưu doanh thu / lợi nhuận',
    desc: 'Trượt giá bán tìm cực đại $R(x) = -2x^2 + 40x - 100$',
    keywords: ['doanh thu', 'lợi nhuận', 'giá bán', 'tối ưu', 'kinh tế', 'parabol', 'bậc hai', 'cực đại', 'lớn nhất', 'nhỏ nhất'],
    spec: {
      kind: 'coordinate_graph',
      caption: 'Bài toán tối ưu doanh thu $R(x) = -2x^2 + 40x - 100$: lợi nhuận cực đại tại đỉnh $I(10; 100)$',
      xRange: [0, 20],
      yRange: [-10, 120],
      curves: [{ expr: '-2*x^2 + 40*x - 100', label: 'R(x) = -2x^2 + 40x - 100', color: '#059669' }],
      points: [{ label: 'I(10;100)', x: 10, y: 100 }],
    },
  },
  {
    id: 'real_world_modeling_flow',
    label: 'Sơ đồ 4 bước giải toán thực tế',
    desc: 'Chạy từng bước dẫn dắt học sinh mô hình hóa bài toán',
    keywords: ['thực tế', 'ứng dụng', 'mô hình', 'bài toán', 'bước', 'khởi động', 'tối ưu', 'parabol'],
    spec: {
      kind: 'flow_diagram',
      caption: 'Quy trình 4 bước giải bài toán thực tế bằng mô hình toán học',
      steps: [
        'Bước 1: Chọn ẩn thực tế (x: khoảng cách, thời gian hoặc giá bán) và đặt điều kiện có nghĩa',
        'Bước 2: Biểu diễn đại lượng cần tìm theo hàm số (ví dụ $h(x) = ax^2 + bx + c$)',
        'Bước 3: Tìm đỉnh $I\\left(-\\frac{b}{2a}; -\\frac{\\Delta}{4a}\\right)$ hoặc điểm cực trị trên miền xét',
        'Bước 4: Đối chiếu điều kiện thực tế, kết luận và kiểm tra lại bằng mô phỏng đồ thị',
      ],
    },
  },
  {
    id: 'parabola_tangent',
    label: 'Parabol & Tiếp tuyến động',
    desc: 'Thay đổi a, ω, h, k và trượt điểm M',
    keywords: ['parabol', 'bậc hai', 'đỉnh', 'tiếp tuyến', 'hàm số'],
    spec: {
      kind: 'coordinate_graph',
      caption: 'Mô phỏng đồ thị parabol $y = x^2 - 2x - 1$ và tiếp tuyến động tại $M(x_0; y_0)$',
      xRange: [-4, 6],
      yRange: [-4, 6],
      curves: [{ expr: 'x^2 - 2*x - 1', label: 'y = x^2 - 2x - 1', color: '#1D4ED8' }],
      points: [{ label: 'I(1;-2)', x: 1, y: -2 }],
    },
  },
  {
    id: 'cubic_extrema',
    label: 'Hàm bậc 3 & Cực trị',
    desc: 'Khảo sát cực đại, cực tiểu & tiếp tuyến',
    spec: {
      kind: 'coordinate_graph',
      caption: 'Khảo sát đồ thị hàm số bậc ba $y = x^3 - 3x$ và biến thiên độ dốc tiếp tuyến',
      xRange: [-4, 4],
      yRange: [-5, 5],
      curves: [{ expr: 'x^3 - 3*x', label: 'y = x^3 - 3x', color: '#1D4ED8' }],
      points: [
        { label: 'CĐ(-1;2)', x: -1, y: 2 },
        { label: 'CT(1;-2)', x: 1, y: -2 },
      ],
    },
  },
  {
    id: 'trig_wave',
    label: 'Lượng giác & Đường tròn',
    desc: 'Đồng bộ đường tròn LG & sóng sin/cos/tan',
    spec: {
      kind: 'coordinate_graph',
      caption: 'Hàm số lượng giác $y = \\sin x$ kết nối trực tiếp đường tròn lượng giác',
      xRange: [-6.5, 6.5],
      yRange: [-2.5, 2.5],
      curves: [{ expr: 'sin(x)', label: 'y = sin(x)', color: '#1D4ED8' }],
    },
  },
  {
    id: 'tan_asymptote',
    label: 'Hàm số y = tan x & Tiệm cận',
    desc: 'Quan sát tập xác định $x \\neq \\frac{\\pi}{2} + k\\pi$',
    spec: {
      kind: 'coordinate_graph',
      caption: 'Đồ thị hàm số $y = \\tan x$ với tập xác định $x \\neq \\frac{\\pi}{2} + k\\pi$',
      xRange: [-5, 5],
      yRange: [-4, 4],
      curves: [{ expr: 'tan(x)', label: 'y = tan(x)', color: '#059669' }],
    },
  },
  {
    id: 'rational_hyperbola',
    label: 'Hàm phân thức & Tiệm cận',
    desc: 'Quan sát tiệm cận đứng & tiệm cận ngang',
    spec: {
      kind: 'coordinate_graph',
      caption: 'Đồ thị hàm phân thức $y = \\frac{2x-1}{x-1}$ với tiệm cận đứng $x=1$, ngang $y=2$',
      xRange: [-5, 7],
      yRange: [-5, 7],
      curves: [{ expr: '(2*x-1)/(x-1)', label: 'y = (2x-1)/(x-1)', color: '#1D4ED8' }],
      points: [{ label: 'I(1;2)', x: 1, y: 2 }],
    },
  },
  {
    id: 'solid_3d_pyramid',
    label: 'Hình không gian 3D + Thiết diện',
    desc: 'Xoay 360°, chỉnh h, a và trượt mặt cắt z',
    spec: {
      kind: 'geometry_3d',
      caption: 'Mô phỏng 3D hình chóp $S.ABCD$: xoay tự do, thay đổi $h$, $a$ và mặt cắt thiết diện',
      points: [
        { label: 'S', x: 0, y: 3 },
        { label: 'A', x: -1.5, y: 0 },
        { label: 'B', x: 1.5, y: 0 },
        { label: 'C', x: 2, y: -1 },
        { label: 'D', x: -1, y: -1 },
      ],
    },
  },
  {
    id: 'solid_3d_cone',
    label: 'Khối tròn xoay (Nón / Trụ 3D)',
    desc: 'Thay đổi bán kính, chiều cao & thiết diện tròn',
    spec: {
      kind: 'geometry_3d',
      caption: 'Mô phỏng 3D hình nón tròn xoay: quan sát thể tích $V = \\frac{1}{3}\\pi R^2 h$ và thiết diện',
      points: [
        { label: 'S', x: 0, y: 3 },
        { label: 'O', x: 0, y: 0 },
      ],
    },
  },
  {
    id: 'geo_2d_transform',
    label: 'Hình phẳng 2D (Quay & Vị tự)',
    desc: 'Xoay góc θ, vị tự k & dựng hình từng bước',
    spec: {
      kind: 'geometry_2d',
      caption: 'Mô phỏng hình học phẳng 2D với phép quay $\\theta$, vị tự $k$ và dựng hình từng bước',
      points: [
        { label: 'A', x: 0, y: 2.6 },
        { label: 'B', x: -2.4, y: -1.3 },
        { label: 'C', x: 2.4, y: -1.3 },
        { label: 'H', x: 0, y: -1.3 },
      ],
      segments: [
        { from: 'A', to: 'B' },
        { from: 'B', to: 'C' },
        { from: 'C', to: 'A' },
        { from: 'A', to: 'H', dashed: true, color: '#059669', label: 'h' },
      ],
      circles: [{ cx: 0, cy: 0.1, r: 2.55, dashed: true }],
    },
  },
  {
    id: 'number_line_sign',
    label: 'Trục số xét dấu tương tác',
    desc: 'Kéo điểm x để kiểm tra dấu tam thức',
    spec: {
      kind: 'number_line',
      caption: 'Trục số xét dấu $f(x) = (x+1)(x-2)$: kéo điểm $x$ để quan sát dấu từng khoảng',
      marks: ['-1', '2'],
      signs: ['+', '-', '+'],
    },
  },
];

export interface RecommendedPresetMatch {
  preset: SimulationPresetItem;
  score: number;
  reason: string;
}

export function recommendPresetsForSlide(slide: SlideItem): RecommendedPresetMatch[] {
  const haystack = [
    slide.title,
    ...(slide.bulletPoints || []),
    ...(slide.highlightCards || []).flatMap((c) => [c.tag || '', c.heading, c.body]),
    slide.callout || '',
    slide.mathFormula || '',
    slide.speakerNotes || '',
    slide.visualSpec?.caption || '',
  ]
    .join(' ')
    .toLowerCase();

  const presetRules: Array<{ id: string; terms: string[]; reason: string }> = [
    {
      id: 'projectile_ball',
      terms: ['quả bóng', 'ném', 'quỹ đạo', 'độ cao', 'chuyển động', 'parabol', 'bậc hai', 'đỉnh'],
      reason: 'Khớp bài toán quỹ đạo / parabol thực tế',
    },
    {
      id: 'revenue_optimization',
      terms: ['doanh thu', 'lợi nhuận', 'giá bán', 'tối ưu', 'kinh tế', 'cực đại', 'lớn nhất'],
      reason: 'Khớp bài toán tối ưu doanh thu / cực trị',
    },
    {
      id: 'real_world_modeling_flow',
      terms: ['thực tế', 'ứng dụng', 'mô hình', 'khởi động', 'bước', 'tối ưu'],
      reason: 'Dẫn dắt từng bước giải toán thực tế',
    },
    {
      id: 'parabola_tangent',
      terms: ['parabol', 'bậc hai', 'ax^2', 'đỉnh', 'trục đối xứng', 'tiếp tuyến'],
      reason: 'Khớp hàm số bậc hai & đỉnh parabol',
    },
    {
      id: 'cubic_extrema',
      terms: ['bậc ba', 'bậc 3', 'cực đại', 'cực tiểu', 'đạo hàm', 'tiếp tuyến', 'khảo sát'],
      reason: 'Khớp khảo sát hàm số & cực trị',
    },
    {
      id: 'trig_wave',
      terms: ['lượng giác', 'sin', 'cos', 'chu kì', 'chu kỳ', 'sóng', 'đường tròn'],
      reason: 'Khớp hàm số & đường tròn lượng giác',
    },
    {
      id: 'tan_asymptote',
      terms: ['tan', 'cot', 'tiệm cận'],
      reason: 'Khớp đồ thị hàm tan x & tiệm cận',
    },
    {
      id: 'rational_hyperbola',
      terms: ['phân thức', 'tiệm cận đứng', 'tiệm cận ngang', 'hyperbol'],
      reason: 'Khớp hàm phân thức & tiệm cận',
    },
    {
      id: 'solid_3d_pyramid',
      terms: ['chóp', 'tứ diện', 'lăng trụ', 'hình hộp', 'lập phương', 'không gian', 'thiết diện', '3d'],
      reason: 'Khớp hình học không gian 3D',
    },
    {
      id: 'solid_3d_cone',
      terms: ['nón', 'trụ', 'cầu', 'tròn xoay', 'thể tích'],
      reason: 'Khớp khối tròn xoay 3D',
    },
    {
      id: 'geo_2d_transform',
      terms: ['tam giác', 'đường tròn', 'tứ giác', 'phép quay', 'vị tự', 'vectơ', 'vector', 'hình phẳng'],
      reason: 'Khớp hình học phẳng 2D',
    },
    {
      id: 'number_line_sign',
      terms: ['xét dấu', 'bất phương trình', 'tam thức', 'nghiệm', 'khoảng'],
      reason: 'Khớp xét dấu trên trục số',
    },
  ];

  const byId = new Map(MATH_SIMULATION_PRESETS.map((p) => [p.id, p]));
  const matches: RecommendedPresetMatch[] = [];
  for (const rule of presetRules) {
    const preset = byId.get(rule.id);
    if (!preset) continue;
    let score = 0;
    for (const term of rule.terms) {
      if (haystack.includes(term)) score += term.includes(' ') ? 3 : 2;
    }
    if (score > 0) {
      matches.push({ preset, score, reason: rule.reason });
    }
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 3);
}

export { SlidersHorizontal };

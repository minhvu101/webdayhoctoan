import type { Question, SlideDeckData, SlideVisualSpec, SlideVisualViewAngle } from '../types.ts';
import {
  ensureLegacy3DFrameEdges,
  hasTrue3DCoordinates,
  repairLegacy2DGeometry3DVisibility,
  sanitizeLegacy3DPolygons,
  solve3DGeometryScene,
} from './geometry3dEngine.ts';

export { hasTrue3DCoordinates };

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Safe recursive-descent mathematical expression evaluator for plotting f(x).
 * Supports +, -, *, /, ^, implicit multiplication (2x, (x-1)(x+1)),
 * functions (sin, cos, tan, sqrt, abs, ln, log, exp, cbrt), and constants (pi, e).
 */
export function evalMathExpr(rawExpr: string, xVal: number): number {
  let normalized = rawExpr
    .trim()
    .replace(/^\$+|\$+$/g, '')
    .replace(/^(?:y|f\s*\(\s*x\s*\)|g\s*\(\s*x\s*\))\s*=\s*/i, '')
    .replace(/\\cdot/g, '*')
    .replace(/\\times/g, '*')
    .replace(/×/g, '*')
    .replace(/−|–/g, '-')
    .replace(/π/g, 'pi')
    .replace(/\\pi/g, 'pi')
    .replace(/\\cotg\b/g, 'cot')
    .replace(/\\tg\b/g, 'tan')
    .replace(/\\(sin|cos|tan|cot|sqrt|ln|log|abs|exp|cbrt)/g, '$1')
    .replace(/\b(sin|cos|tan|cot|ln|log)(x)\b/gi, '$1($2)');

  for (let pass = 0; pass < 3; pass += 1) {
    normalized = normalized.replace(
      /\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g,
      '(($1)/($2))'
    );
  }
  normalized = normalized.replace(/\{([^{}]+)\}/g, '($1)').replace(/\s+/g, '');

  if (!normalized) return Number.NaN;

  // Tokenize
  type Tok = { type: 'num' | 'id' | 'op' | 'lp' | 'rp'; val: string };
  const rawTokens: Tok[] = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (/[0-9.]/.test(ch)) {
      let s = ch;
      i += 1;
      while (i < normalized.length && /[0-9.]/.test(normalized[i])) {
        s += normalized[i];
        i += 1;
      }
      rawTokens.push({ type: 'num', val: s });
    } else if (/[a-zA-Z]/.test(ch)) {
      let s = ch;
      i += 1;
      while (i < normalized.length && /[a-zA-Z]/.test(normalized[i])) {
        s += normalized[i];
        i += 1;
      }
      rawTokens.push({ type: 'id', val: s.toLowerCase() });
    } else if ('+-*/^'.includes(ch)) {
      rawTokens.push({ type: 'op', val: ch });
      i += 1;
    } else if (ch === '(') {
      rawTokens.push({ type: 'lp', val: ch });
      i += 1;
    } else if (ch === ')') {
      rawTokens.push({ type: 'rp', val: ch });
      i += 1;
    } else {
      i += 1;
    }
  }

  const FUNCS = new Set(['sin', 'cos', 'tan', 'cot', 'sqrt', 'abs', 'ln', 'log', 'exp', 'cbrt']);

  // Insert implicit multiplication tokens (e.g. 2x, 3(x+1), x(x-1), )(, 2sin(x))
  const tokens: Tok[] = [];
  for (let t = 0; t < rawTokens.length; t += 1) {
    const cur = rawTokens[t];
    if (tokens.length > 0) {
      const prev = tokens[tokens.length - 1];
      const prevEndsAtom =
        prev.type === 'num' ||
        prev.type === 'rp' ||
        (prev.type === 'id' && !FUNCS.has(prev.val));
      const curStartsAtom = cur.type === 'num' || cur.type === 'lp' || cur.type === 'id';
      if (prevEndsAtom && curStartsAtom) {
        tokens.push({ type: 'op', val: '*' });
      }
    }
    tokens.push(cur);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number => {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek().val === '+' || peek().val === '-')) {
      const op = consume().val;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek().val === '*' || peek().val === '/')) {
      const op = consume().val;
      const right = parseUnary();
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parseUnary = (): number => {
    if (peek()?.type === 'op' && peek().val === '-') {
      consume();
      return -parseUnary();
    }
    if (peek()?.type === 'op' && peek().val === '+') {
      consume();
      return parseUnary();
    }
    return parsePower();
  };

  const parsePower = (): number => {
    let base = parsePrimary();
    if (peek()?.type === 'op' && peek().val === '^') {
      consume();
      const exp = parseUnary();
      base = Math.pow(base, exp);
    }
    return base;
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) return Number.NaN;

    if (tok.type === 'num') {
      consume();
      return Number(tok.val);
    }
    if (tok.type === 'lp') {
      consume();
      const val = parseExpr();
      if (peek()?.type === 'rp') consume();
      return val;
    }
    if (tok.type === 'id') {
      consume();
      const id = tok.val;
      if (id === 'x') return xVal;
      if (id === 'pi') return Math.PI;
      if (id === 'e') return Math.E;
      if (FUNCS.has(id)) {
        let arg: number;
        if (peek()?.type === 'lp') {
          consume();
          arg = parseExpr();
          if (peek()?.type === 'rp') consume();
        } else {
          arg = parseUnary();
        }
        switch (id) {
          case 'sin':
            return Math.sin(arg);
          case 'cos':
            return Math.cos(arg);
          case 'tan':
            return Math.tan(arg);
          case 'cot':
            return 1 / Math.tan(arg);
          case 'sqrt':
            return Math.sqrt(arg);
          case 'abs':
            return Math.abs(arg);
          case 'ln':
            return Math.log(arg);
          case 'log':
            return Math.log10(arg);
          case 'exp':
            return Math.exp(arg);
          case 'cbrt':
            return Math.cbrt(arg);
        }
      }
    }
    return Number.NaN;
  };

  const result = parseExpr();
  return Number.isFinite(result) ? result : Number.NaN;
}

const DEFAULT_COLORS = ['#1D4ED8', '#0D9488', '#D97706', '#DC2626', '#7C3AED'];

function resolveSafeColor(color: string | undefined, fallbackIdx = 0): string {
  if (!color) return DEFAULT_COLORS[fallbackIdx % DEFAULT_COLORS.length];
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  const named: Record<string, string> = {
    blue: '#1D4ED8',
    red: '#DC2626',
    green: '#059669',
    teal: '#0D9488',
    orange: '#D97706',
    amber: '#D97706',
    purple: '#7C3AED',
    slate: '#334155',
    black: '#0F172A',
  };
  return named[trimmed.toLowerCase()] || DEFAULT_COLORS[fallbackIdx % DEFAULT_COLORS.length];
}

function renderGeometryOverlays(
  spec: SlideVisualSpec,
  ptMap: Map<string, { x: number; y: number; label: string }>,
  toX: (x: number) => number,
  toY: (y: number) => number,
  scaleX: number,
  scaleY: number
): { underLines: string[]; overLines: string[] } {
  const underLines: string[] = [];
  const overLines: string[] = [];

  // 1. Shaded polygons (bases, cross-sections, buildings, ground, shaded areas)
  const polygons = Array.isArray(spec.polygons) ? spec.polygons : [];
  polygons.forEach((poly, idx) => {
    if (!Array.isArray(poly?.points) || poly.points.length < 3) return;
    const coords = poly.points
      .map((lbl) => ptMap.get(String(lbl || '').trim()))
      .filter((p): p is { x: number; y: number; label: string } => Boolean(p));
    if (coords.length < 3) return;
    const fill = resolveSafeColor(poly.fill, idx);
    const stroke = poly.stroke ? resolveSafeColor(poly.stroke, idx) : 'none';
    const opacity =
      typeof poly.opacity === 'number' && Number.isFinite(poly.opacity)
        ? Math.min(0.65, Math.max(0.06, poly.opacity))
        : 0.14;
    const ptsAttr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    underLines.push(
      `<polygon points="${ptsAttr}" fill="${fill}" fill-opacity="${opacity.toFixed(2)}" ${
        stroke !== 'none' ? `stroke="${stroke}" stroke-width="1.4"` : 'stroke="none"'
      }/>`
    );
    if (poly.label) {
      const cx = coords.reduce((s, c) => s + c.x, 0) / coords.length;
      const cy = coords.reduce((s, c) => s + c.y, 0) / coords.length;
      overLines.push(
        `<text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${fill}" stroke="#FFFFFF" stroke-width="3.2" paint-order="stroke">${escapeXml(poly.label)}</text>`
      );
    }
  });

  // 2. Ellipses (crucial for 3D cylinders, cones, spheres, tanks, wheels)
  const ellipses = Array.isArray(spec.ellipses) ? spec.ellipses : [];
  ellipses.forEach((el, idx) => {
    if (
      !el ||
      !Number.isFinite(el.cx) ||
      !Number.isFinite(el.cy) ||
      !Number.isFinite(el.rx) ||
      !Number.isFinite(el.ry) ||
      el.rx <= 0 ||
      el.ry <= 0
    ) {
      return;
    }
    const cx = toX(el.cx);
    const cy = toY(el.cy);
    const rx = el.rx * scaleX;
    const ry = el.ry * scaleY;
    const color = resolveSafeColor(el.color, idx);
    const fillColor = el.fill ? resolveSafeColor(el.fill, idx) : color;

    if (el.dashedTop) {
      // Subtle filled interior + dashed upper/back half + solid lower/front half
      underLines.push(
        `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${fillColor}" fill-opacity="0.1" stroke="none"/>`
      );
      // Upper half (back hidden arc)
      underLines.push(
        `<path d="M ${(cx - rx).toFixed(1)} ${cy.toFixed(1)} A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 0 1 ${(cx + rx).toFixed(1)} ${cy.toFixed(1)}" fill="none" stroke="#64748B" stroke-width="2" stroke-dasharray="6 4"/>`
      );
      // Lower half (front visible arc)
      overLines.push(
        `<path d="M ${(cx - rx).toFixed(1)} ${cy.toFixed(1)} A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 0 0 ${(cx + rx).toFixed(1)} ${cy.toFixed(1)}" fill="none" stroke="${color}" stroke-width="2.4"/>`
      );
    } else {
      underLines.push(
        `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${fillColor}" fill-opacity="0.1" stroke="${color}" stroke-width="2.2" ${el.dashed ? 'stroke-dasharray="6 4"' : ''}/>`
      );
    }
    if (el.label) {
      overLines.push(
        `<text x="${cx.toFixed(1)}" y="${(cy + ry + 15).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3" paint-order="stroke">${escapeXml(el.label)}</text>`
      );
    }
  });

  const resolveOverlayPt = (ref: unknown): { x: number; y: number } | undefined => {
    if (typeof ref === 'string') return ptMap.get(ref.trim());
    if (Array.isArray(ref) && ref.length >= 2 && Number.isFinite(ref[0]) && Number.isFinite(ref[1])) {
      return { x: toX(Number(ref[0])), y: toY(Number(ref[1])) };
    }
    return undefined;
  };

  // 3. Right-angle markers (⊥)
  const rightAngles = Array.isArray(spec.rightAngles) ? spec.rightAngles : [];
  rightAngles.forEach((ra) => {
    const v = resolveOverlayPt(ra?.vertex);
    const a = resolveOverlayPt(ra?.from);
    const b = resolveOverlayPt(ra?.to);
    if (!v || !a || !b) return;
    const da = Math.hypot(a.x - v.x, a.y - v.y);
    const db = Math.hypot(b.x - v.x, b.y - v.y);
    if (da < 6 || db < 6) return;
    const sz = Math.min(13, da * 0.25, db * 0.25);
    const ux = ((a.x - v.x) / da) * sz;
    const uy = ((a.y - v.y) / da) * sz;
    const vx = ((b.x - v.x) / db) * sz;
    const vy = ((b.y - v.y) / db) * sz;
    const p1x = v.x + ux;
    const p1y = v.y + uy;
    const p2x = v.x + ux + vx;
    const p2y = v.y + uy + vy;
    const p3x = v.x + vx;
    const p3y = v.y + vy;
    const color = ra.color ? resolveSafeColor(ra.color) : '#DC2626';
    overLines.push(
      `<polyline points="${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)} ${p3x.toFixed(1)},${p3y.toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>`
    );
  });

  // 4. Angle arcs & labels
  const angles = Array.isArray(spec.angles) ? spec.angles : [];
  angles.forEach((ang) => {
    const v = resolveOverlayPt(ang?.vertex);
    const a = resolveOverlayPt(ang?.from);
    const b = resolveOverlayPt(ang?.to);
    if (!v || !a || !b) return;
    const da = Math.hypot(a.x - v.x, a.y - v.y);
    const db = Math.hypot(b.x - v.x, b.y - v.y);
    if (da < 10 || db < 10) return;

    const angA = Math.atan2(a.y - v.y, a.x - v.x);
    const angB = Math.atan2(b.y - v.y, b.x - v.x);
    let diff = angB - angA;
    while (diff <= -Math.PI) diff += Math.PI * 2;
    while (diff > Math.PI) diff -= Math.PI * 2;

    const r = Math.min(26, da * 0.34, db * 0.34);
    const sx = v.x + Math.cos(angA) * r;
    const sy = v.y + Math.sin(angA) * r;
    const ex = v.x + Math.cos(angB) * r;
    const ey = v.y + Math.sin(angB) * r;
    const sweepFlag = diff >= 0 ? 1 : 0;
    const color = ang.color ? resolveSafeColor(ang.color) : '#D97706';

    overLines.push(
      `<path d="M ${sx.toFixed(1)} ${sy.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 ${sweepFlag} ${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="${color}" stroke-width="2"/>`
    );
    if (ang.label) {
      const midAng = angA + diff / 2;
      const lr = r + 15;
      const lx = v.x + Math.cos(midAng) * lr;
      const ly = v.y + Math.sin(midAng) * lr + 4;
      overLines.push(
        `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3.2" paint-order="stroke">${escapeXml(ang.label)}</text>`
      );
    }
  });

  // 5. Contextual annotations (measurements, real-world labels)
  const annotations = Array.isArray(spec.annotations) ? spec.annotations : [];
  annotations.forEach((ann) => {
    if (!ann?.text || !Number.isFinite(ann.x) || !Number.isFinite(ann.y)) return;
    const ax = toX(ann.x);
    const ay = toY(ann.y);
    const color = ann.color ? resolveSafeColor(ann.color) : '#334155';
    const anchor =
      ann.align === 'left' ? 'start' : ann.align === 'right' ? 'end' : 'middle';
    overLines.push(
      `<text x="${ax.toFixed(1)}" y="${ay.toFixed(1)}" text-anchor="${anchor}" font-size="11.5" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3.4" paint-order="stroke">${escapeXml(ann.text.slice(0, 48))}</text>`
    );
  });

  return { underLines, overLines };
}

function renderCoordinateGraph(spec: SlideVisualSpec): string {
  const W = 640;
  const H = 420;
  const padL = 46;
  const padR = 28;
  const padT = 32;
  const padB = 46;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xMin = Number.isFinite(spec.xRange?.[0]) ? spec.xRange![0] : -5;
  const xMax = Number.isFinite(spec.xRange?.[1]) && spec.xRange![1] > xMin ? spec.xRange![1] : 5;
  const yMin = Number.isFinite(spec.yRange?.[0]) ? spec.yRange![0] : -4;
  const yMax = Number.isFinite(spec.yRange?.[1]) && spec.yRange![1] > yMin ? spec.yRange![1] : 6;

  const toX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const toY = (y: number) => padT + ((yMax - y) / (yMax - yMin)) * plotH;

  const elements: string[] = [];

  // Subtle gridlines
  const xStep = Math.max(1, Math.round((xMax - xMin) / 10));
  const yStep = Math.max(1, Math.round((yMax - yMin) / 8));

  for (let gx = Math.ceil(xMin / xStep) * xStep; gx <= xMax; gx += xStep) {
    const px = toX(gx);
    elements.push(
      `<line x1="${px.toFixed(1)}" y1="${padT}" x2="${px.toFixed(1)}" y2="${padT + plotH}" stroke="#E2E8F0" stroke-width="1"/>`
    );
  }
  for (let gy = Math.ceil(yMin / yStep) * yStep; gy <= yMax; gy += yStep) {
    const py = toY(gy);
    elements.push(
      `<line x1="${padL}" y1="${py.toFixed(1)}" x2="${padL + plotW}" y2="${py.toFixed(1)}" stroke="#E2E8F0" stroke-width="1"/>`
    );
  }

  // Axes
  const originY = Math.min(Math.max(toY(0), padT), padT + plotH);
  const originX = Math.min(Math.max(toX(0), padL), padL + plotW);

  if (yMin <= 0 && yMax >= 0) {
    elements.push(
      `<line x1="${padL}" y1="${originY.toFixed(1)}" x2="${padL + plotW + 6}" y2="${originY.toFixed(1)}" stroke="#334155" stroke-width="2" marker-end="url(#axisArrow)"/>`
    );
    elements.push(
      `<text x="${padL + plotW + 10}" y="${(originY + 4).toFixed(1)}" font-size="14" font-weight="700" font-style="italic" fill="#0F172A">x</text>`
    );
  }
  if (xMin <= 0 && xMax >= 0) {
    elements.push(
      `<line x1="${originX.toFixed(1)}" y1="${padT + plotH}" x2="${originX.toFixed(1)}" y2="${padT - 8}" stroke="#334155" stroke-width="2" marker-end="url(#axisArrow)"/>`
    );
    elements.push(
      `<text x="${(originX - 16).toFixed(1)}" y="${padT - 8}" font-size="14" font-weight="700" font-style="italic" fill="#0F172A">y</text>`
    );
  }

  // Tick numbers
  for (let gx = Math.ceil(xMin / xStep) * xStep; gx <= xMax; gx += xStep) {
    if (Math.abs(gx) < 1e-6) continue;
    const px = toX(gx);
    elements.push(
      `<line x1="${px.toFixed(1)}" y1="${(originY - 3).toFixed(1)}" x2="${px.toFixed(1)}" y2="${(originY + 3).toFixed(1)}" stroke="#475569" stroke-width="1.2"/>`
    );
    elements.push(
      `<text x="${px.toFixed(1)}" y="${(originY + 16).toFixed(1)}" text-anchor="middle" font-size="11" fill="#475569">${gx}</text>`
    );
  }
  for (let gy = Math.ceil(yMin / yStep) * yStep; gy <= yMax; gy += yStep) {
    if (Math.abs(gy) < 1e-6) continue;
    const py = toY(gy);
    elements.push(
      `<line x1="${(originX - 3).toFixed(1)}" y1="${py.toFixed(1)}" x2="${(originX + 3).toFixed(1)}" y2="${py.toFixed(1)}" stroke="#475569" stroke-width="1.2"/>`
    );
    elements.push(
      `<text x="${(originX - 8).toFixed(1)}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${gy}</text>`
    );
  }
  if (xMin <= 0 && xMax >= 0 && yMin <= 0 && yMax >= 0) {
    elements.push(
      `<text x="${(originX - 10).toFixed(1)}" y="${(originY + 15).toFixed(1)}" text-anchor="end" font-size="12" font-weight="700" fill="#0F172A">O</text>`
    );
  }

  // Clipped plot group
  const plotShapes: string[] = [];

  // Curves
  const curves = Array.isArray(spec.curves) ? spec.curves : [];
  const legendItems: Array<{ label: string; color: string }> = [];
  curves.forEach((curve, idx) => {
    if (!curve?.expr) return;
    const color = resolveSafeColor(curve.color, idx);
    const samples = 220;
    let currentSegment: string[] = [];
    const paths: string[] = [];
    let prevY: number | null = null;
    const ySpan = yMax - yMin;

    for (let s = 0; s <= samples; s += 1) {
      const x = xMin + (s / samples) * (xMax - xMin);
      const y = evalMathExpr(curve.expr, x);
      const valid = Number.isFinite(y) && Math.abs(y) < Math.max(Math.abs(yMin), Math.abs(yMax)) * 4 + 20;
      const bigJump = prevY !== null && Math.abs(y - prevY) > ySpan * 1.4;

      if (!valid || bigJump) {
        if (currentSegment.length >= 2) {
          paths.push(`M ${currentSegment.join(' L ')}`);
        }
        currentSegment = [];
        prevY = null;
      } else {
        currentSegment.push(`${toX(x).toFixed(1)},${toY(y).toFixed(1)}`);
        prevY = y;
      }
    }
    if (currentSegment.length >= 2) {
      paths.push(`M ${currentSegment.join(' L ')}`);
    }
    if (paths.length > 0) {
      plotShapes.push(
        `<path d="${paths.join(' ')}" fill="none" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`
      );
      if (curve.label) {
        legendItems.push({ label: curve.label, color });
      }
    }
  });

  // Circles on coordinate plane
  const circles = Array.isArray(spec.circles) ? spec.circles : [];
  circles.forEach((c, idx) => {
    if (!Number.isFinite(c.cx) || !Number.isFinite(c.cy) || !Number.isFinite(c.r) || c.r <= 0) return;
    const rx = (c.r / (xMax - xMin)) * plotW;
    const ry = (c.r / (yMax - yMin)) * plotH;
    const color = DEFAULT_COLORS[(idx + 1) % DEFAULT_COLORS.length];
    plotShapes.push(
      `<ellipse cx="${toX(c.cx).toFixed(1)}" cy="${toY(c.cy).toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${color}14" stroke="${color}" stroke-width="2.2" ${c.dashed ? 'stroke-dasharray="6 4"' : ''}/>`
    );
  });

  // Named points & segments / vectors
  const pointsMap = new Map<string, { x: number; y: number; label: string }>();
  const points = Array.isArray(spec.points) ? spec.points : [];
  points.forEach((p) => {
    if (p?.label && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      pointsMap.set(p.label.trim(), { x: toX(p.x), y: toY(p.y), label: p.label.trim() });
    }
  });

  const scaleX = plotW / (xMax - xMin);
  const scaleY = plotH / (yMax - yMin);
  const overlays = renderGeometryOverlays(spec, pointsMap, toX, toY, scaleX, scaleY);

  // Shaded polygons & ellipses beneath curves/segments
  plotShapes.unshift(...overlays.underLines);

  const segments = Array.isArray(spec.segments) ? spec.segments : [];
  segments.forEach((seg, idx) => {
    const a = pointsMap.get((seg.from || '').trim());
    const b = pointsMap.get((seg.to || '').trim());
    if (!a || !b) return;
    const color = resolveSafeColor(seg.color, idx + 1);
    plotShapes.push(
      `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${color}" stroke-width="${seg.arrow ? '2.6' : '2.2'}" ${seg.dashed ? 'stroke-dasharray="6 4"' : ''} ${seg.arrow ? 'marker-end="url(#vecArrow)"' : ''}/>`
    );
    if (seg.label) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - 8;
      plotShapes.push(
        `<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3" paint-order="stroke">${escapeXml(seg.label)}</text>`
      );
    }
  });

  plotShapes.push(...overlays.overLines);

  // Render points on top
  pointsMap.forEach((pt) => {
    plotShapes.push(
      `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.5" fill="#DC2626" stroke="#FFFFFF" stroke-width="1.8"/>`
    );
    plotShapes.push(
      `<text x="${(pt.x + 8).toFixed(1)}" y="${(pt.y - 8).toFixed(1)}" font-size="13" font-weight="700" fill="#0F172A" stroke="#FFFFFF" stroke-width="3.5" paint-order="stroke">${escapeXml(pt.label)}</text>`
    );
  });

  elements.push(`<g clip-path="url(#plotClip)">${plotShapes.join('')}</g>`);

  // Legend overlay
  if (legendItems.length > 0) {
    const legH = legendItems.length * 20 + 10;
    elements.push(
      `<rect x="${padL + 8}" y="${padT + 8}" width="205" height="${legH}" rx="8" fill="#FFFFFFEE" stroke="#CBD5E1" stroke-width="1"/>`
    );
    legendItems.slice(0, 3).forEach((item, idx) => {
      const ly = padT + 23 + idx * 20;
      elements.push(
        `<line x1="${padL + 18}" y1="${ly - 4}" x2="${padL + 38}" y2="${ly - 4}" stroke="${item.color}" stroke-width="2.8" stroke-linecap="round"/>`
      );
      elements.push(
        `<text x="${padL + 44}" y="${ly}" font-size="12" font-weight="600" fill="#1E293B">${escapeXml(item.label.slice(0, 26))}</text>`
      );
    });
  }

  return wrapSvgFrame(W, H, spec.caption, elements.join(''), `
    <clipPath id="plotClip"><rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}"/></clipPath>
  `);
}

function renderGeometry3DDiagram(
  spec: SlideVisualSpec,
  overrideView?: SlideVisualViewAngle
): string {
  const solved = solve3DGeometryScene(spec, overrideView);
  if (!solved) return renderGeometryDiagram(spec);

  const W = 640;
  const H = 420;
  const padX = 72;
  const padT = 42;
  const padB = 58;
  const drawW = W - padX * 2;
  const drawH = H - padT - padB;

  const { minU, maxU, minV, maxV } = solved.bounds;
  const spanU = Math.max(maxU - minU, 1.5);
  const spanV = Math.max(maxV - minV, 1.5);
  const scale = Math.min(drawW / spanU, drawH / spanV) * 0.86;
  const midU = (minU + maxU) / 2;
  const midV = (minV + maxV) / 2;
  const centerX = W / 2;
  const centerY = padT + drawH / 2;

  const toX = (u: number) => centerX + (u - midU) * scale;
  const toY = (v: number) => centerY - (v - midV) * scale;

  const elements: string[] = [];

  // Subtle precision dot grid
  for (let gx = 40; gx < W - 20; gx += 32) {
    for (let gy = 36; gy < H - 46; gy += 32) {
      elements.push(`<circle cx="${gx}" cy="${gy}" r="1" fill="#CBD5E1"/>`);
    }
  }

  // Screen-projected point lookup
  const ptScreen = new Map<string, { x: number; y: number; depth: number; label: string }>();
  let sumX = 0;
  let sumY = 0;
  solved.points.forEach((p, key) => {
    const sx = toX(p.u);
    const sy = toY(p.v);
    ptScreen.set(key, { x: sx, y: sy, depth: p.depth, label: p.label });
    sumX += sx;
    sumY += sy;
  });
  const figCenterX = ptScreen.size > 0 ? sumX / ptScreen.size : centerX;
  const figCenterY = ptScreen.size > 0 ? sumY / ptScreen.size : centerY;

  const renderPolyLayer = (targetLayer: 'back' | 'cross_section' | 'front') => {
    solved.polygons
      .filter((poly) => poly.layer === targetLayer)
      .forEach((poly, idx) => {
        const coords = poly.points
          .map((lbl) => ptScreen.get(lbl))
          .filter((p): p is { x: number; y: number; depth: number; label: string } => Boolean(p));
        if (coords.length < 3) return;
        const fill = poly.fill ? resolveSafeColor(poly.fill, idx) : '#DBEAFE';
        const ptsAttr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
        elements.push(
          `<polygon points="${ptsAttr}" fill="${fill}" fill-opacity="${poly.opacity.toFixed(2)}" stroke="none"/>`
        );
      });
  };

  // Layer 1: Base / back-facing subtle fills
  renderPolyLayer('back');

  // Layer 2: Hidden (DASHED) edges — rendered cleanly underneath front faces & solid edges
  const dashedSegs = solved.segments.filter((s) => s.dashed);
  const solidSegs = solved.segments.filter((s) => !s.dashed);

  const renderSeg = (seg: (typeof solved.segments)[number]) => {
    const a = ptScreen.get(seg.from);
    const b = ptScreen.get(seg.to);
    if (!a || !b) return;
    const isDashed = seg.dashed;
    const isArrow = seg.arrow;
    const color = seg.isHighlighted && seg.color
      ? resolveSafeColor(seg.color)
      : isArrow
        ? '#D97706'
        : isDashed
          ? '#475569'
          : '#0F172A';
    const width = isArrow ? '2.65' : isDashed ? (seg.isHighlighted ? '2.1' : '1.85') : seg.isHighlighted ? '2.65' : '2.45';

    // Paint a subtle white overpass bridge under visible SOLID edges so crossings over hidden DASHED edges
    // show crisp textbook 3D depth (GeoGebra / TikZ standard).
    if (!isDashed) {
      elements.push(
        `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="#FFFFFF" stroke-width="5.0" stroke-opacity="0.76" stroke-linecap="round"/>`
      );
    }

    elements.push(
      `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" ${
        isDashed ? 'stroke-dasharray="7 5"' : ''
      } ${isArrow ? 'marker-end="url(#vecArrow)"' : ''}/>`
    );

    if (seg.label) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      // Offset label slightly outward perpendicular to segment
      let nx = -dy / d;
      let ny = dx / d;
      if ((mx + nx * 12 - figCenterX) ** 2 + (my + ny * 12 - figCenterY) ** 2 < (mx - figCenterX) ** 2 + (my - figCenterY) ** 2) {
        nx = -nx;
        ny = -ny;
      }
      elements.push(
        `<text x="${(mx + nx * 12).toFixed(1)}" y="${(my + ny * 12 + 4).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3.6" paint-order="stroke">${escapeXml(seg.label)}</text>`
      );
    }
  };

  dashedSegs.forEach(renderSeg);

  // Layer 3: Cross-section & subtle front fills
  renderPolyLayer('cross_section');
  renderPolyLayer('front');

  // Layer 4: Visible (SOLID) edges on top
  solidSegs.forEach(renderSeg);

  // Layer 5: True 3D perspective parallelogram right-angle symbols
  solved.rightAngles.forEach((ra) => {
    const color = ra.color ? resolveSafeColor(ra.color) : '#DC2626';
    const x1 = toX(ra.p1.u);
    const y1 = toY(ra.p1.v);
    const x2 = toX(ra.p2.u);
    const y2 = toY(ra.p2.v);
    const x3 = toX(ra.p3.u);
    const y3 = toY(ra.p3.v);
    elements.push(
      `<polyline points="${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${x3.toFixed(1)},${y3.toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>`
    );
  });

  // Layer 6: Angle arcs, polygon labels, and 3D annotations
  const angles = Array.isArray(spec.angles) ? spec.angles : [];
  angles.forEach((ang) => {
    const v = ptScreen.get(String(ang?.vertex || '').trim());
    const a = ptScreen.get(String(ang?.from || '').trim());
    const b = ptScreen.get(String(ang?.to || '').trim());
    if (!v || !a || !b) return;
    const da = Math.hypot(a.x - v.x, a.y - v.y);
    const db = Math.hypot(b.x - v.x, b.y - v.y);
    if (da < 10 || db < 10) return;
    const angA = Math.atan2(a.y - v.y, a.x - v.x);
    const angB = Math.atan2(b.y - v.y, b.x - v.x);
    let diff = angB - angA;
    while (diff <= -Math.PI) diff += Math.PI * 2;
    while (diff > Math.PI) diff -= Math.PI * 2;
    const r = Math.min(25, da * 0.32, db * 0.32);
    const sx = v.x + Math.cos(angA) * r;
    const sy = v.y + Math.sin(angA) * r;
    const ex = v.x + Math.cos(angB) * r;
    const ey = v.y + Math.sin(angB) * r;
    const sweepFlag = diff >= 0 ? 1 : 0;
    const color = ang.color ? resolveSafeColor(ang.color) : '#D97706';
    elements.push(
      `<path d="M ${sx.toFixed(1)} ${sy.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 ${sweepFlag} ${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="${color}" stroke-width="2"/>`
    );
    if (ang.label) {
      const midAng = angA + diff / 2;
      const lr = r + 15;
      elements.push(
        `<text x="${(v.x + Math.cos(midAng) * lr).toFixed(1)}" y="${(v.y + Math.sin(midAng) * lr + 4).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3.4" paint-order="stroke">${escapeXml(ang.label)}</text>`
      );
    }
  });

  solved.polygons.forEach((poly, idx) => {
    if (!poly.label) return;
    const coords = poly.points
      .map((lbl) => ptScreen.get(lbl))
      .filter((p): p is { x: number; y: number; depth: number; label: string } => Boolean(p));
    if (coords.length < 3) return;
    const cx = coords.reduce((s, c) => s + c.x, 0) / coords.length;
    const cy = coords.reduce((s, c) => s + c.y, 0) / coords.length;
    const fill = poly.fill ? resolveSafeColor(poly.fill, idx) : '#0F766E';
    elements.push(
      `<text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${fill}" stroke="#FFFFFF" stroke-width="3.4" paint-order="stroke">${escapeXml(poly.label)}</text>`
    );
  });

  const annotations = Array.isArray(spec.annotations) ? spec.annotations : [];
  annotations.forEach((ann) => {
    if (!ann?.text || !Number.isFinite(ann.x) || !Number.isFinite(ann.y)) return;
    const pr = solved.projectVec3({
      x: ann.x,
      y: ann.y,
      z: typeof ann.z === 'number' && Number.isFinite(ann.z) ? ann.z : 0,
    });
    const ax = Math.min(Math.max(toX(pr.u), 28), W - 28);
    const ay = Math.min(Math.max(toY(pr.v), 26), H - 52);
    const color = ann.color ? resolveSafeColor(ann.color) : '#334155';
    const anchor = ann.align === 'left' ? 'start' : ann.align === 'right' ? 'end' : 'middle';
    elements.push(
      `<text x="${ax.toFixed(1)}" y="${ay.toFixed(1)}" text-anchor="${anchor}" font-size="11.5" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3.4" paint-order="stroke">${escapeXml(ann.text.slice(0, 48))}</text>`
    );
  });

  // Layer 7: Vertices & collision-free outward labels (avoiding incident edge directions)
  const incidentAngles = new Map<string, number[]>();
  solved.segments.forEach((seg) => {
    const a = ptScreen.get(seg.from);
    const b = ptScreen.get(seg.to);
    if (!a || !b) return;
    const angAB = Math.atan2(b.y - a.y, b.x - a.x);
    const angBA = Math.atan2(a.y - b.y, a.x - b.x);
    if (!incidentAngles.has(seg.from)) incidentAngles.set(seg.from, []);
    if (!incidentAngles.has(seg.to)) incidentAngles.set(seg.to, []);
    incidentAngles.get(seg.from)!.push(angAB);
    incidentAngles.get(seg.to)!.push(angBA);
  });

  ptScreen.forEach((pt) => {
    const outwardAng = Math.atan2(pt.y - figCenterY, pt.x - figCenterX);
    const blocked = incidentAngles.get(pt.label) || [];
    let bestAng = outwardAng;
    let bestClearance = -Infinity;

    // Sample 12 candidate label directions and choose the one farthest from all incident edges
    // while preferring outward direction away from figure centroid
    for (let k = 0; k < 12; k += 1) {
      const cand = outwardAng + (k * Math.PI * 2) / 12;
      let minAngDiff = Math.PI;
      for (const bAng of blocked) {
        let diff = Math.abs(cand - bAng) % (Math.PI * 2);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff < minAngDiff) minAngDiff = diff;
      }
      const outwardBonus = Math.cos(cand - outwardAng) * 0.35;
      const score = minAngDiff + outwardBonus;
      if (score > bestClearance) {
        bestClearance = score;
        bestAng = cand;
      }
    }

    const labelDist = 17;
    const lx = Math.min(Math.max(pt.x + Math.cos(bestAng) * labelDist, 22), W - 22);
    const ly = Math.min(Math.max(pt.y + Math.sin(bestAng) * labelDist + 4, 24), H - 50);

    elements.push(
      `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3.8" fill="#0F172A" stroke="#FFFFFF" stroke-width="1.8"/>`
    );
    elements.push(
      `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="13.5" font-weight="800" fill="#0F172A" stroke="#FFFFFF" stroke-width="4.2" paint-order="stroke">${escapeXml(pt.label)}</text>`
    );
  });

  return wrapSvgFrame(W, H, spec.caption, elements.join(''));
}

function renderGeometryDiagram(spec: SlideVisualSpec): string {
  const W = 640;
  const H = 420;
  const padX = 64;
  const padT = 40;
  const padB = 56;
  const drawW = W - padX * 2;
  const drawH = H - padT - padB;
  const isRealWorld = spec.kind === 'real_world_model';
  const isLegacy3D = spec.kind === 'geometry_3d';

  const points = Array.isArray(spec.points)
    ? spec.points.filter((p) => p?.label && Number.isFinite(p.x) && Number.isFinite(p.y))
    : [];
  const circles = Array.isArray(spec.circles)
    ? spec.circles.filter((c) => Number.isFinite(c.cx) && Number.isFinite(c.cy) && Number.isFinite(c.r) && c.r > 0)
    : [];
  const ellipses = Array.isArray(spec.ellipses)
    ? spec.ellipses.filter(
        (e) =>
          Number.isFinite(e.cx) &&
          Number.isFinite(e.cy) &&
          Number.isFinite(e.rx) &&
          Number.isFinite(e.ry) &&
          e.rx > 0 &&
          e.ry > 0
      )
    : [];
  const annotations = Array.isArray(spec.annotations)
    ? spec.annotations.filter((a) => a?.text && Number.isFinite(a.x) && Number.isFinite(a.y))
    : [];
  const curves = Array.isArray(spec.curves) ? spec.curves.filter((c) => c?.expr) : [];

  if (
    points.length === 0 &&
    circles.length === 0 &&
    ellipses.length === 0 &&
    curves.length === 0
  ) {
    return renderFlowDiagram({
      ...spec,
      steps: [spec.caption || 'Hình học minh họa bài toán'],
    });
  }

  // Compute uniform aspect-preserving bounding box
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  if (spec.xRange && Number.isFinite(spec.xRange[0]) && Number.isFinite(spec.xRange[1]) && spec.xRange[1] > spec.xRange[0]) {
    minX = Math.min(minX, spec.xRange[0]);
    maxX = Math.max(maxX, spec.xRange[1]);
  }
  if (spec.yRange && Number.isFinite(spec.yRange[0]) && Number.isFinite(spec.yRange[1]) && spec.yRange[1] > spec.yRange[0]) {
    minY = Math.min(minY, spec.yRange[0]);
    maxY = Math.max(maxY, spec.yRange[1]);
  }

  points.forEach((p) => {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  });
  circles.forEach((c) => {
    minX = Math.min(minX, c.cx - c.r);
    maxX = Math.max(maxX, c.cx + c.r);
    minY = Math.min(minY, c.cy - c.r);
    maxY = Math.max(maxY, c.cy + c.r);
  });
  ellipses.forEach((e) => {
    minX = Math.min(minX, e.cx - e.rx);
    maxX = Math.max(maxX, e.cx + e.rx);
    minY = Math.min(minY, e.cy - e.ry);
    maxY = Math.max(maxY, e.cy + e.ry);
  });
  annotations.forEach((a) => {
    minX = Math.min(minX, a.x);
    maxX = Math.max(maxX, a.x);
    minY = Math.min(minY, a.y);
    maxY = Math.max(maxY, a.y);
  });

  if (!Number.isFinite(minX)) {
    minX = -5;
    maxX = 5;
  }
  if (!Number.isFinite(minY)) {
    minY = 0;
    maxY = 8;
  }

  const spanX = Math.max(maxX - minX, 2);
  const spanY = Math.max(maxY - minY, 2);
  const scale = Math.min(drawW / spanX, drawH / spanY) * 0.86;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const centerX = W / 2;
  const centerY = padT + drawH / 2;

  const toX = (x: number) => centerX + (x - midX) * scale;
  const toY = (y: number) => centerY - (y - midY) * scale;

  const elements: string[] = [];

  if (isRealWorld) {
    // Clean architectural / textbook modeling stage backdrop
    elements.push(
      `<rect x="18" y="16" width="${W - 36}" height="${H - 64}" rx="12" fill="url(#realWorldSky)"/>`
    );
    elements.push(
      `<line x1="26" y1="${H - 60}" x2="${W - 26}" y2="${H - 60}" stroke="#CBD5E1" stroke-width="1.2" stroke-dasharray="4 4"/>`
    );
  } else {
    // Faint blueprint dot grid background for academic precision feel
    for (let gx = 40; gx < W - 20; gx += 32) {
      for (let gy = 36; gy < H - 46; gy += 32) {
        elements.push(`<circle cx="${gx}" cy="${gy}" r="1" fill="#CBD5E1"/>`);
      }
    }
  }

  const ptMap = new Map<string, { x: number; y: number; rawX: number; rawY: number; label: string }>();
  points.forEach((p) => {
    ptMap.set(p.label.trim(), {
      x: toX(p.x),
      y: toY(p.y),
      rawX: p.x,
      rawY: p.y,
      label: p.label.trim(),
    });
  });

  const effectiveSpec = isLegacy3D
    ? { ...spec, polygons: sanitizeLegacy3DPolygons(spec.polygons) }
    : spec;
  const overlays = renderGeometryOverlays(effectiveSpec, ptMap, toX, toY, scale, scale);
  elements.push(...overlays.underLines);

  // Curves (e.g., parabolic arch bridge, projectile trajectory, suspension cable)
  if (curves.length > 0) {
    const curveMinX = spec.xRange?.[0] ?? minX;
    const curveMaxX = spec.xRange?.[1] ?? maxX;
    curves.forEach((curve, idx) => {
      const color = resolveSafeColor(curve.color, idx);
      const samples = 180;
      const paths: string[] = [];
      let segPts: string[] = [];
      let prevY: number | null = null;
      for (let s = 0; s <= samples; s += 1) {
        const x = curveMinX + (s / samples) * (curveMaxX - curveMinX);
        const y = evalMathExpr(curve.expr, x);
        const valid = Number.isFinite(y) && y >= minY - spanY * 1.5 && y <= maxY + spanY * 1.5;
        const jump = prevY !== null && Math.abs(y - prevY) > spanY * 1.4;
        if (!valid || jump) {
          if (segPts.length >= 2) paths.push(`M ${segPts.join(' L ')}`);
          segPts = [];
          prevY = null;
        } else {
          segPts.push(`${toX(x).toFixed(1)},${toY(y).toFixed(1)}`);
          prevY = y;
        }
      }
      if (segPts.length >= 2) paths.push(`M ${segPts.join(' L ')}`);
      if (paths.length > 0) {
        elements.push(
          `<path d="${paths.join(' ')}" fill="none" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`
        );
      }
    });
  }

  // Circles
  circles.forEach((c, idx) => {
    const color = DEFAULT_COLORS[(idx + 1) % DEFAULT_COLORS.length];
    elements.push(
      `<circle cx="${toX(c.cx).toFixed(1)}" cy="${toY(c.cy).toFixed(1)}" r="${(c.r * scale).toFixed(1)}" fill="${color}12" stroke="${color}" stroke-width="2.2" ${c.dashed ? 'stroke-dasharray="6 4"' : ''}/>`
    );
    if (c.label) {
      elements.push(
        `<text x="${toX(c.cx).toFixed(1)}" y="${(toY(c.cy + c.r) - 8).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3" paint-order="stroke">${escapeXml(c.label)}</text>`
      );
    }
  });

  // Segments / edges / vectors (with automatic frame completion + 2D visibility repair for legacy geometry_3d specs,
  // and always painting dashed hidden lines underneath solid visible lines!)
  const rawSegments = Array.isArray(spec.segments) ? spec.segments : [];
  const completedSegments = isLegacy3D
    ? ensureLegacy3DFrameEdges(points, rawSegments, spec.polygons, spec.faces)
    : rawSegments;
  const repairedSegments = isLegacy3D
    ? repairLegacy2DGeometry3DVisibility(points, completedSegments, ellipses.length)
    : completedSegments;
  const orderedSegments = [
    ...repairedSegments.filter((s) => Boolean(s?.dashed)),
    ...repairedSegments.filter((s) => !s?.dashed),
  ];

  orderedSegments.forEach((seg) => {
    const a = ptMap.get((seg.from || '').trim());
    const b = ptMap.get((seg.to || '').trim());
    if (!a || !b) return;
    const isArrow = Boolean(seg.arrow);
    const isDashed = Boolean(seg.dashed);
    const color = seg.color
      ? resolveSafeColor(seg.color)
      : isArrow
        ? '#D97706'
        : isDashed
          ? '#475569'
          : isLegacy3D
            ? '#0F172A'
            : '#1D4ED8';

    if (isLegacy3D && !isDashed) {
      elements.push(
        `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="#FFFFFF" stroke-width="4.8" stroke-opacity="0.74" stroke-linecap="round"/>`
      );
    }

    elements.push(
      `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${color}" stroke-width="${isArrow ? '2.8' : isDashed ? '1.9' : '2.45'}" stroke-linecap="round" ${isDashed ? 'stroke-dasharray="7 5"' : ''} ${isArrow ? 'marker-end="url(#vecArrow)"' : ''}/>`
    );

    if (seg.label) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - 8;
      elements.push(
        `<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="${color}" stroke="#FFFFFF" stroke-width="3.5" paint-order="stroke">${escapeXml(seg.label)}</text>`
      );
    }
  });

  elements.push(...overlays.overLines);

  // Vertices & outward-pushed labels so labels never collide with figure center
  ptMap.forEach((pt) => {
    const dx = pt.x - centerX;
    const dy = pt.y - centerY;
    const dist = Math.hypot(dx, dy) || 1;
    const ox = (dx / dist) * 16;
    const oy = (dy / dist) * 16;
    const lx = Math.min(Math.max(pt.x + ox, 24), W - 24);
    const ly = Math.min(Math.max(pt.y + oy + 4, 24), H - 52);

    elements.push(
      `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4" fill="#0F172A" stroke="#FFFFFF" stroke-width="1.8"/>`
    );
    elements.push(
      `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="13.5" font-weight="800" fill="#0F172A" stroke="#FFFFFF" stroke-width="4" paint-order="stroke">${escapeXml(pt.label)}</text>`
    );
  });

  const extraDefs = isRealWorld
    ? `<linearGradient id="realWorldSky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#F0F9FF"/>
        <stop offset="75%" stop-color="#FFFFFF"/>
        <stop offset="100%" stop-color="#F8FAFC"/>
      </linearGradient>`
    : '';

  return wrapSvgFrame(W, H, spec.caption, elements.join(''), extraDefs);
}

function renderNumberLine(spec: SlideVisualSpec): string {
  const W = 640;
  const H = 420;
  const marks = Array.isArray(spec.marks) && spec.marks.length > 0 ? spec.marks.slice(0, 6) : ['x₁', 'x₂'];
  const signs = Array.isArray(spec.signs) && spec.signs.length > 0 ? spec.signs : [];
  const lineY = 205;
  const startX = 64;
  const endX = W - 64;
  const span = endX - startX;

  const elements: string[] = [];

  // Title box for table/axis header
  elements.push(
    `<rect x="40" y="70" width="${W - 80}" height="240" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>`
  );
  elements.push(
    `<text x="58" y="106" font-size="13" font-weight="700" fill="#475569">Trục số &amp; Xét dấu</text>`
  );

  // Main real number axis
  elements.push(
    `<line x1="${startX}" y1="${lineY}" x2="${endX + 12}" y2="${lineY}" stroke="#1E293B" stroke-width="2.6" marker-end="url(#axisArrow)"/>`
  );
  elements.push(`<text x="${startX - 18}" y="${lineY + 5}" font-size="13" font-weight="700" fill="#475569">-∞</text>`);
  elements.push(`<text x="${endX + 18}" y="${lineY + 5}" font-size="13" font-weight="700" fill="#475569">+∞</text>`);

  const n = marks.length;
  const positions = marks.map((_, idx) => startX + ((idx + 1) / (n + 1)) * span);

  // Marks & vertical guidelines
  positions.forEach((px, idx) => {
    elements.push(
      `<line x1="${px.toFixed(1)}" y1="${lineY - 48}" x2="${px.toFixed(1)}" y2="${lineY + 58}" stroke="#94A3B8" stroke-width="1.3" stroke-dasharray="4 4"/>`
    );
    elements.push(
      `<circle cx="${px.toFixed(1)}" cy="${lineY}" r="5.5" fill="#1D4ED8" stroke="#FFFFFF" stroke-width="2"/>`
    );
    elements.push(
      `<text x="${px.toFixed(1)}" y="${lineY - 18}" text-anchor="middle" font-size="15" font-weight="800" fill="#0F172A">${escapeXml(marks[idx])}</text>`
    );
    elements.push(
      `<text x="${px.toFixed(1)}" y="${lineY + 42}" text-anchor="middle" font-size="13" font-weight="700" fill="#64748B">0</text>`
    );
  });

  // Interval sign pills
  const boundaries = [startX, ...positions, endX];
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const mid = (boundaries[i] + boundaries[i + 1]) / 2;
    const signText = (signs[i] || (i % 2 === 0 ? '+' : '-')).trim();
    const isPos = signText.includes('+');
    const isNeg = signText.includes('-') || signText.includes('−');
    const bg = isPos ? '#DCFCE7' : isNeg ? '#FFE4E6' : '#E0F2FE';
    const fg = isPos ? '#15803D' : isNeg ? '#BE123C' : '#0369A1';

    elements.push(
      `<rect x="${(mid - 22).toFixed(1)}" y="${lineY + 22}" width="44" height="30" rx="8" fill="${bg}" stroke="${fg}55" stroke-width="1.2"/>`
    );
    elements.push(
      `<text x="${mid.toFixed(1)}" y="${lineY + 42}" text-anchor="middle" font-size="18" font-weight="800" fill="${fg}">${escapeXml(signText)}</text>`
    );
  }

  return wrapSvgFrame(W, H, spec.caption, elements.join(''));
}

function renderFlowDiagram(spec: SlideVisualSpec): string {
  const W = 640;
  const H = 420;
  const steps =
    Array.isArray(spec.steps) && spec.steps.length > 0
      ? spec.steps.slice(0, 5)
      : [spec.caption || 'Bước 1: Xác định giả thiết', 'Bước 2: Áp dụng công thức', 'Bước 3: Kết luận'];

  const count = steps.length;
  const topPad = 36;
  const bottomPad = 56;
  const availH = H - topPad - bottomPad;
  const gap = 16;
  const boxH = Math.min(64, Math.floor((availH - gap * (count - 1)) / count));
  const totalH = boxH * count + gap * (count - 1);
  const startY = topPad + (availH - totalH) / 2;
  const boxX = 56;
  const boxW = W - 112;

  const elements: string[] = [];
  const palette = [
    { bg: '#EFF6FF', border: '#2563EB', badge: '#1D4ED8' },
    { bg: '#F0FDFA', border: '#0D9488', badge: '#0F766E' },
    { bg: '#FFFBEB', border: '#D97706', badge: '#B45309' },
    { bg: '#EEF2FF', border: '#4F46E5', badge: '#4338CA' },
    { bg: '#ECFDF5', border: '#059669', badge: '#047857' },
  ];

  steps.forEach((step, idx) => {
    const y = startY + idx * (boxH + gap);
    const theme = palette[idx % palette.length];
    elements.push(
      `<rect x="${boxX}" y="${y.toFixed(1)}" width="${boxW}" height="${boxH}" rx="12" fill="${theme.bg}" stroke="${theme.border}" stroke-width="1.8"/>`
    );
    elements.push(
      `<circle cx="${boxX + 26}" cy="${(y + boxH / 2).toFixed(1)}" r="13" fill="${theme.badge}"/>`
    );
    elements.push(
      `<text x="${boxX + 26}" y="${(y + boxH / 2 + 5).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="800" fill="#FFFFFF">${idx + 1}</text>`
    );

    const text = step.trim().slice(0, 64);
    elements.push(
      `<text x="${boxX + 52}" y="${(y + boxH / 2 + 5).toFixed(1)}" font-size="14" font-weight="700" fill="#0F172A">${escapeXml(text)}</text>`
    );

    if (idx < count - 1) {
      const ay1 = y + boxH + 1;
      const ay2 = y + boxH + gap - 3;
      elements.push(
        `<line x1="${W / 2}" y1="${ay1.toFixed(1)}" x2="${W / 2}" y2="${ay2.toFixed(1)}" stroke="#64748B" stroke-width="2" marker-end="url(#axisArrow)"/>`
      );
    }
  });

  return wrapSvgFrame(W, H, spec.caption, elements.join(''));
}

function splitShortLines(text: string, maxCharsPerLine: number, maxLines = 2): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxCharsPerLine) {
      cur += ' ' + w;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) {
    lines.push(cur.length > maxCharsPerLine + 4 ? cur.slice(0, maxCharsPerLine + 2) + '…' : cur);
  }
  return lines.length > 0 ? lines : [text.slice(0, maxCharsPerLine)];
}

function renderRoadmapStages(spec: SlideVisualSpec): string {
  const W = 640;
  const H = 420;
  const rawSteps =
    Array.isArray(spec.steps) && spec.steps.length > 0
      ? spec.steps.slice(0, 5)
      : ['Chặng 1: Khởi động', 'Chặng 2: Khám phá', 'Chặng 3: Vận dụng', 'Chặng 4: Về đích'];
  const n = rawSteps.length;
  const elements: string[] = [];

  // Rich night-sky / explorer backdrop inside diagram
  elements.push(`<rect x="16" y="16" width="${W - 32}" height="${H - 64}" rx="14" fill="url(#roadmapBg)"/>`);
  // Subtle geometric decorative rings
  elements.push(`<circle cx="${W - 58}" cy="64" r="46" fill="none" stroke="#60A5FA" stroke-opacity="0.18" stroke-width="1.5"/>`);
  elements.push(`<circle cx="62" cy="${H - 96}" r="36" fill="none" stroke="#FBBF24" stroke-opacity="0.2" stroke-width="1.5"/>`);

  // Compute alternating zig-zag / wave station coordinates
  const startX = 96;
  const endX = W - 96;
  const stations = rawSteps.map((label, idx) => {
    const t = n === 1 ? 0.5 : idx / (n - 1);
    const x = startX + t * (endX - startX);
    const y = idx % 2 === 0 ? 152 : 244;
    return { x, y, label };
  });

  // Smooth glowing winding road path connecting all stations
  if (stations.length >= 2) {
    let d = `M ${stations[0].x.toFixed(1)} ${stations[0].y.toFixed(1)}`;
    for (let i = 1; i < stations.length; i += 1) {
      const p0 = stations[i - 1];
      const p1 = stations[i];
      const midX = (p0.x + p1.x) / 2;
      d += ` C ${midX.toFixed(1)} ${p0.y.toFixed(1)}, ${midX.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    elements.push(`<path d="${d}" fill="none" stroke="#F59E0B" stroke-opacity="0.32" stroke-width="10" stroke-linecap="round"/>`);
    elements.push(`<path d="${d}" fill="none" stroke="#FDE047" stroke-width="3.5" stroke-dasharray="8 6" stroke-linecap="round"/>`);
  }

  const nodeColors = ['#38BDF8', '#34D399', '#FBBF24', '#F472B6', '#A78BFA'];

  stations.forEach((st, idx) => {
    const col = nodeColors[idx % nodeColors.length];
    const isTop = idx % 2 === 0;
    const cardW = n >= 5 ? 114 : n === 4 ? 132 : 158;
    const cardH = 74;
    const cardX = Math.min(Math.max(st.x - cardW / 2, 26), W - 26 - cardW);
    const cardY = isTop ? st.y - 102 : st.y + 28;

    // Connector tick
    elements.push(
      `<line x1="${st.x.toFixed(1)}" y1="${st.y.toFixed(1)}" x2="${st.x.toFixed(1)}" y2="${(isTop ? cardY + cardH : cardY).toFixed(1)}" stroke="${col}" stroke-width="2"/>`
    );

    // Glowing node circle
    elements.push(`<circle cx="${st.x.toFixed(1)}" cy="${st.y.toFixed(1)}" r="20" fill="${col}" fill-opacity="0.24"/>`);
    elements.push(`<circle cx="${st.x.toFixed(1)}" cy="${st.y.toFixed(1)}" r="14" fill="${col}" stroke="#0F172A" stroke-width="2.5"/>`);
    elements.push(
      `<text x="${st.x.toFixed(1)}" y="${(st.y + 5).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="800" fill="#0F172A">${idx + 1}</text>`
    );

    // Stage card
    elements.push(
      `<rect x="${cardX.toFixed(1)}" y="${cardY.toFixed(1)}" width="${cardW}" height="${cardH}" rx="10" fill="#1E293B" stroke="${col}" stroke-width="1.6"/>`
    );
    elements.push(
      `<text x="${(cardX + cardW / 2).toFixed(1)}" y="${(cardY + 18).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${col}">CHẶNG ${idx + 1}</text>`
    );

    const lines = splitShortLines(st.label.replace(/^(Chặng|Cửa ải|Bước)\s*\d+\s*[:.-]?\s*/i, ''), Math.floor(cardW / 7), 2);
    lines.forEach((line, lIdx) => {
      elements.push(
        `<text x="${(cardX + cardW / 2).toFixed(1)}" y="${(cardY + 38 + lIdx * 17).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#F8FAFC">${escapeXml(line)}</text>`
      );
    });
  });

  const extraDefs = `<linearGradient id="roadmapBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B1F54"/>
      <stop offset="100%" stop-color="#1E1B4B"/>
    </linearGradient>`;
  return wrapSvgFrame(W, H, spec.caption, elements.join(''), extraDefs);
}

function renderMindMap(spec: SlideVisualSpec): string {
  const W = 640;
  const H = 420;
  const cx = W / 2;
  const cy = 192;
  const branches =
    Array.isArray(spec.steps) && spec.steps.length > 0
      ? spec.steps.slice(0, 6)
      : ['Khái niệm cốt lõi', 'Công thức trọng tâm', 'Dạng bài mẫu', 'Ứng dụng thực tế'];
  const n = branches.length;
  const elements: string[] = [];

  // Subtle dot-grid stage background
  elements.push(`<rect x="16" y="16" width="${W - 32}" height="${H - 64}" rx="14" fill="#F8FAFC"/>`);
  elements.push(`<circle cx="${cx}" cy="${cy}" r="136" fill="none" stroke="#CBD5E1" stroke-dasharray="4 6" stroke-width="1.2"/>`);

  const branchColors = [
    { bg: '#EFF6FF', border: '#2563EB', text: '#1E3A8A' },
    { bg: '#F0FDFA', border: '#0D9488', text: '#115E59' },
    { bg: '#FFFBEB', border: '#D97706', text: '#92400E' },
    { bg: '#EEF2FF', border: '#4F46E5', text: '#3730A3' },
    { bg: '#FDF2F8', border: '#DB2777', text: '#9D174D' },
    { bg: '#ECFDF5', border: '#059669', text: '#065F46' },
  ];

  // Radial positions around center hub
  branches.forEach((branch, idx) => {
    const angle = -Math.PI / 2 + (idx / n) * Math.PI * 2;
    const rx = 205;
    const ry = 122;
    const nx = cx + Math.cos(angle) * rx;
    const ny = cy + Math.sin(angle) * ry;
    const col = branchColors[idx % branchColors.length];

    // Smooth Bezier branch line
    const ctrlX = cx + Math.cos(angle) * 95;
    const ctrlY = cy + Math.sin(angle) * 58;
    elements.push(
      `<path d="M ${cx} ${cy} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)}, ${nx.toFixed(1)} ${ny.toFixed(1)}" fill="none" stroke="${col.border}" stroke-width="2.6" stroke-opacity="0.75"/>`
    );

    const bw = 152;
    const bh = 54;
    const bx = Math.min(Math.max(nx - bw / 2, 24), W - 24 - bw);
    const by = Math.min(Math.max(ny - bh / 2, 24), H - 56 - bh);

    elements.push(
      `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="${bh}" rx="11" fill="${col.bg}" stroke="${col.border}" stroke-width="1.8"/>`
    );
    const lines = splitShortLines(branch, 20, 2);
    const startTextY = lines.length === 1 ? by + 31 : by + 23;
    lines.forEach((line, lIdx) => {
      elements.push(
        `<text x="${(bx + bw / 2).toFixed(1)}" y="${(startTextY + lIdx * 16).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="${col.text}">${escapeXml(line)}</text>`
      );
    });
  });

  // Central glowing hub
  elements.push(`<circle cx="${cx}" cy="${cy}" r="60" fill="#1D4ED8" fill-opacity="0.14"/>`);
  elements.push(`<circle cx="${cx}" cy="${cy}" r="50" fill="url(#hubGrad)" stroke="#F59E0B" stroke-width="2.5"/>`);
  const centerLines = splitShortLines(spec.caption || 'Trọng tâm', 13, 2);
  const cStartY = centerLines.length === 1 ? cy + 5 : cy - 3;
  centerLines.forEach((line, lIdx) => {
    elements.push(
      `<text x="${cx}" y="${cStartY + lIdx * 16}" text-anchor="middle" font-size="12.5" font-weight="800" fill="#FFFFFF">${escapeXml(line)}</text>`
    );
  });

  const extraDefs = `<linearGradient id="hubGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1E3A8A"/>
      <stop offset="100%" stop-color="#2563EB"/>
    </linearGradient>`;
  return wrapSvgFrame(W, H, spec.caption, elements.join(''), extraDefs);
}

function wrapSvgFrame(
  W: number,
  H: number,
  caption: string,
  innerContent: string,
  extraDefs = ''
): string {
  const safeCaption = escapeXml((caption || 'Hình minh họa Toán học').slice(0, 88));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Arial, Helvetica, sans-serif">
  <defs>
    <marker id="axisArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#334155"/>
    </marker>
    <marker id="vecArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#D97706"/>
    </marker>
    ${extraDefs}
  </defs>
  <rect x="0" y="0" width="${W}" height="${H}" rx="16" fill="#FFFFFF"/>
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="15" fill="none" stroke="#BFDBFE" stroke-width="2"/>
  ${innerContent}
  <rect x="16" y="${H - 38}" width="${W - 32}" height="28" rx="8" fill="#EFF6FF"/>
  <text x="${W / 2}" y="${H - 20}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1E3A8A">${safeCaption}</text>
</svg>`;
}

export function renderSlideVisualSvg(
  spec: SlideVisualSpec | undefined,
  overrideView?: SlideVisualViewAngle
): string | null {
  if (!spec || !spec.kind) return null;
  switch (spec.kind) {
    case 'coordinate_graph':
      return renderCoordinateGraph(spec);
    case 'geometry_3d':
      return hasTrue3DCoordinates(spec)
        ? renderGeometry3DDiagram(spec, overrideView)
        : renderGeometryDiagram(spec);
    case 'geometry_2d':
    case 'real_world_model':
      return renderGeometryDiagram(spec);
    case 'number_line':
      return renderNumberLine(spec);
    case 'flow_diagram':
      return renderFlowDiagram(spec);
    case 'roadmap_stages':
      return renderRoadmapStages(spec);
    case 'mind_map':
      return renderMindMap(spec);
    default:
      return null;
  }
}

/**
 * Rasterizes an SVG string into a crisp high-DPI PNG data URL using a browser canvas
 * so PowerPoint (.pptx) embeds it natively across all versions of Office / WPS / Google Slides.
 */
export async function svgStringToPngDataUrl(
  svgString: string,
  width = 1280,
  height = 840
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return '';
  }

  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Không thể dựng ảnh PNG từ hình vẽ SVG'));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Ensures every slide with a programmatic visualSpec gets a crisp raster PNG imageDataUrl
 * before sending the deck to /api/export/slides-pptx.
 */
export async function prepareDeckImagesForPptx(deck: SlideDeckData): Promise<SlideDeckData> {
  const updatedSlides = await Promise.all(
    deck.slides.map(async (slide) => {
      if (slide.imageDataUrl) return slide;
      if (!slide.visualSpec) return slide;
      const svg = renderSlideVisualSvg(slide.visualSpec);
      if (!svg) return slide;
      try {
        const pngDataUrl = await svgStringToPngDataUrl(svg, 1280, 840);
        if (!pngDataUrl) return slide;
        return {
          ...slide,
          imageDataUrl: pngDataUrl,
          imageCaption: slide.imageCaption || slide.visualSpec.caption,
        };
      } catch {
        return slide;
      }
    })
  );

  return {
    ...deck,
    slides: updatedSlides,
  };
}

/**
 * Rasterizes every question's visualSpec (question stem) AND solutionVisualSpec (answer key)
 * SVGs into crisp high-DPI PNG data URLs so Word (.docx) exams and answer keys display
 * mathematical diagrams cleanly in Office/WPS/Google Docs without losing uploaded custom images.
 */
export async function prepareQuestionsWithDiagramPngs(questions: Question[]): Promise<Question[]> {
  return Promise.all(
    questions.map(async (q) => {
      let nextImageDataUrl = q.imageDataUrl;
      let nextSolutionImageDataUrl = q.solutionImageDataUrl;

      if (!nextImageDataUrl && q.visualSpec) {
        const svg = renderSlideVisualSvg(q.visualSpec);
        if (svg) {
          try {
            const pngDataUrl = await svgStringToPngDataUrl(svg, 1120, 735);
            if (pngDataUrl) nextImageDataUrl = pngDataUrl;
          } catch {
            // keep undefined, Word exporter falls back to SVG
          }
        }
      }

      if (!nextSolutionImageDataUrl && q.solutionVisualSpec) {
        const svg = renderSlideVisualSvg(q.solutionVisualSpec);
        if (svg) {
          try {
            const pngDataUrl = await svgStringToPngDataUrl(svg, 1120, 735);
            if (pngDataUrl) nextSolutionImageDataUrl = pngDataUrl;
          } catch {
            // keep undefined, Word exporter falls back to SVG
          }
        }
      }

      if (
        nextImageDataUrl === q.imageDataUrl &&
        nextSolutionImageDataUrl === q.solutionImageDataUrl
      ) {
        return q;
      }

      return {
        ...q,
        ...(nextImageDataUrl ? { imageDataUrl: nextImageDataUrl } : {}),
        ...(nextSolutionImageDataUrl ? { solutionImageDataUrl: nextSolutionImageDataUrl } : {}),
      };
    })
  );
}

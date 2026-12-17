import type {
  SlideVisualFace,
  SlideVisualPoint,
  SlideVisualPolygon,
  SlideVisualSegment,
  SlideVisualSpec,
  SlideVisualViewAngle,
} from '../types.ts';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Point3D extends Vec3 {
  label: string;
}

export interface HullFace3D {
  /** Vertex labels in CCW order when viewed from outside the polyhedron */
  labels: string[];
  vertices: Vec3[];
  normal: Vec3;
  /** Plane offset: dot(normal, p) = d for all p on the face */
  d: number;
  frontFacing: boolean;
  /** Optional styling from spec.faces / spec.polygons */
  fill?: string;
  opacity?: number;
  label?: string;
}

export interface ProjectedPoint2D {
  label: string;
  /** Camera-space 2D coordinates (u right, v up) */
  u: number;
  v: number;
  /** Depth along camera viewing vector (larger = closer to viewer) */
  depth: number;
  raw: Vec3;
}

export interface SolvedSegment3D {
  from: string;
  to: string;
  dashed: boolean;
  arrow: boolean;
  color?: string;
  label?: string;
  /** True if segment is a user/AI highlighted auxiliary line (e.g., red altitude, teal cross-section) */
  isHighlighted: boolean;
}

export interface SolvedRightAngle3D {
  p1: { u: number; v: number };
  p2: { u: number; v: number };
  p3: { u: number; v: number };
  color?: string;
}

export interface SolvedPolygon3D {
  points: string[];
  fill?: string;
  opacity: number;
  label?: string;
  /** 'back' draws beneath dashed lines, 'cross_section' draws over dashed lines, 'front' draws lightly under solid lines */
  layer: 'back' | 'cross_section' | 'front';
}

export interface Solved3DScene {
  points: Map<string, ProjectedPoint2D>;
  segments: SolvedSegment3D[];
  polygons: SolvedPolygon3D[];
  rightAngles: SolvedRightAngle3D[];
  faces: HullFace3D[];
  azimuthDeg: number;
  elevationDeg: number;
  bounds: { minU: number; maxU: number; minV: number; maxV: number };
  projectVec3: (p: Vec3) => { u: number; v: number; depth: number };
}

const EPS = 1e-5;
const AXIS_LABEL_RE = /^(?:[xyz]|O[xyz]|-?[xyz])$/i;

function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scale3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function len3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

function norm3(a: Vec3): Vec3 {
  const l = len3(a);
  if (l < 1e-9) return { x: 0, y: 0, z: 0 };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

function edgeKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/**
 * Checks whether a SlideVisualSpec contains genuine 3D Cartesian coordinates (x, y, z)
 * spanning non-zero depth/height so it should be projected by the mathematical 3D engine.
 */
export function hasTrue3DCoordinates(spec: SlideVisualSpec | undefined): boolean {
  if (!spec || spec.kind !== 'geometry_3d') return false;
  if (!Array.isArray(spec.points) || spec.points.length < 3) return false;
  const zVals: number[] = [];
  for (const p of spec.points) {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && typeof p.z === 'number' && Number.isFinite(p.z)) {
      zVals.push(p.z);
    }
  }
  if (zVals.length < 3) return false;
  const minZ = Math.min(...zVals);
  const maxZ = Math.max(...zVals);
  return maxZ - minZ > 1e-4;
}

/**
 * Builds an orthonormal right-handed camera basis (R = right, U = up, V = toward camera)
 * matching standard Vietnamese THPT 3D textbook projection where +z points straight up.
 */
function buildCameraBasis(azimuthDeg: number, elevationDeg: number): { R: Vec3; U: Vec3; V: Vec3 } {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const cosEl = Math.cos(el);
  const sinEl = Math.sin(el);
  const cosAz = Math.cos(az);
  const sinAz = Math.sin(az);

  const V: Vec3 = { x: cosEl * cosAz, y: cosEl * sinAz, z: sinEl };
  const R: Vec3 = { x: -sinAz, y: cosAz, z: 0 };
  const U: Vec3 = cross3(V, R);
  return { R, U, V };
}

/** 2D convex hull (Monotone Chain) returning vertices in CCW order */
export function convexHull2D<T extends { x: number; y: number }>(pts: T[]): T[] {
  if (pts.length <= 2) return pts.slice();
  const sorted = pts.slice().sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross2 = (o: T, a: T, b: T) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: T[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-7) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: T[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-7) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Point-in-convex-polygon test in 2D (works for either CW or CCW winding) */
function pointInPolygon2D(
  px: number,
  py: number,
  poly: Array<{ u: number; v: number }>,
  tol = 1e-4
): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const c = (b.u - a.u) * (py - a.v) - (b.v - a.v) * (px - a.u);
    if (c > tol) pos += 1;
    else if (c < -tol) neg += 1;
    if (pos > 0 && neg > 0) return false;
  }
  return pos > 0 || neg > 0;
}

/** Point-in-or-on-boundary test in 2D for checking whether a point lies inside a face */
function pointOnOrInPolygon2D(
  px: number,
  py: number,
  poly: Array<{ u: number; v: number }>,
  tol = 1e-2
): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const edgeLen = Math.hypot(b.u - a.u, b.v - a.v) || 1;
    const c = ((b.u - a.u) * (py - a.v) - (b.v - a.v) * (px - a.u)) / edgeLen;
    if (c > tol) pos += 1;
    else if (c < -tol) neg += 1;
    if (pos > 0 && neg > 0) return false;
  }
  return true;
}

/**
 * Exact 3D convex hull for small polyhedra (N <= 20):
 * Finds all supporting planes, merges coplanar facets, and returns maximal CCW polygonal faces
 * with outward-pointing unit normals.
 */
function computeConvexHull3D(points: Point3D[]): HullFace3D[] {
  const n = points.length;
  if (n < 4) return [];

  // Centroid of all points for guaranteed outward normal orientation
  const centroid: Vec3 = {
    x: points.reduce((s, p) => s + p.x, 0) / n,
    y: points.reduce((s, p) => s + p.y, 0) / n,
    z: points.reduce((s, p) => s + p.z, 0) / n,
  };

  // Scale tolerance relative to polyhedron diameter
  let maxDist = 1;
  for (const p of points) {
    maxDist = Math.max(maxDist, len3(sub3(p, centroid)));
  }
  const planeTol = maxDist * 1e-3;

  const uniquePlanes: Array<{ normal: Vec3; d: number }> = [];

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      for (let k = j + 1; k < n; k += 1) {
        const ab = sub3(points[j], points[i]);
        const ac = sub3(points[k], points[i]);
        const rawN = cross3(ab, ac);
        const area2 = len3(rawN);
        if (area2 < maxDist * maxDist * 1e-5) continue;

        let normal = scale3(rawN, 1 / area2);
        let d = dot3(normal, points[i]);

        // Check whether all points lie on one side of this plane
        let hasPos = false;
        let hasNeg = false;
        for (let m = 0; m < n; m += 1) {
          const signed = dot3(normal, points[m]) - d;
          if (signed > planeTol) hasPos = true;
          else if (signed < -planeTol) hasNeg = true;
          if (hasPos && hasNeg) break;
        }
        if (hasPos && hasNeg) continue;

        // Orient normal outward (so all points satisfy dot(n, p) <= d + planeTol)
        if (hasPos) {
          normal = scale3(normal, -1);
          d = -d;
        } else if (!hasNeg) {
          // All points are coplanar — not a 3D solid
          continue;
        }

        // Deduplicate supporting planes
        const exists = uniquePlanes.some(
          (pl) => dot3(pl.normal, normal) > 0.9985 && Math.abs(pl.d - d) < planeTol * 4
        );
        if (!exists) {
          uniquePlanes.push({ normal, d });
        }
      }
    }
  }

  const faces: HullFace3D[] = [];
  for (const pl of uniquePlanes) {
    // Collect all vertices lying on this supporting plane
    const coplanar = points.filter((p) => Math.abs(dot3(pl.normal, p) - pl.d) <= planeTol * 3);
    if (coplanar.length < 3) continue;

    // Build orthonormal tangent basis (t1, t2) on the plane with t1 × t2 = normal
    const ref: Vec3 = Math.abs(pl.normal.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    const t1 = norm3(cross3(ref, pl.normal));
    const t2 = cross3(pl.normal, t1);

    const origin = coplanar[0];
    const projected2D = coplanar.map((p) => {
      const rel = sub3(p, origin);
      return {
        x: dot3(rel, t1),
        y: dot3(rel, t2),
        pt: p,
      };
    });

    const hull2D = convexHull2D(projected2D);
    if (hull2D.length < 3) continue;

    // Verify CCW winding relative to outward normal
    const v0 = hull2D[0].pt;
    const v1 = hull2D[1].pt;
    const v2 = hull2D[2].pt;
    const winding = dot3(cross3(sub3(v1, v0), sub3(v2, v0)), pl.normal);
    const ordered = winding >= 0 ? hull2D : hull2D.slice().reverse();

    faces.push({
      labels: ordered.map((item) => item.pt.label),
      vertices: ordered.map((item) => ({ x: item.pt.x, y: item.pt.y, z: item.pt.z })),
      normal: pl.normal,
      d: pl.d,
      frontFacing: false,
    });
  }

  return faces;
}

/** Verifies whether a set of faces forms a watertight closed polyhedron (every undirected edge shared by >= 2 faces) */
function isClosedManifold(faces: HullFace3D[]): boolean {
  if (faces.length < 4) return false;
  const edgeCounts = new Map<string, number>();
  for (const face of faces) {
    const n = face.labels.length;
    if (n < 3) return false;
    for (let i = 0; i < n; i += 1) {
      const a = face.labels[i];
      const b = face.labels[(i + 1) % n];
      if (a === b) continue;
      const key = edgeKey(a, b);
      edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
    }
  }
  if (edgeCounts.size < 6) return false;
  for (const count of edgeCounts.values()) {
    if (count < 2) return false;
  }
  return true;
}

/** Builds HullFace3D objects from explicit spec.faces, sorting vertices cyclically and auto-orienting normals outward */
function buildExplicitFaces(
  rawFaces: SlideVisualFace[],
  pt3Map: Map<string, Point3D>
): HullFace3D[] {
  const referenced = new Map<string, Point3D>();
  const validRaw: Array<{ face: SlideVisualFace; pts: Point3D[] }> = [];

  for (const f of rawFaces) {
    if (!Array.isArray(f?.points) || f.points.length < 3) continue;
    const pts: Point3D[] = [];
    const seenInFace = new Set<string>();
    for (const lbl of f.points) {
      const cleanLbl = String(lbl || '').trim();
      if (!cleanLbl || seenInFace.has(cleanLbl)) continue;
      const p = pt3Map.get(cleanLbl);
      if (p) {
        seenInFace.add(cleanLbl);
        pts.push(p);
        referenced.set(p.label, p);
      }
    }
    if (pts.length >= 3) validRaw.push({ face: f, pts });
  }

  if (validRaw.length < 4 || referenced.size < 4) return [];

  const allVerts = Array.from(referenced.values());
  const centroid: Vec3 = {
    x: allVerts.reduce((s, p) => s + p.x, 0) / allVerts.length,
    y: allVerts.reduce((s, p) => s + p.y, 0) / allVerts.length,
    z: allVerts.reduce((s, p) => s + p.z, 0) / allVerts.length,
  };

  const result: HullFace3D[] = [];
  for (const { face, pts } of validRaw) {
    // Face centroid
    const fCenter: Vec3 = {
      x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
      y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
      z: pts.reduce((s, p) => s + p.z, 0) / pts.length,
    };

    // Compute plane normal robustly (Newell first; fall back to best non-collinear triplet if AI gave bowtie order)
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const cur = pts[i];
      const nxt = pts[(i + 1) % pts.length];
      nx += (cur.y - nxt.y) * (cur.z + nxt.z);
      ny += (cur.z - nxt.z) * (cur.x + nxt.x);
      nz += (cur.x - nxt.x) * (cur.y + nxt.y);
    }
    let normal = norm3({ x: nx, y: ny, z: nz });
    if (len3(normal) < 0.5) {
      let bestArea = 0;
      let bestN: Vec3 = { x: 0, y: 0, z: 0 };
      for (let i = 0; i < pts.length; i += 1) {
        for (let j = i + 1; j < pts.length; j += 1) {
          for (let k = j + 1; k < pts.length; k += 1) {
            const c = cross3(sub3(pts[j], pts[i]), sub3(pts[k], pts[i]));
            const area = len3(c);
            if (area > bestArea) {
              bestArea = area;
              bestN = c;
            }
          }
        }
      }
      normal = norm3(bestN);
    }
    if (len3(normal) < 0.5) continue;

    // Ensure outward normal points away from solid centroid
    if (dot3(normal, sub3(fCenter, centroid)) < 0) {
      normal = scale3(normal, -1);
    }

    // Sort coplanar face vertices cyclically (CCW around outward normal) to eliminate bowtie quads
    const ref: Vec3 = Math.abs(normal.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    const t1 = norm3(cross3(ref, normal));
    const t2 = cross3(normal, t1);
    const orderedPts = pts
      .map((p) => {
        const rel = sub3(p, fCenter);
        return { p, ang: Math.atan2(dot3(rel, t2), dot3(rel, t1)) };
      })
      .sort((a, b) => a.ang - b.ang)
      .map((item) => item.p);

    const d = dot3(normal, fCenter);

    result.push({
      labels: orderedPts.map((p) => p.label),
      vertices: orderedPts.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      normal,
      d,
      frontFacing: false,
      fill: face.fill,
      opacity: face.opacity,
      label: face.label,
    });
  }

  return isClosedManifold(result) ? result : [];
}

/** Distance from point P to segment AB in 2D */
function pointToSegmentDist2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Evaluates a curated grid of textbook-friendly viewing angles and selects the angle
 * that maximizes vertex separation and vertex-to-edge clarity (prevents overlapping lines).
 */
function pickOptimalTextbookView(
  points: Point3D[],
  segments: Array<{ from: string; to: string }>
): { azimuthDeg: number; elevationDeg: number } {
  const candidates: Array<{ az: number; el: number; pref: number }> = [
    { az: -28, el: 22, pref: 0.045 },
    { az: -34, el: 21, pref: 0.042 },
    { az: -22, el: 23, pref: 0.038 },
    { az: -40, el: 24, pref: 0.032 },
    { az: -48, el: 22, pref: 0.028 },
    { az: -16, el: 20, pref: 0.026 },
    { az: -12, el: 24, pref: 0.022 },
    { az: 26, el: 22, pref: 0.032 },
    { az: 34, el: 22, pref: 0.028 },
    { az: 42, el: 21, pref: 0.024 },
    { az: 20, el: 24, pref: 0.022 },
    { az: -28, el: 28, pref: 0.032 },
    { az: -32, el: 17, pref: 0.024 },
  ];

  // Build adjacency map once to penalize visually overlapping incident edges
  const incidentAdj = new Map<string, string[]>();
  for (const seg of segments) {
    if (!incidentAdj.has(seg.from)) incidentAdj.set(seg.from, []);
    if (!incidentAdj.has(seg.to)) incidentAdj.set(seg.to, []);
    incidentAdj.get(seg.from)!.push(seg.to);
    incidentAdj.get(seg.to)!.push(seg.from);
  }

  const minZ = Math.min(...points.map((p) => p.z));
  const basePts = points.filter((p) => Math.abs(p.z - minZ) < 1e-2);

  let bestScore = -Infinity;
  let best = { azimuthDeg: -28, elevationDeg: 22 };

  for (const cand of candidates) {
    const { R, U } = buildCameraBasis(cand.az, cand.el);
    const proj = new Map<string, { u: number; v: number }>();
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (const p of points) {
      const u = dot3(p, R);
      const v = dot3(p, U);
      proj.set(p.label, { u, v });
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const span = Math.max(maxU - minU, maxV - minV, 1e-4);

    // 1. Minimum pairwise vertex separation (normalized)
    let minVertDist = Infinity;
    for (let i = 0; i < points.length; i += 1) {
      const a = proj.get(points[i].label)!;
      for (let j = i + 1; j < points.length; j += 1) {
        const b = proj.get(points[j].label)!;
        const d = Math.hypot(a.u - b.u, a.v - b.v) / span;
        if (d < minVertDist) minVertDist = d;
      }
    }

    // 2. Minimum clearance from every vertex to every non-incident edge (prevents edge passing over a vertex)
    let minEdgeClearance = Infinity;
    for (const seg of segments) {
      const a = proj.get(seg.from);
      const b = proj.get(seg.to);
      if (!a || !b) continue;
      for (const p of points) {
        if (p.label === seg.from || p.label === seg.to) continue;
        const pp = proj.get(p.label)!;
        const d = pointToSegmentDist2D(pp.u, pp.v, a.u, a.v, b.u, b.v) / span;
        if (d < minEdgeClearance) minEdgeClearance = d;
      }
    }
    if (!Number.isFinite(minEdgeClearance)) minEdgeClearance = minVertDist;

    // 3. Minimum angular separation between distinct incident edges at every vertex (avoids overlapping rays)
    let minEdgeAngleRad = Math.PI;
    for (const [vLbl, nbrs] of incidentAdj.entries()) {
      const vp = proj.get(vLbl);
      if (!vp || nbrs.length < 2) continue;
      const dirs: number[] = [];
      for (const nLbl of nbrs) {
        const np = proj.get(nLbl);
        if (!np) continue;
        if (Math.hypot(np.u - vp.u, np.v - vp.v) < span * 1e-3) continue;
        dirs.push(Math.atan2(np.v - vp.v, np.u - vp.u));
      }
      for (let i = 0; i < dirs.length; i += 1) {
        for (let j = i + 1; j < dirs.length; j += 1) {
          let diff = Math.abs(dirs[i] - dirs[j]) % (Math.PI * 2);
          if (diff > Math.PI) diff = Math.PI * 2 - diff;
          if (diff < minEdgeAngleRad) minEdgeAngleRad = diff;
        }
      }
    }
    const collinearPenalty = minEdgeAngleRad < 0.18 ? (0.18 - minEdgeAngleRad) * 1.4 : 0;

    // 4. Base vertical spread so base polygon looks nicely open in perspective
    let baseSpread = 0.2;
    if (basePts.length >= 3) {
      const bVs = basePts.map((p) => proj.get(p.label)!.v);
      baseSpread = (Math.max(...bVs) - Math.min(...bVs)) / span;
    }

    const score =
      Math.min(minVertDist, 0.28) * 1.4 +
      Math.min(minEdgeClearance, 0.16) * 2.2 +
      Math.min(baseSpread, 0.35) * 0.55 -
      collinearPenalty +
      cand.pref;

    if (score > bestScore) {
      bestScore = score;
      best = { azimuthDeg: cand.az, elevationDeg: cand.el };
    }
  }

  return best;
}

/**
 * Projects a true-3D SlideVisualSpec using exact camera geometry, back-face culling,
 * and 3D ray-against-front-face occlusion testing so solid (nét liền) and dashed (nét đứt)
 * lines are 100% mathematically accurate from every viewing angle.
 */
export function solve3DGeometryScene(
  spec: SlideVisualSpec,
  overrideView?: SlideVisualViewAngle
): Solved3DScene | null {
  if (!hasTrue3DCoordinates(spec)) return null;

  const pt3Map = new Map<string, Point3D>();
  const allPoints: Point3D[] = [];
  for (const p of spec.points || []) {
    if (!p?.label || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const label = p.label.trim();
    if (!label || pt3Map.has(label)) continue;
    const pt: Point3D = {
      label,
      x: Number(p.x),
      y: Number(p.y),
      z: typeof p.z === 'number' && Number.isFinite(p.z) ? Number(p.z) : 0,
    };
    pt3Map.set(label, pt);
    allPoints.push(pt);
  }
  if (allPoints.length < 3) return null;

  const rawSegments = Array.isArray(spec.segments) ? spec.segments : [];
  const validSegments = rawSegments
    .map((s) => ({
      from: String(s?.from || '').trim(),
      to: String(s?.to || '').trim(),
      dashed: Boolean(s?.dashed),
      arrow: Boolean(s?.arrow),
      color: s?.color,
      label: s?.label,
    }))
    .filter((s) => s.from && s.to && s.from !== s.to && pt3Map.has(s.from) && pt3Map.has(s.to));

  // Include all non-axis 3D points as hull candidates so polyhedron vertices are NEVER dropped
  // even when AI only lists auxiliary segments (e.g., cross-section MN) without listing structural edges.
  const arrowOnlyTargets = new Set<string>();
  const nonArrowConnected = new Set<string>();
  for (const seg of validSegments) {
    if (seg.arrow) {
      arrowOnlyTargets.add(seg.to);
    } else {
      nonArrowConnected.add(seg.from);
      nonArrowConnected.add(seg.to);
    }
  }
  const solidCandidates = allPoints.filter(
    (p) =>
      !AXIS_LABEL_RE.test(p.label) &&
      !(arrowOnlyTargets.has(p.label) && !nonArrowConnected.has(p.label))
  );

  // Build watertight oriented 3D hull faces (validated explicit spec.faces preferred; otherwise exact 3D convex hull)
  let hullFaces: HullFace3D[] = [];
  if (Array.isArray(spec.faces) && spec.faces.length >= 4) {
    hullFaces = buildExplicitFaces(spec.faces, pt3Map);
  }
  if (hullFaces.length < 4 && solidCandidates.length >= 4) {
    hullFaces = computeConvexHull3D(solidCandidates);
  }

  // ALWAYS guarantee every structural polyhedron edge from hullFaces is present in workingSegments
  // (deduplicated by unordered vertex pair so explicit AI color/label/style on an edge is preserved).
  const workingSegments = [...validSegments];
  if (hullFaces.length >= 4) {
    const existingEdges = new Set<string>(
      workingSegments.map((s) => edgeKey(s.from, s.to))
    );
    for (const face of hullFaces) {
      for (let i = 0; i < face.labels.length; i += 1) {
        const a = face.labels[i];
        const b = face.labels[(i + 1) % face.labels.length];
        if (a === b) continue;
        const key = edgeKey(a, b);
        if (!existingEdges.has(key)) {
          existingEdges.add(key);
          workingSegments.push({
            from: a,
            to: b,
            dashed: false,
            arrow: false,
            color: undefined,
            label: undefined,
          });
        }
      }
    }
  }

  // Determine viewing angle
  const explicitAz = overrideView?.azimuthDeg ?? spec.viewAngle?.azimuthDeg;
  const explicitEl = overrideView?.elevationDeg ?? spec.viewAngle?.elevationDeg;
  const optimalView = pickOptimalTextbookView(
    solidCandidates.length >= 4 ? solidCandidates : allPoints,
    workingSegments
  );
  const azimuthDeg = typeof explicitAz === 'number' && Number.isFinite(explicitAz) ? explicitAz : optimalView.azimuthDeg;
  const elevationDeg = typeof explicitEl === 'number' && Number.isFinite(explicitEl) ? explicitEl : optimalView.elevationDeg;

  const { R, U, V } = buildCameraBasis(azimuthDeg, elevationDeg);
  const projectVec3 = (p: Vec3) => ({
    u: dot3(p, R),
    v: dot3(p, U),
    depth: dot3(p, V),
  });

  // Project all 3D points
  const projectedMap = new Map<string, ProjectedPoint2D>();
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  for (const p of allPoints) {
    const pr = projectVec3(p);
    projectedMap.set(p.label, {
      label: p.label,
      u: pr.u,
      v: pr.v,
      depth: pr.depth,
      raw: { x: p.x, y: p.y, z: p.z },
    });
    if (pr.u < minU) minU = pr.u;
    if (pr.u > maxU) maxU = pr.u;
    if (pr.v < minV) minV = pr.v;
    if (pr.v > maxV) maxV = pr.v;
  }

  // Classify front-facing vs back-facing hull faces & precompute projected 2D face polygons
  const maxSpan3D = Math.max(
    1,
    ...allPoints.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)))
  );
  const planeDistTol = maxSpan3D * 2e-3;
  const depthTol = maxSpan3D * 2.5e-3;

  const projectedFaces = hullFaces.map((face) => {
    const frontFacing = dot3(face.normal, V) > 1e-4;
    face.frontFacing = frontFacing;
    const poly2D = face.vertices.map((v) => {
      const pr = projectVec3(v);
      return { u: pr.u, v: pr.v };
    });
    return { face, poly2D };
  });

  const frontFaces = projectedFaces.filter((pf) => pf.face.frontFacing);
  const backFaces = projectedFaces.filter((pf) => !pf.face.frontFacing);

  const isPointOnFaceBoundaryOrInterior = (
    p3: Vec3,
    pf: { face: HullFace3D; poly2D: Array<{ u: number; v: number }> }
  ): boolean => {
    if (Math.abs(dot3(pf.face.normal, p3) - pf.face.d) > planeDistTol) return false;
    const pr = projectVec3(p3);
    return pointOnOrInPolygon2D(pr.u, pr.v, pf.poly2D, maxSpan3D * 1.5e-2);
  };

  // Determine exact visibility for EVERY 3D segment
  const sampleTs = [0.12, 0.25, 0.38, 0.5, 0.62, 0.75, 0.88];
  const solvedSegments: SolvedSegment3D[] = workingSegments.map((seg) => {
    const a3 = pt3Map.get(seg.from)!;
    const b3 = pt3Map.get(seg.to)!;
    const mid3 = scale3(add3(a3, b3), 0.5);

    const isHighlighted = Boolean(
      seg.color &&
        !/^#?(?:0F172A|1E293B|1E3A8A|1D4ED8|334155|475569|64748B|000000)$/i.test(seg.color.trim())
    );

    // If no closed 3D solid hull exists (e.g., pure Oxyz vectors only), preserve original dashed flag
    if (hullFaces.length < 4 || seg.arrow) {
      return {
        from: seg.from,
        to: seg.to,
        dashed: seg.dashed,
        arrow: seg.arrow,
        color: seg.color,
        label: seg.label,
        isHighlighted,
      };
    }

    // Check 1: Does the segment lie on ANY front-facing face of the convex solid?
    // By convexity, any segment lying on a front-facing outer face is 100% visible (SOLID).
    const onFrontFace = frontFaces.some(
      (pf) =>
        isPointOnFaceBoundaryOrInterior(a3, pf) &&
        isPointOnFaceBoundaryOrInterior(b3, pf) &&
        isPointOnFaceBoundaryOrInterior(mid3, pf)
    );
    if (onFrontFace) {
      return {
        from: seg.from,
        to: seg.to,
        dashed: false,
        arrow: seg.arrow,
        color: seg.color,
        label: seg.label,
        isHighlighted,
      };
    }

    // Check 2: Does the segment lie strictly on back-facing face(s) ONLY (not on any front face)?
    const onBackFaceOnly = backFaces.some(
      (pf) =>
        isPointOnFaceBoundaryOrInterior(a3, pf) &&
        isPointOnFaceBoundaryOrInterior(b3, pf) &&
        isPointOnFaceBoundaryOrInterior(mid3, pf)
    );
    if (onBackFaceOnly) {
      return {
        from: seg.from,
        to: seg.to,
        dashed: true,
        arrow: seg.arrow,
        color: seg.color,
        label: seg.label,
        isHighlighted,
      };
    }

    // Check 3: Ray-cast interior sample points toward the camera against all front-facing hull faces
    // Handles internal altitudes (SH, SO), internal diagonals (AC, BD), cross-section edges (MN), etc.
    let occludedSamples = 0;
    for (const t of sampleTs) {
      const sample3 = add3(a3, scale3(sub3(b3, a3), t));
      const pr = projectVec3(sample3);

      let sampleOccluded = false;
      for (const pf of frontFaces) {
        const denom = dot3(pf.face.normal, V);
        if (denom <= 1e-5) continue;
        if (!pointInPolygon2D(pr.u, pr.v, pf.poly2D, 1e-5)) continue;
        // Ray X(s) = sample3 + s * V hits face plane at s = (d - n·sample3) / (n·V)
        // s > 0 means the front-facing face lies strictly CLOSER to the camera than sample3!
        const s = (pf.face.d - dot3(pf.face.normal, sample3)) / denom;
        if (s > depthTol) {
          sampleOccluded = true;
          break;
        }
      }
      if (sampleOccluded) occludedSamples += 1;
    }

    return {
      from: seg.from,
      to: seg.to,
      dashed: occludedSamples >= 2,
      arrow: seg.arrow,
      color: seg.color,
      label: seg.label,
      isHighlighted,
    };
  });

  // Classify polygons (base/back shading, cross-sections, front faces) so dashed lines are NEVER obscured
  const solvedPolygons: SolvedPolygon3D[] = [];
  const rawPolygons = Array.isArray(spec.polygons) ? spec.polygons : [];

  const matchesHullFace = (polyLabels: string[]): HullFace3D | undefined => {
    const set = new Set(polyLabels);
    return hullFaces.find((hf) => {
      if (hf.labels.length !== set.size) return false;
      return hf.labels.every((l) => set.has(l));
    });
  };

  for (const poly of rawPolygons) {
    if (!Array.isArray(poly?.points) || poly.points.length < 3) continue;
    const cleanPts = poly.points.map((l) => String(l || '').trim()).filter((l) => projectedMap.has(l));
    if (cleanPts.length < 3) continue;

    const matchedHull = matchesHullFace(cleanPts);
    if (matchedHull) {
      solvedPolygons.push({
        points: cleanPts,
        fill: poly.fill,
        opacity: Math.min(matchedHull.frontFacing ? 0.1 : 0.16, poly.opacity ?? 0.12),
        label: poly.label,
        layer: matchedHull.frontFacing ? 'front' : 'back',
      });
    } else {
      // Internal cross-section / highlighted plane (e.g., (SAC), (MNP))
      solvedPolygons.push({
        points: cleanPts,
        fill: poly.fill || '#0D9488',
        opacity: Math.min(0.24, Math.max(0.12, poly.opacity ?? 0.18)),
        label: poly.label,
        layer: 'cross_section',
      });
    }
  }

  // If no explicit base polygon was provided, add a subtle light-blue fill on the lowest horizontal face (base)
  if (solvedPolygons.length === 0 && hullFaces.length >= 4) {
    const baseFace = hullFaces.find((hf) => hf.normal.z < -0.85);
    if (baseFace) {
      solvedPolygons.push({
        points: baseFace.labels,
        fill: '#DBEAFE',
        opacity: 0.34,
        layer: 'back',
      });
    }
  }

  // Compute true perspective 3D right-angle markers (projected parallelogram in 3D space!)
  const solvedRightAngles: SolvedRightAngle3D[] = [];
  const rawRightAngles = Array.isArray(spec.rightAngles) ? spec.rightAngles : [];
  for (const ra of rawRightAngles) {
    const v3 = pt3Map.get(String(ra?.vertex || '').trim());
    const a3 = pt3Map.get(String(ra?.from || '').trim());
    const b3 = pt3Map.get(String(ra?.to || '').trim());
    if (!v3 || !a3 || !b3) continue;
    const va = sub3(a3, v3);
    const vb = sub3(b3, v3);
    const la = len3(va);
    const lb = len3(vb);
    if (la < 1e-4 || lb < 1e-4) continue;
    const markLen = Math.min(maxSpan3D * 0.11, la * 0.22, lb * 0.22);
    const e1 = scale3(va, markLen / la);
    const e2 = scale3(vb, markLen / lb);
    const p1 = projectVec3(add3(v3, e1));
    const p2 = projectVec3(add3(add3(v3, e1), e2));
    const p3 = projectVec3(add3(v3, e2));
    solvedRightAngles.push({
      p1: { u: p1.u, v: p1.v },
      p2: { u: p2.u, v: p2.v },
      p3: { u: p3.u, v: p3.v },
      color: ra.color,
    });
  }

  return {
    points: projectedMap,
    segments: solvedSegments,
    polygons: solvedPolygons,
    rightAngles: solvedRightAngles,
    faces: hullFaces,
    azimuthDeg,
    elevationDeg,
    bounds: { minU, maxU, minV, maxV },
    projectVec3,
  };
}

/**
 * Deterministic 2D Planar-Convexity Visibility Fixer for ALREADY-SAVED legacy `geometry_3d` specs
 * (which only have 2D projected (x, y) coordinates and no z).
 *
 * Guarantees mathematically:
 * 1. Outer 2D convex hull silhouette edges are ALWAYS solid (nét liền).
 * 2. Back interior vertices (strictly inside the 2D convex hull & higher than their base chord,
 *    such as vertex B in S.ABCD or back-bottom B in a box) have ALL their incident frame edges dashed (nét đứt).
 * 3. Front interior vertices (lower than their face chord, such as D' in a box) have incident frame edges solid.
 * 4. When a front lateral edge (e.g., SD) crosses a back base edge (e.g., AB or AC), the front edge is
 *    ALWAYS solid (nét liền) and the back edge is ALWAYS dashed (nét đứt).
 */
export function repairLegacy2DGeometry3DVisibility(
  points: SlideVisualPoint[],
  segments: SlideVisualSegment[],
  ellipsesCount: number
): SlideVisualSegment[] {
  if (ellipsesCount > 0 || points.length < 4 || segments.length < 6) {
    return segments;
  }

  const ptMap = new Map<string, { label: string; x: number; y: number }>();
  for (const p of points) {
    if (p?.label && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      ptMap.set(p.label.trim(), { label: p.label.trim(), x: p.x, y: p.y });
    }
  }
  if (ptMap.size < 4) return segments;

  // Consider non-arrow structural frame edges
  const cloned = segments.map((s) => ({ ...s }));
  const structuralIndices: number[] = [];
  const adj = new Map<string, Set<string>>();

  cloned.forEach((seg, idx) => {
    const a = (seg.from || '').trim();
    const b = (seg.to || '').trim();
    if (!a || !b || a === b || !ptMap.has(a) || !ptMap.has(b) || seg.arrow) return;
    const isHighlightedAux = Boolean(
      seg.color &&
        !/^#?(?:0F172A|1E293B|1E3A8A|1D4ED8|334155|475569|64748B|000000)$/i.test(seg.color.trim())
    );
    if (isHighlightedAux) return;
    structuralIndices.push(idx);
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  });

  if (structuralIndices.length < 6 || adj.size < 4) return segments;

  const frameVerts = Array.from(adj.keys())
    .map((lbl) => ptMap.get(lbl)!)
    .filter(Boolean);
  const hull = convexHull2D(frameVerts);
  if (hull.length < 3) return segments;

  const xs = frameVerts.map((v) => v.x);
  const ys = frameVerts.map((v) => v.y);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
  const onEdgeTol = span * 0.025;

  const isOnHullBoundary = (p: { x: number; y: number }): boolean => {
    for (let i = 0; i < hull.length; i += 1) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      if (pointToSegmentDist2D(p.x, p.y, a.x, a.y, b.x, b.y) <= onEdgeTol) {
        return true;
      }
    }
    return false;
  };

  const isHullBoundaryEdge = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => {
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return isOnHullBoundary(a) && isOnHullBoundary(b) && isOnHullBoundary(mid);
  };

  // Step 1: Identify strictly interior vertices and classify them as BACK vs FRONT
  const backInteriorVerts = new Set<string>();
  const frontInteriorVerts = new Set<string>();
  const maxY = Math.max(...ys);
  const minY = Math.min(...ys);

  for (const v of frameVerts) {
    if (isOnHullBoundary(v)) continue;

    const neighbors = Array.from(adj.get(v.label) || [])
      .map((lbl) => ptMap.get(lbl)!)
      .filter(Boolean);
    if (neighbors.length < 2) continue;

    // Exclude vertical/apex neighbor (steep vertical jump far above or below v) when finding the base/face chord
    const horizontalPairs: Array<{ l: typeof v; r: typeof v; hSpan: number }> = [];
    for (let i = 0; i < neighbors.length; i += 1) {
      for (let j = i + 1; j < neighbors.length; j += 1) {
        const p1 = neighbors[i];
        const p2 = neighbors[j];
        // Skip pairs involving extreme top apex if v is near the bottom half
        const p1IsTopApex = p1.y > maxY - span * 0.12 && v.y < maxY - span * 0.35;
        const p2IsTopApex = p2.y > maxY - span * 0.12 && v.y < maxY - span * 0.35;
        const p1IsBotFoot = p1.y < minY + span * 0.12 && v.y > minY + span * 0.35;
        const p2IsBotFoot = p2.y < minY + span * 0.12 && v.y > minY + span * 0.35;
        if (p1IsTopApex || p2IsTopApex || p1IsBotFoot || p2IsBotFoot) continue;

        const left = p1.x <= p2.x ? p1 : p2;
        const right = p1.x <= p2.x ? p2 : p1;
        if (left.x <= v.x + onEdgeTol && right.x >= v.x - onEdgeTol && right.x - left.x > span * 0.08) {
          horizontalPairs.push({ l: left, r: right, hSpan: right.x - left.x });
        }
      }
    }

    if (horizontalPairs.length > 0) {
      horizontalPairs.sort((a, b) => b.hSpan - a.hSpan);
      const { l, r } = horizontalPairs[0];
      const t = (v.x - l.x) / (r.x - l.x);
      const chordY = l.y + t * (r.y - l.y);

      if (v.y > chordY + span * 0.015) {
        // Higher on screen than its base chord => BACK vertex (hidden!)
        backInteriorVerts.add(v.label);
      } else if (v.y < chordY - span * 0.015) {
        // Lower on screen than its face chord => FRONT vertex (visible!)
        frontInteriorVerts.add(v.label);
      } else {
        // On the diagonal/center inside the base => hidden internal center (e.g., O, H)
        backInteriorVerts.add(v.label);
      }
    }
  }

  // Step 2: Apply Outer Hull Theorem + Back/Front Interior Vertex Rules
  for (const idx of structuralIndices) {
    const seg = cloned[idx];
    const a = ptMap.get(seg.from.trim())!;
    const b = ptMap.get(seg.to.trim())!;

    if (isHullBoundaryEdge(a, b)) {
      seg.dashed = false;
    } else if (backInteriorVerts.has(a.label) || backInteriorVerts.has(b.label)) {
      seg.dashed = true;
    } else if (frontInteriorVerts.has(a.label) || frontInteriorVerts.has(b.label)) {
      seg.dashed = false;
    }
  }

  // Step 3: Proper Segment-Crossing Resolution (guarantees SD solid over AB/AC, SB solid over AC, etc.)
  const properCross2D = (
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number },
    d: { x: number; y: number }
  ): boolean => {
    const orient = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
      (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const o1 = orient(a, b, c);
    const o2 = orient(a, b, d);
    const o3 = orient(c, d, a);
    const o4 = orient(c, d, b);
    const tol = span * span * 1e-4;
    return o1 * o2 < -tol && o3 * o4 < -tol;
  };

  for (let i = 0; i < structuralIndices.length; i += 1) {
    const idx1 = structuralIndices[i];
    const s1 = cloned[idx1];
    const a1 = ptMap.get(s1.from.trim())!;
    const b1 = ptMap.get(s1.to.trim())!;

    for (let j = i + 1; j < structuralIndices.length; j += 1) {
      const idx2 = structuralIndices[j];
      const s2 = cloned[idx2];
      const a2 = ptMap.get(s2.from.trim())!;
      const b2 = ptMap.get(s2.to.trim())!;

      if (
        a1.label === a2.label ||
        a1.label === b2.label ||
        b1.label === a2.label ||
        b1.label === b2.label
      ) {
        continue;
      }

      if (!properCross2D(a1, b1, a2, b2)) continue;

      const s1HasBack = backInteriorVerts.has(a1.label) || backInteriorVerts.has(b1.label);
      const s2HasBack = backInteriorVerts.has(a2.label) || backInteriorVerts.has(b2.label);

      // Check vertical span dominance: a front lateral edge connects an upper apex (above both endpoints
      // of the crossed base edge) to a lower front vertex (at or below the crossed base edge).
      const s1Top = Math.max(a1.y, b1.y);
      const s1Bot = Math.min(a1.y, b1.y);
      const s2Top = Math.max(a2.y, b2.y);
      const s2Bot = Math.min(a2.y, b2.y);

      const s1SpansOverS2 = s1Top > s2Top + span * 0.08 && s1Bot <= s2Bot + span * 0.03;
      const s2SpansOverS1 = s2Top > s1Top + span * 0.08 && s2Bot <= s1Bot + span * 0.03;

      if (s1SpansOverS2 && !s1HasBack) {
        s1.dashed = false;
        s2.dashed = true;
      } else if (s2SpansOverS1 && !s2HasBack) {
        s2.dashed = false;
        s1.dashed = true;
      } else if (s1HasBack && !s2HasBack && !isHullBoundaryEdge(a1, b1)) {
        s1.dashed = true;
        s2.dashed = false;
      } else if (s2HasBack && !s1HasBack && !isHullBoundaryEdge(a2, b2)) {
        s2.dashed = true;
        s1.dashed = false;
      }
    }
  }

  return cloned;
}

/**
 * Auto-completes missing pyramid/base frame edges for already-saved legacy 2D `geometry_3d` specs
 * when AI only provided a base polygon + apex vertex + auxiliary segment(s) (e.g., MN) without
 * listing the base and lateral edges in `segments`.
 */
export function ensureLegacy3DFrameEdges(
  points: SlideVisualPoint[],
  segments: SlideVisualSegment[],
  polygons: SlideVisualPolygon[] | undefined,
  faces?: SlideVisualFace[]
): SlideVisualSegment[] {
  const ptMap = new Map<string, SlideVisualPoint>();
  for (const p of points) {
    if (p?.label && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      ptMap.set(p.label.trim(), p);
    }
  }
  if (ptMap.size < 4) return segments;

  const result = [...segments];
  const existing = new Set<string>();
  for (const s of result) {
    const a = String(s?.from || '').trim();
    const b = String(s?.to || '').trim();
    if (a && b && a !== b) existing.add(edgeKey(a, b));
  }

  const addIfMissing = (a: string, b: string) => {
    if (!a || !b || a === b || !ptMap.has(a) || !ptMap.has(b)) return;
    const k = edgeKey(a, b);
    if (!existing.has(k)) {
      existing.add(k);
      result.push({ from: a, to: b, dashed: false });
    }
  };

  // 1. If explicit faces exist on a legacy spec, always add their boundary edges
  if (Array.isArray(faces) && faces.length >= 4) {
    for (const f of faces) {
      if (!Array.isArray(f?.points) || f.points.length < 3) continue;
      const clean = f.points.map((l) => String(l || '').trim()).filter((l) => ptMap.has(l));
      for (let i = 0; i < clean.length; i += 1) {
        addIfMissing(clean[i], clean[(i + 1) % clean.length]);
      }
    }
  }

  // 2. If still missing frame edges (< 6) and a base polygon + upper apex exists, complete the pyramid
  if (result.length < 6 && Array.isArray(polygons) && polygons.length > 0) {
    const basePoly = polygons
      .map((poly) =>
        Array.isArray(poly?.points)
          ? poly.points.map((l) => String(l || '').trim()).filter((l) => ptMap.has(l))
          : []
      )
      .filter((pts) => pts.length >= 3)
      .sort((a, b) => b.length - a.length)[0];

    if (basePoly && basePoly.length >= 3) {
      for (let i = 0; i < basePoly.length; i += 1) {
        addIfMissing(basePoly[i], basePoly[(i + 1) % basePoly.length]);
      }
      const baseSet = new Set(basePoly);
      const baseMaxY = Math.max(...basePoly.map((l) => ptMap.get(l)!.y));
      const apexCandidates = Array.from(ptMap.values())
        .filter((p) => !baseSet.has(p.label.trim()) && p.y > baseMaxY)
        .sort((a, b) => {
          const aIsS = /^S$/i.test(a.label.trim()) ? 1 : 0;
          const bIsS = /^S$/i.test(b.label.trim()) ? 1 : 0;
          if (aIsS !== bIsS) return bIsS - aIsS;
          return b.y - a.y;
        });
      if (apexCandidates.length > 0) {
        const apexLabel = apexCandidates[0].label.trim();
        for (const bLbl of basePoly) {
          addIfMissing(apexLabel, bLbl);
        }
      }
    }
  }

  return result;
}

/**
 * Sanitizes legacy 2D `geometry_3d` polygons so face fills never draw solid strokes
 * over dashed hidden edges or obscure interior dashed lines.
 */
export function sanitizeLegacy3DPolygons(
  polygons: SlideVisualPolygon[] | undefined
): SlideVisualPolygon[] | undefined {
  if (!Array.isArray(polygons) || polygons.length === 0) return polygons;
  return polygons.map((poly) => ({
    ...poly,
    stroke: undefined,
    opacity:
      typeof poly.opacity === 'number' && Number.isFinite(poly.opacity)
        ? Math.min(0.14, Math.max(0.06, poly.opacity))
        : 0.11,
  }));
}

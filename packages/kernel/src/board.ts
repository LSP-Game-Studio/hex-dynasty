// 19 格的六边形岛：0 号是都城，1–6 内圈，7–18 外圈（都按顺时针排）。外圈分四段，每段三格，花钱一段一段开。
// 格子的坐标、邻接、所有"三格两两相邻"的小三角都在这里算好，规则只查表。
import { DOCTRINE, TERRAIN } from './content';
import type { District, Doctrine, Terrain } from './content';
import { rngNext, shuffleInPlace } from './rng';
import type { Rng } from './rng';

export interface Hex {
  terrain: Terrain;
  unlocked: boolean;
  district: District | null;
  level: number;
  /** 这一格处在哪个时代（1–5）。空格也记着，建上去的建筑从 1 开始 */
  era: number;
}
export interface Board {
  hexes: Hex[];
}

export const HEX_COUNT = 19;
/** 轴坐标 (q, r) */
export const HEX_QR: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [[0, 0]];
  const dirs: [number, number][] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  for (let ring = 1; ring <= 2; ring++) {
    // 从 (0, -ring) 出发顺着六条边走一圈
    let q = 0, r = -ring;
    for (let side = 0; side < 6; side++) {
      for (let step = 0; step < ring; step++) {
        out.push([q, r]);
        q += dirs[side]![0];
        r += dirs[side]![1];
      }
    }
  }
  return out;
})();
export const HEX_RING: readonly number[] = HEX_QR.map(([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(-q - r)));
export const NEIGHBORS: readonly (readonly number[])[] = HEX_QR.map(([q, r], i) => {
  const out: number[] = [];
  HEX_QR.forEach(([q2, r2], j) => {
    if (i === j) return;
    const dq = q2 - q, dr = r2 - r;
    if (Math.max(Math.abs(dq), Math.abs(dr), Math.abs(-dq - dr)) === 1) out.push(j);
  });
  return out;
});
/** 外圈的四段（每段三格连着的） */
export const ARCS: readonly (readonly number[])[] = [[7, 8, 9], [10, 11, 12], [13, 14, 15], [16, 17, 18]];
export function arcOf(hex: number): number {
  return ARCS.findIndex((a) => a.includes(hex));
}
/** 所有两两相邻的三格（不含都城的那 6 个：都城不参与三角） */
export const TRIPLES: readonly (readonly [number, number, number])[] = (() => {
  const out: [number, number, number][] = [];
  for (let a = 1; a < HEX_COUNT; a++) {
    for (const b of NEIGHBORS[a]!) {
      if (b <= a) continue;
      for (const c of NEIGHBORS[b]!) {
        if (c <= b || !NEIGHBORS[a]!.includes(c)) continue;
        out.push([a, b, c]);
      }
    }
  }
  return out;
})();

/** 平顶六边形的平面坐标（边长 1）：x 向右，z 向下 */
export function hexXZ(i: number): [number, number] {
  const [q, r] = HEX_QR[i]!;
  return [1.5 * q, Math.sqrt(3) * (r + q / 2)];
}

export function buildable(h: Hex): boolean {
  return TERRAIN[h.terrain].buildable;
}

/** 新的一座岛：内圈六种地形各一，外圈每种两格；带上这个主义开局的两座建筑 */
export function generateBoard(r: Rng, doctrine: Doctrine): Board {
  const hexes: Hex[] = [];
  const ring1 = shuffleInPlace(r, ['plains', 'forest', 'river', 'ore', 'geothermal', 'mountain'] as Terrain[]);
  const ring2 = shuffleInPlace(r, ['plains', 'plains', 'forest', 'forest', 'river', 'river', 'ore', 'ore', 'geothermal', 'geothermal', 'mountain', 'mountain'] as Terrain[]);
  for (let i = 0; i < HEX_COUNT; i++) {
    const ring = HEX_RING[i]!;
    hexes.push({ terrain: ring === 0 ? 'plains' : ring === 1 ? ring1[i - 1]! : ring2[i - 7]!, unlocked: ring <= 1, district: null, level: 0, era: 1 });
  }
  hexes[0]!.district = 'capital';
  hexes[0]!.level = 1;
  // 开局的兵营和主义建筑：各自挑内圈最合适的地形，但互不相邻——开局不白送光环，第一手就是自己的决定
  const core = DOCTRINE[doctrine].core;
  const fit = (d: District, t: Terrain): number =>
    d === 'barracks' ? (t === 'forest' ? 2 : 0) : d === 'forge' ? (t === 'ore' || t === 'geothermal' ? 2 : 0) : d === 'farm' ? (t === 'plains' || t === 'river' ? 2 : 0) : d === 'market' ? (t === 'river' ? 2 : 0) : d === 'academy' ? (t === 'geothermal' ? 2 : t === 'ore' ? 1 : 0) : 0;
  const place = (d: District, avoid: number): number => {
    let best = -1, bestScore = -1;
    for (let i = 1; i <= 6; i++) {
      const h = hexes[i]!;
      if (!buildable(h) || h.district !== null) continue;
      if (avoid >= 0 && NEIGHBORS[avoid]!.includes(i)) continue;
      const s = fit(d, h.terrain) + rngNext(r) * 0.5;
      if (s > bestScore) { bestScore = s; best = i; }
    }
    if (best >= 0) { hexes[best]!.district = d; hexes[best]!.level = 1; }
    return best;
  };
  const b = place('barracks', -1);
  place(core, b);
  return { hexes };
}

export function cloneBoard(b: Board): Board {
  return { hexes: b.hexes.map((h) => ({ ...h })) };
}

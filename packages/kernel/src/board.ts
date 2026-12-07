// 19 格的六边形岛：0 号是王城，1–6 内圈，7–18 外圈（都按顺时针排）。外圈分四段，每段三格，花钱一段一段开。
// 格子的坐标、邻接、六个方向上的下一格、隔两格的那一圈都在这里算好，规则只查表。
import { TERRAIN } from './content';
import type { CardType, Empire, Terrain } from './content';
import { rngNext, shuffleInPlace } from './rng';
import type { Rng } from './rng';

export interface Hex {
  terrain: Terrain;
  unlocked: boolean;
  card: CardType | null;
  level: number;
  /** 二级的建筑上已经叠了一张同名牌、攒着半级（再来一张升三级）。只在 level = 2 时可能为真 */
  half: boolean;
  /** 朝向：有朝向的建筑是 0–5（六个方向）；星环塔是它连着的那一格的编号（-1 = 自动挑） */
  rot: number;
}
export interface Board {
  hexes: Hex[];
}

export const HEX_COUNT = 19;
/** 六个方向（轴坐标的增量），顺时针 */
export const DIRS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
/** 轴坐标 (q, r) */
export const HEX_QR: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [[0, 0]];
  for (let ring = 1; ring <= 2; ring++) {
    // 从 (0, -ring) 出发顺着六条边走一圈
    let q = 0, r = -ring;
    for (let side = 0; side < 6; side++) {
      for (let step = 0; step < ring; step++) {
        out.push([q, r]);
        q += DIRS[side]![0];
        r += DIRS[side]![1];
      }
    }
  }
  return out;
})();
const INDEX = new Map<string, number>(HEX_QR.map(([q, r], i) => [`${q},${r}`, i]));
export function hexDist(a: number, b: number): number {
  const [q1, r1] = HEX_QR[a]!, [q2, r2] = HEX_QR[b]!;
  const dq = q2 - q1, dr = r2 - r1;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(-dq - dr));
}
export const HEX_RING: readonly number[] = HEX_QR.map((_, i) => hexDist(0, i));
/** STEP[i][d] = 从 i 朝方向 d 走一格到哪（-1 = 出界） */
export const STEP: readonly (readonly number[])[] = HEX_QR.map(([q, r]) => DIRS.map(([dq, dr]) => INDEX.get(`${q + dq},${r + dr}`) ?? -1));
export const NEIGHBORS: readonly (readonly number[])[] = STEP.map((s) => s.filter((j) => j >= 0));
/** 恰好隔两格的那些格子 */
export const RING2: readonly (readonly number[])[] = HEX_QR.map((_, i) => HEX_QR.map((__, j) => j).filter((j) => hexDist(i, j) === 2));
/** 从 a 到相邻的 b 是哪个方向（不相邻 = -1） */
export function dirTo(a: number, b: number): number {
  return STEP[a]!.indexOf(b);
}
/** a、b 在不在同一条轴线上；在的话返回从 a 到 b 的方向，否则 -1 */
export function axisDir(a: number, b: number): number {
  if (a === b) return -1;
  for (let d = 0; d < 6; d++) {
    for (let i = STEP[a]![d]!; i >= 0; i = STEP[i]![d]!) if (i === b) return d;
  }
  return -1;
}
/** 外圈的四段（每段三格连着的） */
export const ARCS: readonly (readonly number[])[] = [[7, 8, 9], [10, 11, 12], [13, 14, 15], [16, 17, 18]];
export function arcOf(hex: number): number {
  return ARCS.findIndex((a) => a.includes(hex));
}

/** 平顶六边形的平面坐标（边长 1）：x 向右，z 向下 */
export function hexXZ(i: number): [number, number] {
  const [q, r] = HEX_QR[i]!;
  return [1.5 * q, Math.sqrt(3) * (r + q / 2)];
}

export function buildable(h: Hex): boolean {
  return TERRAIN[h.terrain].buildable;
}
/** 这一格上有没有建筑（没开的地不算） */
export function cardAt(board: Board, i: number): CardType | null {
  const h = board.hexes[i]!;
  return h.unlocked ? h.card : null;
}

/**
 * 外圈的地形配比（只给模拟做对照用，游戏里一直是 equal：四国一样，每种两格）。
 *   own   每座岛多给自己专属牌亲和的地形（埃及河谷；阿兹特克密林、火山；大秦密林、铜矿）
 *   short 每座岛缺自己亲和的、多给别国亲和的
 * 圣山谁都是三座（一内两外），所以古希腊（亲和只有圣山）两种配法下都和 equal 一样。内圈不动。
 */
export const TERRAIN_MIX: { mode: 'equal' | 'own' | 'short' } = { mode: 'equal' };
/** 外圈十格非圣山地形各几格：沃土、密林、河谷、铜矿、火山 */
const OUTER_MIX: Record<'own' | 'short', Partial<Record<Empire, readonly [number, number, number, number, number]>>> = {
  own: { egypt: [2, 2, 4, 1, 1], aztec: [2, 3, 1, 1, 3], qin: [2, 3, 1, 3, 1] },
  short: { egypt: [2, 3, 0, 2, 3], aztec: [2, 1, 3, 3, 1], qin: [2, 1, 3, 1, 3] },
};

/** 新的一座岛：内圈六种地形各一，外圈每种两格；王城在中间，内圈挑一格放一座校场 */
export function generateBoard(r: Rng, empire?: Empire): Board {
  const hexes: Hex[] = [];
  const ring1 = shuffleInPlace(r, ['plains', 'forest', 'river', 'ore', 'volcano', 'mountain'] as Terrain[]);
  const mix = TERRAIN_MIX.mode === 'equal' || empire === undefined ? undefined : OUTER_MIX[TERRAIN_MIX.mode][empire];
  const outer: Terrain[] = ['mountain', 'mountain'];
  (['plains', 'forest', 'river', 'ore', 'volcano'] as Terrain[]).forEach((t, k) => { for (let n = 0; n < (mix?.[k] ?? 2); n++) outer.push(t); });
  // equal 配比下排出来的次序和原来一样（同一个种子还是同一座岛）
  const ring2 = shuffleInPlace(r, mix === undefined ? (['plains', 'plains', 'forest', 'forest', 'river', 'river', 'ore', 'ore', 'volcano', 'volcano', 'mountain', 'mountain'] as Terrain[]) : outer);
  for (let i = 0; i < HEX_COUNT; i++) {
    const ring = HEX_RING[i]!;
    hexes.push({ terrain: ring === 0 ? 'plains' : ring === 1 ? ring1[i - 1]! : ring2[i - 7]!, unlocked: ring <= 1, card: null, level: 0, half: false, rot: 0 });
  }
  hexes[0]!.card = 'capital';
  hexes[0]!.level = 1;
  // 开局的校场：优先沃土，其次随便一块能建的
  let best = -1, bestScore = -1;
  for (let i = 1; i <= 6; i++) {
    const h = hexes[i]!;
    if (!buildable(h)) continue;
    const s = (h.terrain === 'plains' ? 2 : 0) + rngNext(r) * 0.5;
    if (s > bestScore) { bestScore = s; best = i; }
  }
  hexes[best]!.card = 'barracks';
  hexes[best]!.level = 1;
  return { hexes };
}

/** 把一格清空（地形和开没开不动） */
export function clearHex(h: Hex): void {
  h.card = null;
  h.level = 0;
  h.half = false;
  h.rot = 0;
}
/** 两格上的东西对调（地形和开没开不动）：一格是空的就等于搬过去 */
export function swapHexes(a: Hex, b: Hex): void {
  const card = a.card, level = a.level, half = a.half, rot = a.rot;
  a.card = b.card; a.level = b.level; a.half = b.half; a.rot = b.rot;
  b.card = card; b.level = level; b.half = half; b.rot = rot;
}
/** 这座建筑是几张牌叠出来的：一级 1 张、二级 2 张、三级 4 张，攒着的半级再算 1 张 */
export function cardsIn(h: Hex): number {
  if (h.card === null || h.level <= 0) return 0;
  return (h.level >= 3 ? 4 : h.level) + (h.half ? 1 : 0);
}

/** 一张 level 级的牌顶几张一级牌：一级 1、二级 2、三级 4 */
export function cardsOf(level: number): number {
  return level >= 3 ? 4 : Math.max(1, level);
}
/** 把一座建筑设成"n 张牌叠出来的样子"：1 张一级、2 张二级、3 张二级攒半级、4 张以上三级 */
export function setCards(h: Hex, n: number): void {
  h.level = n >= 4 ? 3 : n >= 2 ? 2 : 1;
  h.half = n === 3;
}

/** 把一张 level 级的同名牌叠到这座建筑上，是不是只攒半级（等级不变、眼下不变强）：只有"二级、没攒着半级"的建筑上叠一张一级牌是这样 */
export function stackOnlyHalf(h: Hex, level = 1): boolean {
  return h.card !== null && h.level === 2 && !h.half && cardsOf(level) === 1;
}

export function cloneBoard(b: Board): Board {
  return { hexes: b.hexes.map((h) => ({ ...h })) };
}

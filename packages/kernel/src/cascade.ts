// 战前的多米诺连锁：点下"开战"的那一刻，岛上的建筑按规矩一波一波点亮。
// 这里一口气算完（确定性：只看这座岛现在的样子，不用随机数），画面再花一两秒把它演出来。
//
// 规矩：
//   第 0 波  起点同时亮：农庄向周围六格各发一道脉冲；金字塔朝正前方射一道光，点亮沿途所有建筑；
//            血祭坛向周围六格发一道血色脉冲。二级以上的农庄隔一拍（第 2 波）再发一次。
//   之后     只有"传导"建筑会把收到的脉冲往下传：
//              方尖碑    朝它面对的三个方向各折出一道光（打到那个方向上的第一座建筑），威力 +30%
//              长城      两座烽火台在同一条直线上、中间没被圣山或没开的地隔断，就连成一道墙；
//                        墙上任意一座建筑被墙外来的脉冲点到，狼烟沿墙扫过，墙上其余建筑由近到远一拍一座地点亮
//              星环塔    传给它连着的、恰好隔两格的那一座
//   上限     一座建筑一次仪式里最多被激活 4 次：到了 4 次，后面来的脉冲不收、也不再往下传。
//            同一道脉冲不回射给它的来处。所以什么样的环都会停。
//   顺序     一波一波来（广度优先）；同一波里按入队的先后，入队的先后又只由格子编号决定。
import { CARD, MAX_ACTS, TUNE } from './content';
import { HEX_COUNT, RING2, STEP, cardAt } from './board';
import type { Board } from './board';

export type PulseKind = 'pulse' | 'beam' | 'wall' | 'link' | 'blood';
export interface Pulse {
  from: number;
  to: number;
  wave: number;
  power: number;
  kind: PulseKind;
  /** 沿哪道墙扫过来的（-1 = 不是墙） */
  wall: number;
  /** 收下了没有（到了上限的不收） */
  ok: boolean;
}
export interface Cascade {
  /** 每格被激活了几次（0–4） */
  acts: number[];
  /** 每格的充能：收下的脉冲威力之和（封顶） */
  charge: number[];
  /** 送到的每一道脉冲，按先后 */
  pulses: Pulse[];
  /** 一共几波 */
  waves: number;
  /** 每道长城经过的格子（从一头到另一头，含空地） */
  walls: number[][];
  /** 星环塔的光桥：[塔, 连到哪] */
  links: [number, number][];
  /** 金字塔开场那道光经过的格子：[塔, 路径] */
  rays: [number, number[]][];
}

const real = (board: Board, i: number): boolean => {
  const c = cardAt(board, i);
  return c !== null && c !== 'capital';
};

/** 从 from 朝 dir 一直走：经过的格子（不含 from），遇到圣山或出界就停 */
export function rayPath(board: Board, from: number, dir: number): number[] {
  const out: number[] = [];
  const d = ((dir % 6) + 6) % 6;
  for (let i = STEP[from]![d]!; i >= 0; i = STEP[i]![d]!) {
    if (board.hexes[i]!.terrain === 'mountain') break;
    out.push(i);
  }
  return out;
}

/** 星环塔现在连着谁（-1 = 没有能连的）。rot 是玩家指定的那一格；指定的不成立就自动挑编号最小的 */
export function linkTarget(board: Board, i: number): number {
  const h = board.hexes[i]!;
  const cands = RING2[i]!.filter((j) => real(board, j));
  if (cands.length === 0) return -1;
  return cands.includes(h.rot) ? h.rot : cands[0]!;
}
/** 星环塔能连的那些格子 */
export function linkChoices(board: Board, i: number): number[] {
  return RING2[i]!.filter((j) => real(board, j));
}

/** 岛上所有的长城：每道是一串格子（两头都是烽火台，中间没被隔断） */
export function findWalls(board: Board): number[][] {
  const walls: number[][] = [];
  const isBeacon = (i: number): boolean => cardAt(board, i) === 'beacon';
  // 从 a 朝 d 走到下一座烽火台：返回一路经过的格子（含那座烽火台）；被隔断返回 null
  const reach = (a: number, d: number): number[] | null => {
    const path: number[] = [];
    for (let i = STEP[a]![d]!; i >= 0; i = STEP[i]![d]!) {
      const h = board.hexes[i]!;
      if (!h.unlocked || h.terrain === 'mountain') return null;
      path.push(i);
      if (isBeacon(i)) return path;
    }
    return null;
  };
  for (let d = 0; d < 3; d++) {
    for (let a = 0; a < HEX_COUNT; a++) {
      if (!isBeacon(a)) continue;
      // 只从一道墙的头上起：身后（反方向）连着另一座烽火台的不算头
      if (reach(a, d + 3) !== null) continue;
      const wall = [a];
      let cur = a;
      for (;;) {
        const seg = reach(cur, d);
        if (seg === null) break;
        wall.push(...seg);
        cur = seg[seg.length - 1]!;
      }
      if (wall.length > 1) walls.push(wall);
    }
  }
  return walls;
}

export function runCascade(board: Board): Cascade {
  const acts = new Array<number>(HEX_COUNT).fill(0);
  const charge = new Array<number>(HEX_COUNT).fill(0);
  const pulses: Pulse[] = [];
  const walls = findWalls(board);
  const links: [number, number][] = [];
  const rays: [number, number[]][] = [];
  const buckets: Pulse[][] = [];
  const push = (from: number, to: number, wave: number, power: number, kind: PulseKind, wall = -1): void => {
    (buckets[wave] ??= []).push({ from, to, wave, power, kind, wall, ok: false });
  };
  // 每格在哪几道墙上
  const wallsOf: number[][] = Array.from({ length: HEX_COUNT }, () => []);
  walls.forEach((w, k) => { for (const i of w) if (real(board, i)) wallsOf[i]!.push(k); });

  // 第 0 波：起点
  for (let i = 1; i < HEX_COUNT; i++) {
    const c = cardAt(board, i);
    if (c === null) continue;
    const h = board.hexes[i]!;
    if (c === 'farm') {
      const p = TUNE.farmPower[h.level - 1]! * (h.terrain === 'plains' ? TUNE.farmPlains : h.terrain === 'river' ? TUNE.farmRiver : 1);
      for (const n of STEP[i]!) if (n >= 0 && real(board, n)) {
        push(i, n, 0, p, 'pulse');
        if (h.level >= 2) push(i, n, 2, p, 'pulse');
      }
    } else if (c === 'pyramid') {
      const path = rayPath(board, i, h.rot);
      rays.push([i, path]);
      for (const n of path) if (real(board, n)) push(i, n, 0, 1, 'beam');
    } else if (c === 'bloodaltar') {
      for (const n of STEP[i]!) if (n >= 0 && real(board, n)) push(i, n, 0, 1, 'blood');
    } else if (c === 'starring') {
      const t = linkTarget(board, i);
      if (t >= 0) links.push([i, t]);
    }
  }

  let waves = 0;
  for (let w = 0; w < buckets.length && w < 64; w++) {
    const list = buckets[w];
    if (list === undefined) continue;
    for (let k = 0; k < list.length; k++) {
      const p = list[k]!;
      pulses.push(p);
      waves = w + 1;
      const t = p.to;
      if (acts[t]! >= MAX_ACTS) continue;
      p.ok = true;
      acts[t]!++;
      charge[t] = Math.min(TUNE.chargeCap, charge[t]! + p.power);
      const c = cardAt(board, t)!;
      const h = board.hexes[t]!;
      // 传导
      if (c === 'obelisk') {
        const pw = p.power * TUNE.obeliskPower[h.level - 1]!;
        for (const dd of [-1, 0, 1]) {
          const hit = rayPath(board, t, h.rot + dd).find((n) => real(board, n));
          if (hit !== undefined && hit !== p.from) push(t, hit, w + 1, pw, 'beam');
        }
      } else if (c === 'starring') {
        const l = linkTarget(board, t);
        if (l >= 0 && l !== p.from) push(t, l, w + 1, p.power * TUNE.relayPower[h.level - 1]!, 'link');
      }
      // 长城：墙外来的脉冲点到墙上的一座，狼烟扫过整道墙
      for (const wk of wallsOf[t]!) {
        if (p.kind === 'wall' && p.wall === wk) continue;
        const wall = walls[wk]!;
        const at = wall.indexOf(t);
        // 墙上最高的那座烽火台决定狼烟有多旺
        const top = wall.reduce((m, i) => (cardAt(board, i) === 'beacon' ? Math.max(m, board.hexes[i]!.level) : m), 1);
        for (const step of [-1, 1]) {
          let prev = t, rank = 0;
          for (let j = at + step; j >= 0 && j < wall.length; j += step) {
            const m = wall[j]!;
            if (!real(board, m)) continue;
            rank++;
            push(prev, m, w + rank, p.power * TUNE.relayPower[top - 1]!, 'wall', wk);
            prev = m;
          }
        }
      }
    }
  }
  void CARD;
  return { acts, charge, pulses, waves, walls, links, rays };
}

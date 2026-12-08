// 两样只在模拟里量的东西（都不改规则）：
//   表 M：赢下来的岛收敛到几种摆法——"照着一份攻略摆"有没有可抄的固定答案。
//   表 N：试放一张牌时战力涨多少的分布——界面上把战力差分成三档，线划在哪。
import { CARD, EMPIRES, HEX_COUNT, NEIGHBORS, bestRotFor, canPlace, createRng, drawCard, evalPlayer, previewPlace } from '@hex/kernel';
import type { Board, CardType, Empire, Run } from '@hex/kernel';
import { playRun } from './bot';
import type { Policy } from './bot';

/** 界面上战力差三档的两条线（packages/game/src/hud.ts 的 POWER_STEPS 的一份抄件：模拟不依赖界面那个包，两处要一起改） */
export const POWER_STEPS: readonly [number, number] = [0.025, 0.065];

/** 一座岛的两个"指纹"：都不看转了多少度、镜像没有、地形怎么摆、建筑几级 */
export interface IslandSig {
  seed: number;
  /** 建筑清单：每种建筑几座（不含王城），排过序 */
  comp: string[];
  /** 相邻关系：岛上哪两种建筑挨着（一对只记一次，含王城），排过序 */
  adj: string[];
}
function sigOf(board: Board, seed: number): IslandSig {
  const comp: string[] = [];
  const adj = new Set<string>();
  for (let i = 0; i < HEX_COUNT; i++) {
    const h = board.hexes[i]!;
    if (!h.unlocked || h.card === null) continue;
    if (i > 0) comp.push(h.card);
    for (const j of NEIGHBORS[i]!) {
      const g = board.hexes[j]!;
      if (j <= i || !g.unlocked || g.card === null) continue;
      adj.add(h.card < g.card ? `${h.card}+${g.card}` : `${g.card}+${h.card}`);
    }
  }
  return { seed, comp: comp.sort(), adj: [...adj].sort() };
}

/** 打 n 局，返回赢下来的那些局最后一仗开打前的岛（指纹），和一共打了几局 */
export function wonIslands(e: Empire, p: Policy, n: number, diff: number): { sigs: IslandSig[]; runs: number } {
  const sigs: IslandSig[] = [];
  for (let i = 0; i < n; i++) {
    const seed = 91000 + i * 7919 + EMPIRES.indexOf(e) * 131 + diff * 17;
    let last: Board | null = null;
    const log = playRun(seed, e, diff, p, (run) => { last = structuredClone(run.board); });
    if (log.result === 'won' && last !== null) sigs.push(sigOf(last, i));
  }
  return { sigs, runs: n };
}

export interface Converge {
  won: number;
  /** 建筑清单：一共几种不同的、最常见的一种占几成、前三种合起来占几成、两两之间平均有几成是一样的 */
  comp: { distinct: number; top1: number; top3: number; alike: number };
  /** 相邻关系：同上 */
  adj: { distinct: number; top1: number; top3: number; alike: number };
  /** 把局按种子的单双分成两半各量一遍：两半之间"前三种占几成"和"平均几成一样"各差多少（抽样带来的晃动有多大） */
  halves: { compTop3: [number, number]; compAlike: [number, number]; adjAlike: [number, number] };
  /** 九成以上赢下来的岛上都有的建筑；八成以上都有的相邻关系 */
  always: string[];
  pairs: string[];
}
const share = (keys: string[], top: number): number => {
  if (keys.length === 0) return NaN;
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m.values()].sort((a, b) => b - a).slice(0, top).reduce((s, x) => s + x, 0) / keys.length;
};
/** 两份清单有几成是一样的（多重集的交 ÷ 并） */
function jaccard(a: readonly string[], b: readonly string[]): number {
  const m = new Map<string, number>();
  for (const x of a) m.set(x, (m.get(x) ?? 0) + 1);
  let inter = 0;
  for (const x of b) {
    const c = m.get(x) ?? 0;
    if (c > 0) { inter++; m.set(x, c - 1); }
  }
  const union = a.length + b.length - inter;
  return union === 0 ? 1 : inter / union;
}
function alike(list: readonly (readonly string[])[]): number {
  if (list.length < 2) return NaN;
  // 两两都比太多：每座岛和后面隔开的 40 座比
  let s = 0, n = 0;
  for (let i = 0; i < list.length; i++) for (let k = 1; k <= 40; k++) {
    const j = (i + k * 7) % list.length;
    if (j === i) continue;
    s += jaccard(list[i]!, list[j]!);
    n++;
  }
  return s / n;
}
export function converge(sigs: readonly IslandSig[]): Converge {
  const one = (pick: (s: IslandSig) => string[], list: readonly IslandSig[] = sigs): { distinct: number; top1: number; top3: number; alike: number } => {
    const keys = list.map((s) => pick(s).join(','));
    return { distinct: new Set(keys).size, top1: share(keys, 1), top3: share(keys, 3), alike: alike(list.map(pick)) };
  };
  const a = sigs.filter((s) => s.seed % 2 === 0), b = sigs.filter((s) => s.seed % 2 === 1);
  const comp = (s: IslandSig): string[] => s.comp, adj = (s: IslandSig): string[] => s.adj;
  const often = (pick: (s: IslandSig) => string[], at: number): string[] => {
    const m = new Map<string, number>();
    for (const s of sigs) for (const k of new Set(pick(s))) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m.entries()].filter(([, c]) => c / sigs.length >= at).sort((x, y) => y[1] - x[1]).map(([k, c]) => `${k.split('+').map((t) => CARD[t as CardType].short).join('–')} ${Math.round((c / sigs.length) * 100)}%`);
  };
  return {
    won: sigs.length,
    comp: one(comp),
    adj: one(adj),
    halves: { compTop3: [one(comp, a).top3, one(comp, b).top3], compAlike: [one(comp, a).alike, one(comp, b).alike], adjAlike: [one(adj, a).alike, one(adj, b).alike] },
    always: sigs.length === 0 ? [] : often(comp, 0.9),
    pairs: sigs.length === 0 ? [] : often(adj, 0.8),
  };
}

/**
 * 试放的战力差（表 N）：机器人打的局里，每年摆完牌、开打之前，再从牌堆里抽三张，每张挨格试放（能放的格子都试，有朝向的取最好的朝向——和界面上的预览一样），
 * 记下"战力涨了现在的百分之几"。返回所有不为零的涨跌（正的、负的都在里面）。
 */
export function hoverDeltas(e: Empire, p: Policy, n: number, diff: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const seed = 47000 + i * 104729 + EMPIRES.indexOf(e) * 31;
    const r = createRng(seed ^ 0x2545f491);
    playRun(seed, e, diff, p, (run: Run) => {
      const probe: Run = { ...structuredClone(run), phase: 'build', hand: [0, 1, 2].map(() => ({ type: drawCard(r, e), loot: false })) };
      const base = evalPlayer(probe).power;
      if (!(base > 0)) return;
      for (let c = 0; c < probe.hand.length; c++) for (let h = 1; h < HEX_COUNT; h++) {
        if (!canPlace(probe, c, h)) continue;
        const after = previewPlace(probe, c, h, bestRotFor(probe, c, h));
        if (after === null) continue;
        const d = after.power - base;
        if (Math.round(d) !== 0) out.push(d / base);
      }
    });
  }
  return out;
}

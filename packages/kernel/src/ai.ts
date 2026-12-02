// 给一座岛打分、替一座岛挑下一步。对手的城就是用它长出来的；模拟里的机器人也用它（换一组权重就是另一种打法）。
// 分数 = 战力 + 科研年产 × 还剩几年 × 权重 + 金币年产 × 还剩几年 × 权重。
import { CORE_DISTRICTS, DISTRICT, DOCTRINE, MAX_LEVEL, RIVAL, TUNE } from './content';
import type { District, Doctrine, TierDef } from './content';
import { ARCS, HEX_COUNT, TRIPLES, buildable } from './board';
import type { Board } from './board';
import { eraCost, evaluate } from './rules';
import type { Eval } from './rules';
import { pickWeighted, rngInt, rngNext } from './rng';
import type { Rng } from './rng';

export interface Weights {
  power: number;
  sci: number;
  gold: number;
  /** 照着"三角规划"摆牌的劲头：牌的类别正好补上规划里那个三角缺的一角时加这么多分，重复了就扣这么多（0 = 不规划） */
  plan?: number;
}
export const BALANCED: Weights = { power: 1, sci: 0.25, gold: 0.05, plan: 9 };

export function boardValue(ev: Eval, w: Weights, yearsLeft: number): number {
  const y = Math.max(0, Math.min(8, yearsLeft));
  return w.power * ev.power + w.sci * ev.sci * y + w.gold * ev.gold * y;
}

/**
 * 三角规划：只看地形，把可建的格子尽量多地分成互不相交的三格组（一座岛平均能分出 4 组）。
 * 已经开了的格子多的组优先。之后每组里军事 / 工农 / 文教各放一座，就是一个三角。
 */
export function planTiling(board: Board): (readonly [number, number, number])[] {
  const valid = TRIPLES.filter((t) => t.every((i) => buildable(board.hexes[i]!)));
  const open = (t: readonly number[]): number => t.reduce((s, i) => s + (board.hexes[i]!.unlocked ? 1 : 0), 0);
  let best: number[] = [], bestScore = -1;
  const cur: number[] = [];
  const used = new Uint8Array(HEX_COUNT);
  const go = (from: number, score: number): void => {
    if (cur.length * 100 + score > bestScore) { bestScore = cur.length * 100 + score; best = cur.slice(); }
    for (let k = from; k < valid.length; k++) {
      const t = valid[k]!;
      if (used[t[0]] || used[t[1]] || used[t[2]]) continue;
      used[t[0]] = used[t[1]] = used[t[2]] = 1;
      cur.push(k);
      go(k + 1, score + open(t));
      cur.pop();
      used[t[0]] = used[t[1]] = used[t[2]] = 0;
    }
  };
  go(0, 0);
  return best.map((k) => valid[k]!);
}

/** 把 type 放到 hex（空地）上，合不合规划：补上缺的一角 +1，和组里已有的类别重复 -1，不在规划里 0 */
export function planFit(board: Board, plan: readonly (readonly [number, number, number])[], type: District, hex: number): number {
  if (board.hexes[hex]!.district !== null) return 0;
  const t = plan.find((x) => x.includes(hex));
  if (t === undefined) return 0;
  const cat = DISTRICT[type].cat;
  for (const i of t) {
    const d = board.hexes[i]!.district;
    if (i !== hex && d !== null && board.hexes[i]!.unlocked && DISTRICT[d].cat === cat) return -1;
  }
  return 1;
}

/** 这张牌能放在哪些格子上（空的可建格，或者同名且没满级的） */
export function validHexes(board: Board, type: District): number[] {
  const out: number[] = [];
  for (let i = 1; i < HEX_COUNT; i++) {
    const h = board.hexes[i]!;
    if (!h.unlocked) continue;
    if (h.district === null ? buildable(h) : h.district === type && h.level < MAX_LEVEL) out.push(i);
  }
  return out;
}

/** 在 board 上试放一下再还原，返回放完之后的分数 */
export function scoreAfterPlace(board: Board, doctrine: Doctrine, type: District, hex: number, w: Weights, yearsLeft: number): number {
  const h = board.hexes[hex]!;
  const od = h.district, ol = h.level, oe = h.era;
  if (od === null) { h.district = type; h.level = 1; h.era = 1; } else h.level++;
  const v = boardValue(evaluate(board, doctrine), w, yearsLeft);
  h.district = od; h.level = ol; h.era = oe;
  return v;
}

export function bestHex(board: Board, doctrine: Doctrine, type: District, w: Weights, yearsLeft: number): { hex: number; value: number } | null {
  let best = -1, bv = -Infinity;
  const plan = (w.plan ?? 0) > 0 ? planTiling(board) : [];
  const pw = (w.plan ?? 0) * Math.min(1, yearsLeft / 4);
  for (const i of validHexes(board, type)) {
    const v = scoreAfterPlace(board, doctrine, type, i, w, yearsLeft) + pw * planFit(board, plan, type, i);
    if (v > bv) { bv = v; best = i; }
  }
  return best < 0 ? null : { hex: best, value: bv };
}

/** 直接把牌放下去（不经过 run：对手的城用） */
export function applyPlace(board: Board, type: District, hex: number): void {
  const h = board.hexes[hex]!;
  if (h.district === null) { h.district = type; h.level = 1; h.era = 1; } else h.level++;
}

/** 花科研：每次挑"每点科研涨分最多"的那一格推进，直到花不动。返回花掉多少 */
export function spendScience(board: Board, doctrine: Doctrine, science: number, w: Weights, yearsLeft: number, pickBest: () => boolean = () => true, r?: Rng): number {
  let left = science;
  for (let guard = 0; guard < 40; guard++) {
    const base = boardValue(evaluate(board, doctrine), w, yearsLeft);
    let best = -1, bestGain = 0;
    const affordable: number[] = [];
    for (let i = 0; i < HEX_COUNT; i++) {
      const c = eraCost(board, doctrine, i);
      if (c > left) continue;
      affordable.push(i);
      const h = board.hexes[i]!;
      h.era++;
      const gain = (boardValue(evaluate(board, doctrine), w, yearsLeft) - base) / c;
      h.era--;
      if (gain > bestGain) { bestGain = gain; best = i; }
    }
    if (affordable.length === 0) break;
    if (!pickBest() && r !== undefined) best = affordable[rngInt(r, affordable.length)]!;
    if (best < 0) break;
    left -= eraCost(board, doctrine, best);
    board.hexes[best]!.era++;
  }
  return science - left;
}

export function deckWeights(doctrine: Doctrine, rival: boolean): { types: District[]; weights: number[] } {
  const types: District[] = [];
  const weights: number[] = [];
  for (const d of CORE_DISTRICTS) {
    // 对手不花金币：只有财团对手的牌堆里有商埠（它的金币变成佣兵）
    if (rival && d === 'market' && doctrine !== 'gold') continue;
    types.push(d);
    weights.push(TUNE.deckWeight[d]!);
  }
  types.push(DOCTRINE[doctrine].exclusive);
  weights.push(TUNE.exclusiveWeight * (rival ? 1.4 : 1));
  return { types, weights };
}
export function drawCard(r: Rng, doctrine: Doctrine, rival = false): District {
  const d = deckWeights(doctrine, rival);
  return d.types[pickWeighted(r, d.weights)]!;
}

/** 对手的城 */
export interface Rival {
  doctrine: Doctrine;
  board: Board;
  science: number;
  /** 还要打下几次才征服 */
  walls: number;
  /** 攒着的不到一张的牌 */
  bank: number;
}
export function rivalWeights(doctrine: Doctrine): Weights {
  return doctrine === 'tech' ? { power: 1, sci: 0.35, gold: 0, plan: 9 } : { power: 1, sci: 0.2, gold: doctrine === 'gold' ? 0.04 : 0, plan: 9 };
}

/** 对手长一年：拿牌、摆牌（认真的概率 = skill）、收科研、推进时代；没地方了就自己开一段外圈 */
export function growRival(rv: Rival, tier: TierDef, cards: number, r: Rng, yearsLeft: number): void {
  const w = rivalWeights(rv.doctrine);
  rv.bank += cards;
  while (rv.bank >= 1) {
    rv.bank -= 1;
    const type = drawCard(r, rv.doctrine, true);
    const empties = rv.board.hexes.filter((h) => h.unlocked && h.district === null && buildable(h)).length;
    if (empties <= 1) {
      const arc = ARCS.find((a) => !rv.board.hexes[a[0]!]!.unlocked);
      if (arc !== undefined) for (const i of arc) rv.board.hexes[i]!.unlocked = true;
    }
    const valid = validHexes(rv.board, type);
    if (valid.length === 0) continue;
    let hex: number;
    if (rngNext(r) < tier.skill) hex = bestHex(rv.board, rv.doctrine, type, w, yearsLeft)!.hex;
    else hex = valid[rngInt(r, valid.length)]!;
    applyPlace(rv.board, type, hex);
  }
  rv.science += evaluate(rv.board, rv.doctrine).sci * TUNE.rivalSci;
  rv.science -= spendScience(rv.board, rv.doctrine, rv.science, w, yearsLeft, () => rngNext(r) < tier.skill, r);
}

export function rivalStartCards(doctrine: Doctrine): number {
  return RIVAL[doctrine].head;
}

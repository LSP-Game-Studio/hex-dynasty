// 给一座岛打分、替一座岛挑下一步。对手的城就是用它长出来的；模拟里的机器人也用它（换一组权重就是另一种打法）。
// 分数 = 战力 + 神谕年产 × 还剩几年 × 权重 + 金币年产 × 还剩几年 × 权重。
import { CARD, EMPIRE_CARDS, MAX_LEVEL, TUNE, UNIVERSAL } from './content';
import type { CardType, DifficultyDef, Empire } from './content';
import { ARCS, HEX_COUNT, buildable } from './board';
import type { Board } from './board';
import { linkChoices } from './cascade';
import { evaluate, tierOf } from './rules';
import type { Eval } from './rules';
import { pickWeighted, rngInt, rngNext } from './rng';
import type { Rng } from './rng';

export interface Weights {
  power: number;
  oracle: number;
  gold: number;
}
export const BALANCED: Weights = { power: 1, oracle: 0.3, gold: 0.05 };

export function boardValue(ev: Eval, w: Weights, yearsLeft: number): number {
  const y = Math.max(0, Math.min(8, yearsLeft));
  return w.power * ev.power + w.oracle * ev.oracle * y + w.gold * ev.gold * y;
}

/** 这张牌能放在哪些格子上（空的可建格，或者同名且没满级的） */
export function validHexes(board: Board, type: CardType): number[] {
  const out: number[] = [];
  for (let i = 1; i < HEX_COUNT; i++) {
    const h = board.hexes[i]!;
    if (!h.unlocked) continue;
    if (h.card === null ? buildable(h) : h.card === type && h.level < MAX_LEVEL) out.push(i);
  }
  return out;
}

/** 这座建筑（已经在 hex 上）有哪些朝向可选 */
export function rotChoices(board: Board, hex: number): number[] {
  const c = board.hexes[hex]!.card;
  if (c === null) return [0];
  const o = CARD[c].orient;
  if (o === 'dir') return [0, 1, 2, 3, 4, 5];
  if (o === 'link') {
    const l = linkChoices(board, hex);
    return l.length > 0 ? l : [-1];
  }
  return [0];
}

/** 直接把牌放下去（不经过 run：对手的城、试放用）。返回怎么还原 */
export function applyPlace(board: Board, type: CardType, hex: number, rot = 0): () => void {
  const h = board.hexes[hex]!;
  const oc = h.card, ol = h.level, or = h.rot;
  if (h.card === null) { h.card = type; h.level = 1; h.rot = rot; } else h.level++;
  return () => { h.card = oc; h.level = ol; h.rot = or; };
}

export interface Placement {
  hex: number;
  rot: number;
  value: number;
}
/** 把 type 放到 hex 上，各个朝向里最好的那个 */
export function bestRot(board: Board, owner: Empire, tier: number, type: CardType, hex: number, w: Weights, yearsLeft: number): Placement {
  const h = board.hexes[hex]!;
  const undo = applyPlace(board, type, hex, 0);
  let best: Placement = { hex, rot: h.rot, value: -Infinity };
  const rots = h.level === 1 ? rotChoices(board, hex) : [h.rot];
  for (const r of rots) {
    h.rot = r;
    const v = boardValue(evaluate(board, owner, tier), w, yearsLeft);
    if (v > best.value) best = { hex, rot: r, value: v };
  }
  undo();
  return best;
}
export function bestPlacement(board: Board, owner: Empire, tier: number, type: CardType, w: Weights, yearsLeft: number): Placement | null {
  let best: Placement | null = null;
  for (const i of validHexes(board, type)) {
    const p = bestRot(board, owner, tier, type, i, w, yearsLeft);
    if (best === null || p.value > best.value) best = p;
  }
  return best;
}

/** 把岛上有朝向的建筑挨个转到最好的方向（一遍）。返回转了几座 */
export function tuneRots(board: Board, owner: Empire, tier: number, w: Weights, yearsLeft: number): number {
  let n = 0;
  for (let i = 1; i < HEX_COUNT; i++) {
    const h = board.hexes[i]!;
    if (!h.unlocked || h.card === null || CARD[h.card].orient === 'none') continue;
    const was = h.rot;
    let best = was, bv = boardValue(evaluate(board, owner, tier), w, yearsLeft) + 1e-6;
    for (const r of rotChoices(board, i)) {
      if (r === was) continue;
      h.rot = r;
      const v = boardValue(evaluate(board, owner, tier), w, yearsLeft);
      if (v > bv) { bv = v; best = r; }
    }
    h.rot = best;
    if (best !== was) n++;
  }
  return n;
}

export function deckWeights(empire: Empire, rival: boolean): { types: CardType[]; weights: number[] } {
  const types: CardType[] = [];
  const weights: number[] = [];
  for (const d of UNIVERSAL) {
    // 对手不花金币：它的牌堆里没有商栈
    if (rival && d === 'market') continue;
    types.push(d);
    weights.push(TUNE.deckWeight[d]!);
  }
  for (const d of EMPIRE_CARDS[empire]) {
    types.push(d);
    weights.push(TUNE.empireWeight);
  }
  return { types, weights };
}
export function drawCard(r: Rng, empire: Empire, rival = false): CardType {
  const d = deckWeights(empire, rival);
  return d.types[pickWeighted(r, d.weights)]!;
}

/** 对手的城 */
export interface Rival {
  empire: Empire;
  board: Board;
  /** 攒下的神谕 */
  oracle: number;
  /** 还要打下几次才征服 */
  walls: number;
  /** 攒着的不到一张的牌 */
  bank: number;
}
export function rivalTier(rv: Rival): number {
  return tierOf(rv.oracle);
}
const RIVAL_W: Weights = { power: 1, oracle: 0.25, gold: 0 };

/** 对手长一年：拿牌、摆牌（认真的概率 = skill）、收神谕；没地方了就自己开一段外圈 */
export function growRival(rv: Rival, diff: DifficultyDef, cards: number, r: Rng, yearsLeft: number): void {
  rv.bank += cards;
  while (rv.bank >= 1) {
    rv.bank -= 1;
    const type = drawCard(r, rv.empire, true);
    const empties = rv.board.hexes.filter((h) => h.unlocked && h.card === null && buildable(h)).length;
    if (empties <= 1) {
      const arc = ARCS.find((a) => !rv.board.hexes[a[0]!]!.unlocked);
      if (arc !== undefined) for (const i of arc) rv.board.hexes[i]!.unlocked = true;
    }
    const valid = validHexes(rv.board, type);
    if (valid.length === 0) continue;
    const tier = rivalTier(rv);
    if (rngNext(r) < diff.skill) {
      const p = bestPlacement(rv.board, rv.empire, tier, type, RIVAL_W, yearsLeft)!;
      applyPlace(rv.board, type, p.hex, p.rot);
    } else {
      const hex = valid[rngInt(r, valid.length)]!;
      applyPlace(rv.board, type, hex, 0);
      const rots = rotChoices(rv.board, hex);
      if (rv.board.hexes[hex]!.level === 1) rv.board.hexes[hex]!.rot = rots[rngInt(r, rots.length)]!;
    }
  }
  // 认真的对手每年把有朝向的建筑重新对一遍
  if (rngNext(r) < diff.skill) tuneRots(rv.board, rv.empire, rivalTier(rv), RIVAL_W, yearsLeft);
  rv.oracle += evaluate(rv.board, rv.empire, 1).oracle * diff.oracle;
}

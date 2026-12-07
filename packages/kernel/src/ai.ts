// 给一座岛打分、替一座岛挑下一步。对手的城就是用它长出来的；模拟里的机器人也用它（换一组权重就是另一种打法）。
// 分数 = 战力 + 神谕年产 × 还剩几年 × 权重 + 金币年产 × 还剩几年 × 权重。
import { CARD, EMPIRE_CARDS, MAX_LEVEL, MAX_TIER, TUNE, UNIVERSAL } from './content';
import type { CardType, DifficultyDef, Empire } from './content';
import { ARCS, HEX_COUNT, buildable, cardsIn, cardsOf, clearHex, setCards, swapHexes } from './board';
import type { Board } from './board';
import { linkChoices } from './cascade';
import { evaluate, rankOf, tierOf } from './rules';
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

/**
 * 直接把牌放下去（不经过 run：对手的城、试放用）。返回怎么还原。
 * 空地 = 新建一级；叠在一级上 = 二级；叠在二级上先攒半级，再来一张才到三级（所以三级不管怎么来都是四张牌）。
 * level = 这张牌自己带几级（带星级的战利品）：二级的牌顶两张、三级的顶四张，照张数叠，封顶四张。
 */
export function applyPlace(board: Board, type: CardType, hex: number, rot = 0, level = 1): () => void {
  const h = board.hexes[hex]!;
  const oc = h.card, ol = h.level, or = h.rot, oh = h.half === true;
  if (h.card === null) { h.card = type; h.rot = rot; h.level = 0; h.half = false; }
  setCards(h, Math.min(4, cardsIn(h) + cardsOf(level)));
  return () => { h.card = oc; h.level = ol; h.rot = or; h.half = oh; };
}
/** 估分时半级算多少：攒着的半级现在不起作用，按"升到三级涨的那一截"的这么多算 */
export const HALF_CREDIT = 0.45;

export interface Placement {
  hex: number;
  rot: number;
  value: number;
}
/** 把 type 放到 hex 上，各个朝向里最好的那个 */
export function bestRot(board: Board, owner: Empire, tier: number, type: CardType, hex: number, w: Weights, yearsLeft: number, level = 1): Placement {
  const h = board.hexes[hex]!;
  const was = h.level;
  const undo = applyPlace(board, type, hex, 0, level);
  if (was > 0 && h.level === was) {
    // 只攒了半级：眼下不涨战力，按升到三级涨的那一截打个折算
    const base = boardValue(evaluate(board, owner, tier), w, yearsLeft);
    h.level++;
    const up = boardValue(evaluate(board, owner, tier), w, yearsLeft);
    h.level--;
    undo();
    return { hex, rot: h.rot, value: base + HALF_CREDIT * (up - base) };
  }
  let best: Placement = { hex, rot: h.rot, value: -Infinity };
  const rots = was === 0 ? rotChoices(board, hex) : [h.rot];
  for (const r of rots) {
    h.rot = r;
    const v = boardValue(evaluate(board, owner, tier), w, yearsLeft);
    if (v > best.value) best = { hex, rot: r, value: v };
  }
  undo();
  return best;
}
export function bestPlacement(board: Board, owner: Empire, tier: number, type: CardType, w: Weights, yearsLeft: number, level = 1): Placement | null {
  let best: Placement | null = null;
  for (const i of validHexes(board, type)) {
    const p = bestRot(board, owner, tier, type, i, w, yearsLeft, level);
    if (best === null || p.value > best.value) best = p;
  }
  return best;
}

export interface Swap extends Placement {
  /** 换了之后分数涨多少 */
  gain: number;
}
/** 岛满了、这张牌放不下：把哪一座（王城除外）拆了换上它，分数涨得最多。没有能涨分的换法就返回 null */
export function bestSwap(board: Board, owner: Empire, tier: number, type: CardType, w: Weights, yearsLeft: number, level = 1): Swap | null {
  const base = boardValue(evaluate(board, owner, tier), w, yearsLeft);
  let best: Swap | null = null;
  for (let i = 1; i < HEX_COUNT; i++) {
    const h = board.hexes[i]!;
    if (!h.unlocked || h.card === null || h.card === type) continue;
    const keep = { ...h };
    clearHex(h);
    const p = bestRot(board, owner, tier, type, i, w, yearsLeft, level);
    Object.assign(h, keep);
    if (p.value - base > (best === null ? 0.5 : best.gain)) best = { ...p, gain: p.value - base };
  }
  return best;
}

/** 把岛上有朝向的建筑（王城的王令也算）挨个转到最好的方向（一遍）。返回转了几座 */
export function tuneRots(board: Board, owner: Empire, tier: number, w: Weights, yearsLeft: number): number {
  let n = 0;
  for (let i = 0; i < HEX_COUNT; i++) {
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

/** 把 hex 上那一座有朝向的建筑对到战力最高的方向；现在的朝向一样好就不动。返回动了没有 */
export function aimHex(board: Board, owner: Empire, tier: number, hex: number): boolean {
  const h = board.hexes[hex]!;
  if (!h.unlocked || h.card === null || CARD[h.card].orient === 'none') return false;
  const was = h.rot;
  let best = was, bv = evaluate(board, owner, tier).power + 1e-6;
  for (const r of rotChoices(board, hex)) {
    if (r === was) continue;
    h.rot = r;
    const v = evaluate(board, owner, tier).power;
    if (v > bv) { bv = v; best = r; }
  }
  h.rot = best;
  return best !== was;
}

/**
 * 把岛重排一步：所有"两格对调"（一格是空地就等于搬过去）里挑涨分最多的那一步做掉，挪了地方的有朝向的建筑顺手对好。
 * 和玩家拖建筑是同一个动作（移位、互换都不花钱）。没有能涨分的一步就不动，返回 false。
 */
export function arrangeStep(board: Board, owner: Empire, tier: number, w: Weights, yearsLeft: number): boolean {
  const hexes = board.hexes;
  const value = (): number => boardValue(evaluate(board, owner, tier), w, yearsLeft);
  const base = value();
  const swap = (f: number, t: number): void => {
    swapHexes(hexes[f]!, hexes[t]!);
    aimHex(board, owner, tier, t);
    aimHex(board, owner, tier, f);
  };
  let bf = -1, bt = -1, bg = 0.5;
  for (let f = 1; f < HEX_COUNT; f++) {
    const a = hexes[f]!;
    if (!a.unlocked || a.card === null) continue;
    for (let t = 1; t < HEX_COUNT; t++) {
      const b = hexes[t]!;
      if (t === f || !b.unlocked || !buildable(b)) continue;
      // 两座都有建筑时对调是对称的，只试一次；同名同级的对调等于没动
      if (b.card !== null && (t < f || (b.card === a.card && b.level === a.level && b.half === a.half))) continue;
      const ra = a.rot, rb = b.rot;
      swap(f, t);
      const g = value() - base;
      swapHexes(a, b);
      a.rot = ra; b.rot = rb;
      if (g > bg) { bg = g; bf = f; bt = t; }
    }
  }
  if (bf < 0) return false;
  swap(bf, bt);
  return true;
}

/** extra = 在场入池的别国专属牌（玩家才有） */
export function deckWeights(empire: Empire, rival: boolean, extra: readonly CardType[] = []): { types: CardType[]; weights: number[] } {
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
  for (const d of extra) {
    if (types.includes(d)) continue;
    types.push(d);
    weights.push(TUNE.lootPoolWeight);
  }
  return { types, weights };
}
export function drawCard(r: Rng, empire: Empire, rival = false, extra: readonly CardType[] = []): CardType {
  const d = deckWeights(empire, rival, extra);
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
  /** 今年打赢它缴获哪一张专属牌（年初就定下、摆在明处）；大胜时多给挑的那一张 */
  spoil?: CardType;
  spoil2?: CardType;
}
export function rivalTier(rv: Rival): number {
  return tierOf(rv.oracle);
}
/** 对手的神格走到哪了（带小数，见 rankOf）：估战力、开战时用 */
export function rivalRank(rv: Rival): number {
  return rankOf(rv.oracle);
}
const RIVAL_W: Weights = { power: 1, oracle: 0.25, gold: 0 };

/** 开局送对手一座建筑（玩家开局三选一里总有祭坛，对手开局也有一座）：放在分数最高的那一格 */
export function giftRival(rv: Rival, type: CardType, yearsLeft: number): void {
  const p = bestPlacement(rv.board, rv.empire, 1, type, RIVAL_W, yearsLeft);
  if (p !== null) applyPlace(rv.board, type, p.hex, p.rot);
}

/** 对手长一年：拿牌、摆牌（认真的概率 = skill）、收神谕；没地方了就自己开一段外圈；岛摆满了，认真的那部分牌会拆一座换上去 */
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
    const tier = rivalTier(rv);
    // 到了最高一阶，神谕对它也不值钱了
    const w = tier >= MAX_TIER ? { ...RIVAL_W, oracle: 0 } : RIVAL_W;
    if (valid.length === 0) {
      // 岛满了、这张牌放不下：和玩家一样可以拆一座换上它（认真的概率 = skill）
      if (rngNext(r) < diff.skill) {
        const s = bestSwap(rv.board, rv.empire, tier, type, w, yearsLeft);
        if (s !== null) { clearHex(rv.board.hexes[s.hex]!); applyPlace(rv.board, type, s.hex, s.rot); }
      }
      continue;
    }
    if (rngNext(r) < diff.skill) {
      const p = bestPlacement(rv.board, rv.empire, tier, type, w, yearsLeft)!;
      applyPlace(rv.board, type, p.hex, p.rot);
    } else {
      const hex = valid[rngInt(r, valid.length)]!;
      applyPlace(rv.board, type, hex, 0);
      const rots = rotChoices(rv.board, hex);
      if (rv.board.hexes[hex]!.level === 1) rv.board.hexes[hex]!.rot = rots[rngInt(r, rots.length)]!;
    }
  }
  // 会重排的对手：每年挪几步（每一步都是当下涨分最多的那一挪），到不涨为止
  for (let k = 0; k < diff.arrange; k++) if (!arrangeStep(rv.board, rv.empire, rivalTier(rv), rivalTier(rv) >= MAX_TIER ? { ...RIVAL_W, oracle: 0 } : RIVAL_W, yearsLeft)) break;
  // 王令总是对着最值的方向（再不认真的对手也不会让它打在空地上）
  aimHex(rv.board, rv.empire, rivalTier(rv), 0);
  // 认真的对手每年把有朝向的建筑重新对一遍
  if (rngNext(r) < diff.skill) tuneRots(rv.board, rv.empire, rivalTier(rv), rivalTier(rv) >= MAX_TIER ? { ...RIVAL_W, oracle: 0 } : RIVAL_W, yearsLeft);
  rv.oracle += evaluate(rv.board, rv.empire, 1).oracle * diff.oracle;
}

// 会玩一整局的机器人。它只走 @hex/kernel 给玩家的那些函数（place / redraw / expand / modernize / beginBattle …），
// 所以它量出来的就是玩家面对的那套规则。换一个 Policy 就是另一种打法。
import {
  ARCS, BALANCED, DOCTRINE, HEX_COUNT, TUNE, beginBattle, bestStrikeSpot, boardValue, buildable, buyBribe, buyMercs, canPlace, createRun, emptyHexes, endBattle,
  evalPlayer, evalRival, evaluate, expand, expandCost, hpShare, mercPrice, bribePrice, modernize, modernizeCost, move, place, redraw, redrawCost, rivalAlive, runBattle,
  planFit, planTiling, scoreAfterPlace, sell, setTarget, strike, takeLoot, upgrade, upgradeCost, validHexes, yearsLeft,
} from '@hex/kernel';
import type { Battle, District, Doctrine, Run, Weights } from '@hex/kernel';

export interface Policy {
  name: string;
  /** score = 每张牌挑分数最高的格子；random = 随便找个能放的格子；none = 什么都不建 */
  place: 'score' | 'random' | 'none';
  weights: Weights;
  /** 偏爱某些建筑（主义流派）：放这种牌时额外加分 */
  bias?: Partial<Record<District, number>>;
  redraw: boolean;
  /** 战中花钱：none 不花；smart 落下风时才用；spam 开打就全用 */
  actions: 'none' | 'smart' | 'spam';
  target: 'weakest' | 'strongest';
  strike: boolean;
}

export const SCORE: Policy = { name: '认真摆（均衡）', place: 'score', weights: BALANCED, redraw: true, actions: 'smart', target: 'weakest', strike: true };
export const RANDOM: Policy = { ...SCORE, name: '乱摆', place: 'random' };
export const NOTHING: Policy = { ...SCORE, name: '什么都不建', place: 'none', redraw: false, actions: 'none' };
export const ARMY: Policy = { ...SCORE, name: '只看战力', weights: { power: 1, sci: 0.05, gold: 0.01 } };
export const SCIENCE: Policy = { ...SCORE, name: '科研优先', weights: { power: 1, sci: 0.9, gold: 0.03 } };
export const GOLD: Policy = { ...SCORE, name: '金币优先', weights: { power: 1, sci: 0.2, gold: 0.25 } };
export function intended(d: Doctrine): Policy {
  const core = DOCTRINE[d].core, ex = DOCTRINE[d].exclusive;
  const w: Weights = d === 'gold' ? { ...BALANCED, gold: 0.1 } : BALANCED;
  return { ...SCORE, name: `${DOCTRINE[d].short}的本行`, weights: w, bias: { [core]: 2.5, [ex]: 4 } };
}

export interface FightLog {
  year: number;
  won: boolean;
  seconds: number;
  lowShare: number;
  power: number;
  rivalPower: number;
  units: number;
  rivalUnits: number;
  income: number;
  sci: number;
  gold: number;
  spent: number;
  built: number;
  inTri: number;
  maxEra: number;
}
export interface RunLog {
  doctrine: Doctrine;
  result: 'won' | 'lost';
  year: number;
  losses: number;
  fights: FightLog[];
  startTriangles: number;
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function buildPhase(run: Run, p: Policy, rnd: () => number): void {
  if (p.place === 'none') return;
  const w = p.weights;
  const placeAll = (): void => {
    for (let guard = 0; guard < 12 && run.hand.length > 0; guard++) {
      const yl = yearsLeft(run);
      const plan = (w.plan ?? 0) > 0 ? planTiling(run.board) : [];
      const pw = (w.plan ?? 0) * Math.min(1, yl / 4);
      let bi = -1, bh = -1, bv = -Infinity;
      for (let i = 0; i < run.hand.length; i++) {
        const type = run.hand[i]!.type;
        const valid = validHexes(run.board, type);
        if (valid.length === 0) continue;
        if (p.place === 'random') {
          const v = rnd();
          if (v > bv) { bv = v; bi = i; bh = valid[Math.floor(rnd() * valid.length)]!; }
          continue;
        }
        for (const h of valid) {
          const v = scoreAfterPlace(run.board, run.doctrine, type, h, w, yl) + (p.bias?.[type] ?? 0) + pw * planFit(run.board, plan, type, h);
          if (v > bv) { bv = v; bi = i; bh = h; }
        }
      }
      if (bi < 0 || !canPlace(run, bi, bh)) break;
      place(run, bi, bh);
    }
  };
  const openArc = (): boolean => {
    const c = expandCost(run);
    if (c === null || run.gold < c) return false;
    // 挑可建格最多的那一段；乱摆的随便挑
    let best = -1, bs = -1;
    ARCS.forEach((a, k) => {
      if (run.board.hexes[a[0]!]!.unlocked) return;
      const s = p.place === 'random' ? rnd() : a.filter((i) => buildable(run.board.hexes[i]!)).length + rnd() * 0.1;
      if (s > bs) { bs = s; best = k; }
    });
    return best >= 0 && expand(run, best);
  };
  for (let guard = 0; guard < 8; guard++) {
    if (emptyHexes(run.board) < Math.min(2, run.hand.length) && !openArc()) break;
    const before = run.hand.length;
    placeAll();
    if (run.hand.length === before) break;
  }
  if (emptyHexes(run.board) === 0) openArc();
  // 放不下去的牌（没有空地、也没有同名可叠的）卖掉
  const sellDead = (): void => {
    for (let i = run.hand.length - 1; i >= 0; i--) if (validHexes(run.board, run.hand[i]!.type).length === 0) sell(run, i);
  };
  if (expandCost(run) === null || emptyHexes(run.board) > 0) sellDead();
  const reserve = (): number => {
    const ec = expandCost(run);
    // 会用战中手段的：眼前这一仗不稳（战力不到对手的 1.4 倍）才留一份佣兵钱
    const tight = p.actions !== 'none' && evalPlayer(run).power < 1.4 * Math.min(...run.rivals.filter((x) => x.walls > 0).map((x) => evaluate(x.board, x.doctrine).power));
    return (ec !== null && emptyHexes(run.board) <= 2 ? ec : 0) + (tight ? mercPrice(run) : 0);
  };
  // 手里空了、钱有富余就换牌
  if (p.redraw) {
    for (let k = 0; k < TUNE.redrawMax; k++) {
      const c = redrawCost(run);
      if (c === null || run.hand.length > 0 || run.gold < c + reserve()) break;
      redraw(run);
      if (emptyHexes(run.board) < 2) openArc();
      placeAll();
      sellDead();
    }
  }
  // 剩下的金币拿去升级：每次升"每个金币涨分最多"的那一座
  for (let guard = 0; guard < 30; guard++) {
    const yl = yearsLeft(run);
    const base = boardValue(evaluate(run.board, run.doctrine), w, yl);
    let best = -1, bg = 0;
    const can: number[] = [];
    for (let i = 1; i < HEX_COUNT; i++) {
      const c = upgradeCost(run, i);
      if (c + reserve() > run.gold) continue;
      can.push(i);
      const h = run.board.hexes[i]!;
      h.level++;
      const g = (boardValue(evaluate(run.board, run.doctrine), w, yl) - base) / c;
      h.level--;
      if (g > bg) { bg = g; best = i; }
    }
    if (p.place === 'random' && can.length > 0) best = can[Math.floor(rnd() * can.length)]!;
    if (best < 0) break;
    upgrade(run, best);
  }
  // 每年一次免费移位：挑涨分最多的那一步（凑三角、换个更合适的地形）
  if (p.place === 'score' && !run.moved) {
    const yl = yearsLeft(run);
    const base = boardValue(evaluate(run.board, run.doctrine), w, yl);
    let bf = -1, bt = -1, bg = 0.5;
    for (let f = 1; f < HEX_COUNT; f++) {
      const a = run.board.hexes[f]!;
      if (!a.unlocked || a.district === null) continue;
      for (let t = 1; t < HEX_COUNT; t++) {
        const b = run.board.hexes[t]!;
        if (!b.unlocked || b.district !== null || !buildable(b)) continue;
        b.district = a.district; b.level = a.level; b.era = a.era;
        const d: District = a.district, l = a.level, e = a.era;
        a.district = null; a.level = 0; a.era = 1;
        const g = boardValue(evaluate(run.board, run.doctrine), w, yl) - base;
        a.district = d; a.level = l; a.era = e;
        b.district = null; b.level = 0; b.era = 1;
        if (g > bg) { bg = g; bf = f; bt = t; }
      }
    }
    if (bf >= 0) move(run, bf, bt);
  }
  // 科研：每次推"每点科研涨分最多"的那一格
  for (let guard = 0; guard < 30; guard++) {
    const yl = yearsLeft(run);
    const base = boardValue(evaluate(run.board, run.doctrine), w, yl);
    let best = -1, bg = 0;
    const can: number[] = [];
    for (let i = 0; i < HEX_COUNT; i++) {
      const c = modernizeCost(run, i);
      if (c > run.science) continue;
      can.push(i);
      const h = run.board.hexes[i]!;
      h.era++;
      const g = (boardValue(evaluate(run.board, run.doctrine), w, yl) - base) / c;
      h.era--;
      if (g > bg) { bg = g; best = i; }
    }
    if (p.place === 'random' && can.length > 0) best = can[Math.floor(rnd() * can.length)]!;
    if (best < 0) break;
    modernize(run, best);
  }
}

function pickTarget(run: Run, p: Policy): void {
  let best = -1, bp = p.target === 'weakest' ? Infinity : -Infinity;
  run.rivals.forEach((_, i) => {
    if (!rivalAlive(run, i)) return;
    const pw = evalRival(run, i).power;
    if (p.target === 'weakest' ? pw < bp : pw > bp) { bp = pw; best = i; }
  });
  setTarget(run, best);
}

function fight(run: Run, b: Battle, p: Policy): void {
  runBattle(b, (bt) => {
    if (p.strike && bt.sides[0].strike >= 100) {
      const s = bestStrikeSpot(bt, 0);
      if (s !== null) strike(bt, 0, s[0], s[1]);
    }
    if (p.actions === 'none' || bt.tick % 10 !== 0) return;
    if (p.actions === 'spam') {
      while (run.gold >= bribePrice(run) && buyBribe(run, bt) > 0) { /* 用光为止 */ }
      while (run.gold >= mercPrice(run) && buyMercs(run, bt)) { /* 用光为止 */ }
      return;
    }
    // smart：接战之后落了下风才掏钱
    if (bt.t < 4) return;
    const share = hpShare(bt);
    if (share < 0.47 && bt.sides[0].mercLeft > 0) buyMercs(run, bt);
    else if (share < 0.4 && bt.sides[0].bribeLeft > 0) buyBribe(run, bt);
  });
}

function loot(run: Run, p: Policy, rnd: () => number): void {
  if (run.loot === null) return;
  if (p.place === 'none') { takeLoot(run, -1); return; }
  let best = -1, bv = -Infinity;
  const yl = yearsLeft(run);
  run.loot.forEach((c, i) => {
    const valid = validHexes(run.board, c.type);
    if (valid.length === 0 && emptyHexes(run.board) === 0 && expandCost(run) === null) return;
    let v = -1e9;
    if (p.place === 'random') v = rnd();
    else if (valid.length === 0) v = 0;
    else for (const h of valid) v = Math.max(v, scoreAfterPlace(run.board, run.doctrine, c.type, h, p.weights, yl) + (p.bias?.[c.type] ?? 0));
    if (v > bv) { bv = v; best = i; }
  });
  takeLoot(run, best);
}

export function playRun(seed: number, doctrine: Doctrine, tier: number, p: Policy, onYear?: (run: Run) => void): RunLog {
  const run = createRun(seed, doctrine, tier);
  const rnd = lcg(seed ^ 0x5bd1e995);
  const log: RunLog = { doctrine, result: 'lost', year: 1, losses: 0, fights: [], startTriangles: evalPlayer(run).triangles.length };
  const phase = (): Run['phase'] => run.phase;
  for (let guard = 0; guard < 40 && phase() === 'build'; guard++) {
    buildPhase(run, p, rnd);
    pickTarget(run, p);
    onYear?.(run);
    const pe = evalPlayer(run), re = evalRival(run, run.target);
    const goldBefore = run.gold;
    const b = beginBattle(run, false, false);
    if (b === null) break;
    fight(run, b, p);
    const built = run.board.hexes.filter((h, i) => i > 0 && h.unlocked && h.district !== null);
    const rep = endBattle(run, b);
    log.fights.push({
      year: phase() === 'won' || phase() === 'lost' ? run.year : run.year - 1, won: rep.won, seconds: rep.seconds, lowShare: rep.lowShare, power: pe.power, rivalPower: re.power,
      units: pe.units, rivalUnits: re.units, income: pe.gold, sci: pe.sci, gold: goldBefore, spent: run.spent, built: built.length, inTri: pe.triangles.length * 3,
      maxEra: built.reduce((m, h) => Math.max(m, h.era), run.board.hexes[0]!.era),
    });
    if (phase() === 'loot') loot(run, p, rnd);
  }
  log.result = phase() === 'won' ? 'won' : 'lost';
  log.year = run.year;
  log.losses = run.losses;
  return log;
}

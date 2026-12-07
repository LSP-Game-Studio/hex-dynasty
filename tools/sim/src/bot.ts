// 会玩一整局的机器人。它只走 @hex/kernel 给玩家的那些函数（place / merge / rotate / redraw / expand / beginBattle …），
// 所以它量出来的就是玩家面对的那套规则。换一个 Policy 就是另一种打法。
import {
  ARCS, BALANCED, CARD, HEX_COUNT, MAX_LEVEL, MAX_TIER, TUNE, beginBattle, bestPlacement, bestRot, bestSpot, bestSwap, boardValue, buildable, canDemolish, canMerge, canMove, canPlace, castMiracle, createRun, demolish, drop,
  emptyHexes, endBattle, evalPlayer, evalRival, evaluate, expand, expandCost, merge, place, playerTier, previewDrop, redraw, redrawCost, rivalAlive, rivalPower, rivalTier, rotChoices, rotate, runBattle, sell,
  planCard, recipeStates, setTarget, spoilLevel, takeLoot, tuneRots, upgrade, upgradeCost, validHexes, yearsLeft,
} from '@hex/kernel';
import type { Battle, Empire, Grade, Run, Weights } from '@hex/kernel';

export interface Policy {
  name: string;
  /**
   * score  每张牌挑分数最高的格子和朝向
   * casual 每张牌随便指三个能放的格子，照着预览挑战力涨得最多的那个（朝向用界面默认给的）——不规划、不换牌、不合并
   * random 随便找个能放的格子、随便一个朝向
   * none   什么都不建
   */
  place: 'score' | 'casual' | 'random' | 'none';
  weights: Weights;
  redraw: boolean;
  /** 每年开战前把岛重排一遍：能涨分的合并都并上，反复挑涨分最多的一步挪（搬到空地或两座互换，不花钱），到不涨为止；再把有朝向的建筑对一遍 */
  combo: boolean;
  /** weakest 挑最弱的；strongest 挑最强的；sure 挑打得过的里头最强的（战力比 1.25 以上），都打不过就挑最弱的 */
  target: 'weakest' | 'strongest' | 'sure';
  miracle: boolean;
  /** 岛摆满之后，手里放不下的牌要是换掉岛上哪一座能涨分，就拆了换上（到了第三阶的祭坛就是这么被换掉的） */
  demolish: boolean;
  /** 看着预告挑对手：打得过的那几个里头，挑"缴获的那张牌放到自己岛上涨分最多"的（缺省照 target 挑） */
  spoils?: boolean;
}

export const GREEDY: Policy = { name: '认真摆', place: 'score', weights: BALANCED, redraw: true, combo: false, target: 'sure', miracle: true, demolish: true, spoils: true };
export const COMBO: Policy = { ...GREEDY, name: '认真摆·会调阵', combo: true };
export const CASUAL: Policy = { ...GREEDY, name: '随手摆（三格里挑一格）', place: 'casual', redraw: false, target: 'weakest', demolish: false };
export const RANDOM: Policy = { ...GREEDY, name: '乱摆', place: 'random', redraw: false, target: 'weakest', demolish: false };
export const NOTHING: Policy = { ...GREEDY, name: '什么都不建', place: 'none', redraw: false, target: 'weakest', demolish: false };
export const ARMY: Policy = { ...GREEDY, name: '只看战力', weights: { power: 1, oracle: 0, gold: 0.01 } };
export const ORACLE: Policy = { ...GREEDY, name: '神谕优先', weights: { power: 1, oracle: 1.6, gold: 0.03 } };
export const GOLD: Policy = { ...GREEDY, name: '金币优先', weights: { power: 1, oracle: 0.3, gold: 0.3 } };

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
  gold: number;
  built: number;
  /** 被点到过的建筑有几座、一共点了几次、最多的一座点了几次、几波、几道脉冲 */
  lit: number;
  acts: number;
  maxActs: number;
  waves: number;
  pulses: number;
  tier: number;
  rivalTier: number;
  /** 岛摆满了：四段外圈都开了、没有一块空地 */
  full: boolean;
  /** 三级的建筑有几座（王城不算） */
  l3: number;
  /** 岛上别国的专属建筑有几座；成了的配方有哪几套 */
  foreign: number;
  recipes: string[];
  grade: Grade;
  /** 打完那一刻赢的一方还剩多少血（相对它开战时的总血量） */
  left: number;
}
export interface RunLog {
  empire: Empire;
  result: 'won' | 'lost';
  year: number;
  losses: number;
  fights: FightLog[];
  /** 这一局一共进账多少金币（开局的 30、每年的收成和战利、折现、卖牌、拆除的返还），结束时手里还剩多少 */
  earned: number;
  goldEnd: number;
  /** 钱花在哪：换牌、花金币升级、扩地各多少金币；换了几次牌、升了几级、拆了几座 */
  spend: Spend;
}
export interface Spend {
  redraw: number;
  upgrade: number;
  expand: number;
  redraws: number;
  upgrades: number;
  demolished: number;
  /** 挪了几步（搬到空地、两座互换） */
  moves: number;
}

/** 卖牌、拆除这类"换回金币"的进账，记到这一局的总进账里 */
let refunds = 0;
let spend: Spend = { redraw: 0, upgrade: 0, expand: 0, redraws: 0, upgrades: 0, demolished: 0, moves: 0 };
function sellCard(run: Run, i: number): void {
  const g = run.gold;
  if (sell(run, i)) refunds += run.gold - g;
}

/** 换牌值不值：一次换牌的价不超过"花金币升一级（一级升二级）"的这么多倍才换 */
const REDRAW_WORTH = 1.5;

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function openArc(run: Run, p: Policy, rnd: () => number): boolean {
  const c = expandCost(run);
  if (c === null || run.gold < c) return false;
  // 挑可建格最多的那一段；不认真的随便挑
  let best = -1, bs = -1;
  ARCS.forEach((a, k) => {
    if (run.board.hexes[a[0]!]!.unlocked) return;
    const s = p.place !== 'score' ? rnd() : a.filter((i) => buildable(run.board.hexes[i]!)).length + rnd() * 0.1;
    if (s > bs) { bs = s; best = k; }
  });
  if (best < 0 || !expand(run, best)) return false;
  spend.expand += c;
  return true;
}

/** 到了最高一阶，神谕就不值钱了 */
function weightsNow(run: Run, p: Policy): Weights {
  return playerTier(run) >= MAX_TIER ? { ...p.weights, oracle: 0 } : p.weights;
}

function placeAll(run: Run, p: Policy, rnd: () => number): void {
  const w = weightsNow(run, p);
  for (let guard = 0; guard < 12 && run.hand.length > 0; guard++) {
    const yl = yearsLeft(run);
    const tier = playerTier(run);
    let bi = -1, bh = -1, br = 0, bv = -Infinity;
    for (let i = 0; i < run.hand.length; i++) {
      const type = run.hand[i]!.type, lv = run.hand[i]!.level ?? 1;
      const valid = validHexes(run.board, type);
      if (valid.length === 0) continue;
      if (p.place === 'random') {
        const v = rnd();
        if (v > bv) { bv = v; bi = i; bh = valid[Math.floor(rnd() * valid.length)]!; br = -2; }
      } else if (p.place === 'casual') {
        // 手里的牌按顺序来：这一张随便指三格，挑战力最高的
        for (let k = 0; k < 3; k++) {
          const h = valid[Math.floor(rnd() * valid.length)]!;
          const pl = bestRot(run.board, run.empire, tier, type, h, { power: 1, oracle: 0, gold: 0 }, yl, lv);
          if (pl.value > bv) { bv = pl.value; bi = i; bh = h; br = pl.rot; }
        }
        break;
      } else {
        const pl = bestPlacement(run.board, run.empire, tier, type, w, yl, lv);
        if (pl !== null && pl.value > bv) { bv = pl.value; bi = i; bh = pl.hex; br = pl.rot; }
      }
    }
    if (bi < 0 || !canPlace(run, bi, bh)) break;
    const fresh = run.board.hexes[bh]!.card === null;
    place(run, bi, bh, br === -2 ? 0 : br);
    if (br === -2 && fresh) {
      const ch = rotChoices(run.board, bh);
      rotate(run, bh, ch[Math.floor(rnd() * ch.length)]!);
    }
  }
}

/** 把两座同名同级的并成一座，腾一格出来。need = 非并不可（没空地了）；否则只在分数涨的时候并 */
function mergeBest(run: Run, w: Weights, need: boolean): boolean {
  const yl = yearsLeft(run), tier = playerTier(run);
  const base = boardValue(evaluate(run.board, run.empire, tier), w, yl);
  let bf = -1, bt = -1, bv = need ? -Infinity : base + 0.5;
  for (let f = 1; f < HEX_COUNT; f++) {
    for (let t = 1; t < HEX_COUNT; t++) {
      if (!canMerge(run, f, t)) continue;
      const a = run.board.hexes[f]!, b = run.board.hexes[t]!;
      const keep = { card: a.card, level: a.level, rot: a.rot };
      b.level++;
      a.card = null; a.level = 0;
      const v = boardValue(evaluate(run.board, run.empire, tier), w, yl);
      a.card = keep.card; a.level = keep.level; a.rot = keep.rot;
      b.level--;
      if (v > bv) { bv = v; bf = f; bt = t; }
    }
  }
  return bf >= 0 && merge(run, bf, bt);
}

/** 岛摆满了、手里的牌放不下：把岛上的哪一座拆了换上它涨分最多，就换。换了一座返回 true */
function swapIn(run: Run, w: Weights): boolean {
  if (expandCost(run) !== null || emptyHexes(run.board) > 0) return false;
  const yl = yearsLeft(run), tier = playerTier(run);
  let bc = -1, bh = -1, br = 0, bg = 0;
  for (let c = 0; c < run.hand.length; c++) {
    const type = run.hand[c]!.type;
    if (run.hand.findIndex((x) => x.type === type) !== c || validHexes(run.board, type).length > 0) continue;
    const s = bestSwap(run.board, run.empire, tier, type, w, yl, run.hand[c]!.level ?? 1);
    if (s !== null && s.gain > bg && canDemolish(run, s.hex)) { bg = s.gain; bc = c; bh = s.hex; br = s.rot; }
  }
  if (bc < 0) return false;
  const g = run.gold;
  demolish(run, bh);
  refunds += run.gold - g;
  spend.demolished++;
  return place(run, bc, bh, br);
}

/** 一年里最多挪这么多步（一步 = 把所有"搬到空地 / 两座互换"试一遍、挑涨分最多的） */
const REARRANGE_STEPS = 8;
/** 重排：每一步照着拖拽预览（previewDrop，和玩家看到的一样）挑涨分最多的那一挪，涨不动了就停。返回挪了几步 */
function rearrange(run: Run, w: Weights): number {
  const yl = yearsLeft(run);
  const hexes = run.board.hexes;
  let n = 0;
  for (; n < REARRANGE_STEPS; n++) {
    const base = boardValue(evalPlayer(run), w, yl);
    let bf = -1, bt = -1, bg = 0.5;
    for (let f = 1; f < HEX_COUNT; f++) {
      if (!hexes[f]!.unlocked || hexes[f]!.card === null) continue;
      for (let t = 1; t < HEX_COUNT; t++) {
        // 互换是对称的：两座都有建筑时只试一次
        if (!canMove(run, f, t) || (hexes[t]!.card !== null && t < f)) continue;
        const ev = previewDrop(run, f, t);
        if (ev === null) continue;
        const g = boardValue(ev, w, yl) - base;
        if (g > bg) { bg = g; bf = f; bt = t; }
      }
    }
    if (bf < 0) break;
    drop(run, bf, bt);
  }
  return n;
}

function buildPhase(run: Run, p: Policy, rnd: () => number): void {
  if (p.place === 'none') return;
  const w = weightsNow(run, p);
  const smart = p.place === 'score';
  const stuck = (): boolean => emptyHexes(run.board) === 0 && run.hand.length > 0 && !run.hand.some((c) => validHexes(run.board, c.type).length > 0);
  for (let guard = 0; guard < 8; guard++) {
    if (emptyHexes(run.board) < Math.min(2, run.hand.length)) {
      const opened = openArc(run, p, rnd);
      // 开不动地、牌又放不下：认真的会并一座腾格子
      if (!opened && stuck() && !(smart && mergeBest(run, w, true))) break;
    }
    const before = run.hand.length;
    placeAll(run, p, rnd);
    if (run.hand.length === before) break;
  }
  if (emptyHexes(run.board) === 0) openArc(run, p, rnd);
  // 放不下去的牌（没有空地、也没有同名可叠的）卖掉
  const sellDead = (): void => {
    if (p.demolish) for (let k = 0; k < 6 && swapIn(run, w); k++) placeAll(run, p, rnd);
    for (let i = run.hand.length - 1; i >= 0; i--) if (validHexes(run.board, run.hand[i]!.type).length === 0) sellCard(run, i);
  };
  if (expandCost(run) === null || emptyHexes(run.board) > 0) sellDead();
  const reserve = (): number => {
    const ec = expandCost(run);
    return ec !== null && emptyHexes(run.board) <= 2 ? ec : 0;
  };
  // 手里空了、钱有富余就换牌：一年之内越换越贵，贵过"三张牌顶得上的升级钱"就不换了；岛上没有一处能再收牌的也不换
  if (p.redraw) {
    for (let k = 0; k < 12; k++) {
      const c = redrawCost(run);
      if (c === null || run.hand.length > 0 || run.gold < c + reserve() || c > TUNE.levelCost[0] * REDRAW_WORTH) break;
      const room = emptyHexes(run.board) > 0 || expandCost(run) !== null || run.board.hexes.some((h, i) => i > 0 && h.unlocked && h.card !== null && h.level < MAX_LEVEL);
      if (!room) break;
      redraw(run);
      spend.redraw += c;
      spend.redraws++;
      if (emptyHexes(run.board) < 2) openArc(run, p, rnd);
      placeAll(run, p, rnd);
      sellDead();
    }
  }
  // 剩下的金币拿去升级：认真的每次升"每个金币涨分最多"的那一座；不认真的钱够两倍才随便升一座
  for (let guard = 0; guard < 30; guard++) {
    const yl = yearsLeft(run), tier = playerTier(run);
    const can: number[] = [];
    let best = -1, bg = 0;
    const base = smart ? boardValue(evaluate(run.board, run.empire, tier), w, yl) : 0;
    for (let i = 1; i < HEX_COUNT; i++) {
      const c = upgradeCost(run, i);
      if (c + reserve() > run.gold * (smart ? 1 : 0.5)) continue;
      can.push(i);
      if (!smart) continue;
      const h = run.board.hexes[i]!;
      h.level++;
      const g = (boardValue(evaluate(run.board, run.empire, tier), w, yl) - base) / c;
      h.level--;
      if (g > bg) { bg = g; best = i; }
    }
    if (!smart && can.length > 0) best = can[Math.floor(rnd() * can.length)]!;
    if (best < 0) break;
    spend.upgrade += upgradeCost(run, best);
    spend.upgrades++;
    upgrade(run, best);
  }
  // 认真的每年把王令对到最值的方向（转向不花钱；随手摆、乱摆的不管它，开局对着校场就一直对着）
  if (smart && !p.combo) {
    const h = run.board.hexes[0]!;
    const was = h.rot;
    let best = was, bv = boardValue(evalPlayer(run), w, yearsLeft(run)) + 1e-6;
    for (const r of rotChoices(run.board, 0)) {
      if (r === was) continue;
      h.rot = r;
      const v = boardValue(evalPlayer(run), w, yearsLeft(run));
      if (v > bv) { bv = v; best = r; }
    }
    h.rot = was;
    if (best !== was) rotate(run, 0, best);
  }
  if (p.combo) {
    const yl = yearsLeft(run), tier = playerTier(run);
    // 能让分数涨的合并
    for (let k = 0; k < 3 && mergeBest(run, w, false); k++) { /* 并到不涨为止 */ }
    // 移位不花钱：反复挑涨分最多的那一步，到不涨为止
    spend.moves += rearrange(run, w);
    // 有朝向的建筑重新对一遍（对完的朝向经 rotate() 写回去）
    const snapshot = run.board.hexes.map((h) => h.rot);
    tuneRots(run.board, run.empire, tier, w, yl);
    run.board.hexes.forEach((h, i) => {
      const want = h.rot;
      h.rot = snapshot[i]!;
      if (want !== h.rot && h.card !== null && CARD[h.card].orient !== 'none') rotate(run, i, want);
    });
  }
}

function pickTarget(run: Run, p: Policy): void {
  const me = evalPlayer(run);
  const mine = me.power;
  let weak = -1, wp = Infinity, strong = -1, sp = -Infinity, sure = -1, up = -Infinity;
  const beatable: number[] = [];
  run.rivals.forEach((_, i) => {
    if (!rivalAlive(run, i)) return;
    const pw = rivalPower(run, i);
    if (pw < wp) { wp = pw; weak = i; }
    if (pw > sp) { sp = pw; strong = i; }
    if (mine >= 1.25 * pw) beatable.push(i);
    if (mine >= 1.25 * pw && pw > up) { up = pw; sure = i; }
  });
  // 看着预告挑：打得过的不止一个时，谁掉的那张牌放到自己岛上涨分最多就打谁（涨得差不多就还是照老办法挑最强的）
  if (p.target === 'sure' && p.spoils === true && p.place === 'score' && beatable.length > 1) {
    const w = weightsNow(run, p), yl = yearsLeft(run);
    const base = boardValue(me, w, yl);
    let best = sure, bg = -Infinity;
    for (const i of beatable) {
      const plan = planCard(run, run.rivals[i]!.spoil!, spoilLevel(run));
      const g = (plan === null ? 0 : boardValue(plan.after, w, yl) - base) + (i === sure ? 0.5 : 0);
      if (g > bg) { bg = g; best = i; }
    }
    sure = best;
  }
  setTarget(run, p.target === 'weakest' ? weak : p.target === 'strongest' ? strong : sure >= 0 ? sure : weak);
}

function fight(b: Battle, p: Policy): void {
  runBattle(b, (bt) => {
    if (!p.miracle || bt.sides[0].miracle < 100 || bt.t < 2.5) return;
    const s = bestSpot(bt, 0);
    if (s !== null) castMiracle(bt, 0, s[0], s[1]);
  });
}

function loot(run: Run, p: Policy, rnd: () => number): void {
  if (run.loot === null) return;
  if (p.place === 'none') { takeLoot(run, -1); return; }
  let best = -1, bv = -Infinity;
  const yl = yearsLeft(run), tier = playerTier(run);
  run.loot.forEach((c, i) => {
    const valid = validHexes(run.board, c.type);
    if (valid.length === 0 && emptyHexes(run.board) === 0 && expandCost(run) === null) return;
    let v = -1e9;
    if (p.place !== 'score') v = rnd() + (i === 0 && p.place === 'casual' ? 0.5 : 0);
    else if (valid.length === 0) {
      // 没有空地、也叠不上去：会拆的机器人看"拆哪一座换上它"涨不涨分（岛摆满之后别国的牌只有这一条路进来）
      const s = p.demolish ? bestSwap(run.board, run.empire, tier, c.type, weightsNow(run, p), yl, c.level ?? 1) : null;
      v = s === null ? 0 : boardValue(evaluate(run.board, run.empire, tier), weightsNow(run, p), yl) + s.gain;
    } else v = bestPlacement(run.board, run.empire, tier, c.type, weightsNow(run, p), yl, c.level ?? 1)?.value ?? 0;
    if (v > bv) { bv = v; best = i; }
  });
  takeLoot(run, best);
}

export function playRun(seed: number, empire: Empire, diff: number, p: Policy, onYear?: (run: Run) => void): RunLog {
  // 和游戏里一样：开局三选一
  const run = createRun(seed, empire, diff, true);
  const rnd = lcg(seed ^ 0x5bd1e995);
  const log: RunLog = { empire, result: 'lost', year: 1, losses: 0, fights: [], earned: run.gold, goldEnd: 0, spend: { redraw: 0, upgrade: 0, expand: 0, redraws: 0, upgrades: 0, demolished: 0, moves: 0 } };
  refunds = 0;
  spend = log.spend;
  const phase = (): Run['phase'] => run.phase;
  if (phase() === 'loot') {
    const g = run.gold;
    loot(run, p, rnd);
    log.earned += run.gold - g;
  }
  for (let guard = 0; guard < 40 && phase() === 'build'; guard++) {
    buildPhase(run, p, rnd);
    pickTarget(run, p);
    onYear?.(run);
    const pe = evalPlayer(run), re = evalRival(run, run.target);
    const goldBefore = run.gold;
    const tier = playerTier(run), rt = rivalTier(run.rivals[run.target]!);
    const rp = rivalPower(run, run.target);
    const b = beginBattle(run, false, false);
    if (b === null) break;
    fight(b, p);
    const built = run.board.hexes.filter((h, i) => i > 0 && h.unlocked && h.card !== null).length;
    const l3 = run.board.hexes.filter((h, i) => i > 0 && h.unlocked && h.card !== null && h.level >= 3).length;
    const full = expandCost({ ...run, phase: 'build' }) === null && emptyHexes(run.board) === 0;
    const foreign = run.board.hexes.filter((h, i) => i > 0 && h.unlocked && h.card !== null && CARD[h.card].empire !== null && CARD[h.card].empire !== run.empire).length;
    const recipes = recipeStates(run.board, run.empire, pe).filter((s) => s.done).map((s) => s.key);
    const rep = endBattle(run, b);
    log.earned += rep.gold;
    const acts = pe.cascade.acts;
    log.fights.push({
      year: phase() === 'won' || phase() === 'lost' ? run.year : run.year - 1, won: rep.won, seconds: rep.seconds, lowShare: rep.lowShare, power: pe.power, rivalPower: rp,
      units: pe.units, rivalUnits: re.units, income: pe.gold, gold: goldBefore, built, lit: acts.filter((a) => a > 0).length, acts: acts.reduce((s, a) => s + a, 0), maxActs: Math.max(...acts),
      waves: pe.cascade.waves, pulses: pe.cascade.pulses.length, tier, rivalTier: rt, full, l3, foreign, recipes, grade: rep.grade, left: rep.left,
    });
    if (phase() === 'loot') {
      const g = run.gold;
      loot(run, p, rnd);
      log.earned += run.gold - g;
    }
  }
  log.result = phase() === 'won' ? 'won' : 'lost';
  log.year = run.year;
  log.losses = run.losses;
  log.earned += refunds;
  log.goldEnd = run.gold;
  return log;
}

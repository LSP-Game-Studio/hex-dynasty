// 一局：建造 → 选对手 → 开战 → 结算（两边都长一年）→ 战利品 → 建造……三个对手各打下四次就统一了；输三场就亡国。
// 整个 Run 是纯数据（JSON 存得下），所有改动都走这里的函数；同一个种子、同一串操作 → 同一局。
import { DISTRICT, DOCTRINE, DOCTRINES, MAX_LEVEL, RIVAL, TIERS, TUNE } from './content';
import type { District, Doctrine } from './content';
import { ARCS, HEX_COUNT, buildable, generateBoard } from './board';
import type { Board } from './board';
import { eraCost, evaluate } from './rules';
import type { Eval } from './rules';
import { bribe, createBattle, hireMercs } from './battle';
import type { Battle } from './battle';
import { drawCard, growRival, rivalStartCards } from './ai';
import type { Rival } from './ai';
import { createRng, rngInt } from './rng';
import type { Rng } from './rng';

export interface Card {
  type: District;
  /** 从败者手里缴获的 */
  loot: boolean;
}
export interface Report {
  won: boolean;
  rival: number;
  conquered: boolean;
  gold: number;
  sci: number;
  seconds: number;
  lowShare: number;
}
export interface Run {
  v: 1;
  seed: number;
  /** 随机数状态 */
  s: number;
  doctrine: Doctrine;
  tier: number;
  /** 第几年（每打一场过一年） */
  year: number;
  wins: number;
  losses: number;
  hearts: number;
  gold: number;
  science: number;
  board: Board;
  hand: Card[];
  redraws: number;
  /** 今年的免费移位用掉没有 */
  moved: boolean;
  expands: number;
  rivals: Rival[];
  target: number;
  phase: 'build' | 'battle' | 'loot' | 'won' | 'lost';
  loot: Card[] | null;
  last: Report | null;
  /** 这一场花在佣兵 / 收买上的钱（结算里列出来） */
  spent: number;
}

export const WINS_NEEDED = 3 * TUNE.walls;
/** 最长能打到第几年（全胜 12 年，最多再输两场） */
export const LAST_YEAR = WINS_NEEDED + TUNE.hearts - 1;

function rngOf(run: Run): Rng {
  return { s: run.s };
}
function keep(run: Run, r: Rng): void {
  run.s = r.s;
}

export function createRun(seed: number, doctrine: Doctrine, tier = 0): Run {
  const r = createRng(seed);
  const board = generateBoard(r, doctrine);
  const t = TIERS[Math.max(0, Math.min(TIERS.length - 1, tier))]!;
  const rivals: Rival[] = DOCTRINES.filter((d) => d !== doctrine).map((d) => {
    const rv: Rival = { doctrine: d, board: generateBoard(r, d), science: 0, walls: TUNE.walls, bank: 0 };
    growRival(rv, t, rivalStartCards(d) + t.cards, r, LAST_YEAR);
    return rv;
  });
  const def = DOCTRINE[doctrine];
  const run: Run = {
    v: 1, seed, s: r.s, doctrine, tier: Math.max(0, Math.min(TIERS.length - 1, tier)), year: 1, wins: 0, losses: 0, hearts: TUNE.hearts,
    gold: def.startGold, science: 0, board,
    hand: [{ type: 'barracks', loot: false }, { type: def.core, loot: false }, { type: def.exclusive, loot: false }, { type: drawCard(r, doctrine), loot: false }],
    redraws: 0, moved: false, expands: 0, rivals, target: 0, phase: 'build', loot: null, last: null, spent: 0,
  };
  if (doctrine === 'tech') board.hexes[0]!.era = 2;
  run.s = r.s;
  run.target = weakestRival(run);
  return run;
}

export function evalPlayer(run: Run): Eval {
  return evaluate(run.board, run.doctrine);
}
export function evalRival(run: Run, i: number): Eval {
  const rv = run.rivals[i]!;
  return evaluate(rv.board, rv.doctrine);
}
export function rivalAlive(run: Run, i: number): boolean {
  return run.rivals[i]!.walls > 0;
}
export function weakestRival(run: Run): number {
  let best = -1, bp = Infinity;
  run.rivals.forEach((rv, i) => {
    if (rv.walls <= 0) return;
    const p = evaluate(rv.board, rv.doctrine).power;
    if (p < bp) { bp = p; best = i; }
  });
  return best;
}
export function yearsLeft(run: Run): number {
  return Math.max(0, WINS_NEEDED - run.wins);
}

// ───────────────────────── 建造 ─────────────────────────

export function canPlace(run: Run, handIdx: number, hex: number): boolean {
  const c = run.hand[handIdx];
  const h = run.board.hexes[hex];
  if (run.phase !== 'build' || c === undefined || h === undefined || hex === 0 || !h.unlocked) return false;
  return h.district === null ? buildable(h) : h.district === c.type && h.level < MAX_LEVEL;
}
export function place(run: Run, handIdx: number, hex: number): boolean {
  if (!canPlace(run, handIdx, hex)) return false;
  const h = run.board.hexes[hex]!;
  const c = run.hand.splice(handIdx, 1)[0]!;
  if (h.district === null) { h.district = c.type; h.level = 1; h.era = 1; } else h.level++;
  return true;
}
/** 试放一下：放完之后这座岛是什么样（不改 run） */
export function previewPlace(run: Run, handIdx: number, hex: number): Eval | null {
  if (!canPlace(run, handIdx, hex)) return null;
  const h = run.board.hexes[hex]!;
  const od = h.district, ol = h.level, oe = h.era;
  if (od === null) { h.district = run.hand[handIdx]!.type; h.level = 1; h.era = 1; } else h.level++;
  const ev = evaluate(run.board, run.doctrine);
  h.district = od; h.level = ol; h.era = oe;
  return ev;
}

export function redrawCost(run: Run): number | null {
  return run.phase === 'build' && run.redraws < TUNE.redrawMax ? TUNE.redrawCost[run.redraws]! : null;
}
/** 换牌：手里的全扔，抽三张 */
export function redraw(run: Run): boolean {
  const c = redrawCost(run);
  if (c === null || run.gold < c) return false;
  run.gold -= c;
  run.redraws++;
  const r = rngOf(run);
  run.hand = [];
  for (let i = 0; i < TUNE.drawPerYear; i++) run.hand.push({ type: drawCard(r, run.doctrine), loot: false });
  keep(run, r);
  return true;
}

export function expandCost(run: Run): number | null {
  return run.phase === 'build' && run.expands < ARCS.length ? TUNE.expandCost[run.expands]! : null;
}
/** 开外圈的一段（三格）：开哪一段自己挑 */
export function expand(run: Run, arc: number): boolean {
  const c = expandCost(run);
  const a = ARCS[arc];
  if (c === null || a === undefined || run.gold < c || run.board.hexes[a[0]!]!.unlocked) return false;
  run.gold -= c;
  run.expands++;
  for (const i of a) run.board.hexes[i]!.unlocked = true;
  return true;
}

export function moveCost(run: Run): number {
  return run.moved ? TUNE.moveCost : 0;
}
/** 把一座建筑搬到一块空地上（每年头一次免费） */
export function move(run: Run, from: number, to: number): boolean {
  const a = run.board.hexes[from], b = run.board.hexes[to];
  if (run.phase !== 'build' || a === undefined || b === undefined || from === 0 || to === 0) return false;
  if (a.district === null || !a.unlocked || !b.unlocked || b.district !== null || !buildable(b)) return false;
  const c = moveCost(run);
  if (run.gold < c) return false;
  run.gold -= c;
  run.moved = true;
  b.district = a.district; b.level = a.level; b.era = a.era;
  a.district = null; a.level = 0; a.era = 1;
  return true;
}

export function upgradeCost(run: Run, hex: number): number {
  const h = run.board.hexes[hex];
  if (h === undefined || hex === 0 || !h.unlocked || h.district === null || h.level >= MAX_LEVEL) return Infinity;
  return TUNE.levelCost[h.level - 1]!;
}
/** 花金币把这座建筑升一级 */
export function upgrade(run: Run, hex: number): boolean {
  const c = upgradeCost(run, hex);
  if (run.phase !== 'build' || c > run.gold) return false;
  run.gold -= c;
  run.board.hexes[hex]!.level++;
  return true;
}
/** 卖掉手里的一张牌 */
export function sell(run: Run, handIdx: number): boolean {
  if (run.phase !== 'build' || run.hand[handIdx] === undefined) return false;
  run.hand.splice(handIdx, 1);
  run.gold += TUNE.sellGold;
  return true;
}

export function modernizeCost(run: Run, hex: number): number {
  return eraCost(run.board, run.doctrine, hex);
}
/** 花科研把这一格推进到下一个时代 */
export function modernize(run: Run, hex: number): boolean {
  const c = modernizeCost(run, hex);
  if (run.phase !== 'build' || c > run.science) return false;
  run.science -= c;
  run.board.hexes[hex]!.era++;
  return true;
}

export function setTarget(run: Run, i: number): boolean {
  if (run.phase !== 'build' || run.rivals[i] === undefined || run.rivals[i]!.walls <= 0) return false;
  run.target = i;
  return true;
}

// ───────────────────────── 开战 ─────────────────────────

export function mercCharges(run: Run, ev: Eval): number {
  return 1 + ev.mercExtra;
}
export function bribeCharges(run: Run): number {
  return 1;
}
export function mercPrice(run: Run): number {
  return Math.round((TUNE.mercBase + TUNE.mercPerYear * run.year) * (run.doctrine === 'gold' ? TUNE.goldDiscount : 1));
}
export function bribePrice(run: Run): number {
  return Math.round((TUNE.bribeBase + TUNE.bribePerYear * run.year) * (run.doctrine === 'gold' ? TUNE.goldDiscount : 1));
}
export function mercCount(run: Run): number {
  return Math.round(TUNE.mercCount + TUNE.mercCountPerYear * run.year);
}

export function beginBattle(run: Run, record = false, autoPlayer = false): Battle | null {
  if (run.phase !== 'build' || !rivalAlive(run, run.target)) return null;
  const r = rngOf(run);
  const seed = rngInt(r, 0x7fffffff);
  keep(run, r);
  const rv = run.rivals[run.target]!;
  const pe = evalPlayer(run), re = evaluate(rv.board, rv.doctrine);
  run.phase = 'battle';
  run.spent = 0;
  return createBattle({ ev: pe, doctrine: run.doctrine, stat: 1 }, { ev: re, doctrine: rv.doctrine, stat: TIERS[run.tier]!.stat }, seed, {
    record, autoPlayer, mercs: mercCharges(run, pe), bribes: bribeCharges(run),
  });
}
export function buyMercs(run: Run, b: Battle): boolean {
  const p = mercPrice(run);
  if (run.phase !== 'battle' || run.gold < p || !hireMercs(b, 0, mercCount(run))) return false;
  run.gold -= p;
  run.spent += p;
  return true;
}
export function buyBribe(run: Run, b: Battle): number {
  const p = bribePrice(run);
  if (run.phase !== 'battle' || run.gold < p) return 0;
  const n = bribe(b, 0);
  if (n > 0) { run.gold -= p; run.spent += p; }
  return n;
}

/** 一场打完：算账、两边都过一年、发牌。赢了进战利品，打下第十二场就统一了 */
export function endBattle(run: Run, b: Battle): Report {
  const won = b.winner === 0;
  const rv = run.rivals[run.target]!;
  const pe = evalPlayer(run);
  let gold = pe.gold, sci = pe.sci, conquered = false;
  if (won) {
    run.wins++;
    rv.walls--;
    gold += TUNE.winGold + TUNE.winGoldPerYear * run.year;
    sci += TUNE.winSci;
    if (rv.walls <= 0) { conquered = true; gold += TUNE.conquerGold; sci += TUNE.conquerSci; }
  } else {
    run.losses++;
    run.hearts--;
    gold += TUNE.loseGold + TUNE.loseGoldPerYear * run.year;
  }
  run.gold += gold;
  run.science += sci;
  const rep: Report = { won, rival: run.target, conquered, gold, sci, seconds: b.t, lowShare: b.lowShare };
  run.last = rep;
  if (run.hearts <= 0) { run.phase = 'lost'; return rep; }
  if (run.wins >= WINS_NEEDED) { run.phase = 'won'; return rep; }
  // 过一年
  run.year++;
  run.redraws = 0;
  run.moved = false;
  const r = rngOf(run);
  const tier = TIERS[run.tier]!;
  const pace = TUNE.rivalPace[Math.min(TUNE.rivalPace.length, run.year) - 1]!;
  // 打输的这一年对手原地庆功、不长：输一场换来一年的喘息
  if (won) for (const x of run.rivals) if (x.walls > 0) growRival(x, tier, RIVAL[x.doctrine].perYear * pace + tier.cards + (won && x === rv ? TUNE.rivalRally : 0), r, yearsLeft(run));
  for (let i = 0; i < TUNE.drawPerYear && run.hand.length < TUNE.handCap; i++) run.hand.push({ type: drawCard(r, run.doctrine), loot: false });
  if (won) {
    // 三选一：败者的专属建筑 + 两张普通牌
    const a = drawCard(r, run.doctrine), c = drawCard(r, run.doctrine);
    run.loot = [{ type: DOCTRINE[rv.doctrine].exclusive, loot: true }, { type: a, loot: false }, { type: c === a ? 'barracks' : c, loot: false }];
    run.phase = 'loot';
  } else run.phase = 'build';
  keep(run, r);
  if (!rivalAlive(run, run.target)) run.target = weakestRival(run);
  return rep;
}

/** 拿第 i 张战利品；i = -1 折成金币 */
export function takeLoot(run: Run, i: number): boolean {
  if (run.phase !== 'loot' || run.loot === null) return false;
  const c = run.loot[i];
  if (c !== undefined) {
    if (run.hand.length >= TUNE.handCap) run.hand.shift();
    run.hand.push(c);
  } else run.gold += TUNE.lootCash;
  run.loot = null;
  run.phase = 'build';
  return true;
}

export function emptyHexes(board: Board): number {
  let n = 0;
  for (let i = 1; i < HEX_COUNT; i++) {
    const h = board.hexes[i]!;
    if (h.unlocked && h.district === null && buildable(h)) n++;
  }
  return n;
}
export function districtName(d: District): string {
  return DISTRICT[d].name;
}

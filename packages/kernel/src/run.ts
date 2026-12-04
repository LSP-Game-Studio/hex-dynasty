// 一局：建造 → 选对手 → 开战（先是战前的连锁，再是战场）→ 结算（两边都长一年）→ 战利品 → 建造……
// 三个对手各打下四次就统一了；输三场就亡国。
// 整个 Run 是纯数据（JSON 存得下），所有改动都走这里的函数；同一个种子、同一串操作 → 同一局。
import { CARD, DIFFICULTY, EMPIRE, EMPIRES, EMPIRE_CARDS, MAX_LEVEL, TUNE } from './content';
import type { CardType, Empire } from './content';
import { ARCS, HEX_COUNT, buildable, cardsIn, clearHex, cloneBoard, generateBoard, swapHexes } from './board';
import type { Board } from './board';
import { evaluate, rankOf, tierOf } from './rules';
import type { Eval } from './rules';
import { createBattle } from './battle';
import type { Battle } from './battle';
import { aimHex, applyPlace, drawCard, giftRival, growRival, rivalRank, rivalTier, rotChoices } from './ai';
import type { Rival } from './ai';
import { createRng, rngInt } from './rng';
import type { Rng } from './rng';

export interface Card {
  type: CardType;
  /** 别国的专属牌：从败者手里缴获的，或者它在场之后从牌堆里抽到的 */
  loot: boolean;
  /** 这张牌自己带几级（缺省一级）：中后期的战利品带二级、三级 */
  level?: number;
}
export interface Report {
  won: boolean;
  rival: number;
  conquered: boolean;
  gold: number;
  oracle: number;
  /** 商栈的击杀进账（已含在 gold 里） */
  bounty: number;
  seconds: number;
  lowShare: number;
  /** 这一年飞升到了第几阶（0 = 没有） */
  ascended: number;
}
export interface Run {
  v: 2;
  seed: number;
  /** 随机数状态 */
  s: number;
  empire: Empire;
  /** 难度档 */
  diff: number;
  /** 第几年（每打一场过一年） */
  year: number;
  wins: number;
  losses: number;
  hearts: number;
  gold: number;
  /** 攒下的神谕：到了数全国飞升一阶 */
  oracle: number;
  board: Board;
  hand: Card[];
  redraws: number;
  expands: number;
  rivals: Rival[];
  target: number;
  phase: 'build' | 'battle' | 'loot' | 'won' | 'lost';
  loot: Card[] | null;
  last: Report | null;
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
const clampDiff = (d: number): number => Math.max(0, Math.min(DIFFICULTY.length - 1, Math.floor(d)));

/**
 * draft = 开局三选一（游戏里是开着的）：开局手里只有农庄和两张专属牌，第四张从三张里挑——
 * 头一张总是星象祭坛（想走飞升的不用赌抽不抽得到），另外两张是牌堆里随机的两种。挑完才进建造。
 * 不开的话第四张直接随机发（测试里摆场面用）。
 */
export function createRun(seed: number, empire: Empire, diff = 0, draft = false): Run {
  const r = createRng(seed);
  const board = generateBoard(r);
  // 开局王令对着那座校场
  aimHex(board, empire, 1, 0);
  const d = DIFFICULTY[clampDiff(diff)]!;
  const rivals: Rival[] = EMPIRES.filter((e) => e !== empire).map((e) => {
    const rv: Rival = { empire: e, board: generateBoard(r), oracle: 0, walls: TUNE.walls, bank: 0 };
    // 和玩家一样不用赌抽不抽得到祭坛：开局就有一座
    giftRival(rv, 'altar', LAST_YEAR);
    growRival(rv, d, d.head, r, LAST_YEAR);
    rv.oracle = 0;
    return rv;
  });
  const def = EMPIRE[empire];
  const run: Run = {
    v: 2, seed, s: r.s, empire, diff: clampDiff(diff), year: 1, wins: 0, losses: 0, hearts: TUNE.hearts,
    gold: 30, oracle: 0, board,
    hand: [{ type: def.start, loot: false }, { type: def.hand[0], loot: false }, { type: def.hand[1], loot: false }, { type: drawCard(r, empire), loot: false }],
    redraws: 0, expands: 0, rivals, target: 0, phase: 'build', loot: null, last: null,
  };
  if (draft) {
    const fourth = run.hand.pop()!.type;
    const offer: CardType[] = ['altar'];
    if (fourth !== 'altar') offer.push(fourth);
    while (offer.length < 3) {
      const c = drawCard(r, empire);
      if (!offer.includes(c)) offer.push(c);
    }
    run.loot = offer.map((type) => ({ type, loot: false }));
    run.phase = 'loot';
  }
  run.s = r.s;
  run.target = weakestRival(run);
  return run;
}

export function playerTier(run: Run): number {
  return tierOf(run.oracle);
}
/** 神格走到哪了（带小数：离下一阶攒了几成）。兵的强度按它连着涨 */
export function playerRank(run: Run): number {
  return rankOf(run.oracle);
}
export function evalPlayer(run: Run): Eval {
  return evaluate(run.board, run.empire, playerRank(run));
}
export function evalRival(run: Run, i: number): Eval {
  const rv = run.rivals[i]!;
  return evaluate(rv.board, rv.empire, rivalRank(rv));
}
/** 对手的战力（含难度给它的血量、伤害倍数） */
export function rivalPower(run: Run, i: number): number {
  return evalRival(run, i).power * DIFFICULTY[run.diff]!.stat;
}
export function rivalAlive(run: Run, i: number): boolean {
  return run.rivals[i]!.walls > 0;
}
export function weakestRival(run: Run): number {
  let best = -1, bp = Infinity;
  run.rivals.forEach((rv, i) => {
    if (rv.walls <= 0) return;
    const p = rivalPower(run, i);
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
  return h.card === null ? buildable(h) : h.card === c.type && h.level < MAX_LEVEL;
}
/** 把手里的一张牌放到 hex 上（空地 = 新建，朝向 rot；同名建筑 = 叠上去：一级升二级，二级先攒半级、再一张升三级） */
export function place(run: Run, handIdx: number, hex: number, rot = 0): boolean {
  if (!canPlace(run, handIdx, hex)) return false;
  const c = run.hand.splice(handIdx, 1)[0]!;
  applyPlace(run.board, c.type, hex, rot, c.level ?? 1);
  return true;
}
/** 试放一下：放完之后这座岛是什么样（不改 run） */
export function previewPlace(run: Run, handIdx: number, hex: number, rot = 0): Eval | null {
  if (!canPlace(run, handIdx, hex)) return null;
  const undo = applyPlace(run.board, run.hand[handIdx]!.type, hex, rot, run.hand[handIdx]!.level ?? 1);
  const ev = evaluate(run.board, run.empire, playerRank(run));
  undo();
  return ev;
}
/** 试放时各个朝向里战力最高的那个（新手不用自己转） */
export function bestRotFor(run: Run, handIdx: number, hex: number): number {
  if (!canPlace(run, handIdx, hex)) return 0;
  const h = run.board.hexes[hex]!;
  if (h.card !== null) return h.rot;
  const undo = applyPlace(run.board, run.hand[handIdx]!.type, hex, 0, run.hand[handIdx]!.level ?? 1);
  let best = 0, bv = -Infinity;
  for (const r of rotChoices(run.board, hex)) {
    h.rot = r;
    const v = evaluate(run.board, run.empire, playerRank(run)).power;
    if (v > bv) { bv = v; best = r; }
  }
  undo();
  return best;
}

/** 今年第 n 次换牌（n 从 0 数）的价：一年之内越换越贵，过年归零；不限次数，钱够就能换 */
/**
 * 在场入池：缴获来的别国专属牌摆在岛上、还有没到三级的，这种牌就进自己的抽牌 / 换牌堆（权重是本国专属牌的一半）；
 * 全都升到三级了或者拆光了就退出去。返回眼下在池里的那几种。
 */
export function lootPool(run: Run): CardType[] {
  const out: CardType[] = [];
  for (let i = 1; i < HEX_COUNT; i++) {
    const h = run.board.hexes[i]!;
    if (!h.unlocked || h.card === null || h.level >= MAX_LEVEL) continue;
    const e = CARD[h.card].empire;
    if (e !== null && e !== run.empire && !out.includes(h.card)) out.push(h.card);
  }
  return out;
}
/** 从自己的牌堆里抽一张（含在场入池的别国牌） */
function drawOwn(run: Run, r: Rng): Card {
  const type = drawCard(r, run.empire, false, lootPool(run));
  const e = CARD[type].empire;
  return { type, loot: e !== null && e !== run.empire };
}
/** 第 year 年的战利品里那张败者的专属牌带几级 */
export function lootLevel(year: number): number {
  return year >= TUNE.lootLevelAt[1] ? 3 : year >= TUNE.lootLevelAt[0] ? 2 : 1;
}

export function redrawPrice(n: number): number {
  return Math.round(TUNE.redrawCost * TUNE.redrawGrow ** n);
}
export function redrawCost(run: Run): number | null {
  return run.phase === 'build' ? redrawPrice(run.redraws) : null;
}
/** 换牌：手里的全扔，抽三张 */
export function redraw(run: Run): boolean {
  const c = redrawCost(run);
  if (c === null || run.gold < c) return false;
  run.gold -= c;
  run.redraws++;
  const r = rngOf(run);
  run.hand = [];
  for (let i = 0; i < TUNE.drawPerYear; i++) run.hand.push(drawOwn(run, r));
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

/** 能不能把 from 上的建筑挪到 to 上：to 是空地就搬过去，to 上有别的建筑就互换（能并的两座不算——那是合并）。不花钱、不限次数 */
export function canMove(run: Run, from: number, to: number): boolean {
  const k = dropKind(run, from, to);
  return k === 'move' || k === 'swap';
}
/** 把一座建筑搬到空地上，或者和另一座互换位置：等级、攒着的半级、朝向都跟着走 */
export function move(run: Run, from: number, to: number): boolean {
  if (!canMove(run, from, to)) return false;
  swapHexes(run.board.hexes[from]!, run.board.hexes[to]!);
  return true;
}
/** 两座同名、同级、没满级的建筑能并成一座 */
export function canMerge(run: Run, from: number, to: number): boolean {
  const a = run.board.hexes[from], b = run.board.hexes[to];
  if (run.phase !== 'build' || a === undefined || b === undefined || from === 0 || to === 0 || from === to) return false;
  return a.unlocked && b.unlocked && a.card !== null && a.card === b.card && a.level === b.level && a.level < MAX_LEVEL;
}
/** 合并时两边攒着的半级用不上了，按卖牌的价折回来 */
export function mergeRefund(run: Run, from: number, to: number): number {
  if (!canMerge(run, from, to)) return 0;
  return ((run.board.hexes[from]!.half === true ? 1 : 0) + (run.board.hexes[to]!.half === true ? 1 : 0)) * TUNE.sellGold;
}
/** 把 from 拖到 to 上并成一座高一级的（不花钱，from 那一格空出来；攒着的半级折成金币） */
export function merge(run: Run, from: number, to: number): boolean {
  if (!canMerge(run, from, to)) return false;
  const a = run.board.hexes[from]!, b = run.board.hexes[to]!;
  run.gold += mergeRefund(run, from, to);
  b.level++;
  b.half = false;
  clearHex(a);
  return true;
}
/** 把 from 上的建筑拖到 to 上会怎样：并成一座、搬到空地上、和那一座互换；null = 不行（王城、没开的地、不能建的地） */
export type DropKind = 'merge' | 'move' | 'swap';
export function dropKind(run: Run, from: number, to: number): DropKind | null {
  if (canMerge(run, from, to)) return 'merge';
  const a = run.board.hexes[from], b = run.board.hexes[to];
  if (run.phase !== 'build' || a === undefined || b === undefined || from === 0 || to === 0 || from === to) return null;
  if (!a.unlocked || !b.unlocked || a.card === null) return null;
  if (b.card === null) return buildable(b) ? 'move' : null;
  return 'swap';
}
/**
 * 拖完松手：并、搬、换，哪样成立做哪样。aim = 挪了地方的有朝向的建筑顺手对到战力最高的方向
 * （和放牌时"先给最好的朝向"一个规矩；原来的朝向一样好就不动）。
 */
export function drop(run: Run, from: number, to: number, aim = true): DropKind | null {
  const k = dropKind(run, from, to);
  if (k === null) return null;
  if (k === 'merge') { merge(run, from, to); return k; }
  move(run, from, to);
  if (aim) {
    const tier = playerRank(run);
    aimHex(run.board, run.empire, tier, to);
    if (k === 'swap') aimHex(run.board, run.empire, tier, from);
  }
  return k;
}
/** 试拖一下：松手之后这座岛是什么样（不改 run） */
export function previewDrop(run: Run, from: number, to: number, aim = true): Eval | null {
  if (dropKind(run, from, to) === null) return null;
  const board = run.board, gold = run.gold;
  run.board = cloneBoard(board);
  drop(run, from, to, aim);
  const ev = evaluate(run.board, run.empire, playerRank(run));
  run.board = board;
  run.gold = gold;
  return ev;
}
/** 拆得了吗：自己岛上除了王城的任何一座建筑 */
export function canDemolish(run: Run, hex: number): boolean {
  const h = run.board.hexes[hex];
  return run.phase === 'build' && h !== undefined && hex !== 0 && h.unlocked && h.card !== null;
}
/** 拆掉能拿回多少：它是几张牌叠出来的，每张按卖牌的价 */
export function demolishRefund(run: Run, hex: number): number {
  return canDemolish(run, hex) ? cardsIn(run.board.hexes[hex]!) * TUNE.demolishGold : 0;
}
/** 拆掉一座建筑：那一格空出来，拿回一点金币 */
export function demolish(run: Run, hex: number): boolean {
  if (!canDemolish(run, hex)) return false;
  run.gold += demolishRefund(run, hex);
  clearHex(run.board.hexes[hex]!);
  return true;
}
/** 转一下朝向：rot 不给就转到下一个 */
export function rotate(run: Run, hex: number, rot?: number): boolean {
  const h = run.board.hexes[hex];
  if (run.phase !== 'build' || h === undefined || !h.unlocked || h.card === null || CARD[h.card].orient === 'none') return false;
  const ch = rotChoices(run.board, hex);
  if (rot !== undefined) {
    if (!ch.includes(rot)) return false;
    h.rot = rot;
    return true;
  }
  const at = ch.indexOf(h.rot);
  h.rot = ch[(at + 1) % ch.length]!;
  return true;
}

export function upgradeCost(run: Run, hex: number): number {
  const h = run.board.hexes[hex];
  if (h === undefined || hex === 0 || !h.unlocked || h.card === null || h.level >= MAX_LEVEL) return Infinity;
  // 二级升三级顶两张牌；已经攒了半级的只差一张，收一半
  return Math.round(TUNE.levelCost[h.level - 1]! * (h.half === true ? 0.5 : 1));
}
/** 花金币把这座建筑升一级 */
export function upgrade(run: Run, hex: number): boolean {
  const c = upgradeCost(run, hex);
  if (run.phase !== 'build' || c > run.gold) return false;
  run.gold -= c;
  const h = run.board.hexes[hex]!;
  h.level++;
  h.half = false;
  return true;
}
/** 卖掉手里的一张牌 */
export function sell(run: Run, handIdx: number): boolean {
  if (run.phase !== 'build' || run.hand[handIdx] === undefined) return false;
  run.hand.splice(handIdx, 1);
  run.gold += TUNE.sellGold;
  return true;
}

export function setTarget(run: Run, i: number): boolean {
  if (run.phase !== 'build' || run.rivals[i] === undefined || run.rivals[i]!.walls <= 0) return false;
  run.target = i;
  return true;
}

// ───────────────────────── 开战 ─────────────────────────

export function beginBattle(run: Run, record = false, autoPlayer = false): Battle | null {
  if (run.phase !== 'build' || !rivalAlive(run, run.target)) return null;
  const r = rngOf(run);
  const seed = rngInt(r, 0x7fffffff);
  keep(run, r);
  const rv = run.rivals[run.target]!;
  run.phase = 'battle';
  return createBattle({ ev: evalPlayer(run), empire: run.empire, tier: playerRank(run), stat: 1 }, { ev: evalRival(run, run.target), empire: rv.empire, tier: rivalRank(rv), stat: DIFFICULTY[run.diff]!.stat }, seed, { record, autoPlayer });
}

/** 一场打完：算账、两边都过一年、发牌。赢了进战利品，打下第十二场就统一了 */
export function endBattle(run: Run, b: Battle): Report {
  const won = b.winner === 0;
  const rv = run.rivals[run.target]!;
  const pe = evalPlayer(run);
  const bounty = Math.round(b.sides[0].bounty);
  let gold = pe.gold + bounty, oracle = pe.oracle, conquered = false;
  if (won) {
    run.wins++;
    rv.walls--;
    gold += TUNE.winGold + TUNE.winGoldPerYear * run.year;
    oracle += TUNE.winOracle;
    if (rv.walls <= 0) { conquered = true; gold += TUNE.conquerGold; oracle += TUNE.conquerOracle; }
  } else {
    run.losses++;
    run.hearts--;
    gold += TUNE.loseGold + TUNE.loseGoldPerYear * run.year;
  }
  const before = playerTier(run);
  run.gold += gold;
  run.oracle += oracle;
  const after = playerTier(run);
  const rep: Report = { won, rival: run.target, conquered, gold, oracle, bounty, seconds: b.t, lowShare: b.lowShare, ascended: after > before ? after : 0 };
  run.last = rep;
  if (run.hearts <= 0) { run.phase = 'lost'; return rep; }
  if (run.wins >= WINS_NEEDED) { run.phase = 'won'; return rep; }
  // 过一年
  run.year++;
  run.redraws = 0;
  const r = rngOf(run);
  const d = DIFFICULTY[run.diff]!;
  const pace = d.pace[Math.min(d.pace.length, run.year) - 1]!;
  // 打输的这一年对手原地庆功、不长：输一场换来一年的喘息
  if (won) for (const x of run.rivals) if (x.walls > 0) growRival(x, d, d.perYear * pace + (x === rv ? TUNE.rivalRally : 0), r, yearsLeft(run));
  for (let i = 0; i < TUNE.drawPerYear && run.hand.length < TUNE.handCap; i++) run.hand.push(drawOwn(run, r));
  if (won) {
    // 三选一：败者的一张专属牌（中后期带二级、三级：拿来就顶得上旧建筑）+ 两张普通牌
    const ex = EMPIRE_CARDS[rv.empire];
    const a = drawCard(r, run.empire), c = drawCard(r, run.empire);
    const lv = lootLevel(run.year);
    run.loot = [{ type: ex[rngInt(r, ex.length)]!, loot: true, ...(lv > 1 ? { level: lv } : {}) }, { type: a, loot: false }, { type: c === a ? 'barracks' : c, loot: false }];
    run.phase = 'loot';
  } else run.phase = 'build';
  keep(run, r);
  if (!rivalAlive(run, run.target)) run.target = weakestRival(run);
  return rep;
}

/** 眼下这个三选一是不是开局的那一个（还没打过仗） */
export function isOpening(run: Run): boolean {
  return run.phase === 'loot' && run.year === 1 && run.wins + run.losses === 0;
}
/** 拿第 i 张战利品（开局三选一也走这里）；i = -1 折成金币 */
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
    if (h.unlocked && h.card === null && buildable(h)) n++;
  }
  return n;
}

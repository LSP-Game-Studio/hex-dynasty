// 一局：建造 → 选对手 → 开战（先是战前的连锁，再是战场）→ 结算（两边都长一年）→ 战利品 → 建造……
// 三个对手各打下四次就统一了；输三场就亡国。
// 整个 Run 是纯数据（JSON 存得下），所有改动都走这里的函数；同一个种子、同一串操作 → 同一局。
import { CARD, DIFFICULTY, EMPIRE, EMPIRES, EMPIRE_CARDS, MAX_LEVEL, TUNE } from './content';
import type { CardType, Empire } from './content';
import { ARCS, HEX_COUNT, buildable, cardsIn, clearHex, cloneBoard, generateBoard, swapHexes } from './board';
import type { Board } from './board';
import { evaluate, powerSplit, rankOf, tierOf, troopPowerLeft } from './rules';
import type { Eval, UnitKind } from './rules';
import { createBattle, menStanding, runBattle, sideLeft, squadResults } from './battle';
import type { Battle, SquadResult } from './battle';
import { BALANCED, aimHex, applyPlace, bestPlacement, bestSwap, drawCard, giftRival, growRival, rivalRank, rivalTier, rotChoices } from './ai';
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
/** 战果分级：大胜 / 胜 / 险胜，惜败 / 败 */
export type Grade = 'crush' | 'win' | 'narrow' | 'near' | 'loss';
export interface Report {
  won: boolean;
  grade: Grade;
  /** 打完那一刻赢的一方还剩多少血（相对它开战时的总血量，0–1）：赢了是己方的，输了是对手的 */
  left: number;
  /** 两边还站着几个：[己方, 对手] */
  standing: [number, number];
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
  /**
   * 两边的战力账，[己方, 对手]，和界面上的战力是同一把尺（对手的已经乘了难度）：
   * troops + fire = 开战前界面上写的那个战力（兵 + 建筑的火力和后援）；left = 打完之后还活着的兵值多少。
   * 只在刚打完的那份战报上有；存在 run.last 里的那一份不带（存档不变）。
   */
  power?: { troops: [number, number]; fire: [number, number]; left: [number, number] };
  /** 己方人数最多的几路（最多三路，按出兵人数排）：哪一格的哪座建筑、出了多少（含援军）、还剩多少、打掉对面多少人 */
  squads?: { hex: number; card: CardType | null; kind: UnitKind; sent: number; left: number; kills: number }[];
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
  /** 上一年没被你打的两个对手互相打了一场：谁赢了谁（rivals 的下标）。null = 没打（只剩一个对手、或者你输的那一年） */
  news?: { winner: number; loser: number } | null;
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
  const board = generateBoard(r, empire);
  // 开局王令对着那座校场
  aimHex(board, empire, 1, 0);
  const d = DIFFICULTY[clampDiff(diff)]!;
  const rivals: Rival[] = EMPIRES.filter((e) => e !== empire).map((e) => {
    const rv: Rival = { empire: e, board: generateBoard(r, e), oracle: 0, walls: TUNE.walls, bank: 0 };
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
    redraws: 0, expands: 0, rivals, target: 0, phase: 'build', loot: null, last: null, news: null,
  };
  rollSpoils(run, r);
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
/** 试放之后的岛（一份拷贝，不改 run）：配方走到哪了要看它 */
export function boardAfterPlace(run: Run, handIdx: number, hex: number, rot = 0): Board | null {
  if (!canPlace(run, handIdx, hex)) return null;
  const b = cloneBoard(run.board);
  applyPlace(b, run.hand[handIdx]!.type, hex, rot, run.hand[handIdx]!.level ?? 1);
  return b;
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
/** 今年打赢之后缴获的那张牌带几级（战利品是过了年才发的，所以按下一年算） */
export function spoilLevel(run: Run): number {
  return lootLevel(run.year + 1);
}
/**
 * 年初把每个还活着的对手"今年打赢它缴获哪一张"定下来、摆在明处：选打谁就是选拿哪张牌。
 * spoil2 是大胜时多出来的那一张（crushSpoil = 'extra' 时才用得上；不管用不用都掷，随机数的走法不跟着设定变）。
 */
export function rollSpoils(run: Run, r: Rng): void {
  for (const rv of run.rivals) {
    if (rv.walls <= 0) { delete rv.spoil; delete rv.spoil2; continue; }
    const ex = EMPIRE_CARDS[rv.empire];
    const k = rngInt(r, ex.length);
    rv.spoil = ex[k]!;
    rv.spoil2 = ex[(k + 1 + rngInt(r, ex.length - 1)) % ex.length]!;
  }
}

/** 缴获来的牌放到自己岛上哪里最好、放下去之后这座岛是什么样 */
export interface SpoilPlan {
  type: CardType;
  level: number;
  hex: number;
  rot: number;
  /** 岛满了：要拆掉 hex 上原来那一座换上它（原来那一座是什么） */
  replaces: CardType | null;
  after: Eval;
  /** 放下去之后的岛（一份拷贝） */
  board: Board;
}
/** 打赢第 i 个对手缴获的那张牌，照现在这座岛看放哪里最值（不改 run）。没有牌可缴、或者放哪都不涨分，返回 null */
export function spoilPlan(run: Run, i: number): SpoilPlan | null {
  const rv = run.rivals[i];
  if (rv === undefined || rv.walls <= 0 || rv.spoil === undefined) return null;
  return planCard(run, rv.spoil, spoilLevel(run));
}
/** 一张牌（type，带 level 级）照现在这座岛看放哪里最值：有地方就放，没地方就看拆哪一座换上它涨分最多 */
export function planCard(run: Run, type: CardType, level = 1): SpoilPlan | null {
  const rank = playerRank(run), yl = yearsLeft(run);
  const w = playerTier(run) >= 3 ? { ...BALANCED, oracle: 0 } : BALANCED;
  const board = run.board;
  const p = bestPlacement(board, run.empire, rank, type, w, yl, level);
  if (p !== null) {
    const undo = applyPlace(board, type, p.hex, p.rot, level);
    const after = evaluate(board, run.empire, rank);
    const copy = cloneBoard(board);
    undo();
    return { type, level, hex: p.hex, rot: p.rot, replaces: null, after, board: copy };
  }
  const s = bestSwap(board, run.empire, rank, type, w, yl, level);
  if (s === null) return null;
  const h = board.hexes[s.hex]!;
  const keep = { ...h };
  clearHex(h);
  applyPlace(board, type, s.hex, s.rot, level);
  const after = evaluate(board, run.empire, rank);
  const copy = cloneBoard(board);
  Object.assign(h, keep);
  return { type, level, hex: s.hex, rot: s.rot, replaces: keep.card, after, board: copy };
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
/** 试拖之后的岛（一份拷贝，不改 run） */
export function boardAfterDrop(run: Run, from: number, to: number, aim = true): Board | null {
  if (dropKind(run, from, to) === null) return null;
  const board = run.board, gold = run.gold;
  run.board = cloneBoard(board);
  drop(run, from, to, aim);
  const out = run.board;
  run.board = board;
  run.gold = gold;
  return out;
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
  // 战报上的战力账：岛还是开战那一刻的岛（建造阶段之后就没动过），所以这里重算的和开战前界面上写的是同一个数
  const stat = DIFFICULTY[run.diff]!.stat;
  const re = evalRival(run, run.target);
  const mine = squadResults(b, 0), theirs = squadResults(b, 1);
  const ps = powerSplit(pe, playerRank(run)), rs = powerSplit(re, rivalRank(rv));
  const live = (list: SquadResult[]): { count: number; hp: number }[] => list.map((x) => ({ count: x.left, hp: x.hpShare }));
  const power: NonNullable<Report['power']> = {
    troops: [ps.troops, rs.troops * stat],
    fire: [ps.fire, rs.fire * stat],
    left: [troopPowerLeft(pe, playerRank(run), live(mine)), troopPowerLeft(re, rivalRank(rv), live(theirs)) * stat],
  };
  const squads = mine.filter((x) => x.sent > 0).sort((x, y) => y.sent - x.sent || x.squad - y.squad).slice(0, 3)
    .map((x) => ({ hex: x.from, card: run.board.hexes[x.from]?.card ?? null, kind: x.kind, sent: Math.round(x.sent), left: Math.round(x.left), kills: Math.round(x.kills) }));
  const bounty = Math.round(b.sides[0].bounty);
  let gold = pe.gold + bounty, oracle = pe.oracle, conquered = false;
  // 战果分级：看打完那一刻赢的一方还剩多少血。只动战利品和抚恤，墙和心照旧
  const left = sideLeft(b, won ? 0 : 1);
  const grade: Grade = won ? (left >= TUNE.gradeCrush ? 'crush' : left <= TUNE.gradeNarrow ? 'narrow' : 'win') : left <= TUNE.gradeNear ? 'near' : 'loss';
  if (won) {
    run.wins++;
    rv.walls--;
    gold += TUNE.winGold + TUNE.winGoldPerYear * run.year;
    oracle += TUNE.winOracle;
    if (rv.walls <= 0) { conquered = true; gold += TUNE.conquerGold; oracle += TUNE.conquerOracle; }
  } else {
    run.losses++;
    run.hearts--;
    gold += Math.round((TUNE.loseGold + TUNE.loseGoldPerYear * run.year) * (grade === 'near' ? TUNE.nearLossGold : 1));
  }
  const before = playerTier(run);
  run.gold += gold;
  run.oracle += oracle;
  const after = playerTier(run);
  const base: Report = { won, grade, left, standing: [menStanding(b, 0), menStanding(b, 1)], rival: run.target, conquered, gold, oracle, bounty, seconds: b.t, lowShare: b.lowShare, ascended: after > before ? after : 0 };
  const rep: Report = { ...base, power, squads };
  run.last = base;
  run.news = null;
  if (run.hearts <= 0) { run.phase = 'lost'; return rep; }
  if (run.wins >= WINS_NEEDED) { run.phase = 'won'; return rep; }
  // 过一年
  run.year++;
  run.redraws = 0;
  const r = rngOf(run);
  const d = DIFFICULTY[run.diff]!;
  const pace = d.pace[Math.min(d.pace.length, run.year) - 1]!;
  // 打输的这一年对手原地庆功、不长：输一场换来一年的喘息
  if (won) {
    // 没被你打的那两个对手这一年互相打了一场（真的按同一套规矩打）：输的那个少长一张牌。墙不动
    const loser = skirmish(run, r);
    for (const x of run.rivals) if (x.walls > 0) growRival(x, d, Math.max(0, d.perYear * pace + (x === rv ? TUNE.rivalRally : 0) - (x === loser ? TUNE.skirmishLoss : 0)), r, yearsLeft(run));
  }
  for (let i = 0; i < TUNE.drawPerYear && run.hand.length < TUNE.handCap; i++) run.hand.push(drawOwn(run, r));
  if (won) {
    // 战利品：败者年初就预告了的那张专属牌（中后期带二级、三级：拿来就顶得上旧建筑）+ 两张普通牌；大胜的更好
    const ex = EMPIRE_CARDS[rv.empire];
    const a = drawCard(r, run.empire), c = drawCard(r, run.empire);
    const lv = lootLevel(run.year);
    const spoil = (type: CardType, level = lv): Card => ({ type, loot: true, ...(level > 1 ? { level } : {}) });
    const main = rv.spoil ?? ex[0]!;
    const commons: Card[] = [{ type: a, loot: false }, { type: c === a ? 'barracks' : c, loot: false }];
    const crush = grade === 'crush';
    run.loot = crush && TUNE.crushSpoil === 'pick' ? [spoil(main), ...ex.filter((x) => x !== main).map((x) => spoil(x)), ...commons]
      : crush && TUNE.crushSpoil === 'extra' && rv.spoil2 !== undefined ? [spoil(main), spoil(rv.spoil2), ...commons]
      : crush && TUNE.crushSpoil === 'level' ? [spoil(main, Math.min(MAX_LEVEL, lv + 1)), ...commons]
      : [spoil(main), ...commons];
    run.phase = 'loot';
  } else run.phase = 'build';
  // 新的一年：每个还活着的对手今年掉哪张牌，现在就定下来
  rollSpoils(run, r);
  keep(run, r);
  if (!rivalAlive(run, run.target)) run.target = weakestRival(run);
  return rep;
}

/**
 * 没被玩家打的两个对手互相打一场（各自的岛、各自的神格，和玩家的仗是同一个 createBattle）。返回输的那一个；
 * 凑不齐两个（已经征服了一个、或者关掉了）返回 null。结果记在 run.news 里给界面报一行。
 */
function skirmish(run: Run, r: Rng): Rival | null {
  if (TUNE.skirmishLoss <= 0) return null;
  const idx = run.rivals.map((_, i) => i).filter((i) => i !== run.target && run.rivals[i]!.walls > 0);
  if (idx.length !== 2) return null;
  const [a, b] = idx as [number, number];
  const stat = DIFFICULTY[run.diff]!.stat;
  const spec = (i: number): { ev: Eval; empire: Empire; tier: number; stat: number } => ({ ev: evalRival(run, i), empire: run.rivals[i]!.empire, tier: rivalRank(run.rivals[i]!), stat });
  const fight = runBattle(createBattle(spec(a), spec(b), rngInt(r, 0x7fffffff), { autoPlayer: true }));
  const winner = fight.winner === 0 ? a : b, loser = fight.winner === 0 ? b : a;
  run.news = { winner, loser };
  return run.rivals[loser]!;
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

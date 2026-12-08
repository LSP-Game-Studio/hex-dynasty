// 战场：两支军队在一条 30×12 的长条地上实时对撞。确定性（同一个种子、同一串操作 → 同一场），定步长 1/20 秒。
// 0 号方（玩家）从 x=0 这头出发，1 号方（对手）从 x=30 那头出发。两边走的是同一套规矩。
//
// 兵：找最近的敌人 → 走到射程内 → 按间隔出手。几种兵各有一手：
//   豹武士直扑对面的远程、带暴击；兵马俑接敌的一瞬撞一圈；重盾正面常格挡、挡住就回刺；
//   狮身战车带金盾、边碾边撒火球；羽蛇吐一片火；青铜巨像横扫；九头蛇掉血长头。
// 词条：重甲减伤；日炎箭灼烧；绷带倒下 1 秒后爬起再战一次；锯刃破甲流血、杀敌血爆；雷霆每第三击三道连锁闪电。
// 本岛：箭楼和连弩往战场上射（继承词条）；金字塔每 4 秒一道光；雷神殿存的雷开战第 1 秒一齐劈下；
//       历法石每 5 秒让邻格再动一次（有圈数上限）；放神迹时祭坛让邻格再动一次（两次之间至少隔 3 秒）。
// 神迹：攒满了放，四个帝国各一个。
// 画面只读这里的 units / shots / events，不往回写。
import { TUNE } from './content';
import type { Empire } from './content';
import { GIANT_KINDS, NO_TRAITS, tierMul } from './rules';
import type { Eval, Squad, TowerSpec, TraitSet, Trigger, UnitKind } from './rules';
import { hexXZ } from './board';
import { createRng, rngNext } from './rng';
import type { Rng } from './rng';

export const BATTLE_DT = 1 / 20;

export interface Unit {
  id: number;
  side: 0 | 1;
  kind: UnitKind;
  ranged: boolean;
  x: number;
  z: number;
  /** 朝向（弧度，0 = 朝 +x） */
  face: number;
  hp: number;
  maxHp: number;
  dmg: number;
  range: number;
  speed: number;
  interval: number;
  rate: number;
  cd: number;
  radius: number;
  scale: number;
  splash: number;
  target: number;
  alive: boolean;
  /** 被撞飞的余速 */
  kx: number;
  kz: number;
  /** 上次出手、上次挨打、倒下的时刻（画面用） */
  atkT: number;
  hurtT: number;
  deadT: number;
  moving: boolean;
  armor: number;
  shield: number;
  tr: TraitSet;
  /** 出手了几次（雷霆每第三击） */
  hits: number;
  /** 绷带：还能爬起来的话是爬起来时的血量比例；爬起来的时刻（-1 = 没在等） */
  revive: number;
  reviveAt: number;
  mummy: boolean;
  /** 身上的灼烧 / 流血：每秒掉多少、还剩几秒、是哪种（1 = 灼烧，2 = 流血） */
  dot: number;
  dotT: number;
  dotKind: number;
  blind: number;
  frenzy: number;
  /** 开场那一下还没用（豹武士的头一扑、兵马俑的一撞） */
  opener: number;
  heads: number;
  elite: boolean;
  /** 从哪一队来的（援军、发狂找它） */
  squad: number;
  /** 狮身战车撒火球的冷却 */
  aux: number;
  /** 身上的灼烧 / 流血是哪一队打上去的（-1 = 不是兵打的：箭楼、光束）。只给战报记账用 */
  dotBy: number;
}

export interface Shot {
  side: 0 | 1;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  t0: number;
  t1: number;
  target: number;
  dmg: number;
  splash: number;
  /** 从本岛射来的（抛得高） */
  tower: boolean;
  from: number;
  /** 0 箭 1 日炎箭 2 雷箭 3 锯刃箭 4 火球 5 吐息 6 弩矢 */
  look: number;
  sun: number;
  obsidian: number;
  thunder: number;
  pierce: boolean;
}

export type BattleEvent =
  | { k: 'shot'; shot: Shot }
  | { k: 'hit'; x: number; z: number; heavy: boolean; side: 0 | 1; look: number }
  | { k: 'death'; id: number; x: number; z: number; side: 0 | 1; kind: UnitKind; wrap: boolean }
  | { k: 'spawn'; id: number }
  | { k: 'revive'; id: number; x: number; z: number }
  | { k: 'block'; id: number; x: number; z: number }
  | { k: 'miracle'; side: 0 | 1; empire: Empire; x: number; z: number; r: number }
  | { k: 'beam'; side: 0 | 1; from: number; x: number; z: number; wide: boolean }
  | { k: 'bolt'; side: 0 | 1; from: number; x: number; z: number; big: boolean }
  | { k: 'chain'; side: 0 | 1; pts: number[] }
  | { k: 'burst'; side: 0 | 1; x: number; z: number }
  | { k: 'turn'; side: 0 | 1; from: number; hexes: number[]; altar: boolean }
  | { k: 'bounty'; x: number; z: number; gold: number };

/** 一队兵这一仗的账（只记录，不参与任何判定）：出了多少人（含援军）、打掉对面多少人、打出去多少伤害 */
export interface SquadTally {
  sent: number;
  kills: number;
  dealt: number;
}
/** 一队兵打完之后的样子（战报用）：账 + 还活着多少人、活着的还剩几成血 */
export interface SquadResult extends SquadTally {
  squad: number;
  /** 哪一格的建筑出的 */
  from: number;
  kind: UnitKind;
  left: number;
  hpShare: number;
}

interface TowerState extends TowerSpec {
  cd: number;
  n: number;
  volleyLeft: number;
}
export interface SideState {
  empire: Empire;
  tier: number;
  /** 这一边的兵、箭、光束统一乘的倍数（神格阶 × 难度） */
  stat: number;
  squads: Squad[];
  /** 每队合并了几个兵成一个、已经来过几个援军 */
  merge: number[];
  reinforced: number[];
  towers: TowerState[];
  pyramids: { from: number; dmg: number; cd: number }[];
  bolts: { from: number; dmg: number }[];
  calendars: { from: number; cd: number; left: number; hexes: number[] }[];
  altars: { from: number; hexes: number[] }[];
  altarAt: number;
  triggers: (Trigger | null)[];
  /** 神迹 0–100 */
  miracle: number;
  miracleRate: number;
  casts: number;
  autoDelay: number;
  moon: number;
  moonExtra: number;
  ward: number;
  hp0: number;
  alive: number;
  /** 倒下了、正裹着绷带等着爬起来的 */
  pending: number;
  bounty: number;
  bountyCap: number;
  guards: number;
  /** 每队兵的账（和 squads 一一对应）；fire = 不是兵打出来的那些（箭楼、连弩、光束、天雷、神迹、血爆） */
  tally: SquadTally[];
  fire: { kills: number; dealt: number };
}

export interface ArmySpec {
  ev: Eval;
  empire: Empire;
  tier: number;
  /** 难度乘数（只给对手用） */
  stat: number;
}

export interface Battle {
  t: number;
  units: Unit[];
  shots: Shot[];
  events: BattleEvent[];
  /** 记不记画面用的事件（模拟里关掉） */
  record: boolean;
  r: Rng;
  sides: [SideState, SideState];
  over: boolean;
  /** 0 = 玩家赢，1 = 对手赢 */
  winner: -1 | 0 | 1;
  /** 玩家血量占比的最低点（验收：赢的仗里有多少是险胜） */
  lowShare: number;
  /** 哪一边由规则自己放神迹（对手总是；模拟里的机器人自己放） */
  auto: [boolean, boolean];
  tick: number;
  /** 记不记每队兵的账（缺省记；关掉只为了验证"记账不改结果"） */
  tally: boolean;
}

const SIDES = [0, 1] as const;
const L = TUNE.fieldLen;
const HALF = TUNE.fieldHalf;
const isGiantKind = (k: UnitKind): boolean => GIANT_KINDS.includes(k);

function makeUnit(b: Battle, side: 0 | 1, s: Squad, si: number, merge: number, ranged: boolean, x: number, z: number): Unit {
  const T = TUNE;
  const st = b.sides[side];
  const k = s.kind;
  const giant = isGiantKind(k);
  const scale = (k === 'sphinx' ? 2.3 : k === 'colossus' ? 2.4 : k === 'hydra' ? 2.2 : k === 'serpent' ? 2.0 : k === 'anubis' ? 1.5 : k === 'hoplite' ? 1.12 : k === 'jaguar' ? 0.92 : 1) * (merge > 1 ? 1 + 0.12 * Math.min(4, merge - 1) : 1);
  const hp = T.unitHp * s.hp * merge * st.stat;
  const breath = k === 'serpent';
  const u: Unit = {
    id: b.units.length,
    side,
    kind: k,
    ranged: ranged || breath,
    x,
    z,
    face: side === 0 ? 0 : Math.PI,
    hp,
    maxHp: hp,
    dmg: T.unitDmg * s.dmg * merge * st.stat * (ranged ? T.rangedDmg : 1),
    range: breath ? 4.2 : ranged ? T.rangedRange : k === 'colossus' ? 1.7 : k === 'sphinx' ? 1.5 : k === 'hydra' ? 1.6 : k === 'anubis' ? 1.2 : 0.95,
    speed: k === 'jaguar' ? 4.2 : k === 'serpent' ? 3.0 : k === 'sphinx' ? 1.9 : k === 'colossus' ? 1.8 : k === 'hydra' ? 2.0 : k === 'terracotta' ? 2.2 : k === 'hoplite' ? 2.3 : ranged ? 2.2 : 2.5,
    interval: breath ? 1.3 : ranged ? 1.1 : k === 'colossus' ? 1.5 : k === 'sphinx' ? 1.4 : k === 'hydra' ? 1.2 : 1,
    rate: s.rate,
    cd: rngNext(b.r) * 0.6,
    radius: 0.34 * scale,
    scale,
    splash: breath ? 2.0 : k === 'colossus' ? 1.9 : k === 'sphinx' ? 1.7 : 0,
    target: -1,
    alive: true,
    kx: 0,
    kz: 0,
    atkT: -9,
    hurtT: -9,
    deadT: -9,
    moving: false,
    armor: s.armor,
    shield: s.shield * hp,
    tr: s.traits,
    hits: 0,
    revive: s.traits.bandage > 0 && !giant && k !== 'anubis' ? s.traits.bandage : 0,
    reviveAt: -1,
    mummy: false,
    dot: 0,
    dotT: 0,
    dotKind: 0,
    blind: 0,
    frenzy: 0,
    opener: s.opener,
    heads: 1,
    elite: giant || k === 'anubis',
    squad: si,
    aux: 1.5 + rngNext(b.r),
    dotBy: -1,
  };
  b.units.push(u);
  st.alive++;
  return u;
}

function spawnArmy(b: Battle, side: 0 | 1, army: ArmySpec): void {
  const T = TUNE;
  const st = b.sides[side];
  let total = 0;
  for (const s of army.ev.squads) total += s.count;
  const c = total > T.sideCap ? Math.ceil(total / T.sideCap) : 1;
  // 编组：同一座兵营出来的兵站在同一条"道"上（横向挨在一起），道按兵营在岛上的左右位置排开；
  // 豹武士不占道，一队分成两半列在两翼。巨像、胡狼守卫各自散在前头。
  const lanes = army.ev.squads.map((s, si) => ({ s, si })).filter(({ s }) => s.count > 0 && !isGiantKind(s.kind) && s.kind !== 'anubis' && s.kind !== 'jaguar');
  lanes.sort((a, b) => hexXZ(a.s.from)[0] - hexXZ(b.s.from)[0] || a.si - b.si);
  const span = HALF - 0.6;
  const laneHalf = Math.max(0.9, Math.min(2.2, span / Math.max(1, lanes.length)));
  const laneOf = new Map<number, number>();
  lanes.forEach(({ si }, k) => laneOf.set(si, lanes.length === 1 ? 0 : -(span - laneHalf) + (2 * (span - laneHalf) * k) / (lanes.length - 1)));
  army.ev.squads.forEach((s, si) => {
    st.tally.push({ sent: Math.max(0, s.count), kills: 0, dealt: 0 });
    if (s.count <= 0) { st.merge.push(1); st.reinforced.push(0); return; }
    const solo = isGiantKind(s.kind) || s.kind === 'anubis';
    const n = solo ? s.count : Math.max(1, Math.round(s.count / c));
    const merge = s.count / n;
    st.merge.push(merge);
    st.reinforced.push(0);
    for (let i = 0; i < n; i++) {
      const ranged = s.kind === 'line' && (i * 0.618034) % 1 < T.lineRanged;
      // 远程在后、步兵在中、重盾和兵马俑顶在前、巨像打头
      const depth = solo ? 8.4 : ranged ? 2 + rngNext(b.r) * 2.6 : s.kind === 'hoplite' || s.kind === 'terracotta' ? 6.6 + rngNext(b.r) * 1.6 : s.kind === 'jaguar' ? 5.5 + rngNext(b.r) * 2.5 : 4.8 + rngNext(b.r) * 2.4;
      const x = side === 0 ? depth : L - depth;
      const spread = rngNext(b.r) * 2 - 1;
      const lane = laneOf.get(si);
      const z = s.kind === 'jaguar' ? (i % 2 === 0 ? 1 : -1) * (span - 0.5 - 0.9 * (spread + 1) / 2) : lane === undefined ? spread * span : Math.max(-span, Math.min(span, lane + spread * laneHalf));
      makeUnit(b, side, s, si, merge, ranged, x, z);
    }
  });
  let hp = 0;
  for (const u of b.units) if (u.side === side) hp += u.hp;
  st.hp0 = Math.max(1, hp);
}

export interface BattleOptions {
  record?: boolean;
  /** 玩家这边要不要让规则代放神迹（缺省不要：玩家自己点） */
  autoPlayer?: boolean;
  /** 记不记每队兵的账（缺省记） */
  tally?: boolean;
}

export function createBattle(player: ArmySpec, rival: ArmySpec, seed: number, o: BattleOptions = {}): Battle {
  const T = TUNE;
  const r = createRng(seed);
  const side = (a: ArmySpec): SideState => {
    // tier 可以带小数（离下一阶走了多远）：血量、伤害在两阶之间连着涨；画面和规则里认的"第几阶"取整
    const stat = a.stat * tierMul(T.tierStat, a.tier);
    return {
      empire: a.empire,
      tier: Math.max(1, Math.min(3, Math.floor(a.tier))),
      stat,
      squads: a.ev.squads,
      merge: [],
      reinforced: [],
      towers: a.ev.towers.map((tw) => ({ ...tw, dmg: tw.dmg * stat, cd: 0.8 + rngNext(r) * 1.0, n: 0, volleyLeft: tw.volley })),
      pyramids: a.ev.pyramids.map((p) => ({ from: p.from, dmg: p.dmg * stat, cd: 2 + rngNext(r) * 1.2 })),
      bolts: a.ev.bolts.flatMap((bo) => Array.from({ length: bo.n }, () => ({ from: bo.from, dmg: bo.dmg * stat }))),
      calendars: a.ev.calendars.map((c) => ({ from: c.from, cd: T.calendarPeriod, left: c.turns, hexes: c.hexes })),
      altars: a.ev.altars,
      altarAt: 0,
      triggers: a.ev.triggers,
      miracle: T.miracleStart,
      miracleRate: a.ev.miracleRate,
      casts: 0,
      autoDelay: 1.2,
      moon: 0,
      moonExtra: 0,
      ward: 0,
      hp0: 1,
      alive: 0,
      pending: 0,
      bounty: 0,
      bountyCap: a.ev.bountyCap,
      guards: 0,
      tally: [],
      fire: { kills: 0, dealt: 0 },
    };
  };
  const b: Battle = { t: 0, units: [], shots: [], events: [], record: o.record === true, r, sides: [side(player), side(rival)], over: false, winner: -1, lowShare: 1, auto: [o.autoPlayer === true, true], tick: 0, tally: o.tally !== false };
  spawnArmy(b, 0, player);
  spawnArmy(b, 1, rival);
  b.lowShare = hpShare(b);
  return b;
}

/** 玩家这边的血量占比（0–1） */
export function hpShare(b: Battle): number {
  let p = 0, e = 0;
  for (const u of b.units) {
    if (!u.alive) continue;
    if (u.side === 0) p += u.hp;
    else e += u.hp;
  }
  return p + e <= 0 ? 0 : p / (p + e);
}

interface Hit {
  /** 谁打的（塔、神迹 = null） */
  src: Unit | null;
  side: 0 | 1;
  fromX: number;
  fromZ: number;
  kb: number;
  /** 无视多少护甲 */
  pierce: number;
  /** 杀敌时血爆的强度（0 = 不爆） */
  burst: number;
  /** 这一下不触发格挡回刺、血爆不再连环 */
  plain: boolean;
  /** 没有 src 的时候记在哪一队的账上（灼烧 / 流血烧死的：当初打上去的那一队）。只给战报记账用 */
  squad?: number;
}

/** 这一下记在谁的账上：兵打的记在它那一队，别的（箭楼、光束、天雷、神迹、血爆）记在 fire 里 */
function ledger(b: Battle, h: Hit): { kills: number; dealt: number } {
  const st = b.sides[h.side];
  const si = h.src !== null && h.src.side === h.side ? h.src.squad : h.squad ?? -1;
  return st.tally[si] ?? st.fire;
}

function kill(b: Battle, u: Unit, h: Hit): void {
  if (!u.alive) return;
  const T = TUNE;
  u.alive = false;
  u.deadT = b.t;
  u.dot = 0;
  const own = b.sides[u.side], foe = b.sides[h.side];
  own.alive--;
  const wrap = u.revive > 0;
  if (wrap) {
    u.reviveAt = b.t + 1;
    own.pending++;
  }
  if (b.record) b.events.push({ k: 'death', id: u.id, x: u.x, z: u.z, side: u.side, kind: u.kind, wrap });
  // 记账：真倒下了（不是裹着绷带等着爬起来）才算打掉；并过的兵一个顶好几个人
  if (b.tally && h.side !== u.side && !wrap) ledger(b, h).kills += own.merge[u.squad] ?? 1;
  if (h.side !== u.side) {
    if (foe.moon > 0) {
      if (foe.moonExtra < T.moonExtendCap) {
        foe.moon += T.moonExtend;
        foe.moonExtra += T.moonExtend;
      }
      if (h.src !== null && h.src.alive) h.src.hp = Math.min(h.src.maxHp, h.src.hp + h.src.maxHp * T.moonHeal);
    }
    if (u.elite && !wrap && foe.bounty < foe.bountyCap) {
      const g = Math.min(T.bountyGold, foe.bountyCap - foe.bounty);
      foe.bounty += g;
      if (b.record) b.events.push({ k: 'bounty', x: u.x, z: u.z, gold: g });
    }
    if (h.burst > 0 && !h.plain) {
      if (b.record) b.events.push({ k: 'burst', side: h.side, x: u.x, z: u.z });
      splashAt(b, u.x, u.z, 1.3, T.obsidianBurst * h.burst * foe.stat, u.id, { ...h, src: null, kb: 0.6, plain: true, fromX: u.x, fromZ: u.z });
    }
  }
}

function hurt(b: Battle, t: Unit, dmg: number, h: Hit, melee: boolean): void {
  if (!t.alive) return;
  const T = TUNE;
  const own = b.sides[t.side];
  let dr = t.armor * (1 - h.pierce);
  if (own.ward > 0 && !t.ranged) dr = 1 - (1 - dr) * (1 - T.galeWard);
  let d = dmg * (1 - dr);
  // 重盾：正面来的常常挡住，挡住就回刺一矛
  if (t.kind === 'hoplite' && !h.plain && (t.side === 0 ? h.fromX >= t.x - 0.3 : h.fromX <= t.x + 0.3) && rngNext(b.r) < T.hopliteBlock) {
    d *= 0.15;
    if (b.record) b.events.push({ k: 'block', id: t.id, x: t.x, z: t.z });
    const s = h.src;
    if (melee && s !== null && s.alive) hurt(b, s, t.dmg, { src: t, side: t.side, fromX: t.x, fromZ: t.z, kb: 0.4, pierce: t.tr.obsidian > 0 ? T.obsidianPierce : 0, burst: t.tr.obsidian, plain: true }, true);
  }
  let soaked = 0;
  if (t.shield > 0) {
    const a = Math.min(t.shield, d);
    t.shield -= a;
    d -= a;
    soaked = a;
  }
  if (b.tally && h.side !== t.side) ledger(b, h).dealt += soaked + Math.min(d, Math.max(0, t.hp));
  t.hp -= d;
  t.hurtT = b.t;
  // 九头蛇：挨打掉到线就当场长头（咬得更快）；多出来的头咬谁在它出手时算
  if (t.kind === 'hydra' && t.hp > 0) t.heads = Math.max(t.heads, Math.min(4, 1 + Math.floor((1 - t.hp / t.maxHp) / 0.25)));
  const push = (h.kb / t.scale) * (t.tr.bronze > 0 ? 0.35 : 1);
  if (push > 0.2) {
    const dx = t.x - h.fromX, dz = t.z - h.fromZ;
    const len = Math.hypot(dx, dz) || 1;
    t.kx += (dx / len) * push * 3;
    t.kz += (dz / len) * push * 3;
  }
  if (t.hp <= 0) kill(b, t, h);
}

function splashAt(b: Battle, x: number, z: number, r: number, dmg: number, skip: number, h: Hit): void {
  const r2 = r * r;
  for (const u of b.units) {
    if (!u.alive || u.side === h.side || u.id === skip) continue;
    const dx = u.x - x, dz = u.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 > r2) continue;
    hurt(b, u, dmg * (1 - 0.5 * Math.sqrt(d2) / r), h, false);
  }
}

function dot(t: Unit, dps: number, kind: number, by: number): void {
  if (!t.alive) return;
  if (dps >= t.dot || t.dotT <= 0) { t.dot = dps; t.dotKind = kind; t.dotBy = by; }
  t.dotT = 3;
}

/** 连锁闪电：从 t 旁边再跳 n 个敌人 */
function chain(b: Battle, side: 0 | 1, t: Unit, dmg: number, n: number, h: Hit): void {
  const pts: number[] = [t.x, t.z];
  const hit = new Set<number>([t.id]);
  let cur = t;
  for (let k = 0; k < n; k++) {
    let best: Unit | null = null, bd = 16;
    for (const u of b.units) {
      if (!u.alive || u.side === side || hit.has(u.id)) continue;
      const dx = u.x - cur.x, dz = u.z - cur.z;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = u; }
    }
    if (best === null) break;
    hit.add(best.id);
    pts.push(best.x, best.z);
    hurt(b, best, dmg, { ...h, kb: 0, plain: true }, false);
    cur = best;
  }
  if (b.record && pts.length > 2) b.events.push({ k: 'chain', side, pts });
}

/** 对面最靠近自己这头的敌人（抽几个里挑） */
function frontFoe(b: Battle, side: 0 | 1, samples: number): Unit | null {
  let pick: Unit | null = null;
  const units = b.units;
  for (let k = 0; k < samples; k++) {
    const c = units[Math.floor(rngNext(b.r) * units.length)]!;
    if (!c.alive || c.side === side) continue;
    if (pick === null || (side === 0 ? c.x < pick.x : c.x > pick.x)) pick = c;
  }
  if (pick === null) for (const u of units) if (u.alive && u.side !== side) { pick = u; break; }
  return pick;
}

/** 打这一下最划算的落点：抽几个敌兵，挑周围敌兵最多的那个 */
export function bestSpot(b: Battle, side: 0 | 1, radius: number = TUNE.raRadius): [number, number] | null {
  const foes = b.units.filter((u) => u.alive && u.side !== side);
  if (foes.length === 0) return null;
  let best = foes[0]!, bestN = -1;
  const r2 = radius * radius;
  for (let k = 0; k < Math.min(8, foes.length); k++) {
    const c = foes[Math.floor(rngNext(b.r) * foes.length)]!;
    let n = 0;
    for (const f of foes) {
      const dx = f.x - c.x, dz = f.z - c.z;
      if (dx * dx + dz * dz < r2) n += Math.min(f.hp, 400);
    }
    if (n > bestN) { bestN = n; best = c; }
  }
  return [best.x, best.z];
}

function towerShot(b: Battle, side: 0 | 1, tw: TowerState, pierce: boolean): void {
  const pick = frontFoe(b, side, 3);
  if (pick === null) return;
  tw.n++;
  const x0 = side === 0 ? -2 : L + 2;
  const cross = tw.kind === 'crossbow';
  const t = tw.traits;
  const s: Shot = {
    side, x0, z0: (tw.from % 5 - 2) * 1.5, x1: pick.x, z1: pick.z, t0: b.t, t1: b.t + (cross ? 0.55 : 0.9) + Math.abs(pick.x - x0) / (cross ? 44 : 30), target: pick.id, dmg: tw.dmg,
    splash: cross ? 0 : 1.2, tower: true, from: tw.from, look: t.sun > 0 ? 1 : t.thunder > 0 ? 2 : t.obsidian > 0 ? 3 : cross ? 6 : 0,
    sun: t.sun, obsidian: t.obsidian, thunder: t.thunder > 0 && tw.n % 3 === 0 ? t.thunder : 0, pierce,
  };
  b.shots.push(s);
  if (b.record) b.events.push({ k: 'shot', shot: s });
}

function fireBeam(b: Battle, side: 0 | 1, p: { from: number; dmg: number }): void {
  const st = b.sides[side];
  const spot = bestSpot(b, side, 1.7);
  if (spot === null) return;
  const wide = st.tier >= 3;
  const h: Hit = { src: null, side, fromX: spot[0], fromZ: spot[1], kb: 0.3, pierce: 0, burst: 0, plain: true };
  // 一道光最多烧到这么多个（人再多也只有这么粗）：凡人 / 神谕阶 6 个，诸神阶 10 个
  let left = wide ? 10 : 6;
  for (const u of b.units) {
    if (left <= 0) break;
    if (!u.alive || u.side === side) continue;
    const dx = u.x - spot[0], dz = u.z - spot[1];
    // 诸神阶：一道贯穿全场的光带；之前是一个圆
    const inside = wide ? Math.abs(dx) < 1.2 : dx * dx + dz * dz < 1.7 * 1.7;
    if (!inside) continue;
    left--;
    hurt(b, u, p.dmg, h, false);
    dot(u, (p.dmg * TUNE.sunBurn) / 3, 1, -1);
  }
  if (b.record) b.events.push({ k: 'beam', side, from: p.from, x: spot[0], z: spot[1], wide });
}

function fireBolt(b: Battle, side: 0 | 1, from: number, dmg: number, big: boolean): void {
  const t = frontFoe(b, side, 3);
  if (t === null) return;
  const h: Hit = { src: null, side, fromX: t.x, fromZ: t.z, kb: 0.5, pierce: 0, burst: 0, plain: true };
  const x = t.x, z = t.z;
  hurt(b, t, dmg, h, false);
  splashAt(b, x, z, TUNE.thunderSplash, dmg * 0.5, t.id, h);
  if (b.record) b.events.push({ k: 'bolt', side, from, x, z, big });
}

function reinforce(b: Battle, side: 0 | 1, si: number, n: number): void {
  const st = b.sides[side];
  const s = st.squads[si];
  if (s === undefined || b.units.length >= 520) return;
  for (let i = 0; i < n; i++) {
    const ranged = s.kind === 'line' && rngNext(b.r) < TUNE.lineRanged;
    const u = makeUnit(b, side, s, si, st.merge[si] ?? 1, ranged, side === 0 ? 1 + rngNext(b.r) * 2 : L - 1 - rngNext(b.r) * 2, (rngNext(b.r) * 2 - 1) * (HALF - 1));
    u.opener = 0;
    if (b.tally) st.tally[si]!.sent += st.merge[si] ?? 1;
    if (b.record) b.events.push({ k: 'spawn', id: u.id });
  }
}

/** 战中"再动一次"落到一座建筑上 */
function fire(b: Battle, side: 0 | 1, tg: Trigger): void {
  const st = b.sides[side];
  const T = TUNE;
  if (tg.k === 'reinforce') {
    const s = st.squads[tg.squad]!;
    const m = st.merge[tg.squad] ?? 1;
    // 一队的援军加起来不超过原队的四成
    const cap = Math.max(1, Math.round((s.count * 0.4) / m));
    const n = Math.min(cap - st.reinforced[tg.squad]!, Math.max(1, Math.round((s.count * T.reinforce) / m)));
    if (n > 0) { st.reinforced[tg.squad]! += n; reinforce(b, side, tg.squad, n); }
  } else if (tg.k === 'volley') {
    const tw = st.towers[tg.tower]!;
    for (let i = 0; i < (tw.kind === 'crossbow' ? 6 : 3); i++) towerShot(b, side, tw, false);
  } else if (tg.k === 'beam') fireBeam(b, side, st.pyramids[tg.pyramid]!);
  else if (tg.k === 'bolt') st.bolts.push({ from: tg.from, dmg: tg.dmg * st.stat });
  else if (tg.k === 'guard') {
    if (st.guards < 4) { st.guards++; reinforce(b, side, tg.squad, 1); }
  } else {
    for (const u of b.units) if (u.alive && u.side === side && st.squads[u.squad]?.from === tg.from) u.frenzy = T.frenzySeconds;
  }
}

/** 神迹：攒满才能放。(x, z) 只有古埃及的日冕用得上。返回放没放成 */
export function castMiracle(b: Battle, side: 0 | 1, x: number, z: number): boolean {
  const st = b.sides[side];
  const T = TUNE;
  if (b.over || st.miracle < 100) return false;
  st.miracle = 0;
  st.casts++;
  st.autoDelay = 1.2;
  let r = 0;
  if (st.empire === 'egypt') {
    r = T.raRadius + 0.3 * (st.tier - 1);
    const h: Hit = { src: null, side, fromX: x, fromZ: z, kb: 1.4, pierce: 0, burst: 0, plain: true };
    splashAt(b, x, z, r, T.raDmg * st.stat, -1, h);
    for (const u of b.units) {
      if (!u.alive || u.side === side) continue;
      const dx = u.x - x, dz = u.z - z;
      if (dx * dx + dz * dz < r * r) u.blind = T.raBlind;
    }
    for (const p of st.pyramids) { fireBeam(b, side, p); p.cd = T.pyramidPeriod; }
  } else if (st.empire === 'aztec') {
    st.moon = T.moonSeconds;
    st.moonExtra = 0;
  } else if (st.empire === 'qin') {
    st.ward = T.galeSeconds;
    for (const tw of st.towers) for (let i = 0; i < (tw.kind === 'crossbow' ? 20 : 10); i++) towerShot(b, side, tw, true);
  } else {
    const foes = b.units.filter((u) => u.alive && u.side !== side).sort((p, q) => q.maxHp - p.maxHp || p.id - q.id).slice(0, 3);
    for (const f of foes) {
      const h: Hit = { src: null, side, fromX: f.x, fromZ: f.z, kb: 0.6, pierce: 0.5, burst: 0, plain: true };
      const fx = f.x, fz = f.z;
      if (b.record) b.events.push({ k: 'bolt', side, from: -1, x: fx, z: fz, big: true });
      hurt(b, f, T.zeusDmg * st.stat, h, false);
      chain(b, side, f, T.zeusDmg * st.stat * 0.5, 2, h);
    }
    const seen = new Set<number>();
    for (const bo of st.triggers) if (bo !== null && bo.k === 'bolt' && !seen.has(bo.from)) { seen.add(bo.from); st.bolts.push({ from: bo.from, dmg: bo.dmg * st.stat }); }
  }
  if (b.record) b.events.push({ k: 'miracle', side, empire: st.empire, x, z, r });
  // 祭坛：放神迹时让邻格再动一次（两次之间至少隔几秒）
  if (st.altars.length > 0 && b.t >= st.altarAt) {
    st.altarAt = b.t + T.altarIcd;
    for (const a of st.altars) {
      if (a.hexes.length === 0) continue;
      for (const i of a.hexes) fire(b, side, st.triggers[i]!);
      if (b.record) b.events.push({ k: 'turn', side, from: a.from, hexes: a.hexes, altar: true });
    }
  }
  return true;
}

// 分离用的格子（每格 1.2）
const GW = 28, GH = 14, CELL = 1.2;
const head = new Int16Array(GW * GH);
let next = new Int16Array(1024);

export function stepBattle(b: Battle): void {
  if (b.over) return;
  const T = TUNE;
  const dt = BATTLE_DT;
  b.t += dt;
  b.tick++;
  const units = b.units;

  // 落地的弹丸
  for (let i = b.shots.length - 1; i >= 0; i--) {
    const s = b.shots[i]!;
    if (b.t < s.t1) continue;
    b.shots[i] = b.shots[b.shots.length - 1]!;
    b.shots.pop();
    const t = s.target >= 0 ? units[s.target]! : null;
    let x = s.x1, z = s.z1;
    const h: Hit = { src: s.tower || s.from < 0 ? null : units[s.from] ?? null, side: s.side, fromX: s.x0, fromZ: s.z0, kb: s.tower ? 0.4 : 0, pierce: s.obsidian > 0 ? T.obsidianPierce : s.pierce ? 0.5 : 0, burst: s.obsidian, plain: false };
    if (t !== null && t.alive && t.side !== s.side) {
      x = t.x;
      z = t.z;
      hurt(b, t, s.dmg, h, false);
      if (s.sun > 0) dot(t, (s.dmg * T.sunBurn * s.sun) / 3, 1, h.src?.squad ?? -1);
      if (s.obsidian > 0) dot(t, (s.dmg * T.obsidianBleed * s.obsidian) / 3, 2, h.src?.squad ?? -1);
      if (s.thunder > 0) chain(b, s.side, t, s.dmg * T.thunderChain * Math.sqrt(s.thunder), 3, h);
    }
    if (s.splash > 0) splashAt(b, x, z, s.splash, s.dmg * (s.look === 5 ? 0.35 : s.tower ? 0.4 : T.splashShare), t !== null ? t.id : -1, { ...h, kb: 0.5 });
    // 日炎箭、齐射令的箭烧穿前排：身后再伤一个
    if ((s.sun > 0 || s.pierce) && s.splash === 0) splashAt(b, x + (s.side === 0 ? 0.9 : -0.9), z, 0.9, s.dmg * 0.5, t !== null ? t.id : -1, { ...h, plain: true });
    if (b.record) b.events.push({ k: 'hit', x, z, heavy: s.splash > 0, side: s.side, look: s.look });
  }

  const n0 = units.length;
  for (let i = 0; i < n0; i++) {
    const u = units[i]!;
    if (!u.alive) {
      // 绷带：倒下 1 秒后爬起来
      if (u.reviveAt >= 0 && b.t >= u.reviveAt) {
        u.reviveAt = -1;
        u.alive = true;
        u.mummy = true;
        u.hp = u.maxHp * u.revive;
        u.revive = 0;
        u.rate *= T.bandageRate;
        u.target = -1;
        u.dot = 0;
        u.kx = u.kz = 0;
        b.sides[u.side].pending--;
        b.sides[u.side].alive++;
        if (b.record) b.events.push({ k: 'revive', id: u.id, x: u.x, z: u.z });
      }
      continue;
    }
    const st = b.sides[u.side];
    if (u.frenzy > 0) u.frenzy -= dt;
    if (u.blind > 0) u.blind -= dt;
    if (u.dotT > 0) {
      u.dotT -= dt;
      if (b.tally) (b.sides[1 - u.side]!.tally[u.dotBy] ?? b.sides[1 - u.side]!.fire).dealt += Math.min(u.dot * dt, Math.max(0, u.hp));
      u.hp -= u.dot * dt;
      if (u.hp <= 0) {
        kill(b, u, { src: null, side: (1 - u.side) as 0 | 1, fromX: u.x, fromZ: u.z, kb: 0, pierce: 0, burst: 0, plain: true, squad: u.dotBy });
        continue;
      }
    }
    if (u.kx !== 0 || u.kz !== 0) {
      u.x += u.kx * dt;
      u.z += u.kz * dt;
      u.kx *= 0.78;
      u.kz *= 0.78;
      if (Math.abs(u.kx) + Math.abs(u.kz) < 0.05) u.kx = u.kz = 0;
    }
    // 找最近的敌人：目标没了立刻找，否则每 6 步找一次（按编号错开）。豹武士把对面的远程看得更近
    let t = u.target >= 0 ? units[u.target]! : null;
    if (t === null || !t.alive || t.side === u.side || (b.tick + u.id) % 6 === 0) {
      let best = -1, bd = 1e9;
      const hunt = u.kind === 'jaguar';
      for (let j = 0; j < n0; j++) {
        const f = units[j]!;
        if (!f.alive || f.side === u.side) continue;
        const dx = f.x - u.x, dz = f.z - u.z;
        let d = dx * dx + dz * dz;
        if (hunt && f.ranged && !f.elite) d *= 0.2;
        if (d < bd) { bd = d; best = j; }
      }
      u.target = best;
      t = best >= 0 ? units[best]! : null;
    }
    if (t === null) { u.moving = false; continue; }
    const dx = t.x - u.x, dz = t.z - u.z;
    const d = Math.hypot(dx, dz) || 0.001;
    u.face = Math.atan2(dz, dx);
    const reach = u.range + u.radius + t.radius;
    const fr = (u.frenzy > 0 ? T.frenzyRate : 1) * (st.moon > 0 ? T.moonRate : 1);
    // 狮身战车：边走边撒火球
    if (u.kind === 'sphinx') {
      u.aux -= dt;
      if (u.aux <= 0) {
        u.aux = 2.5;
        for (let k = 0; k < 3; k++) {
          const c = units[Math.floor(rngNext(b.r) * n0)]!;
          if (!c.alive || c.side === u.side) continue;
          const dd = Math.hypot(c.x - u.x, c.z - u.z);
          if (dd > 9) continue;
          const s: Shot = { side: u.side, x0: u.x, z0: u.z, x1: c.x, z1: c.z, t0: b.t, t1: b.t + 0.35 + dd / 14, target: c.id, dmg: u.dmg * 0.4, splash: 1.0, tower: false, from: u.id, look: 4, sun: 0, obsidian: 0, thunder: 0, pierce: false };
          b.shots.push(s);
          if (b.record) b.events.push({ k: 'shot', shot: s });
        }
      }
    }
    if (d > reach) {
      const sp = u.speed * fr * dt;
      // 豹武士绕后：盯上对面的远程、离得还远的时候贴着自己那一翼的边线跑，绕过中间的前排，靠近了再切进去
      if (u.kind === 'jaguar' && t.ranged && !t.elite && Math.abs(dx) > T.flankNear) {
        const edge = (u.z >= 0 ? 1 : -1) * (HALF - 0.7);
        const fx = dx, fz = (edge - u.z) * 1.5;
        const fl = Math.hypot(fx, fz) || 0.001;
        u.x += (fx / fl) * sp;
        u.z += (fz / fl) * sp;
        u.face = Math.atan2(fz, fx);
      } else {
        u.x += (dx / d) * sp;
        u.z += (dz / d) * sp;
      }
      u.moving = true;
      continue;
    }
    u.moving = false;
    if (u.blind > 0) continue;
    u.cd -= dt * u.rate * fr * (u.kind === 'hydra' ? 1 + 0.15 * (u.heads - 1) : 1);
    if (u.cd > 0) continue;
    u.cd += u.interval;
    u.atkT = b.t;
    u.hits++;
    let dmg = u.dmg * (0.9 + 0.2 * rngNext(b.r));
    if (u.kind === 'jaguar' && rngNext(b.r) < 0.25) dmg *= 2;
    const tr = u.tr;
    const zap = tr.thunder > 0 && u.hits % 3 === 0 ? tr.thunder : 0;
    if (u.ranged) {
      const breath = u.kind === 'serpent';
      const s: Shot = { side: u.side, x0: u.x, z0: u.z, x1: t.x, z1: t.z, t0: b.t, t1: b.t + d / (breath ? 13 : 16), target: t.id, dmg, splash: u.splash, tower: false, from: u.id, look: breath ? 5 : tr.sun > 0 ? 1 : zap > 0 ? 2 : tr.obsidian > 0 ? 3 : 0, sun: breath ? 0 : tr.sun, obsidian: tr.obsidian, thunder: zap, pierce: false };
      b.shots.push(s);
      if (b.record) b.events.push({ k: 'shot', shot: s });
      continue;
    }
    const h: Hit = { src: u, side: u.side, fromX: u.x, fromZ: u.z, kb: u.elite ? 1.5 : 0, pierce: tr.obsidian > 0 ? T.obsidianPierce : 0, burst: tr.obsidian, plain: false };
    const tx = t.x, tz = t.z;
    hurt(b, t, dmg, h, true);
    if (tr.obsidian > 0) dot(t, (dmg * T.obsidianBleed * tr.obsidian) / 3, 2, u.squad);
    if (u.splash > 0) splashAt(b, tx, tz, u.splash, dmg * 0.3, t.id, { ...h, kb: 1.2 });
    if (u.opener > 0) {
      // 头一扑的撕裂 / 接敌的一撞
      splashAt(b, tx, tz, 1.4, dmg * (u.kind === 'jaguar' ? 0.3 : 0.55) * u.opener, -1, { ...h, kb: u.kind === 'terracotta' ? 1.4 : 0.5, plain: true });
      u.opener = 0;
    }
    if (zap > 0) chain(b, u.side, t, dmg * T.thunderChain * Math.sqrt(zap), 3, h);
    if (u.kind === 'hydra') {
      u.heads = Math.min(4, 1 + Math.floor((1 - u.hp / u.maxHp) / 0.25));
      let left = u.heads - 1;
      for (let j = 0; j < n0 && left > 0; j++) {
        const f = units[j]!;
        if (!f.alive || f.side === u.side || f === t) continue;
        if (Math.hypot(f.x - u.x, f.z - u.z) > u.range + u.radius + f.radius + 1.2) continue;
        hurt(b, f, dmg, h, true);
        left--;
      }
    }
    if (b.record) b.events.push({ k: 'hit', x: tx, z: tz, heavy: u.elite, side: u.side, look: tr.obsidian > 0 ? 3 : zap > 0 ? 2 : 0 });
  }

  // 本岛的支援、神迹
  for (const side of SIDES) {
    const st = b.sides[side];
    const other = b.sides[side === 0 ? 1 : 0];
    if (st.moon > 0) st.moon -= dt;
    if (st.ward > 0) st.ward -= dt;
    if (other.alive > 0) {
      for (const tw of st.towers) {
        tw.cd -= dt;
        if (tw.cd <= 0) {
          tw.cd += tw.period;
          towerShot(b, side, tw, false);
        }
        // 开战头一波的齐射：1 秒之后每步放四支，放完为止
        if (tw.volleyLeft > 0 && b.t >= 1) {
          const n = Math.min(4, tw.volleyLeft);
          tw.volleyLeft -= n;
          for (let k = 0; k < n; k++) towerShot(b, side, tw, false);
        }
      }
      for (const p of st.pyramids) {
        p.cd -= dt;
        if (p.cd <= 0) {
          p.cd += T.pyramidPeriod;
          fireBeam(b, side, p);
        }
      }
      // 存着的天雷：开战第 1 秒起，每两步劈一道
      if (st.bolts.length > 0 && b.t >= 1 && b.tick % 2 === 0) {
        const bo = st.bolts.shift()!;
        fireBolt(b, side, bo.from, bo.dmg, false);
      }
      for (const c of st.calendars) {
        if (c.left <= 0) continue;
        c.cd -= dt;
        if (c.cd > 0) continue;
        c.cd += T.calendarPeriod;
        c.left--;
        for (const i of c.hexes) fire(b, side, st.triggers[i]!);
        if (b.record) b.events.push({ k: 'turn', side, from: c.from, hexes: c.hexes, altar: false });
      }
    }
    if (st.miracle < 100) st.miracle = Math.min(100, st.miracle + dt * T.miracleRate * st.miracleRate);
    else if (b.auto[side]) {
      st.autoDelay -= dt;
      if (st.autoDelay <= 0) {
        const spot = bestSpot(b, side);
        if (spot !== null) castMiracle(b, side, spot[0], spot[1]);
      }
    }
  }

  // 分离：互相挤开一点，别叠成一根针（隔一步做一次）
  if (b.tick % 2 === 0) {
    const n = units.length;
    if (next.length < n) next = new Int16Array(n * 2);
    head.fill(-1);
    for (let i = 0; i < n; i++) {
      const u = units[i]!;
      if (!u.alive) continue;
      if (u.x < 0.3) u.x = 0.3;
      else if (u.x > L - 0.3) u.x = L - 0.3;
      if (u.z < -HALF - 1) u.z = -HALF - 1;
      else if (u.z > HALF + 1) u.z = HALF + 1;
      const cx = Math.min(GW - 1, Math.max(0, Math.floor((u.x + 1) / CELL)));
      const cz = Math.min(GH - 1, Math.max(0, Math.floor((u.z + HALF + 1.4) / CELL)));
      const c = cz * GW + cx;
      next[i] = head[c]!;
      head[c] = i;
    }
    for (let i = 0; i < n; i++) {
      const u = units[i]!;
      if (!u.alive) continue;
      const cx = Math.min(GW - 1, Math.max(0, Math.floor((u.x + 1) / CELL)));
      const cz = Math.min(GH - 1, Math.max(0, Math.floor((u.z + HALF + 1.4) / CELL)));
      for (let gz = cz; gz <= Math.min(GH - 1, cz + 1); gz++) {
        for (let gx = gz === cz ? cx : Math.max(0, cx - 1); gx <= Math.min(GW - 1, cx + 1); gx++) {
          for (let j = head[gz * GW + gx]!; j >= 0; j = next[j]!) {
            if (j <= i && gz === cz && gx === cx) continue;
            const v = units[j]!;
            const dx = v.x - u.x, dz = v.z - u.z;
            const min = u.radius + v.radius;
            const d2 = dx * dx + dz * dz;
            if (d2 >= min * min || d2 < 1e-6) continue;
            const d = Math.sqrt(d2);
            const push = (min - d) * 0.25;
            const nx = dx / d, nz = dz / d;
            const wu = v.scale / (u.scale + v.scale), wv = 1 - wu;
            u.x -= nx * push * 2 * wu;
            u.z -= nz * push * 2 * wu;
            v.x += nx * push * 2 * wv;
            v.z += nz * push * 2 * wv;
          }
        }
      }
    }
  }

  if (b.tick % 10 === 0) {
    const s = hpShare(b);
    if (s < b.lowShare) b.lowShare = s;
  }
  const a = b.sides[0].alive + b.sides[0].pending, e = b.sides[1].alive + b.sides[1].pending;
  if (a <= 0 || e <= 0 || b.t >= T.battleTimeout) {
    b.over = true;
    b.winner = e <= 0 && a > 0 ? 0 : 1;
  }
}

/** 这一边现在还剩多少血：相对它开战时的总血量（0–1；援军、复生、召出来的也算，封顶 1）。战果分级看的就是打完那一刻的这个数 */
/** 这一边现在还站着多少人，按真的人数算：一边超过上限会并兵，一个兵顶好几个人；旗上和战报里每一路的人数用的是同一把尺 */
export function menStanding(b: Battle, side: 0 | 1): number {
  const st = b.sides[side];
  let n = 0;
  for (const u of b.units) if (u.side === side && u.alive) n += st.merge[u.squad] ?? 1;
  return Math.round(n);
}

/** 这一边每队兵打完（或者打到现在）的样子：出了多少、还活着多少人、活着的还剩几成血、打掉多少、打出去多少伤害 */
export function squadResults(b: Battle, side: 0 | 1): SquadResult[] {
  const st = b.sides[side];
  const out: SquadResult[] = st.squads.map((s, si) => ({ squad: si, from: s.from, kind: s.kind, left: 0, hpShare: 0, ...(st.tally[si] ?? { sent: 0, kills: 0, dealt: 0 }) }));
  const hp = out.map(() => 0), max = out.map(() => 0);
  for (const u of b.units) {
    if (u.side !== side || !u.alive) continue;
    const r = out[u.squad];
    if (r === undefined) continue;
    r.left += st.merge[u.squad] ?? 1;
    hp[u.squad]! += Math.max(0, u.hp);
    max[u.squad]! += u.maxHp;
  }
  out.forEach((r, i) => { r.hpShare = max[i]! > 0 ? Math.min(1, hp[i]! / max[i]!) : 0; });
  return out;
}

export function sideLeft(b: Battle, side: 0 | 1): number {
  let hp = 0;
  for (const u of b.units) if (u.side === side && u.alive) hp += u.hp;
  return Math.max(0, Math.min(1, hp / b.sides[side].hp0));
}

/** 把一场仗一口气算完（模拟用）。act 每步调用一次，机器人在里面放神迹 */
export function runBattle(b: Battle, act?: (b: Battle) => void): Battle {
  while (!b.over) {
    stepBattle(b);
    if (act !== undefined && !b.over) act(b);
  }
  return b;
}
void NO_TRAITS;

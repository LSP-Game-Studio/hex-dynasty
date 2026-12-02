// 战场：两支军队在一条 30×12 的长条地上实时对撞。确定性（同一个种子、同一串操作 → 同一场），定步长 1/20 秒。
// 0 号方（玩家）从 x=0 这头出发，1 号方（对手）从 x=30 那头出发。
// 规则很少：找最近的敌人 → 走到射程内 → 按间隔出手。远程兵的弹丸要飞一会儿，高时代的落地有溅射；
// 高时代打低时代每差一代 +10% 伤害（封顶三代）；箭塔从后方往前线上砸；统帅技攒满了砸一片；
// 佣兵和收买每场有次数。两边走的是同一套——对手也有箭塔、也会放统帅技。
// 画面只读这里的 units / shots / events，不往回写。
import { TUNE } from './content';
import type { Doctrine } from './content';
import type { Eval, Squad, UnitKind } from './rules';
import { createRng, rngNext } from './rng';
import type { Rng } from './rng';

export const BATTLE_DT = 1 / 20;

export interface Unit {
  id: number;
  side: 0 | 1;
  kind: UnitKind;
  era: number;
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
  split: boolean;
  frenzy: number;
  alive: boolean;
  /** 被撞飞的余速 */
  kx: number;
  kz: number;
  /** 上次出手、上次挨打、倒下的时刻（画面用） */
  atkT: number;
  hurtT: number;
  deadT: number;
  moving: boolean;
  /** 佣兵或被收买的（画面给它镀金） */
  golden: boolean;
}

export interface Shot {
  side: 0 | 1;
  era: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  t0: number;
  t1: number;
  target: number;
  dmg: number;
  splash: number;
  /** 箭塔的炮弹（抛得高） */
  tower: boolean;
  from: number;
}

export type BattleEvent =
  | { k: 'shot'; shot: Shot }
  | { k: 'hit'; x: number; z: number; era: number; heavy: boolean; side: 0 | 1 }
  | { k: 'death'; id: number; x: number; z: number; era: number; side: 0 | 1; kind: UnitKind }
  | { k: 'strike'; side: 0 | 1; x: number; z: number; era: number; r: number }
  | { k: 'merc'; side: 0 | 1; x: number; z: number; n: number }
  | { k: 'bribe'; side: 0 | 1; n: number; x: number; z: number }
  | { k: 'spawn'; id: number };

export interface SideState {
  doctrine: Doctrine;
  towers: { era: number; dmg: number; rate: number; cd: number; from: number }[];
  /** 统帅技 0–100 */
  strike: number;
  strikeRate: number;
  strikeEra: number;
  mercLeft: number;
  bribeLeft: number;
  mercMul: number;
  hp0: number;
  alive: number;
  /** 对手：攒满之后过这么久才放 */
  autoDelay: number;
  /** 对手（财团）自己叫的佣兵有几个 */
  autoMercs: number;
}

export interface ArmySpec {
  ev: Eval;
  doctrine: Doctrine;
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
  /** 哪一边由规则自己放统帅技（对手总是；模拟里的机器人自己放） */
  auto: [boolean, boolean];
  tick: number;
}

const SIDES = [0, 1] as const;
const L = TUNE.fieldLen;
const HALF = TUNE.fieldHalf;

function makeUnit(b: Battle, side: 0 | 1, s: Squad, hpMul: number, dmgMul: number, scaleMul: number, ranged: boolean, x: number, z: number): Unit {
  const T = TUNE;
  const e = Math.max(0, s.era - 1);
  const titan = s.kind === 'titan';
  const swarm = s.kind === 'swarmling';
  const u: Unit = {
    id: b.units.length,
    side,
    kind: s.kind,
    era: s.era,
    ranged,
    x,
    z,
    face: side === 0 ? 0 : Math.PI,
    hp: T.unitHp * s.hp * hpMul,
    maxHp: T.unitHp * s.hp * hpMul,
    dmg: T.unitDmg * s.dmg * dmgMul * (ranged ? T.rangedDmg : 1),
    range: ranged ? T.eraRange[e]! : titan ? 1.5 : 0.95,
    speed: T.eraSpeed[e]! * (swarm ? 1.3 : titan ? 0.8 : ranged ? 0.9 : 1),
    interval: ranged ? 1.1 : titan ? 1.4 : 1,
    rate: s.rate,
    cd: rngNext(b.r) * 0.6,
    radius: 0.34 * scaleMul * (titan ? 2.1 : swarm ? 0.7 : 1),
    scale: scaleMul * (titan ? 2.1 : swarm ? 0.72 : 1),
    splash: ranged ? T.eraSplash[e]! : titan ? 1.7 : 0,
    target: -1,
    split: s.split,
    frenzy: 0,
    alive: true,
    kx: 0,
    kz: 0,
    atkT: -9,
    hurtT: -9,
    deadT: -9,
    moving: false,
    golden: s.kind === 'merc',
  };
  b.units.push(u);
  b.sides[side].alive++;
  return u;
}

function spawnArmy(b: Battle, side: 0 | 1, army: ArmySpec): void {
  const T = TUNE;
  let total = 0;
  for (const s of army.ev.squads) total += s.count;
  const c = total > T.sideCap ? Math.ceil(total / T.sideCap) : 1;
  for (const s of army.ev.squads) {
    const n = s.kind === 'titan' ? s.count : Math.max(1, Math.round(s.count / c));
    const merge = s.count / n;
    const e = Math.max(0, s.era - 1);
    for (let i = 0; i < n; i++) {
      const ranged = (s.kind === 'line' || s.kind === 'merc') && (i * 0.618034) % 1 < T.eraRanged[e]!;
      // 近战在前、远程在后、巨像打头
      const depth = s.kind === 'titan' ? 8.2 : ranged ? 2 + rngNext(b.r) * 2.6 : 5 + rngNext(b.r) * 2.8;
      const x = side === 0 ? depth : L - depth;
      const z = (rngNext(b.r) * 2 - 1) * (HALF - 0.6);
      const heavy = 1 + Math.min(0.35, Math.max(0, s.hp / T.eraHp[e]! - 1) * 0.25);
      makeUnit(b, side, s, merge * army.stat, merge * army.stat, (merge > 1 ? 1 + 0.12 * Math.min(4, merge - 1) : 1) * (s.kind === 'line' ? heavy : 1), ranged, x, z);
    }
  }
  const st = b.sides[side];
  for (const tw of army.ev.towers) st.towers.push({ era: tw.era, dmg: tw.dmg * army.stat, rate: tw.rate, cd: 0.8 + rngNext(b.r) * 1.2, from: tw.from });
  let hp = 0;
  for (const u of b.units) if (u.side === side) hp += u.hp;
  st.hp0 = hp;
}

export interface BattleOptions {
  record?: boolean;
  /** 玩家这边要不要让规则代放统帅技（缺省不要：玩家自己点） */
  autoPlayer?: boolean;
  /** 佣兵 / 收买的次数（run.ts 按主义和铸币局算好传进来） */
  mercs?: number;
  bribes?: number;
  /** 对手开打后自己叫来的佣兵数（0 = 不叫） */
  rivalMercs?: number;
}

export function createBattle(player: ArmySpec, rival: ArmySpec, seed: number, o: BattleOptions = {}): Battle {
  const T = TUNE;
  const side = (a: ArmySpec, mercs: number, bribes: number): SideState => ({
    doctrine: a.doctrine,
    towers: [],
    strike: T.strikeStart,
    strikeRate: a.ev.strikeRate * (a.doctrine === 'tech' ? T.techStrike : 1),
    strikeEra: a.ev.capitalEra,
    mercLeft: mercs,
    bribeLeft: bribes,
    mercMul: a.ev.mercMul,
    hp0: 1,
    alive: 0,
    autoDelay: 1.2,
    autoMercs: 0,
  });
  const b: Battle = {
    t: 0,
    units: [],
    shots: [],
    events: [],
    record: o.record === true,
    r: createRng(seed),
    sides: [side(player, o.mercs ?? 0, o.bribes ?? 0), side(rival, 0, 0)],
    over: false,
    winner: -1,
    lowShare: 1,
    auto: [o.autoPlayer === true, true],
    tick: 0,
  };
  if ((o.rivalMercs ?? 0) > 0) { b.sides[1].mercLeft = 1; b.sides[1].autoMercs = o.rivalMercs!; }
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

function kill(b: Battle, u: Unit): void {
  if (!u.alive) return;
  u.alive = false;
  u.deadT = b.t;
  b.sides[u.side].alive--;
  if (b.record) b.events.push({ k: 'death', id: u.id, x: u.x, z: u.z, era: u.era, side: u.side, kind: u.kind });
  // 蜂群：倒下一个，周围的发狂
  if (b.sides[u.side].doctrine === 'swarm') {
    for (const a of b.units) {
      if (!a.alive || a.side !== u.side) continue;
      const dx = a.x - u.x, dz = a.z - u.z;
      if (dx * dx + dz * dz < 9) a.frenzy = TUNE.frenzySeconds;
    }
  }
  if (u.split && b.units.length < 520) {
    const s: Squad = { kind: 'swarmling', era: u.era, count: 1, hp: TUNE.eraHp[u.era - 1]! * 0.5, dmg: TUNE.eraDmg[u.era - 1]! * 0.6, rate: 1, split: false, from: -1 };
    const n = makeUnit(b, u.side, s, 1, 1, 1, false, u.x, u.z + (rngNext(b.r) - 0.5) * 0.6);
    if (b.record) b.events.push({ k: 'spawn', id: n.id });
  }
}

function hurt(b: Battle, t: Unit, dmg: number, era: number, fromX: number, fromZ: number, kb: number): void {
  if (!t.alive) return;
  const gap = Math.max(0, Math.min(TUNE.eraGapCap, era - t.era));
  t.hp -= dmg * (1 + TUNE.eraGapBonus * gap);
  t.hurtT = b.t;
  const push = (kb + gap * 0.25) / t.scale;
  if (push > 0.2) {
    const dx = t.x - fromX, dz = t.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    t.kx += (dx / d) * push * 3;
    t.kz += (dz / d) * push * 3;
  }
  if (t.hp <= 0) kill(b, t);
}

function splashAt(b: Battle, side: 0 | 1, x: number, z: number, r: number, dmg: number, era: number, skip: number, kb: number): void {
  const r2 = r * r;
  for (const u of b.units) {
    if (!u.alive || u.side === side || u.id === skip) continue;
    const dx = u.x - x, dz = u.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 > r2) continue;
    hurt(b, u, dmg * (1 - 0.5 * Math.sqrt(d2) / r), era, x, z, kb);
  }
}

/** 打这一下最划算的落点：抽几个敌兵，挑周围敌兵最多的那个 */
export function bestStrikeSpot(b: Battle, side: 0 | 1): [number, number] | null {
  const foes = b.units.filter((u) => u.alive && u.side !== side);
  if (foes.length === 0) return null;
  let best = foes[0]!, bestN = -1;
  const r2 = TUNE.strikeRadius * TUNE.strikeRadius;
  for (let k = 0; k < Math.min(8, foes.length); k++) {
    const c = foes[Math.floor(rngNext(b.r) * foes.length)]!;
    let n = 0;
    for (const f of foes) {
      const dx = f.x - c.x, dz = f.z - c.z;
      if (dx * dx + dz * dz < r2) n += f.maxHp;
    }
    if (n > bestN) { bestN = n; best = c; }
  }
  return [best.x, best.z];
}

/** 统帅技：攒满才能放。返回放没放成 */
export function strike(b: Battle, side: 0 | 1, x: number, z: number): boolean {
  const st = b.sides[side];
  if (b.over || st.strike < 100) return false;
  st.strike = 0;
  st.autoDelay = 1.2;
  const e = Math.max(0, st.strikeEra - 1);
  const r = TUNE.strikeRadius + 0.3 * e;
  splashAt(b, side, x, z, r, TUNE.strikeDmg * TUNE.eraDmg[e]!, st.strikeEra, -1, 1.6);
  if (b.record) b.events.push({ k: 'strike', side, x, z, era: st.strikeEra, r });
  return true;
}

/** 佣兵：一小队镀金的兵空投到己方前线，count 个。返回放没放成（钱和人数由 run.ts 管） */
export function hireMercs(b: Battle, side: 0 | 1, count: number): boolean {
  const st = b.sides[side];
  if (b.over || st.mercLeft <= 0) return false;
  st.mercLeft--;
  const T = TUNE;
  const n = Math.max(1, Math.round(count));
  const e = Math.max(0, st.strikeEra - 1);
  // 落在己方最靠前的地方稍后一点
  let front = side === 0 ? 4 : L - 4;
  for (const u of b.units) if (u.alive && u.side === side) front = side === 0 ? Math.max(front, u.x) : Math.min(front, u.x);
  const s: Squad = { kind: 'merc', era: st.strikeEra, count: n, hp: T.eraHp[e]! * T.mercHp * st.mercMul, dmg: T.eraDmg[e]! * T.mercDmg * st.mercMul, rate: 1, split: false, from: -1 };
  const cx = front + (side === 0 ? -1.5 : 1.5);
  for (let i = 0; i < n; i++) {
    const u = makeUnit(b, side, s, 1, 1, 1.1, (i * 0.618034) % 1 < T.eraRanged[e]! * 0.5, cx + (rngNext(b.r) - 0.5) * 2, (rngNext(b.r) * 2 - 1) * 3.5);
    if (b.record) b.events.push({ k: 'spawn', id: u.id });
  }
  if (b.record) b.events.push({ k: 'merc', side, x: cx, z: 0, n });
  return true;
}

/** 收买：敌方最靠前的那些兵倒戈，总血量不超过敌军开战时的一个比例；巨像不吃这套。返回倒戈了几个 */
export function bribe(b: Battle, side: 0 | 1): number {
  const st = b.sides[side];
  if (b.over || st.bribeLeft <= 0) return 0;
  const other = (1 - side) as 0 | 1;
  const foes = b.units.filter((u) => u.alive && u.side === other && u.kind !== 'titan');
  if (foes.length === 0) return 0;
  st.bribeLeft--;
  foes.sort((p, q) => (side === 0 ? p.x - q.x : q.x - p.x) || p.id - q.id);
  let budget = b.sides[other].hp0 * TUNE.bribeShare;
  let n = 0, sx = 0, sz = 0;
  for (const u of foes) {
    if (u.maxHp > budget && n > 0) break;
    budget -= u.maxHp;
    u.side = side;
    u.target = -1;
    u.golden = true;
    b.sides[other].alive--;
    st.alive++;
    n++;
    sx += u.x;
    sz += u.z;
    if (budget <= 0) break;
  }
  if (b.record && n > 0) b.events.push({ k: 'bribe', side, n, x: sx / n, z: sz / n });
  return n;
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
  const n0 = units.length;

  // 落地的弹丸
  for (let i = b.shots.length - 1; i >= 0; i--) {
    const s = b.shots[i]!;
    if (b.t < s.t1) continue;
    b.shots[i] = b.shots[b.shots.length - 1]!;
    b.shots.pop();
    const t = s.target >= 0 ? units[s.target]! : null;
    let x = s.x1, z = s.z1;
    // 没有溅射的弹丸是瞄着人打的：人还活着、还在对面，就中
    if (t !== null && t.alive && t.side !== s.side) {
      x = t.x;
      z = t.z;
      hurt(b, t, s.dmg, s.era, s.x0, s.z0, s.tower ? 0.5 : 0);
    }
    if (s.splash > 0) splashAt(b, s.side, x, z, s.splash, s.dmg * T.splashShare, s.era, t !== null ? t.id : -1, 0.5);
    if (b.record) b.events.push({ k: 'hit', x, z, era: s.era, heavy: s.splash > 0, side: s.side });
  }

  for (let i = 0; i < n0; i++) {
    const u = units[i]!;
    if (!u.alive) continue;
    if (u.frenzy > 0) u.frenzy -= dt;
    if (u.kx !== 0 || u.kz !== 0) {
      u.x += u.kx * dt;
      u.z += u.kz * dt;
      u.kx *= 0.78;
      u.kz *= 0.78;
      if (Math.abs(u.kx) + Math.abs(u.kz) < 0.05) u.kx = u.kz = 0;
    }
    // 找最近的敌人：目标没了立刻找，否则每 6 步找一次（按编号错开）
    let t = u.target >= 0 ? units[u.target]! : null;
    if (t === null || !t.alive || t.side === u.side || (b.tick + u.id) % 6 === 0) {
      let best = -1, bd = 1e9;
      for (let j = 0; j < n0; j++) {
        const f = units[j]!;
        if (!f.alive || f.side === u.side) continue;
        const dx = f.x - u.x, dz = f.z - u.z;
        const d = dx * dx + dz * dz;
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
    const fr = u.frenzy > 0 ? T.frenzyRate : 1;
    if (d > reach) {
      const sp = u.speed * fr * dt;
      u.x += (dx / d) * sp;
      u.z += (dz / d) * sp;
      u.moving = true;
    } else {
      u.moving = false;
      u.cd -= dt * u.rate * fr;
      if (u.cd <= 0) {
        u.cd += u.interval;
        u.atkT = b.t;
        const dmg = u.dmg * (0.9 + 0.2 * rngNext(b.r));
        if (u.ranged) {
          const e = Math.max(0, u.era - 1);
          const speed = 14 + 5 * e;
          const s: Shot = { side: u.side, era: u.era, x0: u.x, z0: u.z, x1: t.x, z1: t.z, t0: b.t, t1: b.t + d / speed, target: t.id, dmg, splash: u.splash, tower: false, from: u.id };
          b.shots.push(s);
          if (b.record) b.events.push({ k: 'shot', shot: s });
        } else {
          hurt(b, t, dmg, u.era, u.x, u.z, u.kind === 'titan' ? 1.6 : 0);
          if (u.splash > 0) splashAt(b, u.side, t.x, t.z, u.splash, dmg * T.splashShare, u.era, t.id, 1.2);
          if (b.record) b.events.push({ k: 'hit', x: t.x, z: t.z, era: u.era, heavy: u.kind === 'titan', side: u.side });
        }
      }
    }
  }

  // 箭塔和统帅技
  for (const side of SIDES) {
    const st = b.sides[side];
    const other = b.sides[side === 0 ? 1 : 0];
    if (other.alive > 0) {
      for (const tw of st.towers) {
        tw.cd -= dt * tw.rate;
        if (tw.cd > 0) continue;
        tw.cd += 1.7;
        // 抽三个敌兵，砸最靠近自己这头的
        let pick: Unit | null = null;
        for (let k = 0; k < 3; k++) {
          const c = units[Math.floor(rngNext(b.r) * units.length)]!;
          if (!c.alive || c.side === side) continue;
          if (pick === null || (side === 0 ? c.x < pick.x : c.x > pick.x)) pick = c;
        }
        if (pick === null) continue;
        const e = Math.max(0, tw.era - 1);
        const x0 = side === 0 ? -2 : L + 2;
        const s: Shot = { side, era: tw.era, x0, z0: (tw.from % 5 - 2) * 1.5, x1: pick.x, z1: pick.z, t0: b.t, t1: b.t + 0.9 + Math.abs(pick.x - x0) / (30 + 8 * e), target: pick.id, dmg: tw.dmg, splash: 1.2 + 0.15 * e, tower: true, from: tw.from };
        b.shots.push(s);
        if (b.record) b.events.push({ k: 'shot', shot: s });
      }
    }
    if (st.strike < 100) st.strike = Math.min(100, st.strike + dt * T.strikeRate * st.strikeRate);
    else if (b.auto[side]) {
      st.autoDelay -= dt;
      if (st.autoDelay <= 0) {
        const spot = bestStrikeSpot(b, side);
        if (spot !== null) strike(b, side, spot[0], spot[1]);
      }
    }
    // 对手（财团）的佣兵：开打几秒后自己叫
    if (side === 1 && st.mercLeft > 0 && b.t > 4) hireMercs(b, 1, st.autoMercs);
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
  const a = b.sides[0].alive, e = b.sides[1].alive;
  if (a <= 0 || e <= 0 || b.t >= T.battleTimeout) {
    b.over = true;
    b.winner = e <= 0 && a > 0 ? 0 : 1;
  }
}

/** 把一场仗一口气算完（模拟用）。act 每步调用一次，机器人在里面放技能 */
export function runBattle(b: Battle, act?: (b: Battle) => void): Battle {
  while (!b.over) {
    stepBattle(b);
    if (act !== undefined && !b.over) act(b);
  }
  return b;
}

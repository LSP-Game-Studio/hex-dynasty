// 带骨骼的兵：人形的兵（步兵、弓手、近卫、兵马俑、豹武士、重盾兵、胡狼守卫、青铜巨像）都绑在引擎的标准人形骨架上，
// 身子还是现搭的色块，动作用引擎动作库里现成的片段（站、跑、劈、刺、抡长柄、拉弓、举盾、倒地、爬起来）。
//
// 开销不跟人数走：每套动作的每个片段事先按时间切成几十档姿势，一档一份关节矩阵（建的时候算一次，之后不再动）；
// 每个兵每帧只是"改借哪一档"（SkinnedInstance.usePalette）。一个兵一个实例，同一种打扮的兵共用一个网格。
//
// 坐标：骨架的模型空间（Y 向上、面朝 +Z、+X 是角色的左手边、身高 1.75 米）；摆进战场时由实例矩阵缩小、转向。
// 身子的每一块只绑一根骨头（硬绑，色块风格本来就是一块一块的）；手里的东西按挂点（weapon_r / weapon_l）的约定建模：
// 握点在原点、兵器头朝 +Y；盾面在 XY 平面里、朝外的一面是 −Z；弓臂沿 ±Y、弦在 −X 一侧。
import { blendPoses, buildHumanoid, computeSkinPalette, computeWorldMatrices, createPose, jointMask, sampleClip, socketMatrix } from '@dream/anim';
import type { HumanoidJointName, Pose } from '@dream/anim';
import { getup } from '@dream/anim/moves/ally';
import { bowShot, idleBow, idleShield } from '@dream/anim/moves/bandit';
import { heavyCleave, idleHeavy, runHeavy } from '@dream/anim/moves/heavy';
import { idleSword, run as runClip } from '@dream/anim/moves/locomotion';
import { death } from '@dream/anim/moves/misc';
import { idleStaff, staffCombo1, staffCombo2 } from '@dream/anim/moves/staff';
import { swordCombo1, swordCombo2, swordCombo3 } from '@dream/anim/moves/sword';
import type { Material, Mesh, Renderer, SkinnedInstance } from '@dream/engine';
import type { ClipData, MeshData, SubMesh, Vec3 } from '@dream/format';
import { Geo, MAT_GLOW, blob, box, buildMesh, computeBounds, cyl, lathe } from '@dream/procgen';
import type { Col } from '@dream/procgen';
import type { UnitKind } from '@hex/kernel';
import { unitKey } from './models';
import type { UnitLook } from './models';
import { COL, PAL } from './theme';

// ───────────────────────── 骨架 ─────────────────────────

const RIG = buildHumanoid();
const SK = RIG.skeleton;
const JOINTS = SK.joints.length;
const JI = RIG.index;
const REST_WORLD = computeWorldMatrices(SK, createPose(SK));
const SOCKET_R = new Float64Array(socketMatrix(SK, REST_WORLD, 'weapon_r'));
const SOCKET_L = new Float64Array(socketMatrix(SK, REST_WORLD, 'weapon_l'));

/** 骨架空间的 1 米摆进战场是多少（再乘内核给的个头和全场的兵的倍数）：1.75 米的骨架加上大一号的头，折成原先一个兵的高矮 */
export const TROOP_SCALE = 0.52;
/** 跑一个循环（左右各一步）在骨架空间里走多少米 */
const STRIDE = 2.6;

// ───────────────────────── 动作 ─────────────────────────

export type AnimName = 'idle' | 'run' | 'attack' | 'attack2' | 'death' | 'rise';
type SetName = 'spear' | 'club' | 'pole' | 'bow' | 'jaguar' | 'heavy';

interface Table {
  duration: number;
  loop: boolean;
  /** 出手那一下落在片段的第几秒（出招片段） */
  hit: number;
  holders: SkinnedInstance[];
}
type AnimSet = Record<AnimName, Table>;

const ARM_L = jointMask(SK, ['clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'fingers_l', 'thumb_l']);
const ARMS = jointMask(SK, ['clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'fingers_l', 'thumb_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'fingers_r', 'thumb_r']);

interface Source {
  clip: ClipData;
  /** 这几根骨头不用这个片段的，用 from 在 at 秒的那个姿势（举着盾跑、端着长柄跑） */
  mask?: Float32Array;
  from?: ClipData;
  at?: number;
  /** 切几档 */
  steps: number;
}

function marker(c: ClipData, name: string, fallback: number): number {
  return c.markers.find((m) => m.name === name)?.time ?? fallback;
}

/** 六套动作各用哪些片段（建一次） */
function sources(set: SetName): Record<AnimName, Source> {
  const run = runClip(RIG, 'run', true).build();
  const dead = death(RIG).build();
  const up = getup(RIG).build();
  const common = { death: { clip: dead, steps: 20 }, rise: { clip: up, steps: 16 } };
  if (set === 'spear') {
    const guard = idleShield(RIG).build();
    const thrust = swordCombo3(RIG).build();
    return { ...common, idle: { clip: guard, steps: 12 }, run: { clip: run, mask: ARM_L, from: guard, at: 0, steps: 16 }, attack: { clip: thrust, mask: ARM_L, from: guard, at: 0, steps: 24 }, attack2: { clip: thrust, mask: ARM_L, from: guard, at: 0, steps: 24 } };
  }
  if (set === 'club') {
    const guard = idleShield(RIG).build();
    const stand = idleSword(RIG).build();
    return { ...common, idle: { clip: stand, mask: ARM_L, from: guard, at: 0, steps: 12 }, run: { clip: run, mask: ARM_L, from: guard, at: 0, steps: 16 }, attack: { clip: swordCombo1(RIG).build(), mask: ARM_L, from: guard, at: 0, steps: 24 }, attack2: { clip: swordCombo2(RIG).build(), mask: ARM_L, from: guard, at: 0, steps: 24 } };
  }
  if (set === 'pole') {
    const stand = idleStaff(RIG).build();
    return { ...common, idle: { clip: stand, steps: 12 }, run: { clip: run, mask: ARMS, from: stand, at: 0, steps: 16 }, attack: { clip: staffCombo1(RIG).build(), steps: 28 }, attack2: { clip: staffCombo2(RIG).build(), steps: 28 } };
  }
  if (set === 'bow') {
    const stand = idleBow(RIG).build();
    const shot = bowShot(RIG).build();
    return { ...common, idle: { clip: stand, steps: 12 }, run: { clip: runClip(RIG, 'run', false).build(), mask: ARM_L, from: stand, at: 0, steps: 16 }, attack: { clip: shot, steps: 36 }, attack2: { clip: shot, steps: 36 } };
  }
  if (set === 'jaguar') {
    // 豹武士：探着身子跑
    const lean = runClip(RIG, 'run', true, { lean: 26 }).build();
    return { ...common, idle: { clip: idleSword(RIG).build(), steps: 12 }, run: { clip: lean, steps: 16 }, attack: { clip: swordCombo1(RIG).build(), steps: 24 }, attack2: { clip: swordCombo2(RIG).build(), steps: 24 } };
  }
  const cleave = heavyCleave(RIG).build();
  return { ...common, idle: { clip: idleHeavy(RIG).build(), steps: 12 }, run: { clip: runHeavy(RIG).build(), steps: 16 }, attack: { clip: cleave, steps: 36 }, attack2: { clip: cleave, steps: 36 } };
}

// ───────────────────────── 搭身子 ─────────────────────────

type V = [number, number, number];
const c3 = (v: Vec3): Col => [v[0], v[1], v[2]];
const dim = (v: Vec3, k: number): Vec3 => [Math.min(1, v[0] * k), Math.min(1, v[1] * k), Math.min(1, v[2] * k)];
/** 一块盒子，中心在 (x, y, z) */
const C = (w: number, h: number, d: number, col: Vec3, x = 0, y = 0, z = 0, bevel = 0): Geo => box([w, h, d], { col: c3(col), bevel }).translate(x, y, z);
const BALL = (r: number, col: Vec3, x = 0, y = 0, z = 0, sy = 1): Geo => blob({ size: [r, r * sy, r], subdiv: 1, noise: 0, smooth: true, col: c3(col) }).translate(x, y, z);
const CONE = (r: number, h: number, col: Vec3, x = 0, y = 0, z = 0, sides = 5): Geo => cyl({ r0: r, r1: 0, h, sides, col: c3(col), smooth: false }).translate(x, y, z);
/** 一面圆盘，立在 XY 平面里（轴沿 Z） */
const DISC = (r: number, t: number, col: Vec3, sides = 12): Geo => cyl({ r0: r, r1: r, h: t, sides, col: c3(col), smooth: true }).translate(0, -t / 2, 0).rotX(Math.PI / 2);
const glow = (g: Geo): Geo => g.setMat(MAT_GLOW);

/**
 * 一根骨头上的那一块，焊接、算法线、烘明暗之后的样子。搭一个身子的工夫大半花在这里，而掉了甲的、敌我的、带词条的打扮之间
 * 多数骨头上的那一块是一模一样的（腿、胳膊、腰），所以按"哪根骨头 + 这一块长什么样"记下来，一样的不再搭第二遍。
 */
const PART_CACHE = new Map<string, MeshData>();
function partMesh(joint: number, geo: Geo): MeshData {
  // 这一块长什么样：位置、颜色、材质挨个揉成一个数（两个 32 位的，撞上的机会可以不计）
  let h1 = 0x811c9dc5 ^ joint, h2 = 0x9e3779b9 + geo.pos.length;
  const mixIn = (v: number): void => {
    const q = Math.round(v * 4096) | 0;
    h1 = Math.imul(h1 ^ q, 0x01000193);
    h2 = (Math.imul(h2, 31) + q) | 0;
  };
  for (const v of geo.pos) mixIn(v);
  for (const v of geo.col) mixIn(v);
  for (const v of geo.mat) mixIn(v);
  const key = `${joint}:${geo.pos.length}:${h1 >>> 0}:${h2 >>> 0}`;
  let m = PART_CACHE.get(key);
  if (m === undefined) {
    m = buildMesh(geo, 'part', { ao: { rays: 6, distance: 0.5, ground: null } });
    PART_CACHE.set(key, m);
  }
  return m;
}

/** 一个身子：一块一块往骨头上挂 */
class Rigged {
  private readonly parts = new Map<number, Geo>();
  on(joint: HumanoidJointName, g: Geo): this {
    const j = JI[joint];
    const have = this.parts.get(j);
    if (have === undefined) this.parts.set(j, g);
    else have.add(g);
    return this;
  }
  /** 右手 / 左手里的东西：按挂点的约定建的模（握点在原点、头朝 +Y） */
  hold(hand: 'r' | 'l', g: Geo): this {
    return this.on(hand === 'r' ? 'hand_r' : 'hand_l', g.xform(hand === 'r' ? SOCKET_R : SOCKET_L));
  }
  /** 拼成一个蒙好皮的网格：每一块各自焊接、算法线、烘一点明暗，再按材质把索引排到一起 */
  build(name: string): MeshData {
    const built = [...this.parts].map(([joint, geo]) => ({ joint, m: partMesh(joint, geo) }));
    const total = built.reduce((n, b) => n + b.m.positions.length / 3, 0);
    const positions = new Float32Array(total * 3), normals = new Float32Array(total * 3), outline = new Float32Array(total * 3);
    const colors = new Float32Array(total * 4).fill(1), ao = new Float32Array(total).fill(1);
    const joints = new Uint16Array(total * 4), weights = new Float32Array(total * 4);
    const bases: number[] = [];
    let base = 0;
    for (const { joint, m } of built) {
      const n = m.positions.length / 3;
      bases.push(base);
      positions.set(m.positions, base * 3);
      normals.set(m.normals, base * 3);
      outline.set(m.outlineNormals ?? m.normals, base * 3);
      if (m.colors) colors.set(m.colors, base * 4);
      if (m.ao) ao.set(m.ao, base);
      for (let v = 0; v < n; v++) {
        joints[(base + v) * 4] = joint;
        weights[(base + v) * 4] = 1;
      }
      base += n;
    }
    const indices: number[] = [];
    const submeshes: SubMesh[] = [];
    for (let mat = 0; mat < 3; mat++) {
      const start = indices.length;
      built.forEach(({ m }, k) => {
        for (const sm of m.submeshes) {
          if (sm.material !== mat) continue;
          for (let i = 0; i < sm.count; i++) indices.push(m.indices[sm.start + i]! + bases[k]!);
        }
      });
      if (indices.length > start) submeshes.push({ start, count: indices.length - start, material: mat });
    }
    return { name, positions, normals, outlineNormals: outline, colors, ao, joints, weights, indices: new Uint32Array(indices), submeshes, bounds: computeBounds(positions) };
  }
}

export type TroopLook = UnitLook;

/** 哪几种兵是人形（走骨骼这一条） */
export function isHumanoid(kind: UnitKind): boolean {
  return kind !== 'sphinx' && kind !== 'serpent' && kind !== 'hydra';
}

/** 敌我的颜色：旗、盾的边、描边 */
export const SIDE_FLAG: readonly [Vec3, Vec3] = [COL.ally, [0.62, 0.03, 0.03]];
export const SIDE_OUTLINE: readonly [Vec3, Vec3] = [[0.78, 0.86, 0.95], [0.22, 0.0, 0.0]];
/** 描边的粗细（相对渲染器的线宽） */
export const OUTLINE_W = 0.16;

interface Skin {
  torso: Vec3;
  hips: Vec3;
  arm: Vec3;
  forearm: Vec3;
  hand: Vec3;
  thigh: Vec3;
  shin: Vec3;
  foot: Vec3;
  head: Vec3;
}

/** 光身子：胯、腰、胸、头、两条胳膊、两条腿。bulk = 粗细，headR = 头的半径 */
function human(b: Rigged, s: Skin, bulk = 1, headR = 0.23): void {
  b.on('hips', C(0.42 * bulk, 0.22, 0.28 * bulk, s.hips, 0, 0.96, 0, 0.02));
  b.on('spine', C(0.4 * bulk, 0.2, 0.27 * bulk, s.torso, 0, 1.13, 0));
  b.on('upper_chest', C(0.54 * bulk, 0.34, 0.32 * bulk, s.torso, 0, 1.33, 0, 0.03));
  b.on('head', BALL(headR, s.head, 0, 1.52 + headR * 0.95, 0.01));
  for (const side of ['l', 'r'] as const) {
    const k = side === 'l' ? 1 : -1;
    b.on(`upperarm_${side}`, C(0.32, 0.17 * bulk, 0.17 * bulk, s.arm, k * 0.325, 1.43, 0, 0.02));
    b.on(`lowerarm_${side}`, C(0.28, 0.15 * bulk, 0.15 * bulk, s.forearm, k * 0.59, 1.43, 0));
    b.on(`hand_${side}`, C(0.16, 0.16 * bulk, 0.16 * bulk, s.hand, k * 0.79, 1.43, 0, 0.02));
    b.on(`thigh_${side}`, C(0.2 * bulk, 0.47, 0.21 * bulk, s.thigh, k * 0.105 * bulk, 0.715, 0));
    b.on(`calf_${side}`, C(0.18 * bulk, 0.45, 0.19 * bulk, s.shin, k * 0.105 * bulk, 0.29, 0));
    b.on(`foot_${side}`, C(0.19 * bulk, 0.11, 0.33, s.foot, k * 0.105 * bulk, 0.055, 0.06));
  }
}

const plain = (body: Vec3, legs: Vec3, head: Vec3): Skin => ({ torso: body, hips: legs, arm: body, forearm: body, hand: head, thigh: legs, shin: legs, foot: dim(legs, 0.6), head });
const allOf = (col: Vec3): Skin => ({ torso: col, hips: col, arm: col, forearm: col, hand: col, thigh: col, shin: col, foot: dim(col, 0.75), head: col });

/** 兵器头上的词条：锯刃的紫牙、雷霆的蓝光 */
function edge(g: Geo, o: TroopLook, tip: number, teeth: boolean): Geo {
  if (o.obsidian && teeth) for (let i = 0; i < 3; i++) g.add(glow(C(0.07, 0.06, 0.08, COL.purple, 0.07, tip - 0.5 + i * 0.18, 0)));
  if (o.thunder) g.add(glow(BALL(0.09, COL.azure, 0, tip + 0.08, 0)));
  return g;
}
function spear(o: TroopLook, tip: number, butt = -0.45): Geo {
  const steel = o.obsidian ? COL.obsidian : COL.steel;
  const g = C(0.045, tip - butt, 0.045, COL.woodDark, 0, (tip + butt) / 2, 0);
  g.add(lathe([[0.075, 0], [0, 0.3]], 4, { col: c3(steel) }).translate(0, tip, 0));
  return edge(g, o, tip + 0.2, true);
}
function club(o: TroopLook): Geo {
  const g = C(0.05, 0.5, 0.05, COL.woodDark, 0, 0.1, 0);
  g.add(C(0.17, 0.62, 0.06, o.obsidian ? COL.obsidian : COL.wood, 0, 0.62, 0, 0.015));
  if (!o.obsidian) for (let i = 0; i < 3; i++) for (const s of [-1, 1]) g.add(C(0.04, 0.1, 0.07, COL.black, s * 0.09, 0.42 + i * 0.2, 0));
  return edge(g, o, 0.93, true);
}
/** 戈 / 戟：长杆，头上一横一尖。thick = 粗一号的（巨像） */
function halberd(o: TroopLook, tip: number, butt = -0.35, thick = 1): Geo {
  const steel = o.obsidian ? COL.obsidian : COL.steel;
  const g = C(0.05 * thick, tip - butt, 0.05 * thick, COL.woodDark, 0, (tip + butt) / 2, 0);
  g.add(C(0.3 * thick, 0.22 * thick, 0.035 * thick, steel, 0.13 * thick, tip - 0.2 * thick, 0, 0.01));
  g.add(lathe([[0.065 * thick, 0], [0, 0.26 * thick]], 4, { col: c3(steel) }).translate(0, tip, 0));
  return edge(g, o, tip + 0.16 * thick, true);
}
function bow(o: TroopLook): Geo {
  const g = C(0.05, 0.36, 0.05, COL.woodDark, 0, 0, 0);
  g.add(C(0.045, 0.46, 0.045, COL.wood, 0, 0, 0).rotZ(0.32).translate(-0.07, 0.38, 0));
  g.add(C(0.045, 0.46, 0.045, COL.wood, 0, 0, 0).rotZ(-0.32).translate(-0.07, -0.38, 0));
  g.add(C(0.014, 1.16, 0.014, COL.white, -0.145, 0, 0));
  if (o.thunder) g.add(glow(BALL(0.07, COL.azure, 0.03, 0.2, 0)));
  if (o.obsidian) g.add(glow(C(0.06, 0.06, 0.06, COL.purple, 0.03, -0.2, 0)));
  return g;
}
/** 盾：face 盾面、rim 边（敌我的颜色）、shape 圆 / 高 / 方。盾面朝 −Z */
function shield(shape: 'round' | 'tall' | 'rect', r: number, face: Vec3, rim: Vec3, boss: Vec3): Geo {
  const g = new Geo();
  if (shape === 'round') {
    g.add(DISC(r, 0.05, rim).translate(0, 0, -0.05));
    g.add(DISC(r * 0.82, 0.03, face).translate(0, 0, -0.085));
    g.add(DISC(r * 0.3, 0.04, boss, 8).translate(0, 0, -0.12));
  } else {
    const w = r * 1.05, h = shape === 'tall' ? r * 2.3 : r * 2;
    g.add(C(w, h, 0.05, rim, 0, 0, -0.05, 0.01));
    if (shape === 'tall') g.add(DISC(w / 2, 0.05, rim).translate(0, h / 2, -0.05));
    g.add(C(w * 0.78, h * 0.86, 0.03, face, 0, 0, -0.085));
    g.add(C(w * 0.3, w * 0.3, 0.04, boss, 0, 0.05, -0.115));
  }
  return g;
}

/** 披在身上的：重甲的肩板和胸板、神格阶的金饰、背上的小旗、裹着绷带的金带和眼睛 */
function dress(b: Rigged, o: TroopLook, bulk = 1, headTop = 1.93, flag = true): void {
  if (o.bronze && o.wear < 1) {
    for (const side of ['l', 'r'] as const) b.on(`upperarm_${side}`, C(0.24, 0.1, 0.24 * bulk, COL.bronze, (side === 'l' ? 1 : -1) * 0.27, 1.52, 0, 0.02));
    b.on('upper_chest', C(0.34 * bulk, 0.26, 0.05, COL.bronze, 0, 1.33, 0.17 * bulk));
  }
  if (o.tier >= 2) b.on('head', C(0.3, 0.05, 0.3, COL.gold, 0, headTop - 0.02, 0.01));
  if (o.tier >= 3) b.on('head', glow(BALL(0.06, PAL[o.owner].glow, 0, headTop + 0.14, 0)));
  if (o.mummy) {
    b.on('spine', C(0.42 * bulk, 0.05, 0.29 * bulk, COL.gold, 0, 1.08, 0));
    b.on('upper_chest', C(0.52 * bulk, 0.05, 0.33 * bulk, COL.gold, 0, 1.4, 0));
    b.on('head', glow(C(0.2, 0.045, 0.04, COL.gold, 0, 1.74, 0.2)));
  }
  if (flag) {
    // 背上一面小旗：敌我一眼分得开（带伤的旗只剩半截）
    const col = SIDE_FLAG[o.ally ? 0 : 1];
    b.on('upper_chest', C(0.035, 0.86, 0.035, COL.black, -0.12, 1.78, -0.2 * bulk));
    b.on('upper_chest', C(0.06, o.wear >= 2 ? 0.14 : 0.26, o.wear >= 2 ? 0.2 : 0.36, col, -0.12, 2.06, -0.2 * bulk - (o.wear >= 2 ? 0.1 : 0.18)));
  }
  if (o.wear >= 2) {
    // 带伤：胸口、大腿上几道红
    b.on('upper_chest', C(0.22, 0.06, 0.02, COL.blood).rotZ(0.5).translate(0.08, 1.36, 0.165 * bulk));
    b.on('thigh_r', C(0.03, 0.14, 0.14, COL.blood, -0.21 * bulk, 0.72, 0.03));
  }
}

/** 步兵 / 弓手 / 近卫：跟着帝国换打扮 */
function lineBody(b: Rigged, o: TroopLook, guard: boolean): void {
  const p = PAL[o.owner];
  const rim = SIDE_FLAG[o.ally ? 0 : 1];
  const wrap = o.mummy;
  const helm = o.wear < 1;
  // 掉了头盔 / 头巾 / 羽冠的：露出头发（不然是一片光头）
  if (!helm && o.owner !== 'qin') {
    const hair = o.owner === 'greece' ? COL.fur : COL.black;
    b.on('head', C(0.42, 0.12, 0.42, hair, 0, 1.88, -0.02, 0.03));
    b.on('head', C(0.42, 0.22, 0.1, hair, 0, 1.76, -0.19));
  }
  if (o.owner === 'egypt') {
    // 光膀子、白裙、蓝金的头巾；近战一杆矛一面高盾
    human(b, wrap ? allOf(COL.linen) : plain(COL.skin, COL.skin, COL.skin));
    b.on('hips', C(0.47, 0.3, 0.34, COL.linen, 0, 0.9, 0, 0.02));
    b.on('upper_chest', C(0.44, 0.07, 0.33, COL.gold, 0, 1.47, 0));
    if (helm) {
      b.on('head', C(0.44, 0.1, 0.44, p.cloth, 0, 1.87, -0.01));
      b.on('head', C(0.44, 0.42, 0.08, p.cloth, 0, 1.66, -0.2));
      for (const s of [-1, 1]) b.on('head', C(0.07, 0.46, 0.26, p.cloth, s * 0.215, 1.62, -0.04));
      b.on('head', C(0.44, 0.05, 0.05, COL.gold, 0, 1.82, 0.2));
    }
    if (!o.ranged) {
      b.hold('r', spear(o, 1.3));
      if (o.wear < 2) b.hold('l', shield('tall', 0.36, guard ? COL.gold : p.cloth2, rim, guard ? p.cloth : COL.gold));
    }
  } else if (o.owner === 'aztec') {
    // 赤膊、翡翠腰布、一大把羽毛的头冠；近战一把镶黑曜石的木剑、一面圆盾
    human(b, wrap ? allOf(COL.linen) : plain(COL.skin, COL.skin, COL.skin));
    b.on('hips', C(0.46, 0.2, 0.32, p.cloth, 0, 0.95, 0));
    b.on('hips', C(0.18, 0.34, 0.04, p.cloth, 0, 0.78, 0.17));
    if (helm) {
      b.on('head', C(0.42, 0.07, 0.42, guard ? COL.gold : p.cloth2, 0, 1.84, 0));
      for (let i = -2; i <= 2; i++) b.on('head', C(0.07, 0.42, 0.03, i % 2 ? p.cloth2 : guard ? COL.gold : p.cloth, 0, 0.21, 0).rotZ(-i * 0.3).translate(0, 1.86, -0.12));
    }
    if (!o.ranged) {
      b.hold('r', club(o));
      if (o.wear < 2) b.hold('l', shield('round', 0.3, p.cloth2, rim, COL.gold));
    }
  } else if (o.owner === 'qin') {
    // 玄甲、红领巾、头顶发髻；近战两手一杆戈
    human(b, wrap ? allOf(COL.linen) : plain(p.roof, p.roof, COL.skinPale));
    b.on('hips', C(0.5, 0.26, 0.35, p.roof, 0, 0.9, 0, 0.02));
    if (o.wear < 1) for (let i = 0; i < 3; i++) b.on(i < 1 ? 'spine' : 'upper_chest', C(0.52, 0.035, 0.33, COL.stoneDark, 0, 1.13 + i * 0.11, 0));
    b.on('upper_chest', C(0.36, 0.08, 0.34, p.cloth, 0, 1.5, 0));
    b.on('head', C(0.4, 0.07, 0.4, COL.black, 0, 1.9, -0.02));
    if (helm) b.on('head', C(0.13, 0.14, 0.13, COL.black, 0, 1.98, -0.04));
    if (!o.ranged) b.hold('r', halberd(o, 1.45));
  } else {
    // 青铜胸甲、白裙、带冠的头盔；近战一面圆盾一杆短矛
    human(b, wrap ? allOf(COL.linen) : plain(COL.bronze, COL.skinPale, COL.skinPale));
    b.on('hips', C(0.47, 0.26, 0.34, COL.white, 0, 0.92, 0, 0.02));
    if (helm) {
      b.on('head', C(0.43, 0.2, 0.44, p.metal, 0, 1.82, -0.01, 0.03));
      b.on('head', C(0.07, 0.2, 0.5, guard ? p.cloth2 : p.cloth, 0, 2.0, -0.03));
    }
    if (!o.ranged) {
      b.hold('r', spear(o, 1.05, -0.4));
      if (o.wear < 2) b.hold('l', shield('round', 0.33, p.cloth, rim, COL.white));
    }
  }
  if (o.ranged) b.hold('l', bow(o));
  if (guard) b.on('upper_chest', C(0.46, 0.74, 0.04, o.owner === 'qin' ? COL.gold : p.cloth2, 0, 1.12, -0.19));
  dress(b, o);
}

/** 一个人形的兵（骨架空间） */
export function troopMesh(o: TroopLook, name: string): MeshData {
  const b = new Rigged();
  const rim = SIDE_FLAG[o.ally ? 0 : 1];
  switch (o.kind) {
    case 'terracotta': {
      // 兵马俑：陶灰的身子、层层的甲片、红领巾、一面长方盾一杆戟
      human(b, o.mummy ? allOf(COL.linen) : plain(COL.stoneDark, COL.stoneDark, COL.stone), 1.06);
      b.on('hips', C(0.52, 0.26, 0.36, COL.stoneDark, 0, 0.9, 0, 0.02));
      if (o.wear < 1) for (let i = 0; i < 4; i++) b.on(i < 2 ? 'spine' : 'upper_chest', C(0.55, 0.04, 0.35, COL.black, 0, 1.08 + i * 0.1, 0));
      b.on('upper_chest', C(0.38, 0.08, 0.35, PAL.qin.cloth, 0, 1.5, 0));
      b.on('head', C(0.14, 0.13, 0.14, COL.stoneDark, 0, 1.94, -0.04));
      b.hold('r', halberd(o, 1.2, -0.3));
      if (o.wear < 2) b.hold('l', shield('rect', 0.4, PAL.qin.roof, rim, PAL.qin.cloth));
      dress(b, o, 1.06);
      break;
    }
    case 'jaguar': {
      // 豹武士：一身黄底黑斑的豹皮、豹头的兜帽
      human(b, o.mummy ? allOf(COL.linen) : allOf(COL.spot), 0.96);
      for (const [j, x, y, z] of [['upper_chest', 0.14, 1.36, 0.16], ['upper_chest', -0.12, 1.26, 0.16], ['upper_chest', 0.05, 1.38, -0.16], ['spine', -0.1, 1.12, 0.14], ['thigh_l', 0.1, 0.78, 0.09], ['thigh_r', -0.1, 0.66, 0.09], ['upperarm_l', 0.33, 1.5, 0.02], ['upperarm_r', -0.33, 1.5, 0.02]] as const) b.on(j, BALL(0.05, COL.black, x, y, z, 0.8));
      if (o.wear < 1) {
        for (const s of [-1, 1]) b.on('head', CONE(0.07, 0.14, COL.spot, s * 0.13, 1.86, 0, 4));
        b.on('head', C(0.3, 0.08, 0.14, COL.white, 0, 1.6, 0.17));
      }
      b.on('hips', C(0.06, 0.06, 0.42, COL.spot).rotX(0.5).translate(0, 0.86, -0.3));
      b.hold('r', club(o));
      dress(b, o, 0.96);
      break;
    }
    case 'hoplite': {
      // 重盾：红披风、一面大金盾、带高冠的头盔、一杆长矛
      human(b, o.mummy ? allOf(COL.linen) : plain(COL.bronze, COL.skinPale, COL.skinPale), 1.08);
      b.on('hips', C(0.5, 0.26, 0.36, COL.white, 0, 0.92, 0, 0.02));
      b.on('upper_chest', C(0.5, 0.78, 0.045, PAL.greece.cloth2, 0, 1.1, -0.2));
      if (o.wear < 1) {
        b.on('head', C(0.45, 0.3, 0.46, COL.gold, 0, 1.78, -0.01, 0.03));
        b.on('head', C(0.08, 0.3, 0.56, PAL.greece.cloth2, 0, 2.06, -0.04));
      } else {
        b.on('head', C(0.42, 0.12, 0.42, COL.fur, 0, 1.88, -0.02, 0.03));
        b.on('head', C(0.42, 0.22, 0.1, COL.fur, 0, 1.76, -0.19));
      }
      b.hold('r', spear(o, 1.6, -0.5));
      if (o.wear < 2) b.hold('l', shield('round', 0.48, COL.gold, rim, PAL.greece.cloth));
      dress(b, o, 1.08);
      break;
    }
    case 'anubis': {
      // 胡狼守卫：黑身子、长吻竖耳、金领金裙、两手一杆权杖
      human(b, allOf(COL.black), 0.94, 0.15);
      b.on('hips', C(0.46, 0.3, 0.33, COL.gold, 0, 0.9, 0, 0.02));
      b.on('upper_chest', C(0.52, 0.09, 0.34, COL.gold, 0, 1.47, 0));
      b.on('head', C(0.26, 0.26, 0.28, COL.black, 0, 1.7, 0, 0.03));
      b.on('head', C(0.14, 0.12, 0.3, COL.black, 0, 1.66, 0.26));
      for (const s of [-1, 1]) b.on('head', CONE(0.06, 0.26, COL.black, s * 0.09, 1.82, -0.04, 4));
      b.on('head', glow(C(0.2, 0.04, 0.04, COL.gold, 0, 1.75, 0.14)));
      b.hold('r', halberd({ ...o }, 1.5, -0.35, 1.1));
      dress(b, { ...o, mummy: false }, 0.94, 2.0);
      break;
    }
    case 'colossus': {
      // 青铜巨像：方头方脑的铜人，两手一杆大戟
      const m = o.mummy ? COL.linen : PAL.qin.metal;
      const dk = dim(m, 0.7);
      human(b, { torso: m, hips: dk, arm: m, forearm: dk, hand: dk, thigh: dk, shin: dk, foot: dim(m, 0.5), head: m }, 1.5, 0.12);
      b.on('head', C(0.36, 0.32, 0.36, m, 0, 1.72, 0, 0.03));
      if (o.wear < 1) b.on('head', C(0.46, 0.09, 0.48, PAL.qin.roof, 0, 1.92, 0));
      for (const side of ['l', 'r'] as const) b.on(`upperarm_${side}`, C(0.3, 0.26, 0.3, o.bronze ? COL.bronze : m, (side === 'l' ? 1 : -1) * 0.3, 1.47, 0, 0.03));
      b.on('upper_chest', C(0.3, 0.44, 0.04, PAL.qin.cloth, 0, 1.24, 0.25));
      b.on('head', glow(C(0.22, 0.05, 0.04, PAL.qin.glow, 0, 1.75, 0.19)));
      b.hold('r', halberd(o, 1.3, -0.36, 1.5));
      if (o.tier >= 2) b.on('upper_chest', C(0.78, 0.05, 0.5, COL.gold, 0, 1.52, 0));
      // 掉了甲：胸口一道裂；带伤：腰上再一道
      if (o.wear >= 1) b.on('upper_chest', C(0.3, 0.07, 0.03, COL.black).rotZ(-0.6).translate(-0.2, 1.36, 0.25));
      if (o.wear >= 2) b.on('spine', C(0.34, 0.06, 0.03, COL.black).rotZ(0.4).translate(0.12, 1.12, 0.215));
      dress(b, { ...o, bronze: false, tier: 1, mummy: false, wear: 0 }, 1.5, 2.0);
      break;
    }
    default:
      lineBody(b, o, o.kind === 'guard');
  }
  return b.build(name);
}

function setOf(o: TroopLook): SetName {
  if (o.kind === 'colossus') return 'heavy';
  if (o.kind === 'anubis') return 'pole';
  if (o.kind === 'jaguar') return 'jaguar';
  if (o.kind === 'hoplite') return 'spear';
  if (o.kind === 'terracotta') return 'club';
  if (o.ranged) return 'bow';
  return o.owner === 'qin' ? 'pole' : o.owner === 'aztec' ? 'club' : 'spear';
}

export const troopKey = unitKey;

// ───────────────────────── 上场 ─────────────────────────

/** 人形的兵的网格、动作表和实例 */
export class Troops {
  private readonly meshes = new Map<string, Mesh>();
  private readonly sets = new Map<SetName, AnimSet>();
  private readonly holderMesh: Mesh;
  /** 建了多少档姿势（读数） */
  poses = 0;

  constructor(private readonly r: Renderer, private readonly mats: Material[]) {
    // 持有关节矩阵的实例要一个蒙皮网格：一个看不见的小三角
    const g = new Rigged().on('root', new Geo().tri([0, 0, 0], [0.01, 0, 0], [0, 0.01, 0], [1, 1, 1]));
    this.holderMesh = r.createMesh(g.build('troop-holder'), mats);
  }

  has(o: TroopLook): boolean {
    return this.meshes.has(troopKey(o)) && this.sets.has(setOf(o));
  }

  /** 这种打扮的兵的网格和它那套动作：没有就现搭 */
  warm(o: TroopLook): Mesh {
    const key = troopKey(o);
    let m = this.meshes.get(key);
    if (m === undefined) {
      m = this.r.createMesh(troopMesh(o, `troop|${key}`), this.mats);
      this.meshes.set(key, m);
    }
    this.setFor(o);
    return m;
  }

  private setFor(o: TroopLook): AnimSet {
    const name = setOf(o);
    let set = this.sets.get(name);
    if (set === undefined) {
      const src = sources(name);
      const pose = createPose(SK), other = createPose(SK);
      const world = new Float32Array(JOINTS * 16), palette = new Float32Array(JOINTS * 16);
      const table = (s: Source): Table => {
        const holders: SkinnedInstance[] = [];
        for (let i = 0; i < s.steps; i++) {
          // 循环的片段把一圈匀成 steps 档；不循环的头尾都要有
          const t = s.clip.loop ? (s.clip.duration * i) / s.steps : (s.clip.duration * i) / (s.steps - 1);
          sampleClip(SK, s.clip, t, pose);
          if (s.mask !== undefined && s.from !== undefined) {
            sampleClip(SK, s.from, s.at ?? 0, other);
            blendPoses(pose, other, 1, pose, s.mask);
          }
          computeWorldMatrices(SK, pose, world);
          computeSkinPalette(SK, world, palette);
          const h = this.r.addSkinned(this.holderMesh, { jointCount: JOINTS, castShadow: false });
          h.visible = false;
          h.setPalette(palette);
          holders.push(h);
          this.poses++;
        }
        return { duration: s.clip.duration, loop: s.clip.loop, hit: marker(s.clip, 'hit', s.clip.duration * 0.4), holders };
      };
      set = { idle: table(src.idle), run: table(src.run), attack: table(src.attack), attack2: table(src.attack2), death: table(src.death), rise: table(src.rise) };
      this.sets.set(name, set);
    }
    return set;
  }

  /** 上场一个兵（先摆成站着的第一档） */
  spawn(o: TroopLook): SkinnedInstance {
    const mesh = this.warm(o);
    const set = this.setFor(o);
    const col = SIDE_OUTLINE[o.ally ? 0 : 1];
    return this.r.addSkinned(mesh, { sharePaletteWith: set.idle.holders[0]!, castShadow: true, outline: 'hull', outlineColor: [col[0], col[1], col[2]], outlineWidth: OUTLINE_W, rim: false });
  }

  /** 片段多长、出手那一下在第几秒 */
  timing(o: TroopLook, anim: AnimName): { duration: number; hit: number } {
    const t = this.setFor(o)[anim];
    return { duration: t.duration, hit: t.hit };
  }

  /** 把这个兵摆到某个片段的第 time 秒（循环的自己折回，不循环的夹在头尾） */
  pose(inst: SkinnedInstance, o: TroopLook, anim: AnimName, time: number): void {
    const t = this.setFor(o)[anim];
    const n = t.holders.length;
    let i: number;
    if (t.loop) {
      const f = time / t.duration;
      i = Math.round((f - Math.floor(f)) * n) % n;
    } else i = Math.max(0, Math.min(n - 1, Math.round((time / t.duration) * (n - 1))));
    inst.usePalette(t.holders[i]!);
  }

  /** 跑一个循环走多少（战场上的米数）：scale = 这个兵的实例缩放 */
  static stride(scale: number): number {
    return STRIDE * scale;
  }
  static runSeconds(): number {
    return 0.6;
  }
}

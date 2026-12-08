// 沙盘：整块地是一块摆在暗色桌面上的厚板——切边露着地层，外面一圈木框。
// 自己的六边形城区嵌在板的近端，三条行军大道从城门伸向板远端的三座敌城；三条战场是平的（y = 0，内核和兵都按平地算），
// 起伏、河、海湾、树和山都在战场之外。每条大道通向的那一头是对手帝国的地貌和配色，近处是自己帝国的。
//
// 这里只有"地是什么样"：高度和颜色各是一个 (x, z) 的函数，网格照着它铺。不读内核的状态，也不知道兵在哪。
// 两条要守的线（有测试）：① 战场条带和三座城脚下高度恒为 0；② 镜头和兵之间的地不能挡兵——
// 离战场条带 d 米处的地面不高过 cap(d)（4 米内不到半米），那上面的树和石头另有一条更松的线（见 propRoom）。
import { hexToLinear } from '@dream/engine';
import type { Instance, Material, Renderer } from '@dream/engine';
import { Geo, MAT_GLOW, blob, box, buildMesh, crag, cyl, fbm3, lathe, noise3, quadOut, rock, triOut } from '@dream/procgen';
import type { Col, Rng, V3 } from '@dream/procgen';
import type { Empire } from '@hex/kernel';
import { COL, PAL } from './theme';

/** 战场和城的摆法（scene.ts 的那几个常量）：战场从离城心 r0 处开始、长 len、半宽 half；三座敌城在 rivalDeg 方向、离城心 rivalDist */
export interface LandLayout {
  r0: number;
  len: number;
  half: number;
  rivalDeg: readonly number[];
  rivalDist: number;
}

/** 板的轮廓（俯视，[x, z]；z 负 = 画面上方 = 敌城那一头）。凸多边形 */
export const BOARD: readonly (readonly [number, number])[] = [
  [-9, 7.4], [9, 7.4], [17.5, 1.5], [41, -24], [41, -45], [31, -56], [-31, -56], [-41, -45], [-41, -24], [-17.5, 1.5],
];
/** 板有多厚、水面多高、桌面在哪 */
export const SLAB = 2.3;
export const WATER_Y = -0.2;
const TABLE_Y = -SLAB - 0.3;
/** 城区的石沿在多远（自己的城和敌城一样大） */
export const KERB_R = 6.05;
/** 敌城垫高多少：只是脚踝高的一个矮台——对手的兵从兵营走到大道口是贴着 y = 0 走的，台再高就把它们埋了 */
export const PLINTH = 0.12;
const SEED = 7741;
const VOLCANO_R = 4.3, VOLCANO_H = 3.4;
const STEP = 0.5;

const lin = (h: string): Col => {
  const c = hexToLinear(h);
  return [c[0], c[1], c[2]];
};
const mixc = (a: Col, b: Col, t: number): Col => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mulc = (a: Col, k: number): Col => [a[0] * k, a[1] * k, a[2] * k];
const sat = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const ss = (e0: number, e1: number, x: number): number => {
  const t = sat((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const grey = (c: Col, k: number): Col => {
  const l = c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15;
  return [c[0] + (l - c[0]) * k, c[1] + (l - c[1]) * k, c[2] + (l - c[2]) * k];
};

/** 一种地貌的一套颜色 */
interface Biome {
  ground: Col;
  alt: Col;
  rock: Col;
  rockTop: Col;
  /** 大道 */
  road: Col;
  /** 战场上的地（比周围平、淡，兵才跳得出来） */
  field: Col;
  /** 水边 */
  lush: Col;
  /** 起伏的幅度（乘在 cap 上）和粗细 */
  amp: number;
  freq: number;
}
const BIOME: Readonly<Record<Empire, Biome>> = {
  // 沙丘和河谷
  egypt: { ground: lin('#D6BC7C'), alt: lin('#C4A461'), rock: lin('#A9855A'), rockTop: lin('#E2D1A2'), road: lin('#E6D8B0'), field: lin('#CDB682'), lush: lin('#7E9F4B'), amp: 0.62, freq: 0.075 },
  // 密林和火山
  aztec: { ground: lin('#40703F'), alt: lin('#2E5A36'), rock: lin('#4A4644'), rockTop: lin('#6A6660'), road: lin('#9A8A66'), field: lin('#63834E'), lush: lin('#2F7A3E'), amp: 0.9, freq: 0.14 },
  // 黄土和矿山
  qin: { ground: lin('#93A070'), alt: lin('#B79B62'), rock: lin('#8C7A5C'), rockTop: lin('#B9A77C'), road: lin('#B7A47A'), field: lin('#9CA67C'), lush: lin('#5E8F55'), amp: 0.95, freq: 0.11 },
  // 白石和橄榄丘陵
  greece: { ground: lin('#A6C295'), alt: lin('#C3CB98'), rock: lin('#CFCABB'), rockTop: lin('#EFECE4'), road: lin('#DCD2B4'), field: lin('#B6C8A0'), lush: lin('#7FA36A'), amp: 0.8, freq: 0.12 },
};

/** 确定性的随机源（引擎造石头的原语要这四个方法） */
function rngOf(seed: number): Rng & { next(): number } {
  let s = seed >>> 0;
  const next = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return {
    next,
    u32: () => Math.floor(next() * 4294967296),
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => a + Math.floor(next() * (b - a + 1)),
    chance: (p) => next() < p,
  };
}

/** 一张沙盘的地形：高度、颜色、哪儿是战场。纯函数，不碰显卡（测试直接用它） */
export class Terrain {
  readonly dirs: readonly (readonly [number, number])[];
  readonly cities: readonly (readonly [number, number])[];
  private readonly bio: readonly Biome[];
  /** 河：沿第二、三条大道之间的那条缝，从板的远端流到缝收窄的地方 */
  private readonly riverU: readonly [number, number];

  constructor(readonly lay: LandLayout, readonly player: Empire, readonly rivals: readonly Empire[]) {
    this.dirs = lay.rivalDeg.map((d) => [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)] as const);
    this.cities = this.dirs.map(([dx, dz]) => [dx * lay.rivalDist, dz * lay.rivalDist] as const);
    this.bio = [BIOME[player], ...lay.rivalDeg.map((_, k) => BIOME[rivals[k] ?? player])];
    const mid = (((lay.rivalDeg[1] ?? -90) + (lay.rivalDeg[2] ?? -52)) / 2) * (Math.PI / 180);
    this.riverU = [Math.cos(mid), Math.sin(mid)];
  }

  /** 世界 → 第 k 条战场的坐标（fx 沿进攻方向，fz 横向） */
  lane(k: number, x: number, z: number): [number, number] {
    const [dx, dz] = this.dirs[k]!;
    return [x * dx + z * dz - this.lay.r0, -x * dz + z * dx];
  }
  /** 在不在某一条战场条带里（留 margin 米的边） */
  inLane(x: number, z: number, margin = 0): boolean {
    for (let k = 0; k < this.dirs.length; k++) {
      const [fx, fz] = this.lane(k, x, z);
      if (fx >= -0.5 - margin && fx <= this.lay.len + 0.5 + margin && Math.abs(fz) <= this.lay.half + margin) return true;
    }
    return false;
  }
  /** 离三条战场（连路肩）有多远 */
  laneDist(x: number, z: number): number {
    let d = Infinity;
    for (let k = 0; k < this.dirs.length; k++) {
      const [fx, fz] = this.lane(k, x, z);
      const ax = Math.max(0, -0.5 - fx, fx - (this.lay.len + 0.5)), az = Math.max(0, Math.abs(fz) - (this.lay.half + 1.2));
      d = Math.min(d, Math.hypot(ax, az));
    }
    return d;
  }
  /** 离自己的城区有多远、离最近的一座敌城的台有多远 */
  homeDist(x: number, z: number): number {
    return Math.max(0, Math.hypot(x, z) - (KERB_R + 0.65));
  }
  cityDist(x: number, z: number): number {
    let d = Infinity;
    for (const [cx, cz] of this.cities) d = Math.min(d, Math.max(0, Math.hypot(x - cx, z - cz) - (KERB_R + 1.55)));
    return d;
  }
  /** 离"必须是平的"那些地方（三条战场连路肩、三座城的台、自己的城区）有多远 */
  flatDist(x: number, z: number): number {
    return Math.min(this.laneDist(x, z), this.homeDist(x, z), this.cityDist(x, z));
  }
  /** 这一点的地面最多多高：战场边上按 cap 走，城的台脚下可以起得陡一些，自己的城区周围要缓 */
  ceiling(x: number, z: number): number {
    return Math.min(Terrain.cap(this.laneDist(x, z)), 0.9 * this.cityDist(x, z), 0.3 * this.homeDist(x, z));
  }
  /** 离板的边有多远（板里为正） */
  edgeDist(x: number, z: number): number {
    let d = Infinity;
    for (let i = 0; i < BOARD.length; i++) {
      const a = BOARD[i]!, b = BOARD[(i + 1) % BOARD.length]!;
      const ex = b[0] - a[0], ez = b[1] - a[1], l = Math.hypot(ex, ez);
      // 轮廓是从近端左角起、先往右再绕到远端：里面在这个方向的左手边
      d = Math.min(d, ((x - a[0]) * ez - (z - a[1]) * ex) / l);
    }
    return d;
  }

  /** 四种地貌各占几成：[自己的, 对手 0, 对手 1, 对手 2] */
  weights(x: number, z: number): [number, number, number, number] {
    const r = Math.hypot(x, z);
    const home = 1 - ss(11, 23, r);
    const a = (Math.atan2(z, x) * 180) / Math.PI;
    const deg = this.lay.rivalDeg;
    const b01 = ((deg[0] ?? -128) + (deg[1] ?? -90)) / 2, b12 = ((deg[1] ?? -90) + (deg[2] ?? -52)) / 2;
    // 角度从 -180（西）到 0（东）：越过 b01 从对手 0 换到对手 1，越过 b12 换到对手 2。板南边那两角按最近的那条大道算
    const ang = a > 90 ? -180 : a > 0 ? 0 : a;
    const w1 = ss(b01 - 5, b01 + 5, ang) * (1 - ss(b12 - 5, b12 + 5, ang));
    const w2 = ss(b12 - 5, b12 + 5, ang);
    const w0 = 1 - ss(b01 - 5, b01 + 5, ang);
    const k = 1 - home;
    return [home, w0 * k, w1 * k, w2 * k];
  }

  /** 离战场 d 米处地面最多多高（镜头和兵之间的地不能挡兵） */
  static cap(d: number): number {
    return d < 4 ? 0.12 * d : Math.min(4.6, 0.48 + 0.62 * (d - 4));
  }

  /** 海湾：第三条大道的外侧（开战时镜头就在这一边，放水最不挡）。返回 [往海里走了多远（负的在岸上）, 这一段岸线算不算数 0–1] */
  private bay(x: number, z: number): [number, number] {
    const [fx, fz] = this.lane(2, x, z);
    const shore = this.lay.half + 4.4 + 1.3 * noise3(x * 0.21, 0, z * 0.21, SEED + 5);
    return [fz - shore, ss(this.lay.len + 1, this.lay.len - 5, fx)];
  }
  /** 河：> 0 = 在河道里（1 = 河心） */
  private river(x: number, z: number): number {
    const [ux, uz] = this.riverU;
    const t = x * ux + z * uz;
    if (t < 27) return 0;
    const lat = -x * uz + z * ux - 1.3 * Math.sin(t * 0.33);
    const w = t < 32 ? 1.9 : 0.95;
    return ss(w + 1.3, w, Math.abs(lat)) * ss(27, 28.5, t);
  }

  height(x: number, z: number): number {
    const d = this.flatDist(x, z);
    if (d <= 0) return this.berm(x, z);
    const w = this.weights(x, z);
    let amp = 0, freq = 0;
    for (let i = 0; i < 4; i++) { amp += w[i]! * this.bio[i]!.amp; freq += w[i]! * this.bio[i]!.freq; }
    const n = 0.5 + 0.5 * fbm3(x * freq, 3.1, z * freq, SEED, 3);
    // 沙丘是长条的脊，别的是鼓包
    const dune = 1 - Math.abs(fbm3(x * 0.06 + z * 0.03, 1.7, z * 0.085, SEED + 9, 2));
    let eg = 0, qn = 0;
    for (let i = 0; i < 4; i++) {
      if (this.bio[i] === BIOME.egypt) eg += w[i]!;
      if (this.bio[i] === BIOME.qin) qn += w[i]!;
    }
    const top = this.ceiling(x, z);
    let s = (0.22 + 0.78 * n) * (1 - eg) + (0.18 + 0.6 * dune * dune) * eg;
    // 自己城区周围压平一点：城区要从周围跳出来
    s *= 0.45 + 0.55 * (1 - w[0]);
    let h = top * Math.min(1, s * amp * 1.2);
    // 黄土是一层一层的台地
    if (qn > 0 && h > 0.3) {
      const t = h / 0.42, ft = Math.floor(t);
      h += (0.42 * (ft + ss(0.62, 1, t - ft)) - h) * qn;
    }
    // 火山：对手是阿兹特克的那座城背后鼓一座锥
    for (let k = 0; k < this.cities.length; k++) {
      if (this.bio[k + 1] !== BIOME.aztec) continue;
      const [vx, vz] = this.landmark(k);
      const r = Math.hypot(x - vx, z - vz);
      if (r < VOLCANO_R) h = Math.max(h, Math.min(top, VOLCANO_H * (1 - r / VOLCANO_R) - (r < 0.8 ? (0.8 - r) * 1.5 : 0)));
    }
    // 河和海湾：往下挖
    const rv = this.river(x, z) * ss(0.1, 0.8, d);
    if (rv > 0) h += (-0.5 - h) * rv;
    const [b, gate] = this.bay(x, z);
    if (gate > 0) {
      h *= 1 - gate * (1 - ss(-0.1, -2, b));
      if (b > 0) h += (-0.75 - h) * ss(0, 2.6, b) * gate;
    }
    return h;
  }

  /** 战场两侧的路肩：一道矮埂（别的战场里面、城区跟前不起） */
  private berm(x: number, z: number): number {
    if (Math.hypot(x, z) < KERB_R + 2.2) return 0;
    let h = 0;
    for (let k = 0; k < this.dirs.length; k++) {
      const [fx, fz] = this.lane(k, x, z);
      const a = Math.abs(fz) - this.lay.half;
      if (fx < 0.5 || fx > this.lay.len - 0.3 || a < 0.2 || a > 1.15) continue;
      h = Math.max(h, 0.2 * Math.sin(((a - 0.2) / 0.95) * Math.PI));
    }
    return h > 0 && !this.inLane(x, z, 0.15) ? h : 0;
  }

  /** 第 k 座敌城背后放地标的那一点 */
  landmark(k: number): [number, number] {
    const [dx, dz] = this.dirs[k]!;
    const r = this.lay.rivalDist + (k === 1 ? 11 : 12.5);
    return [dx * r, dz * r];
  }
  /** 这一点主要是哪种地貌（摆树用） */
  biomeAt(x: number, z: number): { empire: Empire; index: number } {
    const w = this.weights(x, z);
    let best = 0;
    for (let i = 1; i < 4; i++) if (w[i]! > w[best]!) best = i;
    return { empire: best === 0 ? this.player : this.rivals[best - 1] ?? this.player, index: best };
  }

  color(x: number, z: number, h: number, slope: number): Col {
    const w = this.weights(x, z);
    const pick = (f: (b: Biome) => Col): Col => {
      const out: Col = [0, 0, 0];
      for (let i = 0; i < 4; i++) {
        const c = f(this.bio[i]!);
        out[0] += c[0] * w[i]!; out[1] += c[1] * w[i]!; out[2] += c[2] * w[i]!;
      }
      return out;
    };
    const patch = ss(-0.25, 0.35, fbm3(x * 0.19, 9.3, z * 0.19, SEED + 3, 2));
    let c = mixc(pick((b) => b.ground), pick((b) => b.alt), patch);
    // 陡的、高的地方露石头
    const rocky = Math.max(ss(0.42, 0.85, slope), ss(1.7, 3.2, h) * 0.8);
    c = mixc(c, mixc(pick((b) => b.rock), pick((b) => b.rockTop), ss(2.2, 4, h)), rocky);
    // 水边：先一圈绿、再一圈沙、水下是深色的河床
    if (h < 0.5) {
      c = mixc(c, pick((b) => b.lush), ss(0.5, 0.12, h) * (this.river(x, z) > 0.02 ? 0.85 : 0.25));
      c = mixc(c, lin('#D9C79A'), ss(0.1, -0.12, h));
      c = mixc(c, lin('#3C5E66'), ss(WATER_Y - 0.02, WATER_Y - 0.4, h));
    }
    // 战场：整条是平整的浅色的地，中间一条大道；两头各是各的帝国的颜色
    let field = 0, road = 0, t = 0;
    for (let k = 0; k < this.dirs.length; k++) {
      const [fx, fz] = this.lane(k, x, z);
      const along = ss(-1.2, -0.3, fx) * ss(this.lay.len + 1.2, this.lay.len + 0.3, fx);
      const f = ss(this.lay.half + 0.7, this.lay.half - 0.1, Math.abs(fz)) * along;
      const rd = ss(1.75, 1.2, Math.abs(fz)) * ss(-3, -1.5, fx) * ss(this.lay.len + 7, this.lay.len + 5.5, fx);
      if (f > field) { field = f; t = ss(5, 23, fx); }
      road = Math.max(road, rd);
    }
    if (field > 0) {
      const wear = 0.5 + 0.5 * fbm3(x * 0.45, 2.2, z * 0.45, SEED + 11, 2);
      const fc = mixc(BIOME[this.player].field, pick((b) => b.field), t);
      c = mixc(c, mulc(fc, 0.8 + 0.1 * wear), field);
    }
    if (road > 0) {
      const rut = 0.5 + 0.5 * noise3(x * 1.3, 0.5, z * 1.3, SEED + 13);
      c = mixc(c, mulc(mixc(BIOME[this.player].road, pick((b) => b.road), t), 0.84 + 0.14 * rut), road * 0.9);
    }
    // 路肩的埂：颜色深一点，读得出战场的边
    if (field < 0.5 && h > 0.03 && h < 0.28 && this.flatDist(x, z) <= 0) c = mulc(c, 0.7);
    // 自己城区周围压灰一点
    const near = 1 - ss(KERB_R + 0.5, 11.5, Math.hypot(x, z));
    if (near > 0) c = mulc(grey(c, 0.3 * near), 1 - 0.1 * near);
    // 低处暗一点、高处亮一点（代替烘出来的遮蔽）
    return mulc(c, 0.93 + 0.1 * ss(0, 2.5, h) - 0.1 * ss(0, -0.6, h));
  }
}

// ───────────────────────── 网格 ─────────────────────────

/** 把凸多边形 poly 在板的轮廓里裁一遍（Sutherland–Hodgman） */
function clipToBoard(poly: [number, number][]): [number, number][] {
  let out = poly;
  for (let i = 0; i < BOARD.length && out.length > 0; i++) {
    const a = BOARD[i]!, b = BOARD[(i + 1) % BOARD.length]!;
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const side = (p: readonly [number, number]): number => (p[0] - a[0]) * ez - (p[1] - a[1]) * ex;
    const next: [number, number][] = [];
    for (let j = 0; j < out.length; j++) {
      const p = out[j]!, q = out[(j + 1) % out.length]!;
      const sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    out = next;
  }
  return out;
}

/** 板面：一张 STEP 米的网格，照着高度和颜色两个函数铺；城区的石沿里面留空（那儿盖着城区自己的台） */
export function topGeo(t: Terrain): Geo {
  const g = new Geo();
  const sg = g.smoothGroup();
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of BOARD) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const cache = new Map<string, { p: V3; c: Col }>();
  const vert = (x: number, z: number): { p: V3; c: Col } => {
    const key = `${Math.round(x * 1000)},${Math.round(z * 1000)}`;
    let v = cache.get(key);
    if (v === undefined) {
      const h = t.height(x, z);
      const e = 0.3;
      const slope = Math.hypot(t.height(x + e, z) - t.height(x - e, z), t.height(x, z + e) - t.height(x, z - e)) / (2 * e);
      v = { p: [x, h, z], c: t.color(x, z, h, slope) };
      cache.set(key, v);
    }
    return v;
  };
  const covered = (x: number, z: number): boolean => {
    if (Math.hypot(x, z) < KERB_R - 0.9) return true;
    for (const [cx, cz] of t.cities) if (Math.hypot(x - cx, z - cz) < KERB_R - 0.9) return true;
    return false;
  };
  const uv = (p: V3): [number, number] => [p[0] / 6.5, p[2] / 6.5];
  for (let x = Math.floor(x0 / STEP) * STEP; x < x1; x += STEP) {
    for (let z = Math.floor(z0 / STEP) * STEP; z < z1; z += STEP) {
      const cell: [number, number][] = [[x, z], [x, z + STEP], [x + STEP, z + STEP], [x + STEP, z]];
      if (cell.every(([px, pz]) => covered(px, pz))) continue;
      const inside = cell.every(([px, pz]) => t.edgeDist(px, pz) >= 0);
      const poly = inside ? cell : clipToBoard(cell);
      if (poly.length < 3) continue;
      const vs = poly.map(([px, pz]) => vert(px, pz));
      for (let i = 1; i + 1 < vs.length; i++) {
        // 正面朝上（x 右、z 下：从上往下看逆时针）
        const a = vs[0]!, b = vs[i]!, c = vs[i + 1]!;
        const up = (b.p[2] - a.p[2]) * (c.p[0] - a.p[0]) - (b.p[0] - a.p[0]) * (c.p[2] - a.p[2]) > 0;
        const [p, q] = up ? [b, c] : [c, b];
        g.tri(a.p, p.p, q.p, [a.c, p.c, q.c], { sg }, [uv(a.p), uv(p.p), uv(q.p)]);
      }
    }
  }
  return g;
}

const STRATA: readonly { to: number; col: Col }[] = [
  { to: -0.16, col: lin('#4A3B28') },
  { to: -0.62, col: lin('#7A5C3A') },
  { to: -1.2, col: lin('#A8875A') },
  { to: -1.72, col: lin('#7F7A70') },
  { to: -SLAB, col: lin('#55524C') },
];

/** 板的切边（露着地层）、外面的木框和四角的铜包角 */
export function sideGeo(t: Terrain): Geo {
  const g = new Geo();
  const wood = lin('#4A2F1B'), woodTop = lin('#6B4526'), brass = lin('#B58A3C');
  const frameTop = -SLAB + 0.62, fw = 0.95;
  for (let i = 0; i < BOARD.length; i++) {
    const a = BOARD[i]!, b = BOARD[(i + 1) % BOARD.length]!;
    const ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez);
    const out: V3 = [-ez / len, 0, ex / len];
    const n = Math.max(1, Math.round(len / STEP));
    for (let j = 0; j < n; j++) {
      const p = (k: number): [number, number] => [a[0] + (ex * (j + k)) / n, a[1] + (ez * (j + k)) / n];
      const [xa, za] = p(0), [xb, zb] = p(1);
      // 往里收一点点量高度：正好在边上量会量到板外
      const ha = t.height(xa - out[0] * 0.01, za - out[2] * 0.01), hb = t.height(xb - out[0] * 0.01, zb - out[2] * 0.01);
      let ya = Math.max(ha, WATER_Y), yb = Math.max(hb, WATER_Y);
      const band = (ta: number, tb: number, col: Col): void => {
        if (ta >= ya - 1e-4 && tb >= yb - 1e-4) return;
        const na = Math.min(ya, ta), nb = Math.min(yb, tb);
        quadOut(g, [xa, ya, za], [xb, yb, zb], [xb, nb, zb], [xa, na, za], out, col);
        ya = na; yb = nb;
      };
      // 水的断面
      if (ha < WATER_Y || hb < WATER_Y) band(Math.min(ha, WATER_Y), Math.min(hb, WATER_Y), lin('#2F7F99'));
      for (const s of STRATA) {
        const wob = (x: number, z: number): number => (s.to === -SLAB ? 0 : 0.09 * noise3(x * 0.35, s.to * 3, z * 0.35, SEED + 21));
        // 头一层跟着地面走（表土），底下几层是水平的
        const rel = s === STRATA[0];
        band(rel ? Math.min(ha, WATER_Y + 0.02) + s.to : s.to + wob(xa, za), rel ? Math.min(hb, WATER_Y + 0.02) + s.to : s.to + wob(xb, zb), mulc(s.col, 0.94 + 0.12 * noise3(xa * 0.8, s.to, za * 0.8, SEED + 23)));
      }
    }
    // 木框：贴着切边的一圈
    const A: V3 = [a[0], 0, a[1]], B: V3 = [b[0], 0, b[1]];
    const off = (p: V3, o: number, y: number): V3 => [p[0] + out[0] * o, y, p[2] + out[2] * o];
    quadOut(g, off(A, 0.02, frameTop), off(B, 0.02, frameTop), off(B, fw, frameTop), off(A, fw, frameTop), [0, 1, 0], woodTop);
    quadOut(g, off(A, fw, frameTop), off(B, fw, frameTop), off(B, fw + 0.12, TABLE_Y), off(A, fw + 0.12, TABLE_Y), out, wood);
    // 拐角：一块铜包角，顺手把相邻两段木框之间的缝盖上
    g.add(cyl({ r0: fw + 0.3, r1: fw + 0.22, h: frameTop - TABLE_Y + 0.07, sides: 10, col: mulc(brass, 0.7), colTop: brass, capTop: true }).translate(a[0], TABLE_Y, a[1]));
  }
  return g;
}

/** 桌面：板外面一大片暗色的木头 */
export function tableGeo(): Geo {
  const g = new Geo();
  const c0 = lin('#1C140E'), c1 = lin('#120D09');
  const R = 420, cz = -24;
  quadOut(g, [-R, TABLE_Y, cz + R], [R, TABLE_Y, cz + R], [R, TABLE_Y, cz - R], [-R, TABLE_Y, cz - R], [0, 1, 0], [c0, c0, c1, c1]);
  return g;
}

/** 水面：一整片平的，压在板面下面；板面挖到它以下的地方（河、海湾）才露出来 */
export function waterGeo(): Geo {
  const g = new Geo();
  const c = lin('#2A6C80');
  const pts = BOARD.map(([x, z]): V3 => [x * 0.999, WATER_Y, z * 0.999]);
  for (let i = 1; i + 1 < pts.length; i++) triOut(g, pts[0]!, pts[i]!, pts[i + 1]!, [0, 1, 0], c);
  return g;
}

// ───────────────────────── 摆件 ─────────────────────────

/** 离战场 d 米处的摆件（连脚下的地）最多多高：开战机位压得最低是 34°，镜头那一侧的东西高过这条线会挡住战场边上的兵 */
export function propRoom(d: number): number {
  return 0.5 * (d + 1.2);
}

function tree(kind: Empire, seed: number, hgt: number): Geo {
  const g = new Geo();
  const r = rngOf(seed);
  const trunk = lin('#6B4A2C');
  if (kind === 'egypt') {
    // 棕榈：细高的干，顶上一把叶子
    g.add(cyl({ r0: 0.07, r1: 0.05, h: hgt * 0.8, sides: 5, col: trunk, colTop: lin('#8A6A40') }).rotZ(r.range(-0.12, 0.12)));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 6.283 + r.range(-0.2, 0.2);
      g.add(cyl({ r0: 0.11, r1: 0, h: hgt * 0.5, sides: 3, col: lin('#4F8A3A'), colTop: lin('#7FA94A') }).scale(1, 1, 0.35).rotZ(-1.15 - r.range(0, 0.3)).rotY(a).translate(0, hgt * 0.8, 0));
    }
  } else if (kind === 'aztec') {
    // 阔叶：粗干，一大团深绿的冠
    g.add(cyl({ r0: 0.1, r1: 0.07, h: hgt * 0.45, sides: 5, col: trunk }));
    g.add(blob({ size: [hgt * 0.42, hgt * 0.36, hgt * 0.42], subdiv: 1, noise: 0.22, col: lin('#2C6A35'), seed }).translate(0, hgt * 0.68, 0));
    g.add(blob({ size: [hgt * 0.26, hgt * 0.22, hgt * 0.26], subdiv: 0, noise: 0.2, col: lin('#3B8040'), seed: seed + 1 }).translate(hgt * 0.2, hgt * 0.92, hgt * 0.05));
  } else if (kind === 'qin') {
    // 松：两三层往上收的塔
    g.add(cyl({ r0: 0.06, r1: 0.05, h: hgt * 0.3, sides: 5, col: trunk }));
    for (let i = 0; i < 3; i++) g.add(cyl({ r0: hgt * (0.3 - i * 0.07), r1: 0, h: hgt * 0.42, sides: 6, col: lin('#2F5E3A'), colTop: lin('#4E7F4A') }).translate(0, hgt * (0.22 + i * 0.24), 0));
  } else if (r.chance(0.4)) {
    // 柏：又细又高的一根
    g.add(cyl({ r0: hgt * 0.13, r1: 0, h: hgt, sides: 6, col: lin('#2E5A3C'), colTop: lin('#3F7048') }).translate(0, hgt * 0.06, 0));
    g.add(cyl({ r0: 0.05, r1: 0.05, h: hgt * 0.12, sides: 4, col: trunk }));
  } else {
    // 橄榄：矮干，灰绿的一团
    g.add(cyl({ r0: 0.08, r1: 0.06, h: hgt * 0.35, sides: 5, col: lin('#7A6A52') }).rotZ(r.range(-0.2, 0.2)));
    g.add(blob({ size: [hgt * 0.4, hgt * 0.28, hgt * 0.4], subdiv: 1, noise: 0.25, col: lin('#8FA07A'), seed }).translate(0, hgt * 0.55, 0));
  }
  return g;
}

function shrub(kind: Empire, seed: number, s: number): Geo {
  const col = kind === 'egypt' ? lin('#8E9A52') : kind === 'aztec' ? lin('#356F3A') : kind === 'qin' ? lin('#6F8A52') : lin('#8FA878');
  return blob({ size: [s, s * 0.62, s], subdiv: 0, noise: 0.25, col, seed }).translate(0, s * 0.32, 0);
}

/** 敌城背后的地标：金字塔、（火山在地形里，这里只放火口的那点光）、一段带敌楼的城墙、柱廊 */
function landmarkGeo(e: Empire, seed: number): Geo {
  const g = new Geo();
  const r = rngOf(seed);
  if (e === 'egypt') {
    for (const [x, z, s] of [[0, 0, 1], [-3.1, 1.2, 0.68], [2.9, 1.5, 0.52]] as const) {
      g.add(cyl({ r0: 2.5 * s, r1: 0.12 * s, h: 2.6 * s, sides: 4, col: lin('#D4B56A'), colTop: lin('#F0DFA6'), capTop: true }).rotY(Math.PI / 4).translate(x, 0, z));
      g.add(cyl({ r0: 0.2 * s, r1: 0, h: 0.3 * s, sides: 4, col: COL.gold }).rotY(Math.PI / 4).translate(x, 2.55 * s, z));
    }
  } else if (e === 'aztec') {
    g.add(cyl({ r0: 0.78, r1: 0.6, h: 0.1, sides: 9, col: COL.lava }).setMat(MAT_GLOW).translate(0, VOLCANO_H * (1 - 0.8 / VOLCANO_R) - 0.5, 0));
  } else if (e === 'qin') {
    const wall = lin('#8E8A80'), top = lin('#A9A59A');
    for (let i = -2; i <= 2; i++) {
      g.add(box([2.2, 0.9, 0.5], { col: wall, colTop: top, base: true }).translate(i * 2.2, 0, Math.abs(i) * 0.35));
      for (let k = -2; k <= 2; k++) g.add(box([0.24, 0.2, 0.52], { col: top, base: true }).translate(i * 2.2 + k * 0.44, 0.9, Math.abs(i) * 0.35));
    }
    for (const x of [-4.4, 0, 4.4]) {
      g.add(box([1.1, 1.7, 1.0], { col: wall, colTop: top, base: true }).translate(x, 0, Math.abs(x / 2.2) * 0.35));
      g.add(cyl({ r0: 1.0, r1: 0.1, h: 0.5, sides: 4, col: lin('#26272C') }).rotY(Math.PI / 4).translate(x, 1.7, Math.abs(x / 2.2) * 0.35));
    }
  } else {
    const marble = lin('#EFECE4');
    g.add(box([4.6, 0.3, 2.4], { col: lin('#D8D3C6'), colTop: marble, base: true }));
    for (let i = 0; i < 6; i++) for (const z of [-0.85, 0.85]) g.add(cyl({ r0: 0.16, r1: 0.14, h: 1.5, sides: 7, col: marble }).translate(-2 + i * 0.8, 0.3, z));
    g.add(box([4.6, 0.22, 2.4], { col: marble, base: true }).translate(0, 1.8, 0));
    g.add(cyl({ r0: 1.35, r1: 0.02, h: 0.7, sides: 4, col: lin('#C9654A') }).rotY(Math.PI / 4).scale(1.75, 1, 0.92).translate(0, 2.02, 0));
  }
  void r;
  return g;
}

/** 板面上的摆件：树、灌木、石头、战场边上的界石和战旗、敌城背后的地标 */
export function sceneryGeo(t: Terrain): Geo {
  const g = new Geo();
  const r = rngOf(SEED + 77);
  const lay = t.lay;
  // 树和灌木：抖过的格子上一格一格地问
  const cellSize = 1.5;
  for (let gx = -41; gx < 41; gx += cellSize) {
    for (let gz = -56; gz < 8; gz += cellSize) {
      const x = gx + r.range(0.15, cellSize - 0.15), z = gz + r.range(0.15, cellSize - 0.15);
      const roll = r.next(), sizeRoll = r.next(), yaw = r.range(0, 6.283), seed = r.int(1, 99999);
      if (t.edgeDist(x, z) < 0.9) continue;
      if (t.flatDist(x, z) < 0.9) continue;
      const d = t.laneDist(x, z);
      const h = t.height(x, z);
      if (h < WATER_Y + 0.12) continue;
      const { empire } = t.biomeAt(x, z);
      const dens = 0.5 + 0.5 * fbm3(x * 0.13, 4.4, z * 0.13, SEED + 31, 2);
      const lush = empire === 'aztec' ? 1 : empire === 'egypt' ? 0.34 : 0.62;
      // 火山锥上不长树
      let bare = false;
      for (let k = 0; k < t.cities.length; k++) {
        if (t.rivals[k] !== 'aztec') continue;
        const [vx, vz] = t.landmark(k);
        if (Math.hypot(x - vx, z - vz) < VOLCANO_R * 0.8) bare = true;
      }
      if (bare) continue;
      const room = propRoom(d) - h;
      if (d >= 3 && room > 1.0 && roll < 0.62 * lush * (0.35 + dens)) {
        // 自己城区跟前的树矮一点：别比房子还高
        const hgt = Math.min(room, (empire === 'egypt' ? 1.55 : empire === 'aztec' ? 1.5 : 1.35) * (0.75 + 0.5 * sizeRoll) * (0.55 + 0.45 * ss(8, 20, Math.hypot(x, z))));
        g.add(tree(empire, seed, hgt).rotY(yaw).translate(x, h - 0.03, z));
      } else if (roll > 0.8 - 0.1 * lush) {
        if (sizeRoll < 0.45) g.add(rock(rngOf(seed), { size: [0.2 + 0.2 * sizeRoll, 0.14 + 0.16 * sizeRoll, 0.18 + 0.2 * sizeRoll], subdiv: 1, cuts: 5, col: BIOME[empire].rock, colTop: BIOME[empire].rockTop }).rotY(yaw).translate(x, h + 0.05, z));
        else g.add(shrub(empire, seed, Math.min(0.42, 0.2 + 0.3 * (sizeRoll - 0.45))).translate(x, h - 0.02, z));
      }
    }
  }
  // 山里的岩柱：只放在离战场远、地也高的地方
  for (let i = 0; i < 90; i++) {
    const x = r.range(-40, 40), z = r.range(-55, 0), rad = r.range(0.45, 1.0), hh = r.range(0.7, 1.7), seed = r.int(1, 99999), yaw = r.range(0, 6.283);
    if (t.edgeDist(x, z) < 1.4) continue;
    const d = t.laneDist(x, z), h = t.height(x, z);
    if (d < 6.5 || t.flatDist(x, z) < 2 || h < 1.4 || h + hh > propRoom(d)) continue;
    const { empire } = t.biomeAt(x, z);
    if (empire === 'egypt') continue;
    g.add(crag(rngOf(seed), { radius: rad, height: hh, ledges: 1, col: BIOME[empire].rock, colTop: BIOME[empire].rockTop }).rotY(yaw).translate(x, h - 0.1, z));
  }
  // 战场里：零星的草团和碎石（都不到一拃高，兵从上面走过去），让地面有点东西、也好判断远近
  for (let k = 0; k < t.dirs.length; k++) {
    const [dx, dz] = t.dirs[k]!;
    for (let i = 0; i < 70; i++) {
      const fx = r.range(1, lay.len - 0.5), fz = r.range(-lay.half, lay.half), big = r.next(), seed = r.int(1, 99999);
      if (Math.abs(fz) < 2.1) continue;
      const x = dx * (lay.r0 + fx) - dz * fz, z = dz * (lay.r0 + fx) + dx * fz;
      if (Math.hypot(x, z) < KERB_R + 1.2) continue;
      const e = t.biomeAt(x, z).empire;
      if (big < 0.4) g.add(rock(rngOf(seed), { size: [0.1 + 0.08 * big, 0.05, 0.09 + 0.08 * big], subdiv: 1, cuts: 4, col: BIOME[e].rock, colTop: BIOME[e].rockTop }).translate(x, 0.02, z));
      else g.add(cyl({ r0: 0.1 + 0.1 * (big - 0.4), r1: 0.03, h: 0.07 + 0.06 * (big - 0.4), sides: 5, col: mulc(BIOME[e].lush, 0.85) }).translate(x, 0, z));
    }
    // 大道两边一溜压边的石条：路读得出是一条路
    for (const sgn of [-1, 1]) {
      for (let fx = -0.2; fx <= lay.len + 0.2; fx += 1.25) {
        const x = dx * (lay.r0 + fx) - dz * sgn * 1.66, z = dz * (lay.r0 + fx) + dx * sgn * 1.66;
        if (Math.hypot(x, z) < KERB_R + 0.5) continue;
        g.add(box([0.62, 0.05, 0.2], { col: mulc(BIOME[t.biomeAt(x, z).empire].rockTop, 0.9), base: true, noBottom: true }).rotY(-Math.atan2(dz, dx)).translate(x, 0, z));
      }
    }
  }
  // 战场两侧的界石，远端两角各一面对手的旗
  const stone = lin('#CFC8B4');
  for (let k = 0; k < t.dirs.length; k++) {
    const [dx, dz] = t.dirs[k]!;
    const at = (fx: number, fz: number): [number, number] => [dx * (lay.r0 + fx) - dz * fz, dz * (lay.r0 + fx) + dx * fz];
    for (const sgn of [-1, 1]) {
      for (let fx = 2; fx <= lay.len - 1; fx += 4) {
        const [x, z] = at(fx, sgn * (lay.half + 0.68));
        if (t.inLane(x, z, 0.3) || Math.hypot(x, z) < KERB_R + 2.4) continue;
        g.add(box([0.2, 0.3, 0.2], { col: mulc(stone, 0.8), colTop: stone, base: true, bevel: 0.03 }).rotY(-Math.atan2(dz, dx)).translate(x, t.height(x, z) - 0.02, z));
      }
      const [x, z] = at(lay.len + 0.4, sgn * (lay.half + 0.68));
      const cloth = PAL[t.rivals[k] ?? t.player].cloth;
      g.add(cyl({ r0: 0.045, r1: 0.035, h: 1.5, sides: 5, col: lin('#5E3E22') }).translate(x, 0, z));
      g.add(box([0.5, 0.34, 0.03], { col: [cloth[0], cloth[1], cloth[2]] }).rotY(-Math.atan2(dz, dx) + Math.PI / 2).translate(x - dx * 0.27, 1.28, z - dz * 0.27));
    }
    const [lx, lz] = t.landmark(k);
    const e = t.rivals[k] ?? t.player;
    g.add(landmarkGeo(e, SEED + k).rotY(-Math.atan2(dz, dx) - Math.PI / 2).translate(lx, e === 'aztec' ? 0 : t.height(lx, lz) - 0.05, lz));
  }
  return g;
}

/**
 * 城区脚下的台：一圈石沿围着的铺地（gates：大道从哪几个方向接进来，弧度，atan2(z, x)——朝着大道的那半圈不立墙）。
 * plinth > 0 = 垫高的台（敌城），外面多两级台阶。原点在台面中心。
 */
export function districtGeo(e: Empire, gates: readonly number[], plinth: number): Geo {
  const pal = PAL[e];
  const shore: Col = [pal.shore[0], pal.shore[1], pal.shore[2]];
  const wall: Col = mulc([pal.wall[0], pal.wall[1], pal.wall[2]], 0.82);
  const g = new Geo();
  const prof: [number, number][] = plinth > 0
    ? [[KERB_R + 1.5, -plinth - 0.03], [KERB_R + 1.5, -plinth * 0.5], [KERB_R + 0.85, -plinth * 0.5], [KERB_R + 0.85, 0], [0, 0]]
    : [[KERB_R + 0.55, -0.03], [KERB_R + 0.55, 0], [0, 0]];
  // 铺地：几圈深浅相间的环（中间那一片压在地块底下，看不见）
  const rings: [number, number][] = [[5.55, 0], [5.45, 0], [4.9, 0], [4.8, 0], [0, 0]];
  const pave = mulc(shore, plinth > 0 ? 0.92 : 0.82), line = mulc(shore, 0.6);
  prof.pop();
  const cols = [...prof.map((_, i) => (i === prof.length - 1 ? pave : mulc(shore, 0.7))), line, pave, line, pave, pave];
  g.add(lathe([...prof, ...rings], 48, { col: cols, capTop: false }));
  // 石沿：朝着大道的那半圈只是一溜贴地的石条（兵出营、列阵都从这儿过，不立挡路的东西）；背着大道的那一段才是矮墙，墙的两头各立一根柱子
  const n = 48;
  const facing = (a: number): boolean => gates.some((ga) => Math.cos(a - ga) > 0.1);
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    const open = facing(a);
    g.add(box([(KERB_R * Math.PI * 2) / n + 0.04, open ? 0.06 : 0.26, open ? 0.22 : 0.3], { col: open ? mulc(wall, 1.1) : wall, colTop: mulc(wall, 1.22), base: true, noBottom: true }).rotY(-a - Math.PI / 2).translate(Math.cos(a) * KERB_R, 0, Math.sin(a) * KERB_R));
    const next = ((i + 1.5) / n) * Math.PI * 2;
    if (open !== facing(next)) {
      const e2 = ((i + 1) / n) * Math.PI * 2;
      g.add(box([0.4, 0.72, 0.4], { col: wall, colTop: mulc(wall, 1.25), base: true, bevel: 0.04 }).rotY(-e2).translate(Math.cos(e2) * KERB_R, 0, Math.sin(e2) * KERB_R));
      g.add(cyl({ r0: 0.3, r1: 0.02, h: 0.26, sides: 4, col: [pal.roof[0], pal.roof[1], pal.roof[2]] }).rotY(Math.PI / 4 - e2).translate(Math.cos(e2) * KERB_R, 0.72, Math.sin(e2) * KERB_R));
    }
  }
  return g;
}

// ───────────────────────── 上显卡 ─────────────────────────

function detailPixels(img: ImageBitmap | undefined): { pixels: Uint8Array; size: number } {
  const size = 512;
  const cv = new OffscreenCanvas(size, size);
  const g = cv.getContext('2d')!;
  if (img !== undefined) g.drawImage(img, 0, 0, size, size);
  else {
    g.fillStyle = '#909090';
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '60,60,60' : '200,200,200'},${0.06 + Math.random() * 0.16})`;
      const s = 3 + Math.random() * 14;
      g.fillRect(Math.random() * size, Math.random() * size, s, s * (0.4 + Math.random()));
    }
  }
  const d = g.getImageData(0, 0, size, size);
  const px = new Uint8Array(d.data.buffer);
  // 只留明暗：去色，再把平均亮度拉到接近白（颜色全由顶点色给，这张图只添一点颗粒）
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i]! * 0.3 + px[i + 1]! * 0.55 + px[i + 2]! * 0.15;
  const mean = sum / (px.length / 4);
  for (let i = 0; i < px.length; i += 4) {
    const l = px[i]! * 0.3 + px[i + 1]! * 0.55 + px[i + 2]! * 0.15;
    const v = Math.max(0, Math.min(255, 228 + (l - mean) * 0.75));
    px[i] = v; px[i + 1] = v; px[i + 2] = v; px[i + 3] = 255;
  }
  return { pixels: px, size };
}

/** 沙盘的那几个实例：自己的帝国和三个对手的帝国变了就重铺（铺过的留着，换回来不用重算） */
export class Land {
  private readonly sets = new Map<string, Instance[]>();
  private current = '';
  private readonly topMat: Material;
  private readonly waterMat: Material;
  private readonly tableMat: Material;
  terrain: Terrain | null = null;

  constructor(private readonly r: Renderer, private readonly mats: Material[], tex: Readonly<Record<string, ImageBitmap>>, private readonly lay: LandLayout) {
    const d = detailPixels(tex.ground);
    this.topMat = r.createMaterial({ name: 'ground', kind: 'pbr', baseColor: [1.1, 1.1, 1.1, 1], texture: r.createTextureFromPixels(d.pixels, d.size, d.size, true), roughness: 0.95, specular: 0.02, envScale: 0.2, outline: false });
    this.waterMat = r.createMaterial({ name: 'water', kind: 'pbr', baseColor: [1, 1, 1, 1], roughness: 0.34, specular: 0.06, envScale: 0.28, outline: false });
    this.tableMat = r.createMaterial({ name: 'table', kind: 'pbr', baseColor: [1, 1, 1, 1], roughness: 0.55, specular: 0.04, envScale: 0.25, outline: false });
    const table = r.addStatic(r.createMesh(buildMesh(tableGeo(), 'table', { ao: false }), [this.tableMat]), { castShadow: false, terrain: true });
    const water = r.addStatic(r.createMesh(buildMesh(waterGeo(), 'water', { ao: false }), [this.waterMat]), { castShadow: false, terrain: true });
    void table; void water;
  }

  set(player: Empire, rivals: readonly Empire[]): void {
    const key = `${player}|${rivals.join(',')}`;
    if (key === this.current) return;
    for (const inst of this.sets.get(this.current) ?? []) inst.visible = false;
    this.current = key;
    this.terrain = new Terrain(this.lay, player, rivals);
    let set = this.sets.get(key);
    if (set === undefined) {
      const t = this.terrain, r = this.r;
      set = [
        r.addStatic(r.createMesh(buildMesh(topGeo(t), `top|${key}`, { ao: false }), [this.topMat]), { castShadow: false, terrain: true }),
        r.addStatic(r.createMesh(buildMesh(sideGeo(t), `side|${key}`, { ao: false }), this.mats), { castShadow: false, terrain: true }),
        r.addStatic(r.createMesh(buildMesh(sceneryGeo(t), `scenery|${key}`, { ao: false }), this.mats), { castShadow: true }),
      ];
      this.sets.set(key, set);
    }
    for (const inst of set) inst.visible = true;
  }
  get built(): boolean {
    return this.current !== '';
  }
}

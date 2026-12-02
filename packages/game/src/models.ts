// 所有的形状都在这里现搭：地块、建筑（按类型 × 时代）、兵（按兵种 × 时代 × 哪一边）、弹丸。
// 约定：建筑的底面在 y=0、占地半径约 0.62（一格的边长是 1）；兵面朝 +x、脚踩 y=0、身高约 1（内核里一个兵的半径 0.34）。
// 辨认靠剪影：每个时代的近战 / 远程各有一个一眼认得出的轮廓（棒、盾剑、长铳、炮、履带、双足机甲、浮空碟）。
// 哪一边靠脚下的底盘：己方白、敌方深红；身上的旗 / 盾 / 涂装是各自主义的颜色。
import type { Vec3 } from '@dream/format';
import { Geo, MAT_GLOW, blob, box, cyl, lathe } from '@dream/procgen';
import type { Col } from '@dream/procgen';
import type { District, Terrain, UnitKind } from '@hex/kernel';
import { COL, TERRAIN_COL } from './theme';

const c = (v: Vec3): Col => [v[0], v[1], v[2]];
const mul = (v: Vec3, k: number): Col => [Math.min(1, v[0] * k), Math.min(1, v[1] * k), Math.min(1, v[2] * k)];
const B = (w: number, h: number, d: number, col: Vec3, x = 0, y = 0, z = 0, bevel = 0): Geo => box([w, h, d], { col: c(col), base: true, bevel }).translate(x, y, z);
const CY = (r0: number, r1: number, h: number, col: Vec3, x = 0, y = 0, z = 0, sides = 8): Geo => cyl({ r0, r1, h, sides, col: c(col), smooth: true }).translate(x, y, z);
const CONE = (r: number, h: number, col: Vec3, x = 0, y = 0, z = 0, sides = 7): Geo => cyl({ r0: r, r1: 0, h, sides, col: c(col), smooth: false }).translate(x, y, z);
const BALL = (r: number, col: Vec3, x = 0, y = 0, z = 0, sy = 1): Geo => blob({ size: [r, r * sy, r], subdiv: 1, noise: 0, smooth: true, col: c(col) }).translate(x, y, z);
const glow = (g: Geo): Geo => g.setMat(MAT_GLOW);
function rnd(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// ───────────────────────── 地块 ─────────────────────────

export const TILE_H: Readonly<Record<Terrain, number>> = { plains: 0.3, forest: 0.32, river: 0.24, ore: 0.36, geothermal: 0.34, mountain: 0.4 };

/** 一格地（平顶六边形，外接圆半径 1）。built = 上面有建筑：只留边上的点缀，中间空出来 */
export function tileGeo(t: Terrain, seed: number, built: boolean): Geo {
  const tc = TERRAIN_COL[t];
  const h = TILE_H[t];
  const r = rnd(seed + 17);
  const g = lathe([[0.985, 0], [0.985, h - 0.06], [0.93, h]], 6, { col: [c(tc.side), mul(tc.side, 1.12), c(tc.top)], capTop: true, capCol: c(tc.top) });
  const edge = (k: number, rad = 0.66): [number, number] => {
    const a = (k / 6) * Math.PI * 2 + 0.52;
    return [Math.cos(a) * rad, Math.sin(a) * rad];
  };
  if (t === 'forest') {
    const n = built ? 3 : 7;
    for (let i = 0; i < n; i++) {
      const [x, z] = built ? edge(i * 2, 0.7) : [(r() - 0.5) * 1.2, (r() - 0.5) * 1.2];
      const s = 0.7 + r() * 0.5;
      g.add(CY(0.035 * s, 0.03 * s, 0.14 * s, COL.woodDark, x, h, z, 5));
      g.add(CONE(0.17 * s, 0.3 * s, r() < 0.5 ? COL.leaf : COL.leafDark, x, h + 0.1 * s, z, 6));
      g.add(CONE(0.12 * s, 0.24 * s, COL.leaf, x, h + 0.26 * s, z, 6));
    }
  } else if (t === 'mountain') {
    g.add(lathe([[0.72, h], [0.5, h + 0.45], [0.22, h + 0.95], [0, h + 1.25]], 6, { col: [mul(tc.top, 0.8), mul(tc.top, 0.95), mul(tc.top, 1.2), c(COL.white)], radial: [1, 0.82, 1.08, 0.9, 1.05, 0.86] }));
    g.add(lathe([[0.4, h], [0.26, h + 0.4], [0, h + 0.72]], 5, { col: [mul(tc.top, 0.75), mul(tc.top, 0.9), mul(tc.top, 1.1)], radial: [1, 0.8, 1.1, 0.9, 1] }).translate(0.42, 0, 0.36));
  } else if (t === 'river') {
    // 一条弯过去的河：三段亮蓝的水面，比地面略低地嵌着
    const w = c(COL.water);
    const pts: [number, number][] = [[-0.86, -0.12], [-0.3, 0.1], [0.28, -0.14], [0.86, 0.08]];
    for (let i = 0; i < 3; i++) {
      const [x0, z0] = pts[i]!, [x1, z1] = pts[i + 1]!;
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz), nx = (-dz / len) * 0.15, nz = (dx / len) * 0.15;
      g.quad([x0 - nx, h + 0.006, z0 - nz], [x0 + nx, h + 0.006, z0 + nz], [x1 + nx, h + 0.006, z1 + nz], [x1 - nx, h + 0.006, z1 - nz], w);
    }
    if (!built) for (let i = 0; i < 4; i++) g.add(BALL(0.07, COL.leaf, (r() - 0.5) * 1.1, h + 0.03, 0.35 + r() * 0.3, 0.6));
  } else if (t === 'ore') {
    const n = built ? 3 : 5;
    for (let i = 0; i < n; i++) {
      const [x, z] = built ? edge(i * 2 + 1, 0.72) : [(r() - 0.5) * 1.1, (r() - 0.5) * 1.1];
      const s = 0.1 + r() * 0.1;
      g.add(lathe([[s, h], [s * 0.7, h + s * 1.1], [0, h + s * 1.7]], 5, { col: [c(COL.iron), c(COL.stoneDark), c(COL.brass)], radial: [1, 0.7, 1.1, 0.85, 1] }).translate(x, 0, z));
    }
  } else if (t === 'geothermal') {
    const n = built ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const [x, z] = built ? edge(i * 3 + 1, 0.72) : [(r() - 0.5) * 0.9, (r() - 0.5) * 0.9];
      g.add(lathe([[0.17, h], [0.11, h + 0.1], [0.07, h + 0.12]], 7, { col: [c(COL.stoneDark), c(COL.black), c(COL.black)] }).translate(x, 0, z));
      g.add(glow(CY(0.065, 0.065, 0.01, COL.lava, x, h + 0.115, z, 7)));
    }
  } else if (!built) {
    for (let i = 0; i < 6; i++) g.add(BALL(0.05 + r() * 0.03, mul(tc.top, 0.85), (r() - 0.5) * 1.2, h + 0.02, (r() - 0.5) * 1.2, 0.5));
  }
  return g;
}

// ───────────────────────── 建筑 ─────────────────────────

interface Pal {
  wall: Vec3;
  roof: Vec3;
  trim: Vec3;
  /** 发光的窗 / 灯（只有后两个时代有） */
  lit: Vec3 | null;
}
/** 每个时代一套材料：茅草木头 → 石墙红瓦 → 砖墙板岩 → 混凝土玻璃 → 合金霓虹 */
const PAL: readonly Pal[] = [
  { wall: COL.wood, roof: COL.thatch, trim: COL.woodDark, lit: null },
  { wall: COL.stone, roof: COL.tile, trim: COL.stoneDark, lit: null },
  { wall: COL.brick, roof: COL.slate, trim: COL.iron, lit: null },
  { wall: COL.concrete, roof: COL.glass, trim: COL.steel, lit: COL.glass },
  { wall: COL.alloy, roof: COL.steel, trim: COL.black, lit: COL.neon },
];

function gable(w: number, h: number, d: number, roofH: number, p: Pal, x = 0, z = 0): Geo {
  const g = B(w, h, d, p.wall, x, 0, z);
  // 人字顶：一个压扁的四棱锥台
  g.add(lathe([[0.74, 0], [0.08, roofH]], 4, { col: [c(p.roof), mul(p.roof, 1.15)] }).rotY(Math.PI / 4).scale(w * 1.02, 1, d * 1.02).translate(x, h, z));
  return g;
}
function flag(col: Vec3, x: number, y: number, z: number, h = 0.5): Geo {
  const g = CY(0.014, 0.014, h, COL.woodDark, x, y, z, 4);
  g.add(B(0.2, 0.12, 0.012, col, x + 0.11, y + h - 0.14, z));
  return g;
}
function chimney(p: Pal, x: number, z: number, h: number, r = 0.07): Geo {
  const g = CY(r, r * 0.8, h, p.trim, x, 0, z, 7);
  g.add(CY(r * 0.95, r * 0.95, 0.04, COL.black, x, h, z, 7));
  return g;
}
function windows(p: Pal, w: number, y: number, z: number, n: number): Geo {
  const g = new Geo();
  if (p.lit === null) return g;
  for (let i = 0; i < n; i++) g.add(glow(B(w / n - 0.03, 0.05, 0.01, p.lit, -w / 2 + (i + 0.5) * (w / n), y, z)));
  return g;
}

/** 一座建筑。era 1–5 换材料和细节；team 是这座岛主人的颜色（旗） */
export function districtGeo(d: District, era: number, team: Vec3): Geo {
  const e = Math.max(1, Math.min(5, era));
  const p = PAL[e - 1]!;
  const g = new Geo();
  switch (d) {
    case 'capital': {
      // 层层收上去的主楼 + 四角的小楼 + 大旗；越往后越高
      const tiers = 2 + Math.floor(e / 2);
      let y = 0, w = 0.92;
      for (let i = 0; i < tiers; i++) {
        const h = 0.24 + (i === 0 ? 0.08 : 0);
        g.add(B(w, h, w, p.wall, 0, y, 0, 0.02));
        g.add(B(w + 0.06, 0.035, w + 0.06, p.trim, 0, y + h, 0));
        g.add(windows(p, w * 0.8, y + h * 0.5, w / 2 + 0.006, 3));
        y += h + 0.035;
        w *= 0.72;
      }
      g.add(lathe([[w * 0.75, y], [w * 0.5, y + 0.14], [0, y + (e >= 4 ? 0.7 : 0.4)]], e >= 3 ? 8 : 4, { col: [c(p.roof), c(p.roof), c(e >= 5 ? COL.neon : COL.gold)] }).rotY(Math.PI / 4));
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        g.add(B(0.2, 0.42, 0.2, p.wall, sx * 0.48, 0, sz * 0.48));
        g.add(CONE(0.17, 0.2, p.roof, sx * 0.48, 0.42, sz * 0.48, 4));
      }
      g.add(flag(team, 0, y + 0.3, 0, 0.5));
      if (e >= 5) g.add(glow(lathe([[0.5, y + 0.12], [0.54, y + 0.15], [0.5, y + 0.18]], 12, { col: c(COL.neon) })));
      break;
    }
    case 'barracks': {
      g.add(gable(0.82, 0.3, 0.42, 0.22, p, 0, -0.2));
      g.add(windows(p, 0.7, 0.16, 0.012, 4));
      // 操场上的木桩 / 靶子，和一面大旗
      for (let i = 0; i < 3; i++) g.add(CY(0.03, 0.03, 0.26, p.trim, -0.3 + i * 0.3, 0, 0.32, 5));
      g.add(B(0.9, 0.05, 0.9, mul(COL.sand, 0.9), 0, 0, 0.04));
      g.add(flag(team, 0.42, 0, 0.36, 0.7));
      if (e >= 3) g.add(B(0.3, 0.2, 0.26, p.trim, -0.36, 0, 0.3));
      if (e >= 4) g.add(B(0.5, 0.03, 0.34, COL.olive, 0.05, 0.26, 0.3));
      break;
    }
    case 'forge': {
      g.add(B(0.62, 0.34, 0.5, p.wall, -0.08, 0, 0, 0.02));
      g.add(B(0.66, 0.05, 0.54, p.roof, -0.08, 0.34, 0));
      g.add(chimney(p, 0.28, -0.12, 0.72 + e * 0.06, 0.09));
      g.add(chimney(p, 0.1, 0.18, 0.5, 0.06));
      g.add(glow(B(0.2, 0.14, 0.02, COL.lava, -0.08, 0.04, 0.255)));
      g.add(B(0.2, 0.1, 0.12, COL.iron, -0.42, 0, 0.3));
      if (e >= 3) g.add(B(0.5, 0.06, 0.06, p.trim, -0.08, 0.5, 0.0));
      break;
    }
    case 'farm': {
      // 两块田 + 一间小仓；后面的时代有风车 / 筒仓 / 温室
      for (let i = 0; i < 4; i++) g.add(B(0.6, 0.04, 0.1, i % 2 ? COL.crop : COL.cropGreen, -0.12, 0, -0.42 + i * 0.13));
      for (let i = 0; i < 3; i++) g.add(B(0.1, 0.04, 0.42, i % 2 ? COL.cropGreen : COL.crop, 0.36 + i * 0.12 - 0.12, 0, 0.3));
      g.add(gable(0.34, 0.22, 0.28, 0.16, p, -0.3, 0.3));
      if (e === 2 || e === 3) {
        g.add(CY(0.08, 0.06, 0.5, p.wall, 0.42, 0, -0.3, 6));
        for (let i = 0; i < 4; i++) g.add(B(0.34, 0.07, 0.012, COL.white, 0.17, 0, 0).rotZ((i * Math.PI) / 2).translate(0.42, 0.48, -0.22));
      } else if (e >= 4) {
        g.add(CY(0.12, 0.12, 0.5, p.wall, 0.42, 0, -0.3, 9));
        g.add(BALL(0.12, e >= 5 ? COL.neon : p.roof, 0.42, 0.5, -0.3, 0.6));
      }
      break;
    }
    case 'academy': {
      g.add(B(0.74, 0.07, 0.6, p.trim, 0, 0, 0));
      g.add(B(0.6, 0.3, 0.44, p.wall, 0, 0.07, -0.04));
      for (let i = 0; i < 4; i++) g.add(CY(0.035, 0.035, 0.3, COL.white, -0.24 + i * 0.16, 0.07, 0.24, 6));
      g.add(B(0.68, 0.05, 0.56, p.trim, 0, 0.37, 0));
      // 圆顶；后面的时代变成天文台 / 玻璃穹顶
      g.add(BALL(0.22, e >= 4 ? COL.glass : p.roof, 0, 0.42, -0.04, 0.8));
      if (e >= 3) g.add(CY(0.035, 0.05, 0.36, p.trim, 0, 0, 0, 6).rotZ(-0.7).translate(0.1, 0.5, -0.04));
      if (e >= 5) g.add(glow(lathe([[0.3, 0.44], [0.32, 0.46], [0.3, 0.48]], 12, { col: c(COL.neon) }).translate(0, 0, -0.04)));
      break;
    }
    case 'market': {
      // 几顶彩棚的集市；后面是仓库和吊臂
      const awn: Vec3[] = [COL.tile, COL.gold, COL.white, COL.glass];
      for (let i = 0; i < 4; i++) {
        const x = i % 2 ? 0.26 : -0.26, z = i < 2 ? -0.24 : 0.24;
        g.add(B(0.3, 0.16, 0.24, p.wall, x, 0, z));
        g.add(lathe([[0.26, 0], [0.04, 0.16]], 4, { col: [c(awn[i]!), mul(awn[i]!, 1.2)] }).rotY(Math.PI / 4).translate(x, 0.16, z));
      }
      g.add(CY(0.07, 0.07, 0.06, COL.gold, 0, 0, 0, 10));
      if (e >= 3) {
        g.add(B(0.07, 0.6, 0.07, p.trim, 0.5, 0, 0));
        g.add(B(0.46, 0.05, 0.05, p.trim, 0.3, 0.58, 0));
      }
      if (e >= 5) g.add(glow(B(0.3, 0.08, 0.01, COL.neon, -0.26, 0.2, 0.37)));
      break;
    }
    case 'tower': {
      const hh = 0.7 + e * 0.07;
      g.add(lathe([[0.3, 0], [0.22, hh], [0.3, hh + 0.02], [0.3, hh + 0.14]], e >= 3 ? 8 : 6, { col: [c(p.wall), c(p.wall), c(p.trim), c(p.trim)], capTop: true, capCol: c(p.trim) }));
      for (let i = 0; i < 6; i++) g.add(B(0.09, 0.08, 0.09, p.trim, Math.cos((i / 6) * 6.283) * 0.25, hh + 0.14, Math.sin((i / 6) * 6.283) * 0.25));
      // 顶上的家伙：投石机臂 → 弩 → 炮管 → 发射箱 → 轨道炮
      if (e <= 2) g.add(B(0.5, 0.04, 0.05, COL.woodDark).rotZ(0.5).translate(0, hh + 0.2, 0));
      else if (e === 3) g.add(CY(0.06, 0.05, 0.5, COL.black, 0, 0, 0, 7).rotZ(-1.2).translate(0, hh + 0.24, 0));
      else if (e === 4) g.add(B(0.34, 0.16, 0.26, COL.olive).rotZ(0.35).translate(0.04, hh + 0.16, 0));
      else {
        g.add(B(0.6, 0.05, 0.08, COL.steel, 0.1, hh + 0.26, 0));
        g.add(glow(B(0.56, 0.02, 0.03, COL.neon, 0.1, hh + 0.31, 0)));
      }
      g.add(flag(team, 0, hh + 0.14, -0.18, 0.4));
      break;
    }
    case 'foundry': {
      // 一个大铸坑（发亮）+ 龙门架 + 一根大烟囱，旁边立着半截巨像的腿
      g.add(B(1.0, 0.16, 0.8, p.wall, 0, 0, 0, 0.02));
      g.add(glow(B(0.44, 0.02, 0.36, COL.lava, -0.14, 0.16, 0.08)));
      for (const sx of [-0.44, 0.16]) g.add(B(0.06, 0.74, 0.06, p.trim, sx, 0.16, 0.08));
      g.add(B(0.7, 0.06, 0.1, p.trim, -0.14, 0.88, 0.08));
      g.add(chimney(p, 0.36, -0.22, 1.0 + e * 0.05, 0.11));
      g.add(B(0.16, 0.4, 0.16, COL.iron, -0.2, 0.18, -0.24));
      g.add(B(0.16, 0.4, 0.16, COL.iron, 0.0, 0.18, -0.24));
      g.add(flag(team, 0.44, 0.16, 0.34, 0.5));
      break;
    }
    case 'hive': {
      // 一座蜂窝状的土丘，身上一圈洞
      g.add(lathe([[0.62, 0], [0.56, 0.3], [0.36, 0.66], [0.12, 0.9], [0, 0.96]], 9, { col: [mul(team, 0.45), mul(team, 0.6), mul(team, 0.8), c(team), c(team)], smooth: true, radial: [1, 0.9, 1.06, 0.94, 1.04, 0.9, 1, 1.08, 0.92] }));
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * 6.283, yy = 0.18 + (i % 3) * 0.2, rr = 0.56 - yy * 0.34;
        g.add(BALL(0.07, COL.black, Math.cos(a) * rr, yy, Math.sin(a) * rr, 0.9));
      }
      if (e >= 4) g.add(glow(BALL(0.07, e >= 5 ? COL.neon : COL.lava, 0, 0.96, 0)));
      break;
    }
    case 'reactor': {
      // 一座收腰的冷却塔 + 一个发亮的球
      g.add(lathe([[0.42, 0], [0.3, 0.36], [0.28, 0.5], [0.34, 0.8]], 12, { col: [c(p.wall), c(p.wall), c(p.trim), c(p.wall)], smooth: true }).translate(-0.16, 0, 0));
      g.add(glow(CY(0.3, 0.3, 0.01, COL.neon, -0.16, 0.78, 0, 12)));
      g.add(glow(BALL(0.16, COL.neon, 0.4, 0.34, 0.14)));
      g.add(lathe([[0.2, 0.3], [0.24, 0.34], [0.2, 0.38]], 10, { col: c(p.trim) }).translate(0.4, 0, 0.14));
      g.add(B(0.14, 0.2, 0.14, p.trim, 0.4, 0, 0.14));
      g.add(flag(team, 0.4, 0, -0.34, 0.5));
      break;
    }
    case 'mint': {
      // 金顶的银库，门口几摞金币
      g.add(B(0.72, 0.34, 0.56, p.wall, 0, 0, -0.06, 0.02));
      g.add(B(0.8, 0.05, 0.64, p.trim, 0, 0.34, -0.06));
      g.add(BALL(0.26, COL.gold, 0, 0.38, -0.06, 0.75));
      g.add(B(0.2, 0.22, 0.02, COL.gold, 0, 0, 0.23));
      for (let i = 0; i < 3; i++) g.add(CY(0.06, 0.06, 0.06 + i * 0.05, COL.gold, -0.34 + i * 0.13, 0, 0.36, 8));
      g.add(flag(team, 0.34, 0.39, -0.3, 0.4));
      if (e >= 5) g.add(glow(lathe([[0.34, 0.4], [0.36, 0.42], [0.34, 0.44]], 12, { col: c(COL.gold) }).translate(0, 0, -0.06)));
      break;
    }
  }
  return g;
}

// ───────────────────────── 兵 ─────────────────────────

/** 脚下的底盘：己方白、敌方深红 */
function base(ally: boolean, r = 0.3): Geo {
  const g = CY(r, r, 0.025, ally ? COL.ally : COL.foe, 0, 0, 0, 12);
  g.add(CY(r * 0.72, r * 0.72, 0.028, ally ? mul(COL.ally, 0.55) : mul(COL.foe, 2.2), 0, 0, 0, 12));
  return g;
}
/** 一个小人：腿、身子、头。返回身子顶的高度 */
function man(g: Geo, body: Vec3, legs: Vec3, head: Vec3, w = 0.26): void {
  g.add(B(0.09, 0.3, 0.1, legs, 0, 0.02, -0.07));
  g.add(B(0.09, 0.3, 0.1, legs, 0, 0.02, 0.07));
  g.add(B(0.2, 0.34, w, body, 0, 0.32, 0, 0.02));
  g.add(BALL(0.105, head, 0.01, 0.76, 0));
}

/**
 * 一个兵。kind = 兵种，era 1–5，ranged = 远程，team = 主义的颜色，ally = 己方（底盘颜色）。
 * 佣兵（merc）就是那个时代的兵通体镀金。
 */
export function unitGeo(kind: UnitKind, era: number, ranged: boolean, team: Vec3, ally: boolean): Geo {
  const e = Math.max(1, Math.min(5, era));
  if (kind === 'merc') team = COL.gold;
  const g = new Geo();
  if (kind === 'swarmling') {
    g.add(base(ally, 0.26));
    g.add(blob({ size: [0.26, 0.15, 0.19], subdiv: 1, noise: 0, smooth: true, col: c(team) }).translate(-0.04, 0.2, 0));
    g.add(BALL(0.1, mul(team, 0.5), 0.2, 0.2, 0));
    for (const s of [-1, 1]) {
      g.add(B(0.16, 0.03, 0.03, COL.black, 0.08, 0, 0).rotY(s * -0.4).translate(0.24, 0.17, s * 0.06));
      for (let i = 0; i < 3; i++) g.add(B(0.03, 0.22, 0.03, COL.black).rotX(s * -0.55).translate(-0.14 + i * 0.12, 0.02, s * 0.27));
    }
    if (e >= 4) g.add(glow(B(0.2, 0.02, 0.05, e >= 5 ? COL.neon : COL.lava, -0.04, 0.345, 0)));
    return g;
  }
  if (kind === 'titan') {
    // 巨像：大身子、小脑袋、两只垂到膝盖的大拳头。石 → 铁甲 → 铜锅炉 → 钢步行机 → 聚变核心
    const skin = [COL.stone, COL.iron, COL.brass, COL.steel, COL.alloy][e - 1]!;
    const dark = [COL.stoneDark, COL.black, COL.woodDark, COL.track, COL.black][e - 1]!;
    g.add(base(ally, 0.34));
    g.add(B(0.16, 0.34, 0.17, dark, 0, 0.02, -0.13));
    g.add(B(0.16, 0.34, 0.17, dark, 0, 0.02, 0.13));
    g.add(B(0.34, 0.42, 0.56, skin, 0, 0.34, 0, 0.04));
    g.add(B(0.2, 0.16, 0.2, skin, 0.03, 0.76, 0));
    for (const s of [-1, 1]) {
      g.add(B(0.16, 0.2, 0.18, skin, 0, 0.6, s * 0.36));
      g.add(B(0.12, 0.34, 0.12, dark, 0.04, 0.28, s * 0.38));
      g.add(B(0.2, 0.18, 0.2, skin, 0.08, 0.12, s * 0.38, 0.03));
    }
    g.add(B(0.02, 0.26, 0.36, team, 0.175, 0.42, 0));
    if (e === 1) g.add(BALL(0.1, COL.leaf, -0.1, 0.78, 0.2, 0.5));
    if (e === 2) g.add(CONE(0.07, 0.2, team, 0.03, 0.92, 0, 5));
    if (e === 3) g.add(chimney(PAL[2]!, -0.12, 0.16, 0.34, 0.06).translate(0, 0.74, 0));
    if (e === 4) for (const s of [-1, 1]) g.add(CY(0.035, 0.035, 0.4, COL.black, 0, 0, 0, 6).rotZ(-Math.PI / 2).translate(0.02, 0.84, s * 0.36));
    if (e >= 3) g.add(glow(BALL(0.07, e >= 5 ? COL.neon : COL.lava, 0.17, 0.62, 0)));
    if (e >= 5) g.add(glow(B(0.02, 0.05, 0.14, COL.neon, 0.135, 0.84, 0)));
    return g;
  }
  g.add(base(ally));
  if (e === 1) {
    // 石器：光膀子、兽皮裙。近战扛一根大棒；远程甩投石索
    man(g, COL.skin, COL.fur, COL.skin);
    g.add(B(0.21, 0.14, 0.27, COL.fur, 0, 0.3, 0));
    g.add(B(0.07, 0.04, 0.22, team, 0.02, 0.82, 0));
    if (!ranged) g.add(cyl({ r0: 0.035, r1: 0.1, h: 0.62, sides: 6, col: c(COL.woodDark), colTop: c(COL.wood) }).rotZ(-0.45).translate(0.1, 0.42, 0.17));
    else {
      g.add(CY(0.012, 0.012, 0.34, COL.leather, 0, 0, 0, 4).rotX(0.4).translate(0.06, 0.62, 0.16));
      g.add(BALL(0.05, COL.stone, 0.06, 0.98, 0.3));
    }
  } else if (e === 2) {
    // 铁骑：近战是铁盔、罩袍、鸢盾、长剑；远程是兜帽弓手
    if (!ranged) {
      man(g, COL.steel, COL.iron, COL.steel, 0.28);
      g.add(B(0.02, 0.3, 0.22, team, 0.105, 0.32, 0));
      g.add(CONE(0.045, 0.22, team, -0.02, 0.84, 0, 5));
      g.add(lathe([[0.02, 0], [0.16, 0.14], [0.15, 0.3], [0, 0.36]], 5, { col: c(team) }).scale(0.25, 1, 1).translate(0.12, 0.26, -0.18));
      g.add(B(0.03, 0.5, 0.04, COL.white).rotZ(-0.5).translate(0.1, 0.46, 0.17));
    } else {
      man(g, COL.leather, COL.fur, COL.skin);
      g.add(CONE(0.12, 0.2, team, -0.01, 0.76, 0, 6));
      // 弓：三段木头弯成的弧 + 一根弦
      g.add(B(0.03, 0.2, 0.03, COL.woodDark).rotZ(0.5).translate(0.25, 0.27, 0.17));
      g.add(B(0.03, 0.2, 0.03, COL.woodDark, 0.2, 0.44, 0.17));
      g.add(B(0.03, 0.2, 0.03, COL.woodDark).rotZ(-0.5).translate(0.16, 0.62, 0.17));
      g.add(B(0.012, 0.52, 0.012, COL.white, 0.14, 0.28, 0.17));
      g.add(B(0.06, 0.24, 0.06, COL.woodDark, -0.12, 0.42, 0));
    }
  } else if (e === 3) {
    if (!ranged) {
      // 火器：长外套、白十字带、三角帽、一杆带刺刀的长铳
      man(g, team, COL.white, COL.skin);
      g.add(B(0.21, 0.04, 0.27, COL.white, 0, 0.5, 0));
      g.add(B(0.3, 0.035, 0.3, COL.black, 0.01, 0.84, 0));
      g.add(CONE(0.1, 0.1, COL.black, 0.01, 0.86, 0, 6));
      g.add(B(0.72, 0.035, 0.035, COL.woodDark, 0.24, 0.55, 0.16));
      g.add(B(0.16, 0.014, 0.014, COL.white, 0.68, 0.565, 0.16));
    } else {
      // 野炮：两只大轮子、一根铜炮管，后面站一个炮手
      for (const s of [-1, 1]) g.add(CY(0.2, 0.2, 0.05, COL.woodDark, 0, 0, 0, 10).rotX(Math.PI / 2).translate(0.02, 0.2, s * 0.2 - 0.025 * s));
      g.add(B(0.5, 0.07, 0.12, COL.wood, -0.14, 0.14, 0));
      g.add(cyl({ r0: 0.075, r1: 0.055, h: 0.6, sides: 8, col: c(COL.brass), smooth: true }).rotZ(-Math.PI / 2 + 0.2).translate(-0.12, 0.3, 0));
      g.add(B(0.1, 0.34, 0.14, team, -0.4, 0.02, 0));
      g.add(BALL(0.08, COL.skin, -0.4, 0.44, 0));
      g.add(B(0.2, 0.03, 0.2, COL.black, -0.4, 0.5, 0));
    }
  } else if (e === 4) {
    // 机械：履带、车体、炮塔。近战是战车；远程是没有炮塔、炮管高高扬起的自走炮
    for (const s of [-1, 1]) g.add(B(0.66, 0.16, 0.13, COL.track, 0, 0.02, s * 0.2, 0.03));
    g.add(B(0.6, 0.16, 0.34, COL.olive, 0, 0.14, 0, 0.03));
    g.add(B(0.2, 0.03, 0.34, team, -0.18, 0.3, 0));
    if (!ranged) {
      g.add(B(0.3, 0.14, 0.26, mul(COL.olive, 1.15), -0.02, 0.3, 0, 0.03));
      g.add(CY(0.035, 0.035, 0.46, COL.black, 0, 0, 0, 6).rotZ(-Math.PI / 2).translate(0.1, 0.37, 0));
    } else {
      g.add(B(0.3, 0.1, 0.3, mul(COL.olive, 0.8), -0.12, 0.3, 0));
      g.add(CY(0.05, 0.04, 0.72, COL.black, 0, 0, 0, 7).rotZ(-Math.PI / 2 + 0.6).translate(-0.12, 0.36, 0));
    }
    g.add(flag(team, -0.26, 0.3, 0.12, 0.34));
  } else {
    if (!ranged) {
      // 聚变：双足机甲——反关节的腿、方盒身子、两肩的炮、发亮的座舱
      for (const s of [-1, 1]) {
        g.add(B(0.1, 0.24, 0.1, COL.alloy).rotZ(0.4).translate(0.06, 0.02, s * 0.14));
        g.add(B(0.1, 0.24, 0.1, COL.steel).rotZ(-0.4).translate(-0.06, 0.2, s * 0.14));
        g.add(B(0.2, 0.05, 0.14, COL.black, 0.04, 0.0, s * 0.14));
        g.add(B(0.3, 0.12, 0.12, COL.steel, 0.06, 0.66, s * 0.24));
        g.add(glow(B(0.02, 0.05, 0.05, COL.neon, 0.215, 0.69, s * 0.24)));
      }
      g.add(B(0.3, 0.3, 0.3, COL.alloy, 0, 0.42, 0, 0.04));
      g.add(B(0.02, 0.2, 0.3, team, -0.155, 0.46, 0));
      g.add(glow(B(0.02, 0.1, 0.18, COL.neon, 0.155, 0.54, 0)));
    } else {
      // 浮空机：一只悬在半空的碟，肚子下面发亮
      g.add(lathe([[0, 0.72], [0.2, 0.74], [0.32, 0.8], [0.2, 0.88], [0, 0.9]], 10, { col: [c(COL.alloy), c(COL.steel), c(team), c(COL.steel), c(COL.alloy)], smooth: true }));
      g.add(glow(CY(0.12, 0.12, 0.01, COL.neon, 0, 0.715, 0, 10)));
      g.add(B(0.3, 0.03, 0.03, COL.black, 0.2, 0.79, 0));
      g.add(B(0.03, 0.14, 0.03, COL.black, 0, 0.9, 0));
      g.add(glow(BALL(0.035, COL.neon, 0, 1.05, 0)));
      g.add(glow(CY(0.02, 0.06, 0.42, [0.1, 0.42, 0.5], 0, 0.28, 0, 6)));
    }
  }
  return g;
}

/** 弹丸：石头 / 箭 / 炮弹 / 炮弹 / 光束，都朝 +x */
export function shotGeo(era: number, tower: boolean): Geo {
  const e = Math.max(1, Math.min(5, era));
  const s = tower ? 1.8 : 1;
  if (e === 1) return BALL(0.07 * s, COL.stone);
  if (e === 2) {
    const g = B(0.34 * s, 0.02 * s, 0.02 * s, COL.woodDark, 0, -0.01, 0);
    g.add(B(0.07 * s, 0.05 * s, 0.05 * s, COL.white, 0.17 * s, -0.025, 0));
    return g;
  }
  if (e === 3) return BALL(0.075 * s, COL.black);
  if (e === 4) {
    const g = B(0.2 * s, 0.07 * s, 0.07 * s, COL.olive, 0, -0.035, 0);
    g.add(glow(B(0.1 * s, 0.05 * s, 0.05 * s, COL.lava, -0.15 * s, -0.025, 0)));
    return g;
  }
  return glow(B(0.5 * s, 0.045 * s, 0.045 * s, COL.neon, 0, -0.02, 0));
}

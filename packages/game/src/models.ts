// 所有的形状都在这里现搭：地块、23 种建筑（通用的跟着主人的帝国换材料，专属的是它本国的样子）、兵、弹丸。
// 约定：建筑的底面在 y=0、占地半径约 0.62（一格的边长是 1），有朝向的建筑正面朝 +x；兵面朝 +x、脚踩 y=0、身高约 1。
// 认建筑靠剪影（金字塔、方尖碑、阶梯祭坛、烽火台、柱廊神殿、三环高塔……）；认帝国靠颜色（沙金钴蓝 / 黑曜翡翠 / 玄黑秦红 / 白石天青）；
// 认等级靠脚下的台基（二级一层、三级两层带金角）；认神格阶靠金饰（二阶）和头顶的光环（三阶）。
// 哪一边靠脚下的底盘：己方白、敌方深红。
import type { Vec3 } from '@dream/format';
import { Geo, MAT_GLOW, blob, box, cyl, lathe } from '@dream/procgen';
import type { Col } from '@dream/procgen';
import { CARD } from '@hex/kernel';
import type { CardType, Empire, Terrain, UnitKind } from '@hex/kernel';
import { COL, PAL, TERRAIN_COL } from './theme';
import type { Palette } from './theme';

const c = (v: Vec3): Col => [v[0], v[1], v[2]];
const mul = (v: Vec3, k: number): Col => [Math.min(1, v[0] * k), Math.min(1, v[1] * k), Math.min(1, v[2] * k)];
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const B = (w: number, h: number, d: number, col: Vec3, x = 0, y = 0, z = 0, bevel = 0): Geo => box([w, h, d], { col: c(col), base: true, bevel }).translate(x, y, z);
const CY = (r0: number, r1: number, h: number, col: Vec3, x = 0, y = 0, z = 0, sides = 8): Geo => cyl({ r0, r1, h, sides, col: c(col), smooth: true }).translate(x, y, z);
const CONE = (r: number, h: number, col: Vec3, x = 0, y = 0, z = 0, sides = 7): Geo => cyl({ r0: r, r1: 0, h, sides, col: c(col), smooth: false }).translate(x, y, z);
const BALL = (r: number, col: Vec3, x = 0, y = 0, z = 0, sy = 1): Geo => blob({ size: [r, r * sy, r], subdiv: 1, noise: 0, smooth: true, col: c(col) }).translate(x, y, z);
const glow = (g: Geo): Geo => g.setMat(MAT_GLOW);
/** 四棱台 / 四棱锥：底边 w0、顶边 w1、高 h（边对着坐标轴） */
const PYR = (w0: number, w1: number, h: number, col: Vec3, x = 0, y = 0, z = 0, top?: Vec3): Geo =>
  lathe([[w0 * 0.7071, 0], [Math.max(0.001, w1 * 0.7071), h]], 4, { col: [c(col), c(top ?? col)], capTop: w1 > 0.01, capCol: c(top ?? col) }).rotY(Math.PI / 4).translate(x, y, z);
/** 一圈环（躺着的） */
const RING = (r: number, t: number, y: number, col: Vec3, sides = 14): Geo => lathe([[r - t, y], [r, y + t], [r + t, y], [r, y - t], [r - t, y]], sides, { col: c(col), smooth: true });
function rnd(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// ───────────────────────── 地块 ─────────────────────────

export const TILE_H: Readonly<Record<Terrain, number>> = { plains: 0.3, forest: 0.32, river: 0.24, ore: 0.36, volcano: 0.34, mountain: 0.4 };

/** 一格地（平顶六边形，外接圆半径 1）。built = 上面有建筑：只留边上的点缀；ground = 这座岛的底色（地块往它那边偏一点） */
export function tileGeo(t: Terrain, seed: number, built: boolean, ground: Vec3): Geo {
  const tc0 = TERRAIN_COL[t];
  const top = mix(tc0.top, ground, t === 'plains' ? 0.5 : 0.28), side = mix(tc0.side, ground, 0.3);
  const h = TILE_H[t];
  const r = rnd(seed + 17);
  const g = lathe([[0.985, 0], [0.985, h - 0.06], [0.93, h]], 6, { col: [mul(side, 0.8), mul(side, 0.95), c(top)], capTop: true, capCol: c(top) });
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
  } else if (t === 'mountain' && built) {
    // 建了东西的圣山：山头削平成一块高台，边上留三座小石峰
    for (let i = 0; i < 3; i++) {
      const [x, z] = edge(i * 2 + 1, 0.74);
      const s = 0.16 + r() * 0.08;
      g.add(lathe([[s, h], [s * 0.62, h + s * 1.5], [0, h + s * 2.6]], 5, { col: [mul(top, 0.8), mul(top, 1.05), c(COL.white)], radial: [1, 0.8, 1.1, 0.9, 1] }).translate(x, 0, z));
    }
  } else if (t === 'mountain') {
    g.add(lathe([[0.72, h], [0.5, h + 0.45], [0.22, h + 0.95], [0, h + 1.25]], 6, { col: [mul(top, 0.8), mul(top, 0.95), mul(top, 1.2), c(COL.white)], radial: [1, 0.82, 1.08, 0.9, 1.05, 0.86] }));
    g.add(lathe([[0.4, h], [0.26, h + 0.4], [0, h + 0.72]], 5, { col: [mul(top, 0.75), mul(top, 0.9), mul(top, 1.1)], radial: [1, 0.8, 1.1, 0.9, 1] }).translate(0.42, 0, 0.36));
  } else if (t === 'river') {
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
      g.add(lathe([[s, h], [s * 0.7, h + s * 1.1], [0, h + s * 1.7]], 5, { col: [c(COL.stoneDark), c(COL.bronze), c(COL.bronzeGreen)], radial: [1, 0.7, 1.1, 0.85, 1] }).translate(x, 0, z));
    }
  } else if (t === 'volcano') {
    const n = built ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const [x, z] = built ? edge(i * 3 + 1, 0.72) : [(r() - 0.5) * 0.9, (r() - 0.5) * 0.9];
      g.add(lathe([[0.2, h], [0.12, h + 0.14], [0.07, h + 0.17]], 7, { col: [c(COL.stoneDark), c(COL.black), c(COL.black)] }).translate(x, 0, z));
      g.add(glow(CY(0.065, 0.065, 0.01, COL.lava, x, h + 0.165, z, 7)));
    }
  } else if (!built) {
    for (let i = 0; i < 6; i++) g.add(BALL(0.05 + r() * 0.03, mul(top, 0.85), (r() - 0.5) * 1.2, h + 0.02, (r() - 0.5) * 1.2, 0.5));
  }
  return g;
}

// ───────────────────────── 建筑 ─────────────────────────

function flag(col: Vec3, x: number, y: number, z: number, h = 0.5): Geo {
  const g = CY(0.014, 0.014, h, COL.woodDark, x, y, z, 4);
  g.add(B(0.2, 0.12, 0.012, col, x + 0.11, y + h - 0.14, z));
  return g;
}
/** 一排柱子（沿 x） */
function columns(n: number, w: number, h: number, col: Vec3, y: number, z: number, r = 0.035): Geo {
  const g = new Geo();
  for (let i = 0; i < n; i++) g.add(CY(r, r, h, col, -w / 2 + (i * w) / (n - 1), y, z, 6));
  return g;
}
/** 上翘的屋檐（一层黑瓦顶） */
function eave(w: number, d: number, y: number, col: Vec3, x = 0, z = 0): Geo {
  const g = PYR(1, 0.42, 0.14, col, 0, 0, 0).scale(w, 1, d).translate(x, y, z);
  g.add(B(w * 1.08, 0.025, d * 1.08, mul(col, 1.4) as Vec3, x, y, z));
  return g;
}

/** 王城：每个帝国一座又高又好认的地标 */
function capitalGeo(e: Empire, tier: number): Geo {
  const p = PAL[e];
  const g = new Geo();
  if (e === 'egypt') {
    // 三层收上去的台 + 一座金顶的小金字塔，门口两根方尖碑
    g.add(PYR(1.3, 1.1, 0.22, mul(p.wall, 0.8) as Vec3));
    g.add(PYR(1.0, 0.82, 0.22, p.trim, 0, 0.22, 0));
    g.add(PYR(0.76, 0.05, 0.62, p.roof, 0, 0.44, 0, COL.gold));
    g.add(PYR(0.26, 0, 0.22, COL.gold, 0, 0.9, 0));
    for (const s of [-1, 1]) {
      g.add(PYR(0.11, 0.07, 0.62, p.wall, 0.56, 0, s * 0.3));
      g.add(PYR(0.08, 0, 0.1, COL.gold, 0.56, 0.62, s * 0.3));
    }
    g.add(B(0.02, 0.26, 0.22, p.trim, 0.42, 0.06, 0));
    g.add(flag(p.cloth, -0.5, 0.22, 0.42, 0.6));
  } else if (e === 'aztec') {
    // 四层的阶梯金字塔，正面一道红台阶，顶上一间翡翠顶的神庙和一团火
    let w = 1.3;
    for (let i = 0; i < 4; i++) {
      g.add(B(w, 0.17, w, i % 2 ? mul(p.wall, 0.85) as Vec3 : p.wall, 0, i * 0.17, 0));
      w -= 0.24;
    }
    g.add(B(0.62, 0.02, 0.22, p.cloth2, 0.36, 0.0, 0).rotZ(0.72).translate(0.26, 0.36, 0));
    g.add(B(0.34, 0.2, 0.3, p.roof, -0.04, 0.68, 0));
    g.add(B(0.4, 0.05, 0.36, p.trim, -0.04, 0.88, 0));
    g.add(glow(BALL(0.07, p.glow, 0.2, 0.74, 0)));
    g.add(flag(p.cloth, -0.5, 0.17, 0.42, 0.6));
  } else if (e === 'qin') {
    // 一圈砖墙的台，上面三重檐的楼
    g.add(B(1.2, 0.26, 1.2, p.wall, 0, 0, 0, 0.02));
    for (let i = 0; i < 4; i++) g.add(B(0.16, 0.08, 0.16, p.wall, i < 2 ? -0.5 : 0.5, 0.26, i % 2 ? -0.5 : 0.5));
    let y = 0.26, w = 0.78;
    for (let i = 0; i < 3; i++) {
      g.add(B(w * 0.72, 0.16, w * 0.72, p.trim, 0, y, 0));
      g.add(eave(w, w, y + 0.16, p.roof));
      y += 0.3;
      w *= 0.74;
    }
    g.add(B(0.06, 0.12, 0.06, COL.gold, 0, y, 0));
    g.add(flag(p.cloth, -0.52, 0.26, 0.5, 0.6));
  } else {
    // 三级台阶上的柱廊神殿，红瓦的人字顶，顶上一尊金像
    g.add(B(1.3, 0.08, 1.0, p.wall));
    g.add(B(1.16, 0.08, 0.86, mul(p.wall, 0.94) as Vec3, 0, 0.08, 0));
    g.add(B(0.84, 0.44, 0.5, mul(p.wall, 0.9) as Vec3, 0, 0.16, 0));
    for (const s of [-1, 1]) g.add(columns(6, 0.96, 0.5, p.wall, 0.16, s * 0.34, 0.04));
    g.add(B(1.08, 0.07, 0.8, p.wall, 0, 0.66, 0));
    g.add(PYR(1, 0.02, 0.24, p.roof, 0, 0, 0).scale(1.08, 1, 0.8).translate(0, 0.73, 0));
    g.add(CY(0.035, 0.03, 0.2, COL.gold, 0, 0.95, 0, 6));
    g.add(BALL(0.05, COL.gold, 0, 1.19, 0));
    g.add(flag(p.cloth, -0.56, 0.16, 0.42, 0.6));
  }
  if (tier >= 2) for (const [x, z] of [[-0.56, -0.44], [0.56, -0.44], [-0.56, 0.44], [0.56, 0.44]] as const) g.add(CONE(0.045, 0.16, COL.gold, x, 0.16, z, 4));
  if (tier >= 3) g.add(glow(RING(0.42, 0.022, 1.45, p.glow)));
  return g;
}

/** 一座建筑。level 1–3（台基），tier 1–3（金饰、光环），owner = 这座岛的主人（通用建筑跟着它换材料） */
export function buildingGeo(card: CardType, level: number, tier: number, owner: Empire): Geo {
  const g = card === 'capital' ? capitalGeo(owner, tier) : bodyGeo(card, owner);
  if (card === 'capital') return g;
  const p = PAL[CARD[card].empire ?? owner];
  const lv = Math.max(1, Math.min(3, level));
  // 等级：身子大一圈，脚下垫台基
  const s = 0.82 + 0.1 * lv;
  g.scale(s, s, s);
  const lift = (lv - 1) * 0.07;
  g.translate(0, lift, 0);
  if (lv >= 2) g.add(lathe([[0.86, 0], [0.86, 0.07], [0.8, 0.07]], 6, { col: c(mix(p.wall, COL.stone, 0.4)), capTop: true, capCol: c(mix(p.wall, COL.stone, 0.3)) }));
  if (lv >= 3) {
    g.add(lathe([[0.76, 0.07], [0.76, 0.14], [0.7, 0.14]], 6, { col: c(mix(p.wall, COL.stone, 0.25)), capTop: true, capCol: c(mix(p.wall, COL.stone, 0.2)) }));
    for (let i = 0; i < 6; i++) g.add(CONE(0.05, 0.14, COL.gold, Math.cos((i / 6) * 6.283) * 0.8, 0.07, Math.sin((i / 6) * 6.283) * 0.8, 4));
  }
  // 神格阶：二阶四角立金幡，三阶头顶一圈光环
  if (tier >= 2) for (const [x, z] of [[-0.6, -0.36], [0.6, 0.36]] as const) {
    g.add(CY(0.014, 0.014, 0.5, COL.gold, x, lift, z, 4));
    g.add(B(0.14, 0.2, 0.012, COL.gold, x + 0.08, lift + 0.28, z));
  }
  if (tier >= 3) g.add(glow(RING(0.34, 0.02, lift + topOf(card) * s + 0.2, p.glow)));
  return g;
}
/** 每种建筑大约多高（光环悬在它上面） */
function topOf(card: CardType): number {
  switch (card) {
    case 'obelisk': case 'starring': return 1.5;
    case 'tower': case 'beacon': return 1.15;
    case 'pyramid': case 'bloodaltar': case 'thunder': case 'colossus': return 0.95;
    default: return 0.7;
  }
}

function bodyGeo(card: CardType, owner: Empire): Geo {
  const p: Palette = PAL[CARD[card].empire ?? owner];
  const g = new Geo();
  switch (card) {
    case 'farm': {
      // 几垄田、一道水渠、一间小仓
      for (let i = 0; i < 4; i++) g.add(B(0.62, 0.04, 0.1, i % 2 ? COL.crop : COL.cropGreen, -0.1, 0, -0.42 + i * 0.13));
      g.add(B(0.72, 0.02, 0.07, COL.water, -0.1, 0.005, 0.1));
      for (let i = 0; i < 3; i++) g.add(B(0.1, 0.04, 0.4, i % 2 ? COL.cropGreen : COL.crop, 0.26 + i * 0.12, 0, 0.36));
      g.add(B(0.34, 0.22, 0.28, p.wall, -0.3, 0, 0.36));
      g.add(PYR(1, 0.1, 0.16, p.roof, 0, 0, 0).scale(0.4, 1, 0.34).translate(-0.3, 0.22, 0.36));
      break;
    }
    case 'bronze': {
      // 一座冒红光的炉子、两根烟囱、一块铁砧
      g.add(B(0.62, 0.34, 0.5, p.wall, -0.08, 0, 0, 0.02));
      g.add(B(0.66, 0.05, 0.54, COL.bronze, -0.08, 0.34, 0));
      g.add(CY(0.09, 0.07, 0.74, COL.stoneDark, 0.28, 0, -0.12, 7));
      g.add(CY(0.06, 0.05, 0.5, COL.stoneDark, 0.1, 0, 0.18, 7));
      g.add(glow(B(0.2, 0.14, 0.02, COL.lava, -0.08, 0.04, 0.255)));
      g.add(B(0.22, 0.1, 0.12, COL.bronze, -0.42, 0, 0.3));
      g.add(B(0.1, 0.05, 0.3, COL.bronze, -0.42, 0.1, 0.3));
      break;
    }
    case 'barracks': {
      // 一圈校场、一排营房、一架兵器、一面大旗
      g.add(B(0.96, 0.04, 0.96, mul(COL.sand, 0.85) as Vec3));
      g.add(B(0.84, 0.28, 0.36, p.wall, 0, 0.04, -0.26));
      g.add(PYR(1, 0.3, 0.16, p.roof, 0, 0, 0).scale(0.9, 1, 0.44).translate(0, 0.32, -0.26));
      for (let i = 0; i < 4; i++) g.add(B(0.02, 0.34, 0.02, COL.woodDark, -0.3 + i * 0.12, 0.04, 0.3));
      g.add(B(0.44, 0.02, 0.03, COL.woodDark, -0.12, 0.26, 0.3));
      g.add(flag(p.cloth, 0.4, 0.04, 0.36, 0.72));
      break;
    }
    case 'tower': {
      // 石木高塔，顶上一架转着的弩
      g.add(lathe([[0.28, 0], [0.2, 0.86], [0.3, 0.88], [0.3, 1.0]], 6, { col: [c(p.wall), c(p.wall), c(COL.wood), c(COL.wood)], capTop: true, capCol: c(COL.woodDark) }));
      for (let i = 0; i < 6; i++) g.add(B(0.08, 0.08, 0.08, COL.woodDark, Math.cos((i / 6) * 6.283) * 0.25, 1.0, Math.sin((i / 6) * 6.283) * 0.25));
      g.add(B(0.52, 0.04, 0.05, COL.woodDark, 0.06, 1.06, 0));
      g.add(B(0.04, 0.03, 0.4, COL.wood, 0.2, 1.07, 0));
      g.add(flag(p.cloth, 0, 1.0, -0.18, 0.4));
      break;
    }
    case 'altar': {
      // 一圈石柱，中间悬着一面转着的星盘
      g.add(lathe([[0.62, 0], [0.62, 0.05], [0.5, 0.05]], 12, { col: c(p.wall), capTop: true, capCol: c(mul(p.wall, 0.9) as Vec3) }));
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * 6.283;
        g.add(B(0.09, 0.5, 0.09, p.wall, Math.cos(a) * 0.48, 0.05, Math.sin(a) * 0.48));
        g.add(B(0.13, 0.04, 0.13, p.trim, Math.cos(a) * 0.48, 0.55, Math.sin(a) * 0.48));
      }
      g.add(glow(lathe([[0, 0.5], [0.22, 0.52], [0, 0.54]], 8, { col: c(COL.azure) })));
      g.add(glow(BALL(0.05, COL.white, 0, 0.62, 0)));
      break;
    }
    case 'market': {
      // 镀金穹顶的商馆 + 两顶货栈帐篷
      g.add(B(0.56, 0.3, 0.5, p.wall, -0.14, 0, -0.1, 0.02));
      g.add(BALL(0.26, COL.gold, -0.14, 0.3, -0.1, 0.8));
      g.add(CONE(0.03, 0.14, COL.gold, -0.14, 0.5, -0.1, 5));
      for (const [x, z, col] of [[0.36, 0.3, p.cloth], [0.36, -0.3, p.cloth2]] as const) {
        g.add(B(0.26, 0.14, 0.24, COL.wood, x, 0, z));
        g.add(PYR(0.4, 0.04, 0.18, col, x, 0.14, z));
      }
      for (let i = 0; i < 3; i++) g.add(CY(0.05, 0.05, 0.05 + i * 0.04, COL.gold, -0.36 + i * 0.12, 0, 0.36, 8));
      break;
    }
    case 'pyramid': {
      // 四棱的金色阶梯金字塔，塔尖悬着一块发光的顶；正面（+x）有一道门
      g.add(PYR(1.16, 0.84, 0.26, p.wall));
      g.add(PYR(0.84, 0.52, 0.26, mul(p.roof, 1.0) as Vec3, 0, 0.26, 0));
      g.add(PYR(0.52, 0.16, 0.28, p.roof, 0, 0.52, 0));
      g.add(glow(PYR(0.2, 0, 0.18, p.glow, 0, 0.86, 0)));
      g.add(B(0.03, 0.2, 0.2, p.trim, 0.5, 0, 0));
      g.add(glow(B(0.02, 0.06, 0.06, p.glow, 0.52, 0.22, 0)));
      break;
    }
    case 'obelisk': {
      // 细长的铭文方尖碑，顶上一块蓝金的水晶；脚下三道朝前散开的金线标着它折向哪三个方向
      g.add(B(0.4, 0.08, 0.4, p.wall));
      g.add(PYR(0.2, 0.12, 1.16, p.wall, 0, 0.08, 0));
      for (let i = 0; i < 4; i++) g.add(B(0.205, 0.03, 0.205, p.trim, 0, 0.3 + i * 0.22, 0).scale(1 - i * 0.09, 1, 1 - i * 0.09));
      g.add(glow(PYR(0.14, 0, 0.2, COL.azure, 0, 1.24, 0)));
      for (const a of [-1.047, 0, 1.047]) g.add(glow(B(0.34, 0.012, 0.04, p.glow, 0.36, 0.012, 0).rotY(-a)));
      break;
    }
    case 'tomb': {
      // 黑金的陵庙，门口一尊胡狼头的坐像
      g.add(B(0.84, 0.1, 0.7, COL.black));
      g.add(PYR(1, 0.82, 0.36, COL.obsidian, 0, 0, 0).scale(0.7, 1, 0.56).translate(-0.06, 0.1, 0));
      g.add(B(0.54, 0.05, 0.46, COL.gold, -0.06, 0.46, 0));
      g.add(B(0.02, 0.22, 0.16, COL.gold, 0.3, 0.1, 0));
      // 胡狼：身子、长吻、两只竖耳
      g.add(B(0.14, 0.26, 0.14, COL.black, 0.36, 0.1, 0.24));
      g.add(B(0.2, 0.08, 0.08, COL.black, 0.42, 0.36, 0.24));
      for (const s of [-1, 1]) g.add(CONE(0.025, 0.1, COL.black, 0.34, 0.44, 0.24 + s * 0.035, 4));
      g.add(B(0.15, 0.03, 0.15, COL.gold, 0.36, 0.33, 0.24));
      break;
    }
    case 'ark': {
      // 镀金的圣甲虫基座，上面卧着一尊狮身人面像
      g.add(blob({ size: [0.56, 0.14, 0.42], subdiv: 1, noise: 0, smooth: true, col: c(COL.gold) }).translate(0, 0.12, 0));
      g.add(B(0.02, 0.03, 0.8, p.trim, 0, 0.25, 0));
      g.add(B(0.6, 0.2, 0.26, p.wall, -0.04, 0.24, 0, 0.03));
      g.add(B(0.3, 0.06, 0.3, p.wall, 0.36, 0.24, 0));
      g.add(B(0.16, 0.22, 0.18, p.wall, 0.26, 0.42, 0));
      g.add(B(0.1, 0.24, 0.26, p.trim, 0.2, 0.44, 0));
      g.add(glow(BALL(0.05, p.glow, -0.3, 0.52, 0)));
      break;
    }
    case 'jaguar': {
      // 翡翠羽毛的图腾柱、一间圆的豹皮顶棚屋
      g.add(CY(0.36, 0.36, 0.2, p.wall, -0.1, 0, -0.04, 10));
      g.add(lathe([[0.48, 0.2], [0.26, 0.4], [0, 0.56]], 10, { col: [c(COL.spot), c(COL.spot), c(COL.fur)], smooth: true }).translate(-0.1, 0, -0.04));
      for (let i = 0; i < 9; i++) g.add(BALL(0.045, COL.black, -0.1 + Math.cos(i * 0.7) * (0.36 - (i % 3) * 0.1), 0.28 + (i % 3) * 0.08, -0.04 + Math.sin(i * 0.7) * (0.36 - (i % 3) * 0.1), 0.7));
      g.add(B(0.02, 0.16, 0.16, COL.black, 0.26, 0, -0.04));
      g.add(CY(0.04, 0.04, 0.8, COL.woodDark, 0.42, 0, 0.3, 6));
      for (let i = 0; i < 5; i++) g.add(B(0.03, 0.26, 0.07, i % 2 ? p.cloth2 : p.cloth, 0.42, 0.74, 0.3).rotX((i - 2) * 0.32).translate(0, 0, 0));
      g.add(B(0.1, 0.1, 0.1, p.metal, 0.42, 0.5, 0.3));
      break;
    }
    case 'bloodaltar': {
      // 阶梯的黑曜石祭坛，顶上一团赤红的祭火，身上盘着一条翠金的羽蛇
      let w = 1.1;
      for (let i = 0; i < 3; i++) {
        g.add(B(w, 0.18, w, i % 2 ? p.wall : p.roof, 0, i * 0.18, 0));
        w -= 0.28;
      }
      g.add(B(0.5, 0.02, 0.2, p.cloth2, 0.3, 0, 0).rotZ(0.68).translate(0.24, 0.28, 0));
      g.add(glow(CONE(0.12, 0.3, p.glow, 0, 0.54, 0, 6)));
      g.add(glow(BALL(0.1, COL.lava, 0, 0.58, 0)));
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * 5.2;
        g.add(BALL(0.07, i % 2 ? p.cloth : COL.gold, Math.cos(a) * 0.44, 0.2 + i * 0.045, Math.sin(a) * 0.44));
      }
      break;
    }
    case 'obsidian': {
      // 冒黑烟的火山石窑，口上一汪岩浆，四周紫黑的结晶
      g.add(lathe([[0.6, 0], [0.42, 0.34], [0.2, 0.56], [0.14, 0.6]], 8, { col: [c(p.roof), c(mul(p.roof, 1.3) as Vec3), c(COL.stoneDark), c(COL.black)], radial: [1, 0.9, 1.06, 0.94, 1.04, 0.9, 1, 1.08] }));
      g.add(glow(CY(0.13, 0.13, 0.01, COL.lava, 0, 0.6, 0, 8)));
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * 6.283 + 0.4;
        g.add(PYR(0.1, 0, 0.26 + (i % 2) * 0.12, COL.purple, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5));
      }
      break;
    }
    case 'calendar': {
      // 一面竖着的大圆石历，中间一根发光的指针
      g.add(B(0.7, 0.1, 0.4, p.wall));
      g.add(cyl({ r0: 0.5, r1: 0.5, h: 0.12, sides: 16, col: c(mix(p.wall, COL.stone, 0.5)), smooth: true }).rotX(Math.PI / 2).translate(0, 0.6, -0.06));
      g.add(cyl({ r0: 0.34, r1: 0.34, h: 0.13, sides: 12, col: c(p.wall), smooth: true }).rotX(Math.PI / 2).translate(0, 0.6, -0.065));
      g.add(cyl({ r0: 0.14, r1: 0.14, h: 0.15, sides: 8, col: c(p.cloth2), smooth: true }).rotX(Math.PI / 2).translate(0, 0.6, -0.075));
      g.add(glow(B(0.04, 0.4, 0.02, p.glow, 0, 0.6, 0.09).rotZ(0.6)));
      for (let i = 0; i < 8; i++) g.add(B(0.05, 0.05, 0.02, p.trim, Math.cos((i / 8) * 6.283) * 0.42, 0.575 + Math.sin((i / 8) * 6.283) * 0.42, 0.07));
      break;
    }
    case 'beacon': {
      // 方形的砖石敌楼，顶上一盆火、一柱狼烟
      g.add(PYR(0.62, 0.5, 0.78, p.wall));
      g.add(B(0.62, 0.08, 0.62, mul(p.wall, 0.85) as Vec3, 0, 0.78, 0));
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) g.add(B(0.14, 0.1, 0.14, p.wall, x * 0.24, 0.86, z * 0.24));
      g.add(B(0.02, 0.2, 0.14, COL.woodDark, 0.3, 0, 0));
      g.add(glow(CONE(0.13, 0.3, p.glow, 0, 0.88, 0, 6)));
      for (let i = 0; i < 3; i++) g.add(BALL(0.1 + i * 0.03, mix(COL.black, p.trim, 0.25), 0.04 * i, 1.26 + i * 0.2, 0.03 * i));
      break;
    }
    case 'terracotta': {
      // 赤黑的大营，营前一排整整齐齐的俑
      g.add(B(0.9, 0.3, 0.34, p.trim, 0, 0, -0.28));
      g.add(eave(0.98, 0.44, 0.3, p.roof, 0, -0.28));
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
        g.add(B(0.07, 0.2, 0.07, COL.stoneDark, -0.3 + i * 0.2, 0, 0.14 + j * 0.2));
        g.add(BALL(0.04, COL.stoneDark, -0.3 + i * 0.2, 0.24, 0.14 + j * 0.2));
      }
      g.add(flag(p.cloth, 0.44, 0, 0.4, 0.6));
      break;
    }
    case 'crossbow': {
      // 木台上三张并排的青铜床弩，朝 +x
      g.add(B(0.84, 0.14, 0.84, COL.wood, 0, 0, 0, 0.02));
      for (let i = -1; i <= 1; i++) {
        g.add(B(0.56, 0.06, 0.07, COL.woodDark, 0.02, 0.14 + (i + 1) * 0.01, i * 0.26));
        g.add(B(0.05, 0.05, 0.3, p.metal, 0.24, 0.2, i * 0.26));
        g.add(B(0.3, 0.02, 0.02, COL.black, 0.2, 0.21, i * 0.26));
      }
      g.add(B(0.1, 0.3, 0.6, p.trim, -0.36, 0.14, 0));
      break;
    }
    case 'colossus': {
      // 高高的铸造架，架子里立着半截青铜巨像
      for (const z of [-0.36, 0.36]) g.add(B(0.07, 0.96, 0.07, COL.woodDark, -0.1, 0, z));
      g.add(B(0.1, 0.07, 0.86, COL.woodDark, -0.1, 0.92, 0));
      g.add(B(0.26, 0.42, 0.34, p.metal, 0.02, 0, 0, 0.03));
      g.add(B(0.2, 0.2, 0.44, p.metal, 0.02, 0.42, 0, 0.03));
      g.add(B(0.14, 0.14, 0.14, p.metal, 0.02, 0.62, 0));
      g.add(glow(B(0.02, 0.03, 0.08, p.glow, 0.095, 0.68, 0)));
      g.add(B(0.3, 0.1, 0.3, COL.stoneDark, -0.4, 0, 0.3));
      g.add(glow(B(0.2, 0.01, 0.2, COL.lava, -0.4, 0.1, 0.3)));
      break;
    }
    case 'hoplite': {
      // 圣白的圆坛，坛上立着一圈金盾和一面红旗
      g.add(lathe([[0.62, 0], [0.62, 0.1], [0.52, 0.1], [0.52, 0.18], [0.42, 0.18]], 12, { col: c(p.wall), capTop: true, capCol: c(p.wall) }));
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * 6.283 + 0.3;
        g.add(cyl({ r0: 0.15, r1: 0.15, h: 0.03, sides: 10, col: c(COL.gold), smooth: true }).rotX(Math.PI / 2).rotY(-a + Math.PI / 2).translate(Math.cos(a) * 0.42, 0.34, Math.sin(a) * 0.42));
        g.add(B(0.015, 0.7, 0.015, COL.woodDark, Math.cos(a) * 0.36, 0.18, Math.sin(a) * 0.36));
      }
      g.add(flag(p.cloth2, 0, 0.18, 0, 0.8));
      break;
    }
    case 'thunder': {
      // 白色大理石的柱廊神殿，顶上一颗缠着电的蓝球
      g.add(B(0.96, 0.08, 0.76, p.wall));
      g.add(B(0.6, 0.36, 0.36, mul(p.wall, 0.88) as Vec3, 0, 0.08, 0));
      for (const s of [-1, 1]) g.add(columns(5, 0.76, 0.42, p.wall, 0.08, s * 0.28, 0.04));
      g.add(B(0.9, 0.06, 0.7, p.wall, 0, 0.5, 0));
      g.add(PYR(1, 0.02, 0.2, p.wall, 0, 0, 0).scale(0.9, 1, 0.7).translate(0, 0.56, 0));
      g.add(glow(BALL(0.12, COL.azure, 0, 0.9, 0)));
      g.add(glow(RING(0.2, 0.015, 0.9, COL.white, 10)));
      break;
    }
    case 'starring': {
      // 细高的塔，身上悬着三道天青的环
      g.add(lathe([[0.26, 0], [0.12, 0.3], [0.07, 1.2], [0, 1.34]], 8, { col: [c(p.wall), c(p.wall), c(p.metal), c(p.metal)], smooth: true }));
      for (let i = 0; i < 3; i++) g.add(glow(RING(0.34 - i * 0.07, 0.02, 0.5 + i * 0.3, COL.azure)).rotX((i - 1) * 0.3));
      g.add(glow(BALL(0.06, COL.white, 0, 1.38, 0)));
      break;
    }
    case 'menagerie': {
      // 岩柱围成的兽栏，里面探出三个蛇头
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * 6.283;
        g.add(lathe([[0.12, 0], [0.09, 0.4], [0, 0.52]], 5, { col: [c(COL.stoneDark), c(COL.stone), c(p.wall)], radial: [1, 0.8, 1.1, 0.9, 1] }).translate(Math.cos(a) * 0.52, 0, Math.sin(a) * 0.52));
      }
      g.add(RING(0.52, 0.02, 0.3, COL.iron, 12));
      g.add(BALL(0.3, COL.leafDark, 0, 0.12, 0, 0.6));
      for (const [a, hgt] of [[0.2, 0.62], [2.3, 0.5], [4.3, 0.56]] as const) {
        g.add(CY(0.06, 0.045, hgt, COL.leafDark, Math.cos(a) * 0.14, 0.1, Math.sin(a) * 0.14, 6));
        g.add(B(0.16, 0.08, 0.1, COL.leaf, Math.cos(a) * 0.14 + 0.05, 0.1 + hgt, Math.sin(a) * 0.14));
        g.add(glow(B(0.02, 0.02, 0.06, COL.lava, Math.cos(a) * 0.14 + 0.13, 0.15 + hgt, Math.sin(a) * 0.14)));
      }
      break;
    }
    default:
      g.add(B(0.6, 0.4, 0.6, p.wall));
  }
  return g;
}

/** 长城的一截：从一格的中心伸到相邻一格的中心（长 √3），沿 +x */
export function wallGeo(): Geo {
  const p = PAL.qin;
  const len = Math.sqrt(3);
  const g = B(len, 0.2, 0.2, p.wall, len / 2, 0, 0);
  for (let i = 0; i < 6; i++) g.add(B(0.14, 0.06, 0.22, mul(p.wall, 0.85) as Vec3, 0.15 + i * 0.29, 0.2, 0));
  return g;
}

// ───────────────────────── 兵 ─────────────────────────

export interface UnitLook {
  kind: UnitKind;
  ranged: boolean;
  /** 谁家的兵（颜色、头饰） */
  owner: Empire;
  ally: boolean;
  tier: number;
  bronze: boolean;
  obsidian: boolean;
  thunder: boolean;
  /** 裹着绷带爬起来的 */
  mummy: boolean;
  /** 九头蛇现在几个头 */
  heads: number;
}
export function unitKey(o: UnitLook): string {
  return `${o.kind}|${o.ranged ? 1 : 0}|${o.owner}|${o.ally ? 1 : 0}|${o.tier}|${o.bronze ? 1 : 0}${o.obsidian ? 1 : 0}${o.thunder ? 1 : 0}${o.mummy ? 1 : 0}|${o.heads}`;
}

/** 脚下的底盘：己方白、敌方深红 */
function base(ally: boolean, r = 0.3): Geo {
  const g = CY(r, r, 0.025, ally ? COL.ally : COL.foe, 0, 0, 0, 12);
  g.add(CY(r * 0.72, r * 0.72, 0.028, ally ? mul(COL.ally, 0.55) as Vec3 : mul(COL.foe, 2.2) as Vec3, 0, 0, 0, 12));
  return g;
}
/** 一个小人：腿、身子、头 */
function man(g: Geo, body: Vec3, legs: Vec3, head: Vec3, w = 0.26): void {
  g.add(B(0.09, 0.3, 0.1, legs, 0, 0.02, -0.07));
  g.add(B(0.09, 0.3, 0.1, legs, 0, 0.02, 0.07));
  g.add(B(0.2, 0.34, w, body, 0, 0.32, 0, 0.02));
  g.add(BALL(0.105, head, 0.01, 0.76, 0));
}
/** 一杆长兵器（握在右手，斜向前）：杆 + 刃 */
function polearm(o: UnitLook, len: number, blade: 'spear' | 'halberd' | 'club', x = 0.1, z = 0.17): Geo {
  const steel = o.obsidian ? COL.obsidian : blade === 'club' ? COL.woodDark : COL.steel;
  const g = B(0.028, len, 0.028, COL.woodDark, 0, 0, 0);
  if (blade === 'spear') g.add(PYR(0.07, 0, 0.16, steel, 0, len, 0));
  else if (blade === 'halberd') { g.add(B(0.16, 0.14, 0.02, steel, 0.07, len - 0.2, 0)); g.add(PYR(0.05, 0, 0.14, steel, 0, len, 0)); }
  else g.add(B(0.1, 0.34, 0.035, steel, 0, len - 0.34, 0));
  if (o.obsidian) for (let i = 0; i < 3; i++) g.add(glow(B(0.03, 0.03, 0.045, COL.purple, 0.05, len - 0.3 + i * 0.1, 0)));
  if (o.thunder) g.add(glow(BALL(0.055, COL.azure, 0, len + (blade === 'club' ? 0 : 0.1), 0)));
  return g.rotZ(-0.42).translate(x, 0.3, z);
}
function bow(o: UnitLook): Geo {
  const g = new Geo();
  g.add(B(0.03, 0.2, 0.03, COL.woodDark).rotZ(0.5).translate(0.25, 0.27, 0.17));
  g.add(B(0.03, 0.2, 0.03, COL.woodDark, 0.2, 0.44, 0.17));
  g.add(B(0.03, 0.2, 0.03, COL.woodDark).rotZ(-0.5).translate(0.16, 0.62, 0.17));
  g.add(B(0.012, 0.52, 0.012, COL.white, 0.14, 0.28, 0.17));
  if (o.thunder) g.add(glow(BALL(0.04, COL.azure, 0.27, 0.54, 0.17)));
  return g;
}
/** 披在身上的东西：重甲的肩板、神格阶的金饰、绷带 */
function dress(g: Geo, o: UnitLook, top = 0.66): void {
  if (o.bronze) {
    for (const s of [-1, 1]) g.add(B(0.16, 0.07, 0.12, COL.bronze, 0, top - 0.04, s * 0.17));
    g.add(B(0.03, 0.22, 0.2, COL.bronze, 0.105, top - 0.28, 0));
  }
  if (o.tier >= 2) g.add(B(0.12, 0.03, 0.12, COL.gold, 0.01, top + 0.2, 0));
  if (o.tier >= 3) g.add(glow(BALL(0.035, PAL[o.owner].glow, 0.01, top + 0.3, 0)));
  if (o.mummy) {
    // 裹着绷带爬起来的：从头到脚一身亚麻白，腰上、胸口几道金带，眼睛发金光
    g.add(B(0.225, 0.37, 0.285, COL.linen, 0, 0.31, 0, 0.02));
    for (const s of [-1, 1]) g.add(B(0.1, 0.3, 0.11, COL.linen, 0, 0.02, s * 0.07));
    g.add(B(0.23, 0.035, 0.29, COL.gold, 0, 0.36, 0));
    g.add(B(0.23, 0.035, 0.29, COL.gold, 0, 0.54, 0));
    g.add(B(0.16, 0.16, 0.2, COL.linen, 0.01, 0.69, 0, 0.03));
    g.add(glow(B(0.02, 0.03, 0.12, COL.gold, 0.095, 0.78, 0)));
  }
}

/** 一个步兵 / 弓手 / 近卫：跟着它的帝国换打扮 */
function lineGeo(g: Geo, o: UnitLook, guard: boolean): void {
  const p = PAL[o.owner];
  if (o.owner === 'egypt') {
    // 光膀子、白裙、蓝金的头巾；近战一杆矛一面高盾
    man(g, COL.skin, COL.linen, COL.skin);
    g.add(B(0.21, 0.16, 0.27, COL.linen, 0, 0.26, 0));
    g.add(B(0.16, 0.2, 0.2, p.cloth, -0.03, 0.72, 0));
    g.add(B(0.05, 0.03, 0.22, COL.gold, 0.02, 0.84, 0));
    if (!o.ranged) g.add(lathe([[0.02, 0], [0.13, 0.08], [0.13, 0.36], [0, 0.46]], 6, { col: c(guard ? COL.gold : p.cloth2) }).scale(0.25, 1, 1).translate(0.12, 0.22, -0.18));
  } else if (o.owner === 'aztec') {
    // 赤膊、翡翠腰布、一大把羽毛的头冠；近战一把镶黑曜石的木剑
    man(g, COL.skin, p.cloth, COL.skin);
    g.add(B(0.21, 0.1, 0.27, p.cloth, 0, 0.3, 0));
    for (let i = -2; i <= 2; i++) g.add(B(0.02, 0.24, 0.05, i % 2 ? p.cloth2 : guard ? COL.gold : p.cloth, -0.05, 0.8, 0).rotX(i * 0.3));
    if (!o.ranged) g.add(cyl({ r0: 0.13, r1: 0.13, h: 0.02, sides: 8, col: c(p.cloth2), smooth: true }).rotX(Math.PI / 2).translate(0.1, 0.44, -0.17));
  } else if (o.owner === 'qin') {
    // 玄甲、红领巾、头顶发髻；近战一杆戈
    man(g, p.roof, p.roof, COL.skinPale, 0.27);
    g.add(B(0.21, 0.05, 0.28, p.cloth, 0, 0.6, 0));
    for (let i = 0; i < 3; i++) g.add(B(0.205, 0.02, 0.275, COL.stoneDark, 0, 0.36 + i * 0.08, 0));
    g.add(B(0.06, 0.08, 0.06, COL.black, -0.02, 0.86, 0));
    if (guard) g.add(B(0.02, 0.3, 0.24, p.cloth, -0.11, 0.32, 0));
  } else {
    // 青铜胸甲、白裙、带冠的头盔；近战一面圆盾一杆短矛
    man(g, COL.bronze, COL.white, COL.skinPale);
    g.add(B(0.21, 0.12, 0.27, COL.white, 0, 0.28, 0));
    g.add(B(0.17, 0.09, 0.2, p.metal, 0, 0.8, 0));
    g.add(B(0.2, 0.13, 0.035, guard ? p.cloth2 : p.cloth, -0.02, 0.88, 0));
    if (!o.ranged) g.add(cyl({ r0: 0.15, r1: 0.15, h: 0.025, sides: 10, col: c(p.cloth), smooth: true }).rotX(Math.PI / 2).translate(0.1, 0.46, -0.17));
  }
  if (o.ranged) g.add(bow(o));
  else g.add(polearm(o, o.owner === 'aztec' ? 0.5 : 0.66, o.owner === 'aztec' ? 'club' : o.owner === 'qin' ? 'halberd' : 'spear'));
  if (guard) g.add(B(0.02, 0.34, 0.26, o.owner === 'qin' ? COL.gold : p.cloth2, -0.11, 0.3, 0));
  dress(g, o);
}

/** 一个兵 */
export function unitGeo(o: UnitLook): Geo {
  const p = PAL[o.owner];
  const g = new Geo();
  switch (o.kind) {
    case 'guard':
    case 'line':
      g.add(base(o.ally));
      lineGeo(g, o, o.kind === 'guard');
      break;
    case 'terracotta': {
      // 兵马俑：陶灰的身子、层层的甲片、红领巾、一面长方盾一杆戟
      g.add(base(o.ally, 0.32));
      man(g, COL.stoneDark, COL.stoneDark, COL.stone, 0.28);
      for (let i = 0; i < 4; i++) g.add(B(0.215, 0.025, 0.29, COL.black, 0, 0.34 + i * 0.075, 0));
      g.add(B(0.21, 0.05, 0.29, PAL.qin.cloth, 0, 0.62, 0));
      g.add(B(0.07, 0.07, 0.07, COL.stoneDark, -0.02, 0.86, 0));
      g.add(B(0.03, 0.46, 0.26, PAL.qin.roof, 0.13, 0.2, -0.16));
      g.add(B(0.035, 0.1, 0.1, PAL.qin.cloth, 0.145, 0.38, -0.16));
      g.add(polearm(o, 0.74, 'halberd'));
      dress(g, o);
      break;
    }
    case 'jaguar': {
      // 豹武士：一身黄底黑斑的豹皮、豹头的兜帽、往前探着身子
      g.add(base(o.ally, 0.28));
      const body = new Geo();
      man(body, COL.spot, COL.spot, COL.spot, 0.24);
      for (const [x, y, z] of [[0.1, 0.4, 0.06], [0.1, 0.55, -0.07], [-0.1, 0.46, 0.04], [0.02, 0.5, 0.135], [0.02, 0.4, -0.135], [0, 0.2, 0.125], [0, 0.14, -0.125]] as const) body.add(BALL(0.03, COL.black, x, y, z, 0.9));
      for (const s of [-1, 1]) body.add(CONE(0.035, 0.07, COL.spot, -0.01, 0.84, s * 0.07, 4));
      body.add(B(0.07, 0.05, 0.11, COL.white, 0.1, 0.71, 0));
      body.add(B(0.02, 0.18, 0.03, COL.spot, -0.13, 0.2, 0).rotZ(0.8));
      g.add(body.rotZ(-0.18));
      g.add(polearm(o, 0.46, 'club', 0.16, 0.16));
      dress(g, o, 0.62);
      break;
    }
    case 'hoplite': {
      // 重盾：红披风、一面大金盾、带高冠的头盔、一杆长矛
      g.add(base(o.ally, 0.34));
      man(g, COL.bronze, COL.skinPale, COL.gold, 0.28);
      g.add(B(0.03, 0.44, 0.3, PAL.greece.cloth2, -0.115, 0.22, 0));
      g.add(B(0.24, 0.16, 0.04, PAL.greece.cloth2, -0.02, 0.84, 0));
      g.add(cyl({ r0: 0.22, r1: 0.22, h: 0.03, sides: 12, col: c(COL.gold), smooth: true }).rotX(Math.PI / 2).translate(0.11, 0.46, -0.18));
      g.add(cyl({ r0: 0.08, r1: 0.08, h: 0.035, sides: 8, col: c(PAL.greece.cloth), smooth: true }).rotX(Math.PI / 2).translate(0.11, 0.46, -0.185));
      g.add(polearm(o, 0.86, 'spear'));
      dress(g, o);
      break;
    }
    case 'anubis': {
      // 胡狼守卫：高个子、黑身子、长吻竖耳、金领、一杆权杖
      g.add(base(o.ally, 0.3));
      g.add(B(0.09, 0.36, 0.1, COL.black, 0, 0.02, -0.07));
      g.add(B(0.09, 0.36, 0.1, COL.black, 0, 0.02, 0.07));
      g.add(B(0.2, 0.14, 0.26, COL.gold, 0, 0.32, 0));
      g.add(B(0.18, 0.3, 0.24, COL.black, 0, 0.42, 0, 0.02));
      g.add(B(0.2, 0.05, 0.27, COL.gold, 0, 0.68, 0));
      g.add(B(0.12, 0.12, 0.12, COL.black, 0, 0.74, 0));
      g.add(B(0.16, 0.06, 0.07, COL.black, 0.1, 0.76, 0));
      for (const s of [-1, 1]) g.add(CONE(0.03, 0.13, COL.black, -0.02, 0.86, s * 0.045, 4));
      g.add(glow(B(0.02, 0.02, 0.09, COL.gold, 0.065, 0.81, 0)));
      g.add(polearm(o, 0.84, 'halberd'));
      dress(g, { ...o, mummy: false }, 0.7);
      break;
    }
    case 'sphinx': {
      // 狮身战车：四只轮子的金台上卧着一头人面狮，头戴蓝金头巾
      g.add(base(o.ally, 0.36));
      for (const sx of [-0.22, 0.2]) for (const s of [-1, 1]) g.add(CY(0.11, 0.11, 0.05, COL.woodDark, 0, 0, 0, 10).rotX(Math.PI / 2).translate(sx, 0.11, s * 0.24 - 0.025 * s));
      g.add(B(0.66, 0.06, 0.44, COL.gold, 0, 0.14, 0));
      g.add(B(0.5, 0.2, 0.26, PAL.egypt.wall, -0.04, 0.2, 0, 0.03));
      g.add(B(0.26, 0.07, 0.3, PAL.egypt.wall, 0.26, 0.2, 0));
      g.add(B(0.16, 0.22, 0.18, PAL.egypt.wall, 0.2, 0.38, 0));
      g.add(B(0.1, 0.26, 0.28, PAL.egypt.cloth, 0.14, 0.38, 0));
      g.add(B(0.04, 0.05, 0.3, COL.gold, 0.2, 0.6, 0));
      g.add(glow(BALL(0.06, PAL.egypt.glow, -0.26, 0.46, 0)));
      if (o.tier >= 2) g.add(B(0.68, 0.02, 0.46, PAL.egypt.cloth, 0, 0.2, 0));
      if (o.bronze) g.add(B(0.3, 0.05, 0.3, COL.bronze, -0.06, 0.4, 0));
      if (o.thunder) g.add(glow(BALL(0.05, COL.azure, 0.28, 0.5, 0)));
      if (o.obsidian) g.add(glow(PYR(0.08, 0, 0.14, COL.purple, 0.34, 0.27, 0)));
      break;
    }
    case 'serpent': {
      // 羽蛇：一串翠金相间的身子在半空里盘着，红头、金冠、两排羽翼
      g.add(base(o.ally, 0.3));
      for (let i = 0; i < 9; i++) {
        const t = i / 8;
        const x = -0.5 + t * 0.9, y = 0.5 + Math.sin(t * 5.2) * 0.16, z = Math.cos(t * 5.2) * 0.12;
        g.add(BALL(0.1 - t * 0.02 + (i === 8 ? 0.05 : 0), i === 8 ? PAL.aztec.cloth2 : i % 2 ? PAL.aztec.cloth : COL.gold, x, y, z));
        if (i > 1 && i < 7) for (const s of [-1, 1]) g.add(B(0.05, 0.02, 0.2, i % 2 ? PAL.aztec.cloth2 : PAL.aztec.cloth, x, y + 0.02, z + s * 0.16).rotX(s * 0.3));
      }
      g.add(B(0.14, 0.05, 0.1, PAL.aztec.cloth2, 0.5, 0.42, -0.02));
      for (let i = -1; i <= 1; i++) g.add(B(0.02, 0.16, 0.04, COL.gold, 0.36, 0.62, 0).rotX(i * 0.4));
      g.add(glow(BALL(0.045, COL.lava, 0.56, 0.46, -0.02)));
      if (o.bronze) g.add(B(0.2, 0.04, 0.2, COL.bronze, 0.1, 0.62, 0));
      if (o.thunder) g.add(glow(BALL(0.05, COL.azure, 0.56, 0.6, 0)));
      break;
    }
    case 'colossus': {
      // 青铜巨像：方头方脑的铜人，一杆大戟
      const m = o.mummy ? COL.linen : PAL.qin.metal;
      const dk = mul(m, 0.7) as Vec3;
      g.add(base(o.ally, 0.34));
      g.add(B(0.14, 0.34, 0.15, dk, 0, 0.02, -0.12));
      g.add(B(0.14, 0.34, 0.15, dk, 0, 0.02, 0.12));
      g.add(B(0.3, 0.38, 0.5, m, 0, 0.34, 0, 0.04));
      g.add(B(0.18, 0.16, 0.18, m, 0.02, 0.72, 0));
      g.add(B(0.2, 0.05, 0.22, PAL.qin.roof, 0.02, 0.88, 0));
      for (const s of [-1, 1]) {
        g.add(B(0.15, 0.16, 0.16, o.bronze ? COL.bronze : m, 0, 0.58, s * 0.33));
        g.add(B(0.1, 0.3, 0.1, dk, 0.03, 0.3, s * 0.34));
      }
      g.add(B(0.02, 0.22, 0.3, PAL.qin.cloth, 0.155, 0.4, 0));
      g.add(glow(B(0.02, 0.03, 0.1, PAL.qin.glow, 0.115, 0.79, 0)));
      g.add(polearm(o, 1.0, 'halberd', 0.14, 0.36));
      if (o.tier >= 2) g.add(B(0.32, 0.03, 0.52, COL.gold, 0, 0.7, 0));
      break;
    }
    case 'hydra': {
      // 九头蛇：一团墨绿的身子，掉血越多头越多
      g.add(base(o.ally, 0.36));
      g.add(blob({ size: [0.34, 0.2, 0.3], subdiv: 1, noise: 0, smooth: true, col: c(COL.leafDark) }).translate(-0.06, 0.22, 0));
      g.add(CONE(0.1, 0.4, COL.leafDark, 0, 0, 0, 6).rotZ(1.3).translate(-0.3, 0.2, 0));
      const n = Math.max(1, Math.min(4, o.heads));
      for (let i = 0; i < n; i++) {
        const z = n === 1 ? 0 : (i / (n - 1) - 0.5) * 0.44;
        const hgt = 0.46 + ((i * 7) % 3) * 0.07;
        g.add(CY(0.07, 0.05, hgt, COL.leaf, 0.1, 0.24, z, 6).rotZ(-0.25));
        g.add(B(0.2, 0.09, 0.11, o.bronze ? COL.bronze : COL.leaf, 0.3, 0.2 + hgt, z));
        g.add(glow(B(0.02, 0.025, 0.07, o.thunder ? COL.azure : o.obsidian ? COL.purple : COL.lava, 0.4, 0.25 + hgt, z)));
      }
      break;
    }
  }
  void p;
  return g;
}

/** 弹丸，朝 +x。look：0 箭 1 日炎箭 2 雷箭 3 锯刃箭 4 火球 5 吐息 6 弩矢 */
export function shotGeo(look: number, tower: boolean): Geo {
  const s = tower ? 1.5 : 1;
  if (look === 4) return glow(BALL(0.1 * s, COL.lava));
  if (look === 5) {
    const g = glow(BALL(0.2, COL.lava));
    g.add(glow(BALL(0.13, PAL.aztec.cloth, -0.2, 0, 0)));
    return g;
  }
  const g = B(0.34 * s, 0.02 * s, 0.02 * s, look === 6 ? COL.black : COL.woodDark, 0, -0.01, 0);
  if (look === 1) g.add(glow(B(0.2 * s, 0.04 * s, 0.04 * s, COL.gold, 0.1 * s, -0.02, 0)));
  else if (look === 2) g.add(glow(B(0.2 * s, 0.04 * s, 0.04 * s, COL.azure, 0.1 * s, -0.02, 0)));
  else if (look === 3) g.add(glow(B(0.12 * s, 0.045 * s, 0.045 * s, COL.purple, 0.14 * s, -0.022, 0)));
  else g.add(B(0.07 * s, 0.05 * s, 0.05 * s, COL.white, 0.17 * s, -0.025, 0));
  return g;
}

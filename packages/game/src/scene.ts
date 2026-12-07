// 3D 的世界：自己的六边形岛在近处，身后一片扇形的陆地伸向三座对手的城；仗就在岛和城之间的那条长地上打。
// 四个机位：建造（高俯视，岛占画面一半）、仪式（同一个角度凑近一点，看连锁一波一波点亮）、侦察（看对手的城）、
// 开战（压低、横过来看——己方在左，对手在右）。
// 这里只管画和拾取：岛是什么样、兵在哪、谁打了谁，全读内核；内核的战场 20 步/秒，画面在两步之间插值。
import { buildEnvMap, skyEnv } from '@dream/engine';
import type { Instance, Material, Mesh, Renderer } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { Geo, MAT_GLOW, box, buildMesh, cyl, lathe } from '@dream/procgen';
import { BATTLE_DT, CARD, DIRS, GIANT_KINDS, HEX_COUNT, TUNE, hexXZ } from '@hex/kernel';
import type { Battle, BattleEvent, Board, CardType, Empire, PulseKind, Shot, Terrain, Unit } from '@hex/kernel';
import { TILE_H, buildingGeo, shotGeo, tileGeo, unitGeo, unitKey, wallGeo } from './models';
import type { UnitLook } from './models';
import { COL, PAL } from './theme';

type M4 = Float32Array;
/** 平移 × 绕 y × 绕 x × 绕 z × 缩放 */
function trs(out: M4, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, s = 1, sy = s, sz = s): M4 {
  const cy = Math.cos(ry), sY = Math.sin(ry), cx = Math.cos(rx), sX = Math.sin(rx), cz = Math.cos(rz), sZ = Math.sin(rz);
  const r00 = cy * cz + sY * sX * sZ, r01 = -cy * sZ + sY * sX * cz, r02 = sY * cx;
  const r10 = cx * sZ, r11 = cx * cz, r12 = -sX;
  const r20 = -sY * cz + cy * sX * sZ, r21 = sY * sZ + cy * sX * cz, r22 = cy * cx;
  out[0] = r00 * s; out[1] = r10 * s; out[2] = r20 * s; out[3] = 0;
  out[4] = r01 * sy; out[5] = r11 * sy; out[6] = r21 * sy; out[7] = 0;
  out[8] = r02 * sz; out[9] = r12 * sz; out[10] = r22 * sz; out[11] = 0;
  out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
  return out;
}

/** 战场从离岛心这么远的地方开始 */
const R0 = 6.4;
const L = TUNE.fieldLen;
/** 三座对手的城在哪个方向（度；0 = +x，-90 = 画面上方） */
const RIVAL_DEG = [-128, -90, -52];
const RIVAL_DIST = R0 + L + 6.2;
const UNIT_SCALE = 1.25;
/** 六个方向在平面上的角度（atan2(z, x)） */
const DIR_ANGLE: readonly number[] = DIRS.map(([q, r]) => Math.atan2(Math.sqrt(3) * (r + q / 2), 1.5 * q));
/** 各种脉冲的颜色 */
export const PULSE_COL: Readonly<Record<PulseKind, Vec3>> = { pulse: [0.75, 1.5, 0.45], beam: [1.9, 1.5, 0.45], wall: [1.9, 0.7, 0.3], link: [0.5, 1.3, 2.0], blood: [1.9, 0.25, 0.25], royal: [2.0, 1.75, 1.1] };

export type View = 'build' | 'ritual' | 'muster' | 'battle' | 'scout';

interface HexView {
  tile: Instance | null;
  tileKey: string;
  house: Instance | null;
  houseKey: string;
  /** 建筑刚变过（放下、升级、被脉冲点到）：弹一下 */
  pop: number;
  card: CardType | null;
  level: number;
  rot: number;
  x: number;
  z: number;
  y: number;
}
interface Island {
  hexes: HexView[];
  ox: number;
  oz: number;
  empire: Empire;
  tier: number;
  ally: boolean;
  base: Instance | null;
  baseKey: string;
  walls: Instance[];
  links: Instance[];
  dim: number;
}
export interface IslandExtras {
  walls: readonly (readonly number[])[];
  links: readonly (readonly [number, number])[];
}
interface UnitView {
  inst: Instance;
  key: string;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  tick: number;
  seed: number;
}
interface ShotView {
  inst: Instance;
  shot: Shot;
}

export interface Fx {
  miracles: { side: 0 | 1; empire: Empire }[];
  deaths: number;
  hits: number;
  shots: number[];
  heavy: number;
  beams: number;
  bolts: number;
  chains: number;
  bursts: number;
  revives: number;
  blocks: number;
  turns: number;
  bounty: number;
}

export class World {
  private readonly mats: Material[];
  private readonly meshes = new Map<string, Mesh>();
  private readonly player: Island;
  private readonly rivals: Island[] = [];
  private readonly units = new Map<number, UnitView>();
  private shots: ShotView[] = [];
  /** 巨像、精英头顶的血条：每个三条（底、血、盾） */
  private readonly hpBars: Instance[] = [];
  private hpBarsUsed = 0;
  private readonly bars: Instance[] = [];
  private barsUsed = 0;
  private readonly pillars: Instance[] = [];
  private readonly hoverRing: Instance;
  private readonly selectRing: Instance;
  private readonly dragRing: Instance;
  private readonly arrow: Instance;
  private readonly m = new Float32Array(16);
  private time = 0;
  view: View = 'build';
  private rival = 1;
  private readonly goal = { target: [0, 0, 0.3] as Vec3, pitch: 0.94, yaw: 0, distance: 26 };
  private battleDistance = 32;
  /** 机位跟得多快（出营列阵时跟着倍速走，快进的时候镜头也得到位） */
  camRate = 1;
  private aspectFit = 1;
  private battleTick = -1;
  private warmQueue: UnitLook[] = [];

  private constructor(
    private readonly r: Renderer,
    private readonly tex: Readonly<Record<string, ImageBitmap>>,
    playerEmpire: Empire,
  ) {
    const mk = (o: Parameters<Renderer['createMaterial']>[0]): Material => r.createMaterial({ kind: 'pbr', baseColor: [1, 1, 1, 1], outline: false, roughness: 0.78, specular: 0.04, envScale: 0.5, ...o });
    this.mats = [mk({ name: 'solid' }), mk({ name: 'card', doubleSided: true }), mk({ name: 'glow', unlit: true, emissive: [0.9, 0.9, 0.9] })];
    this.buildLand();
    this.player = this.makeIsland(0, 0, playerEmpire, true);
    const ring = lathe([[0.86, 0], [0.97, 0], [0.97, 0.03], [0.86, 0.03]], 6, { col: [1, 1, 1], mat: MAT_GLOW });
    const ringMesh = this.mesh('ring', ring);
    this.hoverRing = r.addStatic(ringMesh, { castShadow: false });
    this.selectRing = r.addStatic(ringMesh, { castShadow: false });
    this.dragRing = r.addStatic(ringMesh, { castShadow: false });
    this.hoverRing.visible = false;
    this.selectRing.visible = false;
    this.dragRing.visible = false;
    const arrow = new Geo();
    for (let i = 0; i < 5; i++) arrow.add(cyl({ r0: 0.34, r1: 0, h: 0.7, sides: 3, col: [1, 1, 1] }).setMat(MAT_GLOW).rotZ(-Math.PI / 2).scale(1, 0.12, 1).translate(i * 1.5, 0.06, 0));
    this.arrow = r.addStatic(this.mesh('arrow', arrow), { castShadow: false });
    this.arrow.visible = false;
  }

  static create(r: Renderer, tex: Readonly<Record<string, ImageBitmap>>, playerEmpire: Empire): World {
    applyLook(r);
    return new World(r, tex, playerEmpire);
  }

  private mesh(key: string, g: Geo | (() => Geo)): Mesh {
    let m = this.meshes.get(key);
    if (m === undefined) {
      // 建筑、兵、地块的明暗烘在顶点上（屏幕空间的遮蔽在这么远的镜头下会在大平地上出横纹，关掉了）
      const baked = key.startsWith('house|') || key.startsWith('unit|') || key.startsWith('tile|');
      m = this.r.createMesh(buildMesh(typeof g === 'function' ? g() : g, key, { ao: baked ? { rays: 10, distance: 0.45, ground: key.startsWith('tile|') ? null : 0 } : false }), this.mats);
      this.meshes.set(key, m);
    }
    return m;
  }

  // ───────────────────────── 陆地和海 ─────────────────────────

  private dir(k: number): [number, number] {
    const a = (RIVAL_DEG[k]! * Math.PI) / 180;
    return [Math.cos(a), Math.sin(a)];
  }
  /** 战场坐标（fx 沿进攻方向 0–30，fz 横向）→ 世界 */
  fieldToWorld(k: number, fx: number, fz: number): [number, number] {
    const [dx, dz] = this.dir(k);
    return [dx * (R0 + fx) - dz * fz, dz * (R0 + fx) + dx * fz];
  }
  private rivalCenter(k: number): [number, number] {
    const [dx, dz] = this.dir(k);
    return [dx * RIVAL_DIST, dz * RIVAL_DIST];
  }

  private buildLand(): void {
    const r = this.r;
    const sea = new Geo();
    sea.quad([-260, -0.3, 200], [260, -0.3, 200], [260, -0.3, -260], [-260, -0.3, -260], [COL.sea[0], COL.sea[1], COL.sea[2]]);
    const seaMat = r.createMaterial({ name: 'sea', kind: 'pbr', baseColor: [1, 1, 1, 1], roughness: 0.22, specular: 0.08, envScale: 0.9, outline: false });
    r.addStatic(r.createMesh(buildMesh(sea, 'sea', { ao: false }), [seaMat]), { castShadow: false, terrain: true });
    // 身后扇形的陆地（三条战场都在这片地上）
    const land = new Geo();
    const sand: [number, number, number] = [COL.sand[0], COL.sand[1], COL.sand[2]];
    const groundImg = this.tex.ground;
    const fan = new Geo();
    const a0 = (-158 * Math.PI) / 180, a1 = (-22 * Math.PI) / 180, seg = 28, rIn = 4.2, rOut = RIVAL_DIST + 9;
    for (let i = 0; i < seg; i++) {
      const t0 = a0 + ((a1 - a0) * i) / seg, t1 = a0 + ((a1 - a0) * (i + 1)) / seg;
      const p = (t: number, rad: number, y: number): [number, number, number] => [Math.cos(t) * rad, y, Math.sin(t) * rad];
      const uv = (t: number, rad: number): [number, number] => [(Math.cos(t) * rad) / 14, (Math.sin(t) * rad) / 14];
      fan.quad(p(t0, rIn, 0), p(t1, rIn, 0), p(t1, rOut, 0), p(t0, rOut, 0), [1, 1, 1], undefined, [uv(t0, rIn), uv(t1, rIn), uv(t1, rOut), uv(t0, rOut)]);
      land.quad(p(t0, rOut, 0), p(t1, rOut, 0), p(t1, rOut + 0.6, -0.3), p(t0, rOut + 0.6, -0.3), sand);
    }
    for (const t of [a0, a1]) {
      const s = t === a0 ? 1 : -1;
      const n: [number, number] = [-Math.sin(t) * s, Math.cos(t) * s];
      const q = (rad: number, off: number, y: number): [number, number, number] => [Math.cos(t) * rad - n[0] * off, y, Math.sin(t) * rad - n[1] * off];
      if (s > 0) land.quad(q(rIn, 0, 0), q(rOut, 0, 0), q(rOut, 0.6, -0.3), q(rIn, 0.6, -0.3), sand);
      else land.quad(q(rOut, 0, 0), q(rIn, 0, 0), q(rIn, 0.6, -0.3), q(rOut, 0.6, -0.3), sand);
    }
    const groundPx = paint(512, 512, (g) => {
      if (groundImg !== undefined) {
        // 生成的草地偏亮偏黄：压暗、压灰一点，兵和旗子才跳得出来
        g.drawImage(groundImg, 0, 0, 512, 512);
        g.fillStyle = 'rgba(52,64,46,0.42)';
        g.fillRect(0, 0, 512, 512);
        return;
      }
      g.fillStyle = '#8F9460';
      g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 2600; i++) {
        g.fillStyle = `rgba(${Math.random() < 0.5 ? '96,112,58' : '150,146,96'},${0.08 + Math.random() * 0.2})`;
        const s = 3 + Math.random() * 14;
        g.fillRect(Math.random() * 512, Math.random() * 512, s, s * (0.4 + Math.random()));
      }
    });
    const groundMat = r.createMaterial({ name: 'ground', kind: 'pbr', baseColor: [1, 1, 1, 1], texture: r.createTextureFromPixels(groundPx.pixels, 512, 512, true), roughness: 0.95, specular: 0.02, envScale: 0.2, outline: false });
    r.addStatic(r.createMesh(buildMesh(fan, 'fan', { ao: false }), [groundMat]), { castShadow: false, terrain: true });
    r.addStatic(this.mesh('land', land), { castShadow: false, terrain: true });
    // 战场上零星的石头和草丛（让地面有点东西，也好判断远近）
    const deco = new Geo();
    let s = 12345;
    const rnd = (): number => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 150; i++) {
      const t = a0 + 0.1 + rnd() * (a1 - a0 - 0.2), rad = 7 + rnd() * (rOut - 9);
      const x = Math.cos(t) * rad, z = Math.sin(t) * rad;
      if (rnd() < 0.4) deco.add(lathe([[0.16 + rnd() * 0.16, 0], [0.1, 0.12 + rnd() * 0.1], [0, 0.2]], 5, { col: [COL.stone[0], COL.stone[1], COL.stone[2]], radial: [1, 0.7, 1.1, 0.8, 1] }).translate(x, 0, z));
      else deco.add(cyl({ r0: 0.14 + rnd() * 0.14, r1: 0.04, h: 0.06 + rnd() * 0.07, sides: 5, col: [COL.leafDark[0] * 1.3, COL.leafDark[1] * 1.3, COL.leafDark[2] * 1.2] }).translate(x, 0, z));
    }
    r.addStatic(this.mesh('deco', deco), { castShadow: false, terrain: true });
  }

  // ───────────────────────── 岛 ─────────────────────────

  private makeIsland(ox: number, oz: number, empire: Empire, ally: boolean): Island {
    const hexes: HexView[] = [];
    for (let i = 0; i < HEX_COUNT; i++) {
      const [x, z] = hexXZ(i);
      hexes.push({ tile: null, tileKey: '', house: null, houseKey: '', pop: 0, card: null, level: 0, rot: 0, x: ox + x, z: oz + z, y: 0 });
    }
    return { hexes, ox, oz, empire, tier: 1, ally, base: null, baseKey: '', walls: [], links: [], dim: 1 };
  }

  private placeHouse(isl: Island, v: HexView): void {
    if (v.house === null || v.card === null) return;
    // 刚变过的弹一下：先鼓起来再落回去
    const k = 1 + 0.3 * Math.sin(Math.min(1, v.pop) * Math.PI);
    const s = v.card === 'capital' ? (isl.ally ? 1.25 : 1.4) : 1;
    const ry = CARD[v.card].orient === 'dir' ? -DIR_ANGLE[((v.rot % 6) + 6) % 6]! : isl.ally ? 0 : Math.PI;
    v.house.setMatrix(trs(this.m, v.x, v.y, v.z, ry, 0, 0, s * k, s * (2 - k), s * k));
  }

  /** 把一座岛画成 board 的样子（只动变了的格子） */
  private syncIsland(isl: Island, board: Board, tier: number, extras: IslandExtras, animate: boolean): void {
    const pal = PAL[isl.empire];
    // 岛脚下的台：帝国的地色
    if (isl.baseKey !== isl.empire) {
      isl.base?.remove();
      const g = lathe([[5.75, -0.3], [5.35, 0.0], [0, 0.0]], 24, { col: [pal.shore[0], pal.shore[1], pal.shore[2]], capTop: true, smooth: true });
      isl.base = this.r.addStatic(this.mesh(`base|${isl.empire}`, g), { castShadow: false, terrain: true });
      isl.base.setMatrix(trs(this.m, isl.ox, isl.ally ? -0.02 : 0.012, isl.oz));
      isl.baseKey = isl.empire;
      for (const v of isl.hexes) { v.tileKey = '~'; v.houseKey = '~'; }
    }
    if (isl.tier !== tier) {
      isl.tier = tier;
      for (const v of isl.hexes) v.houseKey = '~';
    }
    for (let i = 0; i < HEX_COUNT; i++) {
      const h = board.hexes[i]!;
      const v = isl.hexes[i]!;
      const built = h.card !== null && h.unlocked;
      const terrain: Terrain = h.terrain;
      const tk = `${terrain}|${built ? 1 : 0}|${i % 3}|${h.unlocked ? 1 : 0}`;
      if (tk !== v.tileKey) {
        v.tile?.remove();
        v.tile = this.r.addStatic(this.mesh(`tile|${terrain}|${built ? 1 : 0}|${i % 3}|${isl.empire}`, () => tileGeo(terrain, i % 3, built, pal.ground)), { castShadow: true, terrain: true });
        v.tileKey = tk;
        const lift = h.unlocked ? 0 : -0.16;
        v.y = TILE_H[terrain] + lift;
        v.tile.setMatrix(trs(this.m, v.x, lift, v.z));
        if (!h.unlocked) v.tile.setTint(0.36, 0.42, 0.5);
        else v.tile.setTint(isl.dim, isl.dim, isl.dim);
      }
      const hk = built ? `${h.card}|${h.level}|${tier}` : '';
      if (hk !== v.houseKey) {
        v.house?.remove();
        v.house = null;
        if (built) {
          const card = h.card as CardType, level = h.level;
          v.house = this.r.addStatic(this.mesh(`house|${card}|${level}|${tier}|${isl.empire}`, () => buildingGeo(card, level, tier, isl.empire)), { castShadow: true });
          v.house.setTint(isl.dim, isl.dim, isl.dim);
          if (animate) v.pop = 1;
        }
        v.houseKey = hk;
      }
      v.card = built ? h.card : null;
      v.level = h.level;
      v.rot = h.rot;
      this.placeHouse(isl, v);
    }
    // 长城：墙上相邻的两格之间立一截
    const wallMesh = this.mesh('house|wall', () => wallGeo());
    let n = 0;
    for (const w of extras.walls) {
      for (let k = 0; k + 1 < w.length; k++) {
        const a = isl.hexes[w[k]!]!, b = isl.hexes[w[k + 1]!]!;
        let inst = isl.walls[n];
        if (inst === undefined) {
          inst = this.r.addStatic(wallMesh, { castShadow: true });
          isl.walls.push(inst);
        }
        n++;
        inst.visible = true;
        inst.setTint(isl.dim, isl.dim, isl.dim);
        inst.setMatrix(trs(this.m, a.x, Math.min(a.y, b.y) - 0.02, a.z, -Math.atan2(b.z - a.z, b.x - a.x)));
      }
    }
    for (let i = n; i < isl.walls.length; i++) isl.walls[i]!.visible = false;
    // 星环塔的光桥
    const barMesh = this.mesh('bar', () => box([1, 0.03, 1], { col: [1, 1, 1], base: true }).setMat(MAT_GLOW));
    n = 0;
    for (const [from, to] of extras.links) {
      const a = isl.hexes[from]!, b = isl.hexes[to]!;
      let inst = isl.links[n];
      if (inst === undefined) {
        inst = this.r.addStatic(barMesh, { castShadow: false });
        isl.links.push(inst);
      }
      n++;
      const dx = b.x - a.x, dz = b.z - a.z;
      inst.visible = true;
      inst.setMatrix(trs(this.m, (a.x + b.x) / 2, Math.max(a.y, b.y) + 1.05, (a.z + b.z) / 2, Math.atan2(-dz, dx), 0, 0, Math.hypot(dx, dz), 1.6, 0.05));
      inst.setTint(0.5 * isl.dim, 1.3 * isl.dim, 2.0 * isl.dim);
    }
    for (let i = n; i < isl.links.length; i++) isl.links[i]!.visible = false;
  }

  setPlayer(board: Board, empire: Empire, tier: number, extras: IslandExtras, animate = true): void {
    this.player.empire = empire;
    this.syncIsland(this.player, board, tier, extras, animate);
  }

  setRivals(list: readonly { board: Board; empire: Empire; tier: number; alive: boolean; extras: IslandExtras }[]): void {
    list.forEach((rv, k) => {
      let isl = this.rivals[k];
      const [cx, cz] = this.rivalCenter(k);
      if (isl === undefined) {
        isl = this.makeIsland(cx, cz, rv.empire, false);
        this.rivals[k] = isl;
      }
      isl.empire = rv.empire;
      // 被征服的城：整座暗下去
      const dim = rv.alive ? 1 : 0.32;
      if (dim !== isl.dim) {
        isl.dim = dim;
        for (const v of isl.hexes) { v.tileKey = '~'; v.houseKey = '~'; }
      }
      this.syncIsland(isl, rv.board, rv.tier, rv.extras, false);
    });
  }

  // ───────────────────────── 高亮 ─────────────────────────

  /** 悬停 / 选中 / 正拖着的格子（-1 = 没有）；color 是悬停圈的颜色（能放 = 绿，不能放 = 红，平常 = 白） */
  setCursor(hover: number, selected: number, color: Vec3, drag = -1): void {
    const put = (inst: Instance, i: number, c: Vec3, lift: number): void => {
      inst.visible = i >= 0;
      if (i < 0) return;
      const v = this.player.hexes[i]!;
      inst.setMatrix(trs(this.m, v.x, v.y + lift, v.z));
      inst.setTint(c[0] * 1.6, c[1] * 1.6, c[2] * 1.6);
    };
    put(this.hoverRing, hover, color, 0.012);
    put(this.selectRing, selected, [1, 0.78, 0.3], 0.02);
    put(this.dragRing, drag, [0.5, 0.9, 1.3], 0.03);
  }

  /** 画一批贴地的光条：试放时的脉冲走向、朝向的示意 */
  setLinks(links: readonly { a: number; b: number; color: Vec3; width?: number; lift?: number }[]): void {
    const mesh = this.mesh('bar', () => box([1, 0.03, 1], { col: [1, 1, 1], base: true }).setMat(MAT_GLOW));
    let n = 0;
    const pulse = 0.8 + 0.2 * Math.sin(this.time * 6);
    for (const l of links) {
      const a = this.player.hexes[l.a]!, b = this.player.hexes[l.b]!;
      let inst = this.bars[n];
      if (inst === undefined) {
        inst = this.r.addStatic(mesh, { castShadow: false });
        this.bars.push(inst);
      }
      n++;
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      inst.visible = true;
      inst.setMatrix(trs(this.m, (a.x + b.x) / 2, Math.max(a.y, b.y) + (l.lift ?? 0.07), (a.z + b.z) / 2, Math.atan2(-dz, dx), 0, 0, Math.max(0.2, len - 0.7), 1, l.width ?? 0.09));
      inst.setTint(l.color[0] * pulse, l.color[1] * pulse, l.color[2] * pulse);
    }
    for (let i = n; i < this.barsUsed; i++) this.bars[i]!.visible = false;
    this.barsUsed = n;
  }

  /** 金色光柱：手里这张牌叠上去能升级的那些建筑 */
  setPillars(list: readonly number[]): void {
    // 一圈贴地的金环 + 四根细细的光柱：看得见后面的建筑
    const mesh = this.mesh('pillar', () => {
      const g = lathe([[0.74, 0.02], [0.86, 0.02], [0.86, 0.06], [0.74, 0.06]], 6, { col: [1, 1, 1], mat: MAT_GLOW });
      for (let i = 0; i < 6; i++) g.add(cyl({ r0: 0.035, r1: 0.01, h: 2.4, sides: 4, col: [1, 1, 1] }).setMat(MAT_GLOW).translate(Math.cos((i / 6) * 6.283) * 0.8, 0.04, Math.sin((i / 6) * 6.283) * 0.8));
      return g;
    });
    const pulse = 0.9 + 0.3 * Math.sin(this.time * 5);
    list.forEach((i, n) => {
      let inst = this.pillars[n];
      if (inst === undefined) {
        inst = this.r.addStatic(mesh, { castShadow: false });
        this.pillars.push(inst);
      }
      const v = this.player.hexes[i]!;
      inst.visible = true;
      inst.setMatrix(trs(this.m, v.x, v.y, v.z));
      inst.setTint(1.5 * pulse, 1.1 * pulse, 0.3 * pulse);
    });
    for (let i = list.length; i < this.pillars.length; i++) this.pillars[i]!.visible = false;
  }

  // ───────────────────────── 仪式 ─────────────────────────

  /** 一道脉冲从 from 打到 to：一道光、一把火星、那座建筑弹一下 */
  pulse(from: number, to: number, kind: PulseKind, ok: boolean): void {
    const a = this.player.hexes[from]!, b = this.player.hexes[to]!;
    const c = PULSE_COL[kind];
    // 光束和王令是从高处射出去的粗光；别的是贴着房顶的脉冲
    const ray = kind === 'beam' || kind === 'royal';
    const lift = kind === 'link' ? 1.1 : ray ? 0.75 : 0.45;
    this.r.beams.flash([a.x, a.y + lift, a.z], [b.x, b.y + lift, b.z], { color: c, width: ray ? 0.22 : 0.14, life: 0.34 });
    if (!ok) return;
    b.pop = 1;
    this.r.particles.burst({ position: [b.x, b.y + 0.5, b.z], count: 12, speed: [0.8, 2.6], life: [0.3, 0.7], size: [0.04, 0.1], spread: 1.2, radius: 0.3, color: [c[0], c[1], c[2], 1], colorEnd: [c[0] * 0.5, c[1] * 0.5, c[2] * 0.5, 0], gravity: 3, drag: 1.4, additive: 1, shape: 'spark', stretch: 0.02, priority: 1 });
  }
  /** 起点亮一下 */
  spark(hex: number, color: Vec3, big = false): void {
    const v = this.player.hexes[hex]!;
    v.pop = 1;
    this.r.lights.flash({ position: [v.x, v.y + 1.2, v.z], color: [color[0], color[1], color[2]], intensity: big ? 4 : 2.2, radius: big ? 7 : 4.5, life: 0.4 });
  }

  // ───────────────────────── 机位和拾取 ─────────────────────────

  /** 开战前按两边的人数定机位远近：人少就凑近看，人多再拉远 */
  setBattleSize(units: number): void {
    this.battleDistance = 22 + 10 * Math.min(1, Math.max(0, (units - 30) / 170));
  }

  /** zoom：战场机位再拉远多少倍（出营列阵时拉远一点，把两边的岛都收进来） */
  setView(view: View, rival: number, snap = false, zoom = 1): void {
    this.view = view;
    this.rival = rival;
    const g = this.goal;
    const [dx, dz] = this.dir(rival);
    const a = Math.atan2(dz, dx);
    if (view === 'build' || view === 'ritual') {
      g.target = [0, 0, 0.35];
      g.pitch = ((view === 'ritual' ? 50 : 54) * Math.PI) / 180;
      g.yaw = 0;
      g.distance = view === 'ritual' ? 22.5 : 26;
      this.shadowBox(0, 0, 7.5);
    } else if (view === 'muster') {
      // 出营：机位还留在自己岛上，往战场那一侧偏一点、压低一点，看各座兵营往外出兵
      g.target = [dx * 3.4, 0, dz * 3.4 + 0.35];
      g.pitch = (45 * Math.PI) / 180;
      g.yaw = 0;
      g.distance = 25;
      this.shadowBox(dx * 3.4, dz * 3.4, 12);
    } else if (view === 'scout') {
      const [cx, cz] = this.rivalCenter(rival);
      g.target = [cx, 0, cz + 0.35];
      g.pitch = (54 * Math.PI) / 180;
      g.yaw = 0;
      g.distance = 26;
      this.shadowBox(cx, cz, 7.5);
    } else {
      const [cx, cz] = this.fieldToWorld(rival, L / 2 - 0.5, 2.6);
      g.target = [cx, 0, cz];
      g.pitch = (34 * Math.PI) / 180;
      // 横过来看：屏幕右边 = 进攻方向；再往己方这头偏一点，对手的城落在右上角的远处
      g.yaw = -a - 0.1;
      g.distance = this.battleDistance * zoom;
      this.shadowBox(cx, cz, zoom > 1 ? 27 : 19);
    }
    // 给前往战场的箭头指个方向（建造时看得见）
    const [ax, az] = this.fieldToWorld(rival, -0.2, 0);
    this.arrow.setMatrix(trs(this.m, ax, 0.02, az, -a));
    this.arrow.visible = view === 'build';
    this.arrow.setTint(1.6, 0.5, 0.25);
    if (snap) this.applyCamera(1);
  }

  private shadowBox(cx: number, cz: number, half: number): void {
    this.r.shadow.bounds = { min: [cx - half, -0.5, cz - half], max: [cx + half, 4, cz + half] };
  }

  private applyCamera(k: number): void {
    const c = this.r.camera, g = this.goal;
    for (let i = 0; i < 3; i++) c.target[i] = c.target[i]! + (g.target[i]! - c.target[i]!) * k;
    c.pitch += (g.pitch - c.pitch) * k;
    let dy = g.yaw - c.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    c.yaw += dy * k;
    c.distance += (g.distance * this.aspectFit - c.distance) * k;
  }

  /** 屏幕上这一点指着自己岛上的哪一格（-1 = 没有） */
  pickHex(px: number, py: number, w: number, h: number): number {
    if (this.view !== 'build') return -1;
    const p = this.r.camera.screenToGround(px, py, w, h, 0.3);
    if (p === null) return -1;
    let best = -1, bd = 0.9;
    for (let i = 0; i < HEX_COUNT; i++) {
      const v = this.player.hexes[i]!;
      const d = Math.hypot(v.x - p[0], v.z - p[2]);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  /** 屏幕上这一点指着战场的哪里（战场坐标），不在战场上返回 null */
  pickField(px: number, py: number, w: number, h: number): [number, number] | null {
    const p = this.r.camera.screenToGround(px, py, w, h, 0.02);
    if (p === null) return null;
    const [dx, dz] = this.dir(this.rival);
    const fx = p[0] * dx + p[2] * dz - R0, fz = -p[0] * dz + p[2] * dx;
    if (fx < -1 || fx > L + 1 || Math.abs(fz) > TUNE.fieldHalf + 2) return null;
    return [Math.max(0, Math.min(L, fx)), fz];
  }
  /** 自己岛上一格的顶在屏幕上的位置 */
  hexScreen(i: number, w: number, h: number, lift = 0.9): { x: number; y: number } {
    const v = this.player.hexes[i]!;
    const p = this.r.camera.worldToScreen([v.x, v.y + lift, v.z], w, h);
    return { x: p.x, y: p.y };
  }
  fieldScreen(fx: number, fz: number, w: number, h: number, y = 0): { x: number; y: number } {
    const [x, z] = this.fieldToWorld(this.rival, fx, fz);
    const p = this.r.camera.worldToScreen([x, y, z], w, h);
    return { x: p.x, y: p.y };
  }

  // ───────────────────────── 战场 ─────────────────────────

  private look(u: Unit, b: Battle): UnitLook {
    const st = b.sides[u.side];
    return { kind: u.kind, ranged: u.ranged && u.kind !== 'serpent', owner: st.empire, ally: u.side === 0, tier: st.tier, bronze: u.tr.bronze > 0, obsidian: u.tr.obsidian > 0, thunder: u.tr.thunder > 0, mummy: u.mummy, heads: u.kind === 'hydra' ? u.heads : 1 };
  }

  /** 这一仗会用到的兵的网格先排上队（仪式那一两秒里每帧搭几个），免得开战那一下现搭卡一下 */
  prewarm(b: Battle): void {
    const seen = new Set<string>();
    this.warmQueue = [];
    for (const u of b.units) {
      const o = this.look(u, b);
      const variants: UnitLook[] = [o];
      if (u.revive > 0) variants.push({ ...o, mummy: true });
      if (u.kind === 'hydra') for (let h = 2; h <= 4; h++) variants.push({ ...o, heads: h });
      for (const v of variants) {
        const k = unitKey(v);
        if (seen.has(k) || this.meshes.has(`unit|${k}`)) continue;
        seen.add(k);
        this.warmQueue.push(v);
      }
    }
  }

  /** 两军列好了阵的那一下：两边阵前各扬一把自己帝国颜色的尘、亮一下（号声由外壳放） */
  standoff(b: Battle): void {
    for (const side of [0, 1] as const) {
      let x = 0, z = 0, n = 0;
      for (const u of b.units) if (u.side === side) { x += u.x; z += u.z; n++; }
      if (n === 0) continue;
      const [wx, wz] = this.fieldToWorld(this.rival, x / n + (side === 0 ? 2.2 : -2.2), z / n);
      const c = PAL[b.sides[side].empire].glow;
      this.r.particles.burst({ position: [wx, 0.2, wz], count: 46, speed: [1.5, 5], life: [0.5, 1.1], size: [0.05, 0.14], spread: 1.3, radius: 2.6, color: [c[0] * 2, c[1] * 2, c[2] * 2, 1], colorEnd: [c[0], c[1], c[2], 0], gravity: 3, drag: 1.4, additive: 1, shape: 'spark', stretch: 0.02, priority: 1 });
      this.r.lights.flash({ position: [wx, 2, wz], color: [c[0] * 2, c[1] * 2, c[2] * 2], intensity: 3, radius: 9, life: 0.5 });
    }
  }

  clearBattle(): void {
    for (const v of this.units.values()) v.inst.remove();
    this.units.clear();
    for (const s of this.shots) s.inst.remove();
    this.shots = [];
    this.battleTick = -1;
    for (const bar of this.hpBars) bar.visible = false;
    this.hpBarsUsed = 0;
  }

  /** 岛上一格在世界里的位置（哪一边的岛） */
  private hexWorld(side: 0 | 1, hex: number): [number, number, number] {
    const isl = side === 0 ? this.player : this.rivals[this.rival];
    const v = isl?.hexes[hex];
    return v === undefined ? [0, 1, 0] : [v.x, v.y + 0.9, v.z];
  }

  /** 吃掉内核这几步攒下的事件：起弹丸、喷火花、拉光束；返回这一帧发生了什么（声音和震屏用） */
  consume(events: BattleEvent[], b: Battle): Fx {
    const fx: Fx = { miracles: [], deaths: 0, hits: 0, shots: [], heavy: 0, beams: 0, bolts: 0, chains: 0, bursts: 0, revives: 0, blocks: 0, turns: 0, bounty: 0 };
    const k = this.rival;
    const P = this.r.particles;
    let sparks = 0;
    for (const e of events) {
      if (e.k === 'shot') {
        const s = e.shot;
        fx.shots.push(s.tower ? s.look + 10 : s.look);
        if (this.shots.length < 320) {
          const inst = this.r.addStatic(this.mesh(`shot|${s.look}|${s.tower ? 1 : 0}`, () => shotGeo(s.look, s.tower)), { castShadow: false });
          this.shots.push({ inst, shot: s });
        }
      } else if (e.k === 'hit') {
        fx.hits++;
        if (e.heavy) fx.heavy++;
        if (sparks++ < 10) {
          const [x, z] = this.fieldToWorld(k, e.x, e.z);
          const col: [number, number, number, number] = e.look === 1 || e.look >= 4 ? [2.2, 1.4, 0.4, 1] : e.look === 2 ? [0.6, 1.5, 2.4, 1] : e.look === 3 ? [1.6, 0.5, 2.0, 1] : [0.9, 0.85, 0.7, 0.9];
          const hot = e.look !== 0 && e.look !== 6;
          P.burst({ position: [x, 0.5, z], count: e.heavy ? 9 : 3, speed: [0.8, e.heavy ? 4 : 2.2], life: [0.18, 0.5], size: [0.04, e.heavy ? 0.16 : 0.09], spread: 1.3, color: col, colorEnd: [col[0] * 0.3, col[1] * 0.2, col[2] * 0.2, 0], gravity: 5, drag: 1.5, additive: hot ? 1 : 0, shape: hot ? 'spark' : 'dot', stretch: hot ? 0.04 : 0, priority: 3 });
        }
      } else if (e.k === 'death') {
        fx.deaths++;
        const [x, z] = this.fieldToWorld(k, e.x, e.z);
        const big = e.kind === 'sphinx' || e.kind === 'serpent' || e.kind === 'colossus' || e.kind === 'hydra';
        if (e.wrap) P.burst({ position: [x, 0.3, z], count: 10, speed: [0.3, 1.4], life: [0.5, 1.0], size: [0.06, 0.14], spread: 1.5, radius: 0.3, color: [2.0, 1.6, 0.6, 1], colorEnd: [1.2, 0.9, 0.3, 0], gravity: -0.6, drag: 2, additive: 1, shape: 'dot', priority: 2 });
        else P.burst({ position: [x, 0.3, z], count: big ? 26 : 6, speed: [0.5, big ? 4.5 : 2], life: [0.35, 0.9], size: [0.1, big ? 0.4 : 0.22], spread: 1.4, radius: 0.2, color: [0.72, 0.66, 0.5, 0.75], colorEnd: [0.6, 0.55, 0.45, 0], gravity: 1.5, drag: 2.2, additive: 0, shape: 'dot', priority: 2 });
      } else if (e.k === 'revive') {
        fx.revives++;
        const [x, z] = this.fieldToWorld(k, e.x, e.z);
        const mark = this.r.marks.add({ kind: 'ring', x, y: z, inner: 0.35, outer: 0.6 }, { color: [1.8, 1.4, 0.4], pattern: 'telegraph', opacity: 0.7, fill: 0, fadeIn: 0 });
        mark.fadeOut(0.6);
        P.burst({ position: [x, 0.2, z], count: 14, speed: [0.6, 2.2], life: [0.4, 0.9], size: [0.05, 0.12], spread: 0.5, radius: 0.3, color: [2.2, 1.7, 0.5, 1], colorEnd: [1.4, 1.0, 0.3, 0], gravity: -1.5, drag: 1.2, additive: 1, shape: 'spark', stretch: 0.03, priority: 1 });
      } else if (e.k === 'block') {
        fx.blocks++;
        if (sparks++ < 14) {
          const [x, z] = this.fieldToWorld(k, e.x, e.z);
          P.burst({ position: [x, 0.7, z], count: 5, speed: [1, 3], life: [0.15, 0.35], size: [0.04, 0.08], spread: 1.4, color: [2.2, 1.9, 0.9, 1], colorEnd: [1, 0.8, 0.3, 0], gravity: 4, drag: 1.5, additive: 1, shape: 'spark', stretch: 0.04, priority: 3 });
        }
      } else if (e.k === 'miracle') {
        fx.miracles.push({ side: e.side, empire: e.empire });
        const [x, z] = this.fieldToWorld(k, e.empire === 'egypt' ? e.x : L / 2, e.empire === 'egypt' ? e.z : 0);
        if (e.empire === 'egypt') {
          this.r.beams.flash([x, 40, z], [x, 0, z], { color: [2.6, 2.0, 0.7], width: 2.6, life: 0.7 });
          this.r.lights.flash({ position: [x, 3, z], color: [2.2, 1.7, 0.6], intensity: 4, radius: 11, life: 0.5 });
          P.burst({ position: [x, 0.3, z], count: 70, speed: [2, 10], life: [0.4, 1.2], size: [0.08, 0.34], spread: 1.35, radius: e.r * 0.4, color: [2.4, 1.8, 0.5, 1], colorEnd: [0.8, 0.3, 0.05, 0], gravity: 6, drag: 1.2, additive: 1, shape: 'spark', stretch: 0.03, priority: 0 });
          const mark = this.r.marks.add({ kind: 'ring', x, y: z, inner: e.r * 0.5, outer: e.r }, { color: [2.2, 1.7, 0.5], pattern: 'telegraph', opacity: 0.5, fill: 0, fadeIn: 0 });
          mark.fadeOut(0.9);
        } else if (e.empire === 'aztec') {
          // 血月：一片红光压下来
          this.r.lights.flash({ position: [x, 6, z], color: [2.2, 0.3, 0.3], intensity: 3.2, radius: 26, life: 0.9 });
          const [hx, hz] = this.fieldToWorld(k, e.side === 0 ? 8 : L - 8, 0);
          P.burst({ position: [hx, 0.6, hz], count: 80, speed: [0.5, 3], life: [0.8, 2.0], size: [0.08, 0.2], spread: 1.5, radius: 5, color: [2.4, 0.3, 0.3, 1], colorEnd: [0.9, 0.05, 0.05, 0], gravity: -0.8, drag: 1, additive: 1, shape: 'dot', priority: 1 });
        } else if (e.empire === 'qin') {
          const [hx, hz] = this.fieldToWorld(k, e.side === 0 ? 7 : L - 7, 0);
          this.r.lights.flash({ position: [hx, 3, hz], color: [1.6, 1.9, 1.3], intensity: 6, radius: 16, life: 0.6 });
          P.burst({ position: [hx, 0.4, hz], count: 60, speed: [0.5, 2.5], life: [0.5, 1.2], size: [0.06, 0.16], spread: 1.5, radius: 5, color: [1.2, 1.9, 1.4, 1], colorEnd: [0.4, 0.8, 0.6, 0], gravity: -0.5, drag: 1.2, additive: 1, shape: 'dot', priority: 1 });
        } else this.r.lights.flash({ position: [x, 8, z], color: [1.0, 1.5, 2.2], intensity: 3, radius: 26, life: 0.4 });
      } else if (e.k === 'beam') {
        fx.beams++;
        const [x, z] = this.fieldToWorld(k, e.x, e.z);
        const from = this.hexWorld(e.side, e.from);
        this.r.beams.flash(from, [x, 0.3, z], { color: [2.6, 2.0, 0.6], width: e.wide ? 0.7 : 0.4, life: 0.5 });
        this.r.lights.flash({ position: [x, 1.5, z], color: [2.0, 1.5, 0.5], intensity: 2.2, radius: 5.5, life: 0.35 });
        P.burst({ position: [x, 0.3, z], count: 26, speed: [1, 5], life: [0.3, 0.8], size: [0.06, 0.2], spread: 1.3, radius: 0.8, color: [2.4, 1.8, 0.5, 1], colorEnd: [0.9, 0.3, 0.05, 0], gravity: 4, drag: 1.2, additive: 1, shape: 'spark', stretch: 0.03, priority: 1 });
        if (e.wide) {
          const [x0, z0] = this.fieldToWorld(k, e.x, -TUNE.fieldHalf), [x1, z1] = this.fieldToWorld(k, e.x, TUNE.fieldHalf);
          this.r.beams.flash([x0, 0.25, z0], [x1, 0.25, z1], { color: [2.6, 2.0, 0.6], width: 1.4, life: 0.5 });
        }
      } else if (e.k === 'bolt') {
        fx.bolts++;
        const [x, z] = this.fieldToWorld(k, e.x, e.z);
        this.r.beams.flash([x + (Math.random() - 0.5) * 3, 34, z + (Math.random() - 0.5) * 3], [x, 0, z], { color: [1.4, 2.0, 2.8], width: e.big ? 1.0 : 0.45, life: 0.3 });
        this.r.lights.flash({ position: [x, 2, z], color: [1.0, 1.5, 2.2], intensity: e.big ? 3.2 : 1.6, radius: e.big ? 8 : 5, life: 0.25 });
        P.burst({ position: [x, 0.3, z], count: e.big ? 34 : 14, speed: [1.5, 7], life: [0.2, 0.6], size: [0.05, 0.16], spread: 1.4, radius: 0.3, color: [1.2, 1.9, 2.6, 1], colorEnd: [0.3, 0.6, 1.2, 0], gravity: 5, drag: 1.2, additive: 1, shape: 'spark', stretch: 0.04, priority: 1 });
      } else if (e.k === 'chain') {
        fx.chains++;
        for (let i = 0; i + 3 < e.pts.length; i += 2) {
          const [x0, z0] = this.fieldToWorld(k, e.pts[i]!, e.pts[i + 1]!), [x1, z1] = this.fieldToWorld(k, e.pts[i + 2]!, e.pts[i + 3]!);
          this.r.beams.flash([x0, 0.75, z0], [x1, 0.75, z1], { color: [1.3, 2.0, 2.8], width: 0.16, life: 0.22 });
        }
      } else if (e.k === 'burst') {
        fx.bursts++;
        if (sparks++ < 16) {
          const [x, z] = this.fieldToWorld(k, e.x, e.z);
          P.burst({ position: [x, 0.4, z], count: 18, speed: [1.5, 5], life: [0.25, 0.6], size: [0.06, 0.2], spread: 1.5, radius: 0.2, color: [2.2, 0.2, 0.25, 1], colorEnd: [0.7, 0.02, 0.1, 0], gravity: 5, drag: 1.4, additive: 1, shape: 'spark', stretch: 0.03, priority: 2 });
        }
      } else if (e.k === 'turn') {
        fx.turns++;
        const from = this.hexWorld(e.side, e.from);
        this.r.lights.flash({ position: from, color: e.altar ? [1.0, 1.6, 2.4] : [2.4, 1.2, 0.4], intensity: 5, radius: 8, life: 0.6 });
        for (const h of e.hexes) this.r.beams.flash(from, this.hexWorld(e.side, h), { color: e.altar ? [0.8, 1.5, 2.4] : [2.4, 1.3, 0.4], width: 0.14, life: 0.5 });
      } else if (e.k === 'bounty') {
        fx.bounty += e.gold;
        const [x, z] = this.fieldToWorld(k, e.x, e.z);
        P.burst({ position: [x, 0.8, z], count: 16, speed: [1, 4], life: [0.5, 1.1], size: [0.06, 0.13], spread: 0.8, radius: 0.3, color: [2.4, 1.8, 0.4, 1], colorEnd: [1.2, 0.6, 0.05, 0], gravity: 5, drag: 0.8, additive: 1, shape: 'dot', priority: 1 });
      }
    }
    return fx;
  }

  /**
   * 每帧：把兵和弹丸摆到位。alpha = 内核的两步之间走到哪了。
   * muster < 1 = 出营走到哪了（0 = 刚开始）：每个兵从它那座兵营出来，跑到开战时的阵位上——只是画面，内核的仗还没开始走。
   * muster = 1 而仗还没开始走 = 列好了阵站着（两军对峙的那半秒）。
   */
  drawBattle(b: Battle, alpha: number, muster = 1): void {
    const k = this.rival;
    const [dx, dz] = this.dir(k);
    const base = Math.atan2(dz, dx);
    const t = b.t - BATTLE_DT * (1 - alpha);
    let bars = 0;
    const barMesh = this.mesh('bar', () => box([1, 0.03, 1], { col: [1, 1, 1], base: true }).setMat(MAT_GLOW));
    const bar = (x: number, y: number, z: number, len: number, depth: number, col: Vec3): void => {
      let inst = this.hpBars[bars];
      if (inst === undefined) {
        inst = this.r.addStatic(barMesh, { castShadow: false });
        this.hpBars.push(inst);
      }
      bars++;
      inst.visible = true;
      inst.setTint(col[0], col[1], col[2]);
      inst.setMatrix(trs(this.m, x, y, z, -base, 0, 0, len, 1, depth));
    };
    for (const u of b.units) {
      let v = this.units.get(u.id);
      const waiting = !u.alive && u.reviveAt >= 0;
      if (!u.alive && !waiting && t - u.deadT > 1.3) {
        if (v !== undefined) {
          v.inst.remove();
          this.units.delete(u.id);
        }
        continue;
      }
      const o = this.look(u, b);
      const key = unitKey(o);
      if (v !== undefined && v.key !== key) {
        v.inst.remove();
        this.units.delete(u.id);
        v = undefined;
      }
      if (v === undefined) {
        if (!u.alive && !waiting && b.tick - this.battleTick > 2) continue;
        const inst = this.r.addStatic(this.mesh(`unit|${key}`, () => unitGeo(o)), { castShadow: true });
        v = { inst, key, x0: u.x, z0: u.z, x1: u.x, z1: u.z, tick: b.tick, seed: (u.id * 0.618034) % 1 };
        this.units.set(u.id, v);
      }
      if (v.tick !== b.tick) {
        v.x0 = v.x1; v.z0 = v.z1;
        v.x1 = u.x; v.z1 = u.z;
        v.tick = b.tick;
      }
      const fx = v.x0 + (v.x1 - v.x0) * alpha, fz = v.z0 + (v.z1 - v.z0) * alpha;
      let wx = dx * (R0 + fx) - dz * fz, wz = dz * (R0 + fx) + dx * fz;
      let s = u.scale * UNIT_SCALE;
      let y = 0, rz = 0, rx = 0;
      let ry = -(base + u.face);
      const st = b.sides[u.side];
      if (muster < 1) {
        // 出营：从自己那座兵营出来（一座兵营一座兵营地错开，一队里再错开一点），跑到阵位；刚出门的时候从小长到大
        const p = Math.max(0, Math.min(1, (muster - 0.2 * ((u.squad * 0.37) % 1) - 0.08 * v.seed) / 0.72));
        v.inst.visible = p > 0;
        if (p <= 0) continue;
        const from = this.hexWorld(u.side, st.squads[u.squad]?.from ?? 0);
        // 一座兵营出来的兵不从同一个点冒出来：在那一格里散开一点，人多的时候看得出是一群人
        const ang = v.seed * 6.2832 * 7, rad = 0.62 * Math.sqrt((v.seed * 13.37) % 1);
        const fx0 = from[0] + Math.cos(ang) * rad, fz0 = from[2] + Math.sin(ang) * rad;
        const e = p * p * (3 - 2 * p);
        const tx = wx, tz = wz;
        wx = fx0 + (tx - fx0) * e;
        wz = fz0 + (tz - fz0) * e;
        if (p < 0.98) ry = -Math.atan2(tz - fz0, tx - fx0);
        s *= Math.min(1, 0.35 + p * 4);
        y = u.kind === 'serpent' ? 0.25 * s : Math.abs(Math.sin(p * (u.kind === 'jaguar' ? 22 : 15) + v.seed * 6.28)) * 0.08 * s * (p < 0.98 ? 1 : 0);
        v.inst.flash = st.squads[u.squad]?.surge === true ? 0.3 : 0;
        v.inst.dissolve = 0;
        v.inst.setTint(1, 1, 1);
        v.inst.setMatrix(trs(this.m, wx, y, wz, ry, 0, p < 0.98 ? -0.08 : 0, s));
        continue;
      }
      v.inst.visible = true;
      if (u.alive) {
        if (u.kind === 'serpent') y = (0.25 + Math.sin(t * 3 + v.seed * 6.28) * 0.12) * s;
        else if (u.moving) {
          y = Math.abs(Math.sin(t * (u.kind === 'jaguar' ? 14 : 9) + v.seed * 6.28)) * 0.07 * s;
          rz = -0.08;
        }
        const since = t - u.atkT;
        if (since >= 0 && since < 0.28) rz = (u.ranged ? 0.22 : -0.42) * Math.sin((since / 0.28) * Math.PI);
        const hurt = t - u.hurtT;
        // 过载的兵身上一直带着一层光
        v.inst.flash = hurt >= 0 && hurt < 0.14 ? -0.9 * (1 - hurt / 0.14) : u.frenzy > 0 || st.moon > 0 ? 0.25 : st.squads[u.squad]?.surge === true ? 0.16 : 0;
        v.inst.dissolve = 0;
        // 血月：全军泛红；举盾：泛铜绿；灼烧 / 流血 / 致盲各有一点颜色
        if (st.moon > 0) v.inst.setTint(1.5, 0.62, 0.55);
        else if (st.ward > 0 && !u.ranged) v.inst.setTint(0.95, 1.3, 1.05);
        else if (u.dotT > 0) u.dotKind === 1 ? v.inst.setTint(1.45, 1.05, 0.6) : v.inst.setTint(1.3, 0.7, 0.75);
        else if (u.blind > 0) v.inst.setTint(1.5, 1.4, 1.0);
        else if (u.shield > 0) v.inst.setTint(1.25, 1.2, 0.85);
        else v.inst.setTint(1, 1, 1);
      } else {
        // 倒下：侧翻；等着爬起来的就躺着发金光，不然沉下去、化掉
        const p = Math.min(1, (t - u.deadT) / 0.45);
        rx = (v.seed < 0.5 ? 1 : -1) * p * 1.45;
        if (waiting) {
          v.inst.setTint(1.5, 1.25, 0.6);
          v.inst.dissolve = 0;
        } else {
          y = -Math.max(0, (t - u.deadT - 0.5) * 0.5) * s;
          v.inst.dissolve = Math.max(0, Math.min(1, (t - u.deadT - 0.45) / 0.8));
        }
        v.inst.flash = 0;
      }
      v.inst.setMatrix(trs(this.m, wx, y, wz, ry, rx, rz, s));
      // 巨像和精英头顶一条血条（带盾的再叠一条金的）：一眼看得出大家伙还剩多少
      if (u.alive && u.elite) {
        const w = GIANT_KINDS.includes(u.kind) ? 1.7 : 1.0, top = 0.9 * s + 0.45;
        const f = Math.max(0, Math.min(1, u.hp / u.maxHp));
        bar(wx, top, wz, w + 0.1, 0.24, [0.03, 0.03, 0.03]);
        const off = -w / 2 + (w * f) / 2;
        bar(wx + dx * off, top + 0.012, wz + dz * off, Math.max(0.02, w * f), 0.15, u.side === 0 ? [0.25, 1.0, 0.4] : [1.1, 0.16, 0.14]);
        if (u.shield > 0) {
          const g = Math.max(0.02, Math.min(1, u.shield / u.maxHp));
          const og = -w / 2 + (w * g) / 2;
          bar(wx + dx * og - dz * -0.11, top + 0.024, wz + dz * og + dx * -0.11, w * g, 0.07, [1.3, 1.0, 0.25]);
        }
      }
    }
    for (let i = bars; i < this.hpBarsUsed; i++) this.hpBars[i]!.visible = false;
    this.hpBarsUsed = bars;
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const sv = this.shots[i]!, s = sv.shot;
      const p = (t - s.t0) / Math.max(0.01, s.t1 - s.t0);
      if (p >= 1) {
        sv.inst.remove();
        this.shots.splice(i, 1);
        continue;
      }
      const q = Math.max(0, p);
      const fx = s.x0 + (s.x1 - s.x0) * q, fz = s.z0 + (s.z1 - s.z0) * q;
      const dist = Math.hypot(s.x1 - s.x0, s.z1 - s.z0);
      const arc = s.tower ? 4.5 + dist * 0.12 : s.look === 5 ? 0 : s.look === 4 ? dist * 0.2 : dist * 0.12;
      const y0 = s.tower ? 1.2 : s.look === 5 ? 0.9 : 0.6;
      const y = y0 + (0.5 - y0) * q + 4 * q * (1 - q) * arc;
      const wx = dx * (R0 + fx) - dz * fz, wz = dz * (R0 + fx) + dx * fz;
      const yaw = -(base + Math.atan2(s.z1 - s.z0, s.x1 - s.x0));
      const slope = Math.atan2((0.5 - y0) + 4 * (1 - 2 * q) * arc, Math.max(0.01, dist));
      sv.inst.setMatrix(trs(this.m, wx, y, wz, yaw, 0, slope, UNIT_SCALE * (s.look === 5 ? 1 + q : 1)));
    }
    this.battleTick = b.tick;
  }

  // ───────────────────────── 帧 ─────────────────────────

  update(dt: number, aspect: number): void {
    this.time += dt;
    for (let k = 0; k < 3 && this.warmQueue.length > 0; k++) {
      const w = this.warmQueue.shift()!;
      this.mesh(`unit|${unitKey(w)}`, () => unitGeo(w));
    }
    this.aspectFit = Math.max(1, 16 / 9 / Math.max(0.5, aspect));
    this.applyCamera(1 - Math.exp(-dt * 5.5 * this.camRate));
    // 建筑的弹一下
    for (const v of this.player.hexes) {
      if (v.pop > 0) {
        v.pop = Math.max(0, v.pop - dt * 3.4);
        this.placeHouse(this.player, v);
      }
    }
    if (this.arrow.visible) {
      const pulse = 1.1 + 0.5 * Math.sin(this.time * 4);
      this.arrow.setTint(1.6 * pulse, 0.5 * pulse, 0.25 * pulse);
    }
  }

  /** 放下 / 升级 / 合并时在那一格喷一把 */
  celebrate(hex: number, color: Vec3, big = false): void {
    const v = this.player.hexes[hex]!;
    this.r.particles.burst({ position: [v.x, v.y + 0.3, v.z], count: big ? 40 : 18, speed: [1, big ? 5 : 3], life: [0.4, 1], size: [0.04, 0.12], spread: 1.2, radius: 0.5, color: [color[0] * 2, color[1] * 2, color[2] * 2, 1], colorEnd: [color[0], color[1], color[2], 0], gravity: 4, drag: 1.2, additive: 1, shape: 'spark', stretch: 0.02, priority: 1 });
    if (big) this.r.lights.flash({ position: [v.x, v.y + 1.5, v.z], color: [color[0] * 2, color[1] * 2, color[2] * 2], intensity: 3, radius: 6, life: 0.5 });
  }
  /** 全国飞升：整座岛亮一下 */
  ascend(color: Vec3): void {
    this.r.lights.flash({ position: [0, 5, 0], color: [color[0] * 2.4, color[1] * 2.4, color[2] * 2.4], intensity: 10, radius: 16, life: 1.2 });
    for (let i = 0; i < HEX_COUNT; i++) if (this.player.hexes[i]!.card !== null) this.celebrate(i, color, false);
    this.r.beams.flash([0, 30, 0], [0, 0.5, 0], { color: [color[0] * 2.4, color[1] * 2.4, color[2] * 2.4], width: 2.2, life: 0.9 });
  }

  /** 画面上现在有多少个兵的实例（验收用） */
  get unitCount(): number {
    return this.units.size;
  }
  /** 仪式期间排着队等着搭的网格还剩几个 */
  get warming(): number {
    return this.warmQueue.length;
  }
}

function paint(w: number, h: number, draw: (g: OffscreenCanvasRenderingContext2D) => void): { pixels: Uint8Array; width: number; height: number } {
  const cv = new OffscreenCanvas(w, h);
  const g = cv.getContext('2d')!;
  draw(g);
  const d = g.getImageData(0, 0, w, h);
  return { pixels: new Uint8Array(d.data.buffer), width: w, height: h };
}

function applyLook(r: Renderer): void {
  const c = r.camera;
  c.target = [0, 0, 0.35];
  c.pitch = (54 * Math.PI) / 180;
  c.yaw = 0;
  c.distance = 26;
  c.fov = (30 * Math.PI) / 180;
  c.near = 2;
  c.far = 320;

  r.light.direction = [-0.5, 1, 0.42];
  r.light.color = [1.15, 1.05, 0.9];
  r.light.ambientSky = [0.26, 0.32, 0.4];
  r.light.ambientGround = [0.2, 0.17, 0.13];
  r.env.intensity = 1;
  r.env.diffuse = 0.22;
  r.setEnvironment(buildEnvMap(64, skyEnv({ horizon: [0.75, 0.86, 0.95], zenith: [0.22, 0.45, 0.82], ground: [0.3, 0.3, 0.26], sunDir: [-0.5, 1, 0.42], sunColor: [14, 12.5, 10], sunSize: 4 })));
  r.outline.mode = 'none';

  const s = r.shadow;
  s.bounds = { min: [-7.5, -0.5, -7.5], max: [7.5, 4, 7.5] };
  s.resolution = 2048;
  s.normalBias = 1.2;
  s.softRadius = 2.2;

  r.background = [0.6, 0.76, 0.9];
  const f = r.fog;
  f.color = [0.6, 0.76, 0.9];
  f.start = 55;
  f.end = 170;
  f.heightBottom = -30;
  f.heightTop = -20;
  f.opacity = 0.95;

  const p = r.post;
  p.tonemap = 'filmic';
  p.exposure = 1.0;
  p.contrast = 1.04;
  p.saturation = 1.08;
  p.palette = 0;
  p.paper = 0;
  p.vignette = 0.28;
  p.vignetteInner = 0.55;
  p.vignetteOuter = 1.3;
  p.vignetteColor = [0.03, 0.05, 0.08];
  p.keepWidth = 0;
  p.ao = 0;
  p.aoRadius = 0.16;
  p.aoDistance = 45;
  r.bloom.strength = 0.3;
  r.bloom.threshold = 1.15;
}

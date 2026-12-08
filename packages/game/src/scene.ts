// 3D 的世界：自己的六边形岛在近处，身后一片扇形的陆地伸向三座对手的城；仗就在岛和城之间的那条长地上打。
// 五个机位：建造（高俯视，岛占画面一半）、仪式（同一个角度凑近一点，看连锁一波一波点亮）、侦察（看对手的城）、
// 出营列阵（在自己军队的身后上方，顺着进攻的方向看：岛上靠左的兵营，兵就走在画面的左路）、
// 开战（压低、横过来看——己方在左，对手在右；从出营列阵到开战只转这一次）。
// 兵：人形的带骨骼（troops.ts），狮身战车、羽蛇、九头蛇是整块的身子加过程动作；敌我靠描边的颜色、背上的旗和盾的边，脚下没有底盘。
// 这里只管画和拾取：岛是什么样、兵在哪、谁打了谁，全读内核；内核的战场 20 步/秒，画面在两步之间插值。
import { buildEnvMap, skyEnv } from '@dream/engine';
import type { Instance, Material, Mesh, Renderer, SkinnedInstance } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { Geo, MAT_GLOW, box, buildMesh, cyl, lathe } from '@dream/procgen';
import { BATTLE_DT, CARD, DIRS, GIANT_KINDS, HEX_COUNT, TUNE, hexXZ } from '@hex/kernel';
import type { Battle, BattleEvent, Board, CardType, Empire, PulseKind, Shot, Terrain, Unit, UnitKind } from '@hex/kernel';
import { TILE_H, buildingGeo, shotGeo, tileGeo, unitGeo, unitKey, wallGeo } from './models';
import type { UnitLook } from './models';
import { COL, PAL } from './theme';
import { OUTLINE_W, SIDE_FLAG, SIDE_OUTLINE, TROOP_SCALE, Troops, isHumanoid } from './troops';
import type { AnimName } from './troops';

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
/** 分段破损的两道线（剩余血量的比例） */
const WEAR_ARMOR = 0.67, WEAR_HURT = 0.34;
/** 倒下之后多久从画面上撤掉 */
const DEAD_SHOW = 1.5;
const HALF_PI = Math.PI / 2;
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
  /** 人形的兵：带骨骼的实例（就是 inst）；别的是 null */
  skin: SkinnedInstance | null;
  key: string;
  /** 打到第几档了（见 look） */
  wear: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  tick: number;
  seed: number;
  /** 上一帧画在世界的哪儿（算这一帧走了多远：跑的步子跟着走过的路，脚不打滑） */
  px: number;
  pz: number;
  /** 跑到一个循环的哪儿了（秒） */
  stride: number;
  /** 上一帧是不是倒着的；从倒着到站起来的那一刻（爬起来的片段从这儿放） */
  down: boolean;
  upT: number;
  /** 这一帧画在世界的哪儿（旗挂在一队兵的正中） */
  wx: number;
  wz: number;
}
/** 出营时一个兵走的路：start 什么时候出门（出营列阵的进度 0–1）、z 走哪条道（战场的横向）、inX 道口、nearX 沿道走到哪儿再散开站位 */
interface Road {
  start: number;
  z: number;
  inX: number;
  nearX: number;
}
/** 出营的路走多久（占出营列阵头两拍的多少） */
const MUSTER_TRAVEL = 0.5;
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
  /** 兵的材质：和别的一样，只是描边（敌我各一种颜色的细边） */
  private readonly unitMats: Material[];
  private readonly troops: Troops;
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
  /** 整场仗都从自己军队的身后看（?cam=behind，对照用） */
  behind = false;
  private aspectFit = 1;
  private battleTick = -1;
  private warmQueue: UnitLook[] = [];
  private roads: { battle: Battle; of: Map<number, Road> } | null = null;
  private readonly path = new Float64Array(8);
  private paradeList: { inst: Instance; skin: SkinnedInstance | null; look: UnitLook; anim: AnimName; time: number; live: boolean }[] = [];

  private constructor(
    private readonly r: Renderer,
    private readonly tex: Readonly<Record<string, ImageBitmap>>,
    playerEmpire: Empire,
  ) {
    const mk = (o: Parameters<Renderer['createMaterial']>[0]): Material => r.createMaterial({ kind: 'pbr', baseColor: [1, 1, 1, 1], outline: false, roughness: 0.78, specular: 0.04, envScale: 0.5, ...o });
    this.mats = [mk({ name: 'solid' }), mk({ name: 'card', doubleSided: true }), mk({ name: 'glow', unlit: true, emissive: [0.9, 0.9, 0.9] })];
    this.unitMats = [mk({ name: 'unit', outline: true }), this.mats[1]!, this.mats[2]!];
    this.troops = new Troops(r, this.unitMats);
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
      m = this.r.createMesh(buildMesh(typeof g === 'function' ? g() : g, key, { ao: baked ? { rays: 10, distance: 0.45, ground: key.startsWith('tile|') ? null : 0 } : false }), key.startsWith('unit|') ? this.unitMats : this.mats);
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

  /** zoom：战场机位再拉远多少倍；出营列阵（muster）时是第几拍（1 出营、2 推进、3 列阵） */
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
      // 出营列阵：机位在自己军队的身后上方，顺着进攻的方向看（打中间的对手不用转，打两侧的转 38°）——
      // 岛上靠左的兵营，兵就走在画面的左路，和内核摆阵的左右是同一个左右。三拍之间只平移、拉远，不再转。
      //   1 出营：自己的城在画面下半，看各座兵营排成纵队走出来；2 推进：跟到阵位；3 列阵：拉远，对手的阵在远处
      const beat = Math.max(1, Math.min(3, Math.round(zoom)));
      const along = beat === 1 ? 5.2 : beat === 2 ? R0 + 6 : R0 + 14;
      g.target = [dx * along, 0, dz * along];
      g.pitch = ((beat === 3 ? 39 : 45) * Math.PI) / 180;
      g.yaw = -a - HALF_PI;
      g.distance = beat === 1 ? 27 : beat === 2 ? 25 : 42;
      this.shadowBox(dx * along, dz * along, beat === 3 ? 27 : 14);
    } else if (this.behind && view === 'battle') {
      // ?cam=behind：整场都从身后看、不转（对照用）
      const [cx, cz] = this.fieldToWorld(rival, L / 2 - 3, 0);
      g.target = [cx, 0, cz];
      g.pitch = (40 * Math.PI) / 180;
      g.yaw = -a - HALF_PI;
      g.distance = (this.battleDistance + 12) * zoom;
      this.shadowBox(cx, cz, 27);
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

  /** wear = 打到第几档了（0 完好、1 掉了甲、2 带伤）：人形的兵才分；倒下的沿用倒下之前的那一档 */
  private look(u: Unit, b: Battle, wear = 0): UnitLook {
    const st = b.sides[u.side];
    return { kind: u.kind, ranged: u.ranged && u.kind !== 'serpent', owner: st.empire, ally: u.side === 0, tier: st.tier, bronze: u.tr.bronze > 0, obsidian: u.tr.obsidian > 0, thunder: u.tr.thunder > 0, mummy: u.mummy, heads: u.kind === 'hydra' ? u.heads : 1, wear: isHumanoid(u.kind) && !u.mummy ? wear : 0 };
  }
  /** 血掉到三分之二以下掉甲，三分之一以下带伤 */
  private static wearOf(u: Unit): number {
    const f = u.maxHp > 0 ? u.hp / u.maxHp : 1;
    return f < WEAR_HURT ? 2 : f < WEAR_ARMOR ? 1 : 0;
  }
  /**
   * 出营的时候这个兵走哪条路、什么时候出门。一仗算一次：
   * 同一座兵营的兵是一路纵队（两人并排），沿着自己那条道走——道就是内核摆阵时这一队站的那一条（按兵营在岛上的左右排开）；
   * 打头的（站得最靠前的）先出门，一座一座兵营从左到右错开一点。
   */
  private roadOf(b: Battle, u: Unit): Road {
    if (this.roads?.battle !== b) {
      const of = new Map<number, Road>();
      for (const side of [0, 1] as const) {
        const squads = new Map<number, Unit[]>();
        for (const x of b.units) if (x.side === side) (squads.get(x.squad) ?? squads.set(x.squad, []).get(x.squad)!).push(x);
        const lanes = [...squads.entries()].map(([si, list]) => ({ si, list, z: list.reduce((n, x) => n + x.z, 0) / list.length })).sort((p, q) => p.z - q.z);
        lanes.forEach(({ list, z }, order) => {
          const front = side === 0 ? 1 : -1;
          list.sort((p, q) => (q.x - p.x) * front);
          const back = list[list.length - 1]!.x;
          // 一队里站得很散的（巨像、胡狼守卫散在阵前；豹武士分在两翼）各走各的道
          const loose = list.some((x) => Math.abs(x.z - z) > 2.4);
          const begin = Math.min(0.2, order * Math.min(0.04, 0.2 / Math.max(1, lanes.length)));
          const each = Math.min(0.022, 0.26 / Math.max(1, list.length));
          list.forEach((x, rank) => {
            const file = loose ? 0 : (rank % 2 === 0 ? -1 : 1) * 0.2 * x.scale;
            const lz = (loose ? x.z : z) + file;
            const inX = side === 0 ? 0.3 : L - 0.3;
            const nearX = side === 0 ? Math.max(inX, back - 0.7) : Math.min(inX, back + 0.7);
            of.set(x.id, { start: begin + each * rank, z: lz, inX, nearX });
          });
        });
      }
      this.roads = { battle: b, of };
    }
    return this.roads.of.get(u.id) ?? { start: 0, z: u.z, inX: u.x, nearX: u.x };
  }

  /**
   * 每一队兵（一座兵营出来的）现在在屏幕上的哪儿：画面上看得见的那些兵的正中、头顶上方。给界面挂旗用。
   * n = 画面上这一队有几个看得见的。
   */
  squadAnchors(b: Battle, w: number, h: number): { side: 0 | 1; squad: number; x: number; y: number; n: number }[] {
    const sum = new Map<number, { side: 0 | 1; squad: number; x: number; z: number; top: number; n: number }>();
    const seen: { key: number; x: number; z: number }[] = [];
    for (const u of b.units) {
      const v = this.units.get(u.id);
      if (v === undefined || !v.inst.visible || !u.alive) continue;
      const key = u.side * 1000 + u.squad;
      let e = sum.get(key);
      if (e === undefined) sum.set(key, (e = { side: u.side, squad: u.squad, x: 0, z: 0, top: 0, n: 0 }));
      e.x += v.wx;
      e.z += v.wz;
      e.top = Math.max(e.top, u.scale * UNIT_SCALE * 1.15);
      e.n++;
      seen.push({ key, x: v.wx, z: v.wz });
    }
    const out: { side: 0 | 1; squad: number; x: number; y: number; n: number }[] = [];
    for (const [key, e] of sum) {
      // 旗挂在离这一队正中最近的那个兵头上：一队兵分成两拨的时候（弓手在后、步兵在前）旗不会悬在两拨中间的空地上
      const cx = e.x / e.n, cz = e.z / e.n;
      let bx = cx, bz = cz, bd = Infinity;
      for (const q of seen) {
        if (q.key !== key) continue;
        const d = (q.x - cx) * (q.x - cx) + (q.z - cz) * (q.z - cz);
        if (d < bd) { bd = d; bx = q.x; bz = q.z; }
      }
      const p = this.r.camera.worldToScreen([bx, e.top + 0.35, bz], w, h);
      out.push({ side: e.side, squad: e.squad, x: p.x, y: p.y, n: e.n });
    }
    return out;
  }

  /** 这一帧走了多远：跑的步子跟着走过的路走（脚不打滑） */
  private step(v: UnitView, wx: number, wz: number, s: number): void {
    if (!Number.isNaN(v.px)) v.stride += (Math.min(1, Math.hypot(wx - v.px, wz - v.pz)) / Troops.stride(s * TROOP_SCALE)) * Troops.runSeconds();
    v.px = wx;
    v.pz = wz;
  }
  /** 上场一个兵：人形的带骨骼，别的是一整块；都描一圈敌我颜色的细边 */
  private spawnUnit(o: UnitLook): { inst: Instance; skin: SkinnedInstance | null } {
    if (isHumanoid(o.kind)) {
      const skin = this.troops.spawn(o);
      return { inst: skin, skin };
    }
    const col = SIDE_OUTLINE[o.ally ? 0 : 1];
    const inst = this.r.addStatic(this.mesh(`unit|${unitKey(o)}`, () => unitGeo(o, SIDE_FLAG[o.ally ? 0 : 1])), { castShadow: true, outline: 'hull', outlineColor: [col[0], col[1], col[2]], outlineWidth: OUTLINE_W });
    return { inst, skin: null };
  }

  /** 这一仗会用到的兵的网格先排上队（仪式那一两秒里每帧搭几个），免得开战那一下现搭卡一下 */
  prewarm(b: Battle): void {
    const seen = new Set<string>();
    this.warmQueue = [];
    for (const u of b.units) {
      const o = this.look(u, b);
      const variants: UnitLook[] = [o];
      if (isHumanoid(u.kind)) variants.push({ ...o, wear: 1 }, { ...o, wear: 2 });
      if (u.revive > 0) variants.push({ ...o, mummy: true, wear: 0 });
      if (u.kind === 'hydra') for (let h = 2; h <= 4; h++) variants.push({ ...o, heads: h });
      for (const v of variants) {
        const k = unitKey(v);
        if (seen.has(k) || (isHumanoid(v.kind) ? this.troops.has(v) : this.meshes.has(`unit|${k}`))) continue;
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
    this.roads = null;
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
    // 血条横在画面上：平常沿着进攻的方向（侧着看），整场从身后看的时候沿着横向
    const bx = this.behind ? -dz : dx, bz = this.behind ? dx : dz, barYaw = Math.atan2(bz, bx);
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
      inst.setMatrix(trs(this.m, x, y, z, -barYaw, 0, 0, len, 1, depth));
    };
    for (const u of b.units) {
      let v = this.units.get(u.id);
      const waiting = !u.alive && u.reviveAt >= 0;
      if (!u.alive && !waiting && t - u.deadT > DEAD_SHOW) {
        if (v !== undefined) {
          v.inst.remove();
          this.units.delete(u.id);
        }
        continue;
      }
      const o = this.look(u, b, u.alive ? World.wearOf(u) : v?.wear ?? 0);
      const key = unitKey(o);
      if (v === undefined) {
        if (!u.alive && !waiting && b.tick - this.battleTick > 2) continue;
        v = { ...this.spawnUnit(o), key, wear: o.wear, x0: u.x, z0: u.z, x1: u.x, z1: u.z, tick: b.tick, seed: (u.id * 0.618034) % 1, px: NaN, pz: NaN, stride: 0, down: !u.alive, upT: -9, wx: 0, wz: 0 };
        this.units.set(u.id, v);
      } else if (v.key !== key) {
        // 换了打扮（掉甲、带伤、裹着绷带爬起来、九头蛇多长一个头）：只换实例，走到哪、动作放到哪都接着
        v.inst.remove();
        const made = this.spawnUnit(o);
        v.inst = made.inst;
        v.skin = made.skin;
        v.key = key;
        v.wear = o.wear;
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
      const skin = v.skin;
      if (muster < 1) {
        // 出营：从自己那座兵营出来，一座兵营一路纵队，沿着自己那条道走到阵位（打头的先出门）；刚出门的时候从小长到大
        const road = this.roadOf(b, u);
        const p = Math.max(0, Math.min(1, (muster - road.start) / MUSTER_TRAVEL));
        v.inst.visible = p > 0;
        if (p <= 0) continue;
        const from = this.hexWorld(u.side, st.squads[u.squad]?.from ?? 0);
        // 路：兵营门口 → 自己那条道的道口 → 沿着道走到自己那一排后面 → 站到阵位上
        const pts = this.path;
        pts[0] = from[0]; pts[1] = from[2];
        [pts[2], pts[3]] = this.fieldToWorld(k, road.inX, road.z);
        [pts[4], pts[5]] = this.fieldToWorld(k, road.nearX, road.z);
        pts[6] = wx; pts[7] = wz;
        let total = 0;
        for (let i = 0; i < 3; i++) total += Math.hypot(pts[i * 2 + 2]! - pts[i * 2]!, pts[i * 2 + 3]! - pts[i * 2 + 1]!);
        let left = p * (2 - p) * total;
        for (let i = 0; i < 3; i++) {
          const x0 = pts[i * 2]!, z0 = pts[i * 2 + 1]!, x1 = pts[i * 2 + 2]!, z1 = pts[i * 2 + 3]!;
          const len = Math.hypot(x1 - x0, z1 - z0);
          if (left <= len || i === 2) {
            const f = len > 1e-6 ? Math.min(1, left / len) : 1;
            wx = x0 + (x1 - x0) * f;
            wz = z0 + (z1 - z0) * f;
            if (p < 0.98 && len > 1e-3) ry = -Math.atan2(z1 - z0, x1 - x0);
            break;
          }
          left -= len;
        }
        s *= Math.min(1, 0.35 + p * 5);
        v.inst.flash = st.squads[u.squad]?.surge === true ? 0.3 : 0;
        v.inst.dissolve = 0;
        v.inst.setTint(1, 1, 1);
        v.wx = wx;
        v.wz = wz;
        if (skin !== null) {
          this.step(v, wx, wz, s);
          if (p < 0.98) this.troops.pose(skin, o, 'run', v.stride);
          else this.troops.pose(skin, o, 'idle', this.time + v.seed * 2.6);
          skin.setMatrix(trs(this.m, wx, 0, wz, ry + HALF_PI, 0, 0, s * TROOP_SCALE));
          continue;
        }
        y = u.kind === 'serpent' ? 0.25 * s : Math.abs(Math.sin(p * 15 + v.seed * 6.28)) * 0.08 * s * (p < 0.98 ? 1 : 0);
        v.inst.setMatrix(trs(this.m, wx, y, wz, ry, 0, p < 0.98 ? -0.08 : 0, s));
        continue;
      }
      v.inst.visible = true;
      if (u.alive && v.down) v.upT = t;
      v.down = !u.alive;
      const hurt = t - u.hurtT;
      const hit = hurt >= 0 && hurt < 0.2 ? Math.sin((hurt / 0.2) * Math.PI) : 0;
      if (u.alive) {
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
        v.inst.flash = 0;
        if (waiting) {
          v.inst.setTint(1.5, 1.25, 0.6);
          v.inst.dissolve = 0;
        }
      }
      // 离下一次出手还有几秒（站着够得着的时候才有）
      const ttn = u.alive && !u.moving && u.target >= 0 && u.blind <= 0 && b.t > 0 ? u.cd / Math.max(0.05, u.rate) + (b.t - t) : Infinity;
      const since = t - u.atkT;
      if (skin !== null) {
        const T = this.troops;
        this.step(v, wx, wz, s);
        if (!u.alive) {
          // 倒下：倒地的片段放快一点；等着爬起来的就躺着发金光，不然化掉
          const d = t - u.deadT;
          T.pose(skin, o, 'death', d * 1.7);
          if (!waiting) {
            y = -Math.max(0, d - 1.0) * 0.4 * s;
            skin.dissolve = Math.max(0, Math.min(1, (d - 0.75) / 0.7));
          }
        } else if (t - v.upT < 0.5) T.pose(skin, o, 'rise', (t - v.upT) * 2.6);
        else {
          // 出手：收招放的是刚出的那一下，蓄力放的是下一下（两种劈法轮着来）。片段比两次出手的间隔长就放快
          const period = u.interval / Math.max(0.05, u.rate);
          const last = (u.hits & 1) === 1 ? 'attack' : 'attack2', next = (u.hits & 1) === 0 ? 'attack' : 'attack2';
          const a = T.timing(o, last), n = T.timing(o, next);
          const sa = Math.max(1, a.duration / (period * 0.92)), sn = Math.max(1, n.duration / (period * 0.92));
          if (since >= 0 && since < (a.duration - a.hit) / sa) T.pose(skin, o, last, a.hit + since * sa);
          else if (ttn < n.hit / sn) T.pose(skin, o, next, n.hit - ttn * sn);
          else if (u.moving) T.pose(skin, o, 'run', v.stride);
          else T.pose(skin, o, 'idle', t + v.seed * 2.6);
        }
        v.wx = wx;
        v.wz = wz;
        // 挨打：往后仰一下
        skin.setMatrix(trs(this.m, wx, y, wz, ry + HALF_PI, u.alive ? -0.2 * hit : 0, 0, s * TROOP_SCALE));
      } else {
        // 不是人形的三种：整块的身子靠过程动作——出手前往后一缩、出手往前一扑；挨打往后一仰、压扁一下
        let sq = 1;
        if (u.alive) {
          if (u.kind === 'serpent') y = (0.25 + Math.sin(t * 3 + v.seed * 6.28) * 0.12) * s;
          else if (u.moving) {
            y = Math.abs(Math.sin(t * 9 + v.seed * 6.28)) * 0.07 * s;
            rz = -0.08;
          }
          let lunge = 0;
          if (since >= 0 && since < 0.32) {
            const q = since / 0.32;
            lunge = 0.5 * Math.sin(q * Math.PI) * (1 - 0.35 * q);
            rz = (u.ranged ? 0.2 : -0.3) * Math.sin(q * Math.PI);
          } else if (ttn < 0.24) {
            lunge = -0.16 * (1 - ttn / 0.24);
            rz = 0.1 * (1 - ttn / 0.24);
          }
          lunge -= 0.12 * hit;
          sq = 1 - 0.16 * hit;
          if (hit > 0) rz += 0.14 * hit;
          const a = base + u.face;
          wx += Math.cos(a) * lunge * s;
          wz += Math.sin(a) * lunge * s;
        } else {
          // 倒下：侧翻；等着爬起来的就躺着，不然沉下去、化掉
          const p = Math.min(1, (t - u.deadT) / 0.45);
          rx = (v.seed < 0.5 ? 1 : -1) * p * 1.45;
          if (!waiting) {
            y = -Math.max(0, (t - u.deadT - 0.5) * 0.5) * s;
            v.inst.dissolve = Math.max(0, Math.min(1, (t - u.deadT - 0.45) / 0.8));
          }
        }
        v.wx = wx;
        v.wz = wz;
        const wide = s * (1 + (1 - sq) * 0.6);
        v.inst.setMatrix(trs(this.m, wx, y, wz, ry, rx, rz, wide, s * sq, wide));
      }
      // 巨像和精英头顶一条血条（带盾的再叠一条金的）：一眼看得出大家伙还剩多少
      if (u.alive && u.elite) {
        const w = GIANT_KINDS.includes(u.kind) ? 1.7 : 1.0, top = 0.9 * s + 0.45;
        const f = Math.max(0, Math.min(1, u.hp / u.maxHp));
        bar(wx, top, wz, w + 0.1, 0.24, [0.03, 0.03, 0.03]);
        const off = -w / 2 + (w * f) / 2;
        bar(wx + bx * off, top + 0.012, wz + bz * off, Math.max(0.02, w * f), 0.15, u.side === 0 ? [0.25, 1.0, 0.4] : [1.1, 0.16, 0.14]);
        if (u.shield > 0) {
          const g = Math.max(0.02, Math.min(1, u.shield / u.maxHp));
          const og = -w / 2 + (w * g) / 2;
          bar(wx + bx * og - bz * -0.11, top + 0.024, wz + bz * og + bx * -0.11, w * g, 0.07, [1.3, 1.0, 0.25]);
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

  // ───────────────────────── 阅兵（调试、截图） ─────────────────────────

  /** 调试：开战机位凑近看（zoom = 拉近多少倍；fx、fz = 对着战场上的哪一点） */
  closeUp(zoom: number, fx = L / 2, fz = 0): void {
    const [cx, cz] = this.fieldToWorld(this.rival, fx, fz);
    this.goal.target = [cx, 0, cz];
    this.goal.distance = this.battleDistance / Math.max(0.1, zoom);
    this.applyCamera(1);
  }

  /**
   * 把每一种兵各摆一排在战场上（不是打仗）：己方在左、对手在右，每排从阵后到阵前是 站、跑、蓄力、出手、换一种劈法、倒地。
   * live = 每个都把自己的片段循环着放（看动作）；不然定在那一刻（截图）。zoom = 机位拉近多少倍，row = 机位对着第几排。
   * page = 摆哪一批：0 四国的步兵、弓手、近卫（十二排），1 八种专属的兵（八排）。wear = 打到第几档；tier = 神格阶；traits = 带上词条的打扮。off = 撤掉。
   */
  parade(o: { off?: boolean; live?: boolean; page?: number; zoom?: number; row?: number; wear?: number; tier?: number; traits?: boolean; mummy?: boolean } = {}): number {
    for (const p of this.paradeList) p.inst.remove();
    this.paradeList = [];
    if (o.off === true) {
      this.setView('build', this.rival, true);
      return 0;
    }
    const kinds: { kind: UnitKind; ranged: boolean; owner: Empire }[] = [];
    if ((o.page ?? 0) === 0) for (const e of ['egypt', 'aztec', 'qin', 'greece'] as const) kinds.push({ kind: 'line', ranged: false, owner: e }, { kind: 'line', ranged: true, owner: e }, { kind: 'guard', ranged: false, owner: e });
    else {
      kinds.push({ kind: 'terracotta', ranged: false, owner: 'qin' }, { kind: 'jaguar', ranged: false, owner: 'aztec' }, { kind: 'hoplite', ranged: false, owner: 'greece' }, { kind: 'anubis', ranged: false, owner: 'egypt' }, { kind: 'colossus', ranged: false, owner: 'qin' });
      kinds.push({ kind: 'sphinx', ranged: false, owner: 'egypt' }, { kind: 'serpent', ranged: false, owner: 'aztec' }, { kind: 'hydra', ranged: false, owner: 'greece' });
    }
    const cols: { anim: AnimName; at: number }[] = [{ anim: 'idle', at: 0 }, { anim: 'run', at: 0.15 }, { anim: 'attack', at: -0.1 }, { anim: 'attack', at: 0.02 }, { anim: 'attack2', at: 0.02 }, { anim: 'death', at: 0.45 }];
    const gap = (2 * TUNE.fieldHalf - 0.8) / Math.max(1, kinds.length - 1);
    const k = this.rival, [dx, dz] = this.dir(k), base = Math.atan2(dz, dx);
    for (const side of [0, 1] as const) {
      kinds.forEach((kd, row) => {
        const look: UnitLook = { ...kd, ally: side === 0, tier: o.tier ?? 1, bronze: o.traits === true, obsidian: o.traits === true, thunder: o.traits === true, mummy: o.mummy === true, heads: 2, wear: isHumanoid(kd.kind) && o.mummy !== true ? o.wear ?? 0 : 0 };
        const scale = (kd.kind === 'sphinx' ? 2.3 : kd.kind === 'colossus' ? 2.4 : kd.kind === 'hydra' ? 2.2 : kd.kind === 'serpent' ? 2.0 : kd.kind === 'anubis' ? 1.5 : kd.kind === 'hoplite' ? 1.12 : kd.kind === 'jaguar' ? 0.92 : 1) * UNIT_SCALE;
        cols.forEach((c, i) => {
          const fx = side === 0 ? 3 + i * 1.9 : L - 3 - i * 1.9, fz = -TUNE.fieldHalf + 0.4 + row * gap;
          const [wx, wz] = this.fieldToWorld(k, fx, fz);
          const made = this.spawnUnit(look);
          const ry = -(base + (side === 0 ? 0 : Math.PI));
          let time = 0;
          if (made.skin !== null) {
            const tm = this.troops.timing(look, c.anim);
            time = c.anim === 'attack' || c.anim === 'attack2' ? tm.hit + c.at : c.at * (c.anim === 'death' ? tm.duration / 0.6 : 1);
            this.troops.pose(made.skin, look, c.anim, time);
            made.skin.setMatrix(trs(this.m, wx, 0, wz, ry + HALF_PI, 0, 0, scale * TROOP_SCALE));
          } else made.inst.setMatrix(trs(this.m, wx, kd.kind === 'serpent' ? 0.25 * scale : 0, wz, ry, c.anim === 'death' ? 1.2 : 0, c.anim === 'attack' && i === 3 ? -0.3 : 0, scale));
          this.paradeList.push({ ...made, look, anim: c.anim, time, live: o.live === true });
        });
      });
    }
    this.setView('battle', k, true, 1 / (o.zoom ?? 1));
    if (o.row !== undefined) {
      const [cx, cz] = this.fieldToWorld(k, L / 2 - 0.5, -TUNE.fieldHalf + 0.4 + o.row * gap);
      this.goal.target = [cx, 0, cz];
      this.applyCamera(1);
    }
    return this.paradeList.length;
  }

  // ───────────────────────── 帧 ─────────────────────────

  update(dt: number, aspect: number): void {
    this.time += dt;
    // 一帧里搭几个看花了多少工夫：头一个总要搭，之后超过 4 毫秒就留到下一帧
    const warmFrom = performance.now();
    for (let k = 0; this.warmQueue.length > 0 && (k === 0 || performance.now() - warmFrom < 4); k++) {
      const w = this.warmQueue.shift()!;
      if (isHumanoid(w.kind)) this.troops.warm(w);
      else this.mesh(`unit|${unitKey(w)}`, () => unitGeo(w, SIDE_FLAG[w.ally ? 0 : 1]));
    }
    for (const p of this.paradeList) {
      if (!p.live || p.skin === null) continue;
      p.time += dt;
      const tm = this.troops.timing(p.look, p.anim);
      this.troops.pose(p.skin, p.look, p.anim, p.anim === 'idle' || p.anim === 'run' ? p.time : p.time % (tm.duration + 0.4));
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
  /** 读数（验收用）：带骨骼的兵有几个、三档破损各几个、动作表一共切了多少档姿势（不跟人数走）、机位现在朝哪 */
  get troopStats(): { skinned: number; wear: [number, number, number]; poses: number; yaw: number; pitch: number } {
    const wear: [number, number, number] = [0, 0, 0];
    let skinned = 0;
    for (const v of this.units.values()) {
      if (v.skin === null) continue;
      skinned++;
      wear[Math.max(0, Math.min(2, v.wear))]!++;
    }
    return { skinned, wear, poses: this.troops.poses, yaw: this.r.camera.yaw, pitch: this.r.camera.pitch };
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
  // 只有兵描边（材质里开了描边的只有兵那一种）：敌我各一种颜色的细边
  r.outline.mode = 'hull';
  r.outline.width = 2.6;
  r.outline.wobble = 0;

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

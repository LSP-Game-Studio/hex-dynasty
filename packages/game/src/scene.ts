// 3D 的世界：自己的六边形岛在近处，身后一片扇形的陆地伸向三座对手的城；仗就在岛和城之间的那条长地上打。
// 三个机位：建造（高俯视，岛占画面一半）、侦察（同样的角度看对手的城）、开战（压低、横过来看——己方在左，对手在右）。
// 这里只管画和拾取：岛是什么样、兵在哪、谁打了谁，全读内核；内核的战场 20 步/秒，画面在两步之间插值。
import { buildEnvMap, skyEnv } from '@dream/engine';
import type { Instance, Material, Mesh, Renderer } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { Geo, MAT_GLOW, box, buildMesh, cyl, lathe } from '@dream/procgen';
import { BATTLE_DT, HEX_COUNT, TUNE, hexXZ } from '@hex/kernel';
import type { Battle, BattleEvent, Board, District, Doctrine, Shot, Terrain, Unit, UnitKind } from '@hex/kernel';
import { TILE_H, districtGeo, shotGeo, tileGeo, unitGeo } from './models';
import { COL, DOC_COL } from './theme';

type M4 = Float32Array;
const TMP = new Float32Array(16);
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

export type View = 'build' | 'battle' | 'scout';

interface HexView {
  tile: Instance | null;
  tileKey: string;
  house: Instance | null;
  houseKey: string;
  /** 建筑刚变过（放下、升级、推进时代）：弹一下 */
  pop: number;
  x: number;
  z: number;
  y: number;
}
interface Island {
  hexes: HexView[];
  ox: number;
  oz: number;
  team: Doctrine;
  ally: boolean;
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
  strikes: { side: 0 | 1; era: number }[];
  deaths: number;
  hits: number;
  shots: number[];
  heavy: number;
  mercs: number;
  bribes: number;
}

export class World {
  private readonly mats: Material[];
  private readonly meshes = new Map<string, Mesh>();
  private readonly player: Island;
  private readonly rivals: Island[] = [];
  private readonly units = new Map<number, UnitView>();
  private shots: ShotView[] = [];
  private readonly rings: Instance[] = [];
  private readonly bars: Instance[] = [];
  private barsUsed = 0;
  private readonly hoverRing: Instance;
  private readonly selectRing: Instance;
  private readonly arrow: Instance;
  private readonly m = new Float32Array(16);
  private time = 0;
  view: View = 'build';
  private rival = 1;
  private readonly goal = { target: [0, 0, 0.3] as Vec3, pitch: 0.94, yaw: 0, distance: 26 };
  private battleDistance = 32;
  private aspectFit = 1;
  private acc = 0;
  private battleTick = -1;

  private constructor(
    private readonly r: Renderer,
    private readonly tex: Readonly<Record<string, ImageBitmap>>,
    playerDoc: Doctrine,
  ) {
    const mk = (o: Parameters<Renderer['createMaterial']>[0]): Material => r.createMaterial({ kind: 'pbr', baseColor: [1, 1, 1, 1], outline: false, roughness: 0.78, specular: 0.04, envScale: 0.5, ...o });
    this.mats = [mk({ name: 'solid' }), mk({ name: 'card', doubleSided: true }), mk({ name: 'glow', unlit: true, emissive: [0.9, 0.9, 0.9] })];
    this.buildLand();
    this.player = this.makeIsland(0, 0, playerDoc, true);
    const ring = lathe([[0.86, 0], [0.97, 0], [0.97, 0.03], [0.86, 0.03]], 6, { col: [1, 1, 1], mat: MAT_GLOW });
    const ringMesh = this.mesh('ring', ring);
    this.hoverRing = r.addStatic(ringMesh, { castShadow: false });
    this.selectRing = r.addStatic(ringMesh, { castShadow: false });
    this.hoverRing.visible = false;
    this.selectRing.visible = false;
    const arrow = new Geo();
    for (let i = 0; i < 5; i++) arrow.add(cyl({ r0: 0.34, r1: 0, h: 0.7, sides: 3, col: [1, 1, 1] }).setMat(MAT_GLOW).rotZ(-Math.PI / 2).scale(1, 0.12, 1).translate(i * 1.5, 0.06, 0));
    this.arrow = r.addStatic(this.mesh('arrow', arrow), { castShadow: false });
    this.arrow.visible = false;
  }

  static create(r: Renderer, tex: Readonly<Record<string, ImageBitmap>>, playerDoc: Doctrine): World {
    applyLook(r);
    return new World(r, tex, playerDoc);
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
    // 海
    const sea = new Geo();
    sea.quad([-260, -0.3, 200], [260, -0.3, 200], [260, -0.3, -260], [-260, -0.3, -260], [COL.sea[0], COL.sea[1], COL.sea[2]]);
    const seaMat = r.createMaterial({ name: 'sea', kind: 'pbr', baseColor: [1, 1, 1, 1], roughness: 0.22, specular: 0.08, envScale: 0.9, outline: false });
    r.addStatic(r.createMesh(buildMesh(sea, 'sea', { ao: false }), [seaMat]), { castShadow: false, terrain: true });
    // 岛脚下的沙滩、身后扇形的陆地（三条战场都在这片地上）、三座城脚下的台地
    const land = new Geo();
    const sand: [number, number, number] = [COL.sand[0], COL.sand[1], COL.sand[2]];
    land.add(lathe([[5.6, -0.3], [5.2, -0.02], [0, -0.02]], 24, { col: sand, capTop: true, smooth: true }));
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

  private makeIsland(ox: number, oz: number, team: Doctrine, ally: boolean): Island {
    const hexes: HexView[] = [];
    for (let i = 0; i < HEX_COUNT; i++) {
      const [x, z] = hexXZ(i);
      hexes.push({ tile: null, tileKey: '', house: null, houseKey: '', pop: 0, x: ox + x, z: oz + z, y: 0 });
    }
    return { hexes, ox, oz, team, ally };
  }

  /** 把一座岛画成 board 的样子（只动变了的格子） */
  private syncIsland(isl: Island, board: Board, animate: boolean): void {
    for (let i = 0; i < HEX_COUNT; i++) {
      const h = board.hexes[i]!;
      const v = isl.hexes[i]!;
      const built = h.district !== null && h.unlocked;
      const terrain: Terrain = h.terrain;
      const tk = `${terrain}|${built ? 1 : 0}|${i % 3}|${h.unlocked ? 1 : 0}`;
      if (tk !== v.tileKey) {
        v.tile?.remove();
        v.tile = this.r.addStatic(this.mesh(`tile|${terrain}|${built ? 1 : 0}|${i % 3}`, () => tileGeo(terrain, i % 3, built)), { castShadow: true, terrain: true });
        v.tileKey = tk;
        const lift = h.unlocked ? 0 : -0.16;
        v.y = TILE_H[terrain] + lift;
        v.tile.setMatrix(trs(this.m, v.x, lift, v.z));
        if (!h.unlocked) v.tile.setTint(0.36, 0.42, 0.5);
      }
      const hk = built ? `${h.district}|${h.era}|${h.level}` : '';
      if (hk !== v.houseKey) {
        v.house?.remove();
        v.house = null;
        if (built) {
          const d = h.district as District;
          v.house = this.r.addStatic(this.mesh(`house|${d}|${h.era}|${isl.team}`, () => districtGeo(d, h.era, DOC_COL[isl.team])), { castShadow: true });
          if (animate) v.pop = 1;
        }
        v.houseKey = hk;
      }
      if (v.house !== null) {
        const lv = 0.8 + 0.14 * h.level;
        // 刚变过的弹一下：先鼓起来再落回去
        const k = 1 + 0.3 * Math.sin(Math.min(1, v.pop) * Math.PI);
        v.house.setMatrix(trs(this.m, v.x, v.y, v.z, isl.ally ? 0 : Math.PI, 0, 0, lv * k, lv * (2 - k), lv * k));
      }
    }
  }

  setPlayer(board: Board, team: Doctrine, animate = true): void {
    if (this.player.team !== team) {
      this.player.team = team;
      for (const v of this.player.hexes) v.houseKey = '~';
    }
    this.syncIsland(this.player, board, animate);
    this.lastBoard = board;
  }
  private lastBoard: Board | null = null;

  setRivals(list: readonly { board: Board; doctrine: Doctrine; alive: boolean }[]): void {
    list.forEach((rv, k) => {
      let isl = this.rivals[k];
      const [cx, cz] = this.rivalCenter(k);
      if (isl === undefined) {
        isl = this.makeIsland(cx, cz, rv.doctrine, false);
        this.rivals[k] = isl;
        const base = lathe([[5.9, -0.3], [5.5, 0.01], [0, 0.01]], 24, { col: [COL.sand[0] * 0.9, COL.sand[1] * 0.9, COL.sand[2] * 0.9], capTop: true, smooth: true });
        this.r.addStatic(this.mesh('rivalBase', base), { castShadow: false, terrain: true }).setMatrix(trs(this.m, cx, 0, cz));
      }
      isl.team = rv.doctrine;
      this.syncIsland(isl, rv.board, false);
      // 被征服的城：整座暗下去
      for (const v of isl.hexes) {
        const t = rv.alive ? 1 : 0.32;
        v.house?.setTint(t, t, t);
      }
    });
  }

  // ───────────────────────── 高亮 ─────────────────────────

  /** 悬停 / 选中的格子（-1 = 没有）；color 是悬停圈的颜色（能放 = 绿，不能放 = 红，平常 = 白） */
  setCursor(hover: number, selected: number, color: Vec3): void {
    const put = (inst: Instance, i: number, c: Vec3, lift: number): void => {
      inst.visible = i >= 0;
      if (i < 0) return;
      const v = this.player.hexes[i]!;
      inst.setMatrix(trs(this.m, v.x, v.y + lift, v.z));
      inst.setTint(c[0] * 1.6, c[1] * 1.6, c[2] * 1.6);
    };
    put(this.hoverRing, hover, color, 0.012);
    put(this.selectRing, selected, [1, 0.78, 0.3], 0.02);
  }

  /** 画一批贴地的光条：三角共鸣（三格连成一圈）和悬停时的相邻连线 */
  setLinks(links: readonly { a: number; b: number; color: Vec3; width?: number; lift?: number }[]): void {
    const mesh = this.mesh('bar', () => box([1, 0.03, 1], { col: [1, 1, 1], base: true }).setMat(MAT_GLOW));
    let n = 0;
    const pulse = 0.85 + 0.15 * Math.sin(this.time * 5);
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
      inst.setMatrix(trs(this.m, (a.x + b.x) / 2, Math.max(a.y, b.y) + (l.lift ?? 0.05), (a.z + b.z) / 2, Math.atan2(-dz, dx), 0, 0, len * 0.62, 1, l.width ?? 0.09));
      inst.setTint(l.color[0] * 1.5 * pulse, l.color[1] * 1.5 * pulse, l.color[2] * 1.5 * pulse);
    }
    for (let i = n; i < this.barsUsed; i++) this.bars[i]!.visible = false;
    this.barsUsed = n;
  }

  /** 三角里的格子脚下垫一圈金边 */
  setTriangleHexes(list: readonly number[]): void {
    const mesh = this.mesh('ring', () => new Geo());
    list.forEach((i, n) => {
      let inst = this.rings[n];
      if (inst === undefined) {
        inst = this.r.addStatic(mesh, { castShadow: false });
        this.rings.push(inst);
      }
      const v = this.player.hexes[i]!;
      inst.visible = true;
      inst.setMatrix(trs(this.m, v.x, v.y + 0.006, v.z, 0, 0, 0, 0.98, 0.6, 0.98));
      inst.setTint(1.5, 1.05, 0.3);
    });
    for (let i = list.length; i < this.rings.length; i++) this.rings[i]!.visible = false;
  }

  // ───────────────────────── 机位和拾取 ─────────────────────────

  /** 开战前按两边的人数定机位远近：人少就凑近看（头几年一边十来个兵），人多再拉远 */
  setBattleSize(units: number): void {
    this.battleDistance = 22 + 10 * Math.min(1, Math.max(0, (units - 30) / 170));
  }

  setView(view: View, rival: number, snap = false): void {
    this.view = view;
    this.rival = rival;
    const g = this.goal;
    const [dx, dz] = this.dir(rival);
    const a = Math.atan2(dz, dx);
    if (view === 'build') {
      g.target = [0, 0, 0.35];
      g.pitch = (54 * Math.PI) / 180;
      g.yaw = 0;
      g.distance = 26;
      this.shadowBox(0, 0, 7.5);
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
      g.distance = this.battleDistance;
      this.shadowBox(cx, cz, 19);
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

  /** 开局之后把这一局会用到的兵的网格先搭好（每帧搭两个），免得开战那一下现搭卡一下 */
  prewarm(player: Doctrine, rivals: readonly Doctrine[]): void {
    this.warmQueue = [];
    const add = (kind: UnitKind, era: number, ranged: boolean, team: string, side: 0 | 1): void => {
      const key = `${kind}|${era}|${ranged ? 1 : 0}|${team}|${side}`;
      if (!this.meshes.has(`unit|${key}`)) this.warmQueue.push({ key, kind: team === 'merc' ? 'merc' : kind, era, ranged, team: team === 'merc' ? COL.gold : DOC_COL[team as Doctrine], ally: side === 0 });
    };
    const sides: [string, 0 | 1][] = [[player, 0], ['merc', 0], ...rivals.map((d): [string, 0 | 1] => [d, 1])];
    for (let era = 1; era <= 5; era++) {
      for (const [team, side] of sides) {
        add('line', era, false, team, side);
        add('line', era, true, team, side);
        if (team !== 'merc') {
          add('guard', era, false, team, side);
          add('titan', era, false, team, side);
          add('swarmling', era, false, team, side);
        }
      }
    }
  }
  private warmQueue: { key: string; kind: UnitKind; era: number; ranged: boolean; team: Vec3; ally: boolean }[] = [];

  private unitKey(u: Unit, b: Battle): string {
    return `${u.kind}|${u.era}|${u.ranged ? 1 : 0}|${u.golden ? 'merc' : b.sides[u.side].doctrine}|${u.side}`;
  }

  clearBattle(): void {
    for (const v of this.units.values()) v.inst.remove();
    this.units.clear();
    for (const s of this.shots) s.inst.remove();
    this.shots = [];
    this.battleTick = -1;
    this.acc = 0;
  }

  /** 吃掉内核这几步攒下的事件：起弹丸、喷火花；返回这一帧发生了什么（声音和震屏用） */
  consume(events: BattleEvent[], b: Battle): Fx {
    const fx: Fx = { strikes: [], deaths: 0, hits: 0, shots: [], heavy: 0, mercs: 0, bribes: 0 };
    const k = this.rival;
    let sparks = 0;
    for (const e of events) {
      if (e.k === 'shot') {
        const s = e.shot;
        fx.shots.push(s.tower ? s.era + 10 : s.era);
        if (this.shots.length < 260) {
          const inst = this.r.addStatic(this.mesh(`shot|${s.era}|${s.tower ? 1 : 0}`, () => shotGeo(s.era, s.tower)), { castShadow: false });
          this.shots.push({ inst, shot: s });
        }
      } else if (e.k === 'hit') {
        fx.hits++;
        if (e.heavy) fx.heavy++;
        if (sparks++ < 10) {
          const [x, z] = this.fieldToWorld(k, e.x, e.z);
          const hot = e.era >= 3;
          this.r.particles.burst({ position: [x, 0.5, z], count: e.heavy ? 9 : 3, speed: [0.8, e.heavy ? 4 : 2.2], life: [0.18, 0.5], size: [0.04, e.heavy ? 0.16 : 0.09], spread: 1.3, color: hot ? [2.2, 1.3, 0.4, 1] : [0.9, 0.85, 0.7, 0.9], colorEnd: hot ? [0.6, 0.15, 0.02, 0] : [0.6, 0.55, 0.45, 0], gravity: 5, drag: 1.5, additive: hot ? 1 : 0, shape: hot ? 'spark' : 'dot', stretch: hot ? 0.04 : 0, priority: 3 });
        }
      } else if (e.k === 'death') {
        fx.deaths++;
        const [x, z] = this.fieldToWorld(k, e.x, e.z);
        this.r.particles.burst({ position: [x, 0.3, z], count: e.kind === 'titan' ? 26 : 6, speed: [0.5, e.kind === 'titan' ? 4.5 : 2], life: [0.35, 0.9], size: [0.1, e.kind === 'titan' ? 0.4 : 0.22], spread: 1.4, radius: 0.2, color: [0.72, 0.66, 0.5, 0.75], colorEnd: [0.6, 0.55, 0.45, 0], gravity: 1.5, drag: 2.2, additive: 0, shape: 'dot', priority: 2 });
      } else if (e.k === 'strike') {
        fx.strikes.push({ side: e.side, era: e.era });
        const [x, z] = this.fieldToWorld(k, e.x, e.z);
        const cold = e.era >= 5;
        const c: Vec3 = cold ? [0.5, 1.6, 2.2] : e.era >= 3 ? [2.4, 1.3, 0.4] : [1.6, 1.3, 0.9];
        this.r.lights.flash({ position: [x, 2.5, z], color: c, intensity: 5 + e.era, radius: 12, life: 0.5 });
        this.r.particles.burst({ position: [x, 0.3, z], count: 70, speed: [2, 9 + e.era], life: [0.4, 1.2], size: [0.08, 0.34], spread: 1.35, radius: e.r * 0.4, color: [c[0], c[1], c[2], 1], colorEnd: [c[0] * 0.3, c[1] * 0.15, c[2] * 0.1, 0], gravity: 6, drag: 1.2, additive: 1, shape: 'spark', stretch: 0.03, priority: 0 });
        this.r.particles.burst({ position: [x, 0.2, z], count: 40, speed: [1, 5], life: [0.8, 1.8], size: [0.3, 0.9], spread: 1.5, radius: e.r * 0.6, color: [0.55, 0.5, 0.42, 0.8], colorEnd: [0.5, 0.46, 0.4, 0], gravity: -0.4, drag: 2.5, additive: 0, shape: 'dot', priority: 1 });
        if (cold) this.r.beams.flash([x, 40, z], [x, 0, z], { color: [0.6, 1.8, 2.6], width: 2.2, life: 0.6 });
        const mark = this.r.marks.add({ kind: 'ring', x, y: z, inner: e.r * 0.55, outer: e.r }, { color: c, pattern: 'telegraph', opacity: 0.45, fill: 0, fadeIn: 0 });
        mark.fadeOut(0.7);
      } else if (e.k === 'merc' || e.k === 'bribe') {
        if (e.k === 'merc') fx.mercs++;
        else fx.bribes++;
        const [x, z] = this.fieldToWorld(k, e.x, e.z);
        this.r.lights.flash({ position: [x, 2, z], color: [2.2, 1.7, 0.5], intensity: 4, radius: 9, life: 0.5 });
        this.r.particles.burst({ position: [x, 1.2, z], count: 46, speed: [1, 5], life: [0.5, 1.3], size: [0.06, 0.16], spread: 1.5, radius: 2, color: [2.4, 1.8, 0.4, 1], colorEnd: [1.2, 0.6, 0.05, 0], gravity: 3, drag: 1, additive: 1, shape: 'spark', stretch: 0.02, priority: 1 });
      }
    }
    return fx;
  }

  /** 每帧：把兵和弹丸摆到位。stepped = 这一帧内核走了几步；alpha = 两步之间走到哪了 */
  drawBattle(b: Battle, alpha: number): void {
    const k = this.rival;
    const [dx, dz] = this.dir(k);
    const base = Math.atan2(dz, dx);
    const t = b.t - BATTLE_DT * (1 - alpha);
    for (const u of b.units) {
      let v = this.units.get(u.id);
      const key = this.unitKey(u, b);
      if (v !== undefined && v.key !== key) {
        v.inst.remove();
        this.units.delete(u.id);
        v = undefined;
      }
      if (!u.alive && t - u.deadT > 1.3) {
        if (v !== undefined) {
          v.inst.remove();
          this.units.delete(u.id);
        }
        continue;
      }
      if (v === undefined) {
        if (!u.alive && b.tick - this.battleTick > 2) continue;
        const team = u.golden ? COL.gold : DOC_COL[b.sides[u.side].doctrine];
        const inst = this.r.addStatic(this.mesh(`unit|${key}`, () => unitGeo(u.golden ? 'merc' : u.kind, u.era, u.ranged, team, u.side === 0)), { castShadow: true });
        v = { inst, key, x0: u.x, z0: u.z, x1: u.x, z1: u.z, tick: b.tick, seed: (u.id * 0.618034) % 1 };
        this.units.set(u.id, v);
      }
      if (v.tick !== b.tick) {
        v.x0 = v.x1; v.z0 = v.z1;
        v.x1 = u.x; v.z1 = u.z;
        v.tick = b.tick;
      }
      const fx = v.x0 + (v.x1 - v.x0) * alpha, fz = v.z0 + (v.z1 - v.z0) * alpha;
      const wx = dx * (R0 + fx) - dz * fz, wz = dz * (R0 + fx) + dx * fz;
      const s = u.scale * UNIT_SCALE;
      let y = 0, rz = 0, rx = 0;
      const ry = -(base + u.face);
      if (u.alive) {
        if (u.moving) {
          y = Math.abs(Math.sin(t * 9 + v.seed * 6.28)) * 0.07 * s;
          rz = -0.08;
        }
        const since = t - u.atkT;
        if (since >= 0 && since < 0.28) rz = (u.ranged ? 0.22 : -0.42) * Math.sin((since / 0.28) * Math.PI);
        const hurt = t - u.hurtT;
        v.inst.flash = hurt >= 0 && hurt < 0.14 ? -0.9 * (1 - hurt / 0.14) : u.frenzy > 0 ? 0.25 : 0;
      } else {
        // 倒下：侧翻、沉下去、化掉
        const p = Math.min(1, (t - u.deadT) / 0.45);
        rx = (v.seed < 0.5 ? 1 : -1) * p * 1.45;
        y = -Math.max(0, (t - u.deadT - 0.5) * 0.5) * s;
        v.inst.dissolve = Math.max(0, Math.min(1, (t - u.deadT - 0.45) / 0.8));
        v.inst.flash = 0;
      }
      v.inst.setMatrix(trs(this.m, wx, y, wz, ry, rx, rz, s));
    }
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
      const arc = s.tower ? 4.5 + dist * 0.12 : s.era >= 5 ? 0 : s.era === 4 ? dist * 0.03 : dist * 0.12;
      const y0 = s.tower ? 1.2 : s.era >= 5 && !s.tower ? 0.9 : 0.6;
      const y = y0 + (0.5 - y0) * q + 4 * q * (1 - q) * arc;
      const wx = dx * (R0 + fx) - dz * fz, wz = dz * (R0 + fx) + dx * fz;
      const yaw = -(base + Math.atan2(s.z1 - s.z0, s.x1 - s.x0));
      const slope = Math.atan2((0.5 - y0) + 4 * (1 - 2 * q) * arc, Math.max(0.01, dist));
      sv.inst.setMatrix(trs(this.m, wx, y, wz, yaw, 0, slope, UNIT_SCALE));
    }
    this.battleTick = b.tick;
  }

  // ───────────────────────── 帧 ─────────────────────────

  update(dt: number, aspect: number): void {
    this.time += dt;
    for (let k = 0; k < 2 && this.warmQueue.length > 0; k++) {
      const w = this.warmQueue.shift()!;
      this.mesh(`unit|${w.key}`, () => unitGeo(w.kind, w.era, w.ranged, w.team, w.ally));
    }
    this.aspectFit = Math.max(1, 16 / 9 / Math.max(0.5, aspect));
    this.applyCamera(1 - Math.exp(-dt * 5.5));
    // 建筑的弹一下
    let popping = false;
    for (const v of this.player.hexes) {
      if (v.pop > 0) {
        v.pop = Math.max(0, v.pop - dt * 3.2);
        popping = true;
      }
    }
    if (popping && this.lastBoard !== null) this.syncIsland(this.player, this.lastBoard, false);
    if (this.arrow.visible) {
      const pulse = 1.1 + 0.5 * Math.sin(this.time * 4);
      this.arrow.setTint(1.6 * pulse, 0.5 * pulse, 0.25 * pulse);
    }
  }

  /** 放下 / 升级 / 推进时代时在那一格喷一把 */
  celebrate(hex: number, color: Vec3, big = false): void {
    const v = this.player.hexes[hex]!;
    this.r.particles.burst({ position: [v.x, v.y + 0.3, v.z], count: big ? 40 : 18, speed: [1, big ? 5 : 3], life: [0.4, 1], size: [0.04, 0.12], spread: 1.2, radius: 0.5, color: [color[0] * 2, color[1] * 2, color[2] * 2, 1], colorEnd: [color[0], color[1], color[2], 0], gravity: 4, drag: 1.2, additive: 1, shape: 'spark', stretch: 0.02, priority: 1 });
    if (big) this.r.lights.flash({ position: [v.x, v.y + 1.5, v.z], color: [color[0] * 2, color[1] * 2, color[2] * 2], intensity: 3, radius: 6, life: 0.5 });
  }

  /** 画面上现在有多少个兵的实例（验收用） */
  get unitCount(): number {
    return this.units.size;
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

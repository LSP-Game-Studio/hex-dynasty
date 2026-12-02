// 游戏的外壳：把内核（规则）、场景（3D 的岛和战场）、界面、声音、输入接在一起。
// 建造是静的：点什么改什么，改完整盘重算一遍。开战是实时的：内核每秒走 20 步，画面在两步之间插值。
// 存档：局外（难度梯）和进行到建造阶段的那一局，每次改动之后写一遍；打到一半关掉 = 回到那一年开战之前。
// 地址参数：?seed=数字（固定随机）  ?fresh=1（不读存档）  ?mute=1  ?speed=倍数（QA 快进）
// 调试：window.__game（state / act / find / hexScreen / cheat……）。
import type { Renderer } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { cell, createCanvasMeasure, createUi } from '@dream/ui';
import type { Rgba, SpriteInfo, Ui, UiProbe } from '@dream/ui';
import {
  BATTLE_DT, DISTRICT, ERA, NEIGHBORS, RIVAL, TERRAIN, TIERS, TRIPLES, TUNE, beginBattle, createRng, growRival, bestStrikeSpot, buildable, buyBribe, buyMercs, canPlace, createMeta, createRun, endBattle, evalPlayer,
  evalRival, expand, expandCost, hpShare, modernize, move, parseMeta, place, previewPlace, recordRun, redraw, redrawCost, sell, serializeMeta, setTarget, stepBattle, strike, takeLoot,
  triangleName, upgrade,
} from '@hex/kernel';
import type { Battle, District, Doctrine, Eval, Meta, Report, Rival, Run } from '@hex/kernel';
import type { Sound } from './audio';
import { buildHud } from './hud';
import type { HudCells, HudHost, Preview, Screen } from './hud';
import { World } from './scene';
import { C, DOC_COL } from './theme';

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export function memoryKv(): KeyValue {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

/** 卡面的图集（生成的建筑图拼在一张图上）；没有就只写字 */
export interface IconSheet {
  sprites: Record<string, SpriteInfo>;
  image: OffscreenCanvas | ImageBitmap;
  width: number;
  height: number;
}

export interface GameOptions {
  renderer: Renderer;
  canvas: HTMLCanvasElement;
  kv: KeyValue;
  sound: Sound;
  params: URLSearchParams;
  /** 生成的贴图（名字 → 图）：没有就用场景自己画的 */
  textures?: Readonly<Record<string, ImageBitmap>>;
  icons?: IconSheet;
}

const SAVE_KEY = 'hex-dynasty.meta.v1';

export interface GameApi {
  state(): Record<string, unknown>;
  act(name: string, arg?: number | string): boolean;
  find(id: string): UiProbe | null;
  run(): Run | null;
  battle(): Battle | null;
  meta(): Meta;
  /** 自己岛上一格在屏幕上的位置（CSS 像素） */
  hexScreen(i: number): { x: number; y: number };
  /** 战场上一点在屏幕上的位置 */
  fieldScreen(fx: number, fz: number): { x: number; y: number };
  /** 岛上所有两两相邻的三格（都城不算） */
  triples(): readonly (readonly number[])[];
  /** 手里第 card 张牌能不能放到 hex */
  canPlace(card: number, hex: number): boolean;
  /** 画面的读数：最近 120 帧的帧时间、绘制次数、实例数 */
  perf(): { frameMs: number; worstMs: number; cpuMs: number; gpuMs: number | null; drawCalls: number; instances: number; triangles: number; units: number };
  cheat: {
    gold(n: number): void;
    science(n: number): void;
    /** 把手牌换成这几张 */
    hand(types: District[]): void;
    /** 这一仗：把对面 / 自己的血压到见底 */
    win(): void;
    lose(): void;
    strikeReady(): void;
    /** 让两边都按规则自己长几年（看后期的大场面用） */
    grow(years: number): void;
    /** 直接把战果改成 n 胜（留最后一道墙给最后一仗） */
    almostWon(): void;
  };
}

export class Game implements HudHost {
  screen: Screen = 'title';
  help = false;
  meta: Meta;
  run: Run | null = null;
  battle: Battle | null = null;
  report: Report | null = null;
  ev: Eval | null = null;
  rivalEv: Eval[] = [];
  selectedCard = 0;
  selectedHex = -1;
  hoverHex = -1;
  moving = -1;
  scouting = false;
  preview: Preview | null = null;
  toast: { text: string; color: Rgba } | null = null;
  readonly cells: HudCells = { share: cell(0.5), strike: cell(0), foeStrike: cell(0) };
  titleDoctrine: Doctrine = 'forge';
  titleTier = 0;
  speed = 1;
  alive: [number, number] = [0, 0];
  battleSeconds = 0;
  readonly ready: Promise<void>;

  private readonly r: Renderer;
  private readonly canvas: HTMLCanvasElement;
  private readonly kv: KeyValue;
  private readonly sound: Sound;
  private readonly ui: Ui;
  private readonly world: World;
  private readonly icons: Set<string>;
  private readonly paramSpeed: number;
  private readonly seedParam: number | null;
  private readyResolve: (() => void) | null = null;
  private last = 0;
  private time = 0;
  private frames = 0;
  private cssW = 0;
  private cssH = 0;
  private uiScale = 1;
  private dirty = true;
  private toastUntil = 0;
  private shake = 0;
  private acc = 0;
  private endAt = -1;
  private readyCue = false;
  private pointer: [number, number] = [-1, -1];
  private readonly frameMs: number[] = [];

  private constructor(o: GameOptions, world: World, ui: Ui, meta: Meta) {
    this.r = o.renderer;
    this.canvas = o.canvas;
    this.kv = o.kv;
    this.sound = o.sound;
    this.ui = ui;
    this.world = world;
    this.meta = meta;
    this.icons = new Set(Object.keys(o.icons?.sprites ?? {}));
    this.paramSpeed = Math.max(0.1, Number(o.params.get('speed') ?? 1) || 1);
    const sp = o.params.get('seed');
    this.seedParam = sp !== null ? Number(sp) >>> 0 : null;
    this.titleTier = meta.unlocked;
    this.ready = new Promise((res) => (this.readyResolve = res));
  }

  static async create(o: GameOptions): Promise<Game> {
    const r = o.renderer;
    const saved = o.params.get('fresh') === '1' ? null : parseMeta(o.kv.getItem(SAVE_KEY));
    const meta = saved ?? createMeta();
    const world = World.create(r, o.textures ?? {}, meta.run?.doctrine ?? 'forge');
    const ui = createUi({ measure: createCanvasMeasure(new OffscreenCanvas(8, 8).getContext('2d')!), glyphs: '0123456789,.:−-+ ', sprites: o.icons?.sprites ?? {} });
    if (o.icons !== undefined) r.ui.setSprites({ width: o.icons.width, height: o.icons.height, image: o.icons.image });
    const game = new Game(o, world, ui, meta);
    // 标题画面后面垫一座示意的岛
    const demo = createRun(20261, game.titleDoctrine, 0);
    world.setPlayer(demo.board, demo.doctrine, false);
    world.setRivals(demo.rivals.map((x) => ({ board: x.board, doctrine: x.doctrine, alive: true })));
    world.setView('build', 1, true);
    game.attachInput();
    game.layout();
    o.sound.ambience(0);
    r.warm();
    await r.ready();
    return game;
  }

  hasIcon(name: string): boolean {
    return this.icons.has(name);
  }

  // ───────────────────────── 帧 ─────────────────────────

  frame(now: number): void {
    const real = this.last === 0 ? 1 / 60 : Math.min(0.1, (now - this.last) / 1000);
    if (this.last !== 0) {
      this.frameMs.push(now - this.last);
      if (this.frameMs.length > 120) this.frameMs.shift();
    }
    this.last = now;
    this.time += real;
    this.layout();
    if (this.toast !== null && this.time >= this.toastUntil) {
      this.toast = null;
      this.dirty = true;
    }
    const b = this.battle;
    if (b !== null && this.run !== null) {
      if (this.screen === 'battle' && !this.help) this.stepBattle(b, real);
      this.world.drawBattle(b, this.screen === 'battle' ? Math.min(1, this.acc / BATTLE_DT) : 1);
    }
    this.world.update(real, this.cssW / Math.max(1, this.cssH));
    if (this.screen === 'build') this.updateLinks();
    if (this.dirty) {
      this.dirty = false;
      this.ui.render(buildHud(this));
    }
    this.ui.update(real, this.time);
    this.shake *= Math.exp(-real * 8);
    if (this.shake < 1e-4) this.shake = 0;
    this.r.camera.shake[0] = (Math.random() - 0.5) * 2 * this.shake;
    this.r.camera.shake[1] = (Math.random() - 0.5) * 2 * this.shake;
    this.r.camera.update(this.cssW / Math.max(1, this.cssH));
    this.r.ui.submit(this.ui.draw());
    this.r.updateFx(real);
    this.r.render(this.time);
    if (++this.frames === 4) this.readyResolve?.();
  }

  private layout(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w === this.cssW && h === this.cssH) return;
    this.cssW = w;
    this.cssH = h;
    this.uiScale = Math.max(0.5, Math.min(2, Math.min(w / 1600, h / 900)));
    this.ui.resize(w, h, this.uiScale);
    this.dirty = true;
  }

  private say(text: string, color: Rgba = C.ink, seconds = 2.2): void {
    this.toast = { text, color };
    this.toastUntil = this.time + seconds;
    this.dirty = true;
  }

  // ───────────────────────── 建造 ─────────────────────────

  /** 规则那边变了：重算、重画、存档 */
  private refresh(animate = true): void {
    const run = this.run;
    if (run === null) return;
    this.ev = evalPlayer(run);
    this.rivalEv = run.rivals.map((_, i) => evalRival(run, i));
    this.world.setPlayer(run.board, run.doctrine, animate);
    this.world.setRivals(run.rivals.map((x) => ({ board: x.board, doctrine: x.doctrine, alive: x.walls > 0 })));
    this.world.setTriangleHexes(this.ev.triangles.flat());
    if (this.selectedCard >= run.hand.length) this.selectedCard = run.hand.length - 1;
    this.updatePreview();
    this.persist();
    this.dirty = true;
  }

  private persist(): void {
    if (this.run !== null && this.run.phase === 'build') this.meta.run = this.run;
    try {
      this.kv.setItem(SAVE_KEY, serializeMeta(this.meta));
    } catch {
      // 存不了就算了：这一局照常玩
    }
  }

  /** 指着的格子、试放的结果、圈的颜色 */
  private updatePreview(): void {
    const run = this.run, ev = this.ev;
    const before = this.preview;
    this.preview = null;
    let color: Vec3 = [1, 1, 1];
    if (run !== null && ev !== null && this.screen === 'build' && !this.scouting && this.hoverHex >= 0) {
      const card = run.hand[this.selectedCard];
      if (this.moving >= 0) {
        const h = run.board.hexes[this.hoverHex]!;
        color = h.unlocked && h.district === null && buildable(h) ? [0.4, 1, 0.5] : [1, 0.35, 0.3];
      } else if (card !== undefined) {
        const after = previewPlace(run, this.selectedCard, this.hoverHex);
        if (after !== null) {
          color = [0.4, 1, 0.5];
          const tri = after.triangles.find((t) => t.includes(this.hoverHex) && !ev.triangles.some((o) => o[0] === t[0] && o[1] === t[1] && o[2] === t[2]));
          const p = this.world.hexScreen(this.hoverHex, this.cssW, this.cssH);
          const u = this.uiScale;
          this.preview = {
            hex: this.hoverHex, x: p.x / u, y: p.y / u, dPower: after.power - ev.power, dGold: after.gold - ev.gold, dSci: after.sci - ev.sci, dUnits: after.units - ev.units,
            triangle: tri !== undefined ? this.triName(run, tri, this.hoverHex, card.type) : null, upgrade: run.board.hexes[this.hoverHex]!.district !== null,
          };
        } else if (run.board.hexes[this.hoverHex]!.district === null || run.board.hexes[this.hoverHex]!.district === card.type) color = [1, 0.35, 0.3];
      }
    }
    this.world.setCursor(this.screen === 'build' && !this.scouting ? this.hoverHex : -1, this.screen === 'build' && !this.scouting ? (this.moving >= 0 ? this.moving : this.selectedHex) : -1, color);
    if ((before === null) !== (this.preview === null) || (before !== null && this.preview !== null && (before.hex !== this.preview.hex || before.dPower !== this.preview.dPower))) this.dirty = true;
  }

  private triName(run: Run, t: readonly [number, number, number], hex: number, type: District): string {
    let mil: District = 'barracks', ind: District = 'forge', civ: District = 'academy';
    for (const i of t) {
      const d = i === hex ? type : run.board.hexes[i]!.district;
      if (d === null) continue;
      const c = DISTRICT[d].cat;
      if (c === 'military') mil = d;
      else if (c === 'industry') ind = d;
      else if (c === 'civic') civ = d;
    }
    return triangleName(mil, ind, civ);
  }

  /** 每帧：三角的金线、试放时的相邻连线（要跟着脉动，所以每帧摆） */
  private updateLinks(): void {
    const run = this.run, ev = this.ev;
    if (run === null || ev === null || this.scouting) {
      this.world.setLinks([]);
      return;
    }
    const links: { a: number; b: number; color: Vec3; width?: number; lift?: number }[] = [];
    const gold: Vec3 = [1, 0.74, 0.22];
    for (const t of ev.triangles) for (let k = 0; k < 3; k++) links.push({ a: t[k]!, b: t[(k + 1) % 3]!, color: gold });
    const card = run.hand[this.selectedCard];
    if (this.preview !== null && card !== undefined) {
      const h = this.preview.hex;
      // 试放的这张牌和哪些邻格有来往：给它光环的、吃它光环的
      const gives = (d: District): Vec3 | null => (d === 'farm' ? [0.55, 1, 0.35] : d === 'forge' || d === 'foundry' ? [1, 0.55, 0.2] : d === 'reactor' ? [0.35, 0.9, 1] : d === 'hive' ? [1, 0.35, 0.6] : null);
      const takes = (d: District, from: District): boolean => (d === 'barracks' ? true : d === 'hive' || d === 'foundry' ? from !== 'hive' : d === 'tower' ? from === 'reactor' : false);
      for (const n of NEIGHBORS[h]!) {
        const nd = run.board.hexes[n]!.unlocked ? run.board.hexes[n]!.district : null;
        if (nd === null) {
          const t = run.board.hexes[n]!.terrain;
          if ((card.type === 'academy' && (t === 'mountain' || t === 'geothermal')) || (card.type === 'tower' && t === 'mountain')) links.push({ a: h, b: n, color: [0.6, 0.85, 1], width: 0.05, lift: 0.09 });
          continue;
        }
        const g1 = gives(card.type), g2 = gives(nd);
        if (g1 !== null && takes(nd, card.type)) links.push({ a: h, b: n, color: g1, width: 0.06, lift: 0.09 });
        else if (g2 !== null && takes(card.type, nd)) links.push({ a: h, b: n, color: g2, width: 0.06, lift: 0.09 });
        else if (card.type === 'market') links.push({ a: h, b: n, color: [1, 0.85, 0.3], width: 0.04, lift: 0.09 });
      }
      if (this.preview.triangle !== null) {
        const after = previewPlace(run, this.selectedCard, h);
        const t = after?.triangles.find((x) => x.includes(h));
        if (t !== undefined) for (let k = 0; k < 3; k++) links.push({ a: t[k]!, b: t[(k + 1) % 3]!, color: [1.4, 1.2, 0.6], width: 0.13, lift: 0.07 });
      }
    }
    this.world.setLinks(links);
  }

  private clickHex(hex: number): void {
    const run = this.run;
    if (run === null || this.screen !== 'build' || this.scouting) return;
    if (hex < 0) {
      this.selectedHex = -1;
      this.moving = -1;
      this.refresh(false);
      return;
    }
    if (this.moving >= 0) {
      if (hex !== this.moving && move(run, this.moving, hex)) {
        this.sound.cue('move');
        this.selectedHex = hex;
      } else if (hex !== this.moving) {
        this.sound.cue('error');
        this.say('搬到一块空的可建地上。', C.orange);
      }
      this.moving = -1;
      this.refresh();
      return;
    }
    const before = this.ev?.triangles.length ?? 0;
    const card = run.hand[this.selectedCard];
    if (card !== undefined && canPlace(run, this.selectedCard, hex)) {
      const stacked = run.board.hexes[hex]!.district !== null;
      place(run, this.selectedCard, hex);
      this.selectedHex = -1;
      this.sound.cue(stacked ? 'upgrade' : 'place');
      this.world.celebrate(hex, DOC_COL[run.doctrine]);
      this.refresh();
      if ((this.ev?.triangles.length ?? 0) > before) {
        this.sound.cue('triangle');
        const t = this.ev!.triangles.find((x) => x.includes(hex)) ?? this.ev!.triangles[this.ev!.triangles.length - 1]!;
        this.say(`★ 凑成${this.triName(run, t, -1, card.type)}：三座建筑的产出 ×${TUNE.triangle}`, C.brass, 3);
        for (const i of t) this.world.celebrate(i, [1, 0.75, 0.25], true);
      }
      return;
    }
    this.selectedHex = this.selectedHex === hex ? -1 : hex;
    this.refresh(false);
  }

  // ───────────────────────── 开战 ─────────────────────────

  private startBattle(): void {
    const run = this.run;
    if (run === null || this.screen !== 'build') return;
    const b = beginBattle(run, true, false);
    if (b === null) return;
    this.battle = b;
    this.screen = 'battle';
    this.scouting = false;
    this.selectedHex = -1;
    this.moving = -1;
    this.preview = null;
    this.acc = 0;
    this.endAt = -1;
    this.readyCue = false;
    this.world.clearBattle();
    this.world.setCursor(-1, -1, [1, 1, 1]);
    this.world.setLinks([]);
    this.world.setBattleSize(b.units.length);
    this.world.setView('battle', run.target);
    this.sound.cue('horn');
    this.sound.ambience(1);
    this.say(`迎战${RIVAL[run.rivals[run.target]!.doctrine].name}`, C.brass, 1.8);
    this.dirty = true;
  }

  private stepBattle(b: Battle, real: number): void {
    const run = this.run!;
    this.acc += real * this.speed * this.paramSpeed;
    let steps = 0;
    while (this.acc >= BATTLE_DT && steps < 24 && !b.over) {
      stepBattle(b);
      this.acc -= BATTLE_DT;
      steps++;
    }
    if (steps >= 24) this.acc = 0;
    if (b.events.length > 0) {
      const fx = this.world.consume(b.events, b);
      b.events.length = 0;
      for (const s of fx.shots) this.sound.shot(s % 10, s >= 10);
      if (fx.heavy > 0) this.sound.cue('heavy');
      else if (fx.hits > 0) this.sound.cue('hit');
      if (fx.deaths > 0) this.sound.cue('death');
      for (const s of fx.strikes) {
        this.sound.strike(s.era);
        this.shake = Math.max(this.shake, 0.012 + 0.004 * s.era);
        if (s.side === 1) this.say('对手放了统帅技！', C.red, 1.4);
      }
    }
    this.cells.share.set(hpShare(b));
    this.cells.strike.set(Math.min(1, b.sides[0].strike / 100));
    this.cells.foeStrike.set(Math.min(1, b.sides[1].strike / 100));
    const ready = b.sides[0].strike >= 100;
    if (ready !== this.readyCue) {
      this.readyCue = ready;
      this.dirty = true;
      if (ready) this.sound.cue('click');
    }
    const a0 = b.sides[0].alive, a1 = b.sides[1].alive, sec = Math.floor(b.t);
    if (a0 !== this.alive[0] || a1 !== this.alive[1] || sec !== Math.floor(this.battleSeconds)) {
      this.alive = [a0, a1];
      this.battleSeconds = b.t;
      this.dirty = true;
    }
    if (b.over && this.endAt < 0) {
      this.endAt = this.time + 1.5;
      this.sound.cue(b.winner === 0 ? 'win' : 'lose');
      this.say(b.winner === 0 ? '敌军溃散！' : '战线失守……', b.winner === 0 ? C.brass : C.red, 1.5);
    }
    if (this.endAt >= 0 && this.time >= this.endAt) {
      this.endAt = -1;
      this.report = endBattle(this.run!, b);
      this.screen = 'report';
      this.sound.ambience(0);
      this.ev = evalPlayer(this.run!);
      this.dirty = true;
    }
  }

  private doStrike(at: [number, number] | null): void {
    const b = this.battle;
    if (b === null || this.screen !== 'battle' || b.over) return;
    if (b.sides[0].strike < 100) {
      this.say('统帅技还没攒满。', C.inkSoft, 1);
      return;
    }
    const spot = at ?? bestStrikeSpot(b, 0);
    if (spot !== null) strike(b, 0, spot[0], spot[1]);
  }

  private afterReport(): void {
    const run = this.run;
    if (run === null) return;
    this.world.clearBattle();
    this.battle = null;
    this.report = null;
    this.world.setView('build', run.target >= 0 ? run.target : 1);
    this.selectedCard = 0;
    if (run.phase === 'won' || run.phase === 'lost') {
      const unlocked = recordRun(this.meta, run);
      this.screen = 'end';
      this.sound.cue(run.phase === 'won' ? 'victory' : 'defeat');
      if (unlocked) this.titleTier = this.meta.unlocked;
      this.refresh(false);
      return;
    }
    this.screen = run.phase === 'loot' ? 'loot' : 'build';
    if (run.phase === 'loot') this.sound.cue('loot');
    this.refresh(false);
    if (this.screen === 'build') this.say(`第 ${run.year} 年`, C.ink, 1.6);
  }

  // ───────────────────────── 操作 ─────────────────────────

  act(name: string, arg?: number | string): boolean {
    const run = this.run;
    const n = typeof arg === 'number' ? arg : Number(arg);
    this.sound.unlock();
    switch (name) {
      case 'help':
        this.help = !this.help;
        this.sound.cue('click');
        this.dirty = true;
        return true;
      case 'doctrine':
        if (this.screen !== 'title') return false;
        this.titleDoctrine = arg as Doctrine;
        this.sound.cue('click');
        {
          const demo = createRun(20261, this.titleDoctrine, 0);
          this.world.setPlayer(demo.board, demo.doctrine, false);
          this.world.setRivals(demo.rivals.map((x) => ({ board: x.board, doctrine: x.doctrine, alive: true })));
        }
        this.dirty = true;
        return true;
      case 'tier':
        if (this.screen !== 'title' || n > this.meta.unlocked) return false;
        this.titleTier = n;
        this.sound.cue('click');
        this.dirty = true;
        return true;
      case 'start':
      case 'continue': {
        if (this.screen !== 'title') return false;
        if (name === 'continue' && this.meta.run === null) return false;
        const seed = this.seedParam ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
        this.run = name === 'continue' ? this.meta.run! : createRun(seed, this.titleDoctrine, this.titleTier);
        this.screen = 'build';
        this.selectedCard = 0;
        this.selectedHex = -1;
        this.scouting = false;
        this.world.setView('build', this.run.target);
        this.world.prewarm(this.run.doctrine, this.run.rivals.map((x) => x.doctrine));
        this.sound.cue('horn');
        this.refresh(false);
        this.say(name === 'continue' ? `接着第 ${this.run.year} 年` : '选一张牌，点一块空地放下。指着格子看放下去会怎样。', C.brass, 4.5);
        return true;
      }
      case 'quit':
      case 'again':
        if (this.screen === 'battle' || this.screen === 'report') return false;
        this.screen = 'title';
        this.run = null;
        this.ev = null;
        this.scouting = false;
        this.world.setView('build', 1);
        this.world.setCursor(-1, -1, [1, 1, 1]);
        this.world.setLinks([]);
        this.world.setTriangleHexes([]);
        this.dirty = true;
        return true;
    }
    if (run === null) return false;
    switch (name) {
      case 'card':
        if (this.screen !== 'build' || run.hand[n] === undefined) return false;
        this.selectedCard = n;
        this.selectedHex = -1;
        this.moving = -1;
        this.sound.cue('click');
        this.refresh(false);
        return true;
      case 'hex':
        this.clickHex(n);
        return true;
      case 'redraw':
        if (this.screen !== 'build' || !redraw(run)) {
          this.sound.cue('error');
          return false;
        }
        this.selectedCard = 0;
        this.sound.cue('redraw');
        this.refresh(false);
        return true;
      case 'sell':
        if (this.screen !== 'build' || !sell(run, this.selectedCard)) return false;
        this.sound.cue('sell');
        this.refresh(false);
        return true;
      case 'expand':
        if (this.screen !== 'build' || !expand(run, n)) {
          this.sound.cue('error');
          return false;
        }
        this.sound.cue('expand');
        this.selectedHex = -1;
        this.refresh();
        this.say('开了一段外圈：三格新地。', C.green);
        return true;
      case 'upgrade':
        if (this.screen !== 'build' || !upgrade(run, n)) {
          this.sound.cue('error');
          return false;
        }
        this.sound.cue('upgrade');
        this.world.celebrate(n, DOC_COL[run.doctrine]);
        this.refresh();
        return true;
      case 'modernize': {
        if (this.screen !== 'build' || !modernize(run, n)) {
          this.sound.cue('error');
          return false;
        }
        const h = run.board.hexes[n]!;
        this.sound.cue('eraup');
        this.world.celebrate(n, [0.4, 0.9, 1], true);
        this.refresh();
        this.say(`${DISTRICT[h.district!].name}进入${ERA[h.era - 1]!.name}时代`, C.cyan, 2.4);
        return true;
      }
      case 'move':
        if (this.screen !== 'build') return false;
        this.moving = this.moving === n ? -1 : n;
        this.sound.cue('click');
        if (this.moving >= 0) this.say('点一块空地放下（右键取消）。', C.ink, 2.5);
        this.refresh(false);
        return true;
      case 'target':
        if (this.screen !== 'build' || !setTarget(run, n)) return false;
        this.sound.cue('click');
        this.world.setView(this.scouting ? 'scout' : 'build', run.target);
        this.refresh(false);
        return true;
      case 'scout':
        if (this.screen !== 'build') return false;
        this.scouting = !this.scouting;
        this.selectedHex = -1;
        this.moving = -1;
        this.sound.cue('click');
        this.world.setView(this.scouting ? 'scout' : 'build', run.target);
        this.refresh(false);
        return true;
      case 'battle':
        if (this.screen !== 'build') return false;
        this.startBattle();
        return true;
      case 'strike':
        this.doStrike(null);
        return true;
      case 'merc':
        if (this.battle === null || this.screen !== 'battle' || !buyMercs(run, this.battle)) {
          this.sound.cue('error');
          return false;
        }
        this.sound.cue('merc');
        this.dirty = true;
        return true;
      case 'bribe': {
        if (this.battle === null || this.screen !== 'battle') return false;
        const got = buyBribe(run, this.battle);
        if (got <= 0) {
          this.sound.cue('error');
          return false;
        }
        this.sound.cue('bribe');
        this.say(`${got} 个敌兵倒戈了`, C.brass, 1.6);
        this.dirty = true;
        return true;
      }
      case 'speed':
        this.speed = this.speed === 1 ? 2 : 1;
        this.sound.cue('click');
        this.dirty = true;
        return true;
      case 'next':
        if (this.screen !== 'report') return false;
        this.sound.cue('click');
        this.afterReport();
        return true;
      case 'loot':
        if (this.screen !== 'loot' || !takeLoot(run, n)) return false;
        this.sound.cue(n < 0 ? 'coins' : 'place');
        this.screen = 'build';
        this.selectedCard = n < 0 ? 0 : run.hand.length - 1;
        this.refresh(false);
        this.say(`第 ${run.year} 年`, C.ink, 1.6);
        return true;
    }
    return false;
  }

  // ───────────────────────── 输入 ─────────────────────────

  private attachInput(): void {
    const c = this.canvas;
    const device = (e: PointerEvent): 'mouse' | 'touch' | 'pen' => (e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse');
    const pos = (e: PointerEvent | WheelEvent): [number, number] => {
      const r = c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const hexAt = (x: number, y: number): number => {
      this.r.camera.update(this.cssW / Math.max(1, this.cssH));
      return this.world.pickHex(x, y, this.cssW, this.cssH);
    };
    c.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      const [x, y] = pos(e);
      try {
        c.setPointerCapture(e.pointerId);
      } catch {
        // 合成的事件没有活动指针
      }
      if (e.button === 2) {
        this.cancel();
        e.preventDefault();
        return;
      }
      if (this.ui.pointer({ type: 'down', id: e.pointerId, x, y, device: device(e), time: this.time })) {
        e.preventDefault();
        return;
      }
      if (this.help) return;
      if (this.screen === 'build' && !this.scouting) this.clickHex(hexAt(x, y));
      else if (this.screen === 'battle' && this.battle !== null && this.battle.sides[0].strike >= 100) {
        this.r.camera.update(this.cssW / Math.max(1, this.cssH));
        const p = this.world.pickField(x, y, this.cssW, this.cssH);
        if (p !== null) this.doStrike(p);
      }
      e.preventDefault();
    });
    c.addEventListener('pointermove', (e) => {
      const [x, y] = pos(e);
      this.pointer = [x, y];
      const over = this.ui.pointer({ type: 'move', id: e.pointerId, x, y, device: device(e), time: this.time });
      if (this.screen !== 'build' || this.scouting || this.help) return;
      const h = over ? -1 : hexAt(x, y);
      if (h !== this.hoverHex) {
        this.hoverHex = h;
        this.updatePreview();
        if (this.selectedHex < 0) this.dirty = true;
      }
      c.style.cursor = h >= 0 ? 'pointer' : 'default';
    });
    const up = (type: 'up' | 'cancel') => (e: PointerEvent) => {
      const [x, y] = pos(e);
      this.ui.pointer({ type, id: e.pointerId, x, y, device: device(e), time: this.time });
    };
    c.addEventListener('pointerup', up('up'));
    c.addEventListener('pointercancel', up('cancel'));
    c.addEventListener('pointerleave', (e) => {
      this.ui.pointer({ type: 'move', id: e.pointerId, x: -1e4, y: -1e4, device: 'mouse', time: this.time });
      if (this.hoverHex >= 0) {
        this.hoverHex = -1;
        this.updatePreview();
        this.dirty = true;
      }
    });
    c.addEventListener('wheel', (e) => {
      const [x, y] = pos(e);
      if (this.ui.wheel(x, y, e.deltaY)) e.preventDefault();
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.key(e.code);
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    });
  }

  private cancel(): void {
    if (this.help) this.help = false;
    else if (this.moving >= 0) this.moving = -1;
    else if (this.selectedHex >= 0) this.selectedHex = -1;
    else if (this.scouting) {
      this.act('scout');
      return;
    }
    this.refresh(false);
    this.dirty = true;
  }

  private key(code: string): void {
    this.sound.unlock();
    if (code === 'KeyM') {
      this.say(this.sound.toggleMute() ? '静音' : '有声', C.inkSoft, 1);
      return;
    }
    if (code === 'KeyH') return void this.act('help');
    if (code === 'Escape') return this.cancel();
    if (this.help) return;
    const run = this.run;
    if (this.screen === 'title') {
      if (code === 'Enter' || code === 'Space') this.act('start');
      return;
    }
    if (run === null) return;
    if (this.screen === 'build') {
      const digit = /^Digit([1-6])$/.exec(code);
      if (digit !== null) return void this.act('card', Number(digit[1]) - 1);
      if (code === 'Space') return void this.act('battle');
      if (code === 'Tab') {
        for (let k = 1; k <= 3; k++) if (this.act('target', (run.target + k) % 3)) break;
        return;
      }
      if (code === 'KeyS') return void this.act('scout');
      if (code === 'KeyX') return void this.act('redraw');
      if (this.selectedHex >= 0) {
        if (code === 'KeyU') return void this.act('upgrade', this.selectedHex);
        if (code === 'KeyE') return void this.act('modernize', this.selectedHex);
        if (code === 'KeyR') return void this.act('move', this.selectedHex);
      }
    } else if (this.screen === 'battle') {
      if (code === 'Space') this.act('strike');
      else if (code === 'KeyQ') this.act('merc');
      else if (code === 'KeyW') this.act('bribe');
      else if (code === 'KeyF') this.act('speed');
    } else if (this.screen === 'report') {
      if (code === 'Enter' || code === 'Space') this.act('next');
    } else if (this.screen === 'loot') {
      const digit = /^Digit([1-3])$/.exec(code);
      if (digit !== null) this.act('loot', Number(digit[1]) - 1);
    } else if (this.screen === 'end') {
      if (code === 'Enter') this.act('again');
    }
  }

  // ───────────────────────── 调试接口 ─────────────────────────

  api(): GameApi {
    return {
      state: () => {
        const run = this.run, b = this.battle, ev = this.ev;
        return {
          screen: this.screen, help: this.help, scouting: this.scouting, selectedCard: this.selectedCard, selectedHex: this.selectedHex, hoverHex: this.hoverHex, moving: this.moving,
          preview: this.preview, toast: this.toast?.text ?? null, speed: this.speed,
          unlocked: this.meta.unlocked, best: this.meta.best, saved: this.meta.run !== null,
          run: run === null ? null : {
            doctrine: run.doctrine, tier: run.tier, phase: run.phase, year: run.year, wins: run.wins, losses: run.losses, hearts: run.hearts, gold: run.gold, science: run.science, target: run.target,
            hand: run.hand.map((x) => x.type), redraws: run.redraws, expands: run.expands, loot: run.loot?.map((x) => x.type) ?? null,
            rivals: run.rivals.map((x, i) => ({ doctrine: x.doctrine, walls: x.walls, power: this.rivalEv[i]?.power ?? 0 })),
            hexes: run.board.hexes.map((h) => ({ terrain: h.terrain, unlocked: h.unlocked, district: h.district, level: h.level, era: h.era, buildable: TERRAIN[h.terrain].buildable })),
            redrawCost: redrawCost(run), expandCost: expandCost(run),
          },
          ev: ev === null ? null : { power: ev.power, units: ev.units, gold: ev.gold, sci: ev.sci, triangles: ev.triangles },
          battle: b === null ? null : { t: b.t, over: b.over, winner: b.winner, strike: b.sides[0].strike, mercLeft: b.sides[0].mercLeft, bribeLeft: b.sides[0].bribeLeft, alive: [b.sides[0].alive, b.sides[1].alive], share: hpShare(b), units: b.units.length },
          report: this.report,
        };
      },
      act: (name, arg) => this.act(name, arg),
      find: (id) => this.ui.find(id),
      run: () => this.run,
      battle: () => this.battle,
      meta: () => this.meta,
      hexScreen: (i) => {
        this.r.camera.update(this.cssW / Math.max(1, this.cssH));
        return this.world.hexScreen(i, this.cssW, this.cssH, 0.05);
      },
      fieldScreen: (fx, fz) => {
        this.r.camera.update(this.cssW / Math.max(1, this.cssH));
        return this.world.fieldScreen(fx, fz, this.cssW, this.cssH);
      },
      triples: () => TRIPLES,
      canPlace: (card, hex) => this.run !== null && canPlace(this.run, card, hex),
      perf: () => {
        const f = this.frameMs.slice().sort((a, b) => a - b);
        const s = this.r.stats;
        return { frameMs: f.length > 0 ? f[Math.floor(f.length / 2)]! : 0, worstMs: f.length > 0 ? f[f.length - 1]! : 0, cpuMs: s.cpuMs, gpuMs: s.gpuMs, drawCalls: s.drawCalls, instances: s.instances, triangles: s.triangles, units: this.world.unitCount };
      },
      cheat: {
        gold: (v) => {
          if (this.run !== null) this.run.gold = v;
          this.refresh(false);
        },
        science: (v) => {
          if (this.run !== null) this.run.science = v;
          this.refresh(false);
        },
        hand: (types) => {
          if (this.run !== null) this.run.hand = types.map((t) => ({ type: t, loot: false }));
          this.selectedCard = 0;
          this.refresh(false);
        },
        win: () => {
          if (this.battle !== null) for (const u of this.battle.units) u.hp = u.side === 1 ? 0.001 : u.hp + 1e7;
        },
        lose: () => {
          if (this.battle !== null) for (const u of this.battle.units) u.hp = u.side === 0 ? 0.001 : u.hp + 1e7;
        },
        strikeReady: () => {
          if (this.battle !== null) this.battle.sides[0].strike = 100;
        },
        grow: (years) => {
          const run = this.run;
          if (run === null) return;
          const r = createRng(run.seed + 99);
          const me: Rival = { doctrine: run.doctrine, board: run.board, science: 0, walls: 4, bank: 0 };
          for (let y = 0; y < years; y++) {
            growRival(me, { name: '', cards: 0, skill: 1, stat: 1 }, 5, r, 6);
            me.science += 20;
            for (const x of run.rivals) growRival(x, TIERS[run.tier]!, RIVAL[x.doctrine].perYear, r, 6);
            run.year++;
          }
          run.gold += 60 * years;
          this.refresh(false);
        },
        almostWon: () => {
          const run = this.run;
          if (run === null) return;
          run.rivals.forEach((x, i) => (x.walls = i === run.rivals.length - 1 ? 1 : 0));
          run.wins = 3 * TUNE.walls - 1;
          run.target = run.rivals.length - 1;
          this.refresh(false);
        },
      },
    };
  }
}


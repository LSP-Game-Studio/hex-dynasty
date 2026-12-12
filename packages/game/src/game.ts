// 游戏的外壳：把内核（规则）、场景（3D 的岛和战场）、界面、声音、输入接在一起。
// 建造是静的：点什么改什么，改完整盘重算一遍。点下开战先演一两秒战前连锁（规则那边早算完了，这里只是一波一波放出来），
// 然后才是实时的战场：内核每秒走 20 步，画面在两步之间插值。
// 存档：局外（难度梯）和进行到建造阶段的那一局，每次改动之后写一遍；打到一半关掉 = 回到那一年开战之前。
// 地址参数：?seed=数字（固定随机）  ?fresh=1（不读存档）  ?mute=1  ?speed=倍数（QA 快进）  ?cam=behind（整场仗都从自己军队的身后看，不转镜头；对照用）
//   ?stress=年数（量帧时间用的大场面，不用手操作：开一局 → 两边各长这么多年 → 打中间的对手，仗打完接着再开一仗；不读也不写存档）
//     配 &horde=倍数（两边步兵乘几倍，缺省 3）  &empire=帝国（缺省 qin）  &hold=秒（仗打到这个战场时间就停住，截图对照用）；没给 seed 时用 11
// 语言：标题画面右上角的按钮换语言（act('lang', 语言)），重新载入由页面做（GameOptions.languages）。
// 调试：window.__game（state / act / find / hexScreen / cheat……）。
import type { Renderer } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { language, t } from '@dream/i18n';
import { cell, createCanvasMeasure, createUi } from '@dream/ui';
import type { Rgba, SpriteInfo, Ui, UiProbe } from '@dream/ui';
import {
  BATTLE_DT, CARD, DIFFICULTY, EMPIRE, TIER_NAME, TRAITS, TUNE, squadPower, beginBattle, bestRotFor, bestSpot, boardAfterDrop, boardAfterPlace, buildable, canDemolish, canPlace, castMiracle, cloneBoard, createBattle, createMeta, createRng, createRun, demolish, demolishRefund, drop, dropKind,
  endBattle, evalPlayer, menStanding,
  evalRival, expand, growRival, hpShare, isOpening, mergeRefund, parseMeta, redrawCost, upgradeCost, place, playerRank, playerTier, preset, previewDrop, previewPlace, recordRun, redraw, rivalRank, rivalTier, rotChoices, rotate, sell, serializeMeta, setTarget, stackOnlyHalf, stepBattle, takeLoot,
  recipeProgressed, recipeStates, recipesShown, spoilLevel, spoilPlan, traitCount, upgrade,
} from '@hex/kernel';
import type { Battle, Board, CardType, Cascade, Empire, Eval, Meta, Pulse, RecipeState, Report, Rival, Run, SpoilPlan, Trait, UnitKind } from '@hex/kernel';
import type { Sound } from './audio';
import { buildHud, otherLanguage } from './hud';
import type { Banner } from './banners';
import type { Chip, HudCells, HudHost, Preview, RecipeNote, Screen, SpoilInfo } from './hud';
import { PULSE_COL, World } from './scene';
import { C, PAL } from './theme';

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
  /**
   * 玩家换语言（标题画面右上角的按钮）：supported 是这一版有的语言，choose(语言) 由页面去做——存下选择、带着新的 ?lang= 重新载入。
   * 这个包不碰 DOM，所以交给页面；按下去之前存档已经写过一遍。没给就不出这个按钮
   */
  languages?: { supported: readonly string[]; choose(lang: string): void };
}

const SAVE_KEY = 'hex-dynasty.meta.v2';
/**
 * 出营列阵："先列阵、后转镜头"。连锁演完之后、开打之前的三拍，加上开打那一下的第四拍（秒，1 倍速；跟着倍速走）：
 *   出营  机位在自己军队的身后上方、顺着进攻的方向看（打中间的对手不用转，打两侧的转 38°）；各座兵营排成纵队沿自己那条道走出来，头顶一面旗；
 *   推进  镜头只平移，跟着走到阵位；
 *   列阵  两军站定对峙，镜头拉远，远处是对手的阵和它的旗；吹号；
 *   接战  开打，镜头这时候才绕到侧面（整个过程只转这一次）；旗多留几秒再缩成小旗。
 * 阵容和上一仗一样的时候整段放快；空格直接跳到开打。
 */
const MUSTER_OUT = 1.25, MUSTER_MARCH = 1.05, MUSTER_HOLD = 0.7;
const MUSTER_SECONDS = MUSTER_OUT + MUSTER_MARCH + MUSTER_HOLD;
/** 阵容和上一仗一样：出营列阵用这么多时间（倍数） */
const MUSTER_SAME = 0.55;
/** 开打之后大旗再留几秒（战场时间），然后缩成小旗 */
const BANNER_LINGER = 2.4;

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
  /** 手里第 card 张牌能不能放到 hex */
  canPlace(card: number, hex: number): boolean;
  /** 沙盘铺成什么样了（验收用）：战场和城脚下平不平、最高最低各多少、按哪四个帝国铺的；还没铺是 null */
  land(): { flat: boolean; peak: number; low: number; empires: string[] } | null;
  /** 画面的读数：最近 120 帧的帧时间、绘制次数、实例数；quality = 渲染器的画质档（renderer.quality.label，没开画质档是 null） */
  perf(): { frameMs: number; worstMs: number; cpuMs: number; gpuMs: number | null; drawCalls: number; instances: number; triangles: number; units: number; troops: World['troopStats']; quality: string | null };
  cheat: {
    gold(n: number): void;
    oracle(n: number): void;
    /** 把手牌换成这几张 */
    hand(types: CardType[]): void;
    /** 这一仗：把对面 / 自己的血压到见底 */
    win(): void;
    lose(): void;
    miracleReady(): void;
    /** 让两边都按规则自己长几年（看后期的大场面用） */
    grow(years: number): void;
    /** 直接把战果改成差一场统一（留最后一道墙给最后一仗） */
    almostWon(): void;
    /** 把自己的岛换成一套摆好的招牌连锁 */
    preset(key: string): boolean;
    /** 下一仗两边的步兵都乘这么多倍（量大场面的帧时间用） */
    horde(mul: number): void;
    /** 阅兵：每一种兵各摆一排在战场上（看造型和动作、截图用；参数见 World.parade）。返回摆了几个 */
    parade(o?: Parameters<World['parade']>[0]): number;
    /** 开战机位凑近看战场上的一点（看动作、截图用） */
    closeUp(zoom: number, fx?: number, fz?: number): void;
    /** 改 ?speed= 的那个倍数（看动作时放慢到 0.1 倍逐帧截图） */
    pace(mul: number): void;
    /** 把机位摆到指定的地方（看沙盘用；下一次换画面时游戏自己的机位接回去） */
    camera(target: [number, number, number], pitchDeg: number, yawDeg: number, distance: number): void;
  };
}

interface Ritual {
  cascade: Cascade;
  byWave: Pulse[][];
  t: number;
  step: number;
  lead: number;
  duration: number;
  next: number;
  total: number;
  shown: number;
  acts: number[];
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
  /** 点了一次「拆除」、等着再点一次确认的那一格（-1 = 没有） */
  demolishArmed = -1;
  hoverHex = -1;
  dragging = -1;
  scouting = false;
  preview: Preview | null = null;
  chips: Chip[] = [];
  /** 出营列阵和开打头几秒：每一队兵头顶的旗 */
  banners: Banner[] = [];
  /** 配方册：每套配方在自己岛上走到哪了；开没开着那一页 */
  recipes: RecipeState[] = [];
  book = false;
  /** 三个对手今年各掉哪张牌、放到自己岛上会怎样 */
  spoils: (SpoilInfo | null)[] = [];
  /** 出营列阵演到第几拍（0 = 没在演；1 出营、2 推进、3 列阵） */
  musterBeat = 0;
  ritual: { total: number; shown: number; waves: number } | null = null;
  toast: { text: string; color: Rgba } | null = null;
  readonly cells: HudCells = { share: cell(0.5), miracle: cell(0), foeMiracle: cell(0) };
  titleEmpire: Empire = 'egypt';
  titleDiff = 0;
  readonly langSwitch: string | null;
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
  private readonly chooseLanguage: ((lang: string) => void) | null;
  private paramSpeed: number;
  /** ?hover=exact：试放的浮窗用改之前的那一版（战力、人数各一行精确的数） */
  readonly classicFloat: boolean;
  /** 正按着 Alt：浮窗和预告里的战力差写出精确的数 */
  private alt = false;
  private readonly seedParam: number | null;
  /** ?stress：量帧时间用的大场面（null = 没开） */
  private readonly stress: { years: number; horde: number; empire: Empire } | null;
  /** ?hold=秒：仗打到这个战场时间就停住（0 = 不停） */
  private readonly hold: number;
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
  /** 出营列阵走了多少秒（-1 = 没在列阵）：连锁演完之后、开打之前，兵从各自的兵营跑到阵位 */
  private muster = -1;
  /** 这一仗的出营列阵放多快（阵容和上一仗一样就放快）；上一仗的阵容 */
  private musterPace = 1;
  private lastArmy = '';
  private bannerSig = '';
  private endAt = -1;
  private readyCue = false;
  private readonly frameMs: number[] = [];
  /** 试放之后的岛（悬停时算一次） */
  private previewEv: Eval | null = null;
  /** 正在试放的牌的朝向；手动转过就不再自动挑 */
  private placeRot = 0;
  private rotManual = false;
  private down: { hex: number; x: number; y: number } | null = null;
  private rite: Ritual | null = null;
  private horde = 1;
  private chipSig = '';
  private plans: (SpoilPlan | null)[] = [];
  /** 鼠标指着右上哪个对手（-1 = 没有）：岛上亮出"缴获它那张牌放哪、会怎样" */
  private spoilHover = -1;

  private constructor(o: GameOptions, world: World, ui: Ui, meta: Meta) {
    this.r = o.renderer;
    this.canvas = o.canvas;
    this.kv = o.kv;
    this.sound = o.sound;
    this.ui = ui;
    this.world = world;
    this.meta = meta;
    this.icons = new Set(Object.keys(o.icons?.sprites ?? {}));
    const langs = o.languages;
    this.langSwitch = langs !== undefined ? otherLanguage(language(), langs.supported) : null;
    this.chooseLanguage = langs !== undefined ? (lang) => langs.choose(lang) : null;
    this.paramSpeed = Math.max(0.1, Number(o.params.get('speed') ?? 1) || 1);
    world.behind = o.params.get('cam') === 'behind';
    this.classicFloat = o.params.get('hover') === 'exact';
    const sp = o.params.get('seed'), st = o.params.get('stress'), emp = o.params.get('empire');
    this.seedParam = sp !== null ? Number(sp) >>> 0 : st !== null ? 11 : null;
    this.stress = st === null ? null : { years: Math.max(0, Number(st) || 8), horde: Math.max(1, Number(o.params.get('horde') ?? 3) || 3), empire: emp !== null && emp in EMPIRE ? (emp as Empire) : 'qin' };
    this.hold = Math.max(0, Number(o.params.get('hold') ?? 0) || 0);
    this.titleDiff = Math.min(meta.unlocked, 0);
    if (meta.run !== null) this.titleEmpire = meta.run.empire;
    this.ready = new Promise((res) => (this.readyResolve = res));
  }

  static async create(o: GameOptions): Promise<Game> {
    const r = o.renderer;
    // ?stress 不碰玩家的存档
    if (o.params.has('stress')) o = { ...o, kv: memoryKv() };
    const saved = o.params.get('fresh') === '1' || o.params.has('stress') ? null : parseMeta(o.kv.getItem(SAVE_KEY));
    const meta = saved ?? createMeta();
    const world = World.create(r, o.textures ?? {}, meta.run?.empire ?? 'egypt');
    const ui = createUi({ measure: createCanvasMeasure(new OffscreenCanvas(8, 8).getContext('2d')!), glyphs: '0123456789,.:−-+×⚡ ', sprites: o.icons?.sprites ?? {} });
    if (o.icons !== undefined) r.ui.setSprites({ width: o.icons.width, height: o.icons.height, image: o.icons.image });
    const game = new Game(o, world, ui, meta);
    game.showDemo();
    world.setView('build', 1, true);
    game.attachInput();
    game.layout();
    if (game.stress !== null) game.startStress();
    o.sound.ambience(0);
    r.warm();
    await r.ready();
    return game;
  }

  hasIcon(name: string): boolean {
    return this.icons.has(name);
  }

  /** 标题画面后面垫一座示意的岛：选的那个帝国长了几年的样子 */
  private showDemo(): void {
    const demo = createRun(20262, this.titleEmpire, 1);
    const r = createRng(77);
    const me: Rival = { empire: demo.empire, board: demo.board, oracle: 0, walls: 4, bank: 0 };
    growRival(me, { ...DIFFICULTY[1]!, skill: 1 }, 9, r, 6);
    for (const x of demo.rivals) growRival(x, DIFFICULTY[1]!, 8, r, 6);
    this.showRun(demo, false);
  }

  private showRun(run: Run, animate: boolean): void {
    const ev = evalPlayer(run);
    this.world.setPlayer(run.board, run.empire, playerTier(run), { walls: ev.cascade.walls, links: ev.cascade.links }, animate);
    this.world.setRivals(run.rivals.map((x, i) => {
      const re = this.run === run ? this.rivalEv[i]! : evalRival(run, i);
      return { board: x.board, empire: x.empire, tier: rivalTier(x), alive: x.walls > 0, extras: { walls: re.cascade.walls, links: re.cascade.links } };
    }));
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
    if (this.screen === 'ritual' && !this.help) this.stepRitual(real);
    if (b !== null && this.run !== null && (this.screen !== 'ritual' || this.muster >= 0)) {
      if (this.screen === 'battle' && !this.help) this.stepBattle(b, real);
      this.world.drawBattle(b, this.screen === 'battle' ? Math.min(1, this.acc / BATTLE_DT) : 1, this.screen === 'ritual' ? this.musterRun() : 1);
    }
    this.world.update(real, this.cssW / Math.max(1, this.cssH));
    if (this.screen === 'build' || this.screen === 'ritual') {
      this.r.camera.update(this.cssW / Math.max(1, this.cssH));
      this.updateChips();
      this.updateLinks();
    }
    this.updateBanners();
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
    this.recipes = recipeStates(run.board, run.empire, this.ev);
    this.plans = run.rivals.map((_, i) => spoilPlan(run, i));
    this.spoils = run.rivals.map((rv, i) => {
      if (rv.walls <= 0 || rv.spoil === undefined) return null;
      const plan = this.plans[i] ?? null;
      const sum = (e: Eval): number => e.cascade.acts.reduce((s, a) => s + a, 0);
      return {
        type: rv.spoil, level: spoilLevel(run), hex: plan?.hex ?? -1, replaces: plan?.replaces ?? null,
        dPower: plan === null ? 0 : plan.after.power - this.ev!.power, dActs: plan === null ? 0 : sum(plan.after) - sum(this.ev!),
        recipes: plan === null ? [] : this.recipeNotes(plan.board, plan.after),
      };
    });
    this.showRun(run, animate);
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

  /** 换成 board / after 这座岛之后，哪几套配方有进展（新成的、多凑了一样的） */
  private recipeNotes(board: Board | null, after: Eval): RecipeNote[] {
    const run = this.run;
    if (run === null || board === null) return [];
    const out: RecipeNote[] = [];
    const next = recipeStates(board, run.empire, after);
    next.forEach((s, k) => {
      const was = this.recipes[k];
      if (was === undefined) return;
      // 新成的；或者一套已经开了头的配方又凑上一样（头一样不报：每张牌都能给好几套配方"开个头"）
      if (recipeProgressed(was, s)) out.push({ name: s.name, have: s.have, need: s.need, done: s.done, lost: false });
      else if (was.done && !s.done) out.push({ name: s.name, have: s.have, need: s.need, done: false, lost: true });
    });
    return out;
  }

  /** 出营列阵时兵跑到哪了（0 = 还在兵营里，1 = 到了阵位） */
  private musterRun(): number {
    const m = this.muster;
    if (m < 0) return 1;
    return Math.min(1, m / (MUSTER_OUT + MUSTER_MARCH));
  }

  /** 指着的格子、试放的结果、圈的颜色 */
  private updatePreview(): void {
    const run = this.run, ev = this.ev;
    const before = this.preview;
    this.preview = null;
    this.previewEv = null;
    let color: Vec3 = [1, 1, 1];
    const build = run !== null && ev !== null && this.screen === 'build' && !this.scouting;
    if (build && this.hoverHex >= 0) {
      const card = run.hand[this.selectedCard];
      if (this.dragging >= 0) {
        // 拖着一座建筑：松手会怎样（并 / 搬 / 换），当场把"松手之后"的连锁和战力亮出来
        const kind = dropKind(run, this.dragging, this.hoverHex);
        color = kind === 'merge' ? [1.2, 0.95, 0.3] : kind !== null ? [0.4, 1, 0.5] : this.hoverHex === this.dragging ? [1, 1, 1] : [1, 0.35, 0.3];
        const after = kind === null ? null : previewDrop(run, this.dragging, this.hoverHex);
        if (after !== null) {
          this.preview = this.previewOf(ev, after, this.hoverHex, { upgrade: false, half: false, oriented: false, drop: kind, spoil: null, recipes: this.recipeNotes(boardAfterDrop(run, this.dragging, this.hoverHex), after) });
          this.previewEv = after;
        }
      } else if (card !== undefined && canPlace(run, this.selectedCard, this.hoverHex)) {
        const hx = run.board.hexes[this.hoverHex]!;
        const fresh = hx.card === null;
        const oriented = fresh && CARD[card.type].orient !== 'none';
        if (!this.rotManual || !oriented) this.placeRot = bestRotFor(run, this.selectedCard, this.hoverHex);
        const after = previewPlace(run, this.selectedCard, this.hoverHex, this.placeRot);
        if (after !== null) {
          color = [0.4, 1, 0.5];
          this.preview = this.previewOf(ev, after, this.hoverHex, { upgrade: !fresh, half: !fresh && stackOnlyHalf(hx, card.level ?? 1), oriented, drop: null, spoil: null, recipes: this.recipeNotes(boardAfterPlace(run, this.selectedCard, this.hoverHex, this.placeRot), after) });
          this.previewEv = after;
        }
      } else if (card !== undefined && (run.board.hexes[this.hoverHex]!.card === null || run.board.hexes[this.hoverHex]!.card === card.type)) color = [1, 0.35, 0.3];
    }
    // 指着右上的一个对手：把"打赢它缴获的那张牌放到自己岛上"当场演出来（放哪一格、连锁和战力怎么变、配方凑到哪）
    let spoilHex = -1;
    if (build && this.hoverHex < 0 && this.dragging < 0 && this.spoilHover >= 0) {
      const plan = this.plans[this.spoilHover] ?? null, info = this.spoils[this.spoilHover] ?? null;
      if (plan !== null && info !== null) {
        this.preview = this.previewOf(ev, plan.after, plan.hex, { upgrade: false, half: false, oriented: false, drop: null, spoil: { rival: this.spoilHover, type: plan.type, level: plan.level, replaces: plan.replaces }, recipes: info.recipes });
        this.previewEv = plan.after;
        spoilHex = plan.hex;
        color = [1.3, 1.0, 0.35];
      }
    }
    const on = this.screen === 'build' && !this.scouting;
    this.world.setCursor(on ? (spoilHex >= 0 ? spoilHex : this.hoverHex) : -1, on ? this.selectedHex : -1, color, on ? this.dragging : -1);
    if ((before === null) !== (this.preview === null) || (before !== null && this.preview !== null && (before.hex !== this.preview.hex || before.dPower !== this.preview.dPower || before.dActs !== this.preview.dActs || before.spoil?.rival !== this.preview.spoil?.rival || before.recipes.length !== this.preview.recipes.length))) this.dirty = true;
  }

  /** 指着 hex 试一下（试放一张牌，或者拖着一座建筑）：和现在比差多少 */
  private previewOf(ev: Eval, after: Eval, hex: number, o: Pick<Preview, 'upgrade' | 'half' | 'oriented' | 'drop' | 'spoil' | 'recipes'>): Preview {
    const p = this.world.hexScreen(hex, this.cssW, this.cssH);
    const u = this.uiScale;
    const gained = new Set<Trait>();
    // 拖着建筑时格子上的东西换了位置，"新吃到的词条"按整座岛算：哪种词条吃到的建筑变多了
    const count = (e: Eval, t: Trait): number => e.stats.reduce((n, st) => n + (st != null && st.traits !== null && st.traits[t] > 0 ? 1 : 0), 0);
    if (o.drop !== null) { for (const t of TRAITS) if (count(after, t) > count(ev, t)) gained.add(t); }
    else after.stats.forEach((st, i) => {
      if (st == null || st.traits === null) return;
      const old = ev.stats[i]?.traits ?? null;
      for (const t of TRAITS) if (st.traits[t] > 0 && (old === null || old[t] <= 0)) gained.add(t);
    });
    const sum = (e: Eval): number => e.cascade.acts.reduce((s, a) => s + a, 0);
    // 每种兵多几个、少几个（浮窗的头一行说的就是这个）
    const head = new Map<UnitKind, number>();
    for (const s of after.squads) head.set(s.kind, (head.get(s.kind) ?? 0) + s.count);
    for (const s of ev.squads) head.set(s.kind, (head.get(s.kind) ?? 0) - s.count);
    const troops = [...head.entries()].filter(([, d]) => Math.round(d) !== 0).map(([kind, d]) => ({ kind, d: Math.round(d) })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    return { hex, x: p.x / u, y: p.y / u, troops, dPower: after.power - ev.power, dGold: after.gold - ev.gold, dOracle: after.oracle - ev.oracle, dUnits: after.units - ev.units, dActs: sum(after) - sum(ev), traits: TRAITS.filter((t) => gained.has(t)), ...o };
  }

  /** 战力差要不要写精确的数：按着 Alt，或者用的是改之前的浮窗 */
  get exactPower(): boolean {
    return this.alt || this.classicFloat;
  }

  /** 正在出营列阵 */
  get mustering(): boolean {
    return this.muster >= 0;
  }

  /** 每帧：岛上每座建筑头顶的小牌子（⚡几次、吃到的词条、能不能叠上去升级），位置跟着镜头走 */
  private updateChips(): void {
    const run = this.run, ev = this.ev;
    const chips: Chip[] = [];
    if (run !== null && ev !== null && (this.screen === 'build' || this.screen === 'ritual') && !this.scouting && this.muster < 0) {
      const show = this.previewEv ?? ev;
      const card = this.screen === 'build' && this.dragging < 0 ? run.hand[this.selectedCard] : undefined;
      const u = this.uiScale;
      // 配方的牌子（凑了两样以上的、成了的）挂在各自的那一格上；今年要打的那个对手的牌缴获之后放哪，也标一下
      const badges = new Map<number, RecipeNote[]>();
      if (this.screen === 'build') for (const s of recipesShown(this.recipes)) badges.set(s.hex, [...(badges.get(s.hex) ?? []), { name: s.name, have: s.have, need: s.need, done: s.done, lost: false }]);
      const spoilAt = this.screen === 'build' && this.previewEv === null ? this.plans[run.target]?.hex ?? -1 : -1;
      for (let i = 0; i < run.board.hexes.length; i++) {
        const h = run.board.hexes[i]!;
        const st = show.stats[i];
        const built = h.unlocked && h.card !== null;
        if (!built && st == null && i !== spoilAt) continue;
        // 王城的牌子挂在楼身上，不抬到头顶：抬高了会盖住它身后那一格（牌子挡点击）
        const p = this.world.hexScreen(i, this.cssW, this.cssH, i === 0 ? 1.15 : 0.95 + (built ? 0.1 * h.level : 0));
        const acts = this.screen === 'ritual' ? this.rite?.acts[i] ?? 0 : show.cascade.acts[i]!;
        const tr = st?.traits ?? null;
        chips.push({
          hex: i, x: p.x / u, y: p.y / u, acts, changed: this.screen === 'build' && this.previewEv !== null && acts !== ev.cascade.acts[i],
          traits: this.screen === 'ritual' || tr === null || traitCount(tr) === 0 ? [] : TRAITS.filter((t) => tr[t] > 0),
          stack: card !== undefined && built && h.card === card.type && canPlace(run, this.selectedCard, i),
          half: built && h.half === true,
          stackHalf: built && stackOnlyHalf(h, card?.level ?? 1),
          recipes: this.previewEv === null ? badges.get(i) ?? [] : [],
          spoil: i === spoilAt,
        });
      }
    }
    const sig = chips.map((c) => `${c.hex}:${Math.round(c.x)},${Math.round(c.y)},${c.acts},${c.changed ? 1 : 0},${c.traits.join('')},${c.stack ? 1 : 0}${c.half ? 'h' : ''}${c.stackHalf ? 's' : ''}${c.spoil ? 'p' : ''}${c.recipes.map((r) => `${r.name}${r.have}${r.done ? 'd' : ''}`).join('')}`).join('|');
    if (sig !== this.chipSig) {
      this.chipSig = sig;
      this.chips = chips;
      this.dirty = true;
    }
    this.world.setPillars(this.screen === 'build' ? chips.filter((c) => c.stack).map((c) => c.hex) : []);
  }

  /**
   * 每帧：每一队兵头顶的旗（哪座建筑出的、多少人、几级；战力最高的那一队金旗）。
   * 出营列阵时两边都挂大旗；开打之后大旗再留几秒，然后己方的缩成小旗（只剩图和还活着几个），对手的撤掉。
   */
  private updateBanners(): void {
    const run = this.run, b = this.battle;
    const list: Banner[] = [];
    const lingering = this.screen === 'battle' && b !== null && b.t < BANNER_LINGER;
    if (run !== null && b !== null && !b.over && ((this.screen === 'ritual' && this.muster >= 0) || this.screen === 'battle')) {
      if (this.screen === 'battle') this.r.camera.update(this.cssW / Math.max(1, this.cssH));
      const u = this.uiScale;
      const small = this.screen === 'battle' && !lingering;
      const best = [0, 1].map((side) => {
        let at = -1, top = 0;
        b.sides[side as 0 | 1].squads.forEach((q, i) => {
          const p = squadPower(q);
          if (p > top) { top = p; at = i; }
        });
        return at;
      });
      for (const a of this.world.squadAnchors(b, this.cssW, this.cssH)) {
        if (small && a.side === 1) continue;
        if (a.x < -40 || a.x > this.cssW + 40 || a.y < 30 || a.y > this.cssH + 20) continue;
        const st = b.sides[a.side];
        const q = st.squads[a.squad];
        if (q === undefined) continue;
        const board = a.side === 0 ? run.board : run.rivals[run.target]?.board;
        const hex = board?.hexes[q.from];
        if (hex == null || hex.card === null) continue;
        list.push({ side: a.side, squad: a.squad, card: hex.card, count: small ? Math.round(a.n * (st.merge[a.squad] ?? 1)) : Math.round(q.count), level: hex.level, gold: best[a.side] === a.squad, x: a.x / u, y: a.y / u, small });
      }
    }
    const sig = list.map((x) => `${x.side}.${x.squad}:${Math.round(x.x / 2)},${Math.round(x.y / 2)},${x.count}${x.small ? 's' : ''}${x.gold ? 'g' : ''}`).join('|');
    if (sig !== this.bannerSig) {
      this.bannerSig = sig;
      this.banners = list;
      this.dirty = true;
    }
  }

  /** 每帧：连锁的走向。平常淡淡地画着现在这座岛的；试放时亮亮地画着放下去之后的 */
  private updateLinks(): void {
    const ev = this.ev;
    if (this.run === null || ev === null || this.scouting || this.screen !== 'build') {
      this.world.setLinks([]);
      return;
    }
    const show = this.previewEv ?? ev;
    const bright = this.previewEv !== null;
    const seen = new Set<string>();
    const links: { a: number; b: number; color: Vec3; width?: number; lift?: number }[] = [];
    for (const p of show.cascade.pulses) {
      if (!p.ok) continue;
      const k = `${p.from}>${p.to}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const c = PULSE_COL[p.kind];
      const dim = bright ? 1 : 0.4;
      links.push({ a: p.from, b: p.to, color: [c[0] * dim, c[1] * dim, c[2] * dim], width: bright ? 0.1 : 0.055, lift: p.kind === 'link' ? 0.95 : 0.09 });
    }
    // 王令朝哪边射：沿途没有建筑也画一道淡的，看得出它对着哪
    for (const [from, path] of show.cascade.rays) {
      if (from !== 0 || path.length === 0) continue;
      const c = PULSE_COL.royal;
      const dim = bright ? 0.5 : 0.28;
      links.push({ a: 0, b: path[path.length - 1]!, color: [c[0] * dim, c[1] * dim, c[2] * dim], width: 0.035, lift: 0.07 });
    }
    this.world.setLinks(links);
  }

  private clickHex(hex: number): void {
    const run = this.run;
    if (run === null || this.screen !== 'build' || this.scouting) return;
    this.demolishArmed = -1;
    if (hex < 0) {
      this.selectedHex = -1;
      this.refresh(false);
      return;
    }
    const card = run.hand[this.selectedCard];
    if (card !== undefined && canPlace(run, this.selectedCard, hex)) {
      const stacked = run.board.hexes[hex]!.card !== null;
      const levelWas = run.board.hexes[hex]!.level;
      const before = this.ev?.cascade.acts.reduce((s, a) => s + a, 0) ?? 0;
      const rot = stacked ? 0 : this.rotManual && this.hoverHex === hex ? this.placeRot : bestRotFor(run, this.selectedCard, hex);
      place(run, this.selectedCard, hex, rot);
      this.selectedHex = -1;
      this.rotManual = false;
      const halfOnly = stacked && run.board.hexes[hex]!.level === levelWas;
      this.sound.cue(stacked && !halfOnly ? 'upgrade' : 'place');
      this.world.celebrate(hex, PAL[run.empire].glow, stacked && !halfOnly);
      this.refresh();
      const after = this.ev?.cascade.acts.reduce((s, a) => s + a, 0) ?? 0;
      if (after > before) {
        this.sound.cue('chain');
        this.say(t('⚡ 连锁 +{n}：开战前多点亮 {n} 次', { n: after - before }), C.green, 2.4);
      } else if (halfOnly) this.say(t('{name}攒了半级：再叠一张同名牌升到三级', { name: t(CARD[card.type].name) }), C.brass, 2.2);
      else if (stacked) this.say(t('{name}升到 {level} 级', { name: t(CARD[card.type].name), level: run.board.hexes[hex]!.level }), C.brass, 1.6);
      return;
    }
    this.selectedHex = this.selectedHex === hex ? -1 : hex;
    this.refresh(false);
  }

  /** 拖完了：from 拖到 to 上 */
  private dropOn(from: number, to: number): boolean {
    const run = this.run;
    if (run === null || this.screen !== 'build' || to < 0 || from === to) return false;
    const kind = dropKind(run, from, to);
    if (kind === 'merge') {
      const name = CARD[run.board.hexes[to]!.card!].name;
      const back = mergeRefund(run, from, to);
      drop(run, from, to);
      this.sound.cue('merge');
      this.world.celebrate(to, [1, 0.8, 0.3], true);
      this.selectedHex = to;
      this.refresh();
      const lv = run.board.hexes[to]!.level;
      this.say(
        back > 0
          ? t('两座并成一座：{name}升到 {level} 级，空出一格；攒着的半级折成 {gold} 金币', { name: t(name), level: lv, gold: back })
          : t('两座并成一座：{name}升到 {level} 级，空出一格', { name: t(name), level: lv }),
        C.brass,
        2.4,
      );
      return true;
    }
    if (kind !== null) {
      // 搬到空地上，或者和那一座互换：不花钱；挪了地方的有朝向的建筑顺手对到最好的方向
      drop(run, from, to);
      this.sound.cue('move');
      this.selectedHex = to;
      this.refresh();
      return true;
    }
    this.sound.cue('error');
    this.say(to === 0 ? t('王城挪不了。') : !run.board.hexes[to]!.unlocked ? t('那块地还没开。') : t('搬不过去（那格不能建）。'), C.orange);
    return false;
  }

  // ───────────────────────── 仪式、开战 ─────────────────────────

  /** ?stress：开一局（开局三选一拿第一张）→ 两边各长几年 → 打中间的对手；仗打完 stepBattle 直接再开一仗 */
  private startStress(): void {
    const s = this.stress;
    if (s === null) return;
    this.titleEmpire = s.empire;
    this.act('start');
    if (this.screen === 'loot') this.act('loot', 0);
    this.api().cheat.grow(s.years);
    this.act('target', 1);
    this.horde = s.horde;
    this.startBattle();
  }

  private startBattle(): void {
    const run = this.run;
    if (run === null || this.screen !== 'build') return;
    const ev = evalPlayer(run);
    const target = run.target;
    let b = beginBattle(run, true, false);
    if (b === null) return;
    if (this.horde > 1) {
      // 调试：两边的步兵乘几倍，凑一场几百人的仗
      const mul = this.horde;
      this.horde = 1;
      const many = (e: Eval): Eval => ({ ...e, squads: e.squads.map((s) => (s.count > 1 ? { ...s, count: s.count * mul } : s)) });
      const rv = run.rivals[target]!;
      b = createBattle({ ev: many(ev), empire: run.empire, tier: playerRank(run), stat: 1 }, { ev: many(evalRival(run, target)), empire: rv.empire, tier: rivalRank(rv), stat: 1 }, run.seed + run.year, { record: true });
    }
    this.battle = b;
    this.ev = ev;
    // 阵容和上一仗一样（哪座兵营出什么兵、出几个都没变）：出营列阵放快
    const army = ev.squads.map((q) => `${q.from}:${q.kind}:${q.count}`).join('|');
    this.musterPace = army === this.lastArmy ? 1 / MUSTER_SAME : 1;
    this.lastArmy = army;
    this.screen = 'ritual';
    this.scouting = false;
    this.selectedHex = -1;
    this.dragging = -1;
    this.down = null;
    this.preview = null;
    this.previewEv = null;
    this.toast = null;
    this.acc = 0;
    this.muster = -1;
    this.musterBeat = 0;
    this.spoilHover = -1;
    this.book = false;
    this.endAt = -1;
    this.readyCue = false;
    this.world.clearBattle();
    this.world.setCursor(-1, -1, [1, 1, 1]);
    this.world.setLinks([]);
    this.world.prewarm(b);
    this.world.setBattleSize(b.units.length);
    this.world.setView('ritual', run.target);
    // 连锁按波排好：一两秒里一波一波放出来（波数多就放得快一点）
    const cas = ev.cascade;
    const byWave: Pulse[][] = [];
    for (const p of cas.pulses) (byWave[p.wave] ??= []).push(p);
    const total = cas.pulses.filter((p) => p.ok).length;
    const duration = total === 0 ? 0.7 : Math.max(1.5, Math.min(2.2, 0.9 + 0.2 * cas.waves));
    const lead = total === 0 ? 0.2 : 0.3;
    this.rite = { cascade: cas, byWave, t: 0, step: total === 0 ? 1 : (duration - lead - 0.35) / Math.max(1, cas.waves), lead, duration, next: 0, total, shown: 0, acts: new Array<number>(cas.acts.length).fill(0) };
    this.ritual = { total, shown: 0, waves: cas.waves };
    this.sound.cue('ritual');
    this.dirty = true;
  }

  private stepRitual(real: number): void {
    const rite = this.rite, run = this.run, b = this.battle;
    if (rite === null || run === null || b === null) return;
    rite.t += real * this.paramSpeed;
    while (rite.next < rite.byWave.length && rite.t >= rite.lead + rite.next * rite.step) {
      const w = rite.next++;
      const list = rite.byWave[w];
      if (list === undefined) continue;
      const starters = new Set<number>();
      let lit = 0;
      for (const p of list) {
        if (w === 0 || p.kind === 'pulse' || p.kind === 'blood') starters.add(p.from);
        this.world.pulse(p.from, p.to, p.kind, p.ok);
        if (p.ok) {
          lit++;
          rite.acts[p.to] = (rite.acts[p.to] ?? 0) + 1;
        }
      }
      for (const s of starters) this.world.spark(s, PULSE_COL[list.find((p) => p.from === s)?.kind ?? 'pulse'], w === 0);
      rite.shown += lit;
      this.ritual = { total: rite.total, shown: rite.shown, waves: rite.cascade.waves };
      if (lit > 0) this.sound.note(w);
      this.dirty = true;
    }
    // 连锁演完了、兵的网格也搭好了：出营列阵
    const rate = this.paramSpeed * this.speed * this.musterPace;
    if (this.muster < 0 && rite.t >= rite.duration && (this.world.warming === 0 || rite.t >= rite.duration + 1.5)) {
      // 第一拍 出营：机位到自己军队的身后，各座兵营排成纵队往外走
      this.muster = 0;
      this.musterBeat = 1;
      this.world.camRate = Math.max(1, rate);
      this.world.setView('muster', run.target, false, 1);
      this.sound.cue('muster');
      this.dirty = true;
    } else if (this.muster >= 0) {
      this.muster += real * rate;
      this.world.camRate = Math.max(1, rate);
      if (this.musterBeat === 1 && this.muster >= MUSTER_OUT) {
        // 第二拍 推进：镜头只平移，跟着走到阵位
        this.musterBeat = 2;
        this.world.setView('muster', run.target, false, 2);
        this.sound.ambience(1);
        this.say(t('迎战{empire}', { empire: t(EMPIRE[run.rivals[run.target]!.empire].short) }), C.brass, 0.9);
        this.dirty = true;
      } else if (this.musterBeat === 2 && this.muster >= MUSTER_OUT + MUSTER_MARCH) {
        // 第三拍 列阵：两军站定对峙，镜头拉远把对手的阵也收进来，吹号
        this.musterBeat = 3;
        this.world.setView('muster', run.target, false, 3);
        this.sound.cue('horn');
        this.world.standoff(b);
        this.dirty = true;
      } else if (this.muster >= MUSTER_SECONDS) {
        // 第四拍 接战：开打，镜头这时候才绕到侧面
        this.muster = -1;
        this.musterBeat = 0;
        this.world.camRate = 1;
        this.rite = null;
        this.ritual = null;
        this.screen = 'battle';
        this.world.setView('battle', run.target);
        this.dirty = true;
      }
    }
  }

  private stepBattle(b: Battle, real: number): void {
    this.acc += real * this.speed * this.paramSpeed;
    let steps = 0;
    while (this.acc >= BATTLE_DT && steps < 24 && !b.over && !(this.hold > 0 && b.t >= this.hold)) {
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
      if (fx.beams > 0) this.sound.cue('beam');
      if (fx.bolts > 0) { this.sound.cue('bolt'); this.shake = Math.max(this.shake, 0.006); }
      if (fx.chains > 0) this.sound.cue('zap');
      if (fx.bursts > 0) this.sound.cue('burst');
      if (fx.revives > 0) this.sound.cue('revive');
      if (fx.blocks > 0) this.sound.cue('block');
      if (fx.turns > 0) this.sound.cue('turn');
      if (fx.bounty > 0) { this.sound.cue('coins'); this.dirty = true; }
      for (const m of fx.miracles) {
        this.sound.miracle(m.empire);
        this.shake = Math.max(this.shake, 0.016);
        if (m.side === 1) this.say(t('对手放了「{miracle}」！', { miracle: t(EMPIRE[m.empire].miracle) }), C.red, 1.4);
        else this.say(t('「{miracle}」', { miracle: t(EMPIRE[m.empire].miracle) }), C.brass, 1.4);
      }
    }
    this.cells.share.set(hpShare(b));
    this.cells.miracle.set(Math.min(1, b.sides[0].miracle / 100));
    this.cells.foeMiracle.set(Math.min(1, b.sides[1].miracle / 100));
    const ready = b.sides[0].miracle >= 100;
    if (ready !== this.readyCue) {
      this.readyCue = ready;
      this.dirty = true;
      if (ready) this.sound.cue('ready');
    }
    const a0 = menStanding(b, 0), a1 = menStanding(b, 1), sec = Math.floor(b.t);
    if (a0 !== this.alive[0] || a1 !== this.alive[1] || sec !== Math.floor(this.battleSeconds)) {
      this.alive = [a0, a1];
      this.battleSeconds = b.t;
      this.dirty = true;
    }
    if (b.over && this.endAt < 0) {
      this.endAt = this.time + 1.5;
      this.sound.cue(b.winner === 0 ? 'win' : 'lose');
      this.say(b.winner === 0 ? t('敌军溃散！') : t('战线失守……'), b.winner === 0 ? C.brass : C.red, 1.5);
    }
    if (this.endAt >= 0 && this.time >= this.endAt) {
      this.endAt = -1;
      if (this.stress !== null) {
        // ?stress：不出战报（不走 endBattle，这一局原样不动），同一个阵容再开一仗
        this.world.clearBattle();
        this.battle = null;
        this.screen = 'build';
        this.run!.phase = 'build';
        this.horde = this.stress.horde;
        this.startBattle();
        return;
      }
      this.report = endBattle(this.run!, b);
      this.screen = 'report';
      this.sound.ambience(0);
      this.ev = evalPlayer(this.run!);
      this.dirty = true;
    }
  }

  private doMiracle(at: [number, number] | null): void {
    const b = this.battle;
    if (b === null || this.screen !== 'battle' || b.over) return;
    if (b.sides[0].miracle < 100) {
      this.say(t('神迹还没攒满。'), C.inkSoft, 1);
      return;
    }
    const spot = at ?? bestSpot(b, 0) ?? [TUNE.fieldLen / 2, 0];
    castMiracle(b, 0, spot[0], spot[1]);
  }

  private afterReport(): void {
    const run = this.run;
    if (run === null) return;
    const rep = this.report;
    this.world.clearBattle();
    this.battle = null;
    this.report = null;
    this.world.setView('build', run.target >= 0 ? run.target : 1);
    this.selectedCard = 0;
    this.rotManual = false;
    if (run.phase === 'won' || run.phase === 'lost') {
      const unlocked = recordRun(this.meta, run);
      this.screen = 'end';
      this.sound.cue(run.phase === 'won' ? 'victory' : 'defeat');
      if (unlocked) this.titleDiff = this.meta.unlocked;
      this.refresh(false);
      return;
    }
    this.screen = run.phase === 'loot' ? 'loot' : 'build';
    if (run.phase === 'loot') this.sound.cue('loot');
    this.refresh(false);
    if (rep !== null && rep.ascended > 0) {
      this.world.ascend(PAL[run.empire].glow);
      this.sound.cue('ascend');
      this.say(t('全国飞升：{tier}', { tier: t(TIER_NAME[rep.ascended - 1]!) }), C.brass, 3);
    } else if (this.screen === 'build') this.say(t('第 {year} 年', { year: run.year }), C.ink, 1.6);
  }

  // ───────────────────────── 操作 ─────────────────────────

  act(name: string, arg?: number | string): boolean {
    const run = this.run;
    const n = typeof arg === 'number' ? arg : Number(arg);
    this.sound.unlock();
    if (name !== 'demolish' && this.demolishArmed >= 0) {
      this.demolishArmed = -1;
      this.dirty = true;
    }
    switch (name) {
      case 'help':
        this.help = !this.help;
        this.book = false;
        this.sound.cue('click');
        this.dirty = true;
        return true;
      case 'book':
        // 配方册：有一局在玩、不在打仗的时候都能翻
        if (run === null || this.screen === 'title' || this.screen === 'ritual' || this.screen === 'battle') return false;
        this.book = !this.book;
        this.help = false;
        this.sound.cue('click');
        this.dirty = true;
        return true;
      case 'empire':
        if (this.screen !== 'title') return false;
        this.titleEmpire = arg as Empire;
        this.sound.cue('click');
        this.showDemo();
        this.dirty = true;
        return true;
      case 'lang':
        // 换语言：只在标题画面上。先把存档写下去，再交给页面重新载入
        if (this.screen !== 'title' || this.chooseLanguage === null || typeof arg !== 'string') return false;
        this.sound.cue('click');
        this.persist();
        this.chooseLanguage(arg);
        return true;
      case 'diff':
        if (this.screen !== 'title' || n > this.meta.unlocked) return false;
        this.titleDiff = n;
        this.sound.cue('click');
        this.dirty = true;
        return true;
      case 'start':
      case 'continue': {
        if (this.screen !== 'title') return false;
        if (name === 'continue' && this.meta.run === null) return false;
        const seed = this.seedParam ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
        this.run = name === 'continue' ? this.meta.run! : createRun(seed, this.titleEmpire, this.titleDiff, true);
        // 新开的一局先三选一（开局的第四张牌），挑完才进建造
        this.screen = this.run.phase === 'loot' ? 'loot' : 'build';
        this.selectedCard = 0;
        this.selectedHex = -1;
        this.scouting = false;
        this.rotManual = false;
        this.world.setView('build', this.run.target);
        this.sound.cue('horn');
        this.refresh(false);
        if (this.screen === 'build') this.say(t('接着第 {year} 年', { year: this.run.year }), C.brass, 5);
        return true;
      }
      case 'quit':
      case 'again':
        if (this.screen === 'battle' || this.screen === 'report' || this.screen === 'ritual') return false;
        this.screen = 'title';
        this.run = null;
        this.ev = null;
        this.book = false;
        this.recipes = [];
        this.spoils = [];
        this.plans = [];
        this.spoilHover = -1;
        this.scouting = false;
        this.chips = [];
        this.chipSig = '';
        this.world.setView('build', 1);
        this.world.setCursor(-1, -1, [1, 1, 1]);
        this.world.setLinks([]);
        this.world.setPillars([]);
        this.showDemo();
        this.dirty = true;
        return true;
    }
    if (run === null) return false;
    switch (name) {
      case 'card':
        if (this.screen !== 'build' || run.hand[n] === undefined) return false;
        this.selectedCard = n;
        this.selectedHex = -1;
        this.rotManual = false;
        this.sound.cue('click');
        this.refresh(false);
        return true;
      case 'hex':
        this.clickHex(n);
        return true;
      case 'drop': {
        const [from, to] = String(arg).split(',').map(Number);
        return this.dropOn(from!, to!);
      }
      case 'redraw':
        if (this.screen !== 'build' || !redraw(run)) {
          this.sound.cue('error');
          return false;
        }
        this.selectedCard = 0;
        this.rotManual = false;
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
        this.say(t('开了一段外圈：三格新地。'), C.green);
        return true;
      case 'upgrade':
        if (this.screen !== 'build' || !upgrade(run, n)) {
          this.sound.cue('error');
          return false;
        }
        this.sound.cue('upgrade');
        this.world.celebrate(n, PAL[run.empire].glow);
        this.refresh();
        return true;
      case 'demolish': {
        // 两步：头一次只是问一句，再点一次才真拆
        if (this.screen !== 'build' || this.scouting || !canDemolish(run, n)) {
          this.demolishArmed = -1;
          this.sound.cue('error');
          this.dirty = true;
          return false;
        }
        const what = CARD[run.board.hexes[n]!.card!].name;
        const back = demolishRefund(run, n);
        if (this.demolishArmed !== n) {
          this.demolishArmed = n;
          this.selectedHex = n;
          this.sound.cue('click');
          this.say(t('再点一次「确定拆」：拆掉{name}，退 {gold} 金币，这一格空出来。Esc 取消。', { name: t(what), gold: back }), C.orange, 4);
          this.dirty = true;
          return true;
        }
        this.demolishArmed = -1;
        demolish(run, n);
        this.sound.cue('demolish');
        this.selectedHex = -1;
        this.refresh();
        this.say(t('拆了{name}：退 {gold} 金币，空出一格', { name: t(what), gold: back }), C.brass, 2.2);
        return true;
      }
      case 'rotate':
        if (this.screen !== 'build' || !rotate(run, n)) return false;
        this.sound.cue('rotate');
        this.refresh();
        return true;
      case 'spin': {
        // 试放的那张牌转一下朝向
        const card = run.hand[this.selectedCard];
        if (this.screen !== 'build' || card === undefined || this.preview === null || !this.preview.oriented) return false;
        const hex = this.preview.hex;
        const h = run.board.hexes[hex]!;
        h.card = card.type; h.level = 1;
        const ch = rotChoices(run.board, hex);
        h.card = null; h.level = 0;
        this.placeRot = ch[(ch.indexOf(this.placeRot) + 1) % ch.length]!;
        this.rotManual = true;
        this.sound.cue('rotate');
        this.updatePreview();
        this.dirty = true;
        return true;
      }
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
        this.sound.cue('click');
        this.world.setView(this.scouting ? 'scout' : 'build', run.target);
        this.refresh(false);
        return true;
      case 'battle':
        if (this.screen !== 'build') return false;
        this.startBattle();
        return true;
      case 'miracle':
        this.doMiracle(null);
        return true;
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
      case 'loot': {
        const opening = isOpening(run);
        if (this.screen !== 'loot' || !takeLoot(run, n)) return false;
        this.sound.cue(n < 0 ? 'coins' : 'place');
        this.screen = 'build';
        // 战利品拿到手就选着它；开局挑完从头一张（农庄）开始摆
        this.selectedCard = n < 0 || opening ? 0 : run.hand.length - 1;
        this.rotManual = false;
        this.refresh(false);
        if (opening) this.say(t('选一张牌，指着一块空地：头顶的 ⚡ 就是放下去之后开战前会被点亮几次。'), C.brass, 5);
        else this.say(t('第 {year} 年', { year: run.year }), C.ink, 1.6);
        return true;
      }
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
      if (this.help || this.book) return;
      // 岛上的格子：按下先记着，松手才算点；按住拖动一座建筑是合并 / 搬走 / 互换
      if (this.screen === 'build' && !this.scouting) this.down = { hex: hexAt(x, y), x, y };
      else if (this.screen === 'battle' && this.battle !== null && this.battle.sides[0].miracle >= 100) {
        this.r.camera.update(this.cssW / Math.max(1, this.cssH));
        const p = this.world.pickField(x, y, this.cssW, this.cssH);
        if (p !== null) this.doMiracle(p);
      }
      e.preventDefault();
    });
    c.addEventListener('pointermove', (e) => {
      const [x, y] = pos(e);
      const over = this.ui.pointer({ type: 'move', id: e.pointerId, x, y, device: device(e), time: this.time });
      if (this.screen !== 'build' || this.scouting || this.help || this.book) return;
      // 指着右上的哪个对手：岛上亮出缴获它那张牌的去处
      let sh = -1;
      if (over && this.dragging < 0) for (let i = 0; i < 3; i++) {
        const p = this.ui.find(`rival-${i}`);
        if (p !== null && x >= p.x && x <= p.x + p.width && y >= p.y && y <= p.y + p.height) sh = i;
      }
      if (sh !== this.spoilHover) {
        this.spoilHover = sh;
        this.hoverHex = -1;
        this.updatePreview();
        this.dirty = true;
      }
      const d = this.down, run = this.run;
      if (d !== null && this.dragging < 0 && d.hex > 0 && run !== null && Math.hypot(x - d.x, y - d.y) > 8) {
        const h = run.board.hexes[d.hex]!;
        if (h.unlocked && h.card !== null) {
          this.dragging = d.hex;
          this.selectedHex = -1;
          this.dirty = true;
        }
      }
      const h = over && this.dragging < 0 ? -1 : hexAt(x, y);
      if (h !== this.hoverHex) {
        this.hoverHex = h;
        this.updatePreview();
        if (this.selectedHex < 0) this.dirty = true;
      } else if (this.dragging >= 0) this.updatePreview();
      c.style.cursor = this.dragging >= 0 ? 'grabbing' : h >= 0 ? 'pointer' : 'default';
    });
    const up = (type: 'up' | 'cancel') => (e: PointerEvent) => {
      const [x, y] = pos(e);
      this.ui.pointer({ type, id: e.pointerId, x, y, device: device(e), time: this.time });
      const d = this.down;
      this.down = null;
      if (this.screen !== 'build' || this.scouting || this.help || this.book) {
        this.dragging = -1;
        return;
      }
      if (this.dragging >= 0) {
        const from = this.dragging;
        this.dragging = -1;
        if (type === 'up') this.dropOn(from, hexAt(x, y));
        this.updatePreview();
        this.dirty = true;
      } else if (d !== null && type === 'up') this.clickHex(d.hex);
    };
    c.addEventListener('pointerup', up('up'));
    c.addEventListener('pointercancel', up('cancel'));
    c.addEventListener('pointerleave', (e) => {
      this.ui.pointer({ type: 'move', id: e.pointerId, x: -1e4, y: -1e4, device: 'mouse', time: this.time });
      if ((this.hoverHex >= 0 || this.spoilHover >= 0) && this.dragging < 0) {
        this.hoverHex = -1;
        this.spoilHover = -1;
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
      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        // 按住 Alt：战力差写出精确的数（浏览器会拿 Alt 去点菜单栏，拦掉）
        e.preventDefault();
        if (!this.alt) { this.alt = true; this.dirty = true; }
        return;
      }
      if (e.repeat) return;
      this.key(e.code);
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    });
    const altUp = (): void => {
      if (this.alt) { this.alt = false; this.dirty = true; }
    };
    window.addEventListener('keyup', (e) => {
      if (e.code === 'AltLeft' || e.code === 'AltRight') { e.preventDefault(); altUp(); }
    });
    window.addEventListener('blur', altUp);
  }

  private cancel(): void {
    if (this.help) this.help = false;
    else if (this.book) this.book = false;
    else if (this.demolishArmed >= 0) this.demolishArmed = -1;
    else if (this.dragging >= 0) {
      this.dragging = -1;
      this.down = null;
    } else if (this.selectedHex >= 0) this.selectedHex = -1;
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
      this.say(this.sound.toggleMute() ? t('静音') : t('有声'), C.inkSoft, 1);
      return;
    }
    if (code === 'KeyH') return void this.act('help');
    if (code === 'KeyB') return void this.act('book');
    if (code === 'Escape') return this.cancel();
    if (this.help || this.book) return;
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
      if (code === 'KeyR') return void (this.selectedHex >= 0 ? this.act('rotate', this.selectedHex) : this.act('spin'));
      if (code === 'KeyU' && this.selectedHex >= 0) return void this.act('upgrade', this.selectedHex);
      if ((code === 'Delete' || code === 'Backspace') && this.selectedHex >= 0) return void this.act('demolish', this.selectedHex);
    } else if (this.screen === 'ritual') {
      // 出营列阵：空格直接跳到开打
      if (code === 'Space' && this.muster >= 0) this.muster = MUSTER_SECONDS;
    } else if (this.screen === 'battle') {
      if (code === 'Space') this.act('miracle');
      else if (code === 'KeyF') this.act('speed');
    } else if (this.screen === 'report') {
      if (code === 'Enter' || code === 'Space') this.act('next');
    } else if (this.screen === 'loot') {
      const digit = /^Digit([1-6])$/.exec(code);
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
          screen: this.screen, help: this.help, scouting: this.scouting, selectedCard: this.selectedCard, selectedHex: this.selectedHex, hoverHex: this.hoverHex, dragging: this.dragging,
          mustering: this.mustering, musterBeat: this.musterBeat, musterPace: this.musterPace, banners: this.banners, book: this.book, recipes: this.recipes, spoils: this.spoils, spoilHover: this.spoilHover, preview: this.preview, placeRot: this.placeRot, demolishArmed: this.demolishArmed, chips: this.chips, ritual: this.ritual, toast: this.toast?.text ?? null, speed: this.speed,
          unlocked: this.meta.unlocked, best: this.meta.best, saved: this.meta.run !== null,
          run: run === null ? null : {
            empire: run.empire, diff: run.diff, phase: run.phase, year: run.year, wins: run.wins, losses: run.losses, hearts: run.hearts, gold: run.gold, oracle: run.oracle, tier: playerTier(run), target: run.target,
            hand: run.hand.map((x) => x.type), redraws: run.redraws, redrawCost: redrawCost(run), expands: run.expands, loot: run.loot?.map((x) => x.type) ?? null, lootCards: run.loot, news: run.news ?? null,
            rivals: run.rivals.map((x, i) => ({ empire: x.empire, walls: x.walls, tier: rivalTier(x), power: (this.rivalEv[i]?.power ?? 0) * DIFFICULTY[run.diff]!.stat, spoil: x.spoil ?? null })),
            hexes: run.board.hexes.map((h, i) => ({ terrain: h.terrain, unlocked: h.unlocked, card: h.card, level: h.level, half: h.half === true, rot: h.rot, buildable: buildable(h), upgradeCost: Number.isFinite(upgradeCost(run, i)) ? upgradeCost(run, i) : null, refund: demolishRefund(run, i) })),
          },
          ev: ev === null ? null : {
            power: ev.power, units: ev.units, gold: ev.gold, oracle: ev.oracle, acts: ev.cascade.acts, waves: ev.cascade.waves, walls: ev.cascade.walls, links: ev.cascade.links,
            traits: ev.stats.map((s) => (s == null || s.traits === null ? null : TRAITS.filter((t) => s.traits![t] > 0))),
            squads: ev.squads.map((s) => ({ kind: s.kind, count: s.count, from: s.from })), bolts: ev.bolts.map((x) => x.n), towers: ev.towers.map((t) => ({ kind: t.kind, volley: t.volley, from: t.from })),
          },
          battle: b === null ? null : {
            t: b.t, over: b.over, winner: b.winner, miracle: b.sides[0].miracle, casts: b.sides[0].casts, foeCasts: b.sides[1].casts, alive: [b.sides[0].alive, b.sides[1].alive], share: hpShare(b), units: b.units.length,
            kinds: [...new Set(b.units.filter((u) => u.side === 0).map((u) => u.kind))], mummies: b.units.filter((u) => u.mummy).length, moon: b.sides[0].moon, ward: b.sides[0].ward, tier: [b.sides[0].tier, b.sides[1].tier],
          },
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
      canPlace: (card, hex) => this.run !== null && canPlace(this.run, card, hex),
      land: () => this.world.landProbe(),
      perf: () => {
        const f = this.frameMs.slice().sort((a, b) => a - b);
        const s = this.r.stats;
        return { frameMs: f.length > 0 ? f[Math.floor(f.length / 2)]! : 0, worstMs: f.length > 0 ? f[f.length - 1]! : 0, cpuMs: s.cpuMs, gpuMs: s.gpuMs, drawCalls: s.drawCalls, instances: s.instances, triangles: s.triangles, units: this.world.unitCount, troops: this.world.troopStats, quality: this.r.quality?.label ?? null };
      },
      cheat: {
        gold: (v) => {
          if (this.run !== null) this.run.gold = v;
          this.refresh(false);
        },
        oracle: (v) => {
          if (this.run !== null) this.run.oracle = v;
          this.refresh(false);
        },
        hand: (types) => {
          if (this.run !== null) this.run.hand = types.map((t) => ({ type: t, loot: false }));
          this.selectedCard = 0;
          this.rotManual = false;
          this.refresh(false);
        },
        win: () => {
          if (this.battle !== null) for (const u of this.battle.units) {
            if (u.side === 1) { u.hp = 0.001; u.revive = 0; u.shield = 0; } else u.hp += 1e7;
          }
        },
        lose: () => {
          if (this.battle !== null) for (const u of this.battle.units) {
            if (u.side === 0) { u.hp = 0.001; u.revive = 0; u.shield = 0; } else u.hp += 1e7;
          }
        },
        miracleReady: () => {
          if (this.battle !== null) this.battle.sides[0].miracle = 100;
        },
        grow: (years) => {
          const run = this.run;
          if (run === null) return;
          const r = createRng(run.seed + 99);
          const d = { ...DIFFICULTY[1]!, skill: 1 };
          const me: Rival = { empire: run.empire, board: run.board, oracle: run.oracle, walls: 4, bank: 0 };
          for (let y = 0; y < years; y++) {
            growRival(me, d, 5, r, 6);
            for (const x of run.rivals) growRival(x, d, 4.5, r, 6);
            run.year++;
          }
          run.oracle = me.oracle;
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
        preset: (key) => {
          const p = preset(key), run = this.run;
          if (p === undefined || run === null) return false;
          run.board = cloneBoard(p.board);
          this.selectedHex = -1;
          this.refresh(false);
          return true;
        },
        horde: (mul) => {
          this.horde = Math.max(1, mul);
        },
        parade: (o) => this.world.parade(o),
        closeUp: (zoom, fx, fz) => this.world.closeUp(zoom, fx, fz),
        pace: (mul) => {
          this.paramSpeed = Math.max(0.01, mul);
        },
        camera: (target, pitchDeg, yawDeg, distance) => this.world.lookFrom(target, (pitchDeg * Math.PI) / 180, (yawDeg * Math.PI) / 180, distance),
      },
    };
  }
}

// 界面：@dream/ui 搭、显卡画（整页没有 DOM 元素）。这里只把 Game 的状态变成一棵界面树；点了什么都交回 Game.act。
//   标题    选帝国、选难度、开始 / 继续；右上角换语言（按钮上写另一种语言自己的名字，不过 t()）
//   建造    左上：这一局的账；右上：三个对手（点一下定下要打谁，"侦察"去看它的城）；
//           左中：指着的 / 选中的那一格（地形、建筑、它出什么、吃到什么词条、升级 / 转向 / 扩地）；
//           下：手牌和"换牌 / 卖牌 / 开战"；岛上每座建筑头顶一排小牌子：⚡几次、吃到的词条；
//           试放一张牌时，那一格旁边浮着"放这里会怎样"，能叠上去升级的建筑头顶一个 ⬆
//   仪式    中上：连锁点亮了几次
//   开战    上：两军血量的拔河条；下：神迹、倍速
//   盖在上面的：战报、战利品、结局、帮助
// 每帧在变的数（血量条、充能）是 Cell：改了只改实例行，不对账、不布局。
import { isSourceLanguage, languageName, primaryLanguage, t } from '@dream/i18n';
import { bar, box, col, image, row, text } from '@dream/ui';
import type { Cell, Layout, Look, Rgba, UiNode } from '@dream/ui';
import {
  CARD, DIFFICULTY, EMPIRE, EMPIRES, MAX_LEVEL, RECIPES, ROLE_NAME, TERRAIN, TIER_NAME, TRAIT, TRAITS, TUNE, WINS_NEEDED, arcOf, canDemolish, demolishRefund, expandCost, fitsPart, isOpening, playerTier, rankOf, recipesHelped, redrawCost, redrawPrice, rivalTier, tierMul, traitCount, upgradeCost,
} from '@hex/kernel';
import type { Battle, CardType, Empire, Eval, Grade, Meta, RecipePart, RecipeState, Report, Run, Trait, UnitKind } from '@hex/kernel';
import { bannerNodes } from './banners';
import type { Banner } from './banners';
import { C, CARD_ICON, EMP_ICON, EMP_UI, ROLE_UI, TERRAIN_UI, TRAIT_GLYPH, TRAIT_UI, font, num } from './theme';

export type Screen = 'title' | 'build' | 'ritual' | 'battle' | 'report' | 'loot' | 'end';

export interface HudCells {
  /** 己方血量占比 0–1 */
  share: Cell<number>;
  miracle: Cell<number>;
  foeMiracle: Cell<number>;
}

/** 一套配方有了进展（新成的、多凑了一样的），或者被拆散了 */
export interface RecipeNote {
  name: string;
  have: number;
  need: number;
  done: boolean;
  /** 原来成了的，这一下之后不成了 */
  lost: boolean;
}
/** 一个对手今年掉的那张牌，和它放到自己岛上会怎样 */
export interface SpoilInfo {
  type: CardType;
  level: number;
  /** 放到自己岛上哪一格最值（-1 = 眼下放哪都不涨） */
  hex: number;
  /** 岛满了：要换掉那一格上原来的哪一座 */
  replaces: CardType | null;
  dPower: number;
  dActs: number;
  recipes: RecipeNote[];
}

export interface Preview {
  hex: number;
  x: number;
  y: number;
  dPower: number;
  dGold: number;
  dOracle: number;
  dUnits: number;
  /** 放下去之后全岛多点亮几次 */
  dActs: number;
  upgrade: boolean;
  /** 叠上去只攒半级（二级的建筑：再来一张才到三级） */
  half: boolean;
  /** 这张牌有朝向（能按 R 转） */
  oriented: boolean;
  /** 放下去之后有建筑新吃到的词条 */
  traits: Trait[];
  /** 放下去之后每种兵多几个、少几个（只列变了的，按变得多的排在前） */
  troops: { kind: UnitKind; d: number }[];
  /** 不是试放手里的牌，是拖着岛上的一座建筑：松手会并、搬过去、还是互换 */
  drop: 'merge' | 'move' | 'swap' | null;
  /** 不是试放手里的牌，是指着一个对手：打赢它缴获的那张牌放在这里 */
  spoil: { rival: number; type: CardType; level: number; replaces: CardType | null } | null;
  /** 这一下之后哪几套配方有进展 */
  recipes: RecipeNote[];
}
/** 岛上一座建筑头顶的那排小牌子 */
export interface Chip {
  hex: number;
  x: number;
  y: number;
  acts: number;
  /** 试放之后这一格的次数变了 */
  changed: boolean;
  traits: Trait[];
  /** 手里这张牌叠上去能升级 */
  stack: boolean;
  /** 这座二级建筑已经攒了半级 */
  half: boolean;
  /** 手里这张牌叠上去只攒半级（它是二级、还没攒过） */
  stackHalf: boolean;
  /** 挂在这一格上的配方牌子（凑到一半以上的、成了的） */
  recipes: RecipeNote[];
  /** 今年要打的那个对手的牌，缴获之后放在这一格最值 */
  spoil: boolean;
}

export interface HudHost {
  screen: Screen;
  help: boolean;
  meta: Meta;
  run: Run | null;
  battle: Battle | null;
  report: Report | null;
  /** 自己这座岛现在的账；三个对手的 */
  ev: Eval | null;
  rivalEv: Eval[];
  selectedCard: number;
  selectedHex: number;
  hoverHex: number;
  /** 正拖着的那一格（-1 = 没在拖） */
  dragging: number;
  /** 点了一次「拆除」、等着确认的那一格（-1 = 没有） */
  demolishArmed: number;
  scouting: boolean;
  preview: Preview | null;
  /** 试放 / 预告里的战力差写成精确的数（按住 Alt，或者地址里带 ?hover=exact） */
  exactPower: boolean;
  /** 浮窗用改之前的那一版（?hover=exact）：头一行不写后果，战力、人数各一行数字 */
  classicFloat: boolean;
  /** 连锁演完了，兵正从兵营里出来往阵位上跑 */
  mustering: boolean;
  /** 出营列阵演到第几拍：1 出营、2 推进、3 列阵（0 = 没在演） */
  musterBeat: number;
  /** 出营列阵和开打头几秒：每一队兵头顶的旗 */
  banners: Banner[];
  chips: Chip[];
  /** 每套配方在自己岛上走到哪了；配方册开没开着 */
  recipes: RecipeState[];
  book: boolean;
  /** 三个对手今年各掉哪张牌（null = 已经征服了） */
  spoils: (SpoilInfo | null)[];
  /** 仪式演到哪了：一共几次、已经点亮几次 */
  ritual: { total: number; shown: number; waves: number } | null;
  toast: { text: string; color: Rgba } | null;
  cells: HudCells;
  titleEmpire: Empire;
  titleDiff: number;
  /** 标题画面右上角"换语言"的按钮换到哪种语言（null = 不出这个按钮） */
  langSwitch: string | null;
  speed: number;
  /** 战场上两边还活着几个 */
  alive: [number, number];
  battleSeconds: number;
  /** 有没有这张图（生成的卡面）；没有就只写字 */
  hasIcon(name: string): boolean;
  act(name: string, arg?: number | string): void;
}

function unitName(k: UnitKind): string {
  switch (k) {
    case 'guard': return t('近卫');
    case 'line': return t('步兵');
    case 'terracotta': return t('兵马俑');
    case 'jaguar': return t('豹武士');
    case 'hoplite': return t('重盾兵');
    case 'anubis': return t('胡狼守卫');
    case 'sphinx': return t('狮身战车');
    case 'serpent': return t('羽蛇');
    case 'colossus': return t('青铜巨像');
    case 'hydra': return t('九头蛇');
  }
}

// ───────────────────────── 小零件 ─────────────────────────

function T(s: string, size: number, color: Rgba = C.ink, weight = 400, extra: { key?: string; id?: string; wrap?: boolean; align?: 'start' | 'center' | 'end'; maxLines?: number; layout?: Layout } = {}): UiNode {
  return text(s, { font: font(size, weight), color, ...extra });
}
function panel(props: { id?: string; key?: string; layout?: Layout; look?: Look }, children: readonly UiNode[]): UiNode {
  return col({ ...props, layout: { padding: 14, gap: 7, ...props.layout }, look: { fill: C.panel, radius: 12, border: { width: 1.5, color: C.edge }, shadow: { blur: 18, y: 6, color: [0, 0, 0, 0.45] }, ...props.look } }, children);
}
interface ButtonOpts {
  kind?: 'primary' | 'danger' | 'plain' | 'good';
  disabled?: boolean;
  w?: number | `${number}%`;
  h?: number;
  size?: number;
  sub?: string;
  grow?: number;
}
function button(id: string, label: string, onTap: () => void, o: ButtonOpts = {}): UiNode {
  const kind = o.kind ?? 'plain';
  const fill = kind === 'primary' ? C.brass : kind === 'danger' ? C.redDark : kind === 'good' ? C.greenDark : C.button;
  const hover: Rgba = kind === 'primary' ? [1, 0.74, 0.22, 1] : kind === 'danger' ? [0.32, 0.04, 0.03, 1] : kind === 'good' ? [0.04, 0.18, 0.08, 1] : C.buttonHover;
  const ink = o.disabled === true ? C.disabledInk : kind === 'primary' ? C.brassInk : C.ink;
  const edge = kind === 'primary' ? C.brassDark : kind === 'danger' ? C.red : kind === 'good' ? C.green : C.edgeBright;
  const kids: UiNode[] = [T(label, o.size ?? 15, ink, 700, { wrap: false })];
  if (o.sub !== undefined) kids.push(T(o.sub, 11.5, o.disabled === true ? C.disabledInk : kind === 'primary' ? C.brassInk : C.inkSoft, 400, { wrap: false }));
  return col(
    {
      id, key: id,
      layout: { width: o.w ?? 'auto', height: o.h ?? 46, padding: [0, 14], align: 'center', justify: 'center', gap: 1, shrink: 0, ...(o.grow !== undefined ? { grow: o.grow } : {}) },
      look: { fill, radius: 9, border: { width: 1.5, color: edge } },
      states: { hover: { fill: hover }, press: { fill: C.buttonPress }, disabled: { fill: C.disabled, border: { width: 1.5, color: C.edge } } },
      ...(o.disabled === true ? { disabled: true } : { onTap }),
    },
    kids,
  );
}
function gap(h: number): UiNode {
  return box({ layout: { height: h, shrink: 0 } });
}
function tag(label: string, color: Rgba, size = 12): UiNode {
  return box({ layout: { padding: [2, 7], shrink: 0 }, look: { fill: [color[0], color[1], color[2], 0.18], radius: 6, border: { width: 1, color } } }, [T(label, size, color, 700, { wrap: false })]);
}
function kv(k: string, v: string, color: Rgba = C.ink, id?: string): UiNode {
  return row({ layout: { justify: 'between', gap: 12 } }, [T(k, 13, C.inkSoft, 400, { wrap: false }), T(v, 13.5, color, 700, { wrap: false, ...(id !== undefined ? { id } : {}) })]);
}
function shade(key: string, child: UiNode): UiNode {
  return col({ key, layout: { inset: { left: 0, top: 0, right: 0, bottom: 0 }, align: 'center', justify: 'center' }, look: { fill: C.shade }, onTap: () => undefined }, [child]);
}
/** 建筑的图：有生成的卡面就用，没有就是一个带颜色的字 */
function art(h: HudHost, d: CardType, size: number): UiNode {
  if (h.hasIcon(d)) return image(d, { layout: { width: size, height: size, shrink: 0 }, look: { radius: 8 } });
  const color = ROLE_UI[CARD[d].role];
  return box({ layout: { width: size, height: size, align: 'center', justify: 'center', shrink: 0 }, look: { fill: [color[0], color[1], color[2], 0.2], radius: 8, border: { width: 1.5, color } } }, [T(CARD_ICON[d], size * 0.55, color, 700)]);
}
/** 一张牌的两个标签：角色（起点 / 传导 / 异变 / 军阵）和它是哪国的 */
function cardTags(d: CardType, size = 10.5): UiNode[] {
  const def = CARD[d];
  const out = [tag(t(def.tag), ROLE_UI[def.role], size)];
  if (def.empire !== null) out.push(tag(t(EMPIRE[def.empire].short), EMP_UI[def.empire], size));
  return out;
}
const signed = (v: number, unit = ''): string => `${v >= 0 ? '+' : '−'}${num(Math.abs(v))}${unit}`;
const hearts = (n: number): string => '♥'.repeat(Math.max(0, n)) + '♡'.repeat(Math.max(0, TUNE.hearts - n));
/** 等级的星：攒着半级的二级建筑第三颗星是半颗 */
const stars = (n: number, half = false): string => '★'.repeat(n) + (half && n < MAX_LEVEL ? '◐' + '☆'.repeat(MAX_LEVEL - n - 1) : '☆'.repeat(MAX_LEVEL - n));

const PART_NAME = (p: RecipePart): string => (p === 'foreign' ? t('别国建筑') : t(CARD[p].short));
/** 配方的牌子上写什么：成了 / 凑到几样 */
const recipeText = (r: RecipeNote): string =>
  r.lost
    ? t('◇ {name} 散了', { name: t(r.name) })
    : r.done
      ? t('◆ {name} 成了', { name: t(r.name) })
      : r.have >= r.need
        ? t('◇ {name} {have}/{need} 没摆对', { name: t(r.name), have: r.have, need: r.need })
        : `◇ ${t(r.name)} ${r.have}/${r.need}`;
/** 这张牌补得上哪一套配方缺的那一样（挑离凑齐最近的一套）；没有就是 null */
function helped(h: HudHost, run: Run, type: CardType): { text: string; last: boolean } | null {
  const list = recipesHelped(h.recipes, type, run.empire);
  if (list.length === 0) return null;
  const best = list.reduce((a, b) => (b.need - b.have < a.need - a.have ? b : a));
  return { text: `◇ ${t(best.name)} ${best.have + 1}/${best.need}`, last: best.have + 1 >= best.need };
}
function gradeName(g: Grade): string {
  switch (g) {
    case 'crush': return t('大胜');
    case 'win': return t('胜');
    case 'narrow': return t('险胜');
    case 'near': return t('惜败');
    case 'loss': return t('败');
  }
}
/**
 * 战力差分三档：涨（跌）了现在战力的百分之几。两条线是量出来的（pnpm sim --only N，设计.md 的表 N）：机器人打的局里，
 * 每年摆完牌再抽三张挨格试放，九千多次"会涨"的放法按涨幅排，三分之一处是 2.4%、三分之二处是 6.5%——取整成 2.5% 和 6.5%，
 * 三档各占三成上下。tools/sim/src/converge.ts 里抄了一份同样的数（模拟不依赖界面这个包），改这里要一起改。
 */
export const POWER_STEPS: readonly [number, number] = [0.025, 0.065];
/** 这一下的战力差是第几档（0 = 不到 1 点，不写；1–3 = ▲ ▲▲ ▲▲▲） */
export function powerStep(d: number, base: number): number {
  if (Math.round(d) === 0) return 0;
  const r = Math.abs(d) / Math.max(1, base);
  return r >= POWER_STEPS[1] ? 3 : r >= POWER_STEPS[0] ? 2 : 1;
}
/** 战力差怎么写：平常是三档的箭头，要精确数的时候（按住 Alt）后面跟上数 */
export function powerText(d: number, base: number, exact: boolean): string {
  const n = powerStep(d, base);
  if (n === 0) return t('持平');
  const arrows = (d > 0 ? '▲' : '▼').repeat(n);
  return exact ? `${arrows} ${signed(d)}` : arrows;
}
/** 放下去之后的后果，一句话：多了哪种兵几个、少了哪种兵几个 */
export function troopsText(list: readonly { kind: UnitKind; d: number }[]): string {
  const bits = list.slice(0, 2).map((x) => (x.d > 0 ? t('＋{n} {unit}', { n: num(Math.abs(x.d)), unit: unitName(x.kind) }) : t('－{n} {unit}', { n: num(Math.abs(x.d)), unit: unitName(x.kind) })));
  const joined = bits.join(' · ');
  return list.length > 2 ? t('{list} 等', { list: joined }) : joined;
}
const pctOf = (v: number): string => `${Math.round(v * 100)}%`;
/** 换语言的按钮换到哪种：支持的语言里排在最前、又不是现在这种的那一个（只比主语言）；没有别的可换就是 null */
export function otherLanguage(current: string, supported: readonly string[]): string | null {
  const now = primaryLanguage(current);
  return supported.find((l) => primaryLanguage(l) !== now) ?? null;
}

// ───────────────────────── 标题 ─────────────────────────

function title(h: HudHost): UiNode[] {
  const m = h.meta;
  const emps = EMPIRES.map((e) => {
    const def = EMPIRE[e];
    const on = e === h.titleEmpire;
    return col(
      { id: `emp-${e}`, key: `emp-${e}`, layout: { width: 286, padding: 14, gap: 6 }, look: { fill: on ? C.panelLight : C.panel, radius: 12, border: { width: on ? 2.5 : 1.5, color: on ? EMP_UI[e] : C.edge } }, states: { hover: { fill: C.panelLight } }, onTap: () => h.act('empire', e) },
      [
        row({ layout: { gap: 8, align: 'center' } }, [T(EMP_ICON[e], 22, EMP_UI[e], 800), T(t(def.short), 19, C.ink, 800, { wrap: false }), T(t(def.name), 12.5, C.inkSoft, 400, { wrap: false }), ...(m.best[e] >= 0 ? [tag(t('胜过「{diff}」', { diff: t(DIFFICULTY[m.best[e]]!.name) }), C.green, 11)] : [])]),
        T(t(def.desc), 13, C.inkSoft, 400, { layout: { height: 62 } }),
        T(t('神迹「{name}」：{tip}', { name: t(def.miracle), tip: t(def.miracleTip) }), 12, C.inkDim, 400, { layout: { height: 50 } }),
        T(t('开局手里：农庄、{c1}、{c2}', { c1: t(CARD[def.hand[0]].short), c2: t(CARD[def.hand[1]].short) }), 12, EMP_UI[e]),
      ],
    );
  });
  const lang = h.langSwitch;
  const diffs = DIFFICULTY.map((d, i) => button(`diff-${i}`, t(d.name), () => h.act('diff', i), { kind: i === h.titleDiff ? 'primary' : 'plain', disabled: i > m.unlocked, w: isSourceLanguage() ? 104 : 132, h: 40, ...(i > m.unlocked ? { sub: t('未解锁') } : {}) }));
  return [
    box({ key: 'title-shade', layout: { inset: { left: 0, top: 0, right: 0, bottom: 0 } }, look: { fill: [0.02, 0.03, 0.05, 0.62] } }),
    col({ key: 'title', layout: { inset: { left: 0, right: 0, top: 44 }, align: 'center', gap: 13 } }, [
      T(t('六边王朝'), 54, C.brass, 800, { id: 'title-name' }),
      T(t('把一座六边形的岛摆成一串多米诺：开战前一波一波点亮，再看它拉出来的神国军队撞上对面的城'), 16, C.ink),
      gap(4),
      row({ layout: { gap: 12, justify: 'center' } }, emps),
      gap(2),
      row({ layout: { gap: 8, align: 'center', justify: 'center' } }, [T(t('难度'), 14, C.inkSoft), ...diffs]),
      box({ key: 'title-rules', layout: { padding: [7, 16] }, look: { fill: [0.07, 0.06, 0.04, 0.82], radius: 9 } }, [T(t('{diff}：{tip}。三个对手各有 {walls} 道墙，一年打一仗：十二场全胜就统一，输三场亡国。', { diff: t(DIFFICULTY[h.titleDiff]!.name), tip: t(DIFFICULTY[h.titleDiff]!.tip), walls: TUNE.walls }), 13.5, C.ink)]),
      gap(2),
      row({ layout: { gap: 12, justify: 'center' } }, [
        ...(m.run !== null ? [button('btn-continue', t('继续上一局'), () => h.act('continue'), { kind: 'good', w: 200, h: 54, sub: t('{empire} · 第 {year} 年 · {wins} 胜', { empire: t(EMPIRE[m.run.empire].short), year: m.run.year, wins: m.run.wins }) })] : []),
        button('btn-start', t('开始新的一局'), () => h.act('start'), { kind: 'primary', w: 220, h: 54, size: 18, sub: t('回车') }),
        button('btn-help', t('怎么玩'), () => h.act('help'), { w: 120, h: 54, sub: 'H' }),
      ]),
    ]),
    // 换语言：右上角是空的（版本号在右下角）；和难度按钮一样高。字是那种语言自己的写法，不翻译
    ...(lang !== null ? [box({ key: 'title-lang', layout: { inset: { right: 16, top: 16 } } }, [button('btn-lang', languageName(lang), () => h.act('lang', lang), { h: 40 })])] : []),
  ];
}

// ───────────────────────── 建造 ─────────────────────────

function ledger(h: HudHost, run: Run, ev: Eval): UiNode {
  const e = run.empire;
  const tier = playerTier(run);
  const lit = ev.cascade.acts.filter((a) => a > 0).length, total = ev.cascade.acts.reduce((s, a) => s + a, 0);
  const next = tier >= 3 ? null : TUNE.tierAt[tier - 1]!;
  return panel({ id: 'ledger', layout: { width: isSourceLanguage() ? 270 : 316, inset: { left: 16, top: 16 } } }, [
    row({ layout: { gap: 8, align: 'center' } }, [T(EMP_ICON[e], 18, EMP_UI[e], 800), T(t(EMPIRE[e].short), 17, C.ink, 800, { wrap: false }), tag(t(DIFFICULTY[run.diff]!.name), C.inkSoft, 11), box({ layout: { grow: 1 } }), tag(t(TIER_NAME[tier - 1]!), tier >= 2 ? C.brass : C.inkSoft, 11.5)]),
    row({ layout: { justify: 'between', align: 'center' } }, [T(t('第 {year} 年', { year: run.year }), 14, C.inkSoft, 400, { id: 'year' }), T(hearts(run.hearts), 17, C.red, 700, { id: 'hearts' })]),
    kv(t('战果'), t('{wins} / {need} 胜', { wins: run.wins, need: WINS_NEEDED }), C.brass, 'wins'),
    gap(2),
    kv(t('金币'), t('{gold}　{delta}/年', { gold: num(run.gold), delta: signed(ev.gold) }), C.brass, 'gold'),
    kv(t('神谕'), next === null ? t('{oracle}　已到{tier}', { oracle: num(run.oracle), tier: t(TIER_NAME[2]!) }) : t('{oracle} / {next}　{delta}/年', { oracle: num(run.oracle), next, delta: signed(ev.oracle) }), C.cyan, 'oracle'),
    kv(t('神恩'), t('全军血量、伤害 +{pct}%', { pct: Math.round((tierMul(TUNE.tierStat, rankOf(run.oracle)) - 1) * 100) }), C.cyan, 'grace'),
    kv(t('军队'), t('{units} 人 · 战力 {power}', { units: num(ev.units), power: num(ev.power) }), C.ink, 'army'),
    kv(t('战前连锁'), total > 0 ? t('点亮 {lit} 座 · ⚡{total}', { lit, total }) : t('还没有'), total > 0 ? C.green : C.inkSoft, 'chain'),
    kv(t('配方'), (() => {
      const done = h.recipes.filter((r) => r.done).length, going = h.recipes.filter((r) => !r.done && r.have >= 2).length;
      if (done + going === 0) return t('还没开头');
      return going > 0 ? t('成了 {done} 套 · 在凑 {going} 套', { done, going }) : t('成了 {done} 套', { done });
    })(), h.recipes.some((r) => r.done) ? C.brass : C.inkSoft, 'recipes'),
    gap(2),
    row({ layout: { gap: 6 } }, [button('btn-help', t('怎么玩'), () => h.act('help'), { h: 34, size: 13, grow: 1 }), button('btn-book', t('配方册'), () => h.act('book'), { h: 34, size: 13, grow: 1, sub: 'B' }), button('btn-quit', t('回标题'), () => h.act('quit'), { h: 34, size: 13, grow: 1 })]),
  ]);
}

/**
 * 己方战力 ÷ 对手战力到多少算"稳 / 占优 / 五五开"。线是照真仗回归出来的胜率定的（tools/sim/src/fit.ts）：
 * 战力一样的时候己方赢七成上下（先手放神迹、挑着打的那一方占便宜），真正五五开是在 0.93 倍附近；差一成，胜率就从七成到九成。
 * 稳 ≈ 95% 以上，占优 ≈ 七成到九成五，五五开 ≈ 三成到七成，再往下是悬。
 */
const ODDS = { sure: 1.15, ahead: 1.0, even: 0.88 };

function rivalPanel(h: HudHost, run: Run, ev: Eval): UiNode {
  const rows = run.rivals.map((rv, i) => {
    const re = h.rivalEv[i];
    const dead = rv.walls <= 0;
    const on = i === run.target && !dead;
    const p = (re?.power ?? 0) * DIFFICULTY[run.diff]!.stat;
    const ratio = p > 0 ? ev.power / p : 9;
    const odds: [string, Rgba] = dead ? [t('已征服'), C.inkDim] : ratio >= ODDS.sure ? [t('稳'), C.green] : ratio >= ODDS.ahead ? [t('占优'), C.green] : ratio >= ODDS.even ? [t('五五开'), C.orange] : [t('悬'), C.red];
    return col(
      { id: `rival-${i}`, key: `rival-${i}`, layout: { padding: [8, 10], gap: 4 }, look: { fill: on ? C.panelLight : [0, 0, 0, 0.18], radius: 9, border: { width: on ? 2 : 1, color: on ? EMP_UI[rv.empire] : C.edge }, opacity: dead ? 0.55 : 1 }, ...(dead ? {} : { states: { hover: { fill: C.panelLight } }, onTap: () => h.act('target', i) }) },
      [
        row({ layout: { gap: 7, align: 'center' } }, [
          T(EMP_ICON[rv.empire], 16, EMP_UI[rv.empire], 800),
          T(t(EMPIRE[rv.empire].short), 15, C.ink, 700, { wrap: false }),
          T('■'.repeat(Math.max(0, rv.walls)) + '□'.repeat(TUNE.walls - Math.max(0, rv.walls)), 12, dead ? C.inkDim : EMP_UI[rv.empire], 400, { wrap: false, id: `walls-${i}` }),
          box({ layout: { grow: 1 } }),
          tag(odds[0], odds[1], 11.5),
        ]),
        row({ layout: { justify: 'between' } }, [T(t('{units} 人 · 战力 {power}', { units: num(re?.units ?? 0), power: num(p) }), 12.5, C.inkSoft, 400, { wrap: false, id: `rival-power-${i}` }), T(t(TIER_NAME[rivalTier(rv) - 1]!), 12.5, rivalTier(rv) >= 2 ? C.brass : C.inkSoft, 400, { wrap: false })]),
        ...spoilLines(h, run, i, on),
      ],
    );
  });
  const news = run.news ?? null;
  return panel({ id: 'rivals', layout: { width: isSourceLanguage() ? 318 : 346, inset: { right: 16, top: 16 }, gap: 6 } }, [
    row({ layout: { justify: 'between', align: 'center' } }, [T(t('今年打谁'), 15, C.ink, 700), T(t('打赢谁就缴获谁的那张牌'), 12, C.inkDim)]),
    ...rows,
    ...(news !== null && run.rivals[news.winner] !== undefined && run.rivals[news.loser] !== undefined ? [T(t('去年{winner}打赢了{loser}：{loser}少长了一张牌。', { winner: t(EMPIRE[run.rivals[news.winner]!.empire].short), loser: t(EMPIRE[run.rivals[news.loser]!.empire].short) }), 11.5, C.inkDim, 400, { id: 'rival-news' })] : []),
  ]);
}

/** 对手那一行底下：今年打赢它缴获哪张牌（年初就定了），放到自己岛上会怎样 */
function spoilLines(h: HudHost, run: Run, i: number, on: boolean): UiNode[] {
  const sp = h.spoils[i] ?? null;
  const scout = on ? [button(`scout-${i}`, h.scouting ? t('回自己的岛') : t('侦察'), () => h.act('scout'), { h: 26, size: 12 })] : [];
  if (sp === null) return on ? [row({ layout: { justify: 'end' } }, scout)] : [];
  const def = CARD[sp.type];
  const head = row({ layout: { gap: 6, align: 'center' } }, [
    art(h, sp.type, 22),
    T(sp.level > 1 ? t('缴获：{name} {stars}', { name: t(def.name), stars: stars(sp.level, false) }) : t('缴获：{name}', { name: t(def.name) }), 12.5, C.brass, 700, { wrap: false, id: `spoil-${i}`, layout: { grow: 1, shrink: 1 } }),
    ...scout,
  ]);
  if (h.scouting) return [head];
  const bits: string[] = [];
  if (sp.hex < 0) bits.push(t('眼下放哪都不涨战力'));
  else {
    bits.push(sp.replaces !== null ? t('换掉{name}', { name: t(CARD[sp.replaces].short) }) : t('放到岛上'));
    bits.push(t('战力 {delta}', { delta: h.classicFloat ? signed(sp.dPower) : powerText(sp.dPower, h.ev?.power ?? 0, h.exactPower) }));
    if (sp.dActs !== 0) bits.push(`⚡${signed(sp.dActs)}`);
  }
  const note = sp.recipes.find((r) => !r.lost) ?? null;
  return [
    head,
    row({ layout: { gap: 6, align: 'center' } }, [
      T(bits.join(' · '), 11.5, sp.hex < 0 ? C.inkDim : sp.dPower > 0 ? C.green : C.inkSoft, 400, { wrap: false, id: `spoil-plan-${i}` }),
      ...(note !== null ? [T(recipeText(note), 11.5, C.brass, 700, { wrap: false, id: `spoil-recipe-${i}` })] : []),
    ]),
  ];
}

function traitLine(tr: Trait, s: number): UiNode {
  return row({ layout: { gap: 6, align: 'center' } }, [tag(t(TRAIT_GLYPH[tr]), TRAIT_UI[tr], 11), T(t('{name}：{tip}', { name: t(TRAIT[tr].name), tip: t(TRAIT[tr].tip) }), 12.5, TRAIT_UI[tr], 400, { layout: { grow: 1, shrink: 1 } }), T(tr === 'bandage' ? t('{pct}% 血', { pct: Math.round(s * 100) }) : `×${s.toFixed(1)}`, 11.5, C.inkDim, 400, { wrap: false })]);
}

function hexPanel(h: HudHost, run: Run, ev: Eval): UiNode | null {
  const i = h.selectedHex >= 0 ? h.selectedHex : h.hoverHex;
  if (i < 0) return null;
  const hex = run.board.hexes[i]!;
  const st = ev.stats[i];
  const picked = h.selectedHex === i;
  const kids: UiNode[] = [row({ layout: { gap: 8, align: 'center' } }, [tag(t(TERRAIN[hex.terrain].name), TERRAIN_UI[hex.terrain], 12), T(t(TERRAIN[hex.terrain].tip), 12, C.inkSoft, 400, { layout: { grow: 1, shrink: 1 } })])];
  if (!hex.unlocked) {
    const c = expandCost(run);
    kids.push(T(t('这一段外圈还没开。扩地一次开相连的三格。'), 13, C.inkSoft));
    if (c !== null) kids.push(button('btn-expand', t('扩地：开这一段'), () => h.act('expand', arcOf(i)), { kind: 'primary', disabled: run.gold < c, sub: t('{gold} 金币', { gold: c }) }));
  } else if (hex.card === null) {
    kids.push(T(TERRAIN[hex.terrain].buildable ? (h.dragging >= 0 ? t('松手把建筑搬到这里。') : t('空地。选一张手牌，点这里放下。')) : t('圣山上不能建。'), 13, C.inkSoft));
  } else {
    const d = hex.card;
    const def = CARD[d];
    const acts = ev.cascade.acts[i]!;
    kids.push(
      row({ layout: { gap: 10, align: 'center' } }, [
        art(h, d, 52),
        col({ layout: { gap: 3, grow: 1 } }, [
          row({ layout: { gap: 6, align: 'center' } }, [T(t(def.name), 16.5, C.ink, 800, { id: 'hex-name', wrap: false }), ...(d === 'capital' ? [] : [T(stars(hex.level, hex.half === true), 13, C.brass, 700, { id: 'hex-level', wrap: false })])]),
          row({ layout: { gap: 4 } }, cardTags(d, 11)),
        ]),
      ]),
    );
    const lines: string[] = [];
    if (hex.half === true) lines.push(t('攒了半级：再叠一张同名牌升到三级'));
    if (st != null && st.boost) lines.push(t('配方成了：这座建筑的产出 ×{mul}（大约白升一级）', { mul: TUNE.recipeBoost }));
    if (st != null) {
      if (acts > 0) lines.push(acts >= 4 ? t('开战前被点亮 ⚡{acts} 次（满了）', { acts }) : t('开战前被点亮 ⚡{acts} 次', { acts }));
      if (d === 'capital') lines.push(t('开战前射 {n} 道王令，点亮沿途的建筑（神格每高一阶多一道）', { n: playerTier(run) }));
      const s = st.squad >= 0 ? ev.squads[st.squad]! : null;
      if (s !== null && s.count > 0) {
        const giantUnit = s.count === 1 && (s.kind === 'sphinx' || s.kind === 'colossus' || s.kind === 'hydra');
        let line = giantUnit
          ? t('出 {n} 尊{unit}', { n: s.count, unit: unitName(s.kind) })
          : t('出 {n} 个{unit}', { n: s.count, unit: unitName(s.kind) });
        if (s.armor > 0.01) line = t('{base}，减伤 {pct}%', { base: line, pct: Math.round(s.armor * 100) });
        if (s.shield > 0.01) line = t('{base}，带 {pct}% 血的盾', { base: line, pct: Math.round(s.shield * 100) });
        lines.push(line);
      }
      if (s !== null && s.count > 0 && s.surge) lines.push(t('过载（被点到 {acts} 次以上）：这队兵的血量、伤害 +{pct}%', { acts: TUNE.surgeActs, pct: Math.round((TUNE.surge - 1) * 100) }));
      if (d === 'tomb' && (s === null || s.count === 0)) lines.push(t('还没被点到：没有胡狼守卫'));
      if (st.taken > 0) lines.push(t('被旁边的血祭坛抽走了 {n} 个兵', { n: st.taken }));
      if (st.tower >= 0) {
        const tw = ev.towers[st.tower]!;
        lines.push(
          tw.volley > 0
            ? t('开战后每 {sec} 秒往战场上射一轮；头一波多射 {volley} 支', { sec: tw.period.toFixed(1), volley: tw.volley })
            : t('开战后每 {sec} 秒往战场上射一轮', { sec: tw.period.toFixed(1) }),
        );
      }
      if (st.pyramid >= 0) lines.push(t('战中每 {sec} 秒射一道光，伤害 {dmg}', { sec: TUNE.pyramidPeriod, dmg: num(ev.pyramids[st.pyramid]!.dmg) }));
      if (st.bolt >= 0) lines.push(ev.bolts[st.bolt]!.n > 0 ? t('存了 {n} 道天雷，开战第 1 秒劈下', { n: ev.bolts[st.bolt]!.n }) : t('还没被点到：没有存雷'));
      if (d === 'calendar') lines.push(t('每 {sec} 秒让邻格再动一次，一场 {turns} 圈', { sec: TUNE.calendarPeriod, turns: TUNE.calendarTurns[hex.level - 1]! }));
      if (st.gold > 0) lines.push(t('每年 {delta} 金币', { delta: signed(st.gold) }));
      if (st.oracle > 0) lines.push(t('每年 {delta} 神谕', { delta: signed(st.oracle) }));
    }
    for (const l of lines) kids.push(T(l, 13, C.ink));
    if (st != null && st.gives !== null) kids.push(traitLine(st.gives, st.givesStrength));
    if (st != null && st.traits !== null && traitCount(st.traits) > 0) {
      kids.push(T(t('从邻格吃到：'), 12, C.inkDim));
      for (const tr of TRAITS) if (st.traits[tr] > 0) kids.push(traitLine(tr, st.traits[tr]));
    }
    if (picked && d !== 'capital') {
      const uc = upgradeCost(run, i);
      const armed = h.demolishArmed === i;
      const back = demolishRefund(run, i);
      kids.push(gap(2));
      kids.push(row({ layout: { gap: 6 } }, [
        button('btn-upgrade', hex.level >= MAX_LEVEL ? t('已满级') : t('升一级'), () => h.act('upgrade', i), { disabled: hex.level >= MAX_LEVEL || run.gold < uc, grow: 1, sub: hex.level >= MAX_LEVEL ? '—' : t('{gold} 金币 · U', { gold: uc }) }),
        ...(def.orient !== 'none' ? [button('btn-rotate', def.orient === 'link' ? t('换一座连') : t('转向'), () => h.act('rotate', i), { grow: 1, sub: 'R' })] : []),
      ]));
      // 拆除：头一次点只是问一句（按钮变红），再点一次才真拆
      if (canDemolish(run, i)) kids.push(button('btn-demolish', armed ? t('确定拆？再点一次（退 {gold} 金币）', { gold: back }) : t('拆除：退 {gold} 金币 · Del', { gold: back }), () => h.act('demolish', i), { kind: armed ? 'danger' : 'plain', h: 30, size: 12.5 }));
      kids.push(T(armed ? t('每张叠进去的牌退 {gold} 金币，这一格空出来。Esc 取消。', { gold: TUNE.demolishGold }) : t('按住拖：拖到同名同级的建筑上并成高一级的，拖到空地上搬过去，拖到别的建筑上互换。不花钱，随便试。'), 12, armed ? C.orange : C.inkDim));
    } else if (picked) {
      // 王城：只有王令的方向能动
      kids.push(gap(2));
      kids.push(button('btn-rotate', t('转王令'), () => h.act('rotate', i), { sub: 'R' }));
      kids.push(T(t('王令朝哪边射：点一下转一格，不花钱。王城不能搬、不能拆。'), 12, C.inkDim));
    } else if (d !== 'capital') kids.push(T(t('点一下选中它：升级、转向、拆除。按住拖：合并、搬走、互换（不花钱）。'), 12, C.inkDim));
    else kids.push(T(t('点一下选中它：转王令的方向。'), 12, C.inkDim));
  }
  return panel({ id: 'hexpanel', layout: { width: isSourceLanguage() ? 270 : 316, inset: { left: 16, top: 356 }, gap: 6 } }, kids);
}

function handBar(h: HudHost, run: Run): UiNode {
  const cards = run.hand.map((c, i) => {
    const def = CARD[c.type];
    const on = i === h.selectedCard;
    const color = ROLE_UI[def.role];
    const mark = helped(h, run, c.type);
    return col(
      { id: `card-${i}`, key: `card-${i}-${c.type}`, layout: { width: 156, height: 172, padding: 9, gap: 4, shrink: 0 }, look: { fill: on ? C.panelLight : C.panel, radius: 11, border: { width: on ? 2.5 : 1.5, color: on ? color : C.edge }, shadow: { blur: on ? 16 : 8, y: on ? 6 : 3, color: [0, 0, 0, 0.45] } }, states: { hover: { fill: C.panelLight } }, onTap: () => h.act('card', i) },
      [
        row({ layout: { gap: 7, align: 'center' } }, [art(h, c.type, 38), T(t(def.name), 14, C.ink, 800, { maxLines: 2, layout: { grow: 1, shrink: 1 } })]),
        row({ layout: { gap: 3 } }, cardTags(c.type, 10)),
        T(t(def.desc), 11, C.inkSoft, 400, { maxLines: mark !== null ? 4 : 5, layout: { grow: 1 } }),
        ...(mark !== null ? [T(mark.text, 10.5, mark.last ? C.brass : C.cyan, 700, { wrap: false, id: `card-recipe-${i}` })] : []),
        row({ layout: { justify: 'between' } }, [c.loot ? T((c.level ?? 1) > 1 ? t('别国 {stars}', { stars: stars(c.level ?? 1, false) }) : t('别国'), 10.5, C.brass, 700, { id: `card-loot-${i}` }) : box({}), T(`${i + 1}`, 11, C.inkDim, 700)]),
      ],
    );
  });
  const rc = redrawCost(run);
  const side = col({ layout: { gap: 6, width: 176, shrink: 0 } }, [
    row({ layout: { gap: 6 } }, [
      button('btn-redraw', t('换牌'), () => h.act('redraw'), { disabled: rc === null || run.gold < rc, grow: 1, h: 44, size: 14, sub: rc === null ? '—' : t('{gold} 金币 · X', { gold: rc }) }),
      button('btn-sell', t('卖牌'), () => h.act('sell'), { disabled: run.hand[h.selectedCard] === undefined, w: 62, h: 44, size: 14, sub: `+${TUNE.sellGold}` }),
    ]),
    button('btn-battle', t('开战'), () => h.act('battle'), { kind: 'primary', h: 60, size: 20, sub: t('空格') }),
  ]);
  return row({ id: 'hand', key: 'hand', layout: { inset: { left: 0, right: 0, bottom: 14 }, justify: 'center', align: 'end', gap: 10 } }, [...(cards.length > 0 ? cards : [box({ layout: { width: 300, height: 60, align: 'center', justify: 'center' }, look: { fill: C.panel, radius: 10, border: { width: 1, color: C.edge } } }, [T(t('手里没牌了：换牌，或者直接开战'), 13, C.inkSoft)])]), side]);
}

function previewTip(p: Preview, h: HudHost): UiNode {
  const classic = h.classicFloat;
  const base = h.ev?.power ?? 0;
  // 头一行说后果（多了哪种兵、少了哪种兵）；战力差只给三档的箭头，按住 Alt 才出精确的数
  const what = classic || p.troops.length === 0 ? [] : [T(troopsText(p.troops), 13, p.troops[0]!.d > 0 ? C.ink : C.orange, 800, { id: 'preview-what' })];
  const step = powerStep(p.dPower, base);
  const power = classic || step === 0 ? [] : [row({ layout: { justify: 'between', gap: 14, align: 'center' } }, [
    T(t('战力'), 12.5, C.inkSoft, 400, { wrap: false }),
    row({ layout: { gap: 6, align: 'center' } }, [
      ...(h.exactPower ? [] : [T(t('Alt 看数'), 10, C.inkDim, 400, { wrap: false })]),
      T(powerText(p.dPower, base, h.exactPower), 13, p.dPower >= 0 ? C.green : C.red, 800, { wrap: false, id: 'preview-power' }),
    ]),
  ])];
  const line = (k: string, v: number, color: Rgba, unit = ''): UiNode[] => (Math.round(v) === 0 ? [] : [row({ layout: { justify: 'between', gap: 14 } }, [T(k, 12.5, C.inkSoft, 400, { wrap: false }), T(signed(v, unit), 13, v >= 0 ? color : C.red, 700, { wrap: false })])]);
  const sp = p.spoil;
  const titleText =
    sp !== null
      ? sp.level > 1
        ? t('打赢缴获：{name} {stars}', { name: t(CARD[sp.type].name), stars: stars(sp.level, false) })
        : t('打赢缴获：{name}', { name: t(CARD[sp.type].name) })
      : p.drop === 'merge'
        ? t('松手：并成高一级的')
        : p.drop === 'swap'
          ? t('松手：互换位置')
          : p.drop === 'move'
            ? t('松手：搬到这里')
            : p.half
              ? t('叠上去：攒半级')
              : p.upgrade
                ? t('叠上去升一级')
                : t('放在这里');
  const kids: UiNode[] = [T(titleText, 12.5, sp !== null ? C.brass : C.ink, 700, { id: 'preview-title' }),
    ...(sp !== null ? [T(sp.replaces !== null ? t('岛满了：换掉这里的{name}最值', { name: t(CARD[sp.replaces].short) }) : t('放在这一格最值'), 11.5, C.inkSoft)] : []), ...(p.half ? [T(t('眼下不变强；再叠一张同名牌升到三级'), 11.5, C.inkSoft)] : []), ...what, ...power, ...(classic ? [...line(t('战力'), p.dPower, C.green), ...line(t('人数'), p.dUnits, C.ink)] : []), ...line(t('金币 / 年'), p.dGold, C.brass), ...line(t('神谕 / 年'), p.dOracle, C.cyan)];
  if (p.dActs !== 0) kids.push(T(t('⚡ 连锁 {delta} 次', { delta: signed(p.dActs) }), 13, p.dActs > 0 ? C.green : C.red, 800, { id: 'preview-acts' }));
  if (p.traits.length > 0) kids.push(row({ layout: { gap: 4, align: 'center' } }, [T(t('新词条'), 12, C.inkSoft), ...p.traits.map((tr) => tag(t(TRAIT_GLYPH[tr]), TRAIT_UI[tr], 11))]));
  if (p.oriented) kids.push(T(t('R 转向（先给了最好的）'), 11.5, C.inkDim));
  if (p.drop !== null && kids.length === 1) kids.push(T(t('和现在一样强'), 11.5, C.inkSoft, 400, { id: 'preview-same' }));
  p.recipes.forEach((r, k) => kids.push(T(recipeText(r), 12.5, r.lost ? C.red : r.done ? C.brass : C.cyan, 800, { id: `preview-recipe-${k}` })));
  return col({ id: 'preview', key: 'preview', layout: { width: sp !== null ? 196 : 172, inset: { left: Math.round(p.x + 40), top: Math.round(p.y - 70) }, padding: 9, gap: 3 }, look: { fill: [0.07, 0.06, 0.04, 0.94], radius: 9, border: { width: 1.5, color: sp !== null ? C.brass : p.dActs > 0 ? C.green : C.edgeBright } } }, kids);
}

/** 岛上每座建筑头顶的一排小牌子 */
function chipRow(c: Chip): UiNode {
  const kids: UiNode[] = [];
  const chip = (s: string, color: Rgba, strong: boolean, id?: string): UiNode =>
    box({ ...(id !== undefined ? { id } : {}), layout: { padding: [1, 5], shrink: 0 }, look: { fill: strong ? [color[0], color[1], color[2], 0.95] : [0.05, 0.04, 0.03, 0.82], radius: 5, border: { width: 1, color } } }, [T(s, 11.5, strong ? C.brassInk : color, 800, { wrap: false })]);
  if (c.stack) kids.push(chip(c.stackHalf ? t('⬆ 攒半级') : t('⬆ 升级'), C.brass, true, `stack-${c.hex}`));
  if (c.half) kids.push(chip('★★◐', C.brass, false, `half-${c.hex}`));
  if (c.acts > 0) kids.push(chip(c.acts >= 4 ? t('⚡×{acts} 满', { acts: c.acts }) : `⚡×${c.acts}`, c.changed ? C.green : C.brass, c.changed, `acts-${c.hex}`));
  for (const tr of c.traits) kids.push(chip(t(TRAIT_GLYPH[tr]), TRAIT_UI[tr], false));
  if (c.spoil) kids.push(chip(t('⚑ 缴获放这'), C.brass, false, `spoil-at-${c.hex}`));
  const line = row({ layout: { justify: 'center', gap: 2 } }, kids);
  if (c.recipes.length === 0) return row({ key: `chip-${c.hex}`, layout: { inset: { left: Math.round(c.x - 60), top: Math.round(c.y - 9) }, width: 120, justify: 'center', gap: 2 } }, kids);
  // 配方的牌子单独一行，压在那排小牌子上面
  const badges = c.recipes.map((r, k) => chip(recipeText(r), r.done ? C.brass : C.cyan, r.done, `recipe-${c.hex}-${k}`));
  return col({ key: `chip-${c.hex}`, layout: { inset: { left: Math.round(c.x - 90), top: Math.round(c.y - 9 - 19 * badges.length) }, width: 180, align: 'center', gap: 2 } }, [...badges, line]);
}

function build(h: HudHost, run: Run, ev: Eval): UiNode[] {
  const kids: UiNode[] = [];
  if (!h.scouting) for (const c of h.chips) if (c.stack || c.half || c.acts > 0 || c.traits.length > 0 || c.spoil || c.recipes.length > 0) kids.push(chipRow(c));
  kids.push(ledger(h, run, ev), rivalPanel(h, run, ev));
  const hp = h.scouting ? null : hexPanel(h, run, ev);
  if (hp !== null) kids.push(hp);
  if (h.scouting) kids.push(col({ key: 'scout-note', layout: { inset: { left: 0, right: 0, bottom: 30 }, align: 'center' } }, [box({ layout: { padding: [10, 18] }, look: { fill: C.panel, radius: 10, border: { width: 1.5, color: C.edgeBright } } }, [T(t('这是{empire}的城。它和你用的是同一套规矩，每年都在长。点「回自己的岛」继续建造。', { empire: t(EMPIRE[run.rivals[run.target]!.empire].short) }), 14, C.ink)])]));
  else kids.push(handBar(h, run));
  if (h.preview !== null && !h.scouting) kids.push(previewTip(h.preview, h));
  return kids;
}

// ───────────────────────── 仪式、开战 ─────────────────────────

function ritualHud(h: HudHost): UiNode[] {
  const r = h.ritual;
  const kids: UiNode[] = [];
  for (const c of h.chips) if (c.acts > 0) kids.push(chipRow(c));
  kids.push(...bannerNodes(h.banners, (n) => h.hasIcon(n)));
  // 出营列阵的时候只留一小块写着这是第几拍（连锁点亮了几次那个大数收起来，别挡着远处对手的阵）
  if (h.mustering) {
    kids.push(col({ key: 'ritual', layout: { inset: { left: 0, right: 0, top: 18 }, align: 'center' } }, [
      panel({ id: 'ritual', layout: { padding: [6, 20], gap: 0, align: 'center' } }, [T(h.musterBeat === 1 ? t('出营') : h.musterBeat === 2 ? t('推进') : t('两军列阵'), 15, C.brass, 700, { id: 'ritual-title', wrap: false })]),
    ]));
    return kids;
  }
  kids.push(col({ key: 'ritual', layout: { inset: { left: 0, right: 0, top: 26 }, align: 'center' } }, [
    panel({ id: 'ritual', layout: { padding: [10, 26], gap: 2, align: 'center' } }, [
      T(h.musterBeat === 1 ? t('出营') : h.musterBeat === 2 ? t('推进') : h.musterBeat === 3 ? t('两军列阵') : t('战前连锁'), 14, h.mustering ? C.brass : C.inkSoft, 700, { id: 'ritual-title' }),
      T(r === null || r.total === 0 ? t('岛上还没有连锁') : `⚡ × ${r.shown}`, 34, r !== null && r.total > 0 ? C.brass : C.inkSoft, 800, { id: 'ritual-count', wrap: false }),
    ]),
  ]));
  return kids;
}

function battleHud(h: HudHost, run: Run, b: Battle): UiNode[] {
  const rv = run.rivals[run.target]!;
  const flags = h.screen === 'battle' ? bannerNodes(h.banners, (n) => h.hasIcon(n)) : [];
  const st = b.sides[0];
  const ready = st.miracle >= 100;
  const def = EMPIRE[run.empire];
  const top = col({ id: 'tug', key: 'tug', layout: { inset: { left: 0, right: 0, top: 14 }, align: 'center' } }, [
    panel({ layout: { width: 760, padding: [10, 14], gap: 6 } }, [
      row({ layout: { justify: 'between', align: 'center' } }, [
        row({ layout: { gap: 6, align: 'center' } }, [T(EMP_ICON[run.empire], 15, EMP_UI[run.empire], 800), T(t('己方 {n} 人', { n: h.alive[0] }), 14, C.ink, 700, { id: 'alive-0', wrap: false })]),
        T(t('开战 {sec} 秒', { sec: Math.floor(h.battleSeconds) }), 12.5, C.inkSoft, 400, { wrap: false }),
        row({ layout: { gap: 6, align: 'center' } }, [T(t('{empire} {n} 人', { empire: t(EMPIRE[rv.empire].short), n: h.alive[1] }), 14, C.ink, 700, { id: 'alive-1', wrap: false }), T(EMP_ICON[rv.empire], 15, EMP_UI[rv.empire], 800)]),
      ]),
      bar(h.cells.share, { fill: EMP_UI[run.empire], back: [EMP_UI[rv.empire][0] * 0.7, EMP_UI[rv.empire][1] * 0.7, EMP_UI[rv.empire][2] * 0.7, 1], radius: 5, layout: { height: 12 } }),
      row({ layout: { justify: 'end', gap: 8, align: 'center' } }, [T(t('对手的神迹「{miracle}」', { miracle: t(EMPIRE[rv.empire].miracle) }), 11.5, C.inkDim, 400, { wrap: false }), bar(h.cells.foeMiracle, { fill: C.red, back: [0, 0, 0, 0.5], radius: 3, layout: { width: 120, height: 5 } })]),
    ]),
  ]);
  const miracleBtn = col(
    { id: 'btn-miracle', key: 'btn-miracle', layout: { width: isSourceLanguage() ? 330 : 410, height: 66, padding: [8, 14], gap: 4, justify: 'center', shrink: 0 }, look: { fill: ready ? C.brass : C.button, radius: 10, border: { width: 2, color: ready ? [1, 0.9, 0.5, 1] : C.edgeBright } }, states: { hover: { fill: ready ? [1, 0.74, 0.22, 1] : C.buttonHover } }, onTap: () => h.act('miracle') },
    [
      row({ layout: { justify: 'between' } }, [T(t('神迹：{miracle}', { miracle: t(def.miracle) }), 15, ready ? C.brassInk : C.ink, 800, { wrap: false }), T(ready ? (def.aimed ? t('点战场 / 空格') : t('空格')) : t('充能中'), 11.5, ready ? C.brassInk : C.inkSoft, 400, { wrap: false })]),
      bar(h.cells.miracle, { fill: ready ? C.brassInk : C.brass, back: [0, 0, 0, 0.45], radius: 4, layout: { height: 8 } }),
      T(t(def.miracleTip), 10.5, ready ? C.brassInk : C.inkDim, 400, { wrap: false }),
    ],
  );
  const bottom = row({ id: 'battlebar', key: 'battlebar', layout: { inset: { left: 0, right: 0, bottom: 16 }, justify: 'center', align: 'center', gap: 10 } }, [
    miracleBtn,
    ...(st.bountyCap > 0 ? [panel({ layout: { padding: [6, 12], gap: 2, align: 'center', width: 124, height: 66, justify: 'center' } }, [T(t('击杀进账'), 11, C.inkSoft, 400, { wrap: false }), T(t('+{gold} 金币', { gold: num(st.bounty) }), 14, C.brass, 700, { id: 'battle-bounty', wrap: false })])] : []),
    button('btn-speed', `${h.speed}×`, () => h.act('speed'), { w: 70, h: 66, sub: 'F' }),
  ]);
  return [...flags, top, bottom];
}

// ───────────────────────── 盖在上面的 ─────────────────────────

function reportPanel(h: HudHost, run: Run, r: Report): UiNode {
  const rv = run.rivals[r.rival]!;
  // 战果分级：只看打完那一刻赢的一方还剩多少血；墙和心照旧，变的是战利品和抚恤
  const note =
    r.grade === 'crush'
      ? TUNE.crushSpoil === 'pick'
        ? t('大胜（己方还剩 {pct} 以上的血）：{empire}的四张专属牌随你挑一张。', { pct: pctOf(TUNE.gradeCrush), empire: t(EMPIRE[rv.empire].short) })
        : TUNE.crushSpoil === 'extra'
          ? t('大胜（己方还剩 {pct} 以上的血）：战利品多一张它的专属牌可选。', { pct: pctOf(TUNE.gradeCrush) })
          : t('大胜（己方还剩 {pct} 以上的血）：缴获的那张牌高一级。', { pct: pctOf(TUNE.gradeCrush) })
      : r.grade === 'narrow'
        ? t('险胜（己方只剩 {pct} 以下的血）：战利品照常。', { pct: pctOf(TUNE.gradeNarrow) })
        : r.grade === 'near'
          ? t('惜败（对手只剩 {pct} 以下的血）：抚恤多 {bonus}%。', { pct: pctOf(TUNE.gradeNear), bonus: Math.round((TUNE.nearLossGold - 1) * 100) })
          : null;
  // 兵力的账：和开战前界面上的战力是同一把尺。建筑的火力（箭楼、光束、天雷……）不会倒，所以前后只比"兵"这一块；
  // 这里给的是绝对数，百分比只留战果分级用的那一个（剩下的血量）。
  const pw = r.power;
  const powerRows: UiNode[] = pw === undefined ? [] : [
    gap(2),
    kv(t('己方的兵（战力）'), t('战前 {before} → 还剩 {after}', { before: num(pw.troops[0]), after: num(pw.left[0]) }), r.won ? C.green : C.inkSoft, 'report-power-0'),
    kv(t('对手的兵（战力）'), t('战前 {before} → 还剩 {after}', { before: num(pw.troops[1]), after: num(pw.left[1]) }), r.won ? C.inkSoft : C.red, 'report-power-1'),
    T(t('战前的战力：己方 {myTotal} = 兵 {myTroops} ＋ 建筑的火力 {myFire}；对手 {foeTotal} = 兵 {foeTroops} ＋ 建筑的火力 {foeFire}。建筑不会倒，不算在"还剩"里。', { myTotal: num(pw.troops[0] + pw.fire[0]), myTroops: num(pw.troops[0]), myFire: num(pw.fire[0]), foeTotal: num(pw.troops[1] + pw.fire[1]), foeTroops: num(pw.troops[1]), foeFire: num(pw.fire[1]) }), 11.5, C.inkDim, 400, { id: 'report-split' }),
    ...(!r.won && pw.left[1] > 0 ? [T(t('对手还剩 {left}，相当于你战前兵力的 {pct}。', { left: num(pw.left[1]), pct: pctOf(pw.left[1] / Math.max(1, pw.troops[0])) }), 13, C.orange, 700, { id: 'report-need' })] : []),
  ];
  const sq = r.squads ?? [];
  const squadRows: UiNode[] = sq.length === 0 ? [] : [
    gap(2),
    T(t('出兵最多的几路（人数按真的算，含战中的援军）'), 12, C.inkSoft),
    ...sq.map((q, i) => row({ key: `report-squad-${i}`, layout: { justify: 'between', gap: 10, align: 'center' } }, [
      row({ layout: { gap: 6, align: 'center' } }, [...(q.card !== null ? [art(h, q.card, 20)] : []), T(`${q.card !== null ? t(CARD[q.card].short) : '—'} · ${unitName(q.kind)}`, 13, C.ink, 700, { wrap: false })]),
      T(t('出 {sent} · 剩 {left} · 打掉 {kills}', { sent: num(q.sent), left: num(q.left), kills: num(q.kills) }), 13, q.left > 0 ? C.ink : C.inkSoft, 700, { wrap: false, id: `report-squad-${i}` }),
    ])),
  ];
  return shade('report', panel({ id: 'report', layout: { width: 500, padding: 22, gap: 8 } }, [
    row({ layout: { gap: 10, align: 'center' } }, [
      T(r.won && r.conquered ? t('征服了{empire}', { empire: t(EMPIRE[rv.empire].short) }) : gradeName(r.grade), 30, r.won ? C.brass : C.red, 800, { id: 'report-title', wrap: false }),
      ...(r.won && r.conquered ? [tag(gradeName(r.grade), C.brass, 14)] : []),
    ]),
    T(r.won ? t('{city}的墙塌了一道，还剩 {walls} 道。', { city: t(EMPIRE[rv.empire].city), walls: Math.max(0, rv.walls) }) : t('战线失守，丢了一颗心。对手原地庆功：这一年它们不长，你照常收成、发牌。'), 14, C.inkSoft),
    ...(note !== null ? [T(note, 14, r.won ? C.brass : C.orange, 700, { id: 'report-grade' })] : []),
    kv(t('战场上还站着'), t('己方 {my} 人 · 对手 {foe} 人', { my: r.standing[0], foe: r.standing[1] }), C.ink, 'report-standing'),
    kv(r.won ? t('己方剩下的血量') : t('对手剩下的血量'), pctOf(r.left), r.grade === 'crush' ? C.green : r.grade === 'win' ? C.ink : r.grade === 'narrow' || r.grade === 'near' ? C.orange : C.red, 'report-left'),
    ...powerRows,
    ...squadRows,
    ...(r.ascended > 0 ? [T(t('全国飞升：{tier}！所有的兵、箭、光束都上了一个台阶。', { tier: t(TIER_NAME[r.ascended - 1]!) }), 15, C.brass, 800, { id: 'report-ascend' })] : []),
    gap(2),
    kv(t('这一年的金币'), signed(r.gold), C.brass),
    ...(r.bounty > 0 ? [kv(t('其中商栈的击杀进账'), signed(r.bounty), C.inkSoft)] : []),
    kv(t('这一年的神谕'), signed(r.oracle), C.cyan),
    kv(t('这一仗打了'), t('{sec} 秒', { sec: r.seconds.toFixed(0) })),
    kv(t('战果'), t('{wins} / {need} 胜　{hearts}', { wins: run.wins, need: WINS_NEEDED, hearts: hearts(run.hearts) }), C.ink),
    gap(4),
    row({ layout: { justify: 'end' } }, [button('btn-next', t('继续'), () => h.act('next'), { kind: 'primary', w: 150, sub: t('回车') })]),
  ]));
}

function lootPanel(h: HudHost, run: Run): UiNode {
  const list = run.loot ?? [];
  // 大胜的时候有六张可挑：牌窄一点，一排放得下
  const wide = list.length > 4;
  const opening = isOpening(run);
  const crush = !opening && run.last?.grade === 'crush' && list.filter((c) => c.loot).length > 1;
  const cards = list.map((c, i) => {
    const def = CARD[c.type];
    const mark = helped(h, run, c.type);
    const lootLabel = (c.level ?? 1) > 1
      ? (crush && i === 0
          ? t('预告的那张 {stars} · 放下就是 {level} 级', { stars: stars(c.level ?? 1, false), level: c.level! })
          : t('缴获 {stars} · 放下就是 {level} 级', { stars: stars(c.level ?? 1, false), level: c.level! }))
      : (crush && i === 0 ? t('预告的那张') : t('缴获'));
    return col(
      { id: `loot-${i}`, key: `loot-${i}`, layout: { width: wide ? 196 : 220, padding: wide ? 11 : 14, gap: 8 }, look: { fill: C.panelLight, radius: 12, border: { width: 2, color: c.loot ? C.brass : C.edgeBright } }, states: { hover: { fill: [0.22, 0.18, 0.12, 1] } }, onTap: () => h.act('loot', i) },
      [
        row({ layout: { gap: 8, align: 'center' } }, [art(h, c.type, wide ? 46 : 56), col({ layout: { gap: 3, shrink: 1 } }, [T(t(def.name), wide ? 14.5 : 16, C.ink, 800, { maxLines: 2 }), row({ layout: { gap: 4 } }, cardTags(c.type, wide ? 10 : 11))])]),
        T(t(def.desc), wide ? 12 : 12.5, C.inkSoft, 400, { layout: { height: wide ? 104 : 92 } }),
        mark !== null ? T(mark.text, 11.5, mark.last ? C.brass : C.cyan, 700, { wrap: false, id: `loot-recipe-${i}` }) : box({ layout: { height: 14 } }),
        row({ layout: { justify: 'between' } }, [c.loot ? T(lootLabel, 11, C.brass, 700, { id: `loot-level-${i}` }) : box({}), T(`${i + 1}`, 11, C.inkDim, 700)]),
      ],
    );
  });
  const count = [t('零'), t('一'), t('二'), t('三'), t('四'), t('五'), t('六')][list.length] ?? String(list.length);
  return shade('loot', panel({ id: 'loot', layout: { padding: 22, gap: 12 } }, [
    T(opening ? t('开局：三选一') : crush ? t('大胜的战利品：{count}选一', { count }) : t('战利品：{count}选一', { count }), 24, C.brass, 800, { id: 'loot-title' }),
    T(opening ? t('手里已经有一张农庄和两张本国的专属牌；第四张从这三张里挑。头一张总是星象祭坛——神谕攒得越多，所有的兵越强。')
      : crush ? t('大胜：败者的专属牌随你挑（头一张是年初预告的那张）。只有打赢它才拿得到，放到你的岛上照样生效。牌进手里，下一年放。')
      : t('头一张是年初预告的那张败者的专属牌——只有打赢它才拿得到，放到你的岛上照样生效。牌进手里，下一年放。'), 13.5, C.inkSoft),
    row({ layout: { gap: wide ? 9 : 12 } }, cards),
    row({ layout: { justify: 'end' } }, [button('btn-cash', t('都不要，折成 {gold} 金币', { gold: TUNE.lootCash }), () => h.act('loot', -1), { w: 220 })]),
  ]));
}

function endPanel(h: HudHost, run: Run): UiNode {
  const won = run.phase === 'won';
  return shade('end', panel({ id: 'end', layout: { width: 520, padding: 26, gap: 10 } }, [
    T(won ? t('天下一统') : t('亡国'), 38, won ? C.brass : C.red, 800, { id: 'end-title' }),
    T(won ? t('{empire}的旗插上了三座城，用了 {year} 年，输过 {losses} 场。', { empire: t(EMPIRE[run.empire].name), year: run.year, losses: run.losses }) : t('撑到第 {year} 年，打下 {wins} 场。', { year: run.year, wins: run.wins }), 15, C.ink),
    ...(won && run.diff < DIFFICULTY.length - 1 && h.meta.unlocked === run.diff + 1 ? [T(t('解锁了下一档难度：「{diff}」', { diff: t(DIFFICULTY[run.diff + 1]!.name) }), 15, C.green, 700, { id: 'end-unlock' })] : []),
    kv(t('难度'), t(DIFFICULTY[run.diff]!.name)),
    kv(t('神格'), t(TIER_NAME[playerTier(run) - 1]!)),
    kv(t('最后的军队'), h.ev !== null ? t('{units} 人 · 战力 {power}', { units: num(h.ev.units), power: num(h.ev.power) }) : '—'),
    gap(6),
    row({ layout: { justify: 'end' } }, [button('btn-again', t('回标题'), () => h.act('again'), { kind: 'primary', w: 160, sub: t('回车') })]),
  ]));
}

/** 配方册：每一套要哪几样、怎么摆、现在凑到哪了 */
function bookPanel(h: HudHost, run: Run): UiNode {
  const rows = RECIPES.map((r) => {
    const st = h.recipes.find((x) => x.key === r.key);
    const missing = [...(st?.missing ?? r.parts)];
    const have = st?.have ?? 0;
    const status: [string, Rgba] = st === undefined || have === 0 ? [t('没开头'), C.inkDim] : st.done ? [t('成了'), C.brass] : have >= r.parts.length ? [t('没摆对'), C.orange] : [`${have}/${r.parts.length}`, C.cyan];
    // 每一样：岛上有的亮着，缺的暗着（从 missing 里一样一样对掉）
    const parts = r.parts.map((p, k) => {
      const at = missing.findIndex((m) => m === p);
      const lack = at >= 0 && !(st?.done ?? false);
      if (at >= 0) missing.splice(at, 1);
      const own = p !== 'foreign' && !fitsPart(p, 'foreign', run.empire);
      const color: Rgba = lack ? C.inkDim : own ? C.ink : C.brass;
      const partText = lack
        ? (own || p === 'foreign' ? t('缺 {part}', { part: PART_NAME(p) }) : t('缺 {part}（别国）', { part: PART_NAME(p) }))
        : (own || p === 'foreign' ? PART_NAME(p) : t('{part}（别国）', { part: PART_NAME(p) }));
      return box({ key: `part-${k}`, layout: { padding: [2, 7], shrink: 0 }, look: { fill: lack ? [0, 0, 0, 0.25] : [color[0], color[1], color[2], 0.16], radius: 6, border: { width: 1, color } } }, [T(partText, 12, color, 700, { wrap: false })]);
    });
    return col({ id: `book-${r.key}`, key: `book-${r.key}`, layout: { padding: [7, 10], gap: 4 }, look: { fill: st?.done === true ? [0.2, 0.16, 0.06, 0.9] : [0, 0, 0, 0.2], radius: 9, border: { width: 1, color: st?.done === true ? C.brass : C.edge } } }, [
      row({ layout: { gap: 8, align: 'center' } }, [T(t(r.name), 15.5, st?.done === true ? C.brass : C.ink, 800, { wrap: false, layout: { width: isSourceLanguage() ? 104 : 156, shrink: 0 } }), tag(status[0], status[1], 11.5), ...parts, box({ layout: { grow: 1 } }), T(t(r.how), 12.5, C.inkSoft, 400, { wrap: false })]),
      T(t(r.tip), 12, st?.done === true ? C.inkSoft : C.inkDim),
    ]);
  });
  return shade('book', panel({ id: 'book', layout: { width: isSourceLanguage() ? 900 : 1060, gap: 6, padding: 20 } }, [
    row({ layout: { justify: 'between', align: 'center', ...(isSourceLanguage() ? {} : { gap: 16 }) } }, [T(t('配方册'), 22, C.brass, 800, isSourceLanguage() ? {} : { wrap: false, layout: { shrink: 0 } }), T(t('摆对了有奖励：配方的主角那座建筑产出 ×{mul}（大约白升一级）。金色的是别国的牌——打赢它的主人才拿得到。', { mul: TUNE.recipeBoost }), 12.5, C.inkSoft)]),
    ...rows,
    row({ layout: { justify: 'end' } }, [button('btn-book-close', t('合上'), () => h.act('book'), { kind: 'primary', w: 130, h: 40, sub: 'B / Esc' })]),
  ]));
}

function helpPanel(h: HudHost): UiNode {
  const line = (a: string, b: string, color: Rgba = C.brass): UiNode => row({ layout: { gap: 12 } }, [T(a, 14, color, 700, { layout: { width: 92, shrink: 0 } }), T(b, 13.5, C.ink, 400, { layout: { grow: 1, shrink: 1 } })]);
  return shade('help', panel({ id: 'help', layout: { width: 860, gap: 8, padding: 22 } }, [
    T(t('怎么玩'), 22, C.brass, 800),
    line(t('一年'), t('摆牌 → 选一个对手 → 开战。点下开战，岛上的建筑先一波一波点亮（战前连锁），然后军队才出发。打完两边都长一年。')),
    line(t('起点'), t('农庄向周围六格各发一道脉冲；金字塔朝正前方射一道光；血祭坛向周围发一道血色脉冲；王城朝一个方向射一道王令（选中王城按 R 转，神格每高一阶多一道）。'), ROLE_UI.starter),
    line(t('传导'), t('方尖碑把收到的光朝前方三个方向折出去；两座烽火台在一条直线上连成长城，墙上一座被点到整排都亮；星环塔传给隔两格的那一座；祭坛让脉冲沿原方向穿过去，点亮身后的第一座建筑。王城不挡光，长城可以拿它当一头。'), ROLE_UI.conduit),
    line(t('军阵'), t('校场、兵营、箭楼、巨像工坊这些每被点一次就更强一截（多出兵、多一层甲、多一道雷……）。一座建筑一次最多被点 4 次；被点到 {acts} 次以上的出兵建筑“过载”，兵的血量、伤害再加两成。', { acts: TUNE.surgeActs }), ROLE_UI.finisher),
    line(t('异变'), t('铸坊、金字塔、陵墓、火山炉、雷神殿给邻格的兵加词条：重甲、日炎、绷带复生、锯刃血爆、连锁闪电。别国的牌放到你的岛上照样生效。'), ROLE_UI.mutator),
    line(t('看哪里'), t('选一张牌指着一格：建筑头顶的 ⚡×N 就是放下去之后各自被点几次，绿的是变多了的；头顶冒 ⬆ 的是能叠上去升级的同名建筑。')),
    line(t('配方'), t('几套有名字的组合（按 B 翻配方册），都要用到别国的牌。岛上凑了两样就挂牌子（◇ 不死豹神 2/3），摆对了变成 ◆ 成了：主角那座建筑的产出 ×{mul}。手里、战利品里能补上缺口的牌也标着。', { mul: TUNE.recipeBoost })),
    line(t('缴获'), t('右上每个对手今年掉哪张专属牌，年初就写在那一行；鼠标指上去，岛上直接演给你看那张牌放哪一格、多点亮几次。选打谁就是选拿哪张牌。')),
    line(t('金币'), t('换牌（不限次数：头一次 {first}，之后每次 ×{grow}，过年归零）、扩地、把建筑升一级。岛摆满了：选中一座建筑拆掉它（每张叠进去的牌退 {refund} 金币），腾出格子放别的。', { first: redrawPrice(0), grow: TUNE.redrawGrow, refund: TUNE.demolishGold })),
    line(t('升级'), t('每座最高三级，三级一共要四张牌：叠一张同名牌到二级；二级上再叠一张先攒半级（★★◐），第二张才到三级。两座同名同级的拖到一起也升一级。这些都不花钱。')),
    line(t('神谕'), t('祭坛和王城每年出神谕。神谕每多一点，所有的兵和支援都强一点（左上角的“神恩”）：攒到 {t1} 是 +{p1}%、全国飞升到「{n1}」，攒到 {t2} 是 +{p2}%、到「{n2}」。飞升那一下王城多射一道王令。', { t1: TUNE.tierAt[0], p1: Math.round((TUNE.tierStat[1] - 1) * 100), n1: t(TIER_NAME[1]!), t2: TUNE.tierAt[1], p2: Math.round((TUNE.tierStat[2] - 1) * 100), n2: t(TIER_NAME[2]!) })),
    line(t('输赢'), t('每个对手 {walls} 道墙，赢一场拆一道；十二场全胜就统一。输一场丢一颗心（共 {hearts} 颗），但那一年对手不长。赢得漂亮（大胜：己方还剩 {crush} 以上的血）战利品更好；惜败的抚恤多一截。没被你打的两个对手每年互相打一场，输的少长一张牌。', { walls: TUNE.walls, hearts: TUNE.hearts, crush: pctOf(TUNE.gradeCrush) })),
    line(t('操作'), t('1–6 选牌，点格子放下（有朝向的牌放之前按 R 转）；点建筑选中：U 升级、R 转向、Del 拆除（点两次）；按住建筑拖：合并 / 搬到空地 / 和别的建筑互换（不花钱，拖着的时候就看得到结果）；X 换牌；B 配方册；空格开战、放神迹；F 倍速；右键 / Esc 取消；M 静音。')),
    row({ layout: { justify: 'end' } }, [button('btn-close', t('明白了'), () => h.act('help'), { kind: 'primary', w: 130, sub: 'Esc' })]),
  ]));
}

export function buildHud(h: HudHost): UiNode {
  const kids: UiNode[] = [];
  const run = h.run, ev = h.ev;
  if (h.screen === 'title') kids.push(...title(h));
  else if (run !== null && ev !== null) {
    if (h.screen === 'build' || h.screen === 'loot') kids.push(...build(h, run, ev));
    if (h.screen === 'ritual') kids.push(...ritualHud(h));
    if ((h.screen === 'battle' || h.screen === 'report') && h.battle !== null) kids.push(...battleHud(h, run, h.battle));
    if (h.screen === 'report' && h.report !== null) kids.push(reportPanel(h, run, h.report));
    if (h.screen === 'loot') kids.push(lootPanel(h, run));
    if (h.screen === 'end') kids.push(endPanel(h, run));
  }
  if (h.toast !== null) kids.push(col({ key: 'toast', layout: { inset: { left: 300, right: 340, top: h.screen === 'battle' ? 112 : h.screen === 'ritual' ? 120 : 20 }, align: 'center' } }, [box({ id: 'toast', layout: { padding: [8, 18] }, look: { fill: [0, 0, 0, 0.75], radius: 10, border: { width: 1.5, color: h.toast.color } } }, [T(h.toast.text, 15.5, h.toast.color, 700, { align: 'center' })])]));
  if (h.book && run !== null) kids.push(bookPanel(h, run));
  if (h.help) kids.push(helpPanel(h));
  return box({ layout: { width: '100%', height: '100%' } }, kids);
}

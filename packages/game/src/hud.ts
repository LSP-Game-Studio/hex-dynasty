// 界面：@dream/ui 搭、显卡画（整页没有 DOM 元素）。这里只把 Game 的状态变成一棵界面树；点了什么都交回 Game.act。
//   标题    选帝国、选难度、开始 / 继续
//   建造    左上：这一局的账；右上：三个对手（点一下定下要打谁，"侦察"去看它的城）；
//           左中：指着的 / 选中的那一格（地形、建筑、它出什么、吃到什么词条、升级 / 转向 / 扩地）；
//           下：手牌和"换牌 / 卖牌 / 开战"；岛上每座建筑头顶一排小牌子：⚡几次、吃到的词条；
//           试放一张牌时，那一格旁边浮着"放这里会怎样"，能叠上去升级的建筑头顶一个 ⬆
//   仪式    中上：连锁点亮了几次
//   开战    上：两军血量的拔河条；下：神迹、倍速
//   盖在上面的：战报、战利品、结局、帮助
// 每帧在变的数（血量条、充能）是 Cell：改了只改实例行，不对账、不布局。
import { bar, box, col, image, row, text } from '@dream/ui';
import type { Cell, Layout, Look, Rgba, UiNode } from '@dream/ui';
import {
  CARD, DIFFICULTY, EMPIRE, EMPIRES, MAX_LEVEL, ROLE_NAME, TERRAIN, TIER_NAME, TRAIT, TRAITS, TUNE, WINS_NEEDED, arcOf, canDemolish, demolishRefund, expandCost, isOpening, playerTier, rankOf, redrawCost, redrawPrice, rivalTier, tierMul, traitCount, upgradeCost,
} from '@hex/kernel';
import type { Battle, CardType, Empire, Eval, Meta, Report, Run, Trait, UnitKind } from '@hex/kernel';
import { C, CARD_ICON, EMP_ICON, EMP_UI, ROLE_UI, TERRAIN_UI, TRAIT_GLYPH, TRAIT_UI, font, num } from './theme';

export type Screen = 'title' | 'build' | 'ritual' | 'battle' | 'report' | 'loot' | 'end';

export interface HudCells {
  /** 己方血量占比 0–1 */
  share: Cell<number>;
  miracle: Cell<number>;
  foeMiracle: Cell<number>;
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
  /** 不是试放手里的牌，是拖着岛上的一座建筑：松手会并、搬过去、还是互换 */
  drop: 'merge' | 'move' | 'swap' | null;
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
  /** 连锁演完了，兵正从兵营里出来往阵位上跑 */
  mustering: boolean;
  chips: Chip[];
  /** 仪式演到哪了：一共几次、已经点亮几次 */
  ritual: { total: number; shown: number; waves: number } | null;
  toast: { text: string; color: Rgba } | null;
  cells: HudCells;
  titleEmpire: Empire;
  titleDiff: number;
  speed: number;
  /** 战场上两边还活着几个 */
  alive: [number, number];
  battleSeconds: number;
  /** 有没有这张图（生成的卡面）；没有就只写字 */
  hasIcon(name: string): boolean;
  act(name: string, arg?: number | string): void;
}

export const UNIT_NAME: Readonly<Record<UnitKind, string>> = { guard: '近卫', line: '步兵', terracotta: '兵马俑', jaguar: '豹武士', hoplite: '重盾兵', anubis: '胡狼守卫', sphinx: '狮身战车', serpent: '羽蛇', colossus: '青铜巨像', hydra: '九头蛇' };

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
  const out = [tag(def.tag, ROLE_UI[def.role], size)];
  if (def.empire !== null) out.push(tag(EMPIRE[def.empire].short, EMP_UI[def.empire], size));
  return out;
}
const signed = (v: number, unit = ''): string => `${v >= 0 ? '+' : '−'}${num(Math.abs(v))}${unit}`;
const hearts = (n: number): string => '♥'.repeat(Math.max(0, n)) + '♡'.repeat(Math.max(0, TUNE.hearts - n));
/** 等级的星：攒着半级的二级建筑第三颗星是半颗 */
const stars = (n: number, half = false): string => '★'.repeat(n) + (half && n < MAX_LEVEL ? '◐' + '☆'.repeat(MAX_LEVEL - n - 1) : '☆'.repeat(MAX_LEVEL - n));

// ───────────────────────── 标题 ─────────────────────────

function title(h: HudHost): UiNode[] {
  const m = h.meta;
  const emps = EMPIRES.map((e) => {
    const def = EMPIRE[e];
    const on = e === h.titleEmpire;
    return col(
      { id: `emp-${e}`, key: `emp-${e}`, layout: { width: 286, padding: 14, gap: 6 }, look: { fill: on ? C.panelLight : C.panel, radius: 12, border: { width: on ? 2.5 : 1.5, color: on ? EMP_UI[e] : C.edge } }, states: { hover: { fill: C.panelLight } }, onTap: () => h.act('empire', e) },
      [
        row({ layout: { gap: 8, align: 'center' } }, [T(EMP_ICON[e], 22, EMP_UI[e], 800), T(def.short, 19, C.ink, 800, { wrap: false }), T(def.name, 12.5, C.inkSoft, 400, { wrap: false }), ...(m.best[e] >= 0 ? [tag(`胜过「${DIFFICULTY[m.best[e]]!.name}」`, C.green, 11)] : [])]),
        T(def.desc, 13, C.inkSoft, 400, { layout: { height: 62 } }),
        T(`神迹「${def.miracle}」：${def.miracleTip}`, 12, C.inkDim, 400, { layout: { height: 50 } }),
        T(`开局手里：农庄、${CARD[def.hand[0]].short}、${CARD[def.hand[1]].short}`, 12, EMP_UI[e]),
      ],
    );
  });
  const diffs = DIFFICULTY.map((t, i) => button(`diff-${i}`, t.name, () => h.act('diff', i), { kind: i === h.titleDiff ? 'primary' : 'plain', disabled: i > m.unlocked, w: 104, h: 40, ...(i > m.unlocked ? { sub: '未解锁' } : {}) }));
  return [
    box({ key: 'title-shade', layout: { inset: { left: 0, top: 0, right: 0, bottom: 0 } }, look: { fill: [0.02, 0.03, 0.05, 0.62] } }),
    col({ key: 'title', layout: { inset: { left: 0, right: 0, top: 44 }, align: 'center', gap: 13 } }, [
      T('六边王朝', 54, C.brass, 800, { id: 'title-name' }),
      T('把一座六边形的岛摆成一串多米诺：开战前一波一波点亮，再看它拉出来的神国军队撞上对面的城', 16, C.ink),
      gap(4),
      row({ layout: { gap: 12, justify: 'center' } }, emps),
      gap(2),
      row({ layout: { gap: 8, align: 'center', justify: 'center' } }, [T('难度', 14, C.inkSoft), ...diffs]),
      box({ key: 'title-rules', layout: { padding: [7, 16] }, look: { fill: [0.07, 0.06, 0.04, 0.82], radius: 9 } }, [T(`${DIFFICULTY[h.titleDiff]!.name}：${DIFFICULTY[h.titleDiff]!.tip}。三个对手各有 ${TUNE.walls} 道墙，一年打一仗：十二场全胜就统一，输三场亡国。`, 13.5, C.ink)]),
      gap(2),
      row({ layout: { gap: 12, justify: 'center' } }, [
        ...(m.run !== null ? [button('btn-continue', `继续上一局`, () => h.act('continue'), { kind: 'good', w: 200, h: 54, sub: `${EMPIRE[m.run.empire].short} · 第 ${m.run.year} 年 · ${m.run.wins} 胜` })] : []),
        button('btn-start', '开始新的一局', () => h.act('start'), { kind: 'primary', w: 220, h: 54, size: 18, sub: '回车' }),
        button('btn-help', '怎么玩', () => h.act('help'), { w: 120, h: 54, sub: 'H' }),
      ]),
    ]),
  ];
}

// ───────────────────────── 建造 ─────────────────────────

function ledger(h: HudHost, run: Run, ev: Eval): UiNode {
  const e = run.empire;
  const tier = playerTier(run);
  const lit = ev.cascade.acts.filter((a) => a > 0).length, total = ev.cascade.acts.reduce((s, a) => s + a, 0);
  const next = tier >= 3 ? null : TUNE.tierAt[tier - 1]!;
  return panel({ id: 'ledger', layout: { width: 270, inset: { left: 16, top: 16 } } }, [
    row({ layout: { gap: 8, align: 'center' } }, [T(EMP_ICON[e], 18, EMP_UI[e], 800), T(EMPIRE[e].short, 17, C.ink, 800, { wrap: false }), tag(DIFFICULTY[run.diff]!.name, C.inkSoft, 11), box({ layout: { grow: 1 } }), tag(TIER_NAME[tier - 1]!, tier >= 2 ? C.brass : C.inkSoft, 11.5)]),
    row({ layout: { justify: 'between', align: 'center' } }, [T(`第 ${run.year} 年`, 14, C.inkSoft, 400, { id: 'year' }), T(hearts(run.hearts), 17, C.red, 700, { id: 'hearts' })]),
    kv('战果', `${run.wins} / ${WINS_NEEDED} 胜`, C.brass, 'wins'),
    gap(2),
    kv('金币', `${num(run.gold)}　${signed(ev.gold)}/年`, C.brass, 'gold'),
    kv('神谕', next === null ? `${num(run.oracle)}　已到${TIER_NAME[2]}` : `${num(run.oracle)} / ${next}　${signed(ev.oracle)}/年`, C.cyan, 'oracle'),
    kv('神恩', `全军血量、伤害 +${Math.round((tierMul(TUNE.tierStat, rankOf(run.oracle)) - 1) * 100)}%`, C.cyan, 'grace'),
    kv('军队', `${num(ev.units)} 人 · 战力 ${num(ev.power)}`, C.ink, 'army'),
    kv('战前连锁', total > 0 ? `点亮 ${lit} 座 · ⚡${total}` : '还没有', total > 0 ? C.green : C.inkSoft, 'chain'),
    gap(2),
    row({ layout: { gap: 6 } }, [button('btn-help', '怎么玩', () => h.act('help'), { h: 34, size: 13, grow: 1 }), button('btn-quit', '回标题', () => h.act('quit'), { h: 34, size: 13, grow: 1 })]),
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
    const odds: [string, Rgba] = dead ? ['已征服', C.inkDim] : ratio >= ODDS.sure ? ['稳', C.green] : ratio >= ODDS.ahead ? ['占优', C.green] : ratio >= ODDS.even ? ['五五开', C.orange] : ['悬', C.red];
    return col(
      { id: `rival-${i}`, key: `rival-${i}`, layout: { padding: [8, 10], gap: 4 }, look: { fill: on ? C.panelLight : [0, 0, 0, 0.18], radius: 9, border: { width: on ? 2 : 1, color: on ? EMP_UI[rv.empire] : C.edge }, opacity: dead ? 0.55 : 1 }, ...(dead ? {} : { states: { hover: { fill: C.panelLight } }, onTap: () => h.act('target', i) }) },
      [
        row({ layout: { gap: 7, align: 'center' } }, [
          T(EMP_ICON[rv.empire], 16, EMP_UI[rv.empire], 800),
          T(EMPIRE[rv.empire].short, 15, C.ink, 700, { wrap: false }),
          T('■'.repeat(Math.max(0, rv.walls)) + '□'.repeat(TUNE.walls - Math.max(0, rv.walls)), 12, dead ? C.inkDim : EMP_UI[rv.empire], 400, { wrap: false, id: `walls-${i}` }),
          box({ layout: { grow: 1 } }),
          tag(odds[0], odds[1], 11.5),
        ]),
        row({ layout: { justify: 'between' } }, [T(`${num(re?.units ?? 0)} 人 · 战力 ${num(p)}`, 12.5, C.inkSoft, 400, { wrap: false, id: `rival-power-${i}` }), T(TIER_NAME[rivalTier(rv) - 1]!, 12.5, rivalTier(rv) >= 2 ? C.brass : C.inkSoft, 400, { wrap: false })]),
        ...(on ? [row({ layout: { justify: 'between', align: 'center' } }, [T(h.scouting ? '打赢缴获它的专属牌' : `打赢可缴获一张${EMPIRE[rv.empire].short}的专属牌`, 12, C.brass, 400, { wrap: false }), button(`scout-${i}`, h.scouting ? '回自己的岛' : '侦察', () => h.act('scout'), { h: 26, size: 12 })])] : []),
      ],
    );
  });
  return panel({ id: 'rivals', layout: { width: 318, inset: { right: 16, top: 16 }, gap: 6 } }, [row({ layout: { justify: 'between', align: 'center' } }, [T('今年打谁', 15, C.ink, 700), T('三座城各四道墙', 12, C.inkDim)]), ...rows]);
}

function traitLine(t: Trait, s: number): UiNode {
  return row({ layout: { gap: 6, align: 'center' } }, [tag(TRAIT_GLYPH[t], TRAIT_UI[t], 11), T(`${TRAIT[t].name}：${TRAIT[t].tip}`, 12.5, TRAIT_UI[t], 400, { layout: { grow: 1, shrink: 1 } }), T(t === 'bandage' ? `${Math.round(s * 100)}% 血` : `×${s.toFixed(1)}`, 11.5, C.inkDim, 400, { wrap: false })]);
}

function hexPanel(h: HudHost, run: Run, ev: Eval): UiNode | null {
  const i = h.selectedHex >= 0 ? h.selectedHex : h.hoverHex;
  if (i < 0) return null;
  const hex = run.board.hexes[i]!;
  const st = ev.stats[i];
  const picked = h.selectedHex === i;
  const kids: UiNode[] = [row({ layout: { gap: 8, align: 'center' } }, [tag(TERRAIN[hex.terrain].name, TERRAIN_UI[hex.terrain], 12), T(TERRAIN[hex.terrain].tip, 12, C.inkSoft, 400, { layout: { grow: 1, shrink: 1 } })])];
  if (!hex.unlocked) {
    const c = expandCost(run);
    kids.push(T('这一段外圈还没开。扩地一次开相连的三格。', 13, C.inkSoft));
    if (c !== null) kids.push(button('btn-expand', `扩地：开这一段`, () => h.act('expand', arcOf(i)), { kind: 'primary', disabled: run.gold < c, sub: `${c} 金币` }));
  } else if (hex.card === null) {
    kids.push(T(TERRAIN[hex.terrain].buildable ? (h.dragging >= 0 ? '松手把建筑搬到这里。' : '空地。选一张手牌，点这里放下。') : '圣山上不能建。', 13, C.inkSoft));
  } else {
    const d = hex.card;
    const def = CARD[d];
    const acts = ev.cascade.acts[i]!;
    kids.push(
      row({ layout: { gap: 10, align: 'center' } }, [
        art(h, d, 52),
        col({ layout: { gap: 3, grow: 1 } }, [
          row({ layout: { gap: 6, align: 'center' } }, [T(def.name, 16.5, C.ink, 800, { id: 'hex-name', wrap: false }), ...(d === 'capital' ? [] : [T(stars(hex.level, hex.half === true), 13, C.brass, 700, { id: 'hex-level', wrap: false })])]),
          row({ layout: { gap: 4 } }, cardTags(d, 11)),
        ]),
      ]),
    );
    const lines: string[] = [];
    if (hex.half === true) lines.push('攒了半级：再叠一张同名牌升到三级');
    if (st != null) {
      if (acts > 0) lines.push(`开战前被点亮 ⚡${acts} 次${acts >= 4 ? '（满了）' : ''}`);
      if (d === 'capital') lines.push(`开战前射 ${playerTier(run)} 道王令，点亮沿途的建筑（神格每高一阶多一道）`);
      const s = st.squad >= 0 ? ev.squads[st.squad]! : null;
      if (s !== null && s.count > 0) lines.push(`出 ${s.count} ${s.count === 1 && (s.kind === 'sphinx' || s.kind === 'colossus' || s.kind === 'hydra') ? '尊' : '个'}${UNIT_NAME[s.kind]}${s.armor > 0.01 ? `，减伤 ${Math.round(s.armor * 100)}%` : ''}${s.shield > 0.01 ? `，带 ${Math.round(s.shield * 100)}% 血的盾` : ''}`);
      if (s !== null && s.count > 0 && s.surge) lines.push(`过载（被点到 ${TUNE.surgeActs} 次以上）：这队兵的血量、伤害 +${Math.round((TUNE.surge - 1) * 100)}%`);
      if (d === 'tomb' && (s === null || s.count === 0)) lines.push('还没被点到：没有胡狼守卫');
      if (st.taken > 0) lines.push(`被旁边的血祭坛抽走了 ${st.taken} 个兵`);
      if (st.tower >= 0) {
        const tw = ev.towers[st.tower]!;
        lines.push(`开战后每 ${tw.period.toFixed(1)} 秒往战场上射一轮${tw.volley > 0 ? `；头一波多射 ${tw.volley} 支` : ''}`);
      }
      if (st.pyramid >= 0) lines.push(`战中每 ${TUNE.pyramidPeriod} 秒射一道光，伤害 ${num(ev.pyramids[st.pyramid]!.dmg)}`);
      if (st.bolt >= 0) lines.push(ev.bolts[st.bolt]!.n > 0 ? `存了 ${ev.bolts[st.bolt]!.n} 道天雷，开战第 1 秒劈下` : '还没被点到：没有存雷');
      if (d === 'calendar') lines.push(`每 ${TUNE.calendarPeriod} 秒让邻格再动一次，一场 ${TUNE.calendarTurns[hex.level - 1]} 圈`);
      if (st.gold > 0) lines.push(`每年 ${signed(st.gold)} 金币`);
      if (st.oracle > 0) lines.push(`每年 ${signed(st.oracle)} 神谕`);
    }
    for (const l of lines) kids.push(T(l, 13, C.ink));
    if (st != null && st.gives !== null) kids.push(traitLine(st.gives, st.givesStrength));
    if (st != null && st.traits !== null && traitCount(st.traits) > 0) {
      kids.push(T('从邻格吃到：', 12, C.inkDim));
      for (const t of TRAITS) if (st.traits[t] > 0) kids.push(traitLine(t, st.traits[t]));
    }
    if (picked && d !== 'capital') {
      const uc = upgradeCost(run, i);
      const armed = h.demolishArmed === i;
      const back = demolishRefund(run, i);
      kids.push(gap(2));
      kids.push(row({ layout: { gap: 6 } }, [
        button('btn-upgrade', hex.level >= MAX_LEVEL ? '已满级' : '升一级', () => h.act('upgrade', i), { disabled: hex.level >= MAX_LEVEL || run.gold < uc, grow: 1, sub: hex.level >= MAX_LEVEL ? '—' : `${uc} 金币 · U` }),
        ...(def.orient !== 'none' ? [button('btn-rotate', def.orient === 'link' ? '换一座连' : '转向', () => h.act('rotate', i), { grow: 1, sub: 'R' })] : []),
      ]));
      // 拆除：头一次点只是问一句（按钮变红），再点一次才真拆
      if (canDemolish(run, i)) kids.push(button('btn-demolish', armed ? `确定拆？再点一次（退 ${back} 金币）` : `拆除：退 ${back} 金币 · Del`, () => h.act('demolish', i), { kind: armed ? 'danger' : 'plain', h: 30, size: 12.5 }));
      kids.push(T(armed ? `每张叠进去的牌退 ${TUNE.demolishGold} 金币，这一格空出来。Esc 取消。` : '按住拖：拖到同名同级的建筑上并成高一级的，拖到空地上搬过去，拖到别的建筑上互换。不花钱，随便试。', 12, armed ? C.orange : C.inkDim));
    } else if (picked) {
      // 王城：只有王令的方向能动
      kids.push(gap(2));
      kids.push(button('btn-rotate', '转王令', () => h.act('rotate', i), { sub: 'R' }));
      kids.push(T('王令朝哪边射：点一下转一格，不花钱。王城不能搬、不能拆。', 12, C.inkDim));
    } else if (d !== 'capital') kids.push(T('点一下选中它：升级、转向、拆除。按住拖：合并、搬走、互换（不花钱）。', 12, C.inkDim));
    else kids.push(T('点一下选中它：转王令的方向。', 12, C.inkDim));
  }
  return panel({ id: 'hexpanel', layout: { width: 270, inset: { left: 16, top: 312 }, gap: 6 } }, kids);
}

function handBar(h: HudHost, run: Run): UiNode {
  const cards = run.hand.map((c, i) => {
    const def = CARD[c.type];
    const on = i === h.selectedCard;
    const color = ROLE_UI[def.role];
    return col(
      { id: `card-${i}`, key: `card-${i}-${c.type}`, layout: { width: 156, height: 172, padding: 9, gap: 4, shrink: 0 }, look: { fill: on ? C.panelLight : C.panel, radius: 11, border: { width: on ? 2.5 : 1.5, color: on ? color : C.edge }, shadow: { blur: on ? 16 : 8, y: on ? 6 : 3, color: [0, 0, 0, 0.45] } }, states: { hover: { fill: C.panelLight } }, onTap: () => h.act('card', i) },
      [
        row({ layout: { gap: 7, align: 'center' } }, [art(h, c.type, 38), T(def.name, 14, C.ink, 800, { maxLines: 2, layout: { grow: 1, shrink: 1 } })]),
        row({ layout: { gap: 3 } }, cardTags(c.type, 10)),
        T(def.desc, 11, C.inkSoft, 400, { maxLines: 5, layout: { grow: 1 } }),
        row({ layout: { justify: 'between' } }, [c.loot ? T((c.level ?? 1) > 1 ? `别国 ${stars(c.level ?? 1, false)}` : '别国', 10.5, C.brass, 700, { id: `card-loot-${i}` }) : box({}), T(`${i + 1}`, 11, C.inkDim, 700)]),
      ],
    );
  });
  const rc = redrawCost(run);
  const side = col({ layout: { gap: 6, width: 176, shrink: 0 } }, [
    row({ layout: { gap: 6 } }, [
      button('btn-redraw', '换牌', () => h.act('redraw'), { disabled: rc === null || run.gold < rc, grow: 1, h: 44, size: 14, sub: rc === null ? '—' : `${rc} 金币 · X` }),
      button('btn-sell', '卖牌', () => h.act('sell'), { disabled: run.hand[h.selectedCard] === undefined, w: 62, h: 44, size: 14, sub: `+${TUNE.sellGold}` }),
    ]),
    button('btn-battle', '开战', () => h.act('battle'), { kind: 'primary', h: 60, size: 20, sub: '空格' }),
  ]);
  return row({ id: 'hand', key: 'hand', layout: { inset: { left: 0, right: 0, bottom: 14 }, justify: 'center', align: 'end', gap: 10 } }, [...(cards.length > 0 ? cards : [box({ layout: { width: 300, height: 60, align: 'center', justify: 'center' }, look: { fill: C.panel, radius: 10, border: { width: 1, color: C.edge } } }, [T('手里没牌了：换牌，或者直接开战', 13, C.inkSoft)])]), side]);
}

function previewTip(p: Preview): UiNode {
  const line = (k: string, v: number, color: Rgba, unit = ''): UiNode[] => (Math.round(v) === 0 ? [] : [row({ layout: { justify: 'between', gap: 14 } }, [T(k, 12.5, C.inkSoft, 400, { wrap: false }), T(signed(v, unit), 13, v >= 0 ? color : C.red, 700, { wrap: false })])]);
  const kids: UiNode[] = [T(p.drop === 'merge' ? '松手：并成高一级的' : p.drop === 'swap' ? '松手：互换位置' : p.drop === 'move' ? '松手：搬到这里' : p.half ? '叠上去：攒半级' : p.upgrade ? '叠上去升一级' : '放在这里', 12.5, C.ink, 700), ...(p.half ? [T('眼下不变强；再叠一张同名牌升到三级', 11.5, C.inkSoft)] : []), ...line('战力', p.dPower, C.green), ...line('人数', p.dUnits, C.ink), ...line('金币 / 年', p.dGold, C.brass), ...line('神谕 / 年', p.dOracle, C.cyan)];
  if (p.dActs !== 0) kids.push(T(`⚡ 连锁 ${signed(p.dActs)} 次`, 13, p.dActs > 0 ? C.green : C.red, 800, { id: 'preview-acts' }));
  if (p.traits.length > 0) kids.push(row({ layout: { gap: 4, align: 'center' } }, [T('新词条', 12, C.inkSoft), ...p.traits.map((t) => tag(TRAIT_GLYPH[t], TRAIT_UI[t], 11))]));
  if (p.oriented) kids.push(T('R 转向（先给了最好的）', 11.5, C.inkDim));
  if (p.drop !== null && kids.length === 1) kids.push(T('和现在一样强', 11.5, C.inkSoft, 400, { id: 'preview-same' }));
  return col({ id: 'preview', key: 'preview', layout: { width: 172, inset: { left: Math.round(p.x + 40), top: Math.round(p.y - 70) }, padding: 9, gap: 3 }, look: { fill: [0.07, 0.06, 0.04, 0.94], radius: 9, border: { width: 1.5, color: p.dActs > 0 ? C.green : C.edgeBright } } }, kids);
}

/** 岛上每座建筑头顶的一排小牌子 */
function chipRow(c: Chip): UiNode {
  const kids: UiNode[] = [];
  const chip = (s: string, color: Rgba, strong: boolean, id?: string): UiNode =>
    box({ ...(id !== undefined ? { id } : {}), layout: { padding: [1, 5], shrink: 0 }, look: { fill: strong ? [color[0], color[1], color[2], 0.95] : [0.05, 0.04, 0.03, 0.82], radius: 5, border: { width: 1, color } } }, [T(s, 11.5, strong ? C.brassInk : color, 800, { wrap: false })]);
  if (c.stack) kids.push(chip(c.stackHalf ? '⬆ 攒半级' : '⬆ 升级', C.brass, true, `stack-${c.hex}`));
  if (c.half) kids.push(chip('★★◐', C.brass, false, `half-${c.hex}`));
  if (c.acts > 0) kids.push(chip(`⚡×${c.acts}${c.acts >= 4 ? ' 满' : ''}`, c.changed ? C.green : C.brass, c.changed, `acts-${c.hex}`));
  for (const t of c.traits) kids.push(chip(TRAIT_GLYPH[t], TRAIT_UI[t], false));
  return row({ key: `chip-${c.hex}`, layout: { inset: { left: Math.round(c.x - 60), top: Math.round(c.y - 9) }, width: 120, justify: 'center', gap: 2 } }, kids);
}

function build(h: HudHost, run: Run, ev: Eval): UiNode[] {
  const kids: UiNode[] = [];
  if (!h.scouting) for (const c of h.chips) if (c.stack || c.half || c.acts > 0 || c.traits.length > 0) kids.push(chipRow(c));
  kids.push(ledger(h, run, ev), rivalPanel(h, run, ev));
  const hp = h.scouting ? null : hexPanel(h, run, ev);
  if (hp !== null) kids.push(hp);
  if (h.scouting) kids.push(col({ key: 'scout-note', layout: { inset: { left: 0, right: 0, bottom: 30 }, align: 'center' } }, [box({ layout: { padding: [10, 18] }, look: { fill: C.panel, radius: 10, border: { width: 1.5, color: C.edgeBright } } }, [T(`这是${EMPIRE[run.rivals[run.target]!.empire].short}的城。它和你用的是同一套规矩，每年都在长。点「回自己的岛」继续建造。`, 14, C.ink)])]));
  else kids.push(handBar(h, run));
  if (h.preview !== null && !h.scouting) kids.push(previewTip(h.preview));
  return kids;
}

// ───────────────────────── 仪式、开战 ─────────────────────────

function ritualHud(h: HudHost): UiNode[] {
  const r = h.ritual;
  const kids: UiNode[] = [];
  for (const c of h.chips) if (c.acts > 0) kids.push(chipRow(c));
  kids.push(col({ key: 'ritual', layout: { inset: { left: 0, right: 0, top: 26 }, align: 'center' } }, [
    panel({ id: 'ritual', layout: { padding: [10, 26], gap: 2, align: 'center' } }, [
      T(h.mustering ? '出营列阵' : '战前连锁', 14, h.mustering ? C.brass : C.inkSoft, 700, { id: 'ritual-title' }),
      T(r === null || r.total === 0 ? '岛上还没有连锁' : `⚡ × ${r.shown}`, 34, r !== null && r.total > 0 ? C.brass : C.inkSoft, 800, { id: 'ritual-count', wrap: false }),
    ]),
  ]));
  return kids;
}

function battleHud(h: HudHost, run: Run, b: Battle): UiNode[] {
  const rv = run.rivals[run.target]!;
  const st = b.sides[0];
  const ready = st.miracle >= 100;
  const def = EMPIRE[run.empire];
  const top = col({ id: 'tug', key: 'tug', layout: { inset: { left: 0, right: 0, top: 14 }, align: 'center' } }, [
    panel({ layout: { width: 760, padding: [10, 14], gap: 6 } }, [
      row({ layout: { justify: 'between', align: 'center' } }, [
        row({ layout: { gap: 6, align: 'center' } }, [T(EMP_ICON[run.empire], 15, EMP_UI[run.empire], 800), T(`己方 ${h.alive[0]} 人`, 14, C.ink, 700, { id: 'alive-0', wrap: false })]),
        T(`开战 ${Math.floor(h.battleSeconds)} 秒`, 12.5, C.inkSoft, 400, { wrap: false }),
        row({ layout: { gap: 6, align: 'center' } }, [T(`${EMPIRE[rv.empire].short} ${h.alive[1]} 人`, 14, C.ink, 700, { id: 'alive-1', wrap: false }), T(EMP_ICON[rv.empire], 15, EMP_UI[rv.empire], 800)]),
      ]),
      bar(h.cells.share, { fill: EMP_UI[run.empire], back: [EMP_UI[rv.empire][0] * 0.7, EMP_UI[rv.empire][1] * 0.7, EMP_UI[rv.empire][2] * 0.7, 1], radius: 5, layout: { height: 12 } }),
      row({ layout: { justify: 'end', gap: 8, align: 'center' } }, [T(`对手的神迹「${EMPIRE[rv.empire].miracle}」`, 11.5, C.inkDim, 400, { wrap: false }), bar(h.cells.foeMiracle, { fill: C.red, back: [0, 0, 0, 0.5], radius: 3, layout: { width: 120, height: 5 } })]),
    ]),
  ]);
  const miracleBtn = col(
    { id: 'btn-miracle', key: 'btn-miracle', layout: { width: 330, height: 66, padding: [8, 14], gap: 4, justify: 'center', shrink: 0 }, look: { fill: ready ? C.brass : C.button, radius: 10, border: { width: 2, color: ready ? [1, 0.9, 0.5, 1] : C.edgeBright } }, states: { hover: { fill: ready ? [1, 0.74, 0.22, 1] : C.buttonHover } }, onTap: () => h.act('miracle') },
    [
      row({ layout: { justify: 'between' } }, [T(`神迹：${def.miracle}`, 15, ready ? C.brassInk : C.ink, 800, { wrap: false }), T(ready ? (def.aimed ? '点战场 / 空格' : '空格') : '充能中', 11.5, ready ? C.brassInk : C.inkSoft, 400, { wrap: false })]),
      bar(h.cells.miracle, { fill: ready ? C.brassInk : C.brass, back: [0, 0, 0, 0.45], radius: 4, layout: { height: 8 } }),
      T(def.miracleTip, 10.5, ready ? C.brassInk : C.inkDim, 400, { wrap: false }),
    ],
  );
  const bottom = row({ id: 'battlebar', key: 'battlebar', layout: { inset: { left: 0, right: 0, bottom: 16 }, justify: 'center', align: 'center', gap: 10 } }, [
    miracleBtn,
    ...(st.bountyCap > 0 ? [panel({ layout: { padding: [6, 12], gap: 2, align: 'center', width: 124, height: 66, justify: 'center' } }, [T('击杀进账', 11, C.inkSoft, 400, { wrap: false }), T(`+${num(st.bounty)} 金币`, 14, C.brass, 700, { id: 'battle-bounty', wrap: false })])] : []),
    button('btn-speed', `${h.speed}×`, () => h.act('speed'), { w: 70, h: 66, sub: 'F' }),
  ]);
  return [top, bottom];
}

// ───────────────────────── 盖在上面的 ─────────────────────────

function reportPanel(h: HudHost, run: Run, r: Report): UiNode {
  const rv = run.rivals[r.rival]!;
  return shade('report', panel({ id: 'report', layout: { width: 470, padding: 22, gap: 9 } }, [
    T(r.won ? (r.conquered ? `征服了${EMPIRE[rv.empire].short}` : '胜') : '败', 30, r.won ? C.brass : C.red, 800, { id: 'report-title' }),
    T(r.won ? `${EMPIRE[rv.empire].city}的墙塌了一道，还剩 ${Math.max(0, rv.walls)} 道。` : `战线失守，丢了一颗心。对手原地庆功：这一年它们不长，你照常收成、发牌。`, 14, C.inkSoft),
    ...(r.ascended > 0 ? [T(`全国飞升：${TIER_NAME[r.ascended - 1]}！所有的兵、箭、光束都上了一个台阶。`, 15, C.brass, 800, { id: 'report-ascend' })] : []),
    gap(2),
    kv('这一年的金币', signed(r.gold), C.brass),
    ...(r.bounty > 0 ? [kv('其中商栈的击杀进账', signed(r.bounty), C.inkSoft)] : []),
    kv('这一年的神谕', signed(r.oracle), C.cyan),
    kv('这一仗打了', `${r.seconds.toFixed(0)} 秒`),
    kv('战果', `${run.wins} / ${WINS_NEEDED} 胜　${hearts(run.hearts)}`, C.ink),
    gap(4),
    row({ layout: { justify: 'end' } }, [button('btn-next', '继续', () => h.act('next'), { kind: 'primary', w: 150, sub: '回车' })]),
  ]));
}

function lootPanel(h: HudHost, run: Run): UiNode {
  const cards = (run.loot ?? []).map((c, i) => {
    const def = CARD[c.type];
    return col(
      { id: `loot-${i}`, key: `loot-${i}`, layout: { width: 220, padding: 14, gap: 8 }, look: { fill: C.panelLight, radius: 12, border: { width: 2, color: c.loot ? C.brass : C.edgeBright } }, states: { hover: { fill: [0.22, 0.18, 0.12, 1] } }, onTap: () => h.act('loot', i) },
      [
        row({ layout: { gap: 8, align: 'center' } }, [art(h, c.type, 56), col({ layout: { gap: 3 } }, [T(def.name, 16, C.ink, 800, { wrap: false }), row({ layout: { gap: 4 } }, cardTags(c.type, 11))])]),
        T(def.desc, 12.5, C.inkSoft, 400, { layout: { height: 92 } }),
        row({ layout: { justify: 'between' } }, [c.loot ? T((c.level ?? 1) > 1 ? `缴获 ${stars(c.level ?? 1, false)} · 放下就是 ${c.level} 级` : '缴获', 11, C.brass, 700, { id: `loot-level-${i}` }) : box({}), T(`${i + 1}`, 11, C.inkDim, 700)]),
      ],
    );
  });
  const opening = isOpening(run);
  return shade('loot', panel({ id: 'loot', layout: { padding: 22, gap: 12 } }, [
    T(opening ? '开局：三选一' : '战利品：三选一', 24, C.brass, 800, { id: 'loot-title' }),
    T(opening ? '手里已经有一张农庄和两张本国的专属牌；第四张从这三张里挑。头一张总是星象祭坛——神谕攒得越多，所有的兵越强。' : '头一张是败者的专属牌——只有打赢它才拿得到，放到你的岛上照样生效。牌进手里，下一年放。', 13.5, C.inkSoft),
    row({ layout: { gap: 12 } }, cards),
    row({ layout: { justify: 'end' } }, [button('btn-cash', `都不要，折成 ${TUNE.lootCash} 金币`, () => h.act('loot', -1), { w: 220 })]),
  ]));
}

function endPanel(h: HudHost, run: Run): UiNode {
  const won = run.phase === 'won';
  return shade('end', panel({ id: 'end', layout: { width: 520, padding: 26, gap: 10 } }, [
    T(won ? '天下一统' : '亡国', 38, won ? C.brass : C.red, 800, { id: 'end-title' }),
    T(won ? `${EMPIRE[run.empire].name}的旗插上了三座城，用了 ${run.year} 年，输过 ${run.losses} 场。` : `撑到第 ${run.year} 年，打下 ${run.wins} 场。`, 15, C.ink),
    ...(won && run.diff < DIFFICULTY.length - 1 && h.meta.unlocked === run.diff + 1 ? [T(`解锁了下一档难度：「${DIFFICULTY[run.diff + 1]!.name}」`, 15, C.green, 700, { id: 'end-unlock' })] : []),
    kv('难度', DIFFICULTY[run.diff]!.name),
    kv('神格', TIER_NAME[playerTier(run) - 1]!),
    kv('最后的军队', h.ev !== null ? `${num(h.ev.units)} 人 · 战力 ${num(h.ev.power)}` : '—'),
    gap(6),
    row({ layout: { justify: 'end' } }, [button('btn-again', '回标题', () => h.act('again'), { kind: 'primary', w: 160, sub: '回车' })]),
  ]));
}

function helpPanel(h: HudHost): UiNode {
  const line = (a: string, b: string, color: Rgba = C.brass): UiNode => row({ layout: { gap: 12 } }, [T(a, 14, color, 700, { layout: { width: 92, shrink: 0 } }), T(b, 13.5, C.ink, 400, { layout: { grow: 1, shrink: 1 } })]);
  return shade('help', panel({ id: 'help', layout: { width: 860, gap: 8, padding: 22 } }, [
    T('怎么玩', 22, C.brass, 800),
    line('一年', '摆牌 → 选一个对手 → 开战。点下开战，岛上的建筑先一波一波点亮（战前连锁），然后军队才出发。打完两边都长一年。'),
    line('起点', '农庄向周围六格各发一道脉冲；金字塔朝正前方射一道光；血祭坛向周围发一道血色脉冲；王城朝一个方向射一道王令（选中王城按 R 转，神格每高一阶多一道）。', ROLE_UI.starter),
    line('传导', '方尖碑把收到的光朝前方三个方向折出去；两座烽火台在一条直线上连成长城，墙上一座被点到整排都亮；星环塔传给隔两格的那一座；祭坛让脉冲沿原方向穿过去，点亮身后的第一座建筑。王城不挡光，长城可以拿它当一头。', ROLE_UI.conduit),
    line('军阵', `校场、兵营、箭楼、巨像工坊这些每被点一次就更强一截（多出兵、多一层甲、多一道雷……）。一座建筑一次最多被点 4 次；被点到 ${TUNE.surgeActs} 次以上的出兵建筑“过载”，兵的血量、伤害再加两成。`, ROLE_UI.finisher),
    line('异变', '铸坊、金字塔、陵墓、火山炉、雷神殿给邻格的兵加词条：重甲、日炎、绷带复生、锯刃血爆、连锁闪电。别国的牌放到你的岛上照样生效。', ROLE_UI.mutator),
    line('看哪里', '选一张牌指着一格：建筑头顶的 ⚡×N 就是放下去之后各自被点几次，绿的是变多了的；头顶冒 ⬆ 的是能叠上去升级的同名建筑。'),
    line('金币', `换牌（不限次数：头一次 ${redrawPrice(0)}，之后每次 ×${TUNE.redrawGrow}，过年归零）、扩地、把建筑升一级。岛摆满了：选中一座建筑拆掉它（每张叠进去的牌退 ${TUNE.demolishGold} 金币），腾出格子放别的。`),
    line('升级', '每座最高三级，三级一共要四张牌：叠一张同名牌到二级；二级上再叠一张先攒半级（★★◐），第二张才到三级。两座同名同级的拖到一起也升一级。这些都不花钱。'),
    line('神谕', `祭坛和王城每年出神谕。神谕每多一点，所有的兵和支援都强一点（左上角的“神恩”）：攒到 ${TUNE.tierAt[0]} 是 +${Math.round((TUNE.tierStat[1] - 1) * 100)}%、全国飞升到「${TIER_NAME[1]}」，攒到 ${TUNE.tierAt[1]} 是 +${Math.round((TUNE.tierStat[2] - 1) * 100)}%、到「${TIER_NAME[2]}」。飞升那一下王城多射一道王令。`),
    line('输赢', `每个对手 ${TUNE.walls} 道墙，赢一场拆一道；十二场全胜就统一。输一场丢一颗心（共 ${TUNE.hearts} 颗），但那一年对手不长。`),
    line('操作', '1–6 选牌，点格子放下（有朝向的牌放之前按 R 转）；点建筑选中：U 升级、R 转向、Del 拆除（点两次）；按住建筑拖：合并 / 搬到空地 / 和别的建筑互换（不花钱，拖着的时候就看得到结果）；X 换牌；空格开战、放神迹；F 倍速；右键 / Esc 取消；M 静音。'),
    row({ layout: { justify: 'end' } }, [button('btn-close', '明白了', () => h.act('help'), { kind: 'primary', w: 130, sub: 'Esc' })]),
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
  if (h.help) kids.push(helpPanel(h));
  return box({ layout: { width: '100%', height: '100%' } }, kids);
}

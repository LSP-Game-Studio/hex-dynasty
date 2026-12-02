// 界面：@dream/ui 搭、显卡画（整页没有 DOM 元素）。这里只把 Game 的状态变成一棵界面树；点了什么都交回 Game.act。
//   标题    选主义、选难度、开始 / 继续
//   建造    左上：这一局的账；右上：三个对手（点一下定下要打谁，"侦察"去看它的城）；
//           左中：指着的 / 选中的那一格（地形、建筑、产出、升级 / 推进时代 / 移位 / 扩地）；
//           下：手牌和"换牌 / 卖牌 / 开战"；试放一张牌时，那一格旁边浮着"放这里会怎样"
//   开战    上：两军血量的拔河条；下：统帅技、佣兵、收买、倍速
//   盖在上面的：战报、战利品、结局、帮助
// 每帧在变的数（血量条、充能）是 Cell：改了只改实例行，不对账、不布局。
import { bar, box, col, image, row, text } from '@dream/ui';
import type { Cell, Layout, Look, Rgba, UiNode } from '@dream/ui';
import {
  DISTRICT, DOCTRINE, DOCTRINES, ERA, MAX_ERA, MAX_LEVEL, RIVAL, TERRAIN, TIERS, TUNE, WINS_NEEDED, arcOf, bribePrice, expandCost, mercPrice, modernizeCost, moveCost, redrawCost,
  triangleName, upgradeCost,
} from '@hex/kernel';
import type { Battle, District, Doctrine, Eval, Meta, Report, Run } from '@hex/kernel';
import { C, CAT_NAME, CAT_UI, DISTRICT_ICON, DISTRICT_UI, DOC_ICON, DOC_UI, TERRAIN_UI, font, num } from './theme';

export type Screen = 'title' | 'build' | 'battle' | 'report' | 'loot' | 'end';

export interface HudCells {
  /** 己方血量占比 0–1 */
  share: Cell<number>;
  strike: Cell<number>;
  foeStrike: Cell<number>;
}

export interface Preview {
  hex: number;
  x: number;
  y: number;
  dPower: number;
  dGold: number;
  dSci: number;
  dUnits: number;
  triangle: string | null;
  upgrade: boolean;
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
  /** 正在搬的那一格（-1 = 没在搬） */
  moving: number;
  scouting: boolean;
  preview: Preview | null;
  toast: { text: string; color: Rgba } | null;
  cells: HudCells;
  titleDoctrine: Doctrine;
  titleTier: number;
  speed: number;
  /** 战场上两边还活着几个 */
  alive: [number, number];
  battleSeconds: number;
  /** 有没有这张图（生成的卡面）；没有就只写字 */
  hasIcon(name: string): boolean;
  act(name: string, arg?: number | string): void;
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
function art(h: HudHost, d: District, size: number): UiNode {
  if (h.hasIcon(d)) return image(d, { layout: { width: size, height: size, shrink: 0 }, look: { radius: 8 } });
  return box({ layout: { width: size, height: size, align: 'center', justify: 'center', shrink: 0 }, look: { fill: [DISTRICT_UI[d][0], DISTRICT_UI[d][1], DISTRICT_UI[d][2], 0.2], radius: 8, border: { width: 1.5, color: DISTRICT_UI[d] } } }, [T(DISTRICT_ICON[d], size * 0.55, DISTRICT_UI[d], 700)]);
}
const signed = (v: number, unit = ''): string => `${v >= 0 ? '+' : '−'}${num(Math.abs(v))}${unit}`;
const hearts = (n: number): string => '♥'.repeat(Math.max(0, n)) + '♡'.repeat(Math.max(0, TUNE.hearts - n));

// ───────────────────────── 标题 ─────────────────────────

function title(h: HudHost): UiNode[] {
  const m = h.meta;
  const docs = DOCTRINES.map((d) => {
    const def = DOCTRINE[d];
    const on = d === h.titleDoctrine;
    return col(
      { id: `doc-${d}`, key: `doc-${d}`, layout: { width: 270, padding: 14, gap: 6 }, look: { fill: on ? C.panelLight : C.panel, radius: 12, border: { width: on ? 2.5 : 1.5, color: on ? DOC_UI[d] : C.edge } }, states: { hover: { fill: C.panelLight } }, onTap: () => h.act('doctrine', d) },
      [
        row({ layout: { gap: 8, align: 'center' } }, [T(DOC_ICON[d], 22, DOC_UI[d], 800), T(def.name, 19, C.ink, 800), ...(m.best[d] >= 0 ? [tag(`胜过「${TIERS[m.best[d]]!.name}」`, C.green, 11)] : [])]),
        T(def.desc, 13, C.inkSoft, 400, { layout: { height: 62 } }),
        T(`开局：兵营 + ${DISTRICT[def.core].name}；手里一张${DISTRICT[def.exclusive].name}`, 12, C.inkDim),
      ],
    );
  });
  const tiers = TIERS.map((t, i) => button(`tier-${i}`, t.name, () => h.act('tier', i), { kind: i === h.titleTier ? 'primary' : 'plain', disabled: i > m.unlocked, w: 96, h: 40, ...(i > m.unlocked ? { sub: '未解锁' } : {}) }));
  return [
    box({ key: 'title-shade', layout: { inset: { left: 0, top: 0, right: 0, bottom: 0 } }, look: { fill: [0.02, 0.03, 0.05, 0.62] } }),
    col({ key: 'title', layout: { inset: { left: 0, right: 0, top: 54 }, align: 'center', gap: 14 } }, [
      T('六边王朝', 54, C.brass, 800, { id: 'title-name' }),
      T('把一座六边形的小岛摆成一台出兵的机器，再看它和对面的城撞在一起', 16, C.ink),
      gap(6),
      row({ layout: { gap: 14, justify: 'center' } }, docs),
      gap(2),
      row({ layout: { gap: 8, align: 'center', justify: 'center' } }, [T('难度', 14, C.inkSoft), ...tiers]),
      box({ key: 'title-rules', layout: { padding: [7, 16] }, look: { fill: [0.07, 0.06, 0.04, 0.82], radius: 9 } }, [T(`三个对手的城各有 ${TUNE.walls} 道墙，一年打一仗。十二场全胜就统一；输三场就亡国。赢下当前最高的一档，解锁下一档。`, 13.5, C.ink)]),
      gap(2),
      row({ layout: { gap: 12, justify: 'center' } }, [
        ...(m.run !== null ? [button('btn-continue', `继续上一局`, () => h.act('continue'), { kind: 'good', w: 200, h: 54, sub: `${DOCTRINE[m.run.doctrine].short} · 第 ${m.run.year} 年 · ${m.run.wins} 胜` })] : []),
        button('btn-start', '开始新的一局', () => h.act('start'), { kind: 'primary', w: 220, h: 54, size: 18, sub: '回车' }),
        button('btn-help', '怎么玩', () => h.act('help'), { w: 120, h: 54, sub: 'H' }),
      ]),
    ]),
  ];
}

// ───────────────────────── 建造 ─────────────────────────

function ledger(h: HudHost, run: Run, ev: Eval): UiNode {
  const d = run.doctrine;
  return panel({ id: 'ledger', layout: { width: 262, inset: { left: 16, top: 16 } } }, [
    row({ layout: { gap: 8, align: 'center' } }, [T(DOC_ICON[d], 18, DOC_UI[d], 800), T(DOCTRINE[d].name, 17, C.ink, 800), tag(TIERS[run.tier]!.name, C.inkSoft, 11)]),
    row({ layout: { justify: 'between', align: 'center' } }, [T(`第 ${run.year} 年`, 14, C.inkSoft, 400, { id: 'year' }), T(hearts(run.hearts), 17, C.red, 700, { id: 'hearts' })]),
    kv('战果', `${run.wins} / ${WINS_NEEDED} 胜`, C.brass, 'wins'),
    gap(2),
    kv('金币', `${num(run.gold)}　${signed(ev.gold)}/年`, C.brass, 'gold'),
    kv('科研', `${num(run.science)}　${signed(ev.sci)}/年`, C.cyan, 'science'),
    kv('军队', `${num(ev.units)} 人 · 战力 ${num(ev.power)}`, C.ink, 'army'),
    kv('三角共鸣', `${ev.triangles.length} 组`, ev.triangles.length > 0 ? C.brass : C.inkSoft, 'triangles'),
    gap(2),
    row({ layout: { gap: 6 } }, [button('btn-help', '怎么玩', () => h.act('help'), { h: 34, size: 13, grow: 1 }), button('btn-quit', '回标题', () => h.act('quit'), { h: 34, size: 13, grow: 1 })]),
  ]);
}

function rivalPanel(h: HudHost, run: Run, ev: Eval): UiNode {
  const rows = run.rivals.map((rv, i) => {
    const re = h.rivalEv[i];
    const dead = rv.walls <= 0;
    const on = i === run.target && !dead;
    const p = re?.power ?? 0;
    const ratio = p > 0 ? ev.power / p : 9;
    const odds: [string, Rgba] = dead ? ['已征服', C.inkDim] : ratio >= 1.4 ? ['稳', C.green] : ratio >= 1.05 ? ['占优', C.green] : ratio >= 0.85 ? ['五五开', C.orange] : ['悬', C.red];
    const maxEra = rv.board.hexes.reduce((m, x) => (x.district !== null && x.unlocked ? Math.max(m, x.era) : m), 1);
    return col(
      { id: `rival-${i}`, key: `rival-${i}`, layout: { padding: [8, 10], gap: 4 }, look: { fill: on ? C.panelLight : [0, 0, 0, 0.18], radius: 9, border: { width: on ? 2 : 1, color: on ? DOC_UI[rv.doctrine] : C.edge }, opacity: dead ? 0.55 : 1 }, ...(dead ? {} : { states: { hover: { fill: C.panelLight } }, onTap: () => h.act('target', i) }) },
      [
        row({ layout: { gap: 7, align: 'center' } }, [
          T(DOC_ICON[rv.doctrine], 16, DOC_UI[rv.doctrine], 800),
          T(RIVAL[rv.doctrine].name, 15, C.ink, 700, { wrap: false }),
          T('■'.repeat(Math.max(0, rv.walls)) + '□'.repeat(TUNE.walls - Math.max(0, rv.walls)), 12, dead ? C.inkDim : DOC_UI[rv.doctrine], 400, { wrap: false, id: `walls-${i}` }),
          box({ layout: { grow: 1 } }),
          tag(odds[0], odds[1], 11.5),
        ]),
        row({ layout: { justify: 'between' } }, [T(`${num(re?.units ?? 0)} 人 · 战力 ${num(p)}`, 12.5, C.inkSoft, 400, { wrap: false, id: `rival-power-${i}` }), T(`最高：${ERA[maxEra - 1]!.name}`, 12.5, C.inkSoft, 400, { wrap: false })]),
        ...(on ? [row({ layout: { justify: 'between', align: 'center' } }, [T(`打赢可缴获 ${DISTRICT[DOCTRINE[rv.doctrine].exclusive].name}`, 12, C.brass, 400, { wrap: false }), button(`scout-${i}`, h.scouting ? '回自己的岛' : '侦察', () => h.act('scout'), { h: 26, size: 12 })])] : []),
      ],
    );
  });
  return panel({ id: 'rivals', layout: { width: 318, inset: { right: 16, top: 16 }, gap: 6 } }, [row({ layout: { justify: 'between', align: 'center' } }, [T('今年打谁', 15, C.ink, 700), T('三座城各四道墙', 12, C.inkDim)]), ...rows]);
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
    kids.push(T('这一段外圈还没开。扩地一次开相连的三格——内圈六格凑不出三角，每个三角都要用到一格外圈。', 13, C.inkSoft));
    if (c !== null) kids.push(button('btn-expand', `扩地：开这一段`, () => h.act('expand', arcOf(i)), { kind: 'primary', disabled: run.gold < c, sub: `${c} 金币` }));
  } else if (hex.district === null) {
    kids.push(T(TERRAIN[hex.terrain].buildable ? (h.moving >= 0 ? '点一下把建筑搬到这里。' : '空地。选一张手牌，点这里放下。') : '山岭上不能建，但它帮着旁边的学院和箭塔。', 13, C.inkSoft));
  } else {
    const d = hex.district;
    const def = DISTRICT[d];
    kids.push(
      row({ layout: { gap: 10, align: 'center' } }, [
        art(h, d, 52),
        col({ layout: { gap: 3, grow: 1 } }, [
          row({ layout: { gap: 6, align: 'center' } }, [T(def.name, 17, C.ink, 800, { id: 'hex-name' }), tag(CAT_NAME[def.cat], CAT_UI[def.cat], 11)]),
          T(`${hex.level} 级 · ${ERA[hex.era - 1]!.name}${st?.inTriangle === true ? ' · 三角 ×' + TUNE.triangle : '时代'}`, 12.5, st?.inTriangle === true ? C.brass : C.inkSoft, 400, { id: 'hex-state' }),
        ]),
      ]),
    );
    if (st != null) {
      const lines: string[] = [];
      if (st.squad !== null) lines.push(`出兵 ${st.squad.count} 个${st.squad.kind === 'titan' ? '巨像' : st.squad.kind === 'swarmling' ? '蜂兵' : st.squad.kind === 'merc' ? '佣兵' : ''}（${ERA[st.squad.era - 1]![st.squad.kind === 'line' ? 'unit' : 'name']}）`);
      if (st.tower !== null) lines.push(`开战后每 ${(1.7 / st.tower.rate).toFixed(1)} 秒往战场上轰一发`);
      if (st.gold > 0) lines.push(`每年 ${signed(st.gold)} 金币`);
      if (st.sci > 0) lines.push(`每年 ${signed(st.sci)} 科研`);
      if (st.auraCount > 0) lines.push(`邻格出兵建筑 人数 +${Math.round(st.auraCount * 100)}%`);
      if (st.auraHp > 0) lines.push(`邻格出兵建筑 血量 +${Math.round(st.auraHp * 100)}%，伤害 +${Math.round(st.auraHp * (TUNE.forgeDmg / TUNE.forgeHp) * 100)}%`);
      if (st.auraRate > 0) lines.push(`邻格出兵建筑和箭塔 出手 +${Math.round(st.auraRate * 100)}%`);
      for (const l of lines) kids.push(T(l, 13, C.ink));
    }
    if (picked && d !== 'capital') {
      const uc = upgradeCost(run, i);
      const mc = moveCost(run);
      kids.push(gap(2));
      kids.push(row({ layout: { gap: 6 } }, [
        button('btn-upgrade', hex.level >= MAX_LEVEL ? '已满级' : '升一级', () => h.act('upgrade', i), { disabled: hex.level >= MAX_LEVEL || run.gold < uc, grow: 1, sub: hex.level >= MAX_LEVEL ? '—' : `${uc} 金币 · U` }),
        button('btn-move', h.moving === i ? '放下（再点取消）' : '移位', () => h.act('move', i), { grow: 1, disabled: run.gold < mc, sub: mc === 0 ? '免费 · R' : `${mc} 金币 · R` }),
      ]));
    }
    if (picked) {
      const ec = modernizeCost(run, i);
      kids.push(button('btn-modernize', hex.era >= MAX_ERA ? '已到聚变时代' : `推进到${ERA[hex.era]!.name}时代`, () => h.act('modernize', i), { kind: 'good', disabled: hex.era >= MAX_ERA || run.science < ec, sub: hex.era >= MAX_ERA ? '—' : `${ec} 科研 · E` }));
    } else kids.push(T('点一下选中它：升级、推进时代、移位。', 12, C.inkDim));
  }
  return panel({ id: 'hexpanel', layout: { width: 262, inset: { left: 16, top: 300 }, gap: 6 } }, kids);
}

function handBar(h: HudHost, run: Run): UiNode {
  const cards = run.hand.map((c, i) => {
    const def = DISTRICT[c.type];
    const on = i === h.selectedCard;
    const color = DISTRICT_UI[c.type];
    return col(
      { id: `card-${i}`, key: `card-${i}-${c.type}`, layout: { width: 148, height: 150, padding: 9, gap: 4, shrink: 0 }, look: { fill: on ? C.panelLight : C.panel, radius: 11, border: { width: on ? 2.5 : 1.5, color: on ? color : C.edge }, shadow: { blur: on ? 16 : 8, y: on ? 6 : 3, color: [0, 0, 0, 0.45] } }, states: { hover: { fill: C.panelLight } }, onTap: () => h.act('card', i) },
      [
        row({ layout: { gap: 7, align: 'center' } }, [art(h, c.type, 40), col({ layout: { gap: 2, grow: 1 } }, [T(def.name, 15, C.ink, 800, { wrap: false }), row({ layout: { gap: 4 } }, [tag(CAT_NAME[def.cat], CAT_UI[def.cat], 10.5), ...(c.loot ? [tag('缴获', C.brass, 10.5)] : [])])])]),
        T(def.desc, 11.5, C.inkSoft, 400, { maxLines: 4, layout: { grow: 1 } }),
        T(`${i + 1}`, 11, C.inkDim, 700, { align: 'end' }),
      ],
    );
  });
  const rc = redrawCost(run);
  const side = col({ layout: { gap: 6, width: 176, shrink: 0 } }, [
    row({ layout: { gap: 6 } }, [
      button('btn-redraw', '换牌', () => h.act('redraw'), { disabled: rc === null || run.gold < rc, grow: 1, h: 44, size: 14, sub: rc === null ? '今年换完了' : `${rc} 金币` }),
      button('btn-sell', '卖牌', () => h.act('sell'), { disabled: run.hand[h.selectedCard] === undefined, w: 62, h: 44, size: 14, sub: `+${TUNE.sellGold}` }),
    ]),
    button('btn-battle', '开战', () => h.act('battle'), { kind: 'primary', h: 60, size: 20, sub: '空格' }),
  ]);
  return row({ id: 'hand', key: 'hand', layout: { inset: { left: 0, right: 0, bottom: 14 }, justify: 'center', align: 'end', gap: 10 } }, [...(cards.length > 0 ? cards : [box({ layout: { width: 300, height: 60, align: 'center', justify: 'center' }, look: { fill: C.panel, radius: 10, border: { width: 1, color: C.edge } } }, [T('手里没牌了：换牌，或者直接开战', 13, C.inkSoft)])]), side]);
}

function previewTip(p: Preview): UiNode {
  const line = (k: string, v: number, color: Rgba, unit = ''): UiNode[] => (Math.round(v) === 0 ? [] : [row({ layout: { justify: 'between', gap: 14 } }, [T(k, 12.5, C.inkSoft, 400, { wrap: false }), T(signed(v, unit), 13, v >= 0 ? color : C.red, 700, { wrap: false })])]);
  const kids: UiNode[] = [T(p.upgrade ? '叠上去升一级' : '放在这里', 12.5, C.ink, 700), ...line('战力', p.dPower, C.green), ...line('人数', p.dUnits, C.ink), ...line('金币 / 年', p.dGold, C.brass), ...line('科研 / 年', p.dSci, C.cyan)];
  if (p.triangle !== null) kids.push(T(`★ 凑成${p.triangle}`, 13, C.brass, 800, { id: 'preview-triangle' }));
  return col({ id: 'preview', key: 'preview', layout: { width: 168, inset: { left: Math.round(p.x + 34), top: Math.round(p.y - 60) }, padding: 9, gap: 3 }, look: { fill: [0.07, 0.06, 0.04, 0.94], radius: 9, border: { width: 1.5, color: p.triangle !== null ? C.brass : C.edgeBright } } }, kids);
}

function build(h: HudHost, run: Run, ev: Eval): UiNode[] {
  const kids: UiNode[] = [ledger(h, run, ev), rivalPanel(h, run, ev)];
  const hp = h.scouting ? null : hexPanel(h, run, ev);
  if (hp !== null) kids.push(hp);
  if (h.scouting) kids.push(col({ key: 'scout-note', layout: { inset: { left: 0, right: 0, bottom: 30 }, align: 'center' } }, [box({ layout: { padding: [10, 18] }, look: { fill: C.panel, radius: 10, border: { width: 1.5, color: C.edgeBright } } }, [T(`这是${RIVAL[run.rivals[run.target]!.doctrine].name}的城。它和你用的是同一套规矩，每年都在长。点「回自己的岛」继续建造。`, 14, C.ink)])]));
  else kids.push(handBar(h, run));
  if (h.preview !== null && !h.scouting) kids.push(previewTip(h.preview));
  return kids;
}

// ───────────────────────── 开战 ─────────────────────────

function battleHud(h: HudHost, run: Run, b: Battle): UiNode[] {
  const rv = run.rivals[run.target]!;
  const ready = b.sides[0].strike >= 100;
  const mp = mercPrice(run), bp = bribePrice(run);
  const top = col({ id: 'tug', key: 'tug', layout: { inset: { left: 0, right: 0, top: 14 }, align: 'center' } }, [
    panel({ layout: { width: 760, padding: [10, 14], gap: 6 } }, [
      row({ layout: { justify: 'between', align: 'center' } }, [
        row({ layout: { gap: 6, align: 'center' } }, [T(DOC_ICON[run.doctrine], 15, DOC_UI[run.doctrine], 800), T(`己方 ${h.alive[0]} 人`, 14, C.ink, 700, { id: 'alive-0', wrap: false })]),
        T(`开战 ${Math.floor(h.battleSeconds)} 秒`, 12.5, C.inkSoft, 400, { wrap: false }),
        row({ layout: { gap: 6, align: 'center' } }, [T(`${RIVAL[rv.doctrine].name} ${h.alive[1]} 人`, 14, C.ink, 700, { id: 'alive-1', wrap: false }), T(DOC_ICON[rv.doctrine], 15, DOC_UI[rv.doctrine], 800)]),
      ]),
      bar(h.cells.share, { fill: DOC_UI[run.doctrine], back: [DOC_UI[rv.doctrine][0] * 0.7, DOC_UI[rv.doctrine][1] * 0.7, DOC_UI[rv.doctrine][2] * 0.7, 1], radius: 5, layout: { height: 12 } }),
      row({ layout: { justify: 'end', gap: 8, align: 'center' } }, [T('对手的统帅技', 11.5, C.inkDim, 400, { wrap: false }), bar(h.cells.foeStrike, { fill: C.red, back: [0, 0, 0, 0.5], radius: 3, layout: { width: 120, height: 5 } })]),
    ]),
  ]);
  const strikeBtn = col(
    { id: 'btn-strike', key: 'btn-strike', layout: { width: 250, height: 62, padding: [8, 14], gap: 5, justify: 'center', shrink: 0 }, look: { fill: ready ? C.brass : C.button, radius: 10, border: { width: 2, color: ready ? [1, 0.9, 0.5, 1] : C.edgeBright } }, states: { hover: { fill: ready ? [1, 0.74, 0.22, 1] : C.buttonHover } }, onTap: () => h.act('strike') },
    [
      row({ layout: { justify: 'between' } }, [T(`统帅技：${ERA[b.sides[0].strikeEra - 1]!.strike}`, 15, ready ? C.brassInk : C.ink, 800, { wrap: false }), T(ready ? '点战场 / 空格' : '充能中', 11.5, ready ? C.brassInk : C.inkSoft, 400, { wrap: false })]),
      bar(h.cells.strike, { fill: ready ? C.brassInk : C.brass, back: [0, 0, 0, 0.45], radius: 4, layout: { height: 8 } }),
    ],
  );
  const bottom = row({ id: 'battlebar', key: 'battlebar', layout: { inset: { left: 0, right: 0, bottom: 16 }, justify: 'center', align: 'center', gap: 10 } }, [
    strikeBtn,
    button('btn-merc', '佣兵', () => h.act('merc'), { disabled: b.sides[0].mercLeft <= 0 || run.gold < mp || b.over, w: 150, h: 62, sub: b.sides[0].mercLeft <= 0 ? '这一场用完了' : `${mp} 金币 · 剩 ${b.sides[0].mercLeft} 次 · Q` }),
    button('btn-bribe', '收买', () => h.act('bribe'), { disabled: b.sides[0].bribeLeft <= 0 || run.gold < bp || b.over, w: 150, h: 62, sub: b.sides[0].bribeLeft <= 0 ? '这一场用完了' : `${bp} 金币 · 剩 ${b.sides[0].bribeLeft} 次 · W` }),
    panel({ layout: { padding: [6, 12], gap: 2, align: 'center', width: 110, height: 62, justify: 'center' } }, [T(`${num(run.gold)} 金币`, 14, C.brass, 700, { id: 'battle-gold', wrap: false })]),
    button('btn-speed', `${h.speed}×`, () => h.act('speed'), { w: 70, h: 62, sub: 'F' }),
  ]);
  return [top, bottom];
}

// ───────────────────────── 盖在上面的 ─────────────────────────

function reportPanel(h: HudHost, run: Run, r: Report): UiNode {
  const rv = run.rivals[r.rival]!;
  return shade('report', panel({ id: 'report', layout: { width: 460, padding: 22, gap: 9 } }, [
    T(r.won ? (r.conquered ? `征服了${RIVAL[rv.doctrine].name}` : '胜') : '败', 30, r.won ? C.brass : C.red, 800, { id: 'report-title' }),
    T(r.won ? `${RIVAL[rv.doctrine].city}的墙塌了一道，还剩 ${Math.max(0, rv.walls)} 道。` : `战线失守，丢了一颗心。对手原地庆功：这一年它们不长，你照常收成、发牌。`, 14, C.inkSoft),
    gap(2),
    kv('这一年的金币', signed(r.gold), C.brass),
    kv('这一年的科研', signed(r.sci), C.cyan),
    ...(run.spent > 0 ? [kv('战中花掉', `−${num(run.spent)} 金币`, C.inkSoft)] : []),
    kv('这一仗打了', `${r.seconds.toFixed(0)} 秒`),
    kv('战果', `${run.wins} / ${WINS_NEEDED} 胜　${hearts(run.hearts)}`, C.ink),
    gap(4),
    row({ layout: { justify: 'end' } }, [button('btn-next', '继续', () => h.act('next'), { kind: 'primary', w: 150, sub: '回车' })]),
  ]));
}

function lootPanel(h: HudHost, run: Run): UiNode {
  const cards = (run.loot ?? []).map((c, i) => {
    const def = DISTRICT[c.type];
    return col(
      { id: `loot-${i}`, key: `loot-${i}`, layout: { width: 210, padding: 14, gap: 8 }, look: { fill: C.panelLight, radius: 12, border: { width: 2, color: c.loot ? C.brass : C.edgeBright } }, states: { hover: { fill: [0.22, 0.18, 0.12, 1] } }, onTap: () => h.act('loot', i) },
      [
        row({ layout: { gap: 8, align: 'center' } }, [art(h, c.type, 56), col({ layout: { gap: 3 } }, [T(def.name, 17, C.ink, 800), row({ layout: { gap: 4 } }, [tag(CAT_NAME[def.cat], CAT_UI[def.cat], 11), ...(c.loot ? [tag('缴获', C.brass, 11)] : [])])])]),
        T(def.desc, 12.5, C.inkSoft, 400, { layout: { height: 84 } }),
        T(`${i + 1}`, 11, C.inkDim, 700, { align: 'end' }),
      ],
    );
  });
  return shade('loot', panel({ id: 'loot', layout: { padding: 22, gap: 12 } }, [
    T('战利品：三选一', 24, C.brass, 800),
    T('头一张是败者的专属建筑——只有打赢它才拿得到。牌进手里，下一年放。', 13.5, C.inkSoft),
    row({ layout: { gap: 12 } }, cards),
    row({ layout: { justify: 'end' } }, [button('btn-cash', `都不要，折成 ${TUNE.lootCash} 金币`, () => h.act('loot', -1), { w: 220 })]),
  ]));
}

function endPanel(h: HudHost, run: Run): UiNode {
  const won = run.phase === 'won';
  return shade('end', panel({ id: 'end', layout: { width: 520, padding: 26, gap: 10 } }, [
    T(won ? '天下一统' : '亡国', 38, won ? C.brass : C.red, 800, { id: 'end-title' }),
    T(won ? `${DOCTRINE[run.doctrine].name}的旗插上了三座城，用了 ${run.year} 年，输过 ${run.losses} 场。` : `撑到第 ${run.year} 年，打下 ${run.wins} 场。`, 15, C.ink),
    ...(won && run.tier < TIERS.length - 1 && h.meta.unlocked === run.tier + 1 ? [T(`解锁了下一档难度：「${TIERS[run.tier + 1]!.name}」`, 15, C.green, 700, { id: 'end-unlock' })] : []),
    kv('难度', TIERS[run.tier]!.name),
    kv('最后的军队', h.ev !== null ? `${num(h.ev.units)} 人 · 战力 ${num(h.ev.power)}` : '—'),
    gap(6),
    row({ layout: { justify: 'end' } }, [button('btn-again', '回标题', () => h.act('again'), { kind: 'primary', w: 160, sub: '回车' })]),
  ]));
}

function helpPanel(h: HudHost): UiNode {
  const line = (a: string, b: string): UiNode => row({ layout: { gap: 12 } }, [T(a, 14, C.brass, 700, { layout: { width: 92, shrink: 0 } }), T(b, 13.5, C.ink, 400, { layout: { grow: 1, shrink: 1 } })]);
  return shade('help', panel({ id: 'help', layout: { width: 820, gap: 8, padding: 22 } }, [
    T('怎么玩', 22, C.brass, 800),
    line('一年', '摆牌 → 选一个对手 → 开战。打完两边都长一年：你收金币、科研，抽三张牌；对手也按同样的规矩添建筑、推进时代。'),
    line('相邻', '农田给邻格的兵营添人，熔炉给邻格的兵营添体格；学院靠着山岭、地热多出科研；商埠在河谷上、挨着建筑多赚钱。选一张牌指着一格，就看得到放下去会怎样。'),
    line('三角共鸣', `三格两两相邻、军事 / 工农 / 文教各一座，就成一个三角：三座建筑自己的产出 ×${TUNE.triangle}。每格只能属于一个三角，一座岛最多凑四个左右——哪三格凑在一起，要算。`),
    line('金币', '换牌、扩地、把建筑升一级（每座最高三级；同名牌叠上去也升级，不花钱）、战中叫佣兵和收买。'),
    line('科研', '把某一格推进到下一个时代：石器 → 铁骑 → 火器 → 机械 → 聚变。兵营的兵跟着兵营的时代走，所以你的军队是新旧混编的；先推哪一格，是你的事。'),
    line('开战', '兵自己打。统帅技攒满了点战场放；落了下风可以花钱叫佣兵、收买对面最前头的几个（每场各有次数）。'),
    line('输赢', `每个对手 ${TUNE.walls} 道墙，赢一场拆一道；十二场全胜就统一。输一场丢一颗心（共 ${TUNE.hearts} 颗），但那一年对手不长。`),
    line('操作', '1–6 选牌，点格子放下；点已有的建筑选中它：U 升级、E 推进时代、R 移位；空格开战 / 放统帅技；Q 佣兵、W 收买、F 倍速；右键 / Esc 取消；M 静音。'),
    row({ layout: { justify: 'end' } }, [button('btn-close', '明白了', () => h.act('help'), { kind: 'primary', w: 130, sub: 'Esc' })]),
  ]));
}

export function buildHud(h: HudHost): UiNode {
  const kids: UiNode[] = [];
  const run = h.run, ev = h.ev;
  if (h.screen === 'title') kids.push(...title(h));
  else if (run !== null && ev !== null) {
    if (h.screen === 'build' || h.screen === 'loot') kids.push(...build(h, run, ev));
    if ((h.screen === 'battle' || h.screen === 'report') && h.battle !== null) kids.push(...battleHud(h, run, h.battle));
    if (h.screen === 'report' && h.report !== null) kids.push(reportPanel(h, run, h.report));
    if (h.screen === 'loot') kids.push(lootPanel(h, run));
    if (h.screen === 'end') kids.push(endPanel(h, run));
  }
  if (h.toast !== null) kids.push(col({ key: 'toast', layout: { inset: { left: 300, right: 340, top: h.screen === 'battle' ? 108 : 20 }, align: 'center' } }, [box({ id: 'toast', layout: { padding: [8, 18] }, look: { fill: [0, 0, 0, 0.75], radius: 10, border: { width: 1.5, color: h.toast.color } } }, [T(h.toast.text, 15.5, h.toast.color, 700, { align: 'center' })])]));
  if (h.help) kids.push(helpPanel(h));
  return box({ layout: { width: '100%', height: '100%' } }, kids);
}

/** 三角的名字（预览和提示用） */
export function nameOfTriangle(run: Run, t: readonly [number, number, number]): string {
  let mil: District = 'barracks', ind: District = 'forge', civ: District = 'academy';
  for (const i of t) {
    const d = run.board.hexes[i]!.district;
    if (d === null) continue;
    const c = DISTRICT[d].cat;
    if (c === 'military') mil = d;
    else if (c === 'industry') ind = d;
    else if (c === 'civic') civ = d;
  }
  return triangleName(mil, ind, civ);
}

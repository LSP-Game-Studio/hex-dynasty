import { describe, expect, it } from 'vitest';
import { cell } from '@dream/ui';
import type { UiNode } from '@dream/ui';
import { beginBattle, createMeta, createRun, endBattle, evalPlayer, evalRival, recipeStates, runBattle } from '@hex/kernel';
import type { Run } from '@hex/kernel';
import { POWER_STEPS, buildHud, otherLanguage, powerStep } from './hud';
import type { HudHost, Preview, Screen } from './hud';

// 界面树在每个阶段都搭得出来、该有的控件都在（不起渲染器：只看树）。
function host(run: Run | null, screen: Screen, over: Partial<HudHost> = {}): HudHost {
  return {
    screen, help: false, meta: createMeta(), run, battle: null, report: null,
    ev: run !== null ? evalPlayer(run) : null, rivalEv: run !== null ? run.rivals.map((_, i) => evalRival(run, i)) : [],
    selectedCard: 0, selectedHex: -1, hoverHex: -1, dragging: -1, demolishArmed: -1, scouting: false, preview: null, exactPower: false, classicFloat: false, mustering: false, musterBeat: 0, banners: [], chips: [], ritual: null, toast: null,
    recipes: run !== null ? recipeStates(run.board, run.empire, evalPlayer(run)) : [], book: false,
    spoils: run !== null ? run.rivals.map((rv) => (rv.spoil === undefined ? null : { type: rv.spoil, level: 1, hex: 1, replaces: null, dPower: 3, dActs: 1, recipes: [] })) : [],
    cells: { share: cell(0.5), miracle: cell(0), foeMiracle: cell(0) }, titleEmpire: 'egypt', titleDiff: 0, langSwitch: null, speed: 1, alive: [0, 0], battleSeconds: 0,
    hasIcon: () => false, act: () => undefined, ...over,
  };
}
function ids(n: UiNode, out: string[] = []): string[] {
  const x = n as { id?: string; children?: readonly UiNode[] };
  if (x.id !== undefined) out.push(x.id);
  for (const c of x.children ?? []) ids(c, out);
  return out;
}

/** 界面树里带这个 id 的那段字 */
function textOf(n: UiNode, id: string): string | null {
  const x = n as { id?: string; text?: string; children?: readonly UiNode[] };
  if (x.id === id) return x.text ?? '';
  for (const c of x.children ?? []) {
    const t = textOf(c, id);
    if (t !== null) return t;
  }
  return null;
}

describe('界面树', () => {
  it('标题：四个帝国、四档难度、开始；有存档才有"继续"', () => {
    const got = ids(buildHud(host(null, 'title')));
    for (const id of ['emp-egypt', 'emp-aztec', 'emp-qin', 'emp-greece', 'diff-0', 'diff-3', 'btn-start']) expect(got).toContain(id);
    expect(got).not.toContain('btn-continue');
    const m = createMeta();
    m.run = createRun(1, 'qin', 0);
    expect(ids(buildHud(host(null, 'title', { meta: m })))).toContain('btn-continue');
  });
  it('标题：给了要换到的语言才有换语言的按钮，字是那种语言自己的写法，按下去交回 act("lang", 语言)', () => {
    expect(ids(buildHud(host(null, 'title')))).not.toContain('btn-lang');
    const acts: [string, unknown][] = [];
    const act = (name: string, arg?: number | string): void => void acts.push([name, arg]);
    const tree = buildHud(host(null, 'title', { langSwitch: 'en', act }));
    expect(ids(tree)).toContain('btn-lang');
    const find = (n: UiNode): { onTap?: () => void; children?: readonly UiNode[] } | null => {
      const x = n as { id?: string; onTap?: () => void; children?: readonly UiNode[] };
      if (x.id === 'btn-lang') return x;
      for (const c of x.children ?? []) {
        const hit = find(c);
        if (hit !== null) return hit;
      }
      return null;
    };
    const btn = find(tree)!;
    expect((btn.children![0] as { text?: string }).text).toBe('English');
    btn.onTap!();
    expect(acts).toEqual([['lang', 'en']]);
    const zh = find(buildHud(host(null, 'title', { langSwitch: 'zh' })))!;
    expect((zh.children![0] as { text?: string }).text).toBe('中文');
    // 别的屏幕没有
    expect(ids(buildHud(host(createRun(3, 'egypt', 0), 'build', { langSwitch: 'en' })))).not.toContain('btn-lang');
  });
  it('换语言换到哪种：支持的语言里不是现在这种的那一个（只比主语言）', () => {
    expect(otherLanguage('zh', ['zh', 'en'])).toBe('en');
    expect(otherLanguage('en', ['zh', 'en'])).toBe('zh');
    expect(otherLanguage('zh-Hans-CN', ['zh', 'en'])).toBe('en');
    expect(otherLanguage('en', ['en'])).toBeNull();
  });
  it('建造：账、三个对手、手牌、开战；选中建筑出升级，有朝向的出转向；没开的地出扩地', () => {
    const run = createRun(3, 'egypt', 0);
    let got = ids(buildHud(host(run, 'build')));
    for (const id of ['ledger', 'oracle', 'chain', 'rivals', 'rival-0', 'rival-2', 'card-0', 'card-3', 'btn-redraw', 'btn-sell', 'btn-battle', `scout-${run.target}`]) expect(got).toContain(id);
    const b = run.board.hexes.findIndex((h) => h.card === 'barracks');
    got = ids(buildHud(host(run, 'build', { selectedHex: b })));
    for (const id of ['hexpanel', 'hex-name', 'btn-upgrade', 'btn-demolish']) expect(got).toContain(id);
    expect(got).not.toContain('btn-rotate');
    // 王城选得中，但没有拆除
    expect(ids(buildHud(host(run, 'build', { selectedHex: 0 })))).not.toContain('btn-demolish');
    // 点过一次「拆除」之后还是那个按钮（换成了确认的样子）
    expect(ids(buildHud(host(run, 'build', { selectedHex: b, demolishArmed: b })))).toContain('btn-demolish');
    const e = run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.card === null && h.terrain !== 'mountain');
    run.board.hexes[e]!.card = 'pyramid';
    run.board.hexes[e]!.level = 1;
    expect(ids(buildHud(host(run, 'build', { selectedHex: e })))).toContain('btn-rotate');
    got = ids(buildHud(host(run, 'build', { selectedHex: run.board.hexes.findIndex((h) => !h.unlocked) })));
    expect(got).toContain('btn-expand');
  });
  it('试放的预览、头顶的小牌子（⚡ 几次、能叠上去升级）', () => {
    const run = createRun(3, 'egypt', 0);
    const got = ids(buildHud(host(run, 'build', {
      preview: { hex: 1, x: 100, y: 100, dPower: 4, dGold: 0, dOracle: 0, dUnits: 4, dActs: 2, upgrade: false, half: false, oriented: true, traits: ['sun'], troops: [{ kind: 'line', d: 4 }], drop: null, spoil: null, recipes: [{ name: '不死豹神', have: 3, need: 3, done: true, lost: false }] },
      chips: [{ hex: 2, x: 200, y: 200, acts: 2, changed: true, traits: ['bronze', 'thunder'], stack: false, half: false, stackHalf: false, recipes: [{ name: '雷电金人', have: 2, need: 3, done: false, lost: false }], spoil: false }, { hex: 3, x: 300, y: 200, acts: 0, changed: false, traits: [], stack: true, half: false, stackHalf: true, recipes: [], spoil: false }, { hex: 4, x: 0, y: 0, acts: 0, changed: false, traits: [], stack: false, half: false, stackHalf: false, recipes: [], spoil: false },
        { hex: 5, x: 0, y: 0, acts: 0, changed: false, traits: [], stack: false, half: true, stackHalf: false, recipes: [], spoil: false }, { hex: 6, x: 0, y: 0, acts: 0, changed: false, traits: [], stack: false, half: false, stackHalf: false, recipes: [], spoil: true }],
    })));
    for (const id of ['preview', 'preview-acts', 'preview-recipe-0', 'acts-2', 'recipe-2-0', 'stack-3', 'half-5', 'spoil-at-6']) expect(got).toContain(id);
    expect(got).not.toContain('acts-3');
    expect(got).not.toContain('acts-4');
    // 拖着一座建筑的预览：没有变化也说一句
    const same = ids(buildHud(host(run, 'build', { preview: { hex: 1, x: 100, y: 100, dPower: 0, dGold: 0, dOracle: 0, dUnits: 0, dActs: 0, upgrade: false, half: false, oriented: false, traits: [], troops: [], drop: 'swap', spoil: null, recipes: [] } })));
    expect(same).toContain('preview-same');
    expect(same).not.toContain('preview-acts');
  });
  it('对手那一行写着今年缴获哪张牌、放到岛上会怎样；指着对手的预览；配方册', () => {
    const run = createRun(3, 'egypt', 0);
    let got = ids(buildHud(host(run, 'build')));
    for (const id of ['spoil-0', 'spoil-1', 'spoil-2', 'spoil-plan-0', 'btn-book', 'recipes']) expect(got).toContain(id);
    // 征服了的对手不再有牌可缴
    run.rivals[2]!.walls = 0;
    delete run.rivals[2]!.spoil;
    expect(ids(buildHud(host(run, 'build')))).not.toContain('spoil-2');
    got = ids(buildHud(host(run, 'build', { preview: { hex: 1, x: 100, y: 100, dPower: 6, dGold: 0, dOracle: 0, dUnits: 0, dActs: 2, upgrade: false, half: false, oriented: false, traits: [], troops: [], drop: null, spoil: { rival: 0, type: 'jaguar', level: 2, replaces: 'farm' }, recipes: [] } })));
    expect(got).toContain('preview-title');
    got = ids(buildHud(host(run, 'build', { book: true })));
    for (const id of ['book', 'book-undead', 'book-bazaar', 'btn-book-close']) expect(got).toContain(id);
  });
  it('仪式、开战、战报、战利品、结局、帮助', () => {
    const run = createRun(5, 'greece', 0);
    let got = ids(buildHud(host(run, 'ritual', { ritual: { total: 5, shown: 2, waves: 3 } })));
    expect(got).toContain('ritual-count');
    expect(got).not.toContain('hand');
    const b = beginBattle(run, false)!;
    got = ids(buildHud(host(run, 'battle', { battle: b })));
    for (const id of ['tug', 'btn-miracle', 'btn-speed']) expect(got).toContain(id);
    for (const u of b.units) u.hp = u.side === 1 ? 0.001 : 1e9;
    runBattle(b);
    const report = endBattle(run, b);
    got = ids(buildHud(host(run, 'report', { battle: b, report })));
    for (const id of ['report', 'report-title', 'report-grade', 'report-standing', 'report-left', 'btn-next']) expect(got).toContain(id);
    expect(report.grade).toBe('crush');
    // 兵力的账：两边战前 → 还剩，战前战力怎么拆的，出兵最多的几路；赢了没有"对手还剩多少"那一句
    for (const id of ['report-power-0', 'report-power-1', 'report-split', 'report-squad-0']) expect(got).toContain(id);
    expect(got).not.toContain('report-need');
    expect(textOf(buildHud(host(run, 'report', { battle: b, report })), 'report-power-1')).toMatch(/还剩 0$/);
    got = ids(buildHud(host(run, 'loot')));
    // 大胜：败者的四张专属牌加两张普通牌
    for (const id of ['loot', 'loot-0', 'loot-2', 'loot-5', 'btn-cash']) expect(got).toContain(id);
    run.phase = 'won';
    got = ids(buildHud(host(run, 'end')));
    for (const id of ['end', 'end-title', 'btn-again']) expect(got).toContain(id);
    expect(ids(buildHud(host(run, 'build', { help: true })))).toContain('btn-close');
  });
  it('试放的浮窗：头一行说后果（多了哪种兵），战力差只给三档的箭头；按住 Alt 才出精确的数；?hover=exact 是改之前的那一版', () => {
    const run = createRun(3, 'egypt', 0);
    // 现在的战力按 1000 算：涨 2%、5%、20% 各是一档
    const ev = { ...evalPlayer(run), power: 1000 };
    const pv = (dPower: number): Preview => ({ hex: 1, x: 100, y: 100, dPower, dGold: 0, dOracle: 0, dUnits: 6, dActs: 0, upgrade: false, half: false, oriented: false, traits: [], troops: [{ kind: 'line', d: 8 }, { kind: 'guard', d: -2 }], drop: null, spoil: null, recipes: [] });
    let tree = buildHud(host(run, 'build', { ev, preview: pv(20) }));
    expect(textOf(tree, 'preview-what')).toBe('＋8 步兵 · －2 近卫');
    expect(textOf(tree, 'preview-power')).toBe('▲');
    expect(textOf(buildHud(host(run, 'build', { ev, preview: pv(50) })), 'preview-power')).toBe('▲▲');
    expect(textOf(buildHud(host(run, 'build', { ev, preview: pv(200) })), 'preview-power')).toBe('▲▲▲');
    expect(textOf(buildHud(host(run, 'build', { ev, preview: pv(-50) })), 'preview-power')).toBe('▼▼');
    // 不到一点的差不写战力那一行
    expect(ids(buildHud(host(run, 'build', { ev, preview: pv(0.2) })))).not.toContain('preview-power');
    // 按住 Alt：箭头后面跟上数
    tree = buildHud(host(run, 'build', { preview: pv(37), exactPower: true }));
    expect(textOf(tree, 'preview-power')).toMatch(/^▲+ \+37$/);
    // 改之前的那一版：没有头一行的后果，战力、人数各一行数字
    const classic = ids(buildHud(host(run, 'build', { preview: pv(37), exactPower: true, classicFloat: true })));
    expect(classic).not.toContain('preview-what');
    expect(classic).not.toContain('preview-power');
    // 对手那一行的预告也只给箭头
    expect(textOf(buildHud(host(run, 'build')), 'spoil-plan-0')).toMatch(/战力 [▲▼]+( ·|$)/);
    expect(textOf(buildHud(host(run, 'build', { exactPower: true })), 'spoil-plan-0')).toMatch(/战力 [▲▼]+ [+−]\d/);
    expect(powerStep(0.3, 1000)).toBe(0);
    expect(powerStep(1000 * POWER_STEPS[0] - 1, 1000)).toBe(1);
    expect(powerStep(1000 * POWER_STEPS[0] + 1, 1000)).toBe(2);
    expect(powerStep(-1000 * POWER_STEPS[1] - 1, 1000)).toBe(3);
  });
  it('输了的战报：写着对手还剩多少兵、相当于你战前兵力的百分之几', () => {
    const run = createRun(5, 'greece', 0);
    const b = beginBattle(run, false)!;
    for (const u of b.units) u.hp = u.side === 0 ? 0.001 : u.hp;
    for (const u of b.units) if (u.side === 0) u.dmg = 0;
    runBattle(b);
    const report = endBattle(run, b);
    expect(report.won).toBe(false);
    const tree = buildHud(host(run, 'report', { battle: b, report }));
    expect(ids(tree)).toContain('report-need');
    expect(textOf(tree, 'report-need')).toMatch(/^对手还剩 [\d,]+，相当于你战前兵力的 \d+%。$/);
    expect(textOf(tree, 'report-power-0')).toMatch(/还剩 0$/);
  });
});

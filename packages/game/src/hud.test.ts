import { describe, expect, it } from 'vitest';
import { cell } from '@dream/ui';
import type { UiNode } from '@dream/ui';
import { beginBattle, createMeta, createRun, endBattle, evalPlayer, evalRival, recipeStates, runBattle } from '@hex/kernel';
import type { Run } from '@hex/kernel';
import { buildHud } from './hud';
import type { HudHost, Screen } from './hud';

// 界面树在每个阶段都搭得出来、该有的控件都在（不起渲染器：只看树）。
function host(run: Run | null, screen: Screen, over: Partial<HudHost> = {}): HudHost {
  return {
    screen, help: false, meta: createMeta(), run, battle: null, report: null,
    ev: run !== null ? evalPlayer(run) : null, rivalEv: run !== null ? run.rivals.map((_, i) => evalRival(run, i)) : [],
    selectedCard: 0, selectedHex: -1, hoverHex: -1, dragging: -1, demolishArmed: -1, scouting: false, preview: null, mustering: false, musterBeat: 0, banners: [], chips: [], ritual: null, toast: null,
    recipes: run !== null ? recipeStates(run.board, run.empire, evalPlayer(run)) : [], book: false,
    spoils: run !== null ? run.rivals.map((rv) => (rv.spoil === undefined ? null : { type: rv.spoil, level: 1, hex: 1, replaces: null, dPower: 3, dActs: 1, recipes: [] })) : [],
    cells: { share: cell(0.5), miracle: cell(0), foeMiracle: cell(0) }, titleEmpire: 'egypt', titleDiff: 0, speed: 1, alive: [0, 0], battleSeconds: 0,
    hasIcon: () => false, act: () => undefined, ...over,
  };
}
function ids(n: UiNode, out: string[] = []): string[] {
  const x = n as { id?: string; children?: readonly UiNode[] };
  if (x.id !== undefined) out.push(x.id);
  for (const c of x.children ?? []) ids(c, out);
  return out;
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
      preview: { hex: 1, x: 100, y: 100, dPower: 4, dGold: 0, dOracle: 0, dUnits: 4, dActs: 2, upgrade: false, half: false, oriented: true, traits: ['sun'], drop: null, spoil: null, recipes: [{ name: '不死豹神', have: 3, need: 3, done: true, lost: false }] },
      chips: [{ hex: 2, x: 200, y: 200, acts: 2, changed: true, traits: ['bronze', 'thunder'], stack: false, half: false, stackHalf: false, recipes: [{ name: '雷电金人', have: 2, need: 3, done: false, lost: false }], spoil: false }, { hex: 3, x: 300, y: 200, acts: 0, changed: false, traits: [], stack: true, half: false, stackHalf: true, recipes: [], spoil: false }, { hex: 4, x: 0, y: 0, acts: 0, changed: false, traits: [], stack: false, half: false, stackHalf: false, recipes: [], spoil: false },
        { hex: 5, x: 0, y: 0, acts: 0, changed: false, traits: [], stack: false, half: true, stackHalf: false, recipes: [], spoil: false }, { hex: 6, x: 0, y: 0, acts: 0, changed: false, traits: [], stack: false, half: false, stackHalf: false, recipes: [], spoil: true }],
    })));
    for (const id of ['preview', 'preview-acts', 'preview-recipe-0', 'acts-2', 'recipe-2-0', 'stack-3', 'half-5', 'spoil-at-6']) expect(got).toContain(id);
    expect(got).not.toContain('acts-3');
    expect(got).not.toContain('acts-4');
    // 拖着一座建筑的预览：没有变化也说一句
    const same = ids(buildHud(host(run, 'build', { preview: { hex: 1, x: 100, y: 100, dPower: 0, dGold: 0, dOracle: 0, dUnits: 0, dActs: 0, upgrade: false, half: false, oriented: false, traits: [], drop: 'swap', spoil: null, recipes: [] } })));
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
    got = ids(buildHud(host(run, 'build', { preview: { hex: 1, x: 100, y: 100, dPower: 6, dGold: 0, dOracle: 0, dUnits: 0, dActs: 2, upgrade: false, half: false, oriented: false, traits: [], drop: null, spoil: { rival: 0, type: 'jaguar', level: 2, replaces: 'farm' }, recipes: [] } })));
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
    got = ids(buildHud(host(run, 'loot')));
    // 大胜：败者的四张专属牌加两张普通牌
    for (const id of ['loot', 'loot-0', 'loot-2', 'loot-5', 'btn-cash']) expect(got).toContain(id);
    run.phase = 'won';
    got = ids(buildHud(host(run, 'end')));
    for (const id of ['end', 'end-title', 'btn-again']) expect(got).toContain(id);
    expect(ids(buildHud(host(run, 'build', { help: true })))).toContain('btn-close');
  });
});

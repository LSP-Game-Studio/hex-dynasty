import { describe, expect, it } from 'vitest';
import { cell } from '@dream/ui';
import type { UiNode } from '@dream/ui';
import { beginBattle, createMeta, createRun, endBattle, evalPlayer, evalRival, runBattle } from '@hex/kernel';
import type { Run } from '@hex/kernel';
import { buildHud } from './hud';
import type { HudHost, Screen } from './hud';

// 界面树在每个阶段都搭得出来、该有的控件都在（不起渲染器：只看树）。
function host(run: Run | null, screen: Screen, over: Partial<HudHost> = {}): HudHost {
  return {
    screen, help: false, meta: createMeta(), run, battle: null, report: null,
    ev: run !== null ? evalPlayer(run) : null, rivalEv: run !== null ? run.rivals.map((_, i) => evalRival(run, i)) : [],
    selectedCard: 0, selectedHex: -1, hoverHex: -1, moving: -1, scouting: false, preview: null, toast: null,
    cells: { share: cell(0.5), strike: cell(0), foeStrike: cell(0) }, titleDoctrine: 'forge', titleTier: 0, speed: 1, alive: [0, 0], battleSeconds: 0,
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
  it('标题：四个主义、五档难度（没解锁的是灰的）、开始', () => {
    const got = ids(buildHud(host(null, 'title')));
    for (const id of ['doc-forge', 'doc-swarm', 'doc-tech', 'doc-gold', 'tier-0', 'tier-4', 'btn-start']) expect(got).toContain(id);
    expect(got).not.toContain('btn-continue');
    const m = createMeta();
    m.run = createRun(1, 'gold', 0);
    expect(ids(buildHud(host(null, 'title', { meta: m })))).toContain('btn-continue');
  });
  it('建造：账、三个对手、手牌、开战；选中一格出升级 / 推进时代 / 移位；没开的地出扩地', () => {
    const run = createRun(3, 'swarm', 0);
    let got = ids(buildHud(host(run, 'build')));
    for (const id of ['ledger', 'rivals', 'rival-0', 'rival-2', 'card-0', 'card-3', 'btn-redraw', 'btn-sell', 'btn-battle', `scout-${run.target}`]) expect(got).toContain(id);
    const b = run.board.hexes.findIndex((h) => h.district === 'barracks');
    got = ids(buildHud(host(run, 'build', { selectedHex: b })));
    for (const id of ['hexpanel', 'btn-upgrade', 'btn-modernize', 'btn-move']) expect(got).toContain(id);
    got = ids(buildHud(host(run, 'build', { selectedHex: run.board.hexes.findIndex((h) => !h.unlocked) })));
    expect(got).toContain('btn-expand');
    got = ids(buildHud(host(run, 'build', { preview: { hex: 1, x: 100, y: 100, dPower: 4, dGold: 0, dSci: 0, dUnits: 4, triangle: '营田学三角', upgrade: false } })));
    expect(got).toContain('preview');
    expect(got).toContain('preview-triangle');
  });
  it('开战、战报、战利品、结局、帮助', () => {
    const run = createRun(5, 'tech', 0);
    const b = beginBattle(run, false)!;
    let got = ids(buildHud(host(run, 'battle', { battle: b })));
    for (const id of ['tug', 'btn-strike', 'btn-merc', 'btn-bribe', 'btn-speed']) expect(got).toContain(id);
    for (const u of b.units) u.hp = u.side === 1 ? 0.001 : 1e9;
    runBattle(b);
    const report = endBattle(run, b);
    got = ids(buildHud(host(run, 'report', { battle: b, report })));
    expect(got).toContain('report');
    expect(got).toContain('btn-next');
    got = ids(buildHud(host(run, 'loot')));
    for (const id of ['loot', 'loot-0', 'loot-2', 'btn-cash']) expect(got).toContain(id);
    run.phase = 'won';
    expect(ids(buildHud(host(run, 'end')))).toContain('btn-again');
    expect(ids(buildHud(host(run, 'build', { help: true })))).toContain('help');
  });
});

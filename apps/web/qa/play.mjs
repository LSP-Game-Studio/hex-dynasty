// 整套流程的自检：起 Vite、无头 Chrome 打开游戏，照着真人的操作走（鼠标点界面上的按钮和岛上的格子、键盘按快捷键）：
//   A 标题：换主义、开始
//   B 建造：指着空地看预览 → 点下去放牌 → 用三张牌凑一个三角 → 选中建筑升级、推进时代、移位 → 换牌、卖牌、扩地 → 换对手、侦察
//   C 开战：点战场放统帅技、叫佣兵、收买、倍速；输一场（掉一颗心、对手不长）；赢一场（拆一道墙、战利品三选一）
//   D 存档：建造阶段刷新页面，接着上一局
//   E 结局：只差最后一仗的局，打赢 → 天下一统、解锁下一档难度
//   F 后期的大场面：两边各长八年，开战，量帧时间
// 每一步对一下状态（window.__game.state()），关键画面截图到 apps/web/qa/out/。
// 调试接口只用来摆场面（cheat.hand 给指定的牌、cheat.win / lose 定输赢、cheat.grow 快进）；操作本身走的是真实的输入。
// 用法：node apps/web/qa/play.mjs [--headed] [--size 1600x900]
import { sleep, start } from './lib.mjs';

const argv = process.argv.slice(2);
const sizeArg = argv.includes('--size') ? argv[argv.indexOf('--size') + 1] : '1600x900';
const [width, height] = sizeArg.split('x').map(Number);
const tagOf = `${width}`;
const q = await start({ width, height, headed: argv.includes('--headed') });
const st = () => q.state();
const shot = (n) => q.shot(`${tagOf}-${n}`);
const empties = (s) => s.run.hexes.map((h, i) => (i > 0 && h.unlocked && h.district === null && h.buildable ? i : -1)).filter((i) => i > 0);

try {
  // ───── A 标题 ─────
  await q.open('fresh=1&mute=1&seed=7');
  let s = await st();
  q.check('开在标题画面上', s.screen === 'title' && s.run === null);
  await shot('01-title');
  await q.click('doc-swarm');
  await q.click('doc-forge');
  await q.click('btn-help', 250);
  q.check('"怎么玩"打得开', (await st()).help === true);
  await shot('02-help');
  await q.key('Escape', 250);
  q.check('Esc 关掉它', (await st()).help === false);
  await q.click('btn-start', 900);
  s = await st();
  q.check('开始：进了建造，手里四张牌，三颗心', s.screen === 'build' && s.run.hand.length === 4 && s.run.hearts === 3 && s.run.doctrine === 'forge', JSON.stringify(s.run.hand));
  q.check('开局没有三角', s.ev.triangles.length === 0);
  await shot('03-build');

  // ───── B 建造 ─────
  // 扩地：点一块没开的地（内圈的六格凑不出三角——每个三角都要用到一格外圈）
  await q.cheat('gold', 400);
  const barracks = s.run.hexes.findIndex((h) => h.district === 'barracks');
  const triples = await q.page.evaluate(() => window.__game.triples());
  const wantArc = triples.find((t) => t.includes(barracks) && t.every((i) => s.run.hexes[i].buildable));
  const locked = wantArc !== undefined ? wantArc.find((i) => !s.run.hexes[i].unlocked) : s.run.hexes.findIndex((h) => !h.unlocked);
  await q.key('Escape', 150);
  await q.clickHex(locked, 300);
  q.check('点一块没开的地：选中它，面板上有"扩地"', (await st()).selectedHex === locked && (await q.page.evaluate(() => window.__game.find('btn-expand'))) !== null);
  await q.click('btn-expand', 500);
  s = await st();
  q.check('扩地：开了相连的三格，花了金币', s.run.hexes.filter((h) => h.unlocked).length === 10 && s.run.expands === 1 && s.run.gold < 400);
  await shot('03b-expanded');
  // 找一个含兵营、另外两格都是空地的三格；没有就找三格全是空地的
  const free = new Set(empties(s));
  let tri = triples.find((t) => t.includes(barracks) && t.filter((i) => free.has(i)).length === 2);
  let plan;
  if (tri) plan = [['farm', tri.find((i) => i !== barracks)], ['academy', tri.filter((i) => i !== barracks)[1]]];
  else {
    tri = triples.find((t) => t.every((i) => free.has(i)));
    plan = [['barracks', tri[0]], ['farm', tri[1]], ['academy', tri[2]]];
  }
  await q.cheat('hand', [...plan.map((p) => p[0]), 'tower']);
  // 指着第一块要放的地：出预览
  await q.hoverHex(plan[0][1], 350);
  s = await st();
  q.check('指着空地：浮出"放这里会怎样"', s.preview !== null && s.preview.hex === plan[0][1] && (await q.page.evaluate(() => window.__game.find('preview'))) !== null, JSON.stringify(s.preview));
  await shot('04-preview');
  const powerBefore = s.ev.power;
  await q.clickHex(plan[0][1], 350);
  s = await st();
  q.check('点下去：牌放下了，手里少一张', s.run.hexes[plan[0][1]].district === plan[0][0] && s.run.hand.length === plan.length, `${s.run.hexes[plan[0][1]].district}`);
  for (let k = 1; k < plan.length - 1; k++) await q.clickHex(plan[k][1], 300);
  // 最后一格：预览里应当写着凑成三角
  await q.hoverHex(plan[plan.length - 1][1], 350);
  s = await st();
  q.check('凑三角的最后一格：预览里写着三角的名字', s.preview !== null && typeof s.preview.triangle === 'string', JSON.stringify(s.preview));
  await shot('05-preview-triangle');
  await q.clickHex(plan[plan.length - 1][1], 500);
  s = await st();
  q.check('凑成了一个三角，战力涨了', s.ev.triangles.length === 1 && s.ev.power > powerBefore, `${powerBefore.toFixed(1)} → ${s.ev.power.toFixed(1)}`);
  await shot('06-triangle');
  // 山岭上放不了
  const mountain = s.run.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.terrain === 'mountain');
  if (mountain > 0) {
    await q.clickHex(mountain, 250);
    s = await st();
    q.check('山岭上放不了牌', s.run.hexes[mountain].district === null && s.run.hand.length === 1);
  }
  // 选中兵营：升级、推进时代、移位
  const b = (await st()).run.hexes.findIndex((h) => h.district === 'barracks');
  await q.cheat('gold', 400);
  await q.cheat('science', 60);
  await q.key('Escape', 150);
  await q.clickHex(b, 300);
  s = await st();
  q.check('点已有的建筑：选中它', s.selectedHex === b);
  await q.click('btn-upgrade', 300);
  s = await st();
  q.check('升一级：花了金币', s.run.hexes[b].level === 2 && s.run.gold < 400, `gold=${s.run.gold}`);
  await q.click('btn-modernize', 400);
  s = await st();
  q.check('推进时代：花了科研，这一格到了铁骑时代', s.run.hexes[b].era === 2 && s.run.science < 60, `science=${s.run.science}`);
  await shot('07-modernized');
  const dest = empties(s).find((i) => !tri.includes(i)) ?? empties(s)[0];
  if (dest !== undefined) {
    await q.click('btn-move', 250);
    q.check('点"移位"：拎起来了', (await st()).moving === b);
    await q.clickHex(dest, 350);
    s = await st();
    q.check('点空地：搬过去了，等级和时代跟着走', s.run.hexes[dest].district === 'barracks' && s.run.hexes[dest].level === 2 && s.run.hexes[dest].era === 2 && s.run.hexes[b].district === null);
  }
  // 卖牌、换牌
  const goldA = (await st()).run.gold;
  await q.click('card-0', 200);
  await q.click('btn-sell', 250);
  s = await st();
  q.check('卖牌：少一张、多几个金币', s.run.hand.length === 0 && s.run.gold > goldA);
  await q.click('btn-redraw', 300);
  s = await st();
  q.check('换牌：抽了三张，花了金币', s.run.hand.length === 3 && s.run.redraws === 1);
  // 换对手、侦察
  const other = [0, 1, 2].find((i) => i !== s.run.target);
  await q.click(`rival-${other}`, 300);
  s = await st();
  q.check('点对手的名字：换了目标', s.run.target === other);
  await q.click(`scout-${other}`, 1400);
  q.check('侦察：镜头去看它的城', (await st()).scouting === true);
  await shot('09-scout');
  await q.key('Escape', 900);
  q.check('Esc 回自己的岛', (await st()).scouting === false);

  // ───── C 开战 ─────
  await q.cheat('gold', 300);
  await q.click('btn-battle', 2600);
  s = await st();
  q.check('开战：两边都有兵上场', s.screen === 'battle' && s.battle.alive[0] > 0 && s.battle.alive[1] > 0, JSON.stringify(s.battle.alive));
  await shot('10-battle');
  await q.cheat('strikeReady');
  await sleep(150);
  const aim = await q.page.evaluate(() => window.__game.fieldScreen(20, 0));
  await q.clickAt(aim.x, aim.y, 250);
  s = await st();
  q.check('攒满了点战场：统帅技放出去了', s.battle.strike < 50, `strike=${s.battle.strike.toFixed(0)}`);
  await shot('11-strike');
  const g0 = s.run.gold;
  await q.click('btn-merc', 250);
  s = await st();
  q.check('叫佣兵：花了金币、这一场的次数用掉了', s.battle.mercLeft === 0 && s.run.gold < g0, `gold ${g0} → ${s.run.gold}`);
  await q.click('btn-bribe', 250);
  s = await st();
  q.check('收买：次数用掉了', s.battle.bribeLeft === 0);
  await q.click('btn-speed', 150);
  q.check('倍速切到 2×', (await st()).speed === 2);
  await q.click('btn-speed', 150);
  await shot('12-battle-mercs');
  // 输一场
  const rivalPower = (await st()).run.rivals.map((r) => r.power);
  await q.cheat('lose');
  await q.waitFor(() => window.__game.state().screen === 'report', 30000);
  s = await st();
  q.check('输了：战报写着败，掉一颗心', s.report.won === false && s.run.hearts === 2 && s.run.year === 2);
  await shot('13-report-lost');
  await q.click('btn-next', 600);
  s = await st();
  q.check('输的那一年对手不长；照常发牌，回到建造', s.screen === 'build' && s.run.rivals.every((r, i) => Math.abs(r.power - rivalPower[i]) < 1e-6) && s.run.hand.length > 3);
  // 赢一场
  const target = s.run.target;
  await q.key('Space', 2200);
  await q.cheat('win');
  await q.waitFor(() => window.__game.state().screen === 'report', 30000);
  s = await st();
  q.check('赢了：对手少一道墙', s.report.won === true && s.run.rivals[target].walls === 3 && s.run.wins === 1);
  await shot('14-report-won');
  await q.key('Enter', 600);
  s = await st();
  q.check('战利品三选一，头一张是败者的专属建筑', s.screen === 'loot' && s.run.loot.length === 3);
  await shot('15-loot');
  const first = s.run.loot[0];
  await q.click('loot-0', 400);
  s = await st();
  q.check('拿了：牌进了手里，进入下一年', s.screen === 'build' && s.run.hand.includes(first) && s.run.year === 3);

  // ───── D 存档 ─────
  await q.open('mute=1&seed=11');
  await q.page.evaluate(() => localStorage.clear());
  await q.open('mute=1&seed=11');
  await q.click('btn-start', 700);
  s = await st();
  const spot = empties(s)[0];
  await q.clickHex(spot, 350);
  const placed = (await st()).run.hexes[spot].district;
  await q.open('mute=1&seed=11');
  s = await st();
  q.check('刷新之后标题上有"继续上一局"', s.screen === 'title' && s.saved === true && (await q.page.evaluate(() => window.__game.find('btn-continue'))) !== null);
  await q.click('btn-continue', 700);
  s = await st();
  q.check('接着上一局：刚才放的建筑还在', s.screen === 'build' && s.run.hexes[spot].district === placed && placed !== null, `${placed}`);

  // ───── E 结局 ─────
  await q.cheat('almostWon');
  await q.key('Space', 2000);
  await q.cheat('win');
  await q.waitFor(() => window.__game.state().screen === 'report', 30000);
  await q.key('Enter', 700);
  s = await st();
  q.check('打下最后一仗：天下一统，解锁下一档难度', s.screen === 'end' && s.run.phase === 'won' && s.unlocked === 1 && s.best.forge === 0);
  await shot('16-end');
  await q.key('Enter', 500);
  s = await st();
  const tier1 = await q.page.evaluate(() => window.__game.find('tier-1'));
  q.check('回到标题：第二档能选了，打完的局不再留着', s.screen === 'title' && tier1 !== null && tier1.disabled === false && s.saved === false);
  await q.page.evaluate(() => localStorage.clear());

  // ───── F 后期的大场面 ─────
  await q.open('fresh=1&mute=1&seed=5');
  await q.click('doc-swarm');
  await q.click('btn-start', 700);
  await q.cheat('grow', 9);
  await sleep(500);
  s = await st();
  await shot('17-late-build');
  await q.key('Space', 4000);
  s = await st();
  const perf = await q.page.evaluate(() => window.__game.perf());
  q.check('后期开战：两边加起来两百个兵以上，帧时间稳', s.battle.units >= 200 && perf.frameMs < 20, `兵 ${s.battle.units}，帧 ${perf.frameMs.toFixed(1)} ms（最慢 ${perf.worstMs.toFixed(1)}），绘制 ${perf.drawCalls} 次，实例 ${perf.instances}，三角 ${perf.triangles}`);
  await shot('18-late-battle');
  await sleep(5000);
  await shot('19-late-battle-2');
  q.check('控制台没有报错', q.problems.filter((p) => p.startsWith('[')).length === 0, q.problems.filter((p) => p.startsWith('[')).join(' | '));
} catch (e) {
  q.check(`流程中断：${e.message}`, false);
  await shot('99-failure').catch(() => {});
}

console.log(q.log.join('\n'));
const failed = q.log.filter((l) => l.startsWith('✗')).length;
console.log(failed === 0 ? `\n全部通过（${sizeArg}）。截图 ${q.shots.length} 张在 apps/web/qa/out/` : `\n${failed} 项没过（${sizeArg}）`);
await q.close();
process.exit(failed === 0 ? 0 : 1);

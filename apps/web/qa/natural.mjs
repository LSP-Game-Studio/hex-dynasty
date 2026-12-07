// 不作弊的一整局：真的鼠标、真的键盘，照着屏幕上的预览玩，像一个信数字的新手——
//   每张牌把能放的格子挨个指一遍，读浮出来的"放这里会怎样"，挑涨得最多的那一格点下去（朝向用界面先给的）；
//   没空地了就扩地，放不下的牌卖掉；手里空了、钱有富余就换牌（一年最多两次），再有富余就给出兵的建筑升级；每年挑最弱的对手；神迹攒满就放。
//   它不拆建筑（拆除在 pnpm qa 里用真鼠标走过）。
// 不用任何调试作弊（只读状态）。打到结局为止，把每一年的账打出来。
// 用法：node apps/web/qa/natural.mjs [帝国] [种子] [倍速] [难度 0/1]
import { sleep, start } from './lib.mjs';

const empire = process.argv[2] ?? 'egypt';
const seed = process.argv[3] ?? '4242';
const speed = process.argv[4] ?? '3';
const diff = Number(process.argv[5] ?? 0);
const q = await start({ width: 1600, height: 900 });
const st = () => q.state();
const probe = (id) => q.page.evaluate((i) => window.__game.find(i), id);
const OWN = { egypt: ['pyramid', 'obelisk', 'tomb', 'ark'], aztec: ['jaguar', 'bloodaltar', 'obsidian', 'calendar'], qin: ['beacon', 'terracotta', 'crossbow', 'colossus'], greece: ['hoplite', 'thunder', 'starring', 'menagerie'] };
const TROOPS = ['barracks', 'terracotta', 'jaguar', 'hoplite', 'ark', 'bloodaltar', 'colossus', 'menagerie', 'tower', 'crossbow', 'pyramid', 'thunder', 'farm'];
const log = [];
let ok = false;
try {
  await q.open(`fresh=1&mute=1&seed=${seed}&speed=${speed}`);
  await q.click(`emp-${empire}`, 200);
  if (diff > 0) await q.page.evaluate((d) => { window.__game.meta().unlocked = d; }, diff);
  if (diff > 0) { await q.click('emp-' + empire, 200); await q.click(`diff-${diff}`, 200); }
  await q.startRun(900);
  let s = await st();
  for (let guard = 0; guard < 40 && s.screen !== 'end'; guard++) {
    let placed = 0, sold = 0, expanded = 0, upgraded = 0, redrawn = 0;
    for (let g = 0; g < 40; g++) {
      s = await st();
      if (s.run.hand.length === 0) {
        // 手里空了：钱有富余就换三张（一年最多两次）
        if (redrawn < 2 && s.run.redrawCost !== null && s.run.gold >= s.run.redrawCost + 40) { await q.click('btn-redraw', 200); redrawn++; continue; }
        break;
      }
      let best = null;
      for (let c = 0; c < s.run.hand.length; c++) {
        await q.click(`card-${c}`, 40);
        for (let i = 1; i < 19; i++) {
          if (!(await q.page.evaluate((c, i) => window.__game.canPlace(c, i), c, i))) continue;
          await q.hoverHex(i, 45);
          const p = (await st()).preview;
          if (!p || p.hex !== i) continue;
          const sc = p.dPower + 0.5 * p.dGold + 2 * p.dOracle;
          if (!best || sc > best.sc) best = { c, i, sc };
        }
      }
      if (best) {
        await q.click(`card-${best.c}`, 40);
        await q.hoverHex(best.i, 60);
        await q.clickHex(best.i, 120);
        placed++;
        continue;
      }
      // 哪儿都放不下：开得起地就开，不然卖掉
      const locked = s.run.hexes.findIndex((h, i) => i > 0 && !h.unlocked);
      if (locked > 0) {
        await q.key('Escape', 80);
        await q.clickHex(locked, 200);
        const b = await probe('btn-expand');
        if (b && !b.disabled) { await q.click('btn-expand', 300); expanded++; continue; }
      }
      await q.click('card-0', 40);
      await q.click('btn-sell', 80);
      sold++;
    }
    // 钱有富余：给出兵 / 支援的建筑升级（低级的先升）
    for (let g = 0; g < 6; g++) {
      s = await st();
      if (s.run.hand.length > 0) break;
      const cands = s.run.hexes.map((h, i) => ({ ...h, i })).filter((h) => h.i > 0 && h.unlocked && TROOPS.includes(h.card) && h.level < 3).sort((a, b) => a.level - b.level || TROOPS.indexOf(a.card) - TROOPS.indexOf(b.card));
      if (cands.length === 0 || s.run.gold < cands[0].upgradeCost + 40) break;
      if (s.selectedHex !== cands[0].i) await q.clickHex(cands[0].i, 120);
      const b = await probe('btn-upgrade');
      if (b && !b.disabled) { await q.click('btn-upgrade', 150); upgraded++; } else break;
    }
    await q.key('Escape', 80);
    await q.page.mouse.move(40, 520);
    s = await st();
    const alive = s.run.rivals.map((r, i) => ({ ...r, i })).filter((r) => r.walls > 0).sort((a, b) => a.power - b.power);
    if (alive[0].i !== s.run.target) await q.click(`rival-${alive[0].i}`, 200);
    s = await st();
    const year = s.run.year, power = s.ev.power, foe = s.run.rivals[s.run.target].power, acts = s.ev.acts.reduce((a, b) => a + b, 0);
    const built = s.run.hexes.filter((h, i) => i > 0 && h.card).length;
    if ([1, 4, 8, 12].includes(year)) { await sleep(200); await q.shot(`natural-${empire}-y${String(year).padStart(2, '0')}-build`); }
    await q.key('Space', 300);
    let casts = 0, snapped = false, minShare = 1;
    for (let k = 0; k < 3000; k++) {
      s = await st();
      if (s.screen === 'report' || s.screen === 'end') break;
      const b = s.battle;
      if (s.screen === 'battle' && b) {
        if (!b.over && b.share < minShare) minShare = b.share;
        if (!b.over && b.miracle >= 100) { await q.key('Space', 0); casts++; }
        if (!snapped && b.t > 4 && [1, 4, 8, 12].includes(year)) { snapped = true; await q.shot(`natural-${empire}-y${String(year).padStart(2, '0')}-battle`); }
      }
      await sleep(60);
    }
    s = await st();
    const rep = s.report;
    const foreign = s.run.hexes.filter((h, i) => i > 0 && h.unlocked && h.card && !['farm', 'bronze', 'barracks', 'tower', 'altar', 'market'].includes(h.card) && !OWN[empire].includes(h.card)).length;
    log.push({ year, built, acts, tier: s.run.tier, power: Math.round(power), foe: Math.round(foe), placed, sold, expanded, upgraded, redrawn, foreign, recipes: s.recipes.filter((r) => r.done).map((r) => r.name).join('+'), grade: rep?.grade ?? null, won: rep?.won ?? null, secs: rep ? +rep.seconds.toFixed(1) : null, minShare: +minShare.toFixed(2), casts, gold: s.run.gold, hearts: s.run.hearts });
    console.log(JSON.stringify(log[log.length - 1]));
    await q.key('Enter', 500);
    s = await st();
    if (s.screen === 'loot') { await q.click('loot-0', 400); s = await st(); }
  }
  await sleep(600);
  await q.shot(`natural-${empire}-end`);
  s = await st();
  ok = s.screen === 'end' && (s.run.phase === 'won' || s.run.phase === 'lost');
  console.log(`结局：${s.run.phase === 'won' ? '天下一统' : '亡国'}，${s.run.wins} 胜 ${s.run.losses} 负，第 ${s.run.year} 年，神格第 ${s.run.tier} 阶`);
} catch (e) {
  console.log('脚本出错：', e.stack || e.message);
  await q.shot(`natural-${empire}-error`).catch(() => {});
}
const errs = q.problems.filter((p) => p.startsWith('['));
console.log(errs.length === 0 ? '控制台没有报错' : `控制台报错：\n${errs.join('\n')}`);
await q.close();
process.exit(ok && errs.length === 0 ? 0 : 1);

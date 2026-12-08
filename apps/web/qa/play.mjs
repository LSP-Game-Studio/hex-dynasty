// 整套流程的自检：起 Vite、无头 Chrome 打开游戏，照着真人的操作走（鼠标点界面上的按钮和岛上的格子、按住拖、键盘按快捷键）：
//   A 标题：换帝国、看帮助、开始（先是开局三选一）
//   B 建造：指着空地看预览（⚡ 连锁 +N、头顶的小牌子）→ 放牌 → 有朝向的牌先转再放、放下再转 → 扩地
//           → 两座同名同级的拖到一起合并 → 拖到空地搬走、拖到别的建筑上互换（不花钱，拖着就有预览）→ 同名牌叠上去（头顶冒 ⬆；二级上先攒半级 ★★◐，再一张才到三级）→ 花钱升级
//           → 拆除（点两次才真拆、Esc 取消、王城拆不了、拆完那一格能再放牌、头顶的 ⚡ 当场跟着变）→ 换牌（越换越贵）、卖牌 → 换对手、侦察
//           → 右上每个对手今年掉哪张牌（年初就定了）；鼠标指着一个对手，岛上演出缴获那张牌放哪、会怎样
//   C 开战：战前连锁演一两秒 → 出营列阵（出营、推进、两军列阵，开打时镜头才绕到侧面；每队兵头顶有旗）→ 战场；兵带骨骼、分三档破损；点战场放神迹、倍速；
//           输一场（掉一颗心、对手不长）；大胜一场（拆一道墙，败者的四张专属牌随你挑，头一张是年初预告的那张）；险胜、惜败各一场（战报写着哪一档）
//   D 存档：建造阶段刷新页面，接着上一局；上一版的存档（没有预告）接着玩；再旧的不认
//   I 配方册：凑到一半挂牌子、手里补得上缺口的牌有标记、试放时预览说"成了"、放下去主角那座建筑多一截；B 翻配方册
//   E 四个帝国的神迹各放一次
//   F 五套招牌连锁：摆好的阵型，核对脉冲、词条、召出来的东西，各截仪式和开战两张
//   G 结局：只差最后一仗的局，打赢 → 天下一统、解锁下一档难度
//   H 后期的大场面：两边各长十几年、步兵再乘四倍凑满一边 150 个，开战，量帧时间
//   J 沙盘（战场是平的、有山有水、按四个帝国铺）；?hover=exact 的浮窗是改之前的那一版
//   浮窗和战报的新东西夹在 B、C 里：浮窗头一行说后果、战力差是箭头（按住 Alt 出数）；战报的兵力账、出兵最多的几路
// 每一步对一下状态（window.__game.state()），关键画面截图到 apps/web/qa/out/。
// 调试接口只用来摆场面（cheat.hand 给指定的牌、cheat.win / lose 定输赢、cheat.grow 快进、cheat.preset 摆阵）；操作本身走的是真实的输入。
// 兵的造型和动作另有三个只截图、不断言的脚本：troops.mjs（阅兵）、motion.mjs（放慢了连拍）、muster.mjs（出营列阵四拍）。
// 用法：node apps/web/qa/play.mjs [--headed] [--size 1600x900]
import { HEX_QR, dragHex, neighbors, sleep, start } from './lib.mjs';

const argv = process.argv.slice(2);
const sizeArg = argv.includes('--size') ? argv[argv.indexOf('--size') + 1] : '1600x900';
const [width, height] = sizeArg.split('x').map(Number);
const tagOf = `${width}`;
const q = await start({ width, height, headed: argv.includes('--headed') });
const st = () => q.state();
const shot = (n) => q.shot(`${tagOf}-${n}`);
const probe = (id) => q.page.evaluate((i) => window.__game.find(i), id);
const empties = (s) => s.run.hexes.map((h, i) => (i > 0 && h.unlocked && h.card === null && h.buildable ? i : -1)).filter((i) => i > 0);
const hexOf = (s, card) => s.run.hexes.findIndex((h) => h.unlocked && h.card === card);
const toBattle = async () => {
  await q.key('Space', 200);
  await q.waitFor(() => window.__game.state().screen === 'battle', 20000);
};
const finish = async (how) => {
  await q.cheat(how);
  await q.waitFor(() => window.__game.state().screen === 'report', 30000);
};
/** 摆一个指定的结局：赢的一方每个兵剩 share 的血，输的一方一碰就倒、伤不了人（连岛上的支援也撤掉） */
const finishWith = async (winner, share) => {
  await q.page.evaluate((w, sh) => {
    const b = window.__game.battle();
    for (const u of b.units) {
      if (u.side === w) u.hp = u.maxHp * sh;
      else { u.hp = 0.001; u.dmg = 0; u.revive = 0; u.shield = 0; }
    }
    const lose = b.sides[1 - w];
    lose.towers = []; lose.pyramids = []; lose.bolts = []; lose.calendars = []; lose.miracle = -1e9;
  }, winner, share);
  await q.waitFor(() => window.__game.state().screen === 'report', 40000);
};
/** 战场上的兵有几成落在画面中间那一块（左右各留一成、上下各留 12%） */
const centralShare = () => q.page.evaluate(() => {
  const g = window.__game, b = g.battle();
  let n = 0, inside = 0;
  for (const u of b.units) {
    const p = g.fieldScreen(u.x, u.z);
    n++;
    if (p.x > 0.1 * innerWidth && p.x < 0.9 * innerWidth && p.y > 0.12 * innerHeight && p.y < 0.88 * innerHeight) inside++;
  }
  return n === 0 ? 0 : inside / n;
});
/** 两个角度差多少（折到 ±π 里） */
const angleGap = (x, y) => Math.abs(((((x - y + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI);
/** 不占道的兵（巨像、胡狼守卫散在阵前，豹武士分在两翼）：比左右对应的时候不算 */
const LOOSE = ['colossus', 'sphinx', 'serpent', 'hydra', 'anubis', 'jaguar'];
/**
 * 等出营列阵的三拍，各截一张；返回"两军列阵"那一拍里兵在画面中间的比例。
 * 顺带查：机位在自己军队的身后（打中间的对手不转、打两侧的转 38°），三拍之间不再转；每一队兵头顶有旗，
 * 旗上的人数是规则里的真人数，战力最高的一队是金旗；岛上靠左的兵营，旗也在左；列阵那一拍对手的旗也在。
 */
const musterBeats = async (tag) => {
  let share = 0, yaw1 = 0;
  for (const beat of [1, 2, 3]) {
    await q.waitFor((k) => window.__game.state().musterBeat === k, 20000, beat);
    await sleep(beat === 3 ? 300 : 520);
    const m = await st();
    const pf = await q.page.evaluate(() => window.__game.perf());
    q.check(`${tag}出营列阵第 ${beat} 拍：${['出营（各座兵营排成纵队走出来）', '推进（镜头只平移，跟到阵位）', '两军列阵（站定对峙）'][beat - 1]}，还没开打`, m.screen === 'ritual' && m.musterBeat === beat && m.battle.t === 0 && pf.units > 0, `beat ${m.musterBeat}，画面上 ${pf.units} 个兵，t=${m.battle.t}`);
    const mine = m.banners.filter((x) => x.side === 0), theirs = m.banners.filter((x) => x.side === 1);
    if (beat === 1) {
      const want = ([38, 0, -38][m.run.target] * Math.PI) / 180;
      yaw1 = pf.troops.yaw;
      q.check(`${tag}出营：机位在自己军队的身后，顺着进攻的方向看（打中间的对手不转，打两侧的转 38°）`, angleGap(pf.troops.yaw, want) < 0.12, `朝向 ${((pf.troops.yaw * 180) / Math.PI).toFixed(0)}°，该是 ${((want * 180) / Math.PI).toFixed(0)}°`);
      q.check(`${tag}出营：走出来的兵头顶有旗`, mine.length > 0 && mine.every((x) => !x.small), `${mine.length} 面`);
    } else {
      q.check(`${tag}第 ${beat} 拍镜头没有再转`, angleGap(pf.troops.yaw, yaw1) < 0.06, `${((pf.troops.yaw * 180) / Math.PI).toFixed(1)}° 对 ${((yaw1 * 180) / Math.PI).toFixed(1)}°`);
    }
    if (beat === 2) {
      // 这一仗真上场的各队（大场面那一项把步兵乘了几倍，和建造时的账不一样）
      const squads = await q.page.evaluate(() => window.__game.battle().sides[0].squads.map((x) => ({ kind: x.kind, count: x.count, from: x.from })));
      q.check(`${tag}旗上的人数是规则里的真人数，战力最高的一队是金旗`, mine.length > 0 && mine.every((x) => squads[x.squad] !== undefined && x.count === Math.round(squads[x.squad].count)) && mine.filter((x) => x.gold).length === 1, mine.map((x) => `${x.card}×${x.count}${x.gold ? '金' : ''}`).join(' '));
      // 岛上靠左的兵营，兵（和旗）也在画面的左路：两两比左右
      const lane = mine.filter((x) => !LOOSE.includes(squads[x.squad].kind)).map((x) => ({ bx: x.x, hx: 1.5 * HEX_QR[squads[x.squad].from][0] }));
      let same = 0, pairs = 0;
      for (let i = 0; i < lane.length; i++) for (let j = i + 1; j < lane.length; j++) {
        if (Math.abs(lane[i].hx - lane[j].hx) < 0.01) continue;
        pairs++;
        if (Math.sign(lane[i].bx - lane[j].bx) === Math.sign(lane[i].hx - lane[j].hx)) same++;
      }
      const ok = pairs === 0 ? 1 : same / pairs;
      q.check(`${tag}岛上靠左的兵营，兵也走在画面的左路${m.run.target === 1 ? '' : '（打两侧的对手时镜头斜了 38°，只要大体对得上）'}`, ok >= (m.run.target === 1 ? 0.99 : 0.7), `${pairs} 对里 ${same} 对左右一致`);
    }
    if (beat === 3) {
      share = await centralShare();
      q.check(`${tag}列阵：远处对手的阵头顶也有旗（红边，战力最高的一队金旗）`, theirs.length > 0 && theirs.filter((x) => x.gold).length === 1 && mine.length > 0, `己方 ${mine.length} 面，对手 ${theirs.length} 面`);
    }
    await shot(`${tag}muster-${beat}`);
  }
  return share;
};
/** 第四拍 接战：开打那一刻旗还是大的；几秒之后己方的缩成小旗、对手的撤掉，镜头已经绕到侧面 */
const engageStart = async (tag) => {
  const m = await st();
  q.check(`${tag}接战：开打那一刻两边的旗都还是大的`, m.screen === 'battle' && m.banners.some((x) => x.side === 0 && !x.small) && m.banners.some((x) => x.side === 1 && !x.small), `${m.banners.length} 面`);
};
const engageLater = async (tag) => {
  await q.waitFor(() => (window.__game.battle()?.t ?? 0) > 2.7, 20000);
  await sleep(120);
  const m = await st();
  const pf = await q.page.evaluate(() => window.__game.perf());
  const side = [2.134, 1.471, 0.808][m.run.target];
  q.check(`${tag}开打几秒之后：己方的旗缩成小旗（只剩图和还活着几个），对手的撤了`, m.banners.length > 0 && m.banners.every((x) => x.small && x.side === 0), m.banners.map((x) => `${x.side}:${x.count}${x.small ? '小' : '大'}`).join(' '));
  q.check(`${tag}镜头绕到了侧面（整个过程只转这一次）`, angleGap(pf.troops.yaw, side) < 0.15, `朝向 ${((pf.troops.yaw * 180) / Math.PI).toFixed(0)}°`);
};

try {
  // ───── A 标题 ─────
  await q.open('fresh=1&mute=1&seed=7');
  let s = await st();
  q.check('开在标题画面上', s.screen === 'title' && s.run === null);
  await shot('01-title');
  for (const e of ['aztec', 'qin', 'greece', 'egypt']) await q.click(`emp-${e}`, 250);
  q.check('神王难度还锁着', (await probe('diff-1')).disabled === true);
  await q.click('btn-help', 250);
  q.check('"怎么玩"打得开', (await st()).help === true);
  await shot('02-help');
  await q.key('Escape', 250);
  q.check('Esc 关掉它', (await st()).help === false);
  await q.startRun(1000, null);
  s = await st();
  q.check('开始：先是开局三选一，头一张是星象祭坛，三张不重样；手里先有农庄和两张专属牌', s.screen === 'loot' && s.run.phase === 'loot' && s.run.loot.length === 3 && s.run.loot[0] === 'altar' && new Set(s.run.loot).size === 3 && s.run.hand.length === 3 && (await probe('loot-title')) !== null, JSON.stringify(s.run.loot));
  await shot('02b-opening-pick');
  await q.click('loot-0', 500);
  s = await st();
  q.check('挑了祭坛：古埃及，进了建造，手里四张牌（农庄、金字塔、陵墓 + 挑的那张祭坛），三颗心', s.screen === 'build' && s.run.empire === 'egypt' && s.run.hand.length === 4 && s.run.hand[0] === 'farm' && s.run.hand[1] === 'pyramid' && s.run.hand[2] === 'tomb' && s.run.hand[3] === 'altar' && s.run.hearts === 3, JSON.stringify(s.run.hand));
  q.check('开局：王令对着校场，校场开战前被点亮一次', s.ev.acts[hexOf(s, 'barracks')] === 1 && s.ev.acts.reduce((x, y) => x + y, 0) === 1);
  await shot('03-build');

  // ───── B 建造 ─────
  const barracks = hexOf(s, 'barracks');
  const near = neighbors(barracks).filter((i) => empties(s).includes(i));
  const far = empties(s).filter((i) => !neighbors(barracks).includes(i));
  // 农庄指着校场旁边的空地（内圈，也挨着王城）：预览里有"连锁 +2"（校场一次、王城一次），校场头顶的牌子变成 ⚡×2
  await q.hoverHex(near[0], 400);
  s = await st();
  q.check('指着校场旁边：预览说连锁 +2、战力涨', s.preview !== null && s.preview.hex === near[0] && s.preview.dActs === 2 && s.preview.dPower > 0, JSON.stringify(s.preview));
  q.check('校场头顶的牌子：⚡×2，标着"变了"；王城头顶也多了一块', s.chips.some((c) => c.hex === barracks && c.acts === 2 && c.changed) && s.chips.some((c) => c.hex === 0 && c.acts === 1 && c.changed) && (await probe(`acts-${barracks}`)) !== null && (await probe('acts-0')) !== null);
  // 浮窗：头一行说后果（多了几个兵），战力差只给箭头；按住 Alt 才出精确的数，松开又收回去
  let what = await probe('preview-what'), pw = await probe('preview-power');
  q.check('浮窗头一行写的是后果（多了哪种兵），战力差是箭头、没有数字', what !== null && /^＋\d+ /.test(what.text ?? '') && pw !== null && /^▲{1,3}$/.test(pw.text ?? ''), `${what?.text} / ${pw?.text}`);
  await shot('04-preview-chain');
  await q.page.keyboard.down('AltLeft');
  await sleep(200);
  pw = await probe('preview-power');
  q.check('按住 Alt：箭头后面跟上精确的战力差，和算出来的一样', pw !== null && (pw.text ?? '').replace(/^▲{1,3} /, '') === `+${Math.round(s.preview.dPower).toLocaleString('en-US')}`, `${pw?.text} / ${s.preview.dPower}`);
  await shot('04b-preview-alt');
  await q.page.keyboard.up('AltLeft');
  await sleep(200);
  pw = await probe('preview-power');
  q.check('松开 Alt：又只剩箭头', pw !== null && /^▲{1,3}$/.test(pw.text ?? ''), pw?.text);
  if (far.length > 0) {
    await q.hoverHex(far[0], 300);
    q.check('指着离校场远的空地：只点亮王城（连锁 +1）', (await st()).preview.dActs === 1);
  }
  await q.clickHex(near[0], 400);
  s = await st();
  q.check('点下去：农庄放下了，校场开战前会被点亮两次（王令一次、农庄一次）', s.run.hexes[near[0]].card === 'farm' && s.ev.acts[barracks] === 2 && s.run.hand.length === 3);
  // 金字塔：有朝向。先给的是最好的朝向；按 R 转一下再放；放下之后选中它再转
  const spot = empties(s).find((i) => neighbors(i).includes(0)) ?? empties(s)[0];
  await q.hoverHex(spot, 400);
  s = await st();
  q.check('金字塔的预览带朝向', s.preview !== null && s.preview.oriented === true);
  const rot0 = s.placeRot;
  await q.key('KeyR', 250);
  s = await st();
  q.check('放之前按 R：朝向转了一格', s.placeRot === (rot0 + 1) % 6, `${rot0} → ${s.placeRot}`);
  await shot('05-preview-rotate');
  await q.clickHex(spot, 400);
  s = await st();
  q.check('放下去：朝向就是刚才转到的', s.run.hexes[spot].card === 'pyramid' && s.run.hexes[spot].rot === (rot0 + 1) % 6);
  await q.page.mouse.move(40, 600);
  await q.key('Escape', 150);
  await q.cheat('hand', []);
  await q.clickHex(spot, 300);
  q.check('点已有的建筑：选中它，面板上有"转向"', (await st()).selectedHex === spot && (await probe('btn-rotate')) !== null);
  await q.key('KeyR', 300);
  q.check('选中之后按 R：建筑转了', (await st()).run.hexes[spot].rot === (rot0 + 2) % 6);
  await q.click('btn-rotate', 300);
  q.check('点"转向"也转', (await st()).run.hexes[spot].rot === (rot0 + 3) % 6);
  await q.key('Escape', 150);

  // 扩地
  await q.cheat('gold', 600);
  s = await st();
  const locked = s.run.hexes.findIndex((h) => !h.unlocked);
  await q.clickHex(locked, 300);
  q.check('点一块没开的地：面板上有"扩地"', (await st()).selectedHex === locked && (await probe('btn-expand')) !== null);
  await q.click('btn-expand', 500);
  s = await st();
  q.check('扩地：开了相连的三格，花了金币', s.run.hexes.filter((h) => h.unlocked).length === 10 && s.run.expands === 1 && s.run.gold < 600);

  // 合并：放两座箭楼，按住一座拖到另一座上
  await q.cheat('hand', ['tower', 'tower']);
  s = await st();
  const [e1, e2, e3] = empties(s);
  await q.clickHex(e1, 300);
  await q.clickHex(e2, 300);
  await q.page.mouse.move(40, 600);
  s = await st();
  q.check('放了两座一级箭楼', s.run.hexes[e1].card === 'tower' && s.run.hexes[e2].card === 'tower' && s.run.hexes[e1].level === 1);
  let release = await dragHex(q, e1, e2);
  s = await st();
  q.check('按住拖：拖着的那座记着', s.dragging === e1 && s.hoverHex === e2);
  await shot('06-drag-merge');
  await release();
  s = await st();
  q.check('松手：两座并成一座二级的，原来那格空了，不花钱', s.run.hexes[e2].card === 'tower' && s.run.hexes[e2].level === 2 && s.run.hexes[e1].card === null && s.dragging === -1);
  const goldBefore = s.run.gold;
  // 移位：拖到空地上，不花钱、不限次数；拖着的时候就看得到松手之后的样子
  release = await dragHex(q, e2, e3);
  s = await st();
  q.check('拖着悬在空地上：有预览，说的是"搬到这里"', s.preview !== null && s.preview.drop === 'move' && s.preview.hex === e3 && (await probe('preview')) !== null);
  await release();
  s = await st();
  q.check('拖到空地：搬过去了，等级跟着走，不花钱', s.run.hexes[e3].card === 'tower' && s.run.hexes[e3].level === 2 && s.run.hexes[e2].card === null && s.run.gold === goldBefore);
  release = await dragHex(q, e3, e2);
  await release();
  s = await st();
  q.check('再搬一次：还是不花钱', s.run.hexes[e2].card === 'tower' && s.run.hexes[e3].card === null && s.run.gold === goldBefore);
  // 互换：拖到不同名的建筑上，两座对调
  const powerBefore = s.ev.power;
  release = await dragHex(q, e2, barracks);
  s = await st();
  q.check('拖着悬在别的建筑上：预览说的是"互换位置"，战力差和松手之后对得上', s.preview !== null && s.preview.drop === 'swap');
  const dPower = s.preview?.dPower ?? NaN;
  await shot('06b-drag-swap');
  await release();
  s = await st();
  q.check('拖到不同名的建筑上：两座互换，等级跟着走，不花钱', s.run.hexes[barracks].card === 'tower' && s.run.hexes[barracks].level === 2 && s.run.hexes[e2].card === 'barracks' && s.run.gold === goldBefore);
  q.check('互换之后的战力 = 拖着时预览的战力', Math.abs(s.ev.power - powerBefore - dPower) < 1e-6, `${s.ev.power - powerBefore} / ${dPower}`);
  release = await dragHex(q, barracks, e2);
  await release();
  s = await st();
  q.check('换回来：和原来一样', s.run.hexes[e2].card === 'tower' && s.run.hexes[barracks].card === 'barracks' && Math.abs(s.ev.power - powerBefore) < 1e-6);
  release = await dragHex(q, e2, 0);
  s = await st();
  q.check('拖着悬在王城上：没有预览', s.preview === null);
  await release();
  s = await st();
  q.check('拖到王城上：不动', s.run.hexes[e2].card === 'tower' && s.run.hexes[0].card === 'capital');
  // 同名牌叠上去：那座建筑头顶冒 ⬆
  await q.cheat('hand', ['tower']);
  await sleep(250);
  s = await st();
  q.check('手里一张箭楼：岛上的箭楼头顶冒"⬆ 升级"', s.chips.some((c) => c.hex === e2 && c.stack) && (await probe(`stack-${e2}`)) !== null);
  await q.hoverHex(e2, 300);
  await shot('07-stack-hint');
  s = await st();
  q.check('叠在二级上的预览：说的是"攒半级"', s.preview !== null && s.preview.half === true && s.preview.upgrade === true);
  await q.clickHex(e2, 400);
  s = await st();
  q.check('叠上去：还是二级，攒了半级，牌用掉了，头顶多一块 ★★◐', s.run.hexes[e2].level === 2 && s.run.hexes[e2].half === true && s.run.hand.length === 0 && s.chips.some((c) => c.hex === e2 && c.half) && (await probe(`half-${e2}`)) !== null);
  q.check('攒了半级的二级：花金币升三级只收一半', s.run.hexes[e2].upgradeCost === 65 && s.run.hexes[barracks].upgradeCost === 60, `${s.run.hexes[e2].upgradeCost}`);
  await q.page.mouse.move(40, 600);
  await q.clickHex(e2, 300);
  await q.page.mouse.move(40, 600);
  await sleep(200);
  await shot('07b-half-level');
  await q.key('Escape', 150);
  await q.cheat('hand', ['tower']);
  await sleep(250);
  await q.clickHex(e2, 400);
  s = await st();
  q.check('再叠一张：升到三级（一共四张牌），半级清了', s.run.hexes[e2].level === 3 && s.run.hexes[e2].half === false && s.run.hand.length === 0 && s.run.hexes[e2].refund === 20, `${s.run.hexes[e2].refund}`);
  // 花钱升级
  await q.clickHex(barracks, 300);
  const g1 = (await st()).run.gold;
  await q.key('KeyU', 300);
  s = await st();
  q.check('选中校场按 U：升到二级，花了金币', s.run.hexes[barracks].level === 2 && s.run.gold < g1);
  await q.key('Escape', 150);
  // 拆除：放一座祭坛 → 选中 → 点「拆除」只是问一句 → Esc 取消 → 再点两次才真拆
  await q.cheat('hand', ['altar']);
  await sleep(200);
  s = await st();
  const lot = empties(s)[0];
  await q.clickHex(lot, 300);
  await q.page.mouse.move(40, 600);
  s = await st();
  const oracleWith = s.ev.oracle;
  q.check('放了一座祭坛：神谕年产涨了', s.run.hexes[lot].card === 'altar' && oracleWith > 3 && s.run.hexes[lot].refund === 5);
  await q.clickHex(lot, 300);
  await q.page.mouse.move(40, 600);
  q.check('选中祭坛：面板上有「拆除」', (await st()).selectedHex === lot && (await probe('btn-demolish')) !== null);
  const g3 = (await st()).run.gold;
  await q.click('btn-demolish', 300);
  s = await st();
  q.check('点一次「拆除」：只是问一句，祭坛还在、钱没动', s.demolishArmed === lot && s.run.hexes[lot].card === 'altar' && s.run.gold === g3);
  await shot('07c-demolish-confirm');
  await q.key('Escape', 250);
  s = await st();
  q.check('Esc：不拆了，祭坛还选着', s.demolishArmed === -1 && s.selectedHex === lot && s.run.hexes[lot].card === 'altar');
  await q.click('btn-demolish', 250);
  await q.clickHex(barracks, 300);
  s = await st();
  q.check('问了一句之后去点别的建筑：也算取消', s.demolishArmed === -1 && s.selectedHex === barracks && s.run.hexes[lot].card === 'altar');
  await q.clickHex(lot, 300);
  await q.page.mouse.move(40, 600);
  await q.click('btn-demolish', 250);
  await q.click('btn-demolish', 400);
  s = await st();
  q.check('再点一次「确定拆」：祭坛没了，那一格空着，退了 5 金币，神谕年产跟着掉', s.run.hexes[lot].card === null && s.run.hexes[lot].level === 0 && s.run.hexes[lot].unlocked && s.run.gold === g3 + 5 && s.ev.oracle < oracleWith && s.selectedHex === -1 && s.demolishArmed === -1, `${g3} → ${s.run.gold}`);
  await shot('07d-demolished');
  await q.cheat('hand', ['barracks']);
  await sleep(200);
  await q.clickHex(lot, 300);
  await q.page.mouse.move(40, 600);
  s = await st();
  q.check('空出来的那一格能再放牌', s.run.hexes[lot].card === 'barracks' && s.run.hand.length === 0);
  // 键盘：选中之后按 Delete 两次
  await q.clickHex(lot, 300);
  await q.page.mouse.move(40, 600);
  await q.key('Delete', 250);
  s = await st();
  q.check('选中之后按 Delete：先问一句', s.demolishArmed === lot && s.run.hexes[lot].card === 'barracks');
  await q.key('Delete', 400);
  s = await st();
  q.check('再按一次 Delete：拆了', s.run.hexes[lot].card === null && s.demolishArmed === -1);
  // 拆掉农庄：校场头顶的 ⚡ 当场没了；放回去又有了
  const farmAt = near[0];
  const lit0 = s.ev.acts[barracks];
  q.check('拆之前：校场开战前被农庄点亮，头顶有 ⚡ 的牌子', lit0 >= 1 && (await probe(`acts-${barracks}`)) !== null, `${lit0}`);
  await q.clickHex(farmAt, 300);
  await q.page.mouse.move(40, 600);
  await q.click('btn-demolish', 250);
  await q.click('btn-demolish', 400);
  s = await st();
  q.check('拆了农庄：它那一道当场没了，校场头顶的 ⚡ 少一次', s.run.hexes[farmAt].card === null && s.ev.acts[barracks] === lit0 - 1 && s.chips.every((c) => c.hex !== barracks || c.acts === lit0 - 1));
  await q.cheat('hand', ['farm']);
  await sleep(200);
  await q.clickHex(farmAt, 300);
  await q.page.mouse.move(40, 600);
  s = await st();
  q.check('农庄放回去：连锁又接上了', s.run.hexes[farmAt].card === 'farm' && s.ev.acts[barracks] === lit0);
  // 王城拆不了
  await q.clickHex(0, 300);
  await q.page.mouse.move(40, 600);
  s = await st();
  q.check('选中王城：面板上没有「拆除」，按 Delete 也没用；有「转王令」', s.selectedHex === 0 && (await probe('btn-demolish')) === null && (await probe('btn-rotate')) !== null);
  const decree0 = s.run.hexes[0].rot;
  await q.click('btn-rotate', 300);
  s = await st();
  q.check('点「转王令」：王令转了一格', s.run.hexes[0].rot === (decree0 + 1) % 6, `${decree0} → ${s.run.hexes[0].rot}`);
  await shot('07e-decree');
  await q.act('rotate', 0); await q.act('rotate', 0); await q.act('rotate', 0); await q.act('rotate', 0); await q.act('rotate', 0);
  await sleep(150);
  s = await st();
  q.check('再转五格：回到原来的方向，王城还选着', s.run.hexes[0].rot === decree0 && s.selectedHex === 0);
  await q.key('Delete', 250);
  await q.key('Delete', 250);
  s = await st();
  q.check('王城还在', s.run.hexes[0].card === 'capital' && s.demolishArmed === -1);
  await q.key('Escape', 150);
  q.check('圣山上能放牌（它是一块可建的高地）', await q.page.evaluate(() => { const g = window.__game; const s = g.state(); const m = s.run.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.terrain === 'mountain' && h.card === null); return s.run.hexes.every((h) => h.buildable) && (m < 0 || s.run.hand.length === 0 || g.canPlace(0, m)); }));
  // 换牌、卖牌
  const g4 = (await st()).run.gold;
  q.check('换牌头一次 15 金币', (await st()).run.redrawCost === 15);
  await q.click('btn-redraw', 300);
  s = await st();
  q.check('换牌：抽了三张，花了 15 金币，下一次涨到 45', s.run.hand.length === 3 && s.run.redraws === 1 && s.run.gold === g4 - 15 && s.run.redrawCost === 45);
  await q.key('KeyX', 300);
  s = await st();
  q.check('再换一次（按 X）：又是三张，花了 45，下一次 135——不限次数，越换越贵', s.run.hand.length === 3 && s.run.redraws === 2 && s.run.gold === g4 - 60 && s.run.redrawCost === 135);
  const g2 = s.run.gold;
  await q.click('btn-sell', 300);
  s = await st();
  q.check('卖牌：少一张、多几个金币', s.run.hand.length === 2 && s.run.gold > g2);
  // 年初预告：三个对手今年各掉哪张专属牌，写在各自那一行；今年要打的那个的牌，岛上标着缴获之后放哪
  await q.page.mouse.move(40, 600);
  await sleep(200);
  s = await st();
  q.check('三个对手今年各掉哪张牌都写着，是它自己的专属牌', s.spoils.every((x, i) => x !== null && x.type === s.run.rivals[i].spoil) && (await probe('spoil-0')) !== null && (await probe('spoil-1')) !== null && (await probe('spoil-2')) !== null && (await probe(`spoil-plan-${s.run.target}`)) !== null, JSON.stringify(s.run.rivals.map((r) => r.spoil)));
  const mark = s.spoils[s.run.target];
  q.check('今年要打的那个对手的牌：岛上标着缴获之后放哪一格', mark.hex < 0 || (s.chips.some((c) => c.hex === mark.hex && c.spoil) && (await probe(`spoil-at-${mark.hex}`)) !== null), JSON.stringify(mark));
  // 鼠标指着另一个对手：岛上直接演出"缴获它那张牌放在哪、连锁和战力怎么变"
  const peek = (s.run.target + 2) % 3;
  const row = await probe(`rival-${peek}`);
  await q.page.mouse.move(row.x + 30, row.y + 14);
  await sleep(350);
  s = await st();
  const plan = s.spoils[peek];
  q.check('指着一个对手：预览的是缴获它那张牌，落在算出来最值的那一格，数和那一行写的一样', s.spoilHover === peek && s.preview !== null && s.preview.spoil !== null && s.preview.spoil.rival === peek && s.preview.spoil.type === s.run.rivals[peek].spoil && s.preview.hex === plan.hex && Math.abs(s.preview.dPower - plan.dPower) < 1e-6 && (await probe('preview-title')) !== null, JSON.stringify(s.preview));
  await shot('07f-spoil-preview');
  await q.page.mouse.move(40, 600);
  await sleep(250);
  s = await st();
  q.check('鼠标挪开：预览收了', s.spoilHover === -1 && s.preview === null);
  // 换对手、侦察
  const other = (s.run.target + 1) % 3;
  await q.click(`rival-${other}`, 300);
  q.check('点对手的名字：换了目标', (await st()).run.target === other);
  await q.key('KeyS', 1300);
  q.check('侦察：镜头去看它的城', (await st()).scouting === true);
  await shot('08-scout');
  await q.key('Escape', 900);
  q.check('Esc 回自己的岛', (await st()).scouting === false);

  // ───── C 开战 ─────
  s = await st();
  const totalActs = s.ev.acts.reduce((a, b) => a + b, 0);
  const t0 = Date.now();
  await q.key('Space', 350);
  s = await st();
  q.check('开战：先进战前连锁', s.screen === 'ritual' && s.ritual !== null && s.ritual.total === totalActs && totalActs > 0, JSON.stringify(s.ritual));
  await sleep(500);
  await shot('09-ritual');
  // 连锁演完：出营列阵，三拍（兵从各自的兵营出来、跑到阵位、两军站定——内核的仗还没开始走）
  const share1 = await musterBeats('09-');
  q.check('两军列阵那一拍：兵都在画面中间那一块里（不是从画面边上走进来）', share1 >= 0.8, `${Math.round(share1 * 100)}%`);
  await q.waitFor(() => window.__game.state().screen === 'battle', 20000);
  const ritualMs = Date.now() - t0;
  q.check('连锁加出营列阵四五秒就开打', ritualMs > 3800 && ritualMs < 7800, `${ritualMs} ms`);
  await engageStart('09-');
  s = await st();
  q.check('战场上两边都有兵', s.battle.alive[0] > 0 && s.battle.alive[1] > 0, JSON.stringify(s.battle.alive));
  // 兵：人形的都带骨骼；动作表切了多少档姿势和人数没有关系
  let tp = (await q.page.evaluate(() => window.__game.perf())).troops;
  q.check('人形的兵都是带骨骼的实例', tp.skinned > 0 && tp.skinned <= s.battle.units, `带骨骼 ${tp.skinned} 个 / 一共 ${s.battle.units} 个；姿势 ${tp.poses} 档`);
  // 分段破损：血掉到三分之二以下换成掉了甲的，三分之一以下换成带伤的；回满了换回来
  const setHp = (f) => q.page.evaluate((k) => { for (const u of window.__game.battle().units) if (u.alive && u.side === 0) u.hp = u.maxHp * k; }, f);
  const wearNow = async () => { await sleep(120); return (await q.page.evaluate(() => window.__game.perf())).troops.wear; };
  await setHp(0.5);
  const w1 = await wearNow();
  await setHp(0.2);
  const w2 = await wearNow();
  await shot('09-wear');
  await setHp(1);
  const w0 = await wearNow();
  q.check('分段破损：半血换成掉了甲的那一档，两成血换成带伤的，回满换回来', w1[1] > 0 && w2[2] > 0 && w2[2] >= w1[1] * 0.5 && w0[0] >= w2[2], `半血 ${JSON.stringify(w1)}，两成血 ${JSON.stringify(w2)}，回满 ${JSON.stringify(w0)}`);
  await sleep(1800);
  await shot('10-battle');
  await q.cheat('miracleReady');
  await sleep(150);
  const fp = await q.page.evaluate(() => window.__game.fieldScreen(18, 0));
  await q.clickAt(fp.x, fp.y, 500);
  q.check('攒满了点战场：神迹放出去了', (await st()).battle.casts === 1);
  await shot('11-miracle');
  await q.click('btn-speed', 200);
  q.check('倍速切到 2×', (await st()).speed === 2);
  await q.click('btn-speed', 100);
  const rivalsBefore = JSON.stringify((await st()).run.rivals.map((r) => r.power));
  await engageLater('11-');
  await shot('11b-small-flags');
  const powerBeforeLoss = (await st()).ev.power, rivalPowerBeforeLoss = (await st()).run.rivals[(await st()).run.target].power;
  await finish('lose');
  s = await st();
  q.check('输了：战报写着败（对手几乎没掉血），掉一颗心', s.report.won === false && s.report.grade === 'loss' && s.run.hearts === 2 && (await probe('report-standing')) !== null && (await probe('report-left')) !== null);
  // 战报上的兵力账：兵 + 建筑的火力 = 开战前界面上的战力（两边都是）；输了写着对手还剩多少、相当于你战前兵力的百分之几
  let rp = s.report.power, need = await probe('report-need');
  q.check('战报的兵力账：兵 + 建筑火力 = 开战前的战力（己方、对手）；己方的兵打光了', rp !== undefined && Math.abs(rp.troops[0] + rp.fire[0] - powerBeforeLoss) < 1e-6 && Math.abs(rp.troops[1] + rp.fire[1] - rivalPowerBeforeLoss) < 1e-6 && rp.left[0] === 0 && rp.left[1] > 0 && (await probe('report-power-0')) !== null && (await probe('report-power-1')) !== null && (await probe('report-split')) !== null, JSON.stringify(rp));
  q.check('输了：写着对手还剩多少兵、相当于你战前兵力的百分之几', need !== null && /^对手还剩 [\d,]+，相当于你战前兵力的 \d+%。$/.test(need.text ?? ''), need?.text);
  q.check('战报列着出兵最多的几路：哪座建筑、出了多少、还剩多少、打掉多少', s.report.squads.length >= 1 && s.report.squads.length <= 3 && s.report.squads.every((x) => x.card !== null && x.left <= x.sent) && /^出 [\d,]+ · 剩 [\d,]+ · 打掉 [\d,]+$/.test((await probe('report-squad-0'))?.text ?? ''), JSON.stringify(s.report.squads));
  await shot('12-report-lost');
  await q.key('Enter', 600);
  s = await st();
  q.check('输的那一年对手不长、也没有互相打；照常发牌，回到建造；每个对手重新预告', s.screen === 'build' && JSON.stringify(s.run.rivals.map((r) => r.power)) === rivalsBefore && s.run.year === 2 && s.run.hand.length >= 3 && s.run.news === null && s.spoils.every((x) => x !== null));
  // 大胜：己方几乎没掉血。拆一道墙（不多拆），败者的四张专属牌随你挑，头一张是年初预告的那张
  const walls = s.run.rivals[s.run.target].walls, told = s.run.rivals[s.run.target].spoil, loserEmpire = s.run.rivals[s.run.target].empire;
  // 岛没动过，阵容和上一仗一样：出营列阵放快；出营的时候按空格直接跳到开打
  await q.key('Space', 200);
  await q.waitFor(() => window.__game.state().musterBeat === 1, 20000);
  q.check('阵容和上一仗一样：出营列阵放快', (await st()).musterPace > 1.5, `×${(await st()).musterPace.toFixed(2)}`);
  await sleep(150);
  await q.key('Space', 250);
  q.check('出营列阵时按空格：直接跳到开打', (await st()).screen === 'battle', (await st()).screen);
  await finishWith(0, 1);
  s = await st();
  q.check('大胜：战报写着大胜，对手只少一道墙', s.report.won === true && s.report.grade === 'crush' && s.report.standing[1] === 0 && s.run.rivals[s.report.rival].walls === walls - 1 && (await probe('report-grade')) !== null, JSON.stringify(s.report));
  rp = s.report.power;
  q.check('大胜的战报：对手的兵还剩 0，己方还剩的不比战前多出一截；没有"对手还剩多少"那一句', rp !== undefined && rp.left[1] === 0 && rp.left[0] > 0 && rp.left[0] <= rp.troops[0] * 1.5 && (await probe('report-need')) === null && /还剩 0$/.test((await probe('report-power-1'))?.text ?? ''), JSON.stringify(rp));
  await shot('12b-report-crush');
  await q.key('Enter', 600);
  s = await st();
  q.check('大胜的战利品：六选一——败者的四张专属牌（头一张是年初预告的那张）加两张普通牌', s.screen === 'loot' && s.run.loot.length === 6 && s.run.loot[0] === told && s.run.lootCards.slice(0, 4).every((c) => c.loot) && s.run.lootCards.slice(4).every((c) => !c.loot) && (await probe('loot-5')) !== null, JSON.stringify({ told, loserEmpire, loot: s.run.loot }));
  q.check('没被打的两个对手这一年互相打了一场：报得出谁赢了谁', s.run.news !== null && s.run.news.winner !== s.report?.rival && s.run.news.loser !== s.run.news.winner, JSON.stringify(s.run.news));
  await shot('13-loot');
  const lootCard = s.run.loot[1], handBefore = s.run.hand.length;
  await q.key('Digit2', 500);
  s = await st();
  q.check('挑了第二张（不是预告的那张）：牌进了手里，标着别国，进入下一年；右上有一行去年的战报', s.screen === 'build' && s.run.hand.includes(lootCard) && s.run.hand.length === Math.min(6, handBefore + 1) && s.run.year === 3 && (await probe('rival-news')) !== null);
  // 险胜：己方只剩一成血。战利品照常三选一
  await toBattle();
  await finishWith(0, 0.1);
  s = await st();
  q.check('险胜：战报写着险胜', s.report.won === true && s.report.grade === 'narrow' && s.report.left <= 0.25, JSON.stringify(s.report));
  await shot('12c-report-narrow');
  await q.key('Enter', 600);
  s = await st();
  q.check('险胜的战利品照常三选一', s.screen === 'loot' && s.run.loot.length === 3 && s.run.lootCards[0].loot === true, JSON.stringify(s.run.loot));
  await q.click('btn-cash', 500);
  // 惜败：对手只剩半成血。掉一颗心（不多掉），抚恤多一截
  s = await st();
  const yearNow = s.run.year, income = s.ev.gold;
  await toBattle();
  await finishWith(1, 0.05);
  s = await st();
  q.check('惜败：战报写着惜败，掉一颗心，抚恤比平常多', s.report.won === false && s.report.grade === 'near' && s.run.hearts === 1 && s.report.gold - income - s.report.bounty > 8 + 3 * yearNow, JSON.stringify({ gold: s.report.gold, income, yearNow }));
  await shot('12d-report-near');
  await q.key('Enter', 600);

  // ───── D 存档 ─────
  await q.page.evaluate(() => { localStorage.clear(); localStorage.setItem('hex-dynasty.meta.v1', '{"v":1,"unlocked":3,"best":{"forge":2,"swarm":-1,"tech":-1,"gold":-1},"runs":9,"wins":4,"run":null}'); });
  await q.open('mute=1&seed=9');
  s = await st();
  q.check('旧版本的存档不认：从头开始，难度没被带过来', s.screen === 'title' && s.unlocked === 0 && s.saved === false);
  await q.click('emp-qin', 200);
  await q.startRun(900);
  s = await st();
  const e0 = empties(s)[0];
  await q.clickHex(e0, 400);
  const placed = (await st()).run.hexes[e0].card;
  await q.open('mute=1&seed=9');
  s = await st();
  q.check('刷新之后标题上有"继续上一局"', s.screen === 'title' && s.saved === true && (await probe('btn-continue')) !== null);
  await q.click('btn-continue', 900);
  s = await st();
  q.check('接着上一局：大秦，刚才放的建筑还在', s.screen === 'build' && s.run.empire === 'qin' && s.run.hexes[e0].card === placed, placed);
  // 上一版的存档：对手没有"今年掉哪张牌"、战报没有分级。读回来补上预告，接着玩
  await q.page.evaluate(() => {
    const key = 'hex-dynasty.meta.v2';
    const m = JSON.parse(localStorage.getItem(key));
    for (const rv of m.run.rivals) { delete rv.spoil; delete rv.spoil2; }
    delete m.run.news;
    m.run.last = null;
    localStorage.setItem(key, JSON.stringify(m));
  });
  await q.open('mute=1&seed=9');
  await q.click('btn-continue', 900);
  s = await st();
  q.check('上一版的存档接着玩：建筑还在，三个对手各补上了今年的预告', s.screen === 'build' && s.run.hexes[e0].card === placed && s.run.rivals.every((r) => r.spoil !== null) && s.spoils.every((x) => x !== null) && (await probe('spoil-0')) !== null, JSON.stringify(s.run.rivals.map((r) => r.spoil)));
  await toBattle();
  await finishWith(0, 1);
  await q.key('Enter', 600);
  s = await st();
  q.check('补了预告的旧存档：打得了仗、拿得到战利品', s.screen === 'loot' && s.run.loot.length === 6);

  // ───── E 四个帝国的神迹 ─────
  for (const e of ['egypt', 'aztec', 'qin', 'greece']) {
    await q.open('fresh=1&mute=1&seed=21');
    await q.click(`emp-${e}`, 200);
    await q.startRun(800);
    await q.cheat('grow', 4);
    await toBattle();
    await sleep(1500);
    await q.cheat('miracleReady');
    await sleep(120);
    await q.key('Space', 450);
    s = await st();
    const ok = s.battle.casts === 1 && (e === 'aztec' ? s.battle.moon > 0 : e === 'qin' ? s.battle.ward > 0 : true);
    q.check(`${e} 的神迹：放出去了${e === 'aztec' ? '，血月亮着' : e === 'qin' ? '，前排举着盾' : ''}`, ok, JSON.stringify({ casts: s.battle.casts, moon: s.battle.moon, ward: s.battle.ward }));
    await shot(`14-miracle-${e}`);
  }

  // ───── F 五套招牌连锁 ─────
  const presets = [
    ['sunwall', 'qin', (v) => v.walls.length === 1 && v.acts[1] >= 2 && v.acts[2] >= 2 && v.traits[1]?.includes('sun') && v.towers.some((t) => t.kind === 'crossbow' && t.volley > 0), '狼烟扫过连弩和金字塔；连弩带日炎、开战多一波齐射'],
    ['undead', 'aztec', (v) => v.traits[1]?.includes('bandage') && v.traits[1]?.includes('obsidian') && v.squads.some((x) => x.kind === 'jaguar' && x.from === 1), '豹武士同时带绷带和锯刃'],
    ['prism', 'egypt', (v) => [10, 11, 12].every((t) => v.acts[t] >= 2) && v.bolts.reduce((a, b) => a + b, 0) >= 8, '三座雷神殿都存了雷'],
    ['twins', 'greece', (v) => v.links.some((l) => l[0] === 2 && l[1] === 4) && v.acts[4] === 2 && v.squads.some((x) => x.kind === 'serpent' && x.count === 2), '星环塔把两道狼烟传进血祭坛，两条羽蛇'],
    ['colossus', 'qin', (v) => ['bronze', 'thunder'].every((t) => v.traits[2]?.includes(t) && v.traits[10]?.includes(t)) && v.squads.some((x) => x.kind === 'colossus') && v.squads.some((x) => x.kind === 'hoplite'), '巨像和重盾都披甲带电'],
  ];
  for (const [key, emp, test, what] of presets) {
    await q.open('fresh=1&mute=1&seed=33');
    await q.click(`emp-${emp}`, 200);
    await q.startRun(800);
    const ok = await q.cheat('preset', key);
    await sleep(700);
    s = await st();
    q.check(`招牌连锁「${key}」：${what}`, ok === true && test(s.ev) === true, JSON.stringify({ acts: s.ev.acts, squads: s.ev.squads.map((x) => `${x.kind}×${x.count}`) }));
    await shot(`15-${key}-build`);
    await q.key('Space', 900);
    await shot(`15-${key}-ritual`);
    await q.waitFor(() => window.__game.state().screen === 'battle', 20000);
    await sleep(key === 'prism' ? 1500 : 2600);
    await shot(`15-${key}-battle`);
    s = await st();
    if (key === 'undead') {
      await q.waitFor(() => window.__game.state().battle.mummies > 0 || window.__game.state().battle.over, 40000);
      q.check('不死豹神：真有豹武士裹着绷带爬起来', (await st()).battle.mummies > 0);
      await shot('15-undead-mummies');
    }
    if (key === 'twins') q.check('双羽蛇：战场上有羽蛇', s.battle.kinds.includes('serpent'));
    if (key === 'colossus') q.check('十二金人：战场上有青铜巨像和重盾兵', s.battle.kinds.includes('colossus') && s.battle.kinds.includes('hoplite'));
  }

  // ───── I 配方册 ─────
  await q.open('fresh=1&mute=1&seed=41');
  await q.click('emp-aztec', 200);
  await q.startRun(800);
  await q.cheat('gold', 400);
  await q.cheat('hand', ['jaguar', 'tomb', 'obsidian']);
  await sleep(250);
  s = await st();
  q.check('开局：没有一套配方开了头，手里的牌没有配方的标记', s.recipes.every((r) => !r.done) && (await probe('card-recipe-0')) === null);
  // 豹营放在一块空地上，陵墓放在它旁边：不死豹神 2/3，牌子挂在豹营上；手里的火山炉标着"补得上"
  const lot1 = empties(s).find((i) => neighbors(i).filter((n) => empties(s).includes(n)).length >= 2);
  await q.clickHex(lot1, 350);
  s = await st();
  const side = neighbors(lot1).filter((n) => empties(s).includes(n));
  await q.clickHex(side[0], 350);
  await q.page.mouse.move(40, 600);
  await sleep(250);
  s = await st();
  const und = () => s.recipes.find((r) => r.key === 'undead');
  q.check('豹营旁边放了陵墓：不死豹神 2/3，牌子挂在豹营头上；手里的火山炉标着补得上这一套', s.run.hexes[lot1].card === 'jaguar' && und().have === 2 && und().need === 3 && !und().done && und().hex === lot1 && s.chips.some((c) => c.hex === lot1 && c.recipes.some((r) => r.name === '不死豹神' && r.have === 2)) && (await probe(`recipe-${lot1}-0`)) !== null && (await probe('card-recipe-0')) !== null, JSON.stringify(und()));
  const powerPart = s.ev.power;
  await shot('20-recipe-badge');
  // 火山炉指着豹营另一边：预览说"成了"
  await q.hoverHex(side[1], 400);
  s = await st();
  q.check('火山炉指着豹营旁边：预览里写着不死豹神成了', s.preview !== null && s.preview.recipes.some((r) => r.name === '不死豹神' && r.done) && (await probe('preview-recipe-0')) !== null, JSON.stringify(s.preview?.recipes));
  await shot('21-recipe-preview');
  await q.clickHex(side[1], 400);
  await q.page.mouse.move(40, 600);
  await sleep(250);
  s = await st();
  q.check('放下去：不死豹神成了，豹营的产出多一截（战力涨了两成以上），左上写着成了 1 套', und().done === true && s.ev.traits[lot1].includes('bandage') && s.ev.traits[lot1].includes('obsidian') && s.ev.power > powerPart * 1.2 && s.chips.some((c) => c.hex === lot1 && c.recipes.some((r) => r.done)), `${powerPart.toFixed(1)} → ${s.ev.power.toFixed(1)}`);
  await q.clickHex(lot1, 300);
  await q.page.mouse.move(40, 600);
  await sleep(200);
  await shot('22-recipe-done');
  await q.key('Escape', 150);
  // 拖走火山炉：预览说这一套散了
  const away = empties(s).find((i) => !neighbors(lot1).includes(i));
  if (away !== undefined) {
    const letGo = await dragHex(q, side[1], away);
    s = await st();
    q.check('拖着火山炉离开豹营：预览说不死豹神散了', s.preview !== null && s.preview.recipes.some((r) => r.name === '不死豹神' && r.lost), JSON.stringify(s.preview?.recipes));
    await q.key('Escape', 200);
    await letGo();
    await q.key('Escape', 100);
    s = await st();
  }
  // 配方册
  await q.key('KeyB', 350);
  s = await st();
  q.check('按 B：配方册翻开，八套都在，成了的那一套标着', s.book === true && (await probe('book')) !== null && (await probe('book-undead')) !== null && (await probe('book-bazaar')) !== null);
  await shot('23-book');
  await q.key('Escape', 250);
  q.check('Esc 合上', (await st()).book === false);
  await q.click('btn-book', 300);
  q.check('点左上的「配方册」也翻得开', (await st()).book === true);
  await q.click('btn-book-close', 300);

  // ───── G 结局 ─────
  await q.open('mute=1&seed=7');
  await q.page.evaluate(() => localStorage.clear());
  await q.open('mute=1&seed=7');
  await q.startRun(800);
  await q.cheat('almostWon');
  await toBattle();
  await finish('win');
  await q.key('Enter', 700);
  s = await st();
  q.check('打下最后一仗：天下一统，解锁下一档难度', s.screen === 'end' && s.run.phase === 'won' && s.unlocked === 1);
  await shot('16-end');
  await q.key('Enter', 500);
  s = await st();
  q.check('回到标题：神王能选了，打完的局不再留着', s.screen === 'title' && s.saved === false && (await probe('diff-1')).disabled === false);

  // ───── H 后期的大场面 ─────
  await q.click('emp-greece', 200);
  await q.startRun(800);
  // 阅兵：二十种兵（四国的步兵、弓手、近卫，八种专属的）各摆一排，两边各一份，都搭得出来
  const p0 = await q.cheat('parade', { page: 0 });
  await sleep(700);
  await shot('16b-parade-0');
  const p1 = await q.cheat('parade', { page: 1 });
  await sleep(700);
  await shot('16c-parade-1');
  await q.cheat('parade', { off: true });
  await sleep(300);
  q.check('阅兵：二十种兵、六个姿势、敌我各一份都搭得出来', p0 === 144 && p1 === 96 && (await st()).screen === 'build', `${p0} + ${p1} 个`);
  await q.cheat('grow', 13);
  await sleep(600);
  await shot('17-late-build');
  await q.cheat('horde', 4);
  await q.key('Space', 300);
  const share2 = await musterBeats('18-');
  q.check('后期的大场面：两军列阵那一拍兵也都在画面中间那一块里', share2 >= 0.8, `${Math.round(share2 * 100)}%`);
  await q.waitFor(() => window.__game.state().screen === 'battle', 20000);
  await sleep(3200);
  const perf = await q.page.evaluate(() => window.__game.perf());
  q.check('后期开战：兵多、帧时间稳', perf.units >= 240 && perf.frameMs < 17 && perf.worstMs < 34, `兵 ${perf.units}（带骨骼 ${perf.troops.skinned}），帧 ${perf.frameMs.toFixed(1)} ms（最慢 ${perf.worstMs.toFixed(1)}；脚本 ${perf.cpuMs.toFixed(2)} ms，显卡 ${perf.gpuMs === null ? '—' : perf.gpuMs.toFixed(2)} ms），绘制 ${perf.drawCalls} 次，实例 ${perf.instances}，三角 ${perf.triangles}`);
  q.check('动作表的大小不跟人数走：两百多个带骨骼的兵，姿势还是那几百档', perf.troops.skinned >= 200 && perf.troops.poses <= 900, `带骨骼 ${perf.troops.skinned} 个，姿势 ${perf.troops.poses} 档`);
  await shot('18-late-battle');
  await sleep(4000);
  await shot('19-late-battle-2');
  // ───── J 沙盘；改之前的浮窗（?hover=exact）─────
  await q.open('fresh=1&mute=1&seed=7&hover=exact');
  await q.startRun(800);
  const land = await q.page.evaluate(() => window.__game.land());
  q.check('沙盘铺好了：三条战场和三座城脚下是平的，战场之外有山（两米以上）有水，按自己和三个对手的帝国铺', land !== null && land.flat === true && land.peak > 2 && land.low < -0.3 && land.empires.length === 4 && new Set(land.empires).size === 4, JSON.stringify(land));
  await q.cheat('camera', [0, 0, -22], 62, 0, 118);
  await sleep(800);
  await shot('20-land-overview');
  await q.cheat('camera', [0, 0, -20], 32, 28, 96);
  await sleep(800);
  await shot('20b-land-oblique');
  // 侦察一下再回来：机位回到建造
  await q.key('KeyS', 1200);
  await shot('20c-land-scout');
  await q.key('KeyS', 900);
  s = await st();
  const bk = hexOf(s, 'barracks');
  await q.hoverHex(neighbors(bk).filter((i) => empties(s).includes(i))[0], 400);
  q.check('?hover=exact：浮窗是改之前的那一版（没有头一行的后果、没有箭头），对手那一行写的是精确的战力差', (await probe('preview')) !== null && (await probe('preview-what')) === null && (await probe('preview-power')) === null && /战力 [+−][\d,]+/.test((await probe(`spoil-plan-${s.run.target}`))?.text ?? ''), (await probe(`spoil-plan-${s.run.target}`))?.text);
  await shot('20d-float-classic');
  q.check('控制台没有报错', q.problems.filter((p) => p.startsWith('[')).length === 0, q.problems.filter((p) => p.startsWith('[')).join(' | '));
} catch (e) {
  q.check('脚本没跑完', false, e.stack ?? String(e));
  await shot('99-failure').catch(() => {});
}
console.log(q.log.join('\n'));
const failed = q.log.filter((l) => l.startsWith('✗'));
console.log(failed.length === 0 ? `\n全部通过（${width}x${height}）。截图 ${q.shots.length} 张在 apps/web/qa/out/` : `\n${failed.length} 项没过（${width}x${height}）`);
await q.close();
process.exit(failed.length === 0 ? 0 : 1);

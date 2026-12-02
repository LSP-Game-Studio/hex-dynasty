import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS, CARD, DIFFICULTY, EMPIRES, HEX_COUNT, MAX_ACTS, PRESETS, TUNE, beginBattle, bestSwap, canDemolish, canMerge, canPlace, cardsIn, cloneBoard, createBattle, createMeta, createRng, createRun, demolish, demolishRefund,
  endBattle, evalPlayer, evaluate, expand, findWalls, generateBoard, growRival, linkTarget, merge, mergeRefund, move, parseMeta, place, playerTier, preset, recordRun, redraw, redrawCost, redrawPrice, rngInt, rotate, runBattle,
  runCascade, sell, serializeMeta, stepBattle, takeLoot, tierOf, upgrade, upgradeCost, validHexes,
} from './index';
import type { Board, CardType, Squad } from './index';

function blank(): Board {
  const hexes = Array.from({ length: HEX_COUNT }, () => ({ terrain: 'plains' as const, unlocked: true, card: null as CardType | null, level: 0, half: false, rot: 0 }));
  hexes[0]!.card = 'capital';
  hexes[0]!.level = 1;
  return { hexes };
}
function put(b: Board, hex: number, card: CardType, level = 1, rot = 0): void {
  const h = b.hexes[hex]!;
  h.card = card; h.level = level; h.rot = rot;
}

describe('连锁：怎么走', () => {
  it('农庄向周围六格各发一道；王城和空地不收', () => {
    const b = blank();
    put(b, 1, 'farm'); put(b, 2, 'barracks'); put(b, 7, 'tower');
    const c = runCascade(b);
    expect(c.acts[2]).toBe(1);
    expect(c.acts[7]).toBe(1);
    expect(c.acts[0]).toBe(0);
    expect(c.pulses.length).toBe(2);
    expect(c.waves).toBe(1);
  });
  it('二级农庄隔一拍再发一次', () => {
    const b = blank();
    put(b, 1, 'farm', 2); put(b, 2, 'barracks');
    const c = runCascade(b);
    expect(c.acts[2]).toBe(2);
    expect(c.pulses.map((p) => p.wave)).toEqual([0, 2]);
  });
  it('金字塔朝正前方射一道光：沿途的建筑都亮，圣山挡住', () => {
    const b = blank();
    // 17–6–0–3–11 是一条直线（方向 0 = 朝东）
    put(b, 17, 'pyramid', 1, 0); put(b, 6, 'barracks'); put(b, 3, 'tower'); put(b, 11, 'barracks');
    let c = runCascade(b);
    expect([c.acts[6], c.acts[3], c.acts[11]]).toEqual([1, 1, 1]);
    b.hexes[3]!.card = null;
    b.hexes[3]!.terrain = 'mountain';
    c = runCascade(b);
    expect([c.acts[6], c.acts[11]]).toEqual([1, 0]);
    // 转个方向就照不到了
    b.hexes[17]!.rot = 3;
    expect(runCascade(b).acts[6]).toBe(0);
  });
  it('方尖碑：朝前方三个方向各折一道，打到那个方向上的第一座建筑，威力 +30%，不回射来处', () => {
    const b = blank();
    // 方尖碑在 3 朝东：三道光打到 10、11、12；农庄在 4 点它
    put(b, 4, 'farm'); put(b, 3, 'obelisk', 1, 0); put(b, 10, 'tower'); put(b, 11, 'tower'); put(b, 12, 'tower');
    const c = runCascade(b);
    expect(c.acts[3]).toBe(1);
    expect(c.acts[10]).toBe(1);
    expect(c.acts[11]).toBe(1);
    // 12 挨着农庄，自己收一道，再收方尖碑折来的一道
    expect(c.acts[12]).toBe(2);
    expect(c.charge[10]).toBeCloseTo(TUNE.farmPlains * TUNE.obeliskPower[0]!, 5);
    // 朝西：三个方向里有一个正对着农庄——不回射
    b.hexes[3]!.rot = 2;
    const back = runCascade(b);
    expect(back.pulses.some((p) => p.from === 3 && p.to === 4)).toBe(false);
  });
  it('长城：两座烽火台在一条直线上就连成墙；墙外来的脉冲点到一座，其余由近到远一拍一座', () => {
    const b = blank();
    // 18–1–2–10 是一条直线
    put(b, 18, 'beacon'); put(b, 1, 'barracks'); put(b, 2, 'tower'); put(b, 10, 'beacon'); put(b, 17, 'farm');
    expect(findWalls(b)).toEqual([[18, 1, 2, 10]]);
    const c = runCascade(b);
    expect([c.acts[18], c.acts[1], c.acts[2], c.acts[10]]).toEqual([1, 1, 1, 1]);
    expect(c.pulses.filter((p) => p.kind === 'wall').map((p) => [p.to, p.wave])).toEqual([[1, 1], [2, 2], [10, 3]]);
    // 中间隔着圣山就连不成
    b.hexes[2]!.card = null;
    b.hexes[2]!.terrain = 'mountain';
    expect(findWalls(b)).toEqual([]);
  });
  it('星环塔：把收到的脉冲传给恰好隔两格的那一座；邻格的词条也带过去', () => {
    const b = blank();
    // 塔在 2，连着 4（隔两格）；农庄在 1 点塔；塔旁边一座雷神殿
    put(b, 1, 'farm'); put(b, 2, 'starring', 1, 4); put(b, 4, 'barracks'); put(b, 3, 'thunder');
    expect(linkTarget(b, 2)).toBe(4);
    const ev = evaluate(b, 'greece');
    expect(ev.cascade.acts[4]).toBe(1);
    // 4 自己挨着 3 上的雷神殿；把雷神殿挪到只挨着塔的 9 上，词条照样带过去
    b.hexes[3]!.card = null;
    put(b, 9, 'thunder');
    const far = evaluate(b, 'greece');
    expect(far.squads[far.stats[4]!.squad]!.traits.thunder).toBeGreaterThan(0);
  });
});

describe('连锁：什么样的环都会停', () => {
  const check = (b: Board): void => {
    const c = runCascade(b);
    for (const a of c.acts) expect(a).toBeLessThanOrEqual(MAX_ACTS);
    // 收下的脉冲不超过 18 座 × 4 次；送到的也有界
    expect(c.pulses.filter((p) => p.ok).length).toBeLessThanOrEqual(18 * MAX_ACTS);
    expect(c.pulses.length).toBeLessThan(1200);
    expect(c.waves).toBeLessThan(64);
    // 再算一遍，一模一样
    expect(runCascade(b)).toEqual(c);
  };
  it('两座星环塔互相连着（A↔B）', () => {
    const b = blank();
    put(b, 2, 'starring', 1, 4); put(b, 4, 'starring', 1, 2); put(b, 1, 'farm', 3); put(b, 3, 'farm', 3);
    check(b);
    expect(runCascade(b).acts[2]).toBe(MAX_ACTS);
  });
  it('三座星环塔连成一圈', () => {
    const b = blank();
    // 1 → 3 → 5 → 1 两两隔两格
    put(b, 1, 'starring', 1, 3); put(b, 3, 'starring', 1, 5); put(b, 5, 'starring', 1, 1); put(b, 2, 'farm', 3); put(b, 4, 'farm', 3); put(b, 6, 'farm', 3);
    check(b);
  });
  it('长城 + 方尖碑 + 星环塔搅在一起', () => {
    const b = blank();
    put(b, 18, 'beacon'); put(b, 1, 'obelisk', 1, 3); put(b, 2, 'starring', 1, 18); put(b, 10, 'beacon');
    put(b, 17, 'farm', 3); put(b, 7, 'farm', 3); put(b, 9, 'beacon'); put(b, 5, 'beacon'); put(b, 15, 'obelisk', 1, 5); put(b, 6, 'pyramid', 1, 0);
    put(b, 3, 'obelisk', 1, 3); put(b, 11, 'starring', 1, 6); put(b, 4, 'bloodaltar');
    check(b);
  });
  it('乱摆三千座岛：每座都停、都不超上限、重算一致', () => {
    const r = createRng(42);
    for (let n = 0; n < 3000; n++) {
      const b = generateBoard(r);
      for (let i = 1; i < HEX_COUNT; i++) {
        const h = b.hexes[i]!;
        h.unlocked = true;
        if (h.terrain === 'mountain' || rngInt(r, 10) === 0) continue;
        // 传导和起点多放一些，专挑容易成环的
        const loopy: CardType[] = ['starring', 'obelisk', 'beacon', 'farm', 'pyramid', 'bloodaltar'];
        h.card = rngInt(r, 2) === 0 ? loopy[rngInt(r, loopy.length)]! : ALL_CARDS[rngInt(r, ALL_CARDS.length)]!;
        h.level = 1 + rngInt(r, 3);
        h.rot = CARD[h.card].orient === 'link' ? rngInt(r, HEX_COUNT) : rngInt(r, 6);
      }
      check(b);
    }
  });
});

describe('五套招牌连锁', () => {
  it('太阳长城：狼烟扫过连弩和金字塔；连弩带日炎、开战多一波齐射；金字塔过载', () => {
    const p = preset('sunwall')!;
    const ev = evaluate(p.board, p.empire);
    const c = ev.cascade;
    expect(c.walls).toEqual([[18, 1, 2, 10]]);
    expect(c.pulses.some((x) => x.kind === 'wall' && x.to === 1 && x.ok)).toBe(true);
    expect(c.pulses.some((x) => x.kind === 'beam' && x.from === 2 && x.to === 1 && x.ok)).toBe(true);
    const xbow = ev.towers[ev.stats[1]!.tower]!;
    expect(xbow.kind).toBe('crossbow');
    expect(xbow.traits.sun).toBeGreaterThan(0);
    expect(xbow.volley).toBeGreaterThan(0);
    expect(c.acts[2]).toBeGreaterThanOrEqual(2);
    expect(ev.pyramids[0]!.dmg).toBeGreaterThan(TUNE.pyramidDmg * 1.4);
  });
  it('不死豹神：豹武士同时带绷带和锯刃', () => {
    const p = preset('undead')!;
    const ev = evaluate(p.board, p.empire);
    const s = ev.squads[ev.stats[1]!.squad]!;
    expect(s.kind).toBe('jaguar');
    expect(s.traits.bandage).toBeGreaterThan(0);
    expect(s.traits.obsidian).toBeGreaterThan(1);
    // 打一仗：真有豹武士倒下又爬起来
    const b = createBattle({ ev, empire: p.empire, tier: 1, stat: 1 }, { ev: evaluate(PRESETS[4]!.board, 'qin'), empire: 'qin', tier: 1, stat: 1 }, 7, { record: true, autoPlayer: true });
    let revived = 0;
    while (!b.over) {
      stepBattle(b);
      revived += b.events.filter((e) => e.k === 'revive').length;
      b.events.length = 0;
    }
    expect(revived).toBeGreaterThan(0);
  });
  it('方尖碑三折：三座雷神殿都存了雷；历法石挨着一座', () => {
    const p = preset('prism')!;
    const ev = evaluate(p.board, p.empire);
    for (const t of [10, 11, 12]) expect(ev.cascade.acts[t]).toBeGreaterThanOrEqual(2);
    expect(ev.cascade.pulses.filter((x) => x.from === 3 && x.kind === 'beam' && x.wave === 1).map((x) => x.to).sort()).toEqual([10, 11, 12]);
    expect(ev.bolts.reduce((s, b) => s + b.n, 0)).toBeGreaterThanOrEqual(8);
    expect(ev.calendars[0]!.hexes).toContain(12);
    // 开战第 1 秒起真的劈下来；5 秒后历法石再催一道
    const b = createBattle({ ev, empire: p.empire, tier: 1, stat: 1 }, { ev: evaluate(PRESETS[4]!.board, 'qin'), empire: 'qin', tier: 1, stat: 1 }, 3, { record: true, autoPlayer: false });
    let early = 0, turn = 0;
    while (!b.over && b.t < 7) {
      stepBattle(b);
      for (const e of b.events) {
        if (e.k === 'bolt' && e.side === 0 && b.t < 3) early++;
        if (e.k === 'turn' && e.side === 0) turn++;
      }
      b.events.length = 0;
    }
    expect(early).toBeGreaterThanOrEqual(8);
    expect(turn).toBeGreaterThanOrEqual(1);
  });
  it('隔空献祭：墙上的星环塔把两道狼烟传进血祭坛，召出两条羽蛇', () => {
    const p = preset('twins')!;
    const ev = evaluate(p.board, p.empire);
    expect(ev.cascade.pulses.filter((x) => x.kind === 'link' && x.from === 2 && x.to === 4 && x.ok).length).toBe(2);
    const s = ev.squads[ev.stats[4]!.squad]!;
    expect(s.kind).toBe('serpent');
    expect(s.count).toBe(2);
  });
  it('十二金人：巨像和重盾都披甲带电；巨像多一层青铜', () => {
    const p = preset('colossus')!;
    const ev = evaluate(p.board, p.empire);
    const col = ev.squads[ev.stats[2]!.squad]!, hop = ev.squads[ev.stats[10]!.squad]!;
    expect(col.kind).toBe('colossus');
    expect(hop.kind).toBe('hoplite');
    for (const s of [col, hop]) {
      expect(s.traits.bronze).toBeGreaterThan(0);
      expect(s.traits.thunder).toBeGreaterThan(0);
    }
    expect(ev.cascade.acts[2]).toBe(1);
    const bare = cloneBoard(p.board);
    bare.hexes[1]!.card = null;
    const before = evaluate(bare, p.empire);
    expect(col.hp).toBeGreaterThan(before.squads[before.stats[2]!.squad]!.hp);
  });
});

describe('一局的规则', () => {
  it('开局：一座校场、四张牌、没有连锁；同一个种子同一局', () => {
    for (const e of EMPIRES) {
      const run = createRun(77, e);
      expect(run.hand.length).toBe(4);
      expect(run.board.hexes.filter((h) => h.card !== null).length).toBe(2);
      expect(evalPlayer(run).cascade.pulses.length).toBe(0);
      expect(createRun(77, e)).toEqual(run);
      expect(run.rivals.map((r) => r.empire).sort()).toEqual(EMPIRES.filter((x) => x !== e).slice().sort());
    }
  });
  it('放牌、叠牌升级、合并、移位、转向、花钱升级、扩地、换牌、卖牌', () => {
    const run = createRun(5, 'egypt');
    run.gold = 1000;
    const empty = (): number => run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.card === null && h.terrain !== 'mountain');
    run.hand = [{ type: 'farm', loot: false }, { type: 'farm', loot: false }, { type: 'pyramid', loot: false }, { type: 'farm', loot: false }];
    const a = empty();
    expect(place(run, 0, a)).toBe(true);
    const b = empty();
    expect(place(run, 0, b)).toBe(true);
    // 两座一级农庄并成一座二级，空出一格
    expect(canMerge(run, a, b)).toBe(true);
    expect(merge(run, a, b)).toBe(true);
    expect(run.board.hexes[a]!.card).toBe(null);
    expect(run.board.hexes[b]!.level).toBe(2);
    // 金字塔带着朝向放下去，再转一下
    expect(place(run, 0, a, 4)).toBe(true);
    expect(run.board.hexes[a]!.rot).toBe(4);
    expect(rotate(run, a)).toBe(true);
    expect(run.board.hexes[a]!.rot).toBe(5);
    expect(rotate(run, b)).toBe(false);
    // 同名牌叠在二级上：先攒半级（等级不变、战力不变），再来一张才到三级——三级不管怎么来都是四张牌
    const before = evalPlayer(run).power;
    expect(place(run, 0, b)).toBe(true);
    expect(run.board.hexes[b]!.level).toBe(2);
    expect(run.board.hexes[b]!.half).toBe(true);
    expect(evalPlayer(run).power).toBe(before);
    expect(cardsIn(run.board.hexes[b]!)).toBe(3);
    run.hand = [{ type: 'farm', loot: false }, { type: 'farm', loot: false }];
    expect(place(run, 0, b)).toBe(true);
    expect(run.board.hexes[b]!.level).toBe(3);
    expect(run.board.hexes[b]!.half).toBe(false);
    expect(cardsIn(run.board.hexes[b]!)).toBe(4);
    // 满级了叠不上去
    expect(canPlace(run, 0, b)).toBe(false);
    expect(canPlace(run, 0, 0)).toBe(false);
    // 移位：头一次免费，第二次收钱
    const to = empty();
    const g0 = run.gold;
    expect(move(run, a, to)).toBe(true);
    expect(run.gold).toBe(g0);
    expect(move(run, to, a)).toBe(true);
    expect(run.gold).toBe(g0 - TUNE.moveCost);
    expect(upgrade(run, a)).toBe(true);
    expect(run.gold).toBe(g0 - TUNE.moveCost - TUNE.levelCost[0]!);
    expect(expand(run, 0)).toBe(true);
    expect(run.board.hexes.filter((h) => h.unlocked).length).toBe(10);
    // 换牌不限次数，一年之内越换越贵（每次乘 redrawGrow），钱不够就换不了
    const g1 = run.gold;
    expect(redrawCost(run)).toBe(TUNE.redrawCost);
    expect(redraw(run)).toBe(true);
    expect(run.hand.length).toBe(TUNE.drawPerYear);
    expect(redrawCost(run)).toBe(TUNE.redrawCost * TUNE.redrawGrow);
    expect(redraw(run)).toBe(true);
    expect(redraw(run)).toBe(true);
    expect(run.gold).toBe(g1 - redrawPrice(0) - redrawPrice(1) - redrawPrice(2));
    expect([0, 1, 2, 3].map(redrawPrice)).toEqual([15, 45, 135, 405]);
    run.gold = redrawPrice(3) - 1;
    expect(redraw(run)).toBe(false);
    expect(sell(run, 0)).toBe(true);
    expect(run.hand.length).toBe(TUNE.drawPerYear - 1);
  });
  it('拆除：除了王城都能拆，那一格空出来、能再放牌；每张叠进去的牌退一份钱', () => {
    const run = createRun(5, 'egypt');
    const empty = (): number => run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.card === null && h.terrain !== 'mountain');
    run.hand = [{ type: 'altar', loot: false }, { type: 'altar', loot: false }, { type: 'altar', loot: false }, { type: 'barracks', loot: false }];
    const a = empty();
    for (let k = 0; k < 3; k++) expect(place(run, 0, a)).toBe(true);
    // 三张祭坛：二级 + 半级
    expect([run.board.hexes[a]!.level, run.board.hexes[a]!.half]).toEqual([2, true]);
    const oracle = evalPlayer(run).oracle;
    expect(oracle).toBeGreaterThan(TUNE.capitalOracle);
    // 王城拆不了；没建筑的格子、没开的格子也拆不了
    expect(canDemolish(run, 0)).toBe(false);
    expect(demolish(run, 0)).toBe(false);
    expect(canDemolish(run, empty())).toBe(false);
    expect(canDemolish(run, run.board.hexes.findIndex((h) => !h.unlocked))).toBe(false);
    const g0 = run.gold;
    expect(demolishRefund(run, a)).toBe(3 * TUNE.demolishGold);
    expect(demolish(run, a)).toBe(true);
    expect(run.gold).toBe(g0 + 3 * TUNE.demolishGold);
    expect(run.board.hexes[a]).toMatchObject({ card: null, level: 0, half: false, rot: 0, unlocked: true });
    expect(evalPlayer(run).oracle).toBe(TUNE.capitalOracle);
    // 空出来的格子能放别的牌
    expect(canPlace(run, 0, a)).toBe(true);
    expect(place(run, 0, a)).toBe(true);
    expect(run.board.hexes[a]!.card).toBe('barracks');
    // 一级退 1 张、二级 2 张、三级 4 张的钱
    for (const [level, cards] of [[1, 1], [2, 2], [3, 4]] as const) {
      run.board.hexes[a]!.level = level;
      expect(demolishRefund(run, a)).toBe(cards * TUNE.demolishGold);
    }
    // 不在建造阶段拆不了
    run.phase = 'loot';
    expect(demolish(run, a)).toBe(false);
  });
  it('半级：花金币从二级升三级收半价；合并时攒着的半级折成金币；移位带着走', () => {
    const run = createRun(6, 'qin');
    run.gold = 1000;
    const free = run.board.hexes.map((h, i) => (i > 0 && h.unlocked && h.card === null && h.terrain !== 'mountain' ? i : -1)).filter((i) => i >= 0);
    const [a, b, c] = free as [number, number, number];
    for (const i of [a, b]) Object.assign(run.board.hexes[i]!, { card: 'tower', level: 2, half: true });
    expect(upgradeCost(run, a)).toBe(Math.round(TUNE.levelCost[1]! / 2));
    run.board.hexes[a]!.half = false;
    expect(upgradeCost(run, a)).toBe(TUNE.levelCost[1]);
    run.board.hexes[a]!.half = true;
    // 移位：半级跟着走，原地清干净
    expect(move(run, a, c)).toBe(true);
    expect(run.board.hexes[c]).toMatchObject({ card: 'tower', level: 2, half: true });
    expect(run.board.hexes[a]).toMatchObject({ card: null, level: 0, half: false });
    // 两座二级（各攒着半级）并成三级：两份半级各折一张牌的钱
    const g0 = run.gold;
    expect(mergeRefund(run, c, b)).toBe(2 * TUNE.sellGold);
    expect(merge(run, c, b)).toBe(true);
    expect(run.board.hexes[b]).toMatchObject({ card: 'tower', level: 3, half: false });
    expect(run.gold).toBe(g0 + 2 * TUNE.sellGold);
    // 花金币升级：半级清掉
    Object.assign(run.board.hexes[a]!, { card: 'farm', level: 2, half: true });
    const g1 = run.gold;
    expect(upgrade(run, a)).toBe(true);
    expect(run.board.hexes[a]).toMatchObject({ level: 3, half: false });
    expect(run.gold).toBe(g1 - Math.round(TUNE.levelCost[1]! / 2));
  });
  it('对手也照四张牌一座三级的规矩长；岛满了会拆一座换上更好的', () => {
    const r = createRng(21);
    const rv = { empire: 'greece' as const, board: generateBoard(r), oracle: 0, walls: 4, bank: 0 };
    growRival(rv, { ...DIFFICULTY[1]!, skill: 1 }, 60, r, 6);
    // 长了 60 张牌：四段外圈都开了；每座建筑的牌数 = 一级 1、二级 2（+ 半级 1）、三级 4
    expect(rv.board.hexes.every((h) => h.unlocked)).toBe(true);
    for (const h of rv.board.hexes) expect(h.half === true && h.level !== 2).toBe(false);
    // 摆满的岛上换一张更好的牌进来：分数只涨不跌
    const full = blank();
    for (let i = 1; i < HEX_COUNT; i++) put(full, i, 'altar', 3);
    expect(validHexes(full, 'barracks').length).toBe(0);
    const before = evaluate(full, 'qin', 3).power;
    const s = bestSwap(full, 'qin', 3, 'barracks', { power: 1, oracle: 0, gold: 0 }, 5);
    expect(s).not.toBe(null);
    expect(s!.gain).toBeGreaterThan(0);
    expect(evaluate(full, 'qin', 3).power).toBe(before);
    // 满岛都是三级兵营的时候，一张一级祭坛换不进去
    for (let i = 1; i < HEX_COUNT; i++) put(full, i, 'barracks', 3);
    expect(bestSwap(full, 'qin', 3, 'altar', { power: 1, oracle: 0, gold: 0 }, 5)).toBe(null);
  });
  it('神谕攒够了飞升；打一年：对手也长、发牌、赢了有战利品（头一张是败者的专属牌）', () => {
    expect([tierOf(0), tierOf(TUNE.tierAt[0]), tierOf(TUNE.tierAt[1])]).toEqual([1, 2, 3]);
    const run = createRun(9, 'qin');
    const b = beginBattle(run, false, true)!;
    for (const u of b.units) if (u.side === 1) u.hp = 0.01;
    runBattle(b);
    run.oracle = TUNE.tierAt[0] - 2;
    const rep = endBattle(run, b);
    expect(rep.won).toBe(true);
    expect(rep.ascended).toBe(2);
    expect(playerTier(run)).toBe(2);
    expect(run.phase).toBe('loot');
    expect(run.year).toBe(2);
    expect(CARD[run.loot![0]!.type].empire).toBe(run.rivals[rep.rival]!.empire);
    expect(takeLoot(run, 0)).toBe(true);
    expect(run.phase).toBe('build');
  });
  it('输三场亡国；输的那一年对手不长', () => {
    const run = createRun(11, 'greece');
    for (let k = 0; k < 3; k++) {
      const before = JSON.stringify(run.rivals.map((r) => r.board));
      const b = beginBattle(run, false, true)!;
      for (const u of b.units) if (u.side === 0) u.hp = 0.01;
      runBattle(b);
      expect(endBattle(run, b).won).toBe(false);
      expect(JSON.stringify(run.rivals.map((r) => r.board))).toBe(before);
    }
    expect(run.phase).toBe('lost');
  });
  it('存档：读得回来；旧版本的存档当作没有', () => {
    const m = createMeta();
    m.run = createRun(3, 'aztec');
    const back = parseMeta(serializeMeta(m))!;
    expect(back.run).toEqual(m.run);
    expect(parseMeta('{"v":1,"unlocked":2,"best":{"forge":1,"swarm":-1,"tech":-1,"gold":-1},"runs":3,"wins":1,"run":null}')).toBe(null);
    expect(parseMeta('not json')).toBe(null);
    // 加"半级"之前存下的局：读回来当作没攒
    const old = createMeta();
    old.run = createRun(8, 'aztec');
    const text = serializeMeta(old).replace(/"half":(true|false),/g, '');
    expect(text).not.toContain('"half"');
    const got = parseMeta(text)!;
    expect(got.run).not.toBe(null);
    for (const b of [got.run!.board, ...got.run!.rivals.map((x) => x.board)]) for (const h of b.hexes) expect(h.half).toBe(false);
    const won = createRun(3, 'aztec');
    won.phase = 'won';
    expect(recordRun(m, won)).toBe(true);
    expect(m.unlocked).toBe(1);
  });
});

describe('战场', () => {
  const line = (count: number, o: Partial<Squad> = {}): Squad => ({ kind: 'line', count, hp: 1, dmg: 1, rate: 1, armor: 0, shield: 0, traits: { bronze: 0, sun: 0, bandage: 0, obsidian: 0, thunder: 0 }, opener: 0, from: 1, ...o });
  const army = (squads: Squad[]) => ({ ...evaluate(blank(), 'qin'), squads, units: 0 });
  it('同一个种子同一场；换一个种子不一样', () => {
    const run = (seed: number): string => {
      const b = createBattle({ ev: army([line(20)]), empire: 'qin', tier: 1, stat: 1 }, { ev: army([line(20)]), empire: 'egypt', tier: 1, stat: 1 }, seed, { autoPlayer: true });
      runBattle(b);
      return `${b.t.toFixed(2)}|${b.winner}|${b.units.map((u) => u.hp.toFixed(1)).join(',')}`;
    };
    expect(run(1)).toBe(run(1));
    expect(run(1)).not.toBe(run(2));
  });
  it('绷带：倒下的兵 1 秒后爬起来，只一次', () => {
    const t = { bronze: 0, sun: 0, bandage: 0.5, obsidian: 0, thunder: 0 };
    const b = createBattle({ ev: army([line(10, { traits: t })]), empire: 'egypt', tier: 1, stat: 1 }, { ev: army([line(14)]), empire: 'qin', tier: 1, stat: 1 }, 5, { record: true });
    const revived = new Map<number, number>();
    while (!b.over) {
      stepBattle(b);
      for (const e of b.events) if (e.k === 'revive') revived.set(e.id, (revived.get(e.id) ?? 0) + 1);
      b.events.length = 0;
    }
    expect(revived.size).toBeGreaterThan(0);
    for (const n of revived.values()) expect(n).toBe(1);
  });
  it('没有绷带、历法石、祭坛的时候，仗打到一半不会多出兵来（没有"等自己人倒下再触发"的东西）', () => {
    for (const p of [PRESETS[0]!, PRESETS[3]!, PRESETS[4]!]) {
      const ev = evaluate(p.board, p.empire);
      const b = createBattle({ ev, empire: p.empire, tier: 1, stat: 1 }, { ev: army([line(60)]), empire: 'qin', tier: 1, stat: 1 }, 2, { autoPlayer: true });
      const n0 = b.units.length;
      runBattle(b);
      expect(b.units.length).toBe(n0);
    }
  });
  it('高一阶的 12 个兵打得过凡人的 15 个，打不过 30 个', () => {
    const fight = (n: number): number => {
      let w = 0;
      for (let s = 0; s < 20; s++) {
        const b = createBattle({ ev: army([line(12)]), empire: 'qin', tier: 2, stat: 1 }, { ev: army([line(n)]), empire: 'qin', tier: 1, stat: 1 }, 100 + s, {});
        b.auto = [false, false];
        runBattle(b);
        if (b.winner === 0) w++;
      }
      return w;
    };
    expect(fight(15)).toBeGreaterThan(12);
    expect(fight(30)).toBe(0);
  });
});

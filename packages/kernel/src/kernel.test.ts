import { describe, expect, it } from 'vitest';
import {
  axisDir, ALL_CARDS, CARD, DIFFICULTY, EMPIRES, HEX_COUNT, MAX_ACTS, PRESETS, TUNE, beginBattle, bestSwap, canDemolish, canMerge, canMove, canPlace, cardsIn, cloneBoard, createBattle, createMeta, createRng, createRun, deckWeights, decreeDirs, demolish, demolishRefund, drop, dropKind,
  endBattle, evalPlayer, evaluate, expand, findWalls, generateBoard, growRival, isOpening, linkTarget, lootLevel, lootPool, merge, mergeRefund, move, parseMeta, place, playerTier, preset, rankOf, previewDrop, previewPlace, recordRun, redraw, redrawCost, redrawPrice, rngInt, rotate, runBattle,
  runCascade, sell, serializeMeta, stackOnlyHalf, stepBattle, takeLoot, tierMul, tierOf, upgrade, upgradeCost, validHexes,
  EMPIRE_CARDS, RECIPES, planCard, powerSplit, recipeProgressed, recipeStates, recipesHelped, recipesShown, sideLeft, spoilLevel, spoilPlan, squadResults, troopPowerLeft,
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
  it('农庄向周围六格各发一道；王城也收，空地不收', () => {
    const b = blank();
    put(b, 1, 'farm'); put(b, 2, 'barracks'); put(b, 7, 'tower');
    const c = runCascade(b);
    expect(c.acts[2]).toBe(1);
    expect(c.acts[7]).toBe(1);
    expect(c.acts[0]).toBe(1);
    expect(c.pulses.length).toBe(3);
    expect(c.waves).toBe(1);
    // 王城被点亮：近卫多一截
    expect(evaluate(b, 'qin').squads[0]).toMatchObject({ kind: 'guard', count: Math.round(TUNE.capitalGuard * (1 + TUNE.capitalCharge * TUNE.farmPlains)) });
  });
  it('王城的王令：朝一个方向点亮沿途所有建筑；第二阶两道、第三阶三道，互隔 120°', () => {
    const b = blank();
    // 从王城出发：方向 0 是 3、11；方向 2 是 5、15；方向 4 是 1、7
    put(b, 3, 'barracks'); put(b, 11, 'tower'); put(b, 5, 'barracks'); put(b, 15, 'tower'); put(b, 7, 'tower'); put(b, 4, 'barracks');
    const lit = (tier: number): number[] => runCascade(b, tier).pulses.filter((p) => p.kind === 'royal' && p.ok).map((p) => p.to).sort((x, y) => x - y);
    expect(lit(1)).toEqual([3, 11]);
    expect(lit(2)).toEqual([3, 5, 11, 15]);
    expect(lit(3)).toEqual([3, 5, 7, 11, 15]);
    expect(decreeDirs(5, 3)).toEqual([5, 1, 3]);
    // 转一下：对着 4（方向 1），13 上没有建筑
    b.hexes[0]!.rot = 1;
    expect(lit(1)).toEqual([4]);
    // 估值走的是同一套：第二阶多出来的那一道也算进去
    b.hexes[0]!.rot = 0;
    expect(evaluate(b, 'qin', 2).cascade.acts[5]).toBe(1);
    expect(evaluate(b, 'qin', 1).cascade.acts[5]).toBe(0);
  });
  it('王城不挡光：金字塔、方尖碑的光点亮它之后接着往前走；星环塔不连王城', () => {
    const b = blank();
    b.hexes[0]!.rot = 1;
    // 方尖碑在 6 朝东（方向 0）：正前方先过王城，再到 3
    put(b, 17, 'farm'); put(b, 6, 'obelisk', 1, 0); put(b, 3, 'barracks');
    const c = runCascade(b);
    expect(c.pulses.filter((p) => p.from === 6 && p.kind === 'beam').map((p) => p.to).sort((x, y) => x - y)).toEqual([0, 3]);
    expect([c.acts[0], c.acts[3]]).toEqual([1, 1]);
    put(b, 9, 'starring', 1, 0);
    expect(linkTarget(b, 9)).not.toBe(0);
  });
  it('祭坛直传：脉冲沿原方向穿过去，点亮身后的第一座建筑；不在一条线上跳来的不传', () => {
    const b = blank();
    b.hexes[0]!.rot = 1;
    // 18–1–2–10 是一条直线：农庄在 18，祭坛在 1，身后 2 空着、10 上一座校场
    put(b, 18, 'farm'); put(b, 1, 'altar'); put(b, 10, 'barracks');
    let c = runCascade(b);
    expect(c.acts[1]).toBe(1);
    expect(c.acts[10]).toBe(1);
    expect(c.pulses.find((p) => p.from === 1)).toMatchObject({ to: 10, wave: 1, kind: 'pulse' });
    // 三级祭坛传出去的更强
    b.hexes[1]!.level = 3;
    c = runCascade(b);
    expect(c.charge[10]).toBeCloseTo(TUNE.farmPlains * TUNE.relayPower[2]!, 5);
    // 两座祭坛排成一线：一路传下去，不回头
    b.hexes[1]!.level = 1;
    put(b, 2, 'altar');
    c = runCascade(b);
    expect([c.acts[1], c.acts[2], c.acts[10]]).toEqual([1, 1, 1]);
    expect(c.waves).toBe(3);
    // 星环塔隔空跳来的（不在一条轴线上）不传
    const d = blank();
    d.hexes[0]!.rot = 1;
    put(d, 7, 'farm'); put(d, 8, 'starring', 1, 10); put(d, 10, 'altar'); put(d, 11, 'barracks'); put(d, 12, 'barracks'); put(d, 3, 'barracks');
    expect(axisDir(8, 10)).toBe(-1);
    const e = runCascade(d);
    expect(e.acts[10]).toBe(1);
    expect(e.pulses.some((p) => p.from === 10)).toBe(false);
  });
  it('长城上的祭坛：狼烟穿过去还是这道墙的狼烟，不会回头把墙再点一遍', () => {
    const b = blank();
    b.hexes[0]!.rot = 1;
    put(b, 18, 'beacon'); put(b, 1, 'altar'); put(b, 2, 'tower'); put(b, 10, 'beacon'); put(b, 17, 'farm');
    const c = runCascade(b);
    // 农庄点 18：狼烟扫到 1、2、10 各一次；祭坛把狼烟往前递给 2（多一次），仅此而已
    expect([c.acts[18], c.acts[1], c.acts[2], c.acts[10]]).toEqual([1, 1, 2, 1]);
  });
  it('王城能当长城的一头：一座烽火台放在过王城的轴线上就成墙', () => {
    const b = blank();
    b.hexes[0]!.rot = 1;
    // 17–6–0–3–11 是一条直线：烽火台在 17，农庄在 16 点它
    put(b, 17, 'beacon'); put(b, 16, 'farm');
    expect(findWalls(b)).toEqual([[17, 6, 0]]);
    let c = runCascade(b);
    // 农庄点烽火台，狼烟扫到王城
    expect([c.acts[17], c.acts[0]]).toEqual([1, 1]);
    // 墙中间放一座校场：它也挨着农庄，墙被从两处点着，三座各亮两次
    put(b, 6, 'barracks');
    c = runCascade(b);
    expect([c.acts[17], c.acts[6], c.acts[0]]).toEqual([2, 2, 2]);
    // 不在过王城的轴线上的烽火台连不上王城；光有王城没有烽火台也不成墙
    b.hexes[17]!.card = null;
    put(b, 8, 'beacon');
    expect(findWalls(b)).toEqual([]);
    b.hexes[8]!.card = null;
    // 两道墙都过王城：一道的狼烟扫到王城，另一道跟着亮
    put(b, 17, 'beacon'); put(b, 13, 'beacon'); put(b, 4, 'tower');
    expect(findWalls(b).map((w) => w.join('-')).sort()).toEqual(['0-4-13', '17-6-0']);
    expect(runCascade(b).acts[4]).toBeGreaterThanOrEqual(1);
  });
  it('过载：出兵的建筑被点到 3 次以上，兵的血量、伤害多一截', () => {
    const b = blank();
    b.hexes[0]!.rot = 1;
    put(b, 2, 'barracks'); put(b, 1, 'farm'); put(b, 3, 'farm'); put(b, 9, 'farm');
    let ev = evaluate(b, 'qin');
    expect(ev.cascade.acts[2]).toBe(3);
    const hot = ev.squads[ev.stats[2]!.squad]!;
    expect(hot).toMatchObject({ surge: true, hp: TUNE.surge, dmg: TUNE.surge });
    b.hexes[9]!.card = null;
    ev = evaluate(b, 'qin');
    expect(ev.squads[ev.stats[2]!.squad]).toMatchObject({ surge: false, hp: 1, dmg: 1 });
  });
  it('圣山能建：祭坛、雷神殿、箭楼建在上面更强；不挡光、不挡墙', () => {
    const b = blank();
    b.hexes[0]!.rot = 1;
    put(b, 2, 'altar'); put(b, 9, 'tower'); put(b, 8, 'thunder'); put(b, 1, 'farm');
    const flat = evaluate(b, 'greece');
    for (const i of [2, 9, 8]) b.hexes[i]!.terrain = 'mountain';
    const high = evaluate(b, 'greece');
    expect(high.oracle - flat.oracle).toBe(Math.round(TUNE.altarOracle * TUNE.altarMountain) - TUNE.altarOracle);
    expect(high.towers[0]!.dmg).toBeCloseTo(flat.towers[0]!.dmg * TUNE.towerMountain, 5);
    expect(high.bolts[0]!.dmg).toBeCloseTo(flat.bolts[0]!.dmg * TUNE.thunderMountain, 5);
    const run = createRun(5, 'egypt');
    const m = run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.terrain === 'mountain');
    run.hand = [{ type: 'altar', loot: false }];
    expect(canPlace(run, 0, m)).toBe(true);
    expect(place(run, 0, m)).toBe(true);
  });
  it('二级农庄隔一拍再发一次', () => {
    const b = blank();
    put(b, 1, 'farm', 2); put(b, 2, 'barracks');
    const c = runCascade(b);
    expect(c.acts[2]).toBe(2);
    expect(c.pulses.filter((p) => p.to === 2).map((p) => p.wave)).toEqual([0, 2]);
  });
  it('金字塔朝正前方射一道光：沿途的建筑都亮（王城也亮），圣山不挡', () => {
    const b = blank();
    b.hexes[0]!.rot = 1;
    // 17–6–0–3–11 是一条直线（方向 0 = 朝东）
    put(b, 17, 'pyramid', 1, 0); put(b, 6, 'barracks'); put(b, 3, 'tower'); put(b, 11, 'barracks');
    let c = runCascade(b);
    expect([c.acts[6], c.acts[0], c.acts[3], c.acts[11]]).toEqual([1, 1, 1, 1]);
    b.hexes[3]!.card = null;
    b.hexes[3]!.terrain = 'mountain';
    c = runCascade(b);
    expect([c.acts[6], c.acts[11]]).toEqual([1, 1]);
    // 转个方向就照不到了
    b.hexes[17]!.rot = 3;
    expect(runCascade(b).acts[6]).toBe(0);
  });
  it('方尖碑：朝前方三个方向各折一道，打到那个方向上的第一座建筑，威力 +30%，不回射来处', () => {
    const b = blank();
    b.hexes[0]!.rot = 2;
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
    // 圣山不挡墙；中间隔着没开的地才连不成
    b.hexes[2]!.card = null;
    b.hexes[2]!.terrain = 'mountain';
    expect(findWalls(b)).toEqual([[18, 1, 2, 10]]);
    b.hexes[2]!.unlocked = false;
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
    const c = runCascade(b, 3);
    for (const a of c.acts) expect(a).toBeLessThanOrEqual(MAX_ACTS);
    // 收下的脉冲不超过 19 座 × 4 次；送到的也有界
    expect(c.pulses.filter((p) => p.ok).length).toBeLessThanOrEqual(HEX_COUNT * MAX_ACTS);
    expect(c.pulses.length).toBeLessThan(1200);
    expect(c.waves).toBeLessThan(64);
    // 再算一遍，一模一样
    expect(runCascade(b, 3)).toEqual(c);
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
        if (rngInt(r, 10) === 0) continue;
        // 传导和起点多放一些，专挑容易成环的
        const loopy: CardType[] = ['starring', 'obelisk', 'beacon', 'farm', 'pyramid', 'bloodaltar', 'altar'];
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
  it('开局：一座校场、四张牌，王令对着校场；同一个种子同一局', () => {
    for (const e of EMPIRES) {
      const run = createRun(77, e);
      expect(run.hand.length).toBe(4);
      expect(run.board.hexes.filter((h) => h.card !== null).length).toBe(2);
      const barracks = run.board.hexes.findIndex((h) => h.card === 'barracks');
      expect(evalPlayer(run).cascade.pulses.map((p) => [p.from, p.to, p.kind])).toEqual([[0, barracks, 'royal']]);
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
    // 移位：不花钱、不限次数
    const to = empty();
    const g0 = run.gold;
    expect(move(run, a, to)).toBe(true);
    expect(move(run, to, a)).toBe(true);
    expect(move(run, a, to)).toBe(true);
    expect(move(run, to, a)).toBe(true);
    expect(run.gold).toBe(g0);
    expect(upgrade(run, a)).toBe(true);
    expect(run.gold).toBe(g0 - TUNE.levelCost[0]!);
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
  it('拖：同名同级的并，空地搬过去，别的建筑互换；王城、没开的地不行；试拖不改岛', () => {
    const run = createRun(6, 'qin');
    const free = run.board.hexes.map((h, i) => (i > 0 && h.unlocked && h.card === null && h.terrain !== 'mountain' ? i : -1)).filter((i) => i >= 0);
    const [a, b, c, d] = free as [number, number, number, number];
    Object.assign(run.board.hexes[a]!, { card: 'tower', level: 2, half: true, rot: 0 });
    Object.assign(run.board.hexes[b]!, { card: 'farm', level: 3, half: false, rot: 0 });
    Object.assign(run.board.hexes[c]!, { card: 'tower', level: 2, half: false, rot: 0 });
    const locked = run.board.hexes.findIndex((h) => !h.unlocked);
    expect(dropKind(run, a, c)).toBe('merge');
    expect(dropKind(run, a, b)).toBe('swap');
    expect(dropKind(run, a, d)).toBe('move');
    expect(dropKind(run, a, 0)).toBe(null);
    expect(dropKind(run, 0, d)).toBe(null);
    expect(dropKind(run, a, locked)).toBe(null);
    expect(dropKind(run, d, a)).toBe(null);
    expect(dropKind(run, a, a)).toBe(null);
    // 能并的两座不算"挪"；空地和别的建筑都挪得过去
    expect([canMove(run, a, c), canMove(run, a, b), canMove(run, a, d)]).toEqual([false, true, true]);
    // 试拖：给出松手之后的样子，岛和金币原样
    const snap = JSON.stringify(run);
    const now = evalPlayer(run);
    const merged = previewDrop(run, a, c)!;
    expect(merged.towers.length).toBe(now.towers.length - 1);
    expect(previewDrop(run, a, b)).not.toBe(null);
    expect(previewDrop(run, a, 0)).toBe(null);
    expect(JSON.stringify(run)).toBe(snap);
    // 互换：等级、半级都跟着走，不花钱；换回来和原来一模一样
    const g0 = run.gold;
    expect(drop(run, a, b)).toBe('swap');
    expect(run.board.hexes[b]).toMatchObject({ card: 'tower', level: 2, half: true });
    expect(run.board.hexes[a]).toMatchObject({ card: 'farm', level: 3, half: false });
    expect(drop(run, b, a)).toBe('swap');
    expect(run.gold).toBe(g0);
    expect(JSON.stringify(run)).toBe(snap);
    // 试拖和真拖是一回事
    const want = previewDrop(run, a, d)!;
    expect(drop(run, a, d)).toBe('move');
    expect(evalPlayer(run).power).toBe(want.power);
    // 不在建造阶段拖不动
    run.phase = 'loot';
    expect(dropKind(run, d, a)).toBe(null);
  });
  it('拖：挪了地方的有朝向的建筑顺手对到最好的方向；原来的方向一样好就不动', () => {
    const run = createRun(5, 'egypt');
    for (const h of run.board.hexes) { h.unlocked = true; h.terrain = 'plains'; if (h.card !== 'capital') { h.card = null; h.level = 0; } }
    // 17–6–0–3–11 是一条直线（方向 0 = 朝东）：金字塔在 17，校场在 6 和 3
    Object.assign(run.board.hexes[17]!, { card: 'pyramid', level: 1, rot: 0 });
    Object.assign(run.board.hexes[6]!, { card: 'barracks', level: 1 });
    Object.assign(run.board.hexes[3]!, { card: 'barracks', level: 1 });
    expect(evalPlayer(run).cascade.acts[6]! + evalPlayer(run).cascade.acts[3]!).toBe(2);
    // 搬到线的另一头：朝东就射出岛外了，对到朝西
    expect(drop(run, 17, 11)).toBe('move');
    expect(run.board.hexes[11]).toMatchObject({ card: 'pyramid', rot: 3 });
    expect(evalPlayer(run).cascade.acts[6]! + evalPlayer(run).cascade.acts[3]!).toBe(2);
    // aim = false：朝向原样带过去
    expect(drop(run, 11, 17, false)).toBe('move');
    expect(run.board.hexes[17]!.rot).toBe(3);
    expect(evalPlayer(run).cascade.acts[6]).toBe(0);
  });
  it('带星级的牌：二级的顶两张、三级的顶四张，照张数叠，封顶三级', () => {
    const run = createRun(6, 'qin');
    const free = run.board.hexes.map((h, i) => (i > 0 && h.unlocked && h.card === null ? i : -1)).filter((i) => i >= 0);
    const [a, b, c] = free as [number, number, number];
    const give = (level: number): void => { run.hand = [{ type: 'pyramid', loot: true, level }]; };
    // 空地上放下去就是那一级
    give(2); expect(place(run, 0, a)).toBe(true);
    expect(run.board.hexes[a]).toMatchObject({ card: 'pyramid', level: 2, half: false });
    give(3); expect(place(run, 0, b)).toBe(true);
    expect(run.board.hexes[b]).toMatchObject({ card: 'pyramid', level: 3, half: false });
    // 满级了叠不上去
    give(2); expect(canPlace(run, 0, b)).toBe(false);
    // 一级 + 二级的牌 = 三张：二级攒半级；再来一张一级的到三级
    run.hand = [{ type: 'pyramid', loot: true }];
    expect(place(run, 0, c)).toBe(true);
    give(2);
    expect(previewPlace(run, 0, c)).not.toBe(null);
    expect(place(run, 0, c)).toBe(true);
    expect(run.board.hexes[c]).toMatchObject({ level: 2, half: true });
    expect(cardsIn(run.board.hexes[c]!)).toBe(3);
    run.hand = [{ type: 'pyramid', loot: true }];
    expect(place(run, 0, c)).toBe(true);
    expect(run.board.hexes[c]).toMatchObject({ level: 3, half: false });
    // 二级 + 二级的牌 = 四张：直接三级；多出来的不退
    give(2); expect(place(run, 0, a)).toBe(true);
    expect(run.board.hexes[a]).toMatchObject({ level: 3, half: false });
    // 拆掉按张数退
    expect(demolishRefund(run, a)).toBe(4 * TUNE.demolishGold);
    // "只攒半级"（预览上说"眼下不变强"）只有一种情况：二级、没攒着半级的建筑上叠一张一级牌
    const at = (level: number, half: boolean) => ({ ...run.board.hexes[a]!, level, half });
    expect([stackOnlyHalf(at(2, false), 1), stackOnlyHalf(at(2, false), 2), stackOnlyHalf(at(2, true), 1)]).toEqual([true, false, false]);
    // 一级建筑上叠二级的牌也是三张，但它当场升到二级（再攒半级）：不算"只攒半级"
    expect(stackOnlyHalf(at(1, false), 2)).toBe(false);
    expect(stackOnlyHalf(at(1, false), 1)).toBe(false);
  });
  it('在场入池：缴获的别国牌摆在岛上、没到三级，就进抽牌和换牌的牌堆；到了三级或者拆掉就退出', () => {
    const run = createRun(8, 'greece');
    run.gold = 1e6;
    const spot = run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.card === null);
    expect(lootPool(run)).toEqual([]);
    const drawn = (): Set<string> => {
      const seen = new Set<string>();
      for (let k = 0; k < 60; k++) { run.redraws = 0; redraw(run); for (const c of run.hand) seen.add(c.type); }
      return seen;
    };
    expect(drawn().has('beacon')).toBe(false);
    run.hand = [{ type: 'beacon', loot: true }];
    expect(place(run, 0, spot)).toBe(true);
    expect(lootPool(run)).toEqual(['beacon']);
    // 本国的专属牌在场不算入池
    expect(deckWeights('greece', false, lootPool(run)).types).toContain('beacon');
    expect(deckWeights('greece', false, lootPool(run)).weights.at(-1)).toBe(TUNE.lootPoolWeight);
    expect(drawn().has('beacon')).toBe(true);
    run.hand = [{ type: 'beacon', loot: false }];
    redraw(run);
    // 抽到的别国牌标着"别国"
    for (let k = 0; k < 80 && !run.hand.some((c) => c.type === 'beacon'); k++) { run.redraws = 0; redraw(run); }
    expect(run.hand.find((c) => c.type === 'beacon')).toMatchObject({ loot: true });
    // 升到三级：退出
    run.board.hexes[spot]!.level = 3;
    expect(lootPool(run)).toEqual([]);
    expect(drawn().has('beacon')).toBe(false);
    // 拆掉：退出
    run.board.hexes[spot]!.level = 1;
    expect(lootPool(run)).toEqual(['beacon']);
    expect(demolish(run, spot)).toBe(true);
    expect(lootPool(run)).toEqual([]);
  });
  it('战利品里败者的专属牌：中后期带二级、三级', () => {
    expect([1, 4, 5, 8, 9, 14].map(lootLevel)).toEqual([1, 1, 2, 2, 3, 3]);
    const run = createRun(9, 'egypt');
    const win = (): void => {
      const b = beginBattle(run, false, true)!;
      for (const u of b.units) u.hp = u.side === 1 ? 0.001 : 1e9;
      runBattle(b);
      endBattle(run, b);
    };
    win();
    expect(run.year).toBe(2);
    expect(run.loot![0]).toMatchObject({ loot: true });
    expect(run.loot![0]!.level).toBe(undefined);
    takeLoot(run, -1);
    run.year = TUNE.lootLevelAt[0] - 1;
    win();
    expect(run.loot![0]).toMatchObject({ loot: true, level: 2 });
    // 后两张是普通牌，不带级
    expect(run.loot!.at(-1)!.level).toBe(undefined);
    takeLoot(run, 0);
    expect(run.hand.at(-1)).toMatchObject({ loot: true, level: 2 });
  });
  it('神恩连着涨：兵的强度在两阶之间按神谕线性地长，飞升那一下只多一道王令', () => {
    expect([0, 13, 26, 52, 78, 200].map(rankOf)).toEqual([1, 1.5, 2, 2.5, 3, 3]);
    expect(tierMul(TUNE.tierStat, 1)).toBe(1);
    expect(tierMul(TUNE.tierStat, 1.5)).toBeCloseTo((1 + TUNE.tierStat[1]) / 2, 9);
    expect(tierMul(TUNE.tierStat, 2)).toBe(TUNE.tierStat[1]);
    expect(tierMul(TUNE.tierStat, 3)).toBe(TUNE.tierStat[2]);
    expect(tierMul(TUNE.tierStat, 9)).toBe(TUNE.tierStat[2]);
    const run = createRun(12, 'qin');
    // 每多一点神谕战力都涨一点；跨过 26 的那一点没有跳一截（王令对着空地的时候）
    run.board.hexes[0]!.rot = (run.board.hexes[0]!.rot + 3) % 6;
    const at = (oracle: number): number => { run.oracle = oracle; return evalPlayer(run).power; };
    const steps = [0, 5, 10, 15, 20, 25, 26, 27, 30, 50, 78].map(at);
    for (let i = 1; i < steps.length; i++) expect(steps[i]!).toBeGreaterThan(steps[i - 1]!);
    expect(at(26) / at(25)).toBeLessThan(1.03);
    expect(at(78) / at(0)).toBeCloseTo(1.98, 2);
    expect(at(500)).toBe(at(78));
    // 开战时两边的兵按各自的神恩乘上去；画面上认的"第几阶"是整数
    run.oracle = 13;
    const b = beginBattle(run, false, true)!;
    expect(b.sides[0].tier).toBe(1);
    expect(b.sides[0].stat).toBeCloseTo((1 + TUNE.tierStat[1]) / 2, 9);
    expect(playerTier(run)).toBe(1);
  });
  it('开局三选一：头一张总是祭坛，另两张是不重样的随机牌；挑完才进建造', () => {
    for (const e of EMPIRES) for (let seed = 1; seed <= 30; seed++) {
      const run = createRun(seed, e, 0, true);
      expect(run.phase).toBe('loot');
      expect(isOpening(run)).toBe(true);
      expect(run.hand.map((c) => c.type)).toEqual(['farm', ...createRun(seed, e).hand.slice(1, 3).map((c) => c.type)]);
      const offer = run.loot!.map((c) => c.type);
      expect(offer[0]).toBe('altar');
      expect(new Set(offer).size).toBe(3);
      // 没挑之前不能建、不能开战
      expect(canPlace(run, 0, 1)).toBe(false);
      expect(beginBattle(run)).toBe(null);
      expect(createRun(seed, e, 0, true)).toEqual(run);
      expect(takeLoot(run, 0)).toBe(true);
      expect(run.phase).toBe('build');
      expect(isOpening(run)).toBe(false);
      expect(run.hand.map((c) => c.type)).toContain('altar');
      expect(run.hand.length).toBe(4);
    }
    // 对手开局也各有一座祭坛
    for (const rv of createRun(4, 'qin', 0, true).rivals) expect(rv.board.hexes.some((h) => h.card === 'altar')).toBe(true);
    // 都不要：折成金币，手里三张
    const run = createRun(3, 'egypt', 0, true);
    const g = run.gold;
    expect(takeLoot(run, -1)).toBe(true);
    expect([run.gold, run.hand.length, run.phase]).toEqual([g + TUNE.lootCash, 3, 'build']);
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
    // 满岛都是三级兵营、只看战力的时候，一张不出兵的商栈换不进去
    for (let i = 1; i < HEX_COUNT; i++) put(full, i, 'barracks', 3);
    expect(bestSwap(full, 'qin', 3, 'market', { power: 1, oracle: 0, gold: 0 }, 5)).toBe(null);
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

describe('配方册', () => {
  const state = (b: Board, owner: 'egypt' | 'aztec' | 'qin' | 'greece', key: string) => recipeStates(b, owner, evaluate(b, owner)).find((x) => x.key === key)!;
  it('五套招牌连锁各自都算成了一套配方', () => {
    for (const p of PRESETS) {
      const st = state(p.board, p.empire, p.key);
      expect(st, p.key).toMatchObject({ done: true, missing: [] });
      expect(st.have).toBe(st.need);
      expect(st.hex).toBeGreaterThan(0);
    }
    // 配方的名字不重样，要的东西都是牌堆里有的
    expect(new Set(RECIPES.map((r) => r.key)).size).toBe(RECIPES.length);
    for (const r of RECIPES) for (const part of r.parts) expect(part === 'foreign' || ALL_CARDS.includes(part)).toBe(true);
  });
  it('不死豹神：三样都在还不够，豹营要同时挨着陵墓和火山炉', () => {
    const b = blank();
    put(b, 1, 'jaguar'); put(b, 2, 'tomb');
    expect(state(b, 'aztec', 'undead')).toMatchObject({ done: false, have: 2, need: 3, missing: ['obsidian'], hex: 1 });
    // 火山炉放在够不着豹营的地方：三样齐了，关系没成
    put(b, 4, 'obsidian');
    expect(state(b, 'aztec', 'undead')).toMatchObject({ done: false, have: 3, missing: [] });
    // 挪到豹营旁边（18 挨着 1）：成了，牌子挂在豹营上
    b.hexes[4]!.card = null; b.hexes[4]!.level = 0;
    put(b, 18, 'obsidian');
    expect(state(b, 'aztec', 'undead')).toMatchObject({ done: true, have: 3, hex: 1 });
  });
  it('配方成了有奖励：主角那座建筑的产出乘 recipeBoost，一座只吃一份；没成就没有', () => {
    const b = blank();
    put(b, 1, 'jaguar'); put(b, 2, 'tomb');
    const before = evaluate(b, 'aztec');
    const n0 = before.squads.find((s) => s.kind === 'jaguar')!.count;
    expect(before.recipes).toEqual([]);
    expect(before.stats[1]!.boost).toBe(false);
    put(b, 18, 'obsidian');
    const after = evaluate(b, 'aztec');
    expect(after.recipes).toEqual(['undead']);
    expect(after.stats[1]!.boost).toBe(true);
    expect(after.squads.find((s) => s.kind === 'jaguar')!.count).toBe(Math.round(n0 * TUNE.recipeBoost));
    expect(after.power).toBeGreaterThan(before.power * 1.2);
    // 连弩同时成了"太阳长城"和"雷霆连弩"：也只吃一份
    const c = blank();
    put(c, 18, 'beacon'); put(c, 10, 'beacon'); put(c, 1, 'crossbow'); put(c, 2, 'pyramid', 1, 3);
    const one = evaluate(c, 'qin');
    put(c, 7, 'thunder');
    const two = evaluate(c, 'qin');
    expect(one.recipes).toEqual(['sunwall']);
    expect(two.recipes.sort()).toEqual(['stormbow', 'sunwall']);
    expect(two.towers.find((t) => t.kind === 'crossbow')!.dmg).toBe(one.towers.find((t) => t.kind === 'crossbow')!.dmg);
    // 双羽蛇成了：两条羽蛇不用分祭品
    const d = blank();
    put(d, 1, 'bloodaltar'); put(d, 7, 'farm', 2);
    const split = evaluate(d, 'aztec').squads.find((s) => s.kind === 'serpent')!;
    expect(split.count).toBe(2);
    put(d, 3, 'starring', 1, 1); put(d, 4, 'farm');
    const whole = evaluate(d, 'aztec');
    expect(whole.recipes).toEqual(['twins']);
    expect(whole.squads.find((s) => s.kind === 'serpent')!.hp).toBeGreaterThan(split.hp * 1.6);
  });
  it('三折天雷：同一座方尖碑要点亮两座雷神殿；只点亮一座不算', () => {
    const b = blank();
    put(b, 2, 'farm'); put(b, 3, 'obelisk', 1, 0); put(b, 11, 'thunder');
    expect(state(b, 'egypt', 'prism')).toMatchObject({ done: false, have: 2, missing: ['thunder'] });
    put(b, 10, 'thunder');
    expect(state(b, 'egypt', 'prism')).toMatchObject({ done: true });
    // 方尖碑转开：两座雷神殿都在，但光没打到
    b.hexes[3]!.rot = 3;
    expect(state(b, 'egypt', 'prism')).toMatchObject({ done: false, have: 3, missing: [] });
  });
  it('太阳长城：连弩要在墙上、还要挨着金字塔；王城可以当墙的一头', () => {
    const b = blank();
    // 墙 18–1–2–10；连弩在 1，金字塔在 2
    put(b, 18, 'beacon'); put(b, 10, 'beacon'); put(b, 1, 'crossbow'); put(b, 2, 'pyramid', 1, 3);
    expect(state(b, 'qin', 'sunwall').done).toBe(true);
    // 拆掉一座烽火台：墙没了
    b.hexes[10]!.card = null; b.hexes[10]!.level = 0;
    expect(state(b, 'qin', 'sunwall')).toMatchObject({ done: false, have: 3 });
    // 王城当一头：烽火台 7、连弩 1 在过王城的轴线上（7–1–0），金字塔在 2 挨着 1
    const c = blank();
    put(c, 7, 'beacon'); put(c, 1, 'crossbow'); put(c, 2, 'pyramid', 1, 3);
    expect(state(c, 'egypt', 'sunwall').done).toBe(true);
  });
  it('双羽蛇、雷电金人、雷霆连弩、不死兵马俑：各自的关系', () => {
    const b = blank();
    put(b, 1, 'bloodaltar'); put(b, 7, 'farm');
    expect(state(b, 'aztec', 'twins')).toMatchObject({ done: false, have: 1, missing: ['starring'] });
    // 星环塔在 3（隔两格连着 1），自己被 4 上的农庄点到再传过去：血祭坛被点两次
    put(b, 3, 'starring', 1, 1); put(b, 4, 'farm');
    expect(evaluate(b, 'aztec').cascade.acts[1]).toBeGreaterThanOrEqual(2);
    expect(state(b, 'aztec', 'twins').done).toBe(true);
    const c = blank();
    put(c, 2, 'colossus'); put(c, 9, 'bronze');
    expect(state(c, 'qin', 'colossus')).toMatchObject({ done: false, have: 2 });
    put(c, 3, 'thunder');
    expect(state(c, 'qin', 'colossus').done).toBe(true);
    const d = blank();
    put(d, 1, 'crossbow'); put(d, 2, 'thunder'); put(d, 4, 'terracotta'); put(d, 5, 'tomb');
    expect(state(d, 'qin', 'stormbow').done).toBe(true);
    expect(state(d, 'qin', 'deathless').done).toBe(true);
    d.hexes[5]!.card = null; d.hexes[5]!.level = 0;
    put(d, 10, 'tomb');
    expect(state(d, 'qin', 'deathless')).toMatchObject({ done: false, have: 2, missing: [] });
  });
  it('万邦商栈：算的是"别国的专属建筑"，看这座岛是谁的', () => {
    const b = blank();
    put(b, 1, 'market'); put(b, 2, 'crossbow'); put(b, 18, 'beacon');
    // 埃及人的岛上，连弩和烽火台都是别国的
    expect(state(b, 'egypt', 'bazaar')).toMatchObject({ done: true, have: 3 });
    // 大秦自己的岛上不算
    expect(state(b, 'qin', 'bazaar')).toMatchObject({ done: false, have: 1, missing: ['foreign', 'foreign'] });
    // 通用牌不算别国的
    const c = blank();
    put(c, 1, 'market'); put(c, 2, 'barracks'); put(c, 18, 'tower');
    expect(state(c, 'egypt', 'bazaar')).toMatchObject({ done: false, have: 1 });
  });
  it('哪张牌补得上缺口、哪些配方挂牌子', () => {
    const b = blank();
    put(b, 1, 'jaguar'); put(b, 2, 'tomb'); put(b, 5, 'crossbow');
    const st = recipeStates(b, 'aztec', evaluate(b, 'aztec'));
    // 火山炉补不死豹神；雷神殿补雷霆连弩；农庄谁也不补
    expect(recipesHelped(st, 'obsidian', 'aztec').map((x) => x.key)).toEqual(['undead']);
    expect(recipesHelped(st, 'thunder', 'aztec').map((x) => x.key)).toContain('stormbow');
    expect(recipesHelped(st, 'farm', 'aztec')).toEqual([]);
    // 一样都还没有的配方不算（不然每张牌都沾边）
    expect(recipesHelped(st, 'colossus', 'aztec')).toEqual([]);
    // 岛上有了别国建筑（陵墓、连弩），但没有商栈：别国的牌不算"补得上万邦商栈"；商栈才算；有了商栈之后别国的牌才算
    expect(recipesHelped(st, 'thunder', 'aztec').map((x) => x.key)).not.toContain('bazaar');
    expect(recipesHelped(st, 'market', 'aztec').map((x) => x.key)).toEqual(['bazaar']);
    const m = blank();
    put(m, 1, 'market'); put(m, 9, 'tomb');
    const sm = recipeStates(m, 'aztec', evaluate(m, 'aztec'));
    expect(recipesHelped(sm, 'beacon', 'aztec').map((x) => x.key)).toContain('bazaar');
    // 报不报"有进展"：头一样不报；开了头再凑上点名的一样才报
    const was = recipeStates(blank(), 'aztec', evaluate(blank(), 'aztec'));
    expect(st.filter((x, k) => recipeProgressed(was[k]!, x))).toEqual([]);
    put(b, 18, 'obsidian');
    const now = recipeStates(b, 'aztec', evaluate(b, 'aztec'));
    expect(now.filter((x, k) => recipeProgressed(st[k]!, x)).map((x) => x.key)).toEqual(['undead']);
    // 凑了两样以上的才在岛上挂牌子：不死豹神 2/3 挂；雷霆连弩 1/2、太阳长城 1/3 只有一样，不挂
    const shown = recipesShown(st).map((x) => x.key);
    expect(shown).toEqual(['undead']);
  });
});

describe('年初预告战利品、战果分级', () => {
  const end = (run: ReturnType<typeof createRun>, mine: number, foe: number) => {
    const b = beginBattle(run, false, true)!;
    // 把两边的血直接改成"还剩这么多"；0 = 这一边一碰就倒、而且伤不了人（连岛上的支援也撤掉），所以赢的一方打完正好还剩那么多
    for (const side of [0, 1] as const) {
      const share = side === 0 ? mine : foe;
      for (const u of b.units) if (u.side === side) { u.hp = share <= 0 ? 0.001 : u.maxHp * share; if (share <= 0) u.dmg = 0; }
      if (share <= 0) { const st = b.sides[side]; st.towers = []; st.pyramids = []; st.bolts = []; st.calendars = []; st.miracle = -1e9; }
    }
    runBattle(b);
    return { b, rep: endBattle(run, b) };
  };
  it('开局每个对手今年掉哪张牌就定了：是它自己的专属牌，大胜多给的那张不重样', () => {
    const run = createRun(31, 'egypt');
    for (const rv of run.rivals) {
      expect(EMPIRE_CARDS[rv.empire]).toContain(rv.spoil);
      expect(EMPIRE_CARDS[rv.empire]).toContain(rv.spoil2);
      expect(rv.spoil2).not.toBe(rv.spoil);
    }
    expect(createRun(31, 'egypt').rivals.map((x) => x.spoil)).toEqual(run.rivals.map((x) => x.spoil));
  });
  it('缴获的牌放哪里最值：试放不改岛；岛满了就看拆哪一座换', () => {
    const run = createRun(31, 'egypt');
    const before = JSON.stringify(run.board);
    const plan = spoilPlan(run, run.target)!;
    expect(plan.type).toBe(run.rivals[run.target]!.spoil);
    expect(plan.level).toBe(spoilLevel(run));
    expect(plan.replaces).toBe(null);
    expect(run.board.hexes[plan.hex]!.card).toBe(null);
    expect(plan.after.stats[plan.hex]).not.toBe(null);
    expect(JSON.stringify(run.board)).toBe(before);
    // 把开着的空地都填上：只能换
    for (let i = 1; i < HEX_COUNT; i++) { const h = run.board.hexes[i]!; if (h.unlocked && h.card === null) { h.card = 'farm'; h.level = 1; } }
    const full = JSON.stringify(run.board);
    const swap = planCard(run, 'colossus', 3);
    expect(swap).not.toBe(null);
    expect(swap!.replaces).not.toBe(null);
    expect(JSON.stringify(run.board)).toBe(full);
  });
  it('打赢拿到的就是年初预告的那一张；过了年每个对手重新预告', () => {
    const run = createRun(9, 'egypt');
    const told = run.rivals[run.target]!.spoil!;
    const { rep } = end(run, 0.4, 0);
    expect(rep.won).toBe(true);
    expect(run.loot![0]).toMatchObject({ type: told, loot: true });
    for (const rv of run.rivals) expect(EMPIRE_CARDS[rv.empire]).toContain(rv.spoil);
  });
  it('战果分级：剩多少血定大胜 / 胜 / 险胜、惜败 / 败；墙和心照旧一场一道、一颗', () => {
    const crush = createRun(9, 'egypt');
    const t = crush.target;
    const c = end(crush, 1, 0);
    expect(c.rep).toMatchObject({ won: true, grade: 'crush' });
    expect(c.rep.left).toBeGreaterThanOrEqual(TUNE.gradeCrush);
    expect(c.rep.standing[1]).toBe(0);
    expect(crush.rivals[t]!.walls).toBe(TUNE.walls - 1);
    // 大胜：败者的四张专属牌随你挑，后面照旧两张普通牌
    expect(crush.loot!.length).toBe(6);
    expect(crush.loot!.slice(0, 4).map((x) => x.type).sort()).toEqual([...EMPIRE_CARDS[crush.rivals[t]!.empire]].sort());
    expect(crush.loot!.slice(0, 4).every((x) => x.loot)).toBe(true);
    expect(crush.loot!.slice(4).every((x) => !x.loot)).toBe(true);

    const win = createRun(9, 'egypt');
    expect(end(win, 0.4, 0).rep).toMatchObject({ won: true, grade: 'win' });
    expect(win.loot!.length).toBe(3);
    const narrow = createRun(9, 'egypt');
    expect(end(narrow, 0.1, 0).rep).toMatchObject({ won: true, grade: 'narrow' });
    expect(narrow.loot!.length).toBe(3);
    expect(narrow.rivals[narrow.target]!.walls).toBe(TUNE.walls - 1);

    const loss = createRun(9, 'egypt');
    const l = end(loss, 0, 1);
    expect(l.rep).toMatchObject({ won: false, grade: 'loss' });
    expect(loss.hearts).toBe(TUNE.hearts - 1);
    const near = createRun(9, 'egypt');
    const n = end(near, 0, 0.05);
    expect(n.rep).toMatchObject({ won: false, grade: 'near' });
    expect(near.hearts).toBe(TUNE.hearts - 1);
    // 惜败的抚恤多一截
    const base = TUNE.loseGold + TUNE.loseGoldPerYear * 1;
    expect(n.rep.gold - l.rep.gold).toBe(Math.round(base * TUNE.nearLossGold) - base);
    expect(sideLeft(n.b, 1)).toBeLessThanOrEqual(TUNE.gradeNear);
  });
  it('没被你打的两个对手每年互相打一场：报得出谁赢了谁；只剩一个对手就不打；输的那年不打', () => {
    const run = createRun(9, 'egypt');
    const t = run.target;
    end(run, 1, 0);
    expect(run.news).not.toBe(null);
    expect([run.news!.winner, run.news!.loser].sort()).toEqual([0, 1, 2].filter((i) => i !== t));
    const two = createRun(9, 'egypt');
    two.rivals[(two.target + 1) % 3]!.walls = 0;
    end(two, 1, 0);
    expect(two.news).toBe(null);
    const lost = createRun(9, 'egypt');
    end(lost, 0, 1);
    expect(lost.news).toBe(null);
  });
  it('旧存档（没有预告的）读回来：补上今年的预告，接着玩', () => {
    const meta = createMeta();
    const run = createRun(77, 'qin');
    for (const rv of run.rivals) { delete rv.spoil; delete rv.spoil2; }
    delete run.news;
    meta.run = run;
    const back = parseMeta(serializeMeta(meta))!;
    expect(back.run).not.toBe(null);
    for (const rv of back.run!.rivals) expect(EMPIRE_CARDS[rv.empire]).toContain(rv.spoil);
    expect(back.run!.news).toBe(null);
    expect(spoilPlan(back.run!, back.run!.target)).not.toBe(null);
  });
});

describe('战场', () => {
  const line = (count: number, o: Partial<Squad> = {}): Squad => ({ kind: 'line', count, hp: 1, dmg: 1, rate: 1, armor: 0, shield: 0, traits: { bronze: 0, sun: 0, bandage: 0, obsidian: 0, thunder: 0 }, opener: 0, from: 1, surge: false, ...o });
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

describe('战报的账：只记录，不改结果', () => {
  /** 一场仗打完之后的全部状态：每个兵在哪、多少血、盾、朝向，弹丸，时间，谁赢，随机数走到哪 */
  const snapshot = (b: ReturnType<typeof createBattle>): string => JSON.stringify({
    t: b.t, tick: b.tick, winner: b.winner, low: b.lowShare, r: b.r,
    units: b.units.map((u) => [u.id, u.side, u.kind, u.x, u.z, u.hp, u.shield, u.alive, u.face, u.hits, u.heads, u.dot, u.dotT, u.mummy, u.deadT]),
    shots: b.shots.length, sides: b.sides.map((s) => [s.alive, s.pending, s.miracle, s.casts, s.bounty, s.moon, s.ward]),
  });
  const fights = (): { a: ReturnType<typeof evaluate>; b: ReturnType<typeof evaluate>; ea: (typeof EMPIRES)[number]; eb: (typeof EMPIRES)[number]; seed: number }[] => {
    const out = [];
    for (let i = 0; i < PRESETS.length; i++) {
      const p = PRESETS[i]!, q = PRESETS[(i + 2) % PRESETS.length]!;
      out.push({ a: evaluate(p.board, p.empire, 2.4), b: evaluate(q.board, q.empire, 2), ea: p.empire, eb: q.empire, seed: 40 + i });
    }
    return out;
  };

  it('记账开着和关着，同一个种子的仗一模一样（逐个兵的位置、血量、随机数状态都相同）', () => {
    for (const f of fights()) {
      const run = (tally: boolean): string => {
        const b = createBattle({ ev: f.a, empire: f.ea, tier: 2.4, stat: 1 }, { ev: f.b, empire: f.eb, tier: 2, stat: 1.14 }, f.seed, { autoPlayer: true, tally });
        runBattle(b);
        return snapshot(b);
      };
      expect(run(true)).toBe(run(false));
    }
  });

  it('账对得上：打死的人数加起来就是输的一方出过的全部人数；剩的人不超过出的人；关着的时候什么都不记', () => {
    let wipes = 0;
    for (const f of fights()) {
      const b = createBattle({ ev: f.a, empire: f.ea, tier: 2.4, stat: 1 }, { ev: f.b, empire: f.eb, tier: 2, stat: 1.14 }, f.seed, { autoPlayer: true });
      runBattle(b);
      const w = b.winner as 0 | 1, l = (1 - w) as 0 | 1;
      const win = squadResults(b, w), lose = squadResults(b, l);
      for (const r of [...win, ...lose]) {
        expect(r.left).toBeLessThanOrEqual(r.sent + 1e-6);
        expect(r.hpShare).toBeGreaterThanOrEqual(0);
        expect(r.hpShare).toBeLessThanOrEqual(1);
        expect(r.dealt).toBeGreaterThanOrEqual(0);
      }
      if (b.t >= TUNE.battleTimeout) continue;
      wipes++;
      // 输的一方全倒了（没有还在等着爬起来的）：赢的一方各队加上建筑火力打掉的，正好是它出过的人数
      const sent = lose.reduce((s, r) => s + r.sent, 0);
      const kills = win.reduce((s, r) => s + r.kills, 0) + b.sides[w].fire.kills;
      expect(lose.reduce((s, r) => s + r.left, 0)).toBe(0);
      expect(kills).toBeCloseTo(sent, 4);
      expect(win.reduce((s, r) => s + r.dealt, 0) + b.sides[w].fire.dealt).toBeGreaterThan(0);
    }
    expect(wipes).toBeGreaterThan(2);
    const f = fights()[0]!;
    const off = createBattle({ ev: f.a, empire: f.ea, tier: 2.4, stat: 1 }, { ev: f.b, empire: f.eb, tier: 2, stat: 1.14 }, f.seed, { autoPlayer: true, tally: false });
    runBattle(off);
    for (const s of off.sides) {
      expect(s.fire).toEqual({ kills: 0, dealt: 0 });
      for (const t of s.tally) expect([t.kills, t.dealt]).toEqual([0, 0]);
    }
  });

  it('一边超过 150 人并兵之后，人数还是按真的算', () => {
    const line: Squad = { kind: 'line', count: 400, hp: 1, dmg: 1, rate: 1, armor: 0, shield: 0, traits: { bronze: 0, sun: 0, bandage: 0, obsidian: 0, thunder: 0 }, opener: 0, from: 1, surge: false };
    const army = (n: number) => ({ ...evaluate(blank(), 'qin'), squads: [{ ...line, count: n }], units: 0 });
    const b = createBattle({ ev: army(400), empire: 'qin', tier: 1, stat: 1 }, { ev: army(120), empire: 'egypt', tier: 1, stat: 1 }, 9, {});
    expect(b.units.filter((u) => u.side === 0).length).toBeLessThanOrEqual(TUNE.sideCap);
    expect(squadResults(b, 0)[0]!.left).toBeCloseTo(400, 6);
    b.auto = [false, false];
    runBattle(b);
    expect(b.winner).toBe(0);
    const me = squadResults(b, 0)[0]!;
    expect(me.sent).toBe(400);
    expect(me.kills).toBeCloseTo(120, 6);
    expect(me.left).toBeGreaterThan(150);
  });

  it('战力拆成"兵"和"建筑的火力"两块，加起来就是界面上的战力；满员满血时"还剩的兵"等于战前的"兵"', () => {
    for (const p of PRESETS) {
      for (const tier of [1, 1.6, 3]) {
        const ev = evaluate(p.board, p.empire, tier);
        const s = powerSplit(ev, tier);
        expect(s.troops + s.fire).toBeCloseTo(ev.power, 6);
        expect(s.troops).toBeGreaterThan(0);
        expect(troopPowerLeft(ev, tier, ev.squads.map((q) => ({ count: q.count, hp: 1 })))).toBeCloseTo(s.troops, 6);
        // 人少了、血少了，这个数都往下走；人死光了是 0
        expect(troopPowerLeft(ev, tier, ev.squads.map((q) => ({ count: q.count / 2, hp: 1 })))).toBeCloseTo(s.troops / 2, 6);
        expect(troopPowerLeft(ev, tier, ev.squads.map((q) => ({ count: q.count, hp: 0.25 })))).toBeCloseTo(s.troops / 2, 6);
        expect(troopPowerLeft(ev, tier, ev.squads.map(() => ({ count: 0, hp: 0 })))).toBe(0);
      }
    }
  });

  it('战报上带着这本账：战前的兵 + 建筑火力 = 开战前的战力；存在 run.last 里的那一份不带（存档不变）', () => {
    const run = createRun(11, 'qin', 0);
    if (isOpening(run)) takeLoot(run, 0);
    const before = evalPlayer(run).power;
    const b = beginBattle(run, false, true)!;
    runBattle(b);
    const rep = endBattle(run, b);
    expect(rep.power).toBeDefined();
    expect(rep.power!.troops[0] + rep.power!.fire[0]).toBeCloseTo(before, 6);
    expect(rep.power!.left[rep.won ? 1 : 0]).toBeLessThan(rep.power!.troops[rep.won ? 1 : 0] + 1e-6);
    if (b.t < TUNE.battleTimeout) expect(rep.power!.left[rep.won ? 1 : 0]).toBe(0);
    expect(rep.squads!.length).toBeGreaterThan(0);
    expect(rep.squads!.length).toBeLessThanOrEqual(3);
    for (const q of rep.squads!) {
      expect(q.card).not.toBeNull();
      expect(q.left).toBeLessThanOrEqual(q.sent);
    }
    expect(run.last).toBeDefined();
    expect(run.last!.power).toBeUndefined();
    expect(run.last!.squads).toBeUndefined();
    expect(run.last!.grade).toBe(rep.grade);
  });
});

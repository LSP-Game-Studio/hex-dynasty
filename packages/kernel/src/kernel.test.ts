import { describe, expect, it } from 'vitest';
import {
  ARCS, HEX_COUNT, HEX_RING, MAX_LEVEL, NEIGHBORS, TIERS, TRIPLES, TUNE, WINS_NEEDED, beginBattle, bribe, buyBribe, buyMercs, createBattle, createMeta, createRng, createRun, endBattle,
  evalPlayer, evaluate, expand, expandCost, generateBoard, hireMercs, modernize, modernizeCost, move, packTriangles, parseMeta, place, planTiling, previewPlace, recordRun, redraw,
  redrawCost, runBattle, sell, serializeMeta, setTarget, squadPower, stepBattle, strike, takeLoot, upgrade, upgradeCost,
} from './index';
import type { Board, District, Eval, Run, Squad, Terrain } from './index';

/** 一座全开、全是沃野的空岛（都城在中间） */
function blank(terrain: Terrain = 'plains'): Board {
  const hexes = Array.from({ length: HEX_COUNT }, (_, i) => ({ terrain, unlocked: true, district: i === 0 ? ('capital' as District) : null, level: i === 0 ? 1 : 0, era: 1 }));
  return { hexes };
}
function put(b: Board, i: number, d: District, level = 1, era = 1): void {
  Object.assign(b.hexes[i]!, { district: d, level, era });
}
const squadAt = (ev: Eval, i: number): Squad => ev.stats[i]!.squad!;
const army = (squads: Squad[]): Eval => ({ stats: [], triangles: [], gold: 0, sci: 0, squads, towers: [], strikeRate: 1, capitalEra: 1, mercMul: 1, mercExtra: 0, power: 0, units: 0 });
const line = (era: number, count: number): Squad => ({ kind: 'line', era, count, hp: TUNE.eraHp[era - 1]!, dmg: TUNE.eraDmg[era - 1]!, rate: 1, split: false, from: 1 });

describe('岛', () => {
  it('19 格，邻接是对称的，不含都城的小三角有 18 个', () => {
    expect(HEX_RING.filter((r) => r === 1).length).toBe(6);
    expect(HEX_RING.filter((r) => r === 2).length).toBe(12);
    NEIGHBORS.forEach((ns, i) => ns.forEach((j) => expect(NEIGHBORS[j]).toContain(i)));
    expect(NEIGHBORS[0]!.length).toBe(6);
    expect(TRIPLES.length).toBe(18);
    expect(ARCS.flat().sort((a, b) => a - b)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  });
  it('开局只开内圈，带兵营和主义建筑，两座不相邻，没有三角', () => {
    for (let s = 1; s <= 200; s++) {
      const b = generateBoard(createRng(s), (['forge', 'swarm', 'tech', 'gold'] as const)[s % 4]!);
      const built = b.hexes.map((h, i) => (h.district !== null && i > 0 ? i : -1)).filter((i) => i > 0);
      expect(built.length).toBe(2);
      expect(NEIGHBORS[built[0]!]).not.toContain(built[1]);
      expect(b.hexes.filter((h) => h.unlocked).length).toBe(7);
      expect(b.hexes.filter((h) => h.terrain === 'mountain').length).toBe(3);
      expect(packTriangles(b).length).toBe(0);
    }
  });
});

describe('三角共鸣', () => {
  const t = TRIPLES[0]!;
  it('三格两两相邻、军事 / 工农 / 文教各一才算', () => {
    const b = blank();
    put(b, t[0], 'barracks'); put(b, t[1], 'farm'); put(b, t[2], 'academy');
    expect(packTriangles(b)).toEqual([t]);
    put(b, t[2], 'forge');
    expect(packTriangles(b)).toEqual([]);
  });
  it('每格只属于一个三角：共用格子的两个三角只成一个', () => {
    const b = blank();
    const other = TRIPLES.find((x) => x !== t && x.filter((i) => t.includes(i)).length === 2)!;
    const extra = other.find((i) => !t.includes(i))!;
    const shared = t.filter((i) => other.includes(i));
    const lone = t.find((i) => !other.includes(i))!;
    put(b, shared[0]!, 'barracks'); put(b, shared[1]!, 'farm'); put(b, lone, 'academy'); put(b, extra, 'market');
    expect(packTriangles(b).length).toBe(1);
  });
  it('三角里的建筑自己的产出乘上去', () => {
    const b = blank();
    put(b, t[0], 'barracks'); put(b, t[1], 'forge'); put(b, t[2], 'academy');
    const inTri = evaluate(b, 'forge');
    put(b, t[2], 'tower');
    const not = evaluate(b, 'forge');
    expect(squadAt(inTri, t[0]).count).toBe(Math.round(TUNE.barracksCount * TUNE.triangle));
    expect(squadAt(not, t[0]).count).toBe(TUNE.barracksCount);
  });
  it('规划：只看地形，平均能分出约四组', () => {
    let n = 0;
    for (let s = 1; s <= 100; s++) n += planTiling(generateBoard(createRng(s), 'forge')).length;
    expect(n / 100).toBeGreaterThan(3.7);
    expect(n / 100).toBeLessThan(4.3);
  });
});

describe('相邻', () => {
  const [a, n1] = [1, NEIGHBORS[1]!.find((i) => i !== 0)!];
  it('农田给邻格兵营添人，熔炉给邻格兵营添体格；主义再加一截', () => {
    const b = blank('forest');
    b.hexes[a]!.terrain = 'ore';
    put(b, a, 'barracks');
    const base = squadAt(evaluate(b, 'tech'), a);
    put(b, n1, 'farm');
    expect(squadAt(evaluate(b, 'tech'), a).count).toBeGreaterThan(base.count);
    expect(squadAt(evaluate(b, 'swarm'), a).count).toBeGreaterThanOrEqual(squadAt(evaluate(b, 'tech'), a).count);
    put(b, n1, 'forge');
    const f = squadAt(evaluate(b, 'tech'), a);
    expect(f.hp).toBeGreaterThan(base.hp);
    expect(f.dmg).toBeGreaterThan(base.dmg);
    expect(squadAt(evaluate(b, 'forge'), a).hp).toBeGreaterThan(f.hp);
  });
  it('学院靠着山岭、地热多出科研；商埠在河谷上、邻着建筑多出金币', () => {
    const b = blank();
    put(b, a, 'academy');
    const plain = evaluate(b, 'forge').sci;
    b.hexes[n1]!.terrain = 'mountain';
    expect(evaluate(b, 'forge').sci).toBe(plain + TUNE.academyAdj);
    put(b, a, 'market');
    const g0 = evaluate(b, 'forge').gold;
    b.hexes[a]!.terrain = 'river';
    expect(evaluate(b, 'forge').gold).toBeGreaterThan(g0);
  });
  it('一座建筑的时代只管它自己：兵营的兵跟着兵营的时代走', () => {
    const b = blank();
    put(b, a, 'barracks', 1, 4); put(b, n1, 'barracks', 1, 1);
    const ev = evaluate(b, 'forge');
    expect(squadAt(ev, a).era).toBe(4);
    expect(squadAt(ev, n1).era).toBe(1);
    expect(squadPower(squadAt(ev, a))).toBeGreaterThan(2 * squadPower(squadAt(ev, n1)));
  });
  it('铸币局的常备佣兵跟着全岛的金币年产走', () => {
    const b = blank();
    put(b, a, 'mint');
    const few = squadAt(evaluate(b, 'gold'), a).count;
    for (const i of [7, 9, 11, 13]) put(b, i, 'market', 3);
    expect(squadAt(evaluate(b, 'gold'), a).count).toBeGreaterThan(few);
  });
});

describe('一局', () => {
  it('同一个种子、同一串操作 → 同一局', () => {
    const play = (): string => {
      const run = createRun(42, 'swarm', 0);
      place(run, 0, run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.district === null && h.terrain !== 'mountain'));
      redraw(run);
      const b = beginBattle(run)!;
      runBattle(b);
      endBattle(run, b);
      return JSON.stringify(run);
    };
    expect(play()).toBe(play());
  });
  it('放牌：空的可建格，或者同名叠上去升级（封顶三级）；山岭和别人的建筑上不行', () => {
    const run = createRun(7, 'forge', 0);
    const empty = run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.district === null && h.terrain !== 'mountain');
    const mountain = run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.terrain === 'mountain');
    const barracks = run.board.hexes.findIndex((h) => h.district === 'barracks');
    expect(run.hand[0]!.type).toBe('barracks');
    expect(previewPlace(run, 0, mountain)).toBeNull();
    expect(place(run, 0, mountain)).toBe(false);
    expect(place(run, 1, barracks)).toBe(false);
    expect(previewPlace(run, 0, barracks)!.units).toBeGreaterThan(evalPlayer(run).units);
    expect(place(run, 0, barracks)).toBe(true);
    expect(run.board.hexes[barracks]!.level).toBe(2);
    run.hand = [{ type: 'barracks', loot: false }, { type: 'barracks', loot: false }, { type: 'farm', loot: false }];
    expect(place(run, 0, barracks)).toBe(true);
    expect(place(run, 0, barracks)).toBe(false);
    expect(run.board.hexes[barracks]!.level).toBe(MAX_LEVEL);
    expect(place(run, 1, empty)).toBe(true);
  });
  it('换牌有次数、越换越贵；扩地一段三格、自己挑段；升级、移位、卖牌都按价扣钱', () => {
    const run = createRun(9, 'gold', 0);
    run.gold = 500;
    expect(redrawCost(run)).toBe(TUNE.redrawCost[0]);
    expect(redraw(run)).toBe(true);
    expect(run.hand.length).toBe(TUNE.drawPerYear);
    expect(redraw(run)).toBe(true);
    expect(redrawCost(run)).toBeNull();
    expect(redraw(run)).toBe(false);
    expect(run.gold).toBe(500 - TUNE.redrawCost[0]! - TUNE.redrawCost[1]!);
    expect(expandCost(run)).toBe(TUNE.expandCost[0]);
    expect(expand(run, 2)).toBe(true);
    expect(ARCS[2]!.every((i) => run.board.hexes[i]!.unlocked)).toBe(true);
    expect(expand(run, 2)).toBe(false);
    const b = run.board.hexes.findIndex((h) => h.district === 'barracks');
    const g = run.gold;
    expect(upgradeCost(run, b)).toBe(TUNE.levelCost[0]);
    expect(upgrade(run, b)).toBe(true);
    expect(run.gold).toBe(g - TUNE.levelCost[0]!);
    const to = run.board.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.district === null && h.terrain !== 'mountain');
    expect(move(run, b, to)).toBe(true);
    expect(run.board.hexes[to]!.level).toBe(2);
    expect(run.board.hexes[b]!.district).toBeNull();
    const g2 = run.gold;
    expect(move(run, to, b)).toBe(true);
    expect(run.gold).toBe(g2 - TUNE.moveCost);
    const n = run.hand.length;
    expect(sell(run, 0)).toBe(true);
    expect(run.hand.length).toBe(n - 1);
  });
  it('科研是花的：把某一格推进一个时代，越往后越贵，大建筑更贵', () => {
    const run = createRun(11, 'forge', 0);
    const b = run.board.hexes.findIndex((h) => h.district === 'barracks');
    expect(modernize(run, b)).toBe(false);
    run.science = 1000;
    const c1 = modernizeCost(run, b);
    expect(c1).toBe(TUNE.eraCost[0]);
    expect(modernize(run, b)).toBe(true);
    expect(run.board.hexes[b]!.era).toBe(2);
    expect(modernizeCost(run, b)).toBeGreaterThan(c1);
    run.board.hexes[b]!.level = 3;
    expect(modernizeCost(run, b)).toBe(Math.round(TUNE.eraCost[1]! * (1 + 2 * TUNE.eraCostPerLevel)));
    for (let i = 0; i < 5; i++) modernize(run, b);
    expect(run.board.hexes[b]!.era).toBe(5);
    expect(modernizeCost(run, b)).toBe(Infinity);
  });
  it('赢了：对手少一道墙、进战利品、对手长一年；输了：掉一颗心、对手不长', () => {
    const run = createRun(13, 'forge', 0);
    const levels = (r: Run): number => r.rivals.reduce((s, x) => s + x.board.hexes.reduce((q, h) => q + h.level, 0), 0);
    const before = levels(run);
    let b = beginBattle(run)!;
    for (const u of b.units) if (u.side === 0) u.hp = 0.001;
    runBattle(b);
    expect(endBattle(run, b).won).toBe(false);
    expect(run.hearts).toBe(TUNE.hearts - 1);
    expect(run.phase).toBe('build');
    expect(run.year).toBe(2);
    expect(levels(run)).toBe(before);
    const target = run.target;
    b = beginBattle(run)!;
    for (const u of b.units) u.hp = u.side === 1 ? 0.001 : 1e9;
    runBattle(b);
    const rep = endBattle(run, b);
    expect(rep.won).toBe(true);
    expect(run.rivals[target]!.walls).toBe(TUNE.walls - 1);
    expect(run.phase).toBe('loot');
    expect(run.loot!.length).toBe(3);
    expect(run.loot![0]!.loot).toBe(true);
    expect(levels(run)).toBeGreaterThan(before);
    const n = run.hand.length;
    expect(takeLoot(run, 0)).toBe(true);
    expect(run.hand.length).toBe(Math.min(TUNE.handCap, n + 1));
    expect(run.phase).toBe('build');
  });
  it('打下十二场就统一；输三场就亡国', () => {
    const win = createRun(17, 'tech', 0);
    for (let k = 0; k < 40 && win.phase !== 'won'; k++) {
      const b = beginBattle(win)!;
      for (const u of b.units) u.hp = u.side === 1 ? 0.001 : 1e9;
      runBattle(b);
      endBattle(win, b);
      if (win.phase === 'loot') takeLoot(win, -1);
    }
    expect(win.phase).toBe('won');
    expect(win.wins).toBe(WINS_NEEDED);
    expect(win.rivals.every((r) => r.walls === 0)).toBe(true);
    const lose = createRun(17, 'tech', 0);
    for (let k = 0; k < 3; k++) {
      const b = beginBattle(lose)!;
      for (const u of b.units) if (u.side === 0) u.hp = 0.001;
      runBattle(b);
      endBattle(lose, b);
    }
    expect(lose.phase).toBe('lost');
    expect(setTarget(lose, 0)).toBe(false);
  });
  it('难度越高对手越强', () => {
    const power = (tier: number): number => {
      let p = 0;
      for (let s = 1; s <= 30; s++) {
        const run = createRun(s, 'forge', tier);
        for (let y = 0; y < 5; y++) {
          const b = beginBattle(run)!;
          for (const u of b.units) u.hp = u.side === 1 ? 0.001 : 1e9;
          runBattle(b);
          endBattle(run, b);
          if (run.phase === 'loot') takeLoot(run, -1);
        }
        p += run.rivals.reduce((q, r) => q + evaluate(r.board, r.doctrine).power, 0);
      }
      return p;
    };
    expect(power(TIERS.length - 1)).toBeGreaterThan(power(0) * 1.15);
  });
});

describe('战场', () => {
  const fight = (a: Squad[], b: Squad[], seed = 5) => createBattle({ ev: army(a), doctrine: 'forge', stat: 1 }, { ev: army(b), doctrine: 'forge', stat: 1 }, seed, { mercs: 1, bribes: 1 });
  it('同一个种子同一场', () => {
    const sig = (): string => {
      const b = runBattle(fight([line(2, 20)], [line(2, 20)]));
      return `${b.winner}|${b.t.toFixed(3)}|${b.units.map((u) => u.hp.toFixed(2)).join(',')}`;
    };
    expect(sig()).toBe(sig());
  });
  it('人数一样，高时代的赢；一个聚变兵顶好几个石器兵，但顶不了十个', () => {
    let wins = 0;
    for (let s = 1; s <= 10; s++) if (runBattle(fight([line(3, 15)], [line(2, 15)], s)).winner === 0) wins++;
    expect(wins).toBe(10);
    let few = 0, many = 0;
    for (let s = 1; s <= 10; s++) {
      if (runBattle(fight([line(5, 10)], [line(1, 30)], s)).winner === 0) few++;
      if (runBattle(fight([line(5, 10)], [line(1, 100)], s)).winner === 0) many++;
    }
    expect(few).toBeGreaterThanOrEqual(9);
    expect(many).toBe(0);
  });
  it('势均力敌的一仗打得够久', () => {
    const t: number[] = [];
    for (let s = 1; s <= 10; s++) t.push(runBattle(fight([line(2, 40)], [line(2, 40)], s)).t);
    t.sort((x, y) => x - y);
    expect(t[5]).toBeGreaterThan(12);
    expect(t[5]).toBeLessThan(TUNE.battleTimeout);
  });
  it('统帅技攒满了才能放，放出去伤一片', () => {
    const b = fight([line(1, 10)], [line(1, 30)]);
    expect(strike(b, 0, 25, 0)).toBe(false);
    b.sides[0].strike = 100;
    const before = b.units.filter((u) => u.side === 1).reduce((s, u) => s + u.hp, 0);
    expect(strike(b, 0, 25, 0)).toBe(true);
    expect(b.units.filter((u) => u.side === 1 && u.alive).reduce((s, u) => s + u.hp, 0)).toBeLessThan(before);
    expect(b.sides[0].strike).toBe(0);
  });
  it('佣兵、收买每场有次数；收买的人数有上限，巨像不吃这套', () => {
    const titan: Squad = { kind: 'titan', era: 1, count: 2, hp: 9, dmg: 3, rate: 1, split: false, from: 1 };
    const b = fight([line(1, 10)], [line(1, 40), titan]);
    const mine = (): number => b.units.filter((u) => u.alive && u.side === 0).length;
    expect(hireMercs(b, 0, 5)).toBe(true);
    expect(mine()).toBe(15);
    expect(hireMercs(b, 0, 5)).toBe(false);
    for (let i = 0; i < 40; i++) stepBattle(b);
    const n = bribe(b, 0);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(Math.ceil(42 * TUNE.bribeShare) + 1);
    expect(b.units.filter((u) => u.kind === 'titan').every((u) => u.side === 1)).toBe(true);
    expect(bribe(b, 0)).toBe(0);
  });
  it('一局里花钱叫佣兵、收买：按价扣钱，钱不够不行', () => {
    const run = createRun(21, 'forge', 0);
    run.gold = 5;
    const b = beginBattle(run)!;
    expect(buyMercs(run, b)).toBe(false);
    run.gold = 1000;
    expect(buyMercs(run, b)).toBe(true);
    expect(buyMercs(run, b)).toBe(false);
    for (let i = 0; i < 60; i++) stepBattle(b);
    expect(buyBribe(run, b)).toBeGreaterThan(0);
    expect(run.spent).toBe(1000 - run.gold);
    expect(run.spent).toBeGreaterThan(0);
  });
});

describe('局外', () => {
  it('赢了当前最高档解锁下一档；存档读得回来，坏的读成 null', () => {
    const meta = createMeta();
    const run = createRun(1, 'forge', 0);
    run.phase = 'lost';
    expect(recordRun(meta, run)).toBe(false);
    run.phase = 'won';
    expect(recordRun(meta, run)).toBe(true);
    expect(meta.unlocked).toBe(1);
    expect(meta.best.forge).toBe(0);
    expect(recordRun(meta, run)).toBe(false);
    meta.run = createRun(5, 'gold', 1);
    const back = parseMeta(serializeMeta(meta))!;
    expect(back.unlocked).toBe(1);
    expect(back.run!.doctrine).toBe('gold');
    expect(parseMeta('{"v":2}')).toBeNull();
    expect(parseMeta('garbage')).toBeNull();
    expect(parseMeta(null)).toBeNull();
  });
});

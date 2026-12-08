import { describe, expect, it } from 'vitest';
import { CASUAL, COMBO, GREEDY, NOTHING, RANDOM, playRun } from './bot';
import { runs, summarize } from './play';

// 验收表的小样本版：数不准（每格十几二十局），只看方向对不对。准的看 pnpm sim。
describe('验收的方向', () => {
  it('标准难度：认真摆的赢得多，什么都不建的一局不赢，乱摆的不比认真摆的好', () => {
    const greedy = summarize(runs('egypt', GREEDY, 20));
    const random = summarize(runs('egypt', RANDOM, 20));
    const nothing = summarize(runs('egypt', NOTHING, 20));
    expect(greedy.win).toBeGreaterThan(0.6);
    expect(nothing.win).toBe(0);
    expect(greedy.win).toBeGreaterThan(random.win);
    expect(greedy.maxActs).toBeLessThanOrEqual(4);
  });
  it('随手摆的头三场多半能赢两场；神王比标准难', () => {
    const casual = summarize(runs('qin', CASUAL, 20));
    expect(casual.early).toBeGreaterThan(0.75);
    const std = summarize(runs('greece', GREEDY, 16));
    const hard = summarize(runs('greece', GREEDY, 16, 2));
    expect(hard.win).toBeLessThanOrEqual(std.win);
  });
  it('仗打得够久，没有一照面就结束的', () => {
    const s = summarize(runs('aztec', GREEDY, 16));
    expect(s.matchedSeconds).toBeGreaterThan(10);
    // 验收线是 5%（看 pnpm sim 的表 F）；这里只有 16 局、一百多仗，差一两仗就是一个点，留一点余量
    expect(s.quick).toBeLessThan(0.08);
  });
  it('认真摆的会拆建筑、钱花得出去，岛不会早早升满', () => {
    const s = summarize(runs('qin', GREEDY, 16));
    // 一局平均拆了几座、换了几次牌
    expect(s.counts[2]).toBeGreaterThan(1);
    expect(s.counts[0]).toBeGreaterThan(5);
    // 第 10 年之前整座岛就全是三级的局是少数；最后一年手里没有攒下几百金币
    expect(s.maxedEarly).toBeLessThan(0.3);
    expect(s.goldAt[2]).toBeLessThan(300);
    expect(s.spent).toBeGreaterThan(0.7);
  });
  it('认真摆的会去拿别国的牌、凑得出配方；赢的仗分得出大胜、胜、险胜', () => {
    const s = summarize(runs('qin', GREEDY, 16));
    // 第 6、9 年岛上别国的专属建筑平均不止一两座；多数局第 12 年岛上还有
    expect(s.foreignAt[1]).toBeGreaterThan(1.5);
    expect(s.foreignAt[2]).toBeGreaterThan(1.5);
    expect(s.foreignNone12).toBeLessThan(0.3);
    expect(s.recipeAny).toBeGreaterThan(0.15);
    expect(s.grades[0]! + s.grades[1]! + s.grades[2]!).toBeCloseTo(1, 6);
    expect(s.grades[0]).toBeGreaterThan(0.1);
    const c = summarize(runs('egypt', CASUAL, 16));
    expect(c.grades[2]).toBeGreaterThan(0.05);
  });
  it('每套配方摆成了都比"把别国那几样换成校场"强（大一点的岛上）', async () => {
    const { recipeValue } = await import('./recipes');
    for (const key of ['undead', 'deathless', 'stormbow']) expect(recipeValue(key, true, 120, 80).worth.power, key).toBeGreaterThan(1);
  });
  it('同一个种子同一局', () => {
    expect(playRun(4242, 'qin', 1, COMBO)).toEqual(playRun(4242, 'qin', 1, COMBO));
  });
  it('赢下来的岛：指纹不看转向和镜像；量得出"一样几成"和哪些建筑、哪些相邻关系几乎每局都有；试放的战力差量得出来', async () => {
    const { POWER_STEPS, converge, hoverDeltas, wonIslands } = await import('./converge');
    const a = wonIslands('greece', GREEDY, 14, 0), b = wonIslands('greece', GREEDY, 14, 0);
    expect(a).toEqual(b);
    expect(a.sigs.length).toBeGreaterThan(8);
    const c = converge(a.sigs);
    expect(c.won).toBe(a.sigs.length);
    for (const x of [c.comp.alike, c.adj.alike, c.comp.top1, c.comp.top3]) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThanOrEqual(1);
    }
    // 建筑清单比相邻关系像（同样的建筑，摆法各不相同）；几乎每局都有的建筑至少有三样
    expect(c.comp.alike).toBeGreaterThan(c.adj.alike);
    expect(c.always.length).toBeGreaterThanOrEqual(3);
    // 完全一样的两座岛：十成一样、只有一种
    const twin = converge([a.sigs[0]!, { ...a.sigs[0]!, seed: 1 }, { ...a.sigs[0]!, seed: 2 }]);
    expect(twin.comp.distinct).toBe(1);
    expect(twin.comp.alike).toBe(1);
    expect(twin.adj.top1).toBe(1);
    const d = hoverDeltas('qin', GREEDY, 4, 0);
    expect(d.length).toBeGreaterThan(50);
    expect(d.filter((x) => x > 0).length).toBeGreaterThan(d.length / 2);
    expect(POWER_STEPS[0]).toBeLessThan(POWER_STEPS[1]);
  });
});

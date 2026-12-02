import { describe, expect, it } from 'vitest';
import { NOTHING, RANDOM, SCORE } from './bot';
import { runs, summarize } from './play';

// 验收表的小样本版：数不准（每格 24 局），只看方向对不对。准的看 pnpm sim。
describe('验收的方向', () => {
  it('认真摆的赢得比乱摆的多得多，什么都不建的一局不赢', () => {
    const score = summarize(runs('forge', SCORE, 24));
    const random = summarize(runs('forge', RANDOM, 24));
    const nothing = summarize(runs('forge', NOTHING, 24));
    expect(score.win).toBeGreaterThan(0.4);
    expect(random.win).toBeLessThan(0.25);
    expect(score.win - random.win).toBeGreaterThan(0.3);
    expect(nothing.win).toBe(0);
    expect(score.triShare).toBeGreaterThan(random.triShare + 0.15);
    expect(score.startTriangles).toBe(0);
  });
  it('仗打得够久，没有一照面就结束的', () => {
    const s = summarize(runs('swarm', SCORE, 16));
    expect(s.matchedSeconds).toBeGreaterThan(10);
    expect(s.quick).toBeLessThan(0.05);
  });
});

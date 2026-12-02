// 局外：只有一条难度梯。赢了当前最高的一档就解锁下一档；每个主义记着赢过的最高档。进行到一半的局也存在这里。
import { DOCTRINES, TIERS } from './content';
import type { Doctrine } from './content';
import type { Run } from './run';

export interface Meta {
  v: 1;
  /** 已解锁到第几档（下标） */
  unlocked: number;
  /** 每个主义赢过的最高档（-1 = 还没赢过） */
  best: Record<Doctrine, number>;
  runs: number;
  wins: number;
  /** 进行中的一局（只在建造阶段存） */
  run: Run | null;
}

export function createMeta(): Meta {
  return { v: 1, unlocked: 0, best: { forge: -1, swarm: -1, tech: -1, gold: -1 }, runs: 0, wins: 0, run: null };
}

/** 一局结束：记账，赢了当前最高档就解锁下一档。返回有没有新解锁 */
export function recordRun(meta: Meta, run: Run): boolean {
  meta.runs++;
  meta.run = null;
  if (run.phase !== 'won') return false;
  meta.wins++;
  if (run.tier > meta.best[run.doctrine]) meta.best[run.doctrine] = run.tier;
  if (run.tier >= meta.unlocked && meta.unlocked < TIERS.length - 1) {
    meta.unlocked = run.tier + 1;
    return true;
  }
  return false;
}

export function serializeMeta(meta: Meta): string {
  return JSON.stringify(meta);
}
export function parseMeta(text: string | null): Meta | null {
  if (text === null) return null;
  try {
    const m = JSON.parse(text) as Meta;
    if (m.v !== 1 || typeof m.unlocked !== 'number' || m.best === undefined) return null;
    for (const d of DOCTRINES) if (typeof m.best[d] !== 'number') return null;
    m.unlocked = Math.max(0, Math.min(TIERS.length - 1, Math.floor(m.unlocked)));
    if (m.run !== null && (m.run.v !== 1 || m.run.phase !== 'build' || !Array.isArray(m.run.board?.hexes))) m.run = null;
    return m;
  } catch {
    return null;
  }
}

import { describe, expect, it } from 'vitest';
import type { Empire, UnitKind } from '@hex/kernel';
import { unitGeo, unitKey } from './models';
import type { UnitLook } from './models';
import { SIDE_FLAG, isHumanoid, troopMesh } from './troops';

const EMPIRES: Empire[] = ['egypt', 'aztec', 'qin', 'greece'];
const KINDS: UnitKind[] = ['guard', 'line', 'terracotta', 'jaguar', 'hoplite', 'anubis', 'sphinx', 'serpent', 'colossus', 'hydra'];
const look = (kind: UnitKind, owner: Empire, over: Partial<UnitLook> = {}): UnitLook => ({ kind, ranged: false, owner, ally: true, tier: 1, bronze: false, obsidian: false, thunder: false, mummy: false, heads: 1, wear: 0, ...over });

// 兵的网格不起渲染器也搭得出来：每一种打扮都是一个合法的蒙皮网格。
describe('带骨骼的兵', () => {
  it('八种人形的兵走骨骼，狮身战车、羽蛇、九头蛇不走', () => {
    expect(KINDS.filter(isHumanoid)).toEqual(['guard', 'line', 'terracotta', 'jaguar', 'hoplite', 'anubis', 'colossus']);
  });

  it('每一种打扮（四国 × 近战 / 弓手 / 近卫、专属的兵；带词条、裹绷带、三档破损、敌我）都搭得出合法的蒙皮网格', () => {
    let n = 0;
    for (const kind of KINDS.filter(isHumanoid)) {
      for (const owner of kind === 'line' || kind === 'guard' ? EMPIRES : [EMPIRES[0]!]) {
        for (const over of [{}, { ranged: kind === 'line' }, { ally: false }, { wear: 1 }, { wear: 2 }, { mummy: true }, { bronze: true, obsidian: true, thunder: true, tier: 3 }] as Partial<UnitLook>[]) {
          const m = troopMesh(look(kind, owner, over), 'test');
          const verts = m.positions.length / 3;
          expect(verts).toBeGreaterThan(100);
          expect(m.joints!.length).toBe(verts * 4);
          expect(m.weights!.length).toBe(verts * 4);
          for (let v = 0; v < verts; v++) {
            // 硬绑：每个顶点只跟一根骨头，标准人形骨架一共 45 根
            expect(m.joints![v * 4]!).toBeLessThan(45);
            expect(m.weights![v * 4]! + m.weights![v * 4 + 1]! + m.weights![v * 4 + 2]! + m.weights![v * 4 + 3]!).toBe(1);
          }
          let max = 0;
          for (const i of m.indices) max = Math.max(max, i);
          expect(max).toBeLessThan(verts);
          expect(m.submeshes.reduce((k, s) => k + s.count, 0)).toBe(m.indices.length);
          // 站着的身子有一人多高（骨架空间 1.75 米，再加头饰和背上的旗）
          expect(m.bounds.max[1]).toBeGreaterThan(1.8);
          expect(m.bounds.min[1]).toBeGreaterThanOrEqual(-0.01);
          n++;
        }
      }
    }
    expect(n).toBe((2 * 4 + 5) * 7);
  });

  it('掉了甲、带伤的两档和完好的不是同一个网格；敌我的也不是', () => {
    // 一个网格的指纹：顶点数加上所有顶点位置、颜色的和（换了一块就不一样）
    const tris = (o: UnitLook): string => {
      const m = troopMesh(o, 'test');
      let sum = 0;
      for (let i = 0; i < m.positions.length; i++) sum += m.positions[i]! * (1 + (i % 7));
      for (let i = 0; i < m.colors!.length; i++) sum += m.colors![i]! * (1 + (i % 5));
      return `${m.positions.length}:${sum.toFixed(3)}`;
    };
    for (const [kind, owner] of [['line', 'greece'], ['terracotta', 'qin'], ['hoplite', 'greece'], ['colossus', 'qin']] as const) {
      expect(tris(look(kind, owner, { wear: 1 }))).not.toBe(tris(look(kind, owner)));
      expect(tris(look(kind, owner, { wear: 2 }))).not.toBe(tris(look(kind, owner, { wear: 1 })));
      expect(unitKey(look(kind, owner, { wear: 1 }))).not.toBe(unitKey(look(kind, owner)));
      expect(unitKey(look(kind, owner, { ally: false }))).not.toBe(unitKey(look(kind, owner)));
    }
  });

  it('不是人形的三种兵脚下没有底盘（最低的一块不是贴地的一圈圆盘），身上带着敌我的旗', () => {
    for (const kind of ['sphinx', 'serpent', 'hydra'] as const) {
      const g = unitGeo(look(kind, 'egypt', { heads: 2 }), SIDE_FLAG[0]);
      const b = g.bounds();
      // 原先的底盘半径 0.3–0.36、厚 0.03：去掉之后贴地那一层没有那么宽的东西
      let wide = 0;
      for (let i = 0; i < g.pos.length; i += 3) if (g.pos[i + 1]! < 0.03) wide = Math.max(wide, Math.hypot(g.pos[i]!, g.pos[i + 2]!));
      expect(wide).toBeLessThan(kind === 'sphinx' ? 0.45 : 0.25);
      expect(b.max[1]).toBeGreaterThan(0.5);
      // 旗的颜色在网格里
      let flag = false;
      for (let i = 0; i < g.col.length; i += 3) if (Math.abs(g.col[i]! - SIDE_FLAG[0][0]) < 1e-6 && Math.abs(g.col[i + 1]! - SIDE_FLAG[0][1]) < 1e-6 && Math.abs(g.col[i + 2]! - SIDE_FLAG[0][2]) < 1e-6) flag = true;
      expect(flag).toBe(true);
    }
  });
});

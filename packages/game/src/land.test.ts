import { describe, expect, it } from 'vitest';
import { EMPIRES, TUNE } from '@hex/kernel';
import type { Empire } from '@hex/kernel';
import { BOARD, KERB_R, Terrain, WATER_Y, districtGeo, propRoom, sceneryGeo, sideGeo, topGeo } from './land';
import type { LandLayout } from './land';

// 沙盘的两条线：战场和城脚下是平的；镜头和兵之间的地、树、石头不挡兵。不起渲染器，只看高度函数和搭出来的三角形。
const LAY: LandLayout = { r0: 6.4, len: TUNE.fieldLen, half: TUNE.fieldHalf, rivalDeg: [-128, -90, -52], rivalDist: 6.4 + TUNE.fieldLen + 6.2 };
const others = (e: Empire): Empire[] => EMPIRES.filter((x) => x !== e);
const lands = EMPIRES.map((e) => new Terrain(LAY, e, others(e)));

describe('沙盘', () => {
  it('板的轮廓是凸的，三条战场、三座城、自己的城区都在板里', () => {
    const t = lands[0]!;
    for (let i = 0; i < BOARD.length; i++) {
      const a = BOARD[i]!, b = BOARD[(i + 1) % BOARD.length]!, c = BOARD[(i + 2) % BOARD.length]!;
      expect((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])).toBeLessThan(0);
    }
    expect(t.edgeDist(0, 0)).toBeGreaterThan(KERB_R + 0.5);
    for (let k = 0; k < 3; k++) {
      const [cx, cz] = t.cities[k]!;
      expect(t.edgeDist(cx, cz)).toBeGreaterThan(KERB_R + 2);
      for (const fx of [0, LAY.len]) for (const fz of [-LAY.half - 1.2, LAY.half + 1.2]) {
        const [dx, dz] = t.dirs[k]!;
        expect(t.edgeDist(dx * (LAY.r0 + fx) - dz * fz, dz * (LAY.r0 + fx) + dx * fz)).toBeGreaterThan(1);
      }
    }
  });

  it('三条战场、三座城的台、自己的城区脚下高度恒为 0（兵和弹丸都按平地画）', () => {
    for (const t of lands) {
      for (let k = 0; k < 3; k++) {
        const [dx, dz] = t.dirs[k]!;
        for (let fx = 0; fx <= LAY.len; fx += 0.5) for (let fz = -LAY.half; fz <= LAY.half; fz += 0.5) {
          expect(t.height(dx * (LAY.r0 + fx) - dz * fz, dz * (LAY.r0 + fx) + dx * fz)).toBe(0);
        }
        const [cx, cz] = t.cities[k]!;
        for (let a = 0; a < 6.28; a += 0.3) for (const r of [0, 3, KERB_R, KERB_R + 1.5]) expect(t.height(cx + Math.cos(a) * r, cz + Math.sin(a) * r)).toBe(0);
      }
      for (let a = 0; a < 6.28; a += 0.3) for (const r of [0, 3, KERB_R, KERB_R + 0.6]) expect(t.height(Math.cos(a) * r, Math.sin(a) * r)).toBe(0);
    }
  });

  it('战场边上的地是矮的：离战场 4 米内不到半米，再远也不超过 cap；水面以下只在河和海湾里', () => {
    for (const t of lands) {
      let peak = 0, wet = 0, n = 0;
      for (let x = -41; x <= 41; x += 0.7) for (let z = -56; z <= 7.4; z += 0.7) {
        if (t.edgeDist(x, z) < 0) continue;
        const h = t.height(x, z), d = t.laneDist(x, z);
        n++;
        // 路肩那道矮埂（0.2 米）在战场的平地范围里
        expect(h).toBeLessThanOrEqual(Math.max(0.2, Terrain.cap(d)) + 1e-9);
        if (d < 4) expect(h).toBeLessThan(0.5);
        expect(h).toBeGreaterThan(-0.9);
        if (h < WATER_Y) wet++;
        peak = Math.max(peak, h);
      }
      // 有山（两米以上）也有水，但水只占一小块
      expect(peak).toBeGreaterThan(2);
      expect(wet / n).toBeGreaterThan(0.02);
      expect(wet / n).toBeLessThan(0.2);
    }
  });

  it('板面的三角形都朝上、没有坏数；切边和摆件搭得出来', () => {
    const t = lands[2]!;
    const top = topGeo(t);
    expect(top.triCount).toBeGreaterThan(20000);
    for (let i = 0; i < top.triCount; i++) {
      const p = top.pos, o = i * 9;
      const ny = (p[o + 5]! - p[o + 2]!) * (p[o + 6]! - p[o]!) - (p[o + 3]! - p[o]!) * (p[o + 8]! - p[o + 2]!);
      expect(ny).toBeGreaterThanOrEqual(0);
    }
    for (const g of [top, sideGeo(t), sceneryGeo(t), districtGeo('qin', [0, 1, 2], 0), districtGeo('egypt', [0], 0.45)]) {
      expect(g.triCount).toBeGreaterThan(100);
      expect(g.pos.every((v) => Number.isFinite(v))).toBe(true);
      expect(g.col.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
    }
  });

  it('摆件不挡兵：每一个摆件的顶都在"离战场多远就能多高"的那条线以下，战场里的不到 15 厘米', () => {
    for (const t of [lands[0]!, lands[1]!]) {
      const g = sceneryGeo(t);
      for (let i = 0; i < g.pos.length; i += 3) {
        const x = g.pos[i]!, y = g.pos[i + 1]!, z = g.pos[i + 2]!;
        const d = t.laneDist(x, z);
        if (t.inLane(x, z, -0.2)) expect(y).toBeLessThan(0.15);
        // 远端两角的旗杆、城背后的地标不在镜头和兵之间：只查战场两侧（沿进攻方向在战场范围内）的东西
        let beside = false;
        for (let k = 0; k < 3; k++) {
          const [fx] = t.lane(k, x, z);
          if (fx > -0.5 && fx < LAY.len - 0.5) beside = true;
        }
        if (beside && d > 0) expect(y).toBeLessThanOrEqual(propRoom(d) + 0.35);
      }
    }
  });
});

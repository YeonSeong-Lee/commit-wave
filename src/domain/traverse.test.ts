import { describe, expect, it } from 'vitest';
import { rng } from './test-helpers';
import { buildSegments, createTraversal } from './traverse';

describe('탐색 거리 (PRD §5.3, W05)', () => {
  it('기록 있는 구간과 빈 묶음이 각각 1단위', () => {
    const counts = [3, 0, 0, 0, 0, 0, 0, 0, 1, 2, 0, 5];
    const segs = buildSegments(counts);
    expect(segs.map((s) => s.kind)).toEqual(['wave', 'calm', 'wave', 'wave', 'calm', 'wave']);
    expect(segs[1]).toMatchObject({ fromBucket: 1, toBucket: 8 });
    expect(createTraversal(counts).totalUnits).toBe(6);
  });

  it('측정한 Hello-World 형태(59주에 3개)는 5단위', () => {
    const counts = Array<number>(59).fill(0);
    counts[0] = 1;
    counts[30] = 1;
    counts[58] = 1;
    expect(createTraversal(counts).totalUnits).toBe(5);
  });

  it('상태는 진행값의 순수 함수: 어떤 경로로 와도 같다', () => {
    const rand = rng(3);
    const counts = Array.from({ length: 70 }, () => (rand() < 0.5 ? 0 : Math.ceil(rand() * 20)));
    counts[0] = 1;
    const t = createTraversal(counts);
    const targets = Array.from({ length: 200 }, () => rand() * t.totalUnits);
    // 경로 A: 바로 이동. 경로 B: 무작위로 앞뒤로 흔든 뒤 도착.
    for (const p of targets) {
      for (let k = 0; k < 5; k++) t.stateAt(rand() * t.totalUnits);
      const direct = createTraversal(counts).stateAt(p);
      expect(t.stateAt(p)).toEqual(direct);
    }
  });

  it('축 좌표는 진행값을 따라 연속·단조로 움직이고, 누적 수는 위치에서 계산된다', () => {
    const counts = [2, 0, 0, 4, 1, 0, 3];
    const t = createTraversal(counts);
    let prevU = -1;
    for (let k = 0; k <= 1000; k++) {
      const s = t.stateAt((k / 1000) * t.totalUnits);
      expect(s.u).toBeGreaterThanOrEqual(prevU);
      if (prevU >= 0) expect(s.u - prevU).toBeLessThan(0.05);
      prevU = s.u;
      expect(s.cumulative).toBe(counts.slice(0, s.bucket + 1).reduce((a, b) => a + b, 0));
    }
    expect(t.stateAt(t.totalUnits).u).toBe(counts.length);
  });

  it('구간으로 바로 이동하면 그 구간이 현재 구간이 된다', () => {
    const counts = [1, 0, 0, 0, 2, 7, 0, 1];
    const t = createTraversal(counts);
    for (let b = 0; b < counts.length; b++) expect(t.stateAt(t.progressOfBucket(b)).bucket).toBe(b);
  });

  it('이전/다음 파도는 빈 묶음을 건너뛴다', () => {
    const t = createTraversal([1, 0, 0, 0, 2, 7, 0, 1]);
    expect(t.nextWave(0)).toBe(4);
    expect(t.nextWave(5)).toBe(7);
    expect(t.nextWave(7)).toBeNull();
    expect(t.previousWave(4)).toBe(0);
    expect(t.previousWave(0)).toBeNull();
    expect(t.previousWave(2)).toBe(0);
  });
});

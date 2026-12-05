import { describe, expect, it } from 'vitest';
import { displayHeight, WAVE_V1 } from './retrospective';
import { overviewColumns, sampleSurface, shoulderEase, surfaceHeight } from './surface';
import { rng } from './test-helpers';

const f = WAVE_V1.minDisplayRatio;
const EPS = 1e-9;

function randomDisplay(rand: () => number): number[] {
  const n = 1 + Math.floor(rand() * 40);
  const counts = Array.from({ length: n }, () => (rand() < 0.4 ? 0 : 1 + Math.floor(rand() ** 2 * 50)));
  if (rand() < 0.3) counts.fill(counts.find((c) => c > 0) ?? 1); // 같은 높이가 이어지는 경우
  const max = Math.max(1, ...counts);
  return counts.map((c) => displayHeight(c, max));
}

describe('shoulderEase 계약', () => {
  it.each(['rising', 'falling'] as const)('%s: 0→0, 1→1, 단조 증가, [0,1] 안', (side) => {
    expect(shoulderEase(0, side)).toBeCloseTo(0, 12);
    expect(shoulderEase(1, side)).toBeCloseTo(1, 12);
    let prev = -Infinity;
    for (let k = 0; k <= 1000; k++) {
      const v = shoulderEase(k / 1000, side);
      expect(v).toBeGreaterThanOrEqual(-EPS);
      expect(v).toBeLessThanOrEqual(1 + EPS);
      expect(v).toBeGreaterThanOrEqual(prev - EPS);
      prev = v;
    }
  });
});

describe('수면 곡선 제약 (W07, PRD §5.2-9)', () => {
  it('무작위 분포에서 모든 제약을 지킨다', () => {
    const rand = rng(42);
    for (let trial = 0; trial < 300; trial++) {
      const display = randomDisplay(rand);
      const n = display.length;
      const pts = sampleSurface(display, f, 40);
      const h = (u: number) => surfaceHeight(display, u, f);

      // 양 끝은 0.
      expect(h(0)).toBe(0);
      expect(h(n)).toBe(0);

      for (let i = 0; i < n; i++) {
        const d = display[i]!;
        // 중앙점 = 표시 높이.
        expect(h(i + 0.5)).toBeCloseTo(d, 12);
        for (let k = 0; k <= 20; k++) {
          const u = i + 0.25 + (0.5 * k) / 20;
          if (d === 0) expect(h(u)).toBe(0);
          else expect(h(u)).toBeGreaterThanOrEqual(f - EPS);
        }
      }

      for (const { u, h: y } of pts) {
        expect(y).toBeGreaterThanOrEqual(0);
        const i = Math.min(n - 1, Math.floor(u));
        const t = u - i;
        const neighbor = t < 0.5 ? (display[i - 1] ?? 0) : (display[i + 1] ?? 0);
        expect(y).toBeLessThanOrEqual(Math.max(display[i]!, neighbor) + EPS);
      }

      // 엄격한 국소 최대점은 1개 이상 구간의 가운데 50% 안에만.
      for (let k = 1; k < pts.length - 1; k++) {
        const { u, h: y } = pts[k]!;
        if (y > pts[k - 1]!.h + EPS && y > pts[k + 1]!.h + EPS) {
          const i = Math.floor(u);
          const t = u - i;
          expect(display[i]!).toBeGreaterThan(0);
          expect(t).toBeGreaterThanOrEqual(0.25 - EPS);
          expect(t).toBeLessThanOrEqual(0.75 + EPS);
        }
      }
    }
  });
});

describe('수면의 매끄러움(시각 규칙)', () => {
  it('사분점에서 어깨와 중앙부의 기울기가 이어진다', () => {
    const display = [0, 1, 0.5, 0];
    const h = (u: number) => surfaceHeight(display, u, f);
    const d = 1e-5;
    for (const u of [1.25, 1.75, 2.25, 2.75]) {
      const left = (h(u) - h(u - d)) / d;
      const right = (h(u + d) - h(u)) / d;
      expect(Math.abs(left - right)).toBeLessThan(1e-2 * Math.max(1, Math.abs(left)));
    }
  });
});

describe('축소 보기 (PRD §5.4)', () => {
  it('열을 줄여도 봉우리를 평균으로 지우지 않는다', () => {
    const display = [0, 0, 0.1, 0, 1, 0, 0, 0.3, 0, 0];
    const cols = overviewColumns(display, 3);
    expect(Math.max(...cols)).toBe(1);
    expect(cols).toHaveLength(3);
    expect(overviewColumns(display, 10)).toEqual(display);
  });
});

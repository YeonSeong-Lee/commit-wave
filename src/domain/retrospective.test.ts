import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRetrospective, chooseUnit, displayHeight, resolveRecordTime, WAVE_V1, type Retrospective } from './retrospective';
import { dayNumberOf, mondayOf } from './seoul-time';
import { kst, kstDay, linearSnapshot, rng, shaOf } from './test-helpers';
import type { Snapshot } from './types';

function ready(r: Retrospective) {
  if (r.kind !== 'ready') throw new Error('expected ready');
  return r;
}

/** 주별 수 벡터로 이력을 만든다. 각 주 수요일 정오부터 분 단위로 흩뿌린다. */
function weeklySnapshot(weekly: number[], firstMonday = '2026-01-19'): Snapshot {
  const specs = weekly.flatMap((n, w) =>
    Array.from({ length: n }, (_, k) => ({ authorDate: kstDay(firstMonday, w * 7 + 2 + (k % 3), '10:00') })),
  );
  return linearSnapshot(specs);
}

afterEach(() => vi.useRealTimers());

describe('구간 단위 선택 (PRD §5.2-3)', () => {
  it('측정한 agent-toolkit 분포 [76,7,6,0,0,0,1]은 7주라 일 단위가 된다', () => {
    const r = ready(buildRetrospective(weeklySnapshot([76, 7, 6, 0, 0, 0, 1])));
    expect(r.unit).toBe('day');
    expect(r.buckets.reduce((s, b) => s + b.count, 0)).toBe(90);
  });

  it('12주는 일 단위, 13주는 주 단위', () => {
    const monday = dayNumberOf(2026, 1, 5);
    expect(chooseUnit(monday, monday + 7 * 11 + 6)).toBe('day');
    expect(chooseUnit(monday, monday + 7 * 12)).toBe('week');
    // 주는 월요일 기준으로 센다: 일요일~13번째 주 월요일은 79일이지만 13주다.
    expect(chooseUnit(monday + 6, monday + 7 * 12)).toBe('week');
  });
});

describe('한국 시간 경계 (W06)', () => {
  it('월요일 00:00 KST는 새 주, 일요일 23:59는 이전 주', () => {
    const r = ready(
      buildRetrospective(
        linearSnapshot([
          { authorDate: kst('2024-11-04') },
          { authorDate: '2025-03-02T14:59:00Z' }, // 일 23:59 KST
          { authorDate: '2025-03-02T15:00:00Z' }, // 월 00:00 KST
        ]),
      ),
    );
    expect(r.unit).toBe('week');
    const [, sun, mon] = r.timed;
    expect(mon!.bucket).toBe(sun!.bucket + 1);
    expect(r.buckets[mon!.bucket]!.startDay).toBe(dayNumberOf(2025, 3, 3));
    expect(mondayOf(dayNumberOf(2025, 3, 3))).toBe(dayNumberOf(2025, 3, 3));
  });

  it('두 해에 걸친 주에서도 연도는 기록 날짜로 정하고 첫해를 보존한다', () => {
    const r = ready(
      buildRetrospective(
        linearSnapshot([
          { authorDate: kst('2025-09-03') },
          { authorDate: kst('2025-12-30') },
          { authorDate: kst('2026-01-02') },
          { authorDate: kst('2026-03-11') },
        ]),
      ),
    );
    expect(r.unit).toBe('week');
    const [, dec30, jan2] = r.timed;
    expect(dec30!.bucket).toBe(jan2!.bucket);
    expect(r.years.map((y) => y.year)).toEqual([2025, 2026]);
    const y2026 = r.years[1]!;
    expect(y2026.targetBucket).toBe(jan2!.bucket);
    // 1월 1일은 12월 29일(월)이 시작인 주의 4번째 날.
    expect(y2026.axisPosition).toBeCloseTo(jan2!.bucket + 3 / 7, 10);
    expect(r.years[0]!.targetBucket).toBe(0);
  });

  it('첫해 기록이 하나뿐이고 기록 없는 해가 있어도 모든 해를 만든다', () => {
    const r = ready(
      buildRetrospective(linearSnapshot([{ authorDate: kst('2022-12-20') }, { authorDate: kst('2024-02-01') }])),
    );
    expect(r.years.map((y) => y.year)).toEqual([2022, 2023, 2024]);
    const y2023 = r.years[1]!;
    expect(r.buckets[y2023.targetBucket]!.count).toBe(0);
    expect(y2023.targetBucket).toBe(Math.floor(y2023.axisPosition));
  });
});

describe('기록 시각 선택 (PRD §5.2-2)', () => {
  const ref = Date.parse('2026-12-03T00:00:00Z');

  it('작성 시각이 1971년 이전이면 커미터 시각을 쓴다', () => {
    const t = resolveRecordTime({ authorDate: '1970-01-01T00:00:00Z', committerDate: '2026-11-01T00:00:00Z' }, ref);
    expect(t).toEqual({ ms: Date.parse('2026-11-01T00:00:00Z'), source: 'committer' });
  });

  it('1971-01-01 00:00 KST는 유효하고 그 1초 전은 아니다', () => {
    expect(resolveRecordTime({ authorDate: '1971-01-01T00:00:00+09:00', committerDate: 'x' }, ref)?.source).toBe(
      'author',
    );
    expect(resolveRecordTime({ authorDate: '1970-12-31T23:59:59+09:00', committerDate: 'x' }, ref)).toBeNull();
  });

  it('수집 기준 시각보다 24시간 넘게 미래면 대체하고, 둘 다 벗어나면 시각 불명', () => {
    const limit = new Date(ref + WAVE_V1.futureToleranceMs).toISOString();
    const over = new Date(ref + WAVE_V1.futureToleranceMs + 1000).toISOString();
    expect(resolveRecordTime({ authorDate: limit, committerDate: 'x' }, ref)?.source).toBe('author');
    expect(resolveRecordTime({ authorDate: over, committerDate: '2026-01-01T00:00:00Z' }, ref)?.source).toBe('committer');
    expect(resolveRecordTime({ authorDate: over, committerDate: '1969-07-20T20:17:00Z' }, ref)).toBeNull();
  });

  it('기기 시계를 바꿔도 같은 결과를 낸다', () => {
    const snap = linearSnapshot([
      { authorDate: kst('2026-11-01') },
      { authorDate: '2026-12-03T23:00:00Z', committerDate: '2026-12-02T00:00:00Z' },
      { authorDate: '2030-01-01T00:00:00Z', committerDate: '2026-12-02T10:00:00Z' },
    ]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2020-01-01T00:00:00Z'));
    const a = ready(buildRetrospective(snap));
    vi.setSystemTime(new Date('2040-01-01T00:00:00Z'));
    const b = ready(buildRetrospective(snap));
    expect(a.timed.map((r) => [r.commit.sha, r.ms, r.source])).toEqual(b.timed.map((r) => [r.commit.sha, r.ms, r.source]));
    // 세 번째 기록은 커미터 시각(12월 2일)으로 두 번째 기록(12월 3일)보다 앞에 놓인다.
    expect(a.timed.map((r) => r.source)).toEqual(['author', 'committer', 'author']);
  });

  it('시각 불명 기록은 파형에서 빠지고 SHA 순으로 뒤에 놓인다', () => {
    const snap = linearSnapshot([
      { authorDate: kst('2026-03-01'), sha: shaOf(9) },
      { authorDate: 'bad', committerDate: 'bad', sha: shaOf(5) },
      { authorDate: '1960-01-01T00:00:00Z', committerDate: '1960-01-01T00:00:00Z', sha: shaOf(3) },
    ]);
    const r = ready(buildRetrospective(snap));
    expect(r.untimed.map((u) => u.commit.sha)).toEqual([shaOf(3), shaOf(5)]);
    expect(r.buckets.length).toBe(1);
    expect(r.total).toBe(3);
  });

  it('시각 불명 기록만 있으면 파형 없이 목록만 만든다', () => {
    const r = ready(buildRetrospective(linearSnapshot([{ authorDate: 'bad', committerDate: 'bad' }])));
    expect(r.buckets).toEqual([]);
    expect(r.untimed).toHaveLength(1);
    expect(r.highestBucket).toBeNull();
  });
});

describe('수량과 높이 (W01, W02)', () => {
  it('무작위 분포에서 같은 수는 같은 높이, 큰 수는 더 높고, 0은 평평하며 1개도 f 이상', () => {
    const rand = rng(7);
    for (let trial = 0; trial < 60; trial++) {
      const weeks = 13 + Math.floor(rand() * 80);
      const weekly = Array.from({ length: weeks }, () => (rand() < 0.45 ? 0 : 1 + Math.floor(rand() ** 3 * 120)));
      weekly[0] = Math.max(1, weekly[0]!);
      weekly[weeks - 1] = Math.max(1, weekly[weeks - 1]!);
      const r = ready(buildRetrospective(weeklySnapshot(weekly, '2024-01-01')));
      expect(r.unit).toBe('week');
      expect(r.buckets.map((b) => b.count)).toEqual(weekly);
      for (const a of r.buckets) {
        if (a.count === 0) expect(a.display).toBe(0);
        else expect(a.display).toBeGreaterThanOrEqual(WAVE_V1.minDisplayRatio);
        for (const b of r.buckets) {
          if (a.count === b.count) expect(a.display).toBe(b.display);
          if (a.count > b.count) expect(a.display).toBeGreaterThan(b.display);
        }
      }
      // W02: 빈 구간을 유지하고, 합이 전체와 같다.
      expect(r.buckets.reduce((s, b) => s + b.count, 0) + r.untimed.length).toBe(r.total);
    }
  });

  it('displayHeight는 정의대로 계산한다', () => {
    expect(displayHeight(0, 76)).toBe(0);
    expect(displayHeight(76, 76)).toBe(1);
    expect(displayHeight(1, 76)).toBeCloseTo(0.08 + 0.92 / 76, 12);
  });

  it('가장 높은 파도가 동률이면 가장 이른 구간', () => {
    const r = ready(buildRetrospective(weeklySnapshot([2, 5, 0, 5, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1])));
    expect(r.highestBucket).toBe(1);
  });

  it('기록이 하나여도 파도 하나와 결말 자료를 만든다', () => {
    const r = ready(buildRetrospective(linearSnapshot([{ authorDate: kst('2026-05-05') }])));
    expect(r.buckets).toHaveLength(1);
    expect(r.buckets[0]!.display).toBe(1);
    expect(r.highestBucket).toBe(0);
  });

  it('빈 저장소는 회고를 만들지 않는다', () => {
    expect(buildRetrospective(linearSnapshot([])).kind).toBe('empty');
  });
});

describe('정렬과 포함 브랜치', () => {
  it('같은 시각이면 전체 SHA 사전순', () => {
    const at = kst('2026-02-02');
    const snap = linearSnapshot([
      { authorDate: at, sha: 'b'.repeat(40) },
      { authorDate: at, sha: 'a'.repeat(40) },
    ]);
    expect(ready(buildRetrospective(snap)).timed.map((r) => r.commit.sha[0])).toEqual(['a', 'b']);
  });

  it('포함 브랜치는 고정 SHA에서의 도달 관계로 계산한다', () => {
    const snap = linearSnapshot([{ authorDate: kst('2026-02-02') }, { authorDate: kst('2026-02-03') }]);
    const feature = {
      sha: shaOf(99),
      parents: [shaOf(1)],
      message: '기능',
      authorName: '테스트',
      authorDate: kst('2026-02-04'),
      committerDate: kst('2026-02-04'),
    };
    snap.commits.push(feature);
    snap.branches.push({ name: 'feature', sha: feature.sha });
    const r = ready(buildRetrospective(snap));
    const branchesOf = (sha: string) => r.timed.find((t) => t.commit.sha === sha)!.branches;
    expect(branchesOf(shaOf(1))).toEqual(['feature', 'main']);
    expect(branchesOf(shaOf(2))).toEqual(['main']);
    expect(branchesOf(shaOf(99))).toEqual(['feature']);
  });

  it('같은 스냅샷은 반복 실행에서 같은 결과 (W03)', () => {
    const snap = weeklySnapshot([3, 0, 9, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4]);
    const view = (r: Retrospective) => {
      const x = ready(r);
      return { unit: x.unit, b: x.buckets.map((b) => [b.count, b.ratio, b.display]), y: x.years };
    };
    expect(view(buildRetrospective(structuredClone(snap)))).toEqual(view(buildRetrospective(snap)));
  });
});

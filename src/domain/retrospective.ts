import { dayNumberOf, mondayOf, parseInstant, seoulDayNumber, seoulParts } from './seoul-time';
import type { CommitRecord, Snapshot } from './types';

/** 규칙 버전 wave-v1의 상수(PRD §5.2). 하나라도 바꾸면 새 규칙 버전이다. */
export const WAVE_V1 = {
  version: 'wave-v1',
  minDisplayRatio: 0.08,
  dayUnitMaxWeeks: 12,
  /** 1971-01-01 00:00 KST. */
  earliestValidMs: Date.parse('1971-01-01T00:00:00+09:00'),
  futureToleranceMs: 24 * 60 * 60 * 1000,
} as const;

export type Unit = 'day' | 'week';
export type TimeSource = 'author' | 'committer';

export interface TimedRecord {
  commit: CommitRecord;
  ms: number;
  source: TimeSource;
  /** 한국 달력 일 번호. */
  day: number;
  bucket: number;
  /** 포함 브랜치: 고정 범위 안의 도달 관계(PRD §6.5). */
  branches: string[];
}

export interface UntimedRecord {
  commit: CommitRecord;
  branches: string[];
}

export interface Bucket {
  index: number;
  /** 구간 첫날의 일 번호. */
  startDay: number;
  /** 다음 구간 첫날(제외). */
  endDay: number;
  count: number;
  /** 기준 높이 r = n / M. 재현 비교값. */
  ratio: number;
  /** 표시 높이: 0 또는 f + (1 − f) × r. */
  display: number;
  /** 이 구간의 기록. 전역 정렬 순서를 따른다. */
  records: TimedRecord[];
}

export interface YearMark {
  year: number;
  /** 축 위치(구간 단위). 1월 1일 00:00. 첫해는 축 시작보다 앞일 수 있다. */
  axisPosition: number;
  /** 바로가기 목표 구간. */
  targetBucket: number;
}

export type Retrospective =
  | { kind: 'empty'; snapshot: Snapshot }
  | {
      kind: 'ready';
      snapshot: Snapshot;
      total: number;
      unit: Unit | null;
      buckets: Bucket[];
      /** 정렬된 시각 있는 기록. */
      timed: TimedRecord[];
      /** 시각을 확인할 수 없는 기록. SHA 사전순(PRD §8). */
      untimed: UntimedRecord[];
      maxCount: number;
      /** 가장 높은 파도. 동률이면 가장 이른 구간(PRD §5.2-10). */
      highestBucket: number | null;
      years: YearMark[];
    };

/** 기록 시각 선택(PRD §5.2-2). 시각을 확인할 수 없으면 null. */
export function resolveRecordTime(
  commit: Pick<CommitRecord, 'authorDate' | 'committerDate'>,
  referenceMs: number,
): { ms: number; source: TimeSource } | null {
  const latest = referenceMs + WAVE_V1.futureToleranceMs;
  const valid = (ms: number) => Number.isFinite(ms) && ms >= WAVE_V1.earliestValidMs && ms <= latest;
  const author = parseInstant(commit.authorDate);
  if (valid(author)) return { ms: author, source: 'author' };
  const committer = parseInstant(commit.committerDate);
  if (valid(committer)) return { ms: committer, source: 'committer' };
  return null;
}

/** 첫 주부터 마지막 주까지가 12주 이하면 일 단위(PRD §5.2-3). */
export function chooseUnit(firstDay: number, lastDay: number): Unit {
  const weeks = (mondayOf(lastDay) - mondayOf(firstDay)) / 7 + 1;
  return weeks <= WAVE_V1.dayUnitMaxWeeks ? 'day' : 'week';
}

export function displayHeight(count: number, maxCount: number): number {
  if (count <= 0 || maxCount <= 0) return 0;
  const f = WAVE_V1.minDisplayRatio;
  return f + (1 - f) * (count / maxCount);
}

/** 포함 브랜치를 부모 그래프의 도달 관계로 계산한다. */
export function branchMembership(snapshot: Snapshot): Map<string, string[]> {
  const parents = new Map(snapshot.commits.map((c) => [c.sha, c.parents] as const));
  const membership = new Map<string, string[]>(snapshot.commits.map((c) => [c.sha, []]));
  const names = snapshot.branches.map((b) => b.name).sort();
  const tipOf = new Map(snapshot.branches.map((b) => [b.name, b.sha] as const));
  for (const name of names) {
    const seen = new Set<string>();
    const stack = [tipOf.get(name)!];
    while (stack.length) {
      const sha = stack.pop()!;
      if (seen.has(sha) || !parents.has(sha)) continue;
      seen.add(sha);
      membership.get(sha)!.push(name);
      for (const p of parents.get(sha)!) stack.push(p);
    }
  }
  return membership;
}

const bySha = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 검증을 통과한 스냅샷에서 회고를 만든다. 현재 시각을 읽지 않으며,
 * 같은 스냅샷은 언제 어디서나 같은 결과를 낸다(PRD W03).
 */
export function buildRetrospective(snapshot: Snapshot): Retrospective {
  if (snapshot.commits.length === 0) return { kind: 'empty', snapshot };

  const referenceMs = parseInstant(snapshot.referenceTime);
  const membership = branchMembership(snapshot);
  const timed: TimedRecord[] = [];
  const untimed: UntimedRecord[] = [];
  for (const commit of snapshot.commits) {
    const branches = membership.get(commit.sha) ?? [];
    const t = resolveRecordTime(commit, referenceMs);
    if (t) timed.push({ commit, ms: t.ms, source: t.source, day: seoulDayNumber(t.ms), bucket: -1, branches });
    else untimed.push({ commit, branches });
  }
  timed.sort((a, b) => a.ms - b.ms || bySha(a.commit.sha, b.commit.sha));
  untimed.sort((a, b) => bySha(a.commit.sha, b.commit.sha));

  const base = { kind: 'ready' as const, snapshot, total: snapshot.commits.length, timed, untimed };
  if (timed.length === 0) {
    return { ...base, unit: null, buckets: [], maxCount: 0, highestBucket: null, years: [] };
  }

  const firstDay = timed[0]!.day;
  const lastDay = timed[timed.length - 1]!.day;
  const unit = chooseUnit(firstDay, lastDay);
  const length = unit === 'day' ? 1 : 7;
  const axisStart = unit === 'day' ? firstDay : mondayOf(firstDay);
  const axisEnd = unit === 'day' ? lastDay + 1 : mondayOf(lastDay) + 7;
  const bucketCount = (axisEnd - axisStart) / length;

  const buckets: Bucket[] = Array.from({ length: bucketCount }, (_, index) => ({
    index,
    startDay: axisStart + index * length,
    endDay: axisStart + (index + 1) * length,
    count: 0,
    ratio: 0,
    display: 0,
    records: [],
  }));
  for (const r of timed) {
    r.bucket = Math.floor((r.day - axisStart) / length);
    const b = buckets[r.bucket]!;
    b.count++;
    b.records.push(r);
  }

  let maxCount = 0;
  let highestBucket = 0;
  for (const b of buckets) {
    if (b.count > maxCount) {
      maxCount = b.count;
      highestBucket = b.index;
    }
  }
  for (const b of buckets) {
    b.ratio = b.count / maxCount;
    b.display = displayHeight(b.count, maxCount);
  }

  // 연도는 구간이 아니라 기록의 한국 날짜로 정한다(PRD §5.4).
  const firstYear = seoulParts(timed[0]!.ms).year;
  const lastYear = seoulParts(timed[timed.length - 1]!.ms).year;
  const firstRecordOfYear = new Map<number, TimedRecord>();
  for (const r of timed) {
    const y = seoulParts(r.ms).year;
    if (!firstRecordOfYear.has(y)) firstRecordOfYear.set(y, r);
  }
  const years: YearMark[] = [];
  for (let year = firstYear; year <= lastYear; year++) {
    const jan1 = dayNumberOf(year, 1, 1);
    const axisPosition = (jan1 - axisStart) / length;
    const first = firstRecordOfYear.get(year);
    const targetBucket = first ? first.bucket : Math.floor(axisPosition);
    years.push({ year, axisPosition, targetBucket });
  }

  return { ...base, unit, buckets, maxCount, highestBucket, years };
}

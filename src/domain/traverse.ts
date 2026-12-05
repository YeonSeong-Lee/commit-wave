/**
 * 탐색 거리(PRD §5.3). 스크롤 진행값 p(단위 수)를 축 좌표 u로 바꾼다.
 * 기록이 있는 구간 하나와 빈 묶음 하나가 각각 1단위다.
 *
 * 모든 상태는 p의 순수 함수다. 이벤트마다 값을 더하지 않으므로
 * 앞뒤 이동·건너뛰기 경로와 무관하게 같은 p에서 같은 상태가 나온다.
 */

export interface Segment {
  kind: 'wave' | 'calm';
  /** 진행값에서 이 세그먼트의 시작(정수). */
  index: number;
  /** 축 좌표 범위 [fromBucket, toBucket). */
  fromBucket: number;
  toBucket: number;
}

export function buildSegments(counts: readonly number[]): Segment[] {
  const segments: Segment[] = [];
  let i = 0;
  while (i < counts.length) {
    if (counts[i]! > 0) {
      segments.push({ kind: 'wave', index: segments.length, fromBucket: i, toBucket: i + 1 });
      i++;
    } else {
      let j = i;
      while (j < counts.length && counts[j] === 0) j++;
      segments.push({ kind: 'calm', index: segments.length, fromBucket: i, toBucket: j });
      i = j;
    }
  }
  return segments;
}

export interface TraverseState {
  progress: number;
  /** 축 좌표. */
  u: number;
  /** 현재 구간: 기준선 아래 구간(PRD §6.4). */
  bucket: number;
  segment: Segment;
  /** 현재 구간까지의 누적 기록 수(현재 구간 포함). 위치에서 계산한다. */
  cumulative: number;
}

export interface Traversal {
  segments: Segment[];
  /** 전체 단위 수. 진행값의 범위는 [0, totalUnits]. */
  totalUnits: number;
  stateAt(progress: number): TraverseState;
  /** 그 구간의 중앙을 기준선에 놓는 진행값. */
  progressOfBucket(bucket: number): number;
  /** 다음/이전 파도(기록이 있는 구간). 없으면 null. */
  nextWave(fromBucket: number): number | null;
  previousWave(fromBucket: number): number | null;
}

export function createTraversal(counts: readonly number[]): Traversal {
  const segments = buildSegments(counts);
  const totalUnits = segments.length;
  const segmentOfBucket: number[] = [];
  for (const s of segments) for (let b = s.fromBucket; b < s.toBucket; b++) segmentOfBucket[b] = s.index;
  const prefix: number[] = [0];
  for (const c of counts) prefix.push(prefix[prefix.length - 1]! + c);

  function stateAt(progress: number): TraverseState {
    const p = Math.min(totalUnits, Math.max(0, progress));
    const k = Math.min(totalUnits - 1, Math.floor(p));
    const segment = segments[k]!;
    const local = p - k;
    const u = segment.fromBucket + local * (segment.toBucket - segment.fromBucket);
    const bucket = Math.min(counts.length - 1, Math.max(segment.fromBucket, Math.floor(u)));
    return { progress: p, u, bucket, segment, cumulative: prefix[bucket + 1]! };
  }

  function progressOfBucket(bucket: number): number {
    const segment = segments[segmentOfBucket[bucket]!]!;
    const width = segment.toBucket - segment.fromBucket;
    return segment.index + (bucket + 0.5 - segment.fromBucket) / width;
  }

  const waveBuckets = segments.filter((s) => s.kind === 'wave').map((s) => s.fromBucket);

  return {
    segments,
    totalUnits,
    stateAt,
    progressOfBucket,
    nextWave: (from) => waveBuckets.find((b) => b > from) ?? null,
    previousWave: (from) => waveBuckets.findLast((b) => b < from) ?? null,
  };
}

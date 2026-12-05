/**
 * 수면 곡선(PRD §5.2-9). 축 좌표 u는 구간 단위이며 구간 i는 [i, i+1]을 차지한다.
 *
 * 한 구간의 모양:
 *   - 가운데 50%(core): 사분점 높이 q에서 중앙 높이 h까지 올라간다. 엄격한 최대점은 중앙뿐이다.
 *   - 바깥 25%씩(shoulder): 경계 높이 b에서 사분점 높이 q까지 단조롭게 올라간다.
 *   - 사분점에서 어깨의 끝 기울기를 중앙부가 이어받아, 꺾이지 않고 한 덩어리 물결로 보인다.
 *   - 0개 구간은 h = q = b = 0이라 전체가 평평하다.
 * 경계 높이 b는 양쪽이 모두 1개 이상일 때만 0보다 크고, 양쪽 사분점 높이보다 낮다.
 * 그래서 어느 점도 자기 구간의 h를 넘지 않고, 중앙 밖에 새 봉우리가 생기지 않는다.
 */

/** 사분점 높이가 h와 f 사이에서 차지하는 위치. 시각 조정값이며 규칙 버전에 들지 않는다. */
const QUARTER_KEEP = 0.5;
/** 이웃한 두 파도 사이 골의 깊이(낮은 사분점 대비). */
const VALLEY_RATIO = 0.42;

export type ShoulderSide = 'rising' | 'falling';

/**
 * 파도 어깨의 모양. t는 경계(0)에서 사분점(1)까지의 진행이다.
 * side는 시간축 방향: 'rising'은 파도 앞(과거 쪽)에서 올라가는 면,
 * 'falling'은 봉우리를 지나 다음 구간(미래 쪽)으로 내려가는 면이다.
 *
 * 지켜야 할 성질(surface.test.ts가 검사한다):
 *   - ease(0) = 0, ease(1) = 1
 *   - t가 커지면 값이 줄지 않는다(단조 증가)
 *   - 값은 [0, 1] 안에 있다
 *
 * TODO(사용자): 파도의 “인상”을 정하는 함수다. 기본값은 양쪽이 같은 사인 ease-in이다. 끝 기울기는 중앙부가 이어받는다(0이면 사분점에 계단이 생긴다).
 */
export function shoulderEase(t: number, side: ShoulderSide): number {
  void side;
  // 사인 ease-in: 수면에서는 수평으로 떠나고, 사분점에서는 기울기를 가진 채 중앙부로 넘긴다.
  return 1 - Math.cos((t * Math.PI) / 2);
}

/** 어깨가 사분점(t=1)에 도착할 때의 기울기. 사용자가 고친 ease에도 맞게 수치로 잰다. */
function shoulderEndSlope(side: ShoulderSide): number {
  const e = 1e-4;
  return Math.max(0, (shoulderEase(1, side) - shoulderEase(1 - e, side)) / e);
}

/**
 * 중앙부 모양. s는 사분점(0)에서 중앙(1)까지, m0은 시작 기울기(정규화).
 * 끝 기울기 0인 3차 Hermite라 봉우리가 둥글고, m0 ≤ 3이면 단조 증가한다.
 */
function coreEase(s: number, m0: number): number {
  const m = Math.min(3, Math.max(0, m0));
  const s2 = s * s;
  const s3 = s2 * s;
  return 3 * s2 - 2 * s3 + m * (s3 - 2 * s2 + s);
}

/** 어깨 끝 기울기를 중앙부 시작 기울기로 옮긴다(두 구간의 높이 폭이 다르므로 비율을 곱한다). */
function coreStartSlope(side: ShoulderSide, b: number, q: number, h: number): number {
  if (h - q <= 1e-12) return 0;
  return (shoulderEndSlope(side) * (q - b)) / (h - q);
}

function quarterHeight(h: number, minRatio: number): number {
  if (h <= 0) return 0;
  return minRatio + (h - minRatio) * QUARTER_KEEP;
}

function boundaryHeight(left: number, right: number, minRatio: number): number {
  if (left <= 0 || right <= 0) return 0;
  return Math.min(quarterHeight(left, minRatio), quarterHeight(right, minRatio)) * VALLEY_RATIO;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * 축 좌표 u에서의 수면 높이. display는 구간별 표시 높이(0 또는 f 이상),
 * minRatio는 최소 표시 비율 f다. 축 바깥은 0이다.
 */
export function surfaceHeight(display: readonly number[], u: number, minRatio: number): number {
  const n = display.length;
  if (n === 0 || u <= 0 || u >= n) return 0;
  const i = Math.min(n - 1, Math.floor(u));
  const t = u - i;
  const h = display[i]!;
  if (h <= 0) return 0;
  const q = quarterHeight(h, minRatio);

  if (t >= 0.25 && t <= 0.75) {
    const rising = t <= 0.5;
    const b = rising
      ? boundaryHeight(display[i - 1] ?? 0, h, minRatio)
      : boundaryHeight(h, display[i + 1] ?? 0, minRatio);
    const s = 1 - Math.abs(t - 0.5) / 0.25;
    const m0 = coreStartSlope(rising ? 'rising' : 'falling', b, q, h);
    return q + (h - q) * coreEase(s, m0);
  }
  if (t < 0.25) {
    const b = boundaryHeight(display[i - 1] ?? 0, h, minRatio);
    return b + (q - b) * clamp01(shoulderEase(t / 0.25, 'rising'));
  }
  const b = boundaryHeight(h, display[i + 1] ?? 0, minRatio);
  return b + (q - b) * clamp01(shoulderEase((1 - t) / 0.25, 'falling'));
}

/** 그리기용 표본. 구간마다 samplesPerBucket개의 점을 고르게 뽑는다. */
export function sampleSurface(
  display: readonly number[],
  minRatio: number,
  samplesPerBucket = 16,
): Array<{ u: number; h: number }> {
  const points: Array<{ u: number; h: number }> = [];
  const total = display.length * samplesPerBucket;
  for (let k = 0; k <= total; k++) {
    const u = k / samplesPerBucket;
    points.push({ u, h: surfaceHeight(display, u, minRatio) });
  }
  return points;
}

/**
 * 축소 보기(PRD §5.4). 열마다 겹치는 구간 표시 높이의 최대값을 써서
 * 봉우리를 평균으로 지우지 않는다.
 */
export function overviewColumns(display: readonly number[], columns: number): number[] {
  const n = display.length;
  if (n === 0 || columns <= 0) return [];
  const out: number[] = [];
  for (let c = 0; c < columns; c++) {
    const from = Math.floor((c * n) / columns);
    const to = Math.max(from + 1, Math.ceil(((c + 1) * n) / columns));
    let max = 0;
    for (let i = from; i < Math.min(n, to); i++) max = Math.max(max, display[i]!);
    out.push(max);
  }
  return out;
}

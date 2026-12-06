/**
 * 파도 타기 게임의 규칙. 화면과 분리한 순수 함수다.
 *
 * - 가로 위치는 탐색 진행값 p(PRD §5.3)를 그대로 쓴다. 기록이 있는 구간·빈 묶음이 각각 1단위라
 *   빈 기간을 오래 달리지 않는다. 현재 구간·기간·수는 여전히 traversal.stateAt(p)에서 나온다.
 * - 세로는 수면 위 점프 높이(px)다. 큰 파도의 말린 입술은 x에 대한 함수가 아니어서
 *   지형 충돌 대신 “수면에서 떨어진 높이”로만 다룬다.
 * - 실패는 없다. 기록을 보는 데 솜씨를 요구하지 않는다(목록·이전/다음·연도 이동은 그대로 열려 있다).
 * - 게임 상태는 회고 파일·공유 링크·규칙 버전에 들어가지 않는다.
 */

export const TUNING = {
  /** 진행 단위/초. 파도 하나를 약 0.7초에 지난다. */
  speed: 1.4,
  dashSpeed: 2.8,
  accel: 6,
  decel: 8,
  /** 끝까지 누른 점프의 꼭대기(px). */
  jumpApex: 150,
  gravity: 2400,
  /** 오르는 중에 점프를 떼면 중력을 이만큼 키워 낮게 뛴다(누른 길이로 높이 조절). */
  shortHopGravity: 2.6,
  /** 착수 직전 이 시간 안에 누른 점프는 착수하자마자 뛴다. */
  jumpBuffer: 0.12,
  /** 기록 병이 파도 마루에서 떠 있는 높이(px, 서퍼 발 기준). */
  pickupLift: 104,
  /** 병의 세로 판정 반경(px). */
  pickupRadius: 16,
  /**
   * 오르막 저항. 경사(가장 큰 파도 높이/진행 단위)에 곱해 속도를 나눈다.
   * 가장 큰 파도 앞면(평균 경사 약 2)에서 평지 속도의 약 60%, 작은 파도는 거의 그대로다.
   */
  climbDrag: 0.35,
  /** 아무리 가팔라도 평지 속도의 이 비율 밑으로는 느려지지 않는다(멈춰 서지 않게). */
  minClimb: 0.4,
  /** 고정 시간 간격(초). 프레임 속도와 무관하게 같은 입력이면 같은 결과다. */
  dt: 1 / 120,
} as const;

export interface Pickup {
  bucket: number;
  /** 구간 중앙의 진행값. */
  progress: number;
  /** 수면 기준선에서 병 중심까지의 높이(px). */
  height: number;
  /** 가장 높은 파도의 병. */
  golden: boolean;
}

export interface GameWorld {
  totalUnits: number;
  pickups: readonly Pickup[];
  /** 진행값 p에서 수면 높이(px). 서퍼 발이 닿는 높이다. */
  surfaceAt(p: number): number;
  /** 서퍼 몸 높이(px). */
  riderHeight: number;
  /** 가장 큰 파도의 높이(px). 경사를 화면 크기와 무관한 비율로 바꾸는 데 쓴다. */
  waveScale: number;
  /** 병의 가로 판정 반경(진행 단위). */
  pickupReach: number;
}

export interface GameInput {
  left: boolean;
  right: boolean;
  dash: boolean;
  jump: boolean;
}

export interface GameState {
  p: number;
  v: number;
  /** 수면에서 떨어진 높이(px, ≥ 0). */
  air: number;
  vAir: number;
  /** 이전 단계에서 점프를 누르고 있었는지(누른 순간만 뛴다). */
  jumpHeld: boolean;
  /** 남은 점프 예약 시간(초). */
  buffered: number;
  collected: ReadonlySet<number>;
  /** 탄 시간(초). 도착하면 멈춘다. */
  elapsed: number;
  finished: boolean;
  /** 지금까지 가장 높이 뛴 높이(px). */
  bestAir: number;
}

export type GameEvent =
  | { kind: 'pickup'; bucket: number; golden: boolean }
  | { kind: 'jump' }
  | { kind: 'land' }
  | { kind: 'finish' };

export const NO_INPUT: GameInput = { left: false, right: false, dash: false, jump: false };

export function newGame(): GameState {
  return { p: 0, v: 0, air: 0, vAir: 0, jumpHeld: false, buffered: 0, collected: new Set(), elapsed: 0, finished: false, bestAir: 0 };
}

const jumpVelocity = Math.sqrt(2 * TUNING.gravity * TUNING.jumpApex);

function towards(value: number, target: number, amount: number): number {
  return value < target ? Math.min(target, value + amount) : Math.max(target, value - amount);
}

/**
 * 가는 방향의 오르막 경사(가장 큰 파도 높이/진행 단위, 내리막·평지는 0).
 * 화면이 커져 파도가 높아져도 진행 단위도 같은 비율이라 난이도는 그대로다.
 */
export function uphillGrade(world: GameWorld, p: number, dir: number): number {
  if (dir === 0 || world.waveScale <= 0) return 0;
  const e = 0.01;
  const a = Math.max(0, p - e);
  const b = Math.min(world.totalUnits, p + e);
  if (b <= a) return 0;
  const slope = (world.surfaceAt(b) - world.surfaceAt(a)) / (b - a) / world.waveScale;
  return Math.max(0, slope * Math.sign(dir));
}

/** 오르막에서 낼 수 있는 최고 속도의 비율. 공중에서는 물을 밀지 않으니 1이다. */
export function climbFactor(grade: number): number {
  return Math.max(TUNING.minClimb, 1 / (1 + TUNING.climbDrag * grade));
}

/** 고정 간격 한 번. */
export function stepGame(s: GameState, input: GameInput, world: GameWorld, dt: number = TUNING.dt): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  // 높은 파도의 오르막은 물을 밀고 올라가느라 느리다. 뛰어오르면 저항 없이 넘는다.
  const climb = s.air > 0 ? 1 : climbFactor(uphillGrade(world, s.p, dir));
  const top = dir * (input.dash ? TUNING.dashSpeed : TUNING.speed) * climb;
  const rate = dir !== 0 && Math.sign(dir) === Math.sign(s.v || dir) ? TUNING.accel : TUNING.decel;
  let v = towards(s.v, top, rate * dt);
  let p = s.p + v * dt;
  if (p <= 0) {
    p = 0;
    v = Math.max(0, v);
  }
  if (p >= world.totalUnits) {
    p = world.totalUnits;
    v = Math.min(0, v);
  }

  // 점프: 누른 순간에 예약하고, 물 위에 있으면 바로 뛴다.
  const pressed = input.jump && !s.jumpHeld;
  let buffered = pressed ? TUNING.jumpBuffer : Math.max(0, s.buffered - dt);
  let air = s.air;
  let vAir = s.vAir;
  if (buffered > 0 && air === 0) {
    vAir = jumpVelocity;
    buffered = 0;
    events.push({ kind: 'jump' });
  }
  if (air > 0 || vAir > 0) {
    const g = vAir > 0 && !input.jump ? TUNING.gravity * TUNING.shortHopGravity : TUNING.gravity;
    vAir -= g * dt;
    air += vAir * dt;
    if (air <= 0) {
      air = 0;
      vAir = 0;
      events.push({ kind: 'land' });
    }
  }

  // 병 줍기: 같은 병은 한 번만(다시 지나가도 수를 더하지 않는다).
  let collected = s.collected;
  const feet = world.surfaceAt(p) + air;
  for (const k of world.pickups) {
    if (collected.has(k.bucket) || Math.abs(p - k.progress) > world.pickupReach) continue;
    if (feet - TUNING.pickupRadius <= k.height && feet + world.riderHeight + TUNING.pickupRadius >= k.height) {
      if (collected === s.collected) collected = new Set(collected);
      (collected as Set<number>).add(k.bucket);
      events.push({ kind: 'pickup', bucket: k.bucket, golden: k.golden });
    }
  }

  let finished = s.finished;
  if (!finished && p >= world.totalUnits) {
    finished = true;
    events.push({ kind: 'finish' });
  }

  return {
    state: {
      p,
      v,
      air,
      vAir,
      jumpHeld: input.jump,
      buffered,
      collected,
      elapsed: finished ? s.elapsed : s.elapsed + dt,
      finished,
      bestAir: Math.max(s.bestAir, air),
    },
    events,
  };
}

/**
 * 실제 흐른 시간만큼 고정 간격으로 나눠 진행한다. 남은 자투리는 다음 프레임으로 넘긴다.
 * 탭이 오래 멈췄다 돌아와도 한 번에 0.25초까지만 따라잡는다.
 */
export function advanceGame(
  s: GameState,
  input: GameInput,
  world: GameWorld,
  seconds: number,
  carry = 0,
): { state: GameState; events: GameEvent[]; carry: number } {
  let left = Math.min(0.25, seconds) + carry;
  let state = s;
  const events: GameEvent[] = [];
  while (left >= TUNING.dt) {
    const r = stepGame(state, input, world);
    state = r.state;
    events.push(...r.events);
    left -= TUNING.dt;
  }
  return { state, events, carry: left };
}

/** 움직임 줄이기: 애니메이션 없이 그 자리로 옮긴다. 이동한 곳의 병은 줍지 않는다. */
export function teleport(s: GameState, p: number, world: Pick<GameWorld, 'totalUnits'>): GameState {
  const q = Math.min(world.totalUnits, Math.max(0, p));
  return { ...s, p: q, v: 0, air: 0, vAir: 0, buffered: 0 };
}

/** 움직임 줄이기에서의 점프: 지금 구간의 병을 바로 줍는다. */
export function collectBucket(s: GameState, bucket: number): GameState {
  if (s.collected.has(bucket)) return s;
  return { ...s, collected: new Set([...s.collected, bucket]) };
}

/** 지금까지 다 탄 상태인지(이동 중 도착 판정과 같은 기준). */
export function markFinished(s: GameState, world: Pick<GameWorld, 'totalUnits'>): { state: GameState; finishedNow: boolean } {
  if (s.finished || s.p < world.totalUnits) return { state: s, finishedNow: false };
  return { state: { ...s, finished: true }, finishedNow: true };
}

export interface VoyageResult {
  collected: number;
  total: number;
  /** 가장 높은 파도의 병을 주웠는지. */
  golden: boolean;
  seconds: number;
}

/**
 * 도착 화면의 칭호. 커밋 수가 아니라 “이번 항해”를 평가한다.
 *
 * TODO(사용자): 게임의 “보상 감각”을 정하는 함수다. 기본값은 주운 비율만 본다.
 * 시간(빠르게 완주), 황금 병, 아주 큰 저장소에서의 관대함 등을 어떻게 섞을지 정해 보세요.
 * 반환 문구는 짧은 명사구로(도착 화면 제목 아래에 한 줄로 나온다).
 */
export function voyageRank(r: VoyageResult): string {
  const ratio = r.total === 0 ? 1 : r.collected / r.total;
  if (ratio === 1) return '모든 기록을 건진 파도지기';
  if (r.golden && ratio >= 0.5) return '큰 파도를 넘은 서퍼';
  if (ratio >= 0.5) return '부지런한 서퍼';
  return '가벼운 산책 서퍼';
}

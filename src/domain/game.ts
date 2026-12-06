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
  /** 내리막 가속. 경사에 곱해 최고 속도를 올린다(작은 파도 뒷면 약 1.2배, 큰 파도는 최대 1.5배). */
  downhillBoost: 0.25,
  maxBoost: 1.5,
  /**
   * 최고 속도보다 빠를 때 같은 방향으로 계속 가면 이만큼씩만 줄어든다(진행 단위/초²).
   * 내리막에서 얻은 속도가 다음 파도 앞면까지 이어져, 리듬 있게 타면 오르막이 덜 느리다.
   */
  coastGround: 2.5,
  coastAir: 0.8,
  /** 공중 회전: 이 높이(px) 위에서 점프를 한 번 더 누르면 한 바퀴 돌며 이만큼 더 뜬다. */
  flipMinAir: 40,
  flipApex: 45,
  /** 한 바퀴 도는 시간(초). */
  flipDuration: 0.45,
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
  /** 진행값 p에서 수면 높이(px). 서퍼 발이 닿는 높이다(말린 입술 포함). */
  surfaceAt(p: number): number;
  /**
   * 경사를 재는 매끈한 수면 높이(px). 말린 입술은 그림이라 경사에 넣지 않는다.
   * 없으면 surfaceAt을 쓴다.
   */
  terrainAt?(p: number): number;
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
  /** 이번 공중에서 회전했는지(한 번 뛸 때 한 번). */
  flipped: boolean;
  /** 회전을 시작한 뒤 지난 시간(초). 회전 중이 아니면 -1. */
  flipT: number;
  /** 공중 회전 횟수. */
  flips: number;
  /**
   * 연속 줍기: 파도를 하나도 놓치지 않고 이어 건진 병 수.
   * 시간이 아니라 순서로 정한다(같은 입력이면 같은 결과, 움직임 줄이기에서도 같다).
   */
  combo: number;
  /** 연속의 마지막 병이 pickups에서 몇 번째인지. 없으면 -1. */
  chain: number;
  bestCombo: number;
}

export type GameEvent =
  | { kind: 'pickup'; bucket: number; golden: boolean; combo: number }
  | { kind: 'jump' }
  | { kind: 'flip' }
  | { kind: 'land'; speed: number }
  | { kind: 'finish' };

export const NO_INPUT: GameInput = { left: false, right: false, dash: false, jump: false };

export function newGame(): GameState {
  return {
    p: 0, v: 0, air: 0, vAir: 0, jumpHeld: false, buffered: 0, collected: new Set(), elapsed: 0, finished: false, bestAir: 0,
    flipped: false, flipT: -1, flips: 0, combo: 0, chain: -1, bestCombo: 0,
  };
}

const jumpVelocity = Math.sqrt(2 * TUNING.gravity * TUNING.jumpApex);
const flipVelocity = Math.sqrt(2 * TUNING.gravity * TUNING.flipApex);

function towards(value: number, target: number, amount: number): number {
  return value < target ? Math.min(target, value + amount) : Math.max(target, value - amount);
}

/**
 * 가는 방향의 오르막 경사(가장 큰 파도 높이/진행 단위, 내리막·평지는 0).
 * 화면이 커져 파도가 높아져도 진행 단위도 같은 비율이라 난이도는 그대로다.
 */
export function uphillGrade(world: GameWorld, p: number, dir: number): number {
  return Math.max(0, slopeAlong(world, p, dir));
}

/** 가는 방향의 경사(오르막 +, 내리막 −). */
export function slopeAlong(world: GameWorld, p: number, dir: number): number {
  if (dir === 0 || world.waveScale <= 0) return 0;
  const e = 0.01;
  const a = Math.max(0, p - e);
  const b = Math.min(world.totalUnits, p + e);
  if (b <= a) return 0;
  const height = world.terrainAt ?? world.surfaceAt;
  return ((height(b) - height(a)) / (b - a) / world.waveScale) * Math.sign(dir);
}

/** 오르막에서 낼 수 있는 최고 속도의 비율. 공중에서는 물을 밀지 않으니 1이다. */
export function climbFactor(grade: number): number {
  return Math.max(TUNING.minClimb, 1 / (1 + TUNING.climbDrag * grade));
}

/** 경사(가는 방향 기준)에 따른 최고 속도 비율: 오르막은 느리게, 내리막은 빠르게. */
export function slopeFactor(slope: number): number {
  if (slope >= 0) return climbFactor(slope);
  return Math.min(TUNING.maxBoost, 1 + TUNING.downhillBoost * -slope);
}

/**
 * 병 하나를 건진 뒤의 연속 상태. 바로 앞 파도의 병에 이어 건지면 하나 늘고, 아니면 1부터.
 * pickups는 진행 순서다.
 */
function chainAfter(
  s: Pick<GameState, 'combo' | 'chain' | 'bestCombo'>,
  index: number,
  pickups: readonly Pickup[],
  collected: ReadonlySet<number>,
) {
  const combo = s.combo > 0 && index === nextOpen(pickups, collected, s.chain) ? s.combo + 1 : 1;
  return { combo, chain: index, bestCombo: Math.max(s.bestCombo, combo) };
}

/**
 * 연속을 잇는 다음 병: chain 뒤에서 아직 건지지 않은 첫 병의 순번.
 * 이미 건진 병은 다시 건질 수 없으니 건너뛴다(되돌아가 앞 병을 건진 뒤 앞으로 가도 끊기지 않게).
 */
function nextOpen(pickups: readonly Pickup[], collected: ReadonlySet<number>, chain: number): number {
  let i = chain + 1;
  while (i < pickups.length && collected.has(pickups[i]!.bucket)) i++;
  return i;
}

function missedNext(s: Pick<GameState, 'combo' | 'chain'>, p: number, world: Pick<GameWorld, 'pickups' | 'pickupReach'>, collected: ReadonlySet<number>) {
  const next = world.pickups[nextOpen(world.pickups, collected, s.chain)];
  return s.combo > 0 && next !== undefined && p > next.progress + world.pickupReach;
}

/** 고정 간격 한 번. */
export function stepGame(s: GameState, input: GameInput, world: GameWorld, dt: number = TUNING.dt): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  // 높은 파도의 오르막은 물을 밀고 올라가느라 느리고, 내리막은 빨라진다. 공중에서는 그대로다.
  const grounded = s.air === 0 && s.vAir <= 0;
  const along = grounded ? slopeAlong(world, s.p, dir) : 0;
  const slope = slopeFactor(along);
  const top = dir * (input.dash ? TUNING.dashSpeed : TUNING.speed) * slope;
  const same = dir !== 0 && Math.sign(dir) === Math.sign(s.v || dir);
  // 최고 속도보다 빠르게 같은 방향으로 가는 중이면 천천히만 잃는다(내리막에서 얻은 속도를 이어 간다).
  // 오르막에서는 물을 밀고 올라가느라 이어 온 속도도 평소대로 잃는다.
  const coasting = same && Math.abs(s.v) > Math.abs(top) && along <= 0;
  const rate = coasting ? (grounded ? TUNING.coastGround : TUNING.coastAir) : same ? TUNING.accel : TUNING.decel;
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
  // 충분히 높이 떠 있을 때 누르면 예약 대신 공중 회전(한 번 뛸 때 한 번).
  const pressed = input.jump && !s.jumpHeld;
  let air = s.air;
  let vAir = s.vAir;
  let flipped = s.flipped;
  let flipT = s.flipT >= 0 ? s.flipT + dt : -1;
  if (flipT > TUNING.flipDuration) flipT = -1;
  let flips = s.flips;
  const flipNow = pressed && air > TUNING.flipMinAir && !flipped;
  let buffered = pressed && !flipNow ? TUNING.jumpBuffer : Math.max(0, s.buffered - dt);
  if (flipNow) {
    vAir = Math.max(vAir, flipVelocity);
    flipped = true;
    flipT = 0;
    flips += 1;
    events.push({ kind: 'flip' });
  }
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
      events.push({ kind: 'land', speed: -vAir });
      air = 0;
      vAir = 0;
      flipped = false;
      flipT = -1;
    }
  }

  // 병 줍기: 같은 병은 한 번만(다시 지나가도 수를 더하지 않는다).
  let collected = s.collected;
  let chain = { combo: s.combo, chain: s.chain, bestCombo: s.bestCombo };
  const feet = world.surfaceAt(p) + air;
  world.pickups.forEach((k, index) => {
    if (collected.has(k.bucket) || Math.abs(p - k.progress) > world.pickupReach) return;
    if (feet - TUNING.pickupRadius <= k.height && feet + world.riderHeight + TUNING.pickupRadius >= k.height) {
      chain = chainAfter(chain, index, world.pickups, collected);
      if (collected === s.collected) collected = new Set(collected);
      (collected as Set<number>).add(k.bucket);
      events.push({ kind: 'pickup', bucket: k.bucket, golden: k.golden, combo: chain.combo });
    }
  });
  // 다음 병을 건지지 못하고 지나치면 연속이 끊긴다.
  if (missedNext(chain, p, world, collected)) chain = { ...chain, combo: 0 };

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
      flipped,
      flipT,
      flips,
      ...chain,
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
  return { ...s, p: q, v: 0, air: 0, vAir: 0, buffered: 0, flipped: false, flipT: -1 };
}

/** 직접 이동(이전/다음·연도·봉우리): 건너뛰었으니 연속은 끊긴다. */
export function breakChain(s: GameState): GameState {
  return s.combo === 0 && s.chain === -1 ? s : { ...s, combo: 0, chain: -1 };
}

/** 움직임 줄이기에서의 점프: 지금 구간의 병을 바로 줍는다. 연속 규칙은 달릴 때와 같다. */
export function collectBucket(s: GameState, bucket: number, pickups: readonly Pickup[] = []): { state: GameState; combo: number } {
  if (s.collected.has(bucket)) return { state: s, combo: s.combo };
  const index = pickups.findIndex((k) => k.bucket === bucket);
  const chain = index >= 0 ? chainAfter(s, index, pickups, s.collected) : { combo: s.combo, chain: s.chain, bestCombo: s.bestCombo };
  return { state: { ...s, collected: new Set([...s.collected, bucket]), ...chain }, combo: chain.combo };
}

/** 움직임 줄이기에서 한 칸 옮긴 뒤: 지나친 병이 있으면 연속이 끊긴다. */
export function checkMissed(s: GameState, world: Pick<GameWorld, 'pickups' | 'pickupReach'>): GameState {
  return missedNext(s, s.p, world, s.collected) ? { ...s, combo: 0 } : s;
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
  /** 가장 길게 이어 건진 병 수. */
  bestCombo: number;
  /** 공중 회전 횟수. */
  flips: number;
}

/**
 * 도착 화면의 칭호. 커밋 수가 아니라 “이번 항해”를 평가한다.
 *
 * - 모두 건졌으면 가장 높은 칭호. 그중에서도 처음부터 끝까지 한 번도 끊기지 않았으면 따로 부른다.
 * - 길게 이어 건진 흐름(연속)은 비율과 따로 칭찬한다. 저장소가 클수록 다 건지기 어렵기 때문에
 *   “전체의 1/3 이상 또는 8개 이상 연속”이면 흐름을 탄 것으로 본다.
 * - 공중 회전은 보너스 말머리로만 붙인다(건진 수를 대신하지 않는다).
 * - 시간은 멈춰 있으면 늘지 않아 평가에 넣지 않는다.
 * 반환 문구는 짧은 명사구다(도착 화면 제목 아래 한 줄).
 */
export function voyageRank(r: VoyageResult): string {
  const ratio = r.total === 0 ? 1 : r.collected / r.total;
  const flowing = r.bestCombo >= Math.min(8, Math.max(3, Math.ceil(r.total / 3)));
  const style = r.flips >= 10 ? '공중을 즐긴 ' : '';
  if (ratio === 1) return r.total > 1 && r.bestCombo === r.total ? '한 번도 놓치지 않은 파도지기' : '모든 기록을 건진 파도지기';
  if (r.golden && flowing) return `${style}큰 파도를 타고 흐른 서퍼`;
  if (r.golden && ratio >= 0.5) return `${style}큰 파도를 넘은 서퍼`;
  if (flowing) return `${style}흐름을 탄 서퍼`;
  if (ratio >= 0.5) return `${style}부지런한 서퍼`;
  return `${style}가벼운 산책 서퍼`;
}

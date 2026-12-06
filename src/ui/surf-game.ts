/**
 * 파도 타기 조작: 키보드·터치 입력을 모으고, 움직이는 동안에만 프레임을 돌린다.
 * 규칙은 domain/game.ts에 있고, 여기는 입력과 시간만 다룬다.
 */
import { advanceGame, breakChain, checkMissed, collectBucket, markFinished, newGame, NO_INPUT, teleport, type GameEvent, type GameInput, type GameState, type GameWorld } from '../domain/game';
import type { Traversal } from '../domain/traverse';

export interface GameHost {
  /** 키보드를 받을 무대. 이 안에 포커스가 있거나, 화면에 충분히 보일 때만 키를 가로챈다. */
  stage: HTMLElement;
  traversal: Traversal;
  world(): GameWorld | null;
  reducedMotion(): boolean;
  onChange(state: GameState, events: GameEvent[]): void;
}

export interface GameController {
  readonly state: GameState;
  /** 직접 이동(이전/다음·연도·봉우리·시간 막대). 병은 줍지 않는다. */
  jumpTo(progress: number): void;
  reset(): void;
  /** 터치 버튼 하나를 누르고 떼는 동안 입력으로 묶는다. */
  bindHold(button: HTMLElement, key: keyof GameInput): void;
  dispose(): void;
}

const KEYS: Record<string, keyof GameInput> = {
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowLeft: 'left',
  KeyA: 'left',
  Space: 'jump',
  ArrowUp: 'jump',
  KeyW: 'jump',
  KeyX: 'jump',
};

/** 터치 이동 버튼 두 번 누르기 간격(ms). */
const DOUBLE_TAP_MS = 300;

const dialogOpen = () => document.querySelector('dialog[open]') !== null;

export function createGameController(host: GameHost): GameController {
  let state = newGame();
  const input: GameInput = { ...NO_INPUT };
  let frame = 0;
  let last = 0;
  let carry = 0;

  const emit = (events: GameEvent[]) => host.onChange(state, events);

  function stageActive(target: EventTarget | null): boolean {
    if (dialogOpen()) return false;
    const el = target instanceof HTMLElement ? target : null;
    if (el && !host.stage.contains(el) && el !== document.body && el !== document.documentElement) return false;
    // 무대가 화면의 대부분을 차지할 때만(결말을 읽는 중이면 포커스가 무대에 남아 있어도 스크롤 키를 빼앗지 않는다).
    const box = host.stage.getBoundingClientRect();
    const visible = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
    return visible >= Math.min(box.height, innerHeight) * 0.6;
  }

  function release() {
    Object.assign(input, NO_INPUT);
  }

  function tick(now: number) {
    frame = 0;
    if (document.hidden || dialogOpen()) {
      // 목록을 보거나 탭을 떠나면 멈춘다. 돌아와도 누르고 있던 키로 저절로 달리지 않는다.
      release();
      state = { ...state, v: 0 };
    }
    const world = host.world();
    if (!world) return;
    const seconds = last ? (now - last) / 1000 : 0;
    last = now;
    const r = advanceGame(state, input, world, seconds, carry);
    state = r.state;
    carry = r.carry;
    emit(r.events);
    const awake = input.left || input.right || input.jump || state.v !== 0 || state.air > 0;
    if (awake) frame = requestAnimationFrame(tick);
    else last = 0;
  }

  function wake() {
    if (!frame) {
      last = 0;
      carry = 0;
      frame = requestAnimationFrame(tick);
    }
  }

  /** 움직임 줄이기: 누를 때마다 한 칸(파도 하나·빈 묶음 하나)씩, 점프는 그 자리 병 줍기. */
  function discrete(key: keyof GameInput) {
    const world = host.world();
    if (!world) return;
    const total = host.traversal.totalUnits;
    const k = Math.min(total - 1, Math.floor(state.p));
    const events: GameEvent[] = [];
    if (key === 'right') state = checkMissed(teleport(state, k + 1 < total ? k + 1.5 : total, world), world);
    else if (key === 'left') state = teleport(state, state.p > k + 0.5 + 1e-6 ? k + 0.5 : Math.max(0.5, k - 0.5), world);
    else if (key === 'jump') {
      const seg = host.traversal.stateAt(state.p).segment;
      const pickup = world.pickups.find((p) => p.bucket === seg.fromBucket);
      if (seg.kind === 'wave' && pickup && !state.collected.has(pickup.bucket)) {
        const got = collectBucket(state, pickup.bucket, world.pickups);
        state = got.state;
        events.push({ kind: 'pickup', bucket: pickup.bucket, golden: pickup.golden, combo: got.combo });
      }
    }
    const done = markFinished(state, world);
    state = done.state;
    if (done.finishedNow) events.push({ kind: 'finish' });
    emit(events);
  }

  const onKeyDown = (e: KeyboardEvent) => {
    // 달리는 중에 Shift를 눌러도 바로 빨라진다.
    if (e.key === 'Shift') input.dash = true;
    const key = KEYS[e.code];
    if (!key || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest('input, textarea, select, [contenteditable]')) return;
    // 버튼에 포커스가 있으면 Space는 그 버튼을 누르는 키다.
    if (key === 'jump' && e.code === 'Space' && t?.closest('button')) return;
    if (!stageActive(t)) return;
    e.preventDefault();
    if (host.reducedMotion()) {
      discrete(key);
      return;
    }
    input[key] = true;
    input.dash = e.shiftKey;
    wake();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const key = KEYS[e.code];
    if (e.key === 'Shift') input.dash = false;
    if (!key) return;
    input[key] = false;
  };
  const onBlur = () => release();

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  const unbind: Array<() => void> = [];

  return {
    get state() {
      return state;
    },
    jumpTo(progress) {
      const world = host.world();
      if (!world) return;
      state = breakChain(teleport(state, progress, world));
      const done = markFinished(state, world);
      state = done.state;
      emit(done.finishedNow ? [{ kind: 'finish' }] : []);
    },
    reset() {
      release();
      state = newGame();
      emit([]);
    },
    bindHold(button, key) {
      // 이동 버튼을 빠르게 두 번 누르고 있으면 빠르게 달린다(키보드의 Shift).
      let lastDown = -Infinity;
      let dashing = false;
      const down = (e: PointerEvent) => {
        e.preventDefault();
        if (host.reducedMotion()) {
          discrete(key);
          return;
        }
        const now = performance.now();
        dashing = (key === 'left' || key === 'right') && now - lastDown < DOUBLE_TAP_MS;
        lastDown = now;
        if (dashing) input.dash = true;
        try {
          button.setPointerCapture(e.pointerId);
        } catch {
          // 손가락이 이미 떨어졌으면 잡을 포인터가 없다. 떼기 이벤트로 풀린다.
        }
        button.classList.add('held');
        input[key] = true;
        wake();
      };
      const up = () => {
        button.classList.remove('held');
        input[key] = false;
        if (dashing) input.dash = false;
        dashing = false;
      };
      button.addEventListener('pointerdown', down);
      button.addEventListener('pointerup', up);
      button.addEventListener('pointercancel', up);
      button.addEventListener('lostpointercapture', up);
      // 길게 누를 때 뜨는 메뉴·확대를 막는다.
      const menu = (e: Event) => e.preventDefault();
      button.addEventListener('contextmenu', menu);
      unbind.push(() => {
        button.removeEventListener('pointerdown', down);
        button.removeEventListener('pointerup', up);
        button.removeEventListener('pointercancel', up);
        button.removeEventListener('lostpointercapture', up);
        button.removeEventListener('contextmenu', menu);
      });
    },
    dispose() {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      unbind.forEach((f) => f());
    },
  };
}

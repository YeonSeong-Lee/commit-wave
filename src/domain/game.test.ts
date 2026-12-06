import { describe, expect, it } from 'vitest';
import { voyageRank, advanceGame, breakChain, checkMissed, climbFactor, collectBucket, newGame, NO_INPUT, stepGame, teleport, TUNING, type GameInput, type GameState, type GameWorld } from './game';

const world = (over: Partial<GameWorld> = {}): GameWorld => ({
  totalUnits: 5,
  pickups: [{ bucket: 1, progress: 1.5, height: 100 + TUNING.pickupLift, golden: true }],
  surfaceAt: () => 100,
  riderHeight: 46,
  waveScale: 100,
  pickupReach: 0.08,
  ...over,
});

function run(s: GameState, input: GameInput, w: GameWorld, seconds: number) {
  const events = [];
  let state = s;
  for (let t = 0; t < seconds; t += TUNING.dt) {
    const r = stepGame(state, input, w);
    state = r.state;
    events.push(...r.events);
  }
  return { state, events };
}

describe('게임 규칙', () => {
  it('오른쪽을 누르면 가속해 최고 속도에 닿고, 떼면 멈춘다', () => {
    const w = world();
    const go = run(newGame(), { ...NO_INPUT, right: true }, w, 1);
    expect(go.state.v).toBeCloseTo(TUNING.speed);
    const stop = run(go.state, NO_INPUT, w, 1);
    expect(stop.state.v).toBe(0);
    expect(stop.state.p).toBeGreaterThan(go.state.p);
  });

  it('처음과 끝을 넘지 않고, 끝에 닿으면 한 번만 도착한다', () => {
    const w = world();
    const back = run(newGame(), { ...NO_INPUT, left: true }, w, 0.5);
    expect(back.state.p).toBe(0);
    const all = run(newGame(), { ...NO_INPUT, right: true, dash: true }, w, 4);
    expect(all.state.p).toBe(w.totalUnits);
    expect(all.events.filter((e) => e.kind === 'finish')).toHaveLength(1);
    // 도착 뒤에는 시간이 멈춘다.
    const after = run(all.state, NO_INPUT, w, 1);
    expect(after.state.elapsed).toBe(all.state.elapsed);
  });

  it('점프는 누른 순간에만 뛰고, 길게 누를수록 높다', () => {
    const w = world({ pickups: [] });
    const press = run(newGame(), { ...NO_INPUT, jump: true }, w, 0.03);
    const tap = run(press.state, NO_INPUT, w, 1);
    const hold = run(newGame(), { ...NO_INPUT, jump: true }, w, 1);
    expect([...press.events, ...tap.events].filter((e) => e.kind === 'jump')).toHaveLength(1);
    // 계속 누르고 있어도 착수 뒤 다시 뛰지 않는다.
    expect(hold.events.filter((e) => e.kind === 'jump')).toHaveLength(1);
    expect(hold.state.bestAir).toBeGreaterThan(TUNING.jumpApex * 0.95);
    expect(tap.state.bestAir).toBeLessThan(hold.state.bestAir * 0.6);
    expect(tap.state.air).toBe(0);
  });

  it('착수 직전에 누른 점프는 착수하자마자 뛴다', () => {
    const w = world({ pickups: [] });
    let s = run(newGame(), { ...NO_INPUT, jump: true }, w, 0.05).state;
    // 떨어지는 중: 떼었다가 착수 직전에 다시 누른다.
    while (s.air > 6 || s.vAir > 0) s = stepGame(s, NO_INPUT, w).state;
    const r = run(s, { ...NO_INPUT, jump: true }, w, 0.1);
    expect(r.events.map((e) => e.kind)).toEqual(['land', 'jump']);
  });

  it('병은 뛰어올라야 줍고, 같은 병은 다시 세지 않는다', () => {
    const w = world();
    const flat = run(newGame(), { ...NO_INPUT, right: true }, w, 2);
    expect(flat.state.collected.size).toBe(0);

    // 병 바로 앞에서 끝까지 뛴다.
    let s = teleport(newGame(), 1.5, w);
    const up = run(s, { ...NO_INPUT, jump: true }, w, 0.6);
    expect(up.events.filter((e) => e.kind === 'pickup')).toEqual([{ kind: 'pickup', bucket: 1, golden: true, combo: 1 }]);
    s = teleport(up.state, 1.5, w);
    const again = run(s, { ...NO_INPUT, jump: true }, w, 0.6);
    expect(again.events.some((e) => e.kind === 'pickup')).toBe(false);
    expect(again.state.collected.size).toBe(1);
  });

  it('프레임 간격이 달라도 같은 시간이면 같은 위치다', () => {
    const w = world();
    const input = { ...NO_INPUT, right: true };
    let a = { state: newGame(), carry: 0 };
    for (let i = 0; i < 60; i++) a = advanceGame(a.state, input, w, 1 / 60, a.carry);
    let b = { state: newGame(), carry: 0 };
    for (let i = 0; i < 144; i++) b = advanceGame(b.state, input, w, 1 / 144, b.carry);
    expect(Math.abs(a.state.p - b.state.p)).toBeLessThan(TUNING.speed * TUNING.dt * 1.01);
  });

  it('높은 파도의 오르막은 느리고, 낮은 파도는 조금만, 공중은 그대로다', () => {
    // 1..2 구간이 오르막(경사 h/진행 단위), 나머지는 평지.
    const ramp = (h: number) => world({ pickups: [], surfaceAt: (p) => Math.min(1, Math.max(0, p - 1)) * h });
    const climbOn = (w: GameWorld) => {
      const s = { ...teleport(newGame(), 1.2, w), v: TUNING.speed };
      return run(s, { ...NO_INPUT, right: true }, w, 0.4).state.p - 1.2;
    };
    const flat = climbOn(ramp(0));
    const small = climbOn(ramp(30));
    const big = climbOn(ramp(250));
    expect(small).toBeLessThan(flat);
    expect(small).toBeGreaterThan(flat * 0.85);
    expect(big).toBeLessThan(flat * 0.6);
    // 아무리 가팔라도 멈추지 않는다.
    expect(climbFactor(1000)).toBe(TUNING.minClimb);

    const w = ramp(250);

    // 공중에서는 저항이 없다.
    const air = run({ ...teleport(newGame(), 1.2, w), v: TUNING.speed, air: 80, vAir: 600 }, { ...NO_INPUT, right: true, jump: true }, w, 0.1);
    expect(air.state.p - 1.2).toBeCloseTo(TUNING.speed * 0.1, 1);
  });

  it('내리막은 빨라지고, 그 속도는 평지에서 바로 사라지지 않는다', () => {
    const ramp = world({ pickups: [], surfaceAt: (p) => Math.min(1, Math.max(0, p - 1)) * 250 });
    // 오르막 1..2를 왼쪽으로 내려간다.
    const down = run({ ...teleport(newGame(), 1.9, ramp), v: -TUNING.speed }, { ...NO_INPUT, left: true }, ramp, 0.4).state;
    expect(-down.v).toBeGreaterThan(TUNING.speed * 1.2);
    expect(-down.v).toBeLessThanOrEqual(TUNING.speed * TUNING.maxBoost + 1e-9);
    // 평지(p<1)로 나와도 같은 방향으로 계속 가면 한동안 빠르다.
    const flat = run(down, { ...NO_INPUT, left: true }, ramp, 0.1).state;
    expect(-flat.v).toBeGreaterThan(TUNING.speed * 1.1);
    // 키를 떼면 평소처럼 멈춘다.
    expect(run(flat, NO_INPUT, ramp, 1).state.v).toBe(0);
  });

  it('공중 회전은 충분히 높을 때 한 번만, 낮을 때 누르면 착수 점프 예약이다', () => {
    const w = world({ pickups: [] });
    let s = run(newGame(), { ...NO_INPUT, jump: true }, w, 0.2).state;
    expect(s.air).toBeGreaterThan(TUNING.flipMinAir);
    s = run(s, NO_INPUT, w, 0.02).state;
    const flip = run(s, { ...NO_INPUT, jump: true }, w, 0.05);
    expect(flip.events.map((e) => e.kind)).toEqual(['flip']);
    expect(flip.state.flips).toBe(1);
    // 같은 공중에서 다시 눌러도 두 번째 회전은 없다.
    const again = run(run(flip.state, NO_INPUT, w, 0.02).state, { ...NO_INPUT, jump: true }, w, 0.05);
    expect(again.events.some((e) => e.kind === 'flip')).toBe(false);
    // 회전으로 더 높이 뜬다.
    const plain = run(newGame(), { ...NO_INPUT, jump: true }, w, 1.2).state.bestAir;
    const withFlip = run(flip.state, { ...NO_INPUT, jump: true }, w, 1.2);
    expect(withFlip.state.bestAir).toBeGreaterThan(plain + TUNING.flipApex * 0.5);
    // 착수하면 다시 회전할 수 있다.
    expect(withFlip.state.flipped).toBe(false);
    expect(withFlip.events.some((e) => e.kind === 'land')).toBe(true);
  });

  it('연속 줍기: 다음 파도의 병을 이어 건지면 늘고, 지나치거나 건너뛰면 끊긴다', () => {
    const pickups = [0, 1, 2, 3].map((b) => ({ bucket: b, progress: b + 0.5, height: 100 + TUNING.pickupLift, golden: false }));
    const w = world({ pickups, totalUnits: 5 });
    const grab = (s: GameState, k: number) => {
      const at = run(teleport(s, k + 0.5, w), NO_INPUT, w, 0.02).state;
      return run(at, { ...NO_INPUT, jump: true }, w, 0.6);
    };
    let r = grab(newGame(), 0);
    expect(r.events.find((e) => e.kind === 'pickup')).toMatchObject({ combo: 1 });
    r = grab(r.state, 1);
    expect(r.events.find((e) => e.kind === 'pickup')).toMatchObject({ combo: 2 });
    expect(r.state.bestCombo).toBe(2);
    // 2번을 건너뛰고 3번: 1부터 다시.
    r = grab(r.state, 3);
    expect(r.events.find((e) => e.kind === 'pickup')).toMatchObject({ combo: 1 });
    expect(r.state.bestCombo).toBe(2);

    // 다음 병을 건지지 않고 지나치면 바로 0.
    let s = grab(newGame(), 0).state;
    s = run(teleport(s, 1.2, w), { ...NO_INPUT, right: true }, w, 0.5).state;
    expect(s.combo).toBe(0);
    // 직접 이동도 끊는다.
    expect(breakChain(grab(newGame(), 0).state).combo).toBe(0);
  });

  it('이미 건진 병은 연속을 끊지 않고 건너뛴다(되돌아가 앞 병을 건진 뒤)', () => {
    const pickups = [0, 1, 2, 3].map((b) => ({ bucket: b, progress: b + 0.5, height: 100 + TUNING.pickupLift, golden: false }));
    const w = world({ pickups, totalUnits: 5 });
    const grab = (s: GameState, k: number) => run(run(teleport(s, k + 0.5, w), NO_INPUT, w, 0.02).state, { ...NO_INPUT, jump: true }, w, 0.6);
    // 2번 → 되돌아가 1번 → 앞으로 달려 2번(이미 건짐)을 지나 3번.
    let r = grab(newGame(), 2);
    r = grab(r.state, 1);
    expect(r.state.combo).toBe(1);
    const passed = run(teleport(r.state, 1.6, w), { ...NO_INPUT, right: true }, w, 1.0).state;
    expect(passed.p).toBeGreaterThan(2.5 + w.pickupReach);
    expect(passed.combo).toBe(1); // 2번은 이미 건졌으니 지나쳐도 끊기지 않는다.
    r = grab(passed, 3);
    expect(r.events.find((e) => e.kind === 'pickup')).toMatchObject({ combo: 2 });
    // 움직임 줄이기에서도 같다.
    let s = collectBucket(newGame(), 2, pickups).state;
    s = collectBucket(s, 1, pickups).state;
    s = checkMissed(teleport(s, 3.0, w), w);
    expect(s.combo).toBe(1);
    expect(collectBucket(s, 3, pickups).combo).toBe(2);
  });

  it('움직임 줄이기의 줍기도 같은 연속 규칙이다', () => {
    const pickups = [0, 1, 2].map((b) => ({ bucket: b, progress: b + 0.5, height: 200, golden: false }));
    const w = world({ pickups });
    let s = collectBucket(newGame(), 0, pickups).state;
    const second = collectBucket(teleport(s, 1.5, w), 1, pickups);
    expect(second.combo).toBe(2);
    // 2번을 줍지 않고 한 칸 더 가면 끊긴다.
    s = checkMissed(teleport(second.state, 3.5, w), w);
    expect(s.combo).toBe(0);
    expect(s.bestCombo).toBe(2);
  });

  it('도착 칭호는 건진 비율·황금 병·연속·회전으로 정하고, 커밋 수는 보지 않는다', () => {
    const base = { total: 16, golden: false, seconds: 30, bestCombo: 0, flips: 0 };
    expect(voyageRank({ ...base, collected: 16, bestCombo: 16 })).toBe('한 번도 놓치지 않은 파도지기');
    expect(voyageRank({ ...base, collected: 16, bestCombo: 9 })).toBe('모든 기록을 건진 파도지기');
    expect(voyageRank({ ...base, collected: 12, golden: true, bestCombo: 6 })).toBe('큰 파도를 타고 흐른 서퍼');
    expect(voyageRank({ ...base, collected: 9, golden: true, bestCombo: 2 })).toBe('큰 파도를 넘은 서퍼');
    expect(voyageRank({ ...base, collected: 6, bestCombo: 6, flips: 12 })).toBe('공중을 즐긴 흐름을 탄 서퍼');
    expect(voyageRank({ ...base, collected: 2 })).toBe('가벼운 산책 서퍼');
    // 아주 큰 저장소: 연속 8개면 흐름을 탄 것으로 본다.
    expect(voyageRank({ ...base, total: 400, collected: 30, bestCombo: 8 })).toBe('흐름을 탄 서퍼');
  });
});

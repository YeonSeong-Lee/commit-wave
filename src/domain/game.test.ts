import { describe, expect, it } from 'vitest';
import { advanceGame, climbFactor, newGame, NO_INPUT, stepGame, teleport, TUNING, type GameInput, type GameState, type GameWorld } from './game';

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
    expect(up.events.filter((e) => e.kind === 'pickup')).toEqual([{ kind: 'pickup', bucket: 1, golden: true }]);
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

  it('높은 파도의 오르막은 느리고, 낮은 파도·내리막·공중은 그대로다', () => {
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

    // 같은 비탈을 내려갈 때는 느려지지 않는다.
    const w = ramp(250);
    const down = run({ ...teleport(newGame(), 1.8, w), v: -TUNING.speed }, { ...NO_INPUT, left: true }, w, 0.4).state.p;
    expect(1.8 - down).toBeCloseTo(flat, 5);

    // 공중에서는 저항이 없다.
    const air = run({ ...teleport(newGame(), 1.2, w), v: TUNING.speed, air: 80, vAir: 600 }, { ...NO_INPUT, right: true, jump: true }, w, 0.1);
    expect(air.state.p - 1.2).toBeCloseTo(TUNING.speed * 0.1, 1);
  });
});

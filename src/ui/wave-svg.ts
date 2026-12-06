import { WAVE_V1 } from '../domain/retrospective';
import { overviewColumns, sampleSurface, surfaceHeight } from '../domain/surface';
import { s } from './dom';
import { breakingFoam, coast, lighthouse, messageBottle, summerCloud, surfer } from './surf-art';
import type { Ready } from './format';

const f = WAVE_V1.minDisplayRatio;
/** f에 해당하는 높이가 8 CSS px 이상이 되게 하는 최소 최대 높이(PRD §5.2-8). */
export const MIN_MAX_HEIGHT = Math.ceil(8 / f);

export interface WaveGeometry {
  bucketWidth: number;
  maxHeight: number;
  seaLevel: number;
  width: number;
  height: number;
}

export function geometryFor(stageWidth: number, stageHeight: number): WaveGeometry {
  const maxHeight = Math.max(MIN_MAX_HEIGHT, Math.round(stageHeight * 0.58));
  const bucketWidth = Math.round(Math.max(140, Math.min(420, stageWidth / 3), maxHeight * 1.5));
  const seaLevel = Math.round(stageHeight * 0.8);
  return { bucketWidth, maxHeight, seaLevel, width: stageWidth, height: stageHeight };
}

// From the crest to the trough, in fractions of the half-bucket width and drop.
// The lip doubles back in x, leaving open sky between the lip and the barrel.
const barrel = [
  [0, 0, .23, 0, .48, .09, .44, .34],
  [.44, .34, .43, .40, .39, .44, .35, .43],
  [.35, .43, .42, .24, .23, .16, .14, .28],
  [.14, .28, -.04, .49, .12, .78, .42, .90],
  [.42, .90, .62, .98, .82, 1, 1, 1],
] as const;

function frameOfBreaker(display: number[], index: number, g: WaveGeometry) {
  const peak = display[index]! * g.maxHeight;
  const drop = peak - surfaceHeight(display, index + 1, f) * g.maxHeight;
  return { x: (index + .5) * g.bucketWidth, y: g.seaLevel - peak, span: g.bucketWidth / 2, drop };
}

function surfPoint(display: number[], u: number, g: WaveGeometry) {
  const index = Math.floor(u);
  const phase = u - index;
  if (phase <= .5 || index < 0 || index >= display.length || display[index] === 0) {
    return { x: u * g.bucketWidth, y: g.seaLevel - surfaceHeight(display, u, f) * g.maxHeight };
  }
  const frame = frameOfBreaker(display, index, g);
  // Short waves stay ripples. Taller waves pitch further out over the trough.
  const strength = Math.min(1, frame.drop / 70);
  const progress = (phase - .5) * 2 * barrel.length;
  const segment = Math.min(barrel.length - 1, Math.floor(progress));
  const t = progress - segment, a = 1 - t;
  const [x0,y0,x1,y1,x2,y2,x3,y3] = barrel[segment]!;
  const cubic = (p0: number, p1: number, p2: number, p3: number) =>
    a ** 3 * p0 + 3 * a * a * t * p1 + 3 * a * t * t * p2 + t ** 3 * p3;
  const x = cubic(x0,x1,x2,x3) * strength + (phase - .5) * 2 * (1 - strength);
  return { x: frame.x + x * frame.span, y: frame.y + cubic(y0,y1,y2,y3) * frame.drop };
}

function crestPath(display: number[], g: WaveGeometry, samplesPerBucket: number): string {
  let d = `M${-g.width},${g.seaLevel}`;
  for (let i = 0; i <= display.length * samplesPerBucket; i++) {
    const p = surfPoint(display, i / samplesPerBucket, g);
    d += ` L${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }
  return `${d} L${display.length * g.bucketWidth + g.width},${g.seaLevel}`;
}

export interface SurfLayer {
  svg: SVGSVGElement;
  /** 축 좌표 u를 기준선 x에 놓는다. air는 수면에서 뛰어오른 높이(px), spin은 공중 회전 진행(0–1). */
  moveTo(u: number, air?: number, spin?: number): void;
  /** 경사를 재는 매끈한 수면 높이(말린 입술 제외, 해수면 기준 px). */
  terrainAt(u: number): number;
  /** 서퍼 발밑에 물보라를 튀긴다. strength는 0–1. */
  splash(strength: number): void;
  /** 축 좌표 u에서 서퍼 발이 닿는 수면 높이(해수면 기준 px). */
  heightAt(u: number): number;
  /** 주운 병을 표시한다. burst면 빛이 퍼지는 효과를 함께 낸다(golden은 더 크게). */
  setCollected(bucket: number, burst?: 'plain' | 'golden'): void;
  /** 지금 화면에서 해수면의 y(px). 카메라가 내려가면 같이 내려간다. */
  waterline(): number;
}

export interface SurfExtras {
  /** 구간 중앙 위에 띄울 기록 병. height는 해수면 기준 px. */
  pickups?: ReadonlyArray<{ bucket: number; height: number; golden: boolean }>;
  /** 축 끝에 도착점(등대)을 둔다. */
  goal?: boolean;
}

/** 서핑 화면의 수면. 한 번 그리고 transform으로만 움직인다. */
export function createSurfLayer(r: Ready, g: WaveGeometry, referenceX: number, extras: SurfExtras = {}): SurfLayer {
  const display = r.buckets.map((b) => b.display);
  const world = s('g', { class: 'world' });
  const crest = crestPath(display, g, 80);
  const bottomRight = display.length * g.bucketWidth + g.width;
  const water = crest + ` L${bottomRight},${g.height} H${-g.width} Z`;
  const horizon = Math.round(g.seaLevel * .8);
  const distant = coast(g.width, horizon, false);
  const headland = coast(g.width, horizon + 8, true);
  const defs = s('defs', {},
    s('linearGradient', { id: 'water-depth', x1: 0, x2: 0, y1: 0, y2: 1 },
      s('stop', { offset: 0, 'stop-color': '#43afb2' }),
      s('stop', { offset: '.55', 'stop-color': '#247b93' }),
      s('stop', { offset: 1, 'stop-color': '#164d70' })),
    s('clipPath', { id: 'water-mask' }, s('path', { d: water })),
  );
  const inside = s('g', { 'clip-path': 'url(#water-mask)' });
  // Hard shadow bands lean along the face of the wave, as on a painted cel.
  inside.append(
    s('path', { d: water, transform: 'translate(11,13)', fill: '#298e9e' }),
    s('path', { d: water, transform: 'translate(26,38)', fill: '#236d88' }),
    s('path', { d: water, transform: 'translate(39,66)', fill: 'url(#water-depth)' }),
  );
  const spray = s('g', { class: 'breaking-spray', fill: '#fff8e3' });
  const droplets = new Map<number, SVGGElement>();
  for (const bucket of r.buckets) {
    const { x, y, span, drop } = frameOfBreaker(display, bucket.index, g);
    if (drop < 70) continue;
    const transform = `translate(${x},${y}) scale(${span / 100},${drop / 100})`;
    inside.append(s('g', { transform }, breakingFoam()));
    const falling = s('g', {},
      s('path', { class: 'lip-drip', d: 'M42 41q5-3 7-10 3 7-5 13Zm-5 5q2-2 3-1 2 4-2 6-2-1-1-5Zm5 9q1-3 2-2 2 2 0 5-2 1-2-3Z' }),
    );
    droplets.set(bucket.index, falling);
    spray.append(s('g', { transform }, falling));
  }
  const sea = s('g', { class: 'idle-swell' });
  sea.append(s('path', { fill: '#6ec9b7', d: water }), inside, s('path', { class: 'crest', d: crest }), spray);

  world.append(sea);

  if (extras.goal) {
    const x = display.length * g.bucketWidth + Math.min(140, g.width * .3);
    world.append(s('g', { transform: `translate(${x},${g.seaLevel - 6})` }, lighthouse()));
  }
  const bottles = new Map<number, SVGGElement>();
  const bottleHeight = new Map((extras.pickups ?? []).map((k) => [k.bucket, k.height]));
  for (const k of extras.pickups ?? []) {
    const art = s('g', { class: 'pickup' }, messageBottle(k.golden));
    const holder = s('g', { transform: `translate(${(k.bucket + .5) * g.bucketWidth},${g.seaLevel - k.height})` }, art);
    bottles.set(k.bucket, art);
    world.append(holder);
  }

  // 연도 표식만 남긴다. 기간과 수는 화면 위의 숫자가 알려 준다.
  for (const ym of r.years) {
    const x = Math.max(0, ym.axisPosition) * g.bucketWidth;
    world.append(
      s('line', { class: 'year-line', x1: x, x2: x, y1: 28, y2: g.seaLevel }),
      s('text', { class: 'year-label', x: x + 6, y: 46 }, String(ym.year)),
    );
  }

  // Narrow, broken highlights in the distance, broader ones close to the viewer.
  // All positions are below the still-water line, including across empty weeks.
  const glints = s('g', { class: 'water-reflections', fill: '#c0e9da', opacity: .5 });
  for (let row = 0; row < 4; row++) {
    const group = s('g', { class: 'glint-row', style: `--delay:${-row * 1.8}s;--period:${5 + row * .9}s` });
    const spacing = 97 + row * 23;
    const y = g.seaLevel + (g.height - g.seaLevel) * (.12 + row * .24);
    for (let i = -1; i < g.width / spacing + 1; i++) {
      const x = i * spacing + Math.sin(i * 1.7 + row) * 25;
      const w = (10 + row * 4) * (1 + .4 * Math.cos(i + row));
      group.append(s('path', { d: `M${x} ${y + 2 * Math.sin(i)}q${w} -2 ${w * 2} 0q${-w} 2 ${-w * 2} 0Z` }));
    }
    glints.append(group);
  }
  const rider = surfer();
  const marker = s('g', { transform: `translate(${referenceX},0)` }, rider);
  // 높이 뛴 서퍼와 큰 파도가 화면 위로 나가지 않게 장면 전체를 내린다(배경 하늘·먼 육지는 그대로).
  const scene = s('g', { class: 'scene' }, world, glints, s('g', { class: 'idle-swell' }, marker));
  const svg = s(
    'svg',
    {
      class: 'surf-svg',
      viewBox: `0 0 ${g.width} ${g.height}`,
      width: g.width,
      height: g.height,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    defs,
    s('circle', { cx: g.width * .76, cy: horizon * .35, r: Math.min(50, horizon * .2), fill: '#ffcf90' }),
    summerCloud(g.width * .15, horizon * .31, Math.min(1.1, g.width / 780)),
    summerCloud(g.width * .88, horizon * .49, Math.min(.9, g.width / 650)),
    distant.layer,
    headland.layer,
    s('rect', { x: 0, y: horizon + 8, width: g.width, height: g.height - horizon - 8, fill: '#8ac9c5' }),
    scene,
  );


  svg.style.setProperty('--sea-level', `${g.seaLevel}px`);
  let previousBucket = -1;
  let camera = 0;
  let riderFeetY = g.seaLevel;
  // 머리 위 여백: 위쪽 알림(약 42px)과 회전하는 서퍼가 겹치지 않을 만큼.
  const headroom = Math.max(72, g.height * .1);
  return {
    svg,
    heightAt(u: number) {
      return g.seaLevel - surfPoint(display, u, g).y;
    },
    waterline() {
      return g.seaLevel + camera;
    },
    terrainAt(u: number) {
      return surfaceHeight(display, u, f) * g.maxHeight;
    },
    splash(strength: number) {
      const k = Math.max(.3, Math.min(1, strength));
      const spray = s('g', { class: 'splash', transform: `translate(0,${riderFeetY.toFixed(1)}) scale(${k.toFixed(2)})` },
        s('path', { d: 'M-30 0q-6-14-18-18M-18 0q-2-16-8-24M18 0q4-15 14-22M30 0q8-10 20-12' }),
        s('ellipse', { cx: 0, cy: 2, rx: 34, ry: 5 }),
      );
      marker.append(spray);
      window.setTimeout(() => spray.remove(), 600);
    },
    setCollected(bucket: number, burst?: 'plain' | 'golden') {
      const art = bottles.get(bucket);
      if (!art || art.classList.contains('got')) return;
      art.classList.add('got');
      if (burst) {
        const ring = s('g', { class: `burst ${burst}` },
          s('circle', { r: 16 }),
          ...Array.from({ length: 8 }, (_, i) => {
            const a = (i / 8) * Math.PI * 2;
            return s('line', { x1: Math.cos(a) * 20, y1: Math.sin(a) * 20, x2: Math.cos(a) * 30, y2: Math.sin(a) * 30 });
          }),
        );
        art.parentNode?.append(ring);
        window.setTimeout(() => ring.remove(), 700);
      }
    },
    moveTo(u: number, air = 0, spin = 0) {
      const bucket = Math.floor(u);
      if (previousBucket !== bucket) droplets.get(previousBucket)?.removeAttribute('transform');
      previousBucket = bucket;
      const spill = Math.max(0, (u - bucket - .5) * 2);
      droplets.get(bucket)?.setAttribute('transform', `translate(${6 * spill},${22 * spill * spill})`);
      world.setAttribute('transform', `translate(${(referenceX - u * g.bucketWidth).toFixed(2)},0)`);
      const point = surfPoint(display, u, g);
      const delta = .012;
      const before = surfPoint(display, u - delta, g);
      const after = surfPoint(display, u + delta, g);
      const angle = Math.atan2(after.y - before.y, Math.max(1, after.x - before.x)) * 180 / Math.PI;
      // 공중에서는 보드를 수평 쪽으로 눕혀 착수 자세를 잡는다.
      const grounded = Math.max(0, 1 - air / 60);
      const tilt = Math.max(-38, Math.min(38, angle)) * grounded;
      const riderY = point.y - air;
      // 말린 입술을 따라 뒤로 밀리는 가로 어긋남도 공중에서는 풀어 기준선 위에 둔다.
      const riderX = (point.x - u * g.bucketWidth) * grounded;
      // 공중 회전은 몸 가운데(발에서 약 25px 위)를 축으로 뒤로 한 바퀴 돈다.
      const turn = spin > 0 ? -360 * (1 - (1 - spin) ** 2) : 0;
      rider.setAttribute('transform', `translate(${riderX.toFixed(2)},${riderY.toFixed(2)}) rotate(${tilt.toFixed(2)}) rotate(${turn.toFixed(1)},0,-25)`);
      riderFeetY = point.y;
      // 서퍼 머리(약 50px)가 위 여백 안에 들어오도록 장면을 내린다. 아래로 너무 내리지는 않는다.
      // 가까운 병도 화면 안에 들인다: 다가갈수록(구간 중앙에서 0.9 이내) 병 꼭대기까지 보이게 서서히 내린다.
      let top = riderY - 56;
      for (const b of [Math.floor(u - .5), Math.floor(u + .5)]) {
        const height = bottleHeight.get(b);
        if (height === undefined) continue;
        const w = Math.max(0, 1 - Math.abs(u - (b + .5)) / .9);
        top = Math.min(top, top + (Math.min(top, g.seaLevel - height - 24) - top) * w);
      }
      // 낮은 화면에서는 큰 파도 위 회전 점프까지 끝까지 따라 올라간다(그동안 파도는 화면 아래로 내려간다).
      const want = Math.max(0, headroom - top);
      // 서퍼 위치가 연속이라 카메라도 연속이다. 따로 따라가기 지연을 두지 않는다(멈추면 화면도 멈춘다).
      if (Math.abs(want - camera) > .25) {
        camera = want;
        scene.setAttribute('transform', `translate(0,${camera.toFixed(1)})`);
      }
      const travel = u * g.bucketWidth;
      distant.layer.setAttribute('transform', `translate(${-(travel * .12 % distant.period)},0)`);
      headland.layer.setAttribute('transform', `translate(${-(travel * .32 % headland.period)},0)`);
    },
  };
}

/** 전체 파형을 주어진 폭에 맞춘 정적 그림(시작 화면·결말·축소 보기). */
export function createOverview(
  r: Ready,
  width: number,
  height: number,
  options: { highlightBucket?: number | null; className?: string } = {},
): { svg: SVGSVGElement; setPosition(u: number | null): void } {
  const n = r.buckets.length;
  const display = r.buckets.map((b) => b.display);
  const sea = height - 2;
  const maxH = height - 8;
  const children: SVGElement[] = [];

  if (n * 3 <= width) {
    // 구간이 충분히 넓으면 실제 곡선을 그린다.
    const bw = width / n;
    const pts = sampleSurface(display, f, 10);
    let d = `M0,${height} L0,${sea}`;
    for (const p of pts) d += ` L${(p.u * bw).toFixed(1)},${(sea - p.h * maxH).toFixed(1)}`;
    d += ` L${width},${sea} L${width},${height} Z`;
    children.push(s('path', { class: 'water', d }));
  } else {
    // 좁으면 열마다 최대값으로 줄여 봉우리를 지우지 않는다(PRD §5.4).
    const cols = overviewColumns(display, Math.floor(width / 2));
    const cw = width / cols.length;
    let d = `M0,${height}`;
    cols.forEach((v, c) => {
      const y = (sea - v * maxH).toFixed(1);
      d += ` L${(c * cw).toFixed(1)},${y} L${((c + 1) * cw).toFixed(1)},${y}`;
    });
    d += ` L${width},${height} Z`;
    children.push(s('path', { class: 'water', d }));
  }

  if (options.highlightBucket != null) {
    const b = r.buckets[options.highlightBucket]!;
    const x = ((b.index + 0.5) / n) * width;
    children.push(s('circle', { class: 'peak-dot', cx: x, cy: sea - b.display * maxH - 6, r: 4 }));
  }
  const pos = s('line', { class: 'position', x1: 0, x2: 0, y1: 0, y2: height, visibility: 'hidden' });
  children.push(pos);

  const svg = s(
    'svg',
    {
      class: options.className ?? 'overview-svg',
      viewBox: `0 0 ${width} ${height}`,
      preserveAspectRatio: 'none',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    ...children,
  );
  return {
    svg,
    setPosition(u) {
      if (u === null) {
        pos.setAttribute('visibility', 'hidden');
        return;
      }
      const x = (u / n) * width;
      pos.setAttribute('x1', x.toFixed(1));
      pos.setAttribute('x2', x.toFixed(1));
      pos.setAttribute('visibility', 'visible');
    },
  };
}

import { s } from './dom';

/** Side elevation, with the board's contact point at (0, 0). */
export function surfer() {
  return s('g', { class: 'surfer' },
    s('path', { fill: '#e5ffed', d: 'M-21 0q-17 2-28-10 4 9 13 12-11 0-19-4 7 9 34 5Z' }),
    s('path', { fill: '#fdac50', stroke: '#23394a', 'stroke-width': 1.5,
      d: 'M-26-3Q-13-2 2-3q17 0 30-5-4 8-22 10-22 3-36-5Z' }),
    s('path', { fill: 'none', stroke: '#23394a', 'stroke-width': 5.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      d: 'M-4-23l-8 9-4 10h-3m16-20 13 10-5 9h5' }),
    s('path', { fill: '#e9603d', stroke: '#553e39', 'stroke-width': 1.5, d: 'M-7-22q0-10 9-18l8 5-8 16Z' }),
    s('path', { fill: 'none', stroke: '#ab603f', 'stroke-width': 3.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      d: 'M4-33l9 6 13-5M0-32l-9 5-12-2' }),
    s('path', { fill: '#ffc66a', d: 'M-3-28q4-8 8-10l3 3-4 3Z' }),
    s('circle', { cx: 8, cy: -43, r: 5.2, fill: '#c58051' }),
    s('path', { fill: '#213a46', d: 'M2-43q-2-10 6-9 6 0 6 7l-6-1-3 5Z' }),
  );
}

/** Painted cel shapes in local coordinates: the crest is at (0, 0). */
export function breakingFoam() {
  return s('g', {},
    // Long streaks sweep up the back, then wrap down around the hollow.
    s('path', { fill: '#359c9c', d: 'M-100 92Q-45 81-21 44T14 12C-6 20-27 54-25 68-37 80-70 91-100 92Z' }),
    s('path', { fill: '#205b7c', d: 'M-56 100C-30 88-22 67-15 45-3 15 14 12 31 23 8 13-8 43 0 63 9 84 31 92 55 98 18 99-4 89-17 72-24 84-40 95-56 100Z' }),
    s('path', { fill: '#a6dfc8', d: 'M-46 40C-26 13-14-7 9-3 30-5 54 15 48 35 44 50 32 49 31 42 41 31 35 20 27 15 16 6 2 8-10 15-29 25-33 37-46 40Z' }),
    s('path', { fill: '#fff5da', d: 'M-38 29Q-16-4 3-3C31-9 54 17 47 36 44 44 38 48 34 43 34 39 39 39 39 33 40 30 37 32 36 28 36 24 39 23 36 20 32 18 33 23 29 19 27 14 32 15 28 11 23 7 23 12 19 10 14 5 11 7 7 6-5 4-18 13-38 29Z' }),
    s('path', { fill: '#c8eedd', d: 'M9 62Q14 78 37 87 53 93 72 96 46 95 32 90 14 82 9 62Zm9 16q15 12 26 13-14 0-26-13Z' }),
  );
}

export function summerCloud(x: number, y: number, scale: number) {
  return s('g', { transform: `translate(${x},${y}) scale(${scale})` },
    s('path', { fill: '#cadaae', d: 'M-87 8q5-12 26-12 3-19 24-19 15-35 39-20 14 1 21 19 25-4 36 16 21-2 36 13-37 8-72 5-60 6-110-2Z' }),
    s('path', { fill: '#fff5d8', d: 'M-92 4q10-13 28-12 6-18 25-17 10-31 34-25 17 3 24 22 18-3 27 13 23-2 32 13-23 2-37-1 0-8-12-10-13 9-24 4-16 14-39 9-19 9-58 4Z' }),
  );
}

/** Repeat one hand-drawn coastline beyond both edges of the camera. */
export function coast(width: number, horizon: number, near: boolean) {
  const period = near ? 810 : 630;
  const layer = s('g', { class: near ? 'headlands' : 'islands' });
  for (let x = 0; x < width + period; x += period) {
    const tile = s('g', { transform: `translate(${x},${horizon})` });
    if (near) {
      tile.append(
        s('path', { fill: '#719968', stroke: '#526f62', 'stroke-width': 1.4, d: 'M25 0q36-3 60-16 13-12 32-10 7-14 23-12 10-11 21-5 7-12 21-8 12-11 31-2 18-5 31 2 18-3 30 13 25-1 43 13 36 2 68 25Z' }),
        s('path', { fill: '#4d7969', d: 'M110 0l74-17 27-15 39-5-24 18 30-8 41 8 28 13 60 6Z' }),
        s('path', { fill: '#fff1cf', d: 'M213-49l3-25h7l3 25Z' }),
        s('path', { fill: '#c9533d', d: 'M215-62h9l.6 6H214zm-2-13 7-6 7 6Z' }),
        s('path', { fill: '#264b59', d: 'M216-75h7v5h-7z' }),
      );
    } else {
      tile.append(s('path', { fill: '#91b9b6', d: 'M0 0l52-6 57-29 23-2 39-25 18 3 43 34 47 7 65 18 66-4 53-25 27 3 32 14 59 12h49Z' }));
    }
    layer.append(tile);
  }
  return { layer, period };
}

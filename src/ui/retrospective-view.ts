import { waterMotion } from './water-motion';
import { formatInstantKo } from '../domain/seoul-time';
import { createTraversal, type TraverseState } from '../domain/traverse';
import { openBucketRecords, openRecordDetail, untimedList } from './dialogs';
import { h } from './dom';
import { bucketPeriod, calmLength, firstLine, nf, rangeText, unitWord, type Ready } from './format';
import { createOverview, createSurfLayer, geometryFor } from './wave-svg';
import { encodeShareHash, MAX_LINK_LENGTH, shareSpecOf } from '../domain/share-link';

/** 스크롤 1단위의 길이(뷰포트 높이 비율). 시안 값(PRD §12 남은 결정). */
const UNIT_VIEWPORT_RATIO = 0.5;

export interface ViewHandle {
  dispose(): void;
}

/**
 * 공유 링크(PRD §9): 같은 범위를 다시 수집하는 주소. 너무 길거나 복사에 실패하면 파일 보관으로 잇는다.
 * 링크를 줄이려고 브랜치를 빼지 않는다.
 */
function shareControls(r: Ready) {
  if (r.snapshot.example) return null;
  const url = `${location.origin}${location.pathname}${encodeShareHash(shareSpecOf(r.snapshot))}`;
  const status = h('p', { class: 'share-status', role: 'status' });
  if (url.length > MAX_LINK_LENGTH) {
    status.textContent = `브랜치가 많아 링크가 너무 깁니다(${nf.format(url.length)}자). 회고 파일로 보관해 공유해 주세요.`;
    return { button: null, status };
  }
  const button = h('button', { class: 'button', type: 'button' }, '링크 복사');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url);
      status.replaceChildren('링크를 복사했습니다. 받는 사람은 같은 기록을 GitHub에서 다시 읽어 봅니다(요청 한도 사용).');
    } catch {
      const field = h('input', { class: 'share-field', type: 'text', readonly: true, value: url, 'aria-label': '공유 링크' });
      status.replaceChildren('복사하지 못했습니다. 아래 링크를 직접 복사하거나, 회고 파일로 보관해 공유해 주세요.', field);
      field.focus();
      field.select();
    }
  });
  return { button, status };
}

function downloadSnapshot(r: Ready) {
  const blob = new Blob([`${JSON.stringify(r.snapshot, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `${r.snapshot.repo.owner}-${r.snapshot.repo.name}-wave.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function mountRetrospective(root: HTMLElement, r: Ready, onExit: () => void): ViewHandle {
  const { snapshot } = r;
  const hasWave = r.buckets.length > 0 && r.unit !== null;
  const unit = r.unit ?? 'week';
  const traversal = createTraversal(r.buckets.map((b) => b.count));
  const first = r.timed[0];
  const last = r.timed[r.timed.length - 1];
  const highest = r.highestBucket != null ? r.buckets[r.highestBucket]! : null;

  const exampleBadge = snapshot.example
    ? h('p', { class: 'example-badge' }, '예시 회고입니다')
    : null;

  // 1. 출발
  const intro = h(
    'section',
    { class: 'intro', 'aria-labelledby': 'repo-title' },
    h('div', { class: 'topbar' }, h('button', { class: 'back', type: 'button', onclick: onExit }, '← 처음으로')),
    exampleBadge,
    h('h1', { id: 'repo-title', class: 'repo-title' }, h('span', { class: 'owner' }, `${snapshot.repo.owner} /`), ' ', snapshot.repo.name),
    first && last
      ? h('p', { class: 'lede' }, `${rangeText(first.day, last.day)}, 고유 커밋 ${nf.format(r.total)}개.`)
      : h('p', { class: 'lede' }, `고유 커밋 ${nf.format(r.total)}개.`),
    hasWave
      ? h('p', { class: 'how' }, `파도 높이 = 그 ${unitWord(unit)}에 남긴 커밋 수`)
      : h('p', { class: 'how' }, '기록 시각을 확인할 수 있는 커밋이 없어 파도 없이 기록만 보여 드립니다.'),
    first
      ? h('button', { class: 'record first', type: 'button', onclick: () => openRecordDetail(r, first) },
          h('span', { class: 'record-kicker' }, '첫 기록'),
          h('span', { class: 'record-message' }, firstLine(first.commit.message)),
          h('span', { class: 'record-meta' }, h('span', {}, first.commit.authorName), h('span', {}, formatInstantKo(first.ms))),
        )
      : null,
    hasWave ? h('p', { class: 'scroll-cue', 'aria-hidden': 'true' }, '스크롤해서 파도 타기 ↓') : null,
  );

  // 2. 서핑
  const n = Math.max(1, r.buckets.length);
  const atAxis = (u: number) => `${((Math.min(n, Math.max(0, u)) / n) * 100).toFixed(3)}%`;
  const hudPeriod = h('p', { class: 'hud-period' });
  // 지금 숫자가 곧 기록 목록을 여는 버튼이다. 따로 “보기” 버튼을 두지 않는다.
  const hudCount = h('button', { class: 'hud-count', type: 'button' });
  const prevButton = h('button', { class: 'step', type: 'button', 'aria-label': '이전 파도' }, '‹');
  const nextButton = h('button', { class: 'step', type: 'button', 'aria-label': '다음 파도' }, '›');
  // 축소 보기 위에 바로가기를 둔다: 가장 높은 파도는 봉우리 표시, 연도는 그 위치의 숫자.
  const highestButton = highest
    ? h('button', {
        class: 'peak-mark',
        type: 'button',
        'aria-label': `가장 높은 파도 · ${nf.format(highest.count)}개`,
        title: `가장 높은 파도 · ${nf.format(highest.count)}개`,
        style: `left:${atAxis(highest.index + 0.5)}`,
      })
    : null;
  const yearNav = h(
    'nav',
    { class: 'years', 'aria-label': '연도로 이동' },
    ...r.years.map((y) =>
      h('button', { class: 'year', type: 'button', 'data-bucket': y.targetBucket, 'aria-label': `${y.year}년`, style: `left:${atAxis(Math.max(0, y.axisPosition))}` }, String(y.year)),
    ),
  );
  const svgHost = h('div', { class: 'svg-host' });
  const ambient = waterMotion(svgHost);
  const miniHost = h('div', { class: 'mini-host', 'aria-hidden': 'true' });
  const track = h('div', { class: 'track' }, miniHost, highestButton, r.years.length > 1 ? yearNav : null);
  const stage = h(
    'div',
    { class: 'stage' },
    h('div', { class: 'hud' }, hudPeriod, hudCount),
    svgHost,
    h('div', { class: 'controls' }, h('div', { class: 'timeline' }, prevButton, track, nextButton)),
  );
  const surf = hasWave ? h('section', { class: 'surf', 'aria-label': '시간을 따라 파도 타기' }, stage) : null;

  // 3. 도착
  const share = shareControls(r);
  const finaleWave = h('div', { class: 'finale-wave' });
  const finale = h(
    'section',
    { class: 'finale', 'aria-labelledby': 'finale-title' },
    h('h2', { id: 'finale-title' }, '지나온 파도'),
    finaleWave,
    h(
      'dl',
      { class: 'finale-facts' },
      first && last ? h('div', {}, h('dt', {}, '기간'), h('dd', {}, rangeText(first.day, last.day))) : null,
      h('div', {}, h('dt', {}, '고유 커밋'), h('dd', {}, `${nf.format(r.total)}개`)),
      highest
        ? h('div', {}, h('dt', {}, '가장 높은 파도'), h('dd', {}, `${bucketPeriod(highest, unit)}, ${nf.format(highest.count)}개`))
        : null,
    ),
    r.untimed.length
      ? h(
          'div',
          { class: 'untimed' },
          h('h3', {}, `시각을 확인할 수 없는 기록 ${nf.format(r.untimed.length)}개`),
          h('p', { class: 'note' }, '작성 시각과 커밋 시각이 모두 범위를 벗어나 파도에는 넣지 않았습니다. 전체 수에는 포함됩니다.'),
          untimedList(r),
        )
      : null,
    h(
      'div',
      { class: 'finale-actions' },
      h('button', { class: 'button primary', type: 'button', onclick: () => downloadSnapshot(r) }, '회고 파일 저장'),
      share?.button ?? null,
      h('button', { class: 'button', type: 'button', onclick: () => window.scrollTo({ top: 0, behavior: 'instant' }) }, '처음부터 다시'),
      h('button', { class: 'button quiet', type: 'button', onclick: onExit }, '다른 저장소로'),
    ),
    share?.status ?? null,
  );

  root.replaceChildren(h('div', { class: 'retro' }, intro, surf, finale));

  // --- 스크롤에 따른 상태: 진행값의 순수 함수(PRD §6.4) ---
  let layer: ReturnType<typeof createSurfLayer> | null = null;
  let mini: ReturnType<typeof createOverview> | null = null;
  let unitPx = 1;
  let current: TraverseState | null = null;
  let frame = 0;

  const progressFromScroll = () => {
    if (!surf) return 0;
    const top = surf.getBoundingClientRect().top + window.scrollY;
    return Math.min(traversal.totalUnits, Math.max(0, (window.scrollY - top) / unitPx));
  };

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function render() {
    frame = 0;
    if (!surf || !layer) return;
    const state = traversal.stateAt(progressFromScroll());
    layer.moveTo(motion.matches ? state.bucket + 0.5 : state.u);
    mini?.setPosition(state.u);
    if (current && current.bucket === state.bucket && current.segment === state.segment) {
      current = state;
      return;
    }
    current = state;
    const b = r.buckets[state.bucket]!;
    if (state.segment.kind === 'calm') {
      const seg = state.segment;
      const fromDay = r.buckets[seg.fromBucket]!.startDay;
      const toDay = r.buckets[seg.toBucket - 1]!.endDay;
      hudPeriod.textContent = rangeText(fromDay, toDay - 1);
      hudCount.replaceChildren(h('span', { class: 'calm' }, `${calmLength(toDay - fromDay, unit)} 동안 기록 없음`));
      hudCount.disabled = true;
      hudCount.removeAttribute('aria-label');
    } else {
      hudPeriod.textContent = bucketPeriod(b, unit);
      hudCount.replaceChildren(
        h('strong', {}, nf.format(b.count)),
        h('span', {}, '개의 커밋'),
        h('span', { class: 'open' }, '기록 보기'),
      );
      hudCount.disabled = false;
      hudCount.setAttribute('aria-label', `${nf.format(b.count)}개의 커밋 · 이 ${unitWord(unit)}의 기록 보기`);
    }
    prevButton.disabled = traversal.previousWave(state.bucket) === null;
    nextButton.disabled = traversal.nextWave(state.bucket) === null;
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(render);
  };

  /** 직접 이동: 스크롤을 옮기고 같은 동기 흐름에서 숫자를 갱신한다. */
  function goToBucket(bucket: number) {
    if (!surf) return;
    const top = surf.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + traversal.progressOfBucket(bucket) * unitPx, behavior: 'instant' });
    if (frame) cancelAnimationFrame(frame);
    render();
  }

  function layout() {
    if (!surf) return;
    const keep = current ? current.progress : progressFromScroll();
    const width = svgHost.clientWidth || window.innerWidth;
    const height = Math.max(220, svgHost.clientHeight);
    const g = geometryFor(width, height);
    const refX = Math.round(width * 0.38);
    layer = createSurfLayer(r, g, refX);
    svgHost.replaceChildren(layer.svg, ambient.button);
    mini = createOverview(r, Math.max(120, miniHost.clientWidth), 32, { className: 'mini-svg' });
    miniHost.replaceChildren(mini.svg);
    const previousUnitPx = unitPx;
    unitPx = Math.max(160, window.innerHeight * UNIT_VIEWPORT_RATIO);
    surf.style.setProperty('--surf-length', `${traversal.totalUnits * unitPx}px`);
    current = null;
    // 단위 길이가 바뀐 경우에만 같은 진행값으로 스크롤을 옮긴다.
    if (keep > 0 && unitPx !== previousUnitPx) {
      const top = surf.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: top + keep * unitPx, behavior: 'instant' });
    }
    render();
    const fw = Math.max(200, finaleWave.clientWidth);
    finaleWave.replaceChildren(createOverview(r, fw, Math.round(Math.min(160, fw * 0.3)), { highlightBucket: r.highestBucket, className: 'finale-svg' }).svg);
  }

  hudCount.addEventListener('click', () => {
    if (current && current.segment.kind === 'wave') openBucketRecords(r, r.buckets[current.bucket]!, unit);
  });
  prevButton.addEventListener('click', () => {
    const b = current && traversal.previousWave(current.bucket);
    if (b != null) goToBucket(b);
  });
  nextButton.addEventListener('click', () => {
    const b = current && traversal.nextWave(current.bucket);
    if (b != null) goToBucket(b);
  });
  highestButton?.addEventListener('click', () => goToBucket(r.highestBucket!));
  // 축소 보기의 아무 곳이나 눌러 그 시점으로 간다(키보드는 이전/다음·연도·봉우리 버튼).
  miniHost.addEventListener('click', (e) => {
    const box = miniHost.getBoundingClientRect();
    if (box.width <= 0) return;
    const bucket = Math.floor(((e.clientX - box.left) / box.width) * r.buckets.length);
    goToBucket(Math.min(r.buckets.length - 1, Math.max(0, bucket)));
  });
  yearNav.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-bucket]');
    if (t) goToBucket(Number(t.dataset.bucket));
  });

  let resizeFrame = 0;
  const onResize = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(layout);
  };
  // 수면 영역의 크기는 HUD 글자 길이·화면 회전·글자 확대로 바뀐다. 바뀔 때마다 다시 그린다.
  let lastSize = '';
  const hostObserver = new ResizeObserver(() => {
    const size = `${svgHost.clientWidth}x${svgHost.clientHeight}`;
    if (size !== lastSize) {
      lastSize = size;
      onResize();
    }
  });
  motion.addEventListener('change', schedule);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', onResize);
  window.scrollTo({ top: 0, behavior: 'instant' });
  layout();
  hostObserver.observe(svgHost);

  return {
    dispose() {
      motion.removeEventListener('change', schedule);
      ambient.dispose();
      hostObserver.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(resizeFrame);
      document.querySelectorAll('dialog').forEach((d) => d.close());
    },
  };
}

import { waterMotion } from './water-motion';
import { formatInstantKo } from '../domain/seoul-time';
import { createTraversal, type TraverseState } from '../domain/traverse';
import { openBucketRecords, openRecordDetail, untimedList } from './dialogs';
import { h, s } from './dom';
import { bucketPeriod, calmLength, firstLine, nf, rangeText, unitWord, type Ready } from './format';
import { createOverview, createSurfLayer, geometryFor } from './wave-svg';
import { encodeShareHash, MAX_LINK_LENGTH, shareSpecOf } from '../domain/share-link';
import { TUNING, voyageRank, type GameEvent, type GameState, type GameWorld, type Pickup } from '../domain/game';
import { createGameController } from './surf-game';
import { messageBottle } from './surf-art';

/** 서퍼 몸 높이(px). surf-art의 서퍼 그림 크기. */
const RIDER_HEIGHT = 48;
/** 병의 가로 판정 반경(px). */
const PICKUP_REACH_PX = 40;

const durationText = (seconds: number) => {
  // 전체를 먼저 반올림해야 “1분 60초”가 나오지 않는다.
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return m ? `${m}분 ${sec}초` : `${sec}초`;
};

/** 이 브라우저에 남기는 회고별 최고 기록. 회고 파일·공유 링크에는 넣지 않는다. */
interface VoyageBest {
  bottles: number;
  combo: number;
}

function bestKey(r: Ready): string {
  const s = r.snapshot;
  return `surf-best:v1:${s.repo.owner}/${s.repo.name}:${s.observedUntil}:${r.total}`;
}

function loadBest(r: Ready): VoyageBest | null {
  try {
    const raw = localStorage.getItem(bestKey(r));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<VoyageBest>;
    return typeof v.bottles === 'number' && typeof v.combo === 'number' ? { bottles: v.bottles, combo: v.combo } : null;
  } catch {
    return null;
  }
}

function saveBest(r: Ready, best: VoyageBest) {
  try {
    localStorage.setItem(bestKey(r), JSON.stringify(best));
  } catch {
    // 저장할 수 없는 브라우저(사생활 보호 창 등)에서는 기록 없이 계속한다.
  }
}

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
  const waveBuckets = r.buckets.filter((b) => b.count > 0);

  const exampleBadge = snapshot.example
    ? h('p', { class: 'example-badge' }, '예시 회고입니다')
    : null;

  // 1. 출발
  const startButton = hasWave ? h('button', { class: 'button primary depart', type: 'button' }, '파도 타러 가기 →') : null;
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
      ? h('p', { class: 'how' }, `파도 높이 = 그 ${unitWord(unit)}에 남긴 커밋 수. 파도마다 떠 있는 기록 병 ${nf.format(waveBuckets.length)}개를 건지며 등대까지 가 보세요.`)
      : h('p', { class: 'how' }, '기록 시각을 확인할 수 있는 커밋이 없어 파도 없이 기록만 보여 드립니다.'),
    first
      ? h('button', { class: 'record first', type: 'button', onclick: () => openRecordDetail(r, first) },
          h('span', { class: 'record-kicker' }, '첫 기록'),
          h('span', { class: 'record-message' }, firstLine(first.commit.message)),
          h('span', { class: 'record-meta' }, h('span', {}, first.commit.authorName), h('span', {}, formatInstantKo(first.ms))),
        )
      : null,
    startButton,
  );

  // 2. 서핑: 한 화면짜리 무대에서 좌우로 달리고 뛴다.
  const n = Math.max(1, r.buckets.length);
  const atAxis = (u: number) => `${((Math.min(n, Math.max(0, u)) / n) * 100).toFixed(3)}%`;
  const hudPeriod = h('p', { class: 'hud-period' });
  // 지금 숫자가 곧 기록 목록을 여는 버튼이다.
  const hudCount = h('button', { class: 'hud-count', type: 'button' });
  const scoreText = h('span', {});
  // 연속 줍기: 병 표 옆의 작은 표. 커밋 수와 헷갈리지 않게 “연속”이라는 말을 붙인다. 읽어 주지는 않는다(병마다 알림이 이미 있다).
  const comboChip = h('span', { class: 'hud-combo', 'aria-hidden': 'true', hidden: true });
  const hudScore = h('p', { class: 'hud-score' }, s('svg', { viewBox: '-20 -20 40 40', width: 26, height: 26, 'aria-hidden': 'true' }, messageBottle(false)), scoreText, comboChip);
  const prevButton = h('button', { class: 'step', type: 'button', 'aria-label': '이전 파도' }, '‹');
  const nextButton = h('button', { class: 'step', type: 'button', 'aria-label': '다음 파도' }, '›');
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
  const svgHost = h('div', {
    class: 'svg-host',
    tabindex: '0',
    role: 'group',
    'aria-roledescription': '게임',
    'aria-label': '파도 타기. 왼쪽·오른쪽 화살표로 이동, 스페이스로 점프(공중에서 한 번 더 누르면 회전), Shift를 함께 누르면 빠르게.',
  });
  const ambient = waterMotion(svgHost);
  const toast = h('p', { class: 'toast', role: 'status', 'aria-live': 'polite' });
  const banner = h('p', { class: 'banner', 'aria-hidden': 'true' });
  const hint = h('p', { class: 'keys-hint', 'aria-hidden': 'true' },
    h('kbd', {}, '←'), h('kbd', {}, '→'), ' 이동 · ', h('kbd', {}, 'Space'), ' 점프(공중에서 한 번 더: 회전) · ', h('kbd', {}, 'Shift'), ' 빠르게');
  const padLeft = h('button', { class: 'pad-key', type: 'button', tabindex: '-1' }, '◀');
  const padRight = h('button', { class: 'pad-key', type: 'button', tabindex: '-1' }, '▶');
  const padJump = h('button', { class: 'pad-key jump', type: 'button', tabindex: '-1' }, '점프');
  // 터치 버튼은 화면 위 손가락용이다. 키보드·보조기기는 화살표와 아래 이동 버튼을 쓴다.
  const pad = h('div', { class: 'pad', 'aria-hidden': 'true' }, h('div', { class: 'pad-move' }, padLeft, padRight), padJump);
  const goalTitle = h('h2', { id: 'goal-title', tabindex: '-1' }, '등대에 도착했습니다');
  const goalRank = h('p', { class: 'goal-rank' });
  const goalRecord = h('p', { class: 'goal-record', hidden: true });
  const goalFacts = h('dl', { class: 'goal-facts' });
  const goalFinale = h('button', { class: 'button primary', type: 'button' }, '지나온 파도 보기 ↓');
  const goalAgain = h('button', { class: 'button', type: 'button' }, '다시 타기');
  const goal = h('section', { class: 'goal', 'aria-labelledby': 'goal-title', hidden: true },
    goalTitle, goalRank, goalRecord, goalFacts, h('div', { class: 'goal-actions' }, goalFinale, goalAgain));
  const overlay = h('div', { class: 'overlay' }, banner, toast, hint, pad, goal);
  const miniHost = h('div', { class: 'mini-host', 'aria-hidden': 'true' });
  const track = h('div', { class: 'track' }, miniHost, highestButton, r.years.length > 1 ? yearNav : null);
  const stage = h(
    'div',
    { class: 'stage' },
    h('div', { class: 'hud' }, h('div', { class: 'hud-now' }, hudPeriod, hudCount), hudScore),
    svgHost,
    h('div', { class: 'controls' }, h('div', { class: 'timeline' }, prevButton, track, nextButton)),
  );
  const surf = hasWave ? h('section', { class: 'surf', 'aria-label': '시간을 따라 파도 타기' }, stage) : null;

  // 3. 도착
  const share = shareControls(r);
  const finaleWave = h('div', { class: 'finale-wave' });
  const finaleTitle = h('h2', { id: 'finale-title', tabindex: '-1' }, '지나온 파도');
  const finale = h(
    'section',
    { class: 'finale', 'aria-labelledby': 'finale-title' },
    finaleTitle,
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
      hasWave ? h('button', { class: 'button', type: 'button', onclick: () => playAgain() }, '처음부터 다시 타기') : null,
      h('button', { class: 'button quiet', type: 'button', onclick: onExit }, '다른 저장소로'),
    ),
    share?.status ?? null,
  );

  root.replaceChildren(h('div', { class: 'retro' }, intro, surf, finale));

  // --- 게임 상태 → 화면. 현재 구간·기간·수는 진행값의 순수 함수다(PRD §6.4) ---
  let layer: ReturnType<typeof createSurfLayer> | null = null;
  let mini: ReturnType<typeof createOverview> | null = null;
  let world: GameWorld | null = null;
  let current: TraverseState | null = null;
  let shownCollected = -1;
  let shownCombo = -1;
  /** 이번 항해를 시작할 때의 최고 기록(신기록 판정 기준). */
  let bestBefore = loadBest(r);
  let toastTimer = 0;
  let bannerTimer = 0;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const game = createGameController({
    stage: stage,
    traversal,
    world: () => world,
    reducedMotion: () => motion.matches,
    onChange: (state, events) => {
      render(state);
      for (const e of events) handleEvent(e, state);
    },
  });

  /**
   * 알림은 해수면 아래 물 띠에 뜬다. 높이 뛰어 카메라가 물을 아래로 밀어내면(낮은 가로 화면)
   * 물 띠가 사라지므로 무대 위쪽 여백으로 옮긴다. 위쪽은 카메라가 늘 비워 두는 머리 위 공간이다.
   * 떠 있는 동안 아래→위로만 옮겨 오르내림에 따라 깜빡이지 않게 한다.
   */
  function placeToast() {
    if (!layer || !toast.classList.contains('on') || toast.classList.contains('high')) return;
    if (layer.waterline() + 4 > toast.offsetTop) toast.classList.add('high');
  }

  function showToast(text: string) {
    toast.textContent = text;
    toast.classList.remove('high');
    toast.classList.add('on');
    placeToast();
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('on'), 2600);
  }

  function showBanner(text: string) {
    banner.textContent = text;
    banner.classList.remove('on');
    void banner.offsetWidth; // 같은 글자로도 애니메이션을 다시 시작한다.
    banner.classList.add('on');
    clearTimeout(bannerTimer);
    bannerTimer = window.setTimeout(() => banner.classList.remove('on'), 1600);
  }

  function handleEvent(e: GameEvent, state: GameState) {
    if (e.kind === 'land') {
      // 높이서 떨어질수록 물보라가 크다. 작은 착수는 조용히.
      if (e.speed > 300 && !motion.matches) layer?.splash(e.speed / 1100);
    } else if (e.kind === 'pickup') {
      layer?.setCollected(e.bucket, motion.matches ? undefined : e.golden ? 'golden' : 'plain');
      if (e.golden && !motion.matches && layer) {
        const svg = layer.svg;
        svg.classList.remove('shake');
        void svg.getBoundingClientRect();
        svg.classList.add('shake');
      }
      const b = r.buckets[e.bucket]!;
      const lead = firstLine(b.records[0]!.commit.message);
      showToast(`${e.golden ? '황금 병! ' : ''}${bucketPeriod(b, unit)} · ${nf.format(b.count)}개의 커밋 — “${lead}”`);
      hudScore.classList.remove('bump');
      void hudScore.offsetWidth;
      hudScore.classList.add('bump');
    } else if (e.kind === 'finish') {
      showGoal(state);
    }
  }

  function fillGoal(state: GameState) {
    const got = state.collected.size;
    const golden = r.highestBucket != null && state.collected.has(r.highestBucket);
    goalRank.textContent = voyageRank({ collected: got, total: waveBuckets.length, golden, seconds: state.elapsed, bestCombo: state.bestCombo, flips: state.flips });
    // 신기록: 더 많이 건졌거나, 같은 수를 더 길게 이어 건졌을 때. 시간은 멈춰 서 있으면 늘지 않아 기준에 넣지 않는다.
    const now = { bottles: got, combo: state.bestCombo };
    const better = !bestBefore || now.bottles > bestBefore.bottles || (now.bottles === bestBefore.bottles && now.combo > bestBefore.combo);
    goalRecord.hidden = !bestBefore;
    if (bestBefore) {
      goalRecord.classList.toggle('new', better);
      const was = `${nf.format(bestBefore.bottles)}개 · 연속 ${nf.format(bestBefore.combo)}`;
      goalRecord.textContent = better ? (bestBefore.bottles > 0 ? `신기록! 이전 최고 ${was}` : '신기록!') : `최고 기록 ${was}`;
    }
    const stored = loadBest(r);
    if (!stored || now.bottles > stored.bottles || (now.bottles === stored.bottles && now.combo > stored.combo)) saveBest(r, now);
    goalFacts.replaceChildren(
      h('div', {}, h('dt', {}, '건진 기록 병'), h('dd', {}, `${nf.format(got)} / ${nf.format(waveBuckets.length)}`)),
      h('div', {}, h('dt', {}, '황금 병'), h('dd', {}, golden ? '건짐' : '놓침')),
      h('div', {}, h('dt', {}, '최고 연속'), h('dd', {}, `${nf.format(state.bestCombo)}개`)),
    );
    if (!motion.matches && state.flips > 0) goalFacts.append(h('div', {}, h('dt', {}, '공중 회전'), h('dd', {}, `${nf.format(state.flips)}번`)));
    // 움직임 줄이기에서는 한 칸씩 옮기므로 시간이 의미 없다.
    if (!motion.matches) goalFacts.append(h('div', {}, h('dt', {}, '탄 시간'), h('dd', {}, durationText(state.elapsed))));
  }

  function showGoal(state: GameState) {
    fillGoal(state);
    goal.hidden = false;
    // 키보드로 달려 왔다면 패널 제목으로 포커스를 옮겨 읽게 한다. 버튼에 바로 두면
    // 점프를 연타하던 Space가 “지나온 파도 보기”를 눌러 패널을 보기도 전에 넘어간다. 버튼은 Tab으로.
    if (stage.contains(document.activeElement)) goalTitle.focus({ preventScroll: true });
  }

  function render(state: GameState) {
    if (!surf || !layer) return;
    const t = traversal.stateAt(state.p);
    layer.moveTo(t.u, state.air, state.flipT >= 0 ? state.flipT / TUNING.flipDuration : 0);
    if (state.combo !== shownCombo) {
      const grew = state.combo > shownCombo && state.combo >= 2;
      shownCombo = state.combo;
      comboChip.hidden = state.combo < 2;
      comboChip.textContent = `연속 ${nf.format(state.combo)}`;
      if (grew) {
        comboChip.classList.remove('bump');
        void comboChip.offsetWidth;
        comboChip.classList.add('bump');
      }
    }
    // 내리막에서 얻은 속도로 달리는 중: 물살 꼬리를 길게.
    svgHost.toggleAttribute('data-fast', Math.abs(state.v) > TUNING.speed * 1.1);
    mini?.setPosition(t.u);
    if (state.collected.size !== shownCollected) {
      shownCollected = state.collected.size;
      scoreText.textContent = `${nf.format(shownCollected)}/${nf.format(waveBuckets.length)}`;
      hudScore.setAttribute('aria-label', `건진 기록 병 ${nf.format(shownCollected)}/${nf.format(waveBuckets.length)}개`);
    }
    if (state.p > 0.02 || state.air > 0) hint.classList.add('gone');
    // 도착 패널은 등대 앞에 있을 때만 보인다. 되돌아가 다시 둘러볼 수 있다.
    const atGoal = state.finished && state.p >= traversal.totalUnits - 1e-6;
    if (goal.hidden === atGoal) {
      // 돌아가 병을 더 건지고 다시 오면 그때의 수로 채운다.
      if (atGoal) fillGoal(state);
      goal.hidden = !atGoal;
    }
    svgHost.toggleAttribute('data-airborne', state.air > 0);
    placeToast();
    if (current && current.bucket === t.bucket && current.segment === t.segment) {
      current = t;
      return;
    }
    // 앞으로 지나며 새해에 들어서면 연도 표지를 띄운다.
    if (current && t.bucket > current.bucket) {
      const year = r.years.find((y) => y.targetBucket > current!.bucket && y.targetBucket <= t.bucket);
      if (year) showBanner(`${year.year}년`);
    }
    current = t;
    const b = r.buckets[t.bucket]!;
    if (t.segment.kind === 'calm') {
      const seg = t.segment;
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
    prevButton.disabled = traversal.previousWave(t.bucket) === null;
    nextButton.disabled = traversal.nextWave(t.bucket) === null;
  }

  /** 직접 이동: 그 구간 중앙에 서퍼를 놓고 같은 흐름에서 숫자를 갱신한다. */
  function goToBucket(bucket: number) {
    game.jumpTo(traversal.progressOfBucket(bucket));
  }

  function playAgain() {
    goal.hidden = true;
    game.reset();
    bestBefore = loadBest(r);
    // 건진 병을 다시 띄운다.
    layout();
    surf?.scrollIntoView({ block: 'start', behavior: 'instant' });
    svgHost.focus({ preventScroll: true });
  }

  function layout() {
    if (!surf) return;
    const width = svgHost.clientWidth || window.innerWidth;
    const height = Math.max(220, svgHost.clientHeight);
    const g = geometryFor(width, height);
    const refX = Math.round(width * 0.38);
    // 병은 파도 마루(구간 중앙의 표시 높이) 위에 뜬다. 높은 파도의 병은 그만큼 높이 있다.
    const pickups: Pickup[] = waveBuckets.map((b) => ({
      bucket: b.index,
      progress: traversal.progressOfBucket(b.index),
      height: b.display * g.maxHeight + TUNING.pickupLift,
      golden: b.index === r.highestBucket,
    }));
    layer = createSurfLayer(r, g, refX, { pickups, goal: true });
    for (const bucket of game.state.collected) layer.setCollected(bucket);
    const l = layer;
    world = {
      totalUnits: traversal.totalUnits,
      pickups,
      surfaceAt: (p) => l.heightAt(traversal.stateAt(p).u),
      terrainAt: (p) => l.terrainAt(traversal.stateAt(p).u),
      riderHeight: RIDER_HEIGHT,
      waveScale: g.maxHeight,
      pickupReach: PICKUP_REACH_PX / g.bucketWidth,
    };
    svgHost.replaceChildren(layer.svg, overlay, ambient.button);
    mini = createOverview(r, Math.max(120, miniHost.clientWidth), 32, { className: 'mini-svg' });
    miniHost.replaceChildren(mini.svg);
    current = null;
    shownCollected = -1;
    shownCombo = -1;
    render(game.state);
    const fw = Math.max(200, finaleWave.clientWidth);
    finaleWave.replaceChildren(createOverview(r, fw, Math.round(Math.min(160, fw * 0.3)), { highlightBucket: r.highestBucket, className: 'finale-svg' }).svg);
  }

  game.bindHold(padLeft, 'left');
  game.bindHold(padRight, 'right');
  game.bindHold(padJump, 'jump');
  startButton?.addEventListener('click', () => {
    surf?.scrollIntoView({ block: 'start', behavior: motion.matches ? 'instant' : 'smooth' });
    svgHost.focus({ preventScroll: true });
  });
  goalFinale.addEventListener('click', () => {
    finale.scrollIntoView({ block: 'start', behavior: motion.matches ? 'instant' : 'smooth' });
    // 포커스를 결말로 옮겨 무대 조작 키가 더는 서퍼를 움직이지 않게 한다.
    finaleTitle.focus({ preventScroll: true });
  });
  // 마우스로 이동 버튼을 누른 뒤에도 Space가 그 버튼이 아니라 점프가 되게 무대로 포커스를 돌린다.
  stage.querySelector('.controls')!.addEventListener('click', (e) => {
    if ((e as MouseEvent).detail > 0 && (e.target as HTMLElement).closest('button, .mini-host')) svgHost.focus({ preventScroll: true });
  });
  goalAgain.addEventListener('click', playAgain);
  hudCount.addEventListener('click', (e) => {
    if (!current || current.segment.kind !== 'wave') return;
    openBucketRecords(r, r.buckets[current.bucket]!, unit);
    // 마우스로 열었으면 닫은 뒤 무대로 포커스를 돌려 Space가 다시 점프가 되게 한다(키보드로 열면 버튼으로 돌아간다).
    if (e.detail > 0) {
      const dialog = document.querySelector('dialog[open]');
      dialog?.addEventListener('close', () => svgHost.focus({ preventScroll: true }), { once: true });
    }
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
  // 설정이 바뀌면 그 자리에 다시 내려놓기만 한다(건너뛴 게 아니니 연속은 그대로).
  const onMotion = () => game.settle();
  motion.addEventListener('change', onMotion);
  window.addEventListener('resize', onResize);
  window.scrollTo({ top: 0, behavior: 'instant' });
  layout();
  hostObserver.observe(svgHost);

  return {
    dispose() {
      motion.removeEventListener('change', onMotion);
      game.dispose();
      ambient.dispose();
      hostObserver.disconnect();
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(resizeFrame);
      clearTimeout(toastTimer);
      clearTimeout(bannerTimer);
      document.querySelectorAll('dialog').forEach((d) => d.close());
    },
  };
}

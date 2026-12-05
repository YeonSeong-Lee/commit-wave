/**
 * 수집 화면(PRD §6.2). 단계·읽는 브랜치·저장한 페이지·고유 커밋 수만 보여 준다.
 * 전체 양을 모르므로 완료율이나 남은 시간은 표시하지 않는다.
 */
import { Collection, jobKey, newJob, pinnedJob, runCollection, type Job, type JobStore } from '../collect/collector';
import { shareKey, type ShareSpec } from '../domain/share-link';
import { CollectFailure, type CollectError, type FetchLike } from '../collect/github';
import type { Snapshot } from '../domain/types';
import { h } from './dom';
import { nf } from './format';

export interface CollectEnv {
  store: JobStore;
  fetch: FetchLike;
  serverTime: () => Promise<string>;
}

const timeFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });

function errorText(e: CollectError): string {
  switch (e.code) {
    case 'not-found':
      return '저장소를 찾을 수 없습니다. 주소가 맞는지, 공개 저장소인지 확인해 주세요.';
    case 'source-missing':
      return '링크가 가리키는 기록을 원본 저장소에서 찾을 수 없습니다. 브랜치가 다시 쓰였거나 저장소가 바뀌었을 수 있습니다. 최신 기록으로 대신 만들지 않습니다. 공유한 사람에게 회고 파일을 받아 열어 주세요.';
    case 'empty':
      return '이 저장소에는 아직 기록이 없습니다. 다른 저장소로 시작해 주세요.';
    case 'network':
      return '연결이 끊겼습니다. 마지막으로 저장한 곳부터 다시 이어받을 수 있습니다.';
    case 'rate-limited':
      return `GitHub 요청 한도에 닿았습니다. ${timeFmt.format(e.until)} 이후 저장한 곳부터 이어받습니다.`;
    case 'too-large':
      return `고유 커밋이 ${nf.format(e.limit)}개를 넘어 지원 범위 밖입니다. 일부만으로는 회고를 만들지 않습니다.`;
    case 'invalid-response':
      return 'GitHub 응답이 예상과 달라 수집을 멈췄습니다. 처음부터 다시 수집해 주세요.';
    case 'storage':
      return '이 기기에 진행을 저장하지 못해 멈췄습니다. 저장되지 않은 진행은 이어받을 수 없습니다. 저장 공간을 확인해 주세요.';
    case 'incomplete':
      return '모은 기록이 완전하지 않아 회고를 열지 않았습니다. 처음부터 다시 수집해 주세요.';
    case 'locked':
      return '다른 탭에서 이 저장소를 수집하고 있습니다. 그 탭을 닫거나 끝난 뒤 다시 시도해 주세요.';
    case 'aborted':
      return '수집을 멈췄습니다. 저장한 곳부터 이어받을 수 있습니다.';
  }
}

/** 이어받기로 해결되는 오류인지. 나머지는 처음부터 다시 수집하거나 다른 저장소로 가야 한다. */
const resumable = (e: CollectError) => ['network', 'rate-limited', 'aborted', 'locked', 'storage'].includes(e.code);

export function mountCollect(
  root: HTMLElement,
  target: { owner: string; name: string; link?: ShareSpec },
  env: CollectEnv,
  actions: { onDone(snapshot: Snapshot): void; onExit(): void },
) {
  const title = h('h1', { class: 'collect-title' }, h('span', { class: 'owner' }, `${target.owner} /`), ' ', target.name);
  const phase = h('p', { class: 'collect-phase' }, '저장소를 확인하는 중');
  const pages = h('dd', {}, '0');
  const commits = h('dd', {}, '0개');
  const facts = h('dl', { class: 'collect-facts' }, h('div', {}, h('dt', {}, '저장한 페이지'), pages), h('div', {}, h('dt', {}, '고유 커밋'), commits));
  const note = h('p', { class: 'note' });
  const status = h('p', { class: 'collect-status', role: 'status' });
  const stopButton = h('button', { class: 'button', type: 'button' }, '멈추기');
  const resumeButton = h('button', { class: 'button primary', type: 'button' }, '이어받기');
  const restartButton = h('button', { class: 'button', type: 'button' }, '처음부터 다시 수집');
  const exitButton = h('button', { class: 'button quiet', type: 'button', onclick: () => actions.onExit() }, '처음으로');
  const buttons = h('div', { class: 'collect-actions' }, stopButton, resumeButton, restartButton, exitButton);

  const link = target.link ?? null;
  const key = link ? shareKey(link) : jobKey(target.owner, target.name);
  const startButton = h('button', { class: 'button primary', type: 'button', hidden: true }, '파도 만들기');
  buttons.prepend(startButton);
  root.replaceChildren(
    h('section', { class: 'collect', 'aria-labelledby': 'collect-title', 'aria-busy': 'true' }, title, phase, facts, note, status, buttons),
  );
  title.id = 'collect-title';

  let disposed = false;
  let controller: AbortController | null = null;
  let waitTimer = 0;

  function show(job: Job | null) {
    if (!job) return;
    if (job.repo) {
      title.replaceChildren(h('span', { class: 'owner' }, `${job.repo.owner} /`), ' ', job.repo.name);
    }
    pages.textContent = nf.format(job.pages);
    commits.textContent = `${nf.format(job.commitCount)}개`;
    if (job.next.kind === 'repo') phase.textContent = '저장소를 확인하는 중';
    else if (job.next.kind === 'branches') phase.textContent = `브랜치 목록을 읽는 중 · ${nf.format(job.branches.length)}개`;
    else if (job.next.kind === 'commits' && job.current) {
      const index = job.branches.length - job.queue.length;
      phase.replaceChildren(`브랜치 ${nf.format(index)}/${nf.format(job.branches.length)} · `, h('code', {}, job.current.name), ' 읽는 중');
    } else phase.textContent = '기록이 완전한지 확인하는 중';
    if (job.branches.length && job.next.kind !== 'branches' && job.next.kind !== 'repo') {
      note.textContent = `브랜치 ${nf.format(job.branches.length)}개. 토큰 없는 GitHub 요청은 시간당 60회까지라, 큰 저장소는 중간에 기다렸다 이어받습니다.`;
    }
  }

  function setRunning(running: boolean, error: CollectError | null) {
    root.querySelector('.collect')?.setAttribute('aria-busy', String(running));
    stopButton.hidden = !running;
    resumeButton.hidden = running || !error || !resumable(error) || error.code === 'rate-limited';
    // 처음부터 다시는 저장한 진행을 지운다. 이어받기로 풀리지 않고, 다시 읽으면 풀릴 수 있는 오류에만 둔다.
    restartButton.hidden = running || !error || !(error.code === 'invalid-response' || error.code === 'incomplete');
    // 링크로 연 수집에서 저장소가 없으면 “주소 확인”이 아니라 원본 부재를 알린다.
    const shown = link && error?.code === 'not-found' ? ({ code: 'source-missing' } as const) : error;
    status.textContent = shown ? errorText(shown) : '';
    startButton.hidden = true;
  }

  async function run(fresh: boolean) {
    clearTimeout(waitTimer);
    setRunning(true, null);
    controller = new AbortController();
    const signal = controller.signal;
    const body = async () => {
      if (fresh) await env.store.remove(key);
      const saved = await env.store.load(key);
      const job = link ? pinnedJob(link) : newJob(target.owner, target.name);
      const c = saved ? new Collection(saved.job, saved.records) : new Collection(job, []);
      show(c.job);
      await runCollection(c, { fetch: env.fetch, store: env.store, now: Date.now, serverTime: env.serverTime, signal }, show);
      const snapshot = c.snapshot();
      await env.store.remove(key);
      return snapshot;
    };
    try {
      // 같은 진행 자료는 한 탭만 수집한다(PRD §8, C06).
      const snapshot = await navigator.locks.request(`commit-wave:${key}`, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new CollectFailure({ code: 'locked' });
        return body();
      });
      if (!disposed) actions.onDone(snapshot);
    } catch (e) {
      if (disposed) return;
      const error: CollectError = e instanceof CollectFailure ? e.error : { code: 'storage' };
      setRunning(false, error);
      // 다시 수집해도 같은 결과인 경우는 저장본을 남기지 않는다(이어받기 목록에 영영 남지 않게).
      if (error.code === 'empty' || error.code === 'too-large' || error.code === 'not-found' || error.code === 'source-missing') {
        void env.store.remove(key).catch(() => undefined);
      }
      if (error.code === 'rate-limited') {
        // 탭이 열려 있는 동안은 대기 시각이 지나면 스스로 이어받는다.
        waitTimer = window.setTimeout(() => run(false), Math.max(1000, error.until - Date.now() + 1000));
      }
    } finally {
      controller = null;
    }
  }

  stopButton.addEventListener('click', () => controller?.abort());
  resumeButton.addEventListener('click', () => run(false));
  restartButton.addEventListener('click', () => run(true));
  startButton.addEventListener('click', () => run(false));

  if (link) {
    // 링크는 같은 범위를 GitHub에서 다시 읽는다. 요청 한도를 쓰므로 먼저 알리고 시작한다(PRD §8·§9).
    void env.store.load(key).then(
      (saved) => {
        if (disposed) return;
        if (saved) return void run(false);
        root.querySelector('.collect')?.setAttribute('aria-busy', 'false');
        phase.textContent = `공유받은 회고 · 브랜치 ${nf.format(link.branches.length)}개`;
        facts.hidden = true;
        note.textContent =
          '링크에는 기록이 아니라 범위만 담겨 있어, 공유한 시점의 같은 기록을 GitHub에서 다시 읽습니다. 토큰 없는 요청은 시간당 60회까지라 큰 저장소는 기다렸다 이어받습니다. 바로 보려면 공유한 사람에게 회고 파일을 받아 여세요.';
        stopButton.hidden = resumeButton.hidden = restartButton.hidden = true;
        startButton.hidden = false;
        startButton.focus();
      },
      () => run(false),
    );
    startButton.addEventListener('click', () => (facts.hidden = false), { once: true });
  } else {
    setRunning(true, null);
    void run(false);
  }

  return {
    dispose() {
      disposed = true;
      clearTimeout(waitTimer);
      controller?.abort();
    },
  };
}

import exampleData from './example/example-retrospective.json';
import { buildRetrospective } from './domain/retrospective';
import { validateSnapshot } from './domain/validate';
import { snapshotErrorText, type Ready } from './ui/format';
import { mountRetrospective, type ViewHandle } from './ui/retrospective-view';
import { idbStore, hostServerTime } from './collect/idb-store';
import { mountCollect } from './ui/collect-view';
import { mountStart, parseRepoInput } from './ui/start-view';
import type { Snapshot } from './domain/types';
import { decodeShareHash, encodeShareHash, type ShareSpec } from './domain/share-link';
import type { Job } from './collect/collector';

const app = document.getElementById('app')!;
let view: ViewHandle | null = null;

function toReady(input: unknown): { ok: true; ready: Ready } | { ok: false; message: string } {
  const v = validateSnapshot(input);
  if (!v.ok) return { ok: false, message: snapshotErrorText(v.error) };
  const r = buildRetrospective(v.snapshot);
  if (r.kind === 'empty') return { ok: false, message: '기록이 없는 저장소의 파일입니다. 다른 저장소로 시작해 주세요.' };
  return { ok: true, ready: r };
}

const example = toReady(exampleData);
if (!example.ok) throw new Error(`번들 예시가 검증을 통과하지 못했습니다: ${example.message}`);

function showStart(message?: string) {
  view?.dispose();
  view = null;
  if (location.hash) history.replaceState(null, '', location.pathname);
  document.title = '커밋의 파도';
  view = mountStart(app, example.ok ? example.ready : (undefined as never), { openExample, openFile, collect, savedJobs }, message);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function showRetrospective(ready: Ready) {
  view?.dispose();
  document.title = `${ready.snapshot.repo.owner}/${ready.snapshot.repo.name} — 커밋의 파도`;
  view = mountRetrospective(app, ready, () => showStart());
}

async function savedJobs() {
  const jobs = await idbStore.list();
  return jobs.map((j) => ({
    input: { ...j.input, link: linkOfJob(j) },
    label: `${j.repo?.owner ?? j.input.owner}/${j.repo?.name ?? j.input.name}${j.pinned ? ' (링크)' : ''}`,
    commitCount: j.commitCount,
  }));
}

/** 링크로 시작한 저장본에서 같은 링크 범위를 되살린다(같은 저장 키). */
function linkOfJob(j: Job): ShareSpec | undefined {
  if (!j.pinned || !j.ruleVersion || !j.observedFrom || !j.observedUntil || !j.referenceTime) return undefined;
  return {
    ruleVersion: j.ruleVersion,
    owner: j.input.owner,
    name: j.input.name,
    branches: j.branches,
    observedFrom: j.observedFrom,
    observedUntil: j.observedUntil,
    referenceTime: j.referenceTime,
  };
}

/**
 * 수집은 #repo=owner/name 주소에서, 링크로 연 수집은 #share?… 주소에서 한다.
 * 새로고침하면 저장한 곳부터 이어받는다.
 */
function collect(repo: { owner: string; name: string; link?: ShareSpec }) {
  view?.dispose();
  history.replaceState(null, '', repo.link ? encodeShareHash(repo.link) : `#repo=${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`);
  document.title = `${repo.owner}/${repo.name} 수집 — 커밋의 파도`;
  view = mountCollect(app, repo, { store: idbStore, fetch: (url, init) => fetch(url, { ...init, headers: { accept: 'application/vnd.github+json' } }), serverTime: hostServerTime }, {
    onDone: (snapshot: Snapshot) => {
      // 완료 뒤 새로고침이 다시 수집하지 않게 주소에서 지운다. 회고는 결말에서 파일로 보관한다.
      history.replaceState(null, '', location.pathname);
      const result = toReady(snapshot);
      if (!result.ok) showStart(result.message);
      else showRetrospective(result.ready);
    },
    onExit: () => showStart(),
  });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function openExample() {
  if (!example.ok) return;
  history.replaceState(null, '', '#example');
  showRetrospective(example.ready);
}

async function openFile(file: File) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    showStart('JSON으로 읽을 수 없는 파일입니다. 이 앱에서 저장한 회고 파일을 골라 주세요.');
    return;
  }
  const result = toReady(parsed);
  if (!result.ok) showStart(result.message);
  else showRetrospective(result.ready);
}

function repoFromHash(hash: string) {
  if (!hash.startsWith('#repo=')) return null;
  try {
    return parseRepoInput(decodeURIComponent(hash.slice('#repo='.length)));
  } catch {
    return null;
  }
}

const hashRepo = repoFromHash(location.hash);
const shared = location.hash.startsWith('#share?') ? decodeShareHash(location.hash) : null;
if (location.hash === '#example') openExample();
else if (hashRepo) collect(hashRepo);
else if (shared?.ok) collect({ owner: shared.spec.owner, name: shared.spec.name, link: shared.spec });
else if (shared && !shared.ok) {
  showStart(
    shared.error.code === 'unsupported-rule-version'
      ? `이 링크는 지원하지 않는 규칙 버전(${shared.error.version})으로 만들어졌습니다. 최신 규칙으로 바꿔 열지 않습니다. 공유한 사람에게 회고 파일을 받아 주세요.`
      : '공유 링크가 손상되었습니다. 링크를 다시 받거나 회고 파일로 열어 주세요.',
  );
} else showStart();

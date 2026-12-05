import exampleData from './example/example-retrospective.json';
import { buildRetrospective } from './domain/retrospective';
import { validateSnapshot } from './domain/validate';
import { snapshotErrorText, type Ready } from './ui/format';
import { mountRetrospective, type ViewHandle } from './ui/retrospective-view';
import { idbStore, hostServerTime } from './collect/idb-store';
import { mountCollect } from './ui/collect-view';
import { mountStart, parseRepoInput } from './ui/start-view';
import type { Snapshot } from './domain/types';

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
  return jobs.map((j) => ({ input: j.input, label: `${j.repo?.owner ?? j.input.owner}/${j.repo?.name ?? j.input.name}`, commitCount: j.commitCount }));
}

/** 수집은 #repo=owner/name 주소에서 한다. 새로고침하면 저장한 곳부터 이어받는다. */
function collect(repo: { owner: string; name: string }) {
  view?.dispose();
  history.replaceState(null, '', `#repo=${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`);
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
if (location.hash === '#example') openExample();
else if (hashRepo) collect(hashRepo);
else showStart();

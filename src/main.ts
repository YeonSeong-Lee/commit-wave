import exampleData from './example/example-retrospective.json';
import { buildRetrospective } from './domain/retrospective';
import { validateSnapshot } from './domain/validate';
import { snapshotErrorText, type Ready } from './ui/format';
import { mountRetrospective, type ViewHandle } from './ui/retrospective-view';
import { mountStart } from './ui/start-view';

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
  view = mountStart(app, example.ok ? example.ready : (undefined as never), { openExample, openFile }, message);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function showRetrospective(ready: Ready) {
  view?.dispose();
  document.title = `${ready.snapshot.repo.owner}/${ready.snapshot.repo.name} — 커밋의 파도`;
  view = mountRetrospective(app, ready, () => showStart());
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

if (location.hash === '#example') openExample();
else showStart();

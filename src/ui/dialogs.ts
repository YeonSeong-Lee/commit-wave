import type { Bucket, TimedRecord, UntimedRecord, Unit } from '../domain/retrospective';
import { formatInstantKo } from '../domain/seoul-time';
import { h } from './dom';
import { bucketPeriod, firstLine, nf, unitWord, type Ready } from './format';

type AnyRecord = TimedRecord | UntimedRecord;

function closeButton(label = '닫기') {
  return h('form', { method: 'dialog', class: 'dialog-close' }, h('button', { class: 'button quiet', value: 'close' }, label));
}

function mountDialog(dialog: HTMLDialogElement) {
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}

/** 기록 상세(PRD §6.5). */
export function openRecordDetail(r: Ready, record: AnyRecord) {
  const { commit } = record;
  const repo = r.snapshot.repo;
  const timed = 'ms' in record ? record : null;
  const url = r.snapshot.example
    ? null
    : `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/commit/${commit.sha}`;

  const dialog = h(
    'dialog',
    { class: 'sheet detail', 'aria-labelledby': 'detail-title', closedby: 'any' },
    h('h1', { id: 'detail-title', class: 'detail-title' }, firstLine(commit.message)),
    h('pre', { class: 'message' }, commit.message),
    h(
      'dl',
      { class: 'facts' },
      h('dt', {}, '작성자'),
      h('dd', {}, commit.authorName || '(이름 없음)'),
      h('dt', {}, '시각 (한국 시간)'),
      h(
        'dd',
        {},
        timed ? formatInstantKo(timed.ms) : '확인할 수 없음',
        timed?.source === 'committer' ? h('span', { class: 'note' }, '작성 시각이 범위를 벗어나 커밋 시각으로 표시했습니다.') : null,
      ),
      h('dt', {}, 'SHA'),
      h('dd', { class: 'sha' }, commit.sha),
      h('dt', {}, '포함 브랜치'),
      h(
        'dd',
        {},
        h('ul', { class: 'branches' }, ...record.branches.map((b) => h('li', {}, b))),
        h('span', { class: 'note' }, '수집할 때 고정한 범위 안에서 이 기록에 닿는 브랜치입니다.'),
      ),
    ),
    url
      ? h('p', {}, h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub에서 원본 보기'))
      : h('p', { class: 'note' }, '예시 회고라 GitHub 원본이 없습니다.'),
    closeButton(),
  );
  mountDialog(dialog);
}

function recordButton(r: Ready, record: AnyRecord) {
  const timed = 'ms' in record ? record : null;
  return h(
    'li',
    {},
    h(
      'button',
      { class: 'record', type: 'button', onclick: () => openRecordDetail(r, record) },
      h('span', { class: 'record-message' }, firstLine(record.commit.message)),
      h(
        'span',
        { class: 'record-meta' },
        h('span', {}, record.commit.authorName || '(이름 없음)'),
        h('span', {}, timed ? formatInstantKo(timed.ms) : '시각 확인 불가'),
        h('span', { class: 'sha' }, record.commit.sha.slice(0, 7)),
      ),
    ),
  );
}

/** 현재 구간의 기록 목록과 목록 안 찾기(PRD §6.5). */
export function openBucketRecords(r: Ready, bucket: Bucket, unit: Unit) {
  const titleId = 'records-title';
  const list = h('ul', { class: 'record-list' });
  const status = h('p', { class: 'filter-status', 'aria-live': 'polite' });
  const render = (query: string) => {
    const q = query.trim().toLowerCase();
    const shown = bucket.records.filter(
      (rec) =>
        !q ||
        rec.commit.message.toLowerCase().includes(q) ||
        rec.commit.authorName.toLowerCase().includes(q) ||
        rec.commit.sha.startsWith(q),
    );
    list.replaceChildren(...shown.map((rec) => recordButton(r, rec)));
    status.textContent = q ? `${nf.format(bucket.count)}개 중 ${nf.format(shown.length)}개` : '';
  };
  const search = h('input', {
    type: 'search',
    class: 'search',
    'aria-label': '메시지, 작성자, SHA로 찾기',
    placeholder: '메시지, 작성자, SHA로 찾기',
    autofocus: true,
    oninput: (e) => render((e.target as HTMLInputElement).value),
  });
  render('');

  const dialog = h(
    'dialog',
    { class: 'sheet records', 'aria-labelledby': titleId, closedby: 'any' },
    h('h1', { id: titleId }, `${bucketPeriod(bucket, unit)}`),
    h('p', { class: 'records-count' }, `이 ${unitWord(unit)}의 커밋 ${nf.format(bucket.count)}개`),
    bucket.count > 5 ? search : null,
    status,
    list,
    closeButton(),
  );
  mountDialog(dialog);
}

export function untimedList(r: Ready) {
  return h('ul', { class: 'record-list' }, ...r.untimed.map((rec) => recordButton(r, rec)));
}

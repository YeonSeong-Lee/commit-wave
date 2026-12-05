import { waterMotion } from './water-motion';
import { h } from './dom';
import type { Ready } from './format';
import type { ShareSpec } from '../domain/share-link';
import { createSurfLayer, geometryFor } from './wave-svg';

export interface StartActions {
  openExample(): void;
  openFile(file: File): void;
  collect(repo: { owner: string; name: string; link?: ShareSpec }): void;
  /** 이어받을 수 있는 저장된 수집. */
  savedJobs(): Promise<Array<{ input: { owner: string; name: string; link?: ShareSpec }; label: string; commitCount: number }>>;
}

/** 공개 저장소 주소를 owner/repo로 읽는다. 읽을 수 없으면 null. */
export function parseRepoInput(input: string): { owner: string; name: string } | null {
  const trimmed = input.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/.exec(trimmed) ??
    /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/.exec(trimmed);
  return m ? { owner: m[1]!, name: m[2]! } : null;
}

export function mountStart(root: HTMLElement, example: Ready, actions: StartActions, message?: string) {
  const status = h('p', { class: 'form-status', role: 'status' }, message ?? '');
  const input = h('input', {
    id: 'repo',
    name: 'repo',
    type: 'text',
    inputmode: 'url',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'owner/repo 또는 GitHub 주소',
    'aria-describedby': 'form-status',
    required: true,
  });
  status.id = 'form-status';

  const form = h(
    'form',
    {
      class: 'start-form',
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        const repo = parseRepoInput(input.value);
        if (!repo) {
          status.textContent = '저장소를 읽을 수 없습니다. octocat/Hello-World 처럼 owner/repo 형태로 적어 주세요.';
          input.setAttribute('aria-invalid', 'true');
          input.focus();
          return;
        }
        input.removeAttribute('aria-invalid');
        actions.collect(repo);
      },
    },
    h('label', { for: 'repo', class: 'field-label' }, '공개 GitHub 저장소'),
    h('div', { class: 'field-row' }, input, h('button', { class: 'button primary', type: 'submit' }, '우리의 파도 만들기')),
    status,
  );

  const fileInput = h('input', {
    type: 'file',
    accept: 'application/json,.json',
    class: 'visually-hidden',
    id: 'file',
    onchange: (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) actions.openFile(file);
    },
  });

  const preview = h('div', { class: 'start-wave' });
  const resumeList = h('div', { class: 'resume', hidden: true });
  void actions.savedJobs().then((jobs) => {
    if (!jobs.length || !resumeList.isConnected) return;
    resumeList.hidden = false;
    resumeList.replaceChildren(
      h('p', { class: 'field-label' }, '남은 수집 이어받기'),
      ...jobs.map((j) =>
        // 저장 키는 입력한 이름에서 나오므로 입력한 이름으로 이어받고, 표시는 GitHub의 이름으로 한다.
        h('button', { class: 'button', type: 'button', onclick: () => actions.collect(j.input) }, `${j.label} · ${j.commitCount.toLocaleString('ko-KR')}개 저장됨`),
      ),
    );
  }, () => undefined);
  root.replaceChildren(
    h(
      'div',
      { class: 'start' },
      h(
        'header',
        { class: 'start-head' },
        h('h1', { class: 'start-title' }, '함께 쌓은 시간, 우리만의 파도가 되다'),
        h('p', { class: 'lede' }, '커밋이 많던 주일수록 파도가 높습니다. 파도를 타며 그때의 기록을 읽어 보세요.'),
      ),
      preview,
      form,
      resumeList,
      h(
        'div',
        { class: 'start-alt' },
        h('button', { class: 'button', type: 'button', onclick: actions.openExample }, '예시로 둘러보기'),
        fileInput,
        h('label', { for: 'file', class: 'button quiet file-label' }, '회고 파일 열기'),
      ),
    ),
  );

  const width = Math.max(240, preview.clientWidth);
  const geometry = geometryFor(width, Math.round(Math.max(212, width * .4)));
  const scene = createSurfLayer(example, geometry, width * .38);
  scene.moveTo((example.highestBucket ?? 0) + .68);
  const motion = waterMotion(preview);
  preview.replaceChildren(scene.svg, motion.button);
  if (message) input.focus();
  return motion;
}

/**
 * 공유 링크(PRD §9). 기록 자체가 아니라 “같은 범위를 다시 수집하는 방법”을 담는다:
 * 저장소, 고정한 브랜치 이름·SHA, 관측 시각과 수집 기준 시각, 재현 규칙 버전.
 * 주소의 # 뒤에 두어 정적 호스트로 보내지 않는다.
 */
import { parseInstant } from './seoul-time';
import type { BranchTip, Snapshot } from './types';
import { SUPPORTED_RULE_VERSIONS } from './validate';

export interface ShareSpec {
  ruleVersion: string;
  owner: string;
  name: string;
  branches: BranchTip[];
  observedFrom: string;
  observedUntil: string;
  referenceTime: string;
}

/** 이보다 긴 링크는 만들지 않고 파일 보관을 권한다. 브랜치를 빼서 줄이지 않는다. */
export const MAX_LINK_LENGTH = 8000;

export type ShareLinkError =
  | { code: 'not-share-link' }
  | { code: 'invalid'; field: string }
  | { code: 'unsupported-rule-version'; version: string };

const SHA = /^[0-9a-f]{40}$/;
const NAME = /^[A-Za-z0-9._-]+$/;

export function shareSpecOf(s: Snapshot): ShareSpec {
  return {
    ruleVersion: s.ruleVersion,
    owner: s.repo.owner,
    name: s.repo.name,
    branches: s.branches.map((b) => ({ name: b.name, sha: b.sha })),
    observedFrom: s.observedFrom,
    observedUntil: s.observedUntil,
    referenceTime: s.referenceTime,
  };
}

/** `#share?…` 조각. 브랜치는 `b=이름~SHA`를 반복한다(이름에 ~가 있어도 마지막 ~로 나눈다). */
export function encodeShareHash(spec: ShareSpec): string {
  const q = new URLSearchParams();
  q.set('rule', spec.ruleVersion);
  q.set('repo', `${spec.owner}/${spec.name}`);
  q.set('from', spec.observedFrom);
  q.set('until', spec.observedUntil);
  q.set('ref', spec.referenceTime);
  for (const b of spec.branches) q.append('b', `${b.name}~${b.sha}`);
  return `#share?${q}`;
}

export function decodeShareHash(hash: string): { ok: true; spec: ShareSpec } | { ok: false; error: ShareLinkError } {
  const fail = (error: ShareLinkError) => ({ ok: false as const, error });
  if (!hash.startsWith('#share?')) return fail({ code: 'not-share-link' });
  let q: URLSearchParams;
  try {
    q = new URLSearchParams(hash.slice('#share?'.length));
  } catch {
    return fail({ code: 'invalid', field: 'query' });
  }
  const one = (k: string) => (q.getAll(k).length === 1 ? q.get(k)! : null);
  const rule = one('rule');
  if (!rule) return fail({ code: 'invalid', field: 'rule' });
  // 목록 밖의 규칙 버전은 열지 않는다. 최신 규칙으로 몰래 다시 계산하지 않는다.
  if (!(SUPPORTED_RULE_VERSIONS as readonly string[]).includes(rule)) return fail({ code: 'unsupported-rule-version', version: rule });

  const repo = one('repo')?.split('/');
  if (!repo || repo.length !== 2 || !NAME.test(repo[0]!) || !NAME.test(repo[1]!)) return fail({ code: 'invalid', field: 'repo' });

  const times: Record<'from' | 'until' | 'ref', string> = { from: '', until: '', ref: '' };
  for (const k of ['from', 'until', 'ref'] as const) {
    const v = one(k);
    if (!v || Number.isNaN(parseInstant(v))) return fail({ code: 'invalid', field: k });
    times[k] = v;
  }

  const branches: BranchTip[] = [];
  for (const raw of q.getAll('b')) {
    const at = raw.lastIndexOf('~');
    const name = raw.slice(0, at);
    const sha = raw.slice(at + 1);
    if (at <= 0 || !SHA.test(sha) || branches.some((b) => b.name === name)) return fail({ code: 'invalid', field: 'branches' });
    branches.push({ name, sha });
  }
  if (branches.length === 0) return fail({ code: 'invalid', field: 'branches' });

  return {
    ok: true,
    spec: { ruleVersion: rule, owner: repo[0]!, name: repo[1]!, branches, observedFrom: times.from, observedUntil: times.until, referenceTime: times.ref },
  };
}

/** 같은 범위는 같은 키: 이어받기 저장 키에 쓴다. */
export function shareKey(spec: ShareSpec): string {
  let h = 0x811c9dc5;
  const text = `${spec.ruleVersion}|${spec.referenceTime}|${spec.branches.map((b) => `${b.name}~${b.sha}`).join(',')}`;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `link:${spec.owner}/${spec.name}:${h.toString(36)}`.toLowerCase();
}

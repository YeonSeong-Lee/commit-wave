import { parseInstant } from './seoul-time';
import { SNAPSHOT_FORMAT, SNAPSHOT_FORMAT_VERSION, type CommitRecord, type Snapshot } from './types';

/** 지원하는 재현 규칙 버전(PRD §9). 목록 밖이면 열지 않는다. */
export const SUPPORTED_RULE_VERSIONS = ['wave-v1'] as const;

/**
 * 오류는 코드로 구분한다. 한국어 안내 문구는 화면에서 코드로 고른다(PRD §8).
 */
export type SnapshotError =
  | { code: 'not-object' }
  | { code: 'unknown-format' }
  | { code: 'unsupported-format-version'; version: unknown }
  | { code: 'unsupported-rule-version'; version: unknown }
  | { code: 'invalid-field'; field: string }
  | { code: 'duplicate-sha'; sha: string }
  | { code: 'missing-parent'; sha: string; parent: string }
  | { code: 'missing-branch-tip'; branch: string; sha: string }
  | { code: 'unreachable-commit'; sha: string }
  | { code: 'cycle' };

export type ValidationResult = { ok: true; snapshot: Snapshot } | { ok: false; error: SnapshotError };

const SHA = /^[0-9a-f]{40}$/;

const isString = (v: unknown): v is string => typeof v === 'string';

/**
 * 회고 파일·번들 예시를 본편으로 열기 전에 구조적 완전성을 검사한다.
 * 원본과의 암호학적 진위를 보증하지 않는다(PRD §9).
 */
export function validateSnapshot(input: unknown): ValidationResult {
  const fail = (error: SnapshotError): ValidationResult => ({ ok: false, error });
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return fail({ code: 'not-object' });
  const s = input as Record<string, unknown>;

  if (s.format !== SNAPSHOT_FORMAT) return fail({ code: 'unknown-format' });
  if (s.formatVersion !== SNAPSHOT_FORMAT_VERSION) {
    return fail({ code: 'unsupported-format-version', version: s.formatVersion });
  }
  if (!(SUPPORTED_RULE_VERSIONS as readonly unknown[]).includes(s.ruleVersion)) {
    return fail({ code: 'unsupported-rule-version', version: s.ruleVersion });
  }

  const repo = s.repo as Record<string, unknown> | undefined;
  if (!repo || !isString(repo.owner) || !repo.owner || !isString(repo.name) || !repo.name) {
    return fail({ code: 'invalid-field', field: 'repo' });
  }
  for (const field of ['observedFrom', 'observedUntil', 'referenceTime'] as const) {
    if (!isString(s[field]) || Number.isNaN(parseInstant(s[field]))) return fail({ code: 'invalid-field', field });
  }

  if (!Array.isArray(s.branches) || s.branches.length === 0) return fail({ code: 'invalid-field', field: 'branches' });
  const branchNames = new Set<string>();
  for (const b of s.branches as unknown[]) {
    const br = b as Record<string, unknown> | null;
    if (!br || !isString(br.name) || !br.name || !isString(br.sha) || !SHA.test(br.sha) || branchNames.has(br.name)) {
      return fail({ code: 'invalid-field', field: 'branches' });
    }
    branchNames.add(br.name);
  }

  if (!Array.isArray(s.commits)) return fail({ code: 'invalid-field', field: 'commits' });
  const bySha = new Map<string, CommitRecord>();
  for (const c of s.commits as unknown[]) {
    const r = c as Record<string, unknown> | null;
    if (
      !r ||
      !isString(r.sha) ||
      !SHA.test(r.sha) ||
      !Array.isArray(r.parents) ||
      !r.parents.every((p) => isString(p) && SHA.test(p)) ||
      !isString(r.message) ||
      !isString(r.authorName) ||
      !isString(r.authorDate) ||
      !isString(r.committerDate)
    ) {
      return fail({ code: 'invalid-field', field: 'commits' });
    }
    if (bySha.has(r.sha)) return fail({ code: 'duplicate-sha', sha: r.sha });
    bySha.set(r.sha, r as unknown as CommitRecord);
  }

  for (const c of bySha.values()) {
    for (const p of c.parents) if (!bySha.has(p)) return fail({ code: 'missing-parent', sha: c.sha, parent: p });
  }
  const snapshot = input as Snapshot;
  for (const b of snapshot.branches) {
    if (!bySha.has(b.sha)) return fail({ code: 'missing-branch-tip', branch: b.name, sha: b.sha });
  }

  // 모든 기록이 어떤 고정 SHA에서 도달해야 한다(범위와 무관한 기록 거부).
  const reached = new Set<string>();
  const stack = snapshot.branches.map((b) => b.sha);
  while (stack.length) {
    const sha = stack.pop()!;
    if (reached.has(sha)) continue;
    reached.add(sha);
    for (const p of bySha.get(sha)!.parents) stack.push(p);
  }
  for (const sha of bySha.keys()) if (!reached.has(sha)) return fail({ code: 'unreachable-commit', sha });

  if (hasCycle(bySha)) return fail({ code: 'cycle' });
  return { ok: true, snapshot };
}

function hasCycle(bySha: Map<string, CommitRecord>): boolean {
  // Kahn: 자식 수가 0인 기록부터 지워 나가며, 남는 기록이 있으면 순환이다.
  const childCount = new Map<string, number>();
  for (const sha of bySha.keys()) childCount.set(sha, 0);
  for (const c of bySha.values()) for (const p of new Set(c.parents)) childCount.set(p, childCount.get(p)! + 1);
  const queue = [...bySha.keys()].filter((sha) => childCount.get(sha) === 0);
  let removed = 0;
  while (queue.length) {
    const sha = queue.pop()!;
    removed++;
    for (const p of new Set(bySha.get(sha)!.parents)) {
      const n = childCount.get(p)! - 1;
      childCount.set(p, n);
      if (n === 0) queue.push(p);
    }
  }
  return removed !== bySha.size;
}

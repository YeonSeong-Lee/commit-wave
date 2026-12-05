import type { CommitRecord, Snapshot } from './types';

export function shaOf(n: number): string {
  return n.toString(16).padStart(40, '0');
}

/** 결정적인 의사 난수(mulberry32). 무작위 분포 검사를 재현 가능하게 한다. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CommitSpec {
  authorDate: string;
  committerDate?: string;
  message?: string;
  sha?: string;
}

/** 주어진 시각들로 한 줄 이력을 만든다(앞 기록이 부모). */
export function linearSnapshot(specs: CommitSpec[], referenceTime = '2026-12-03T00:00:00Z'): Snapshot {
  const commits: CommitRecord[] = specs.map((s, i) => ({
    sha: s.sha ?? shaOf(i + 1),
    parents: [],
    message: s.message ?? `기록 ${i + 1}`,
    authorName: '테스트',
    authorDate: s.authorDate,
    committerDate: s.committerDate ?? s.authorDate,
  }));
  commits.forEach((c, i) => {
    if (i > 0) c.parents = [commits[i - 1]!.sha];
  });
  return {
    format: 'commit-wave-retrospective',
    formatVersion: 1,
    ruleVersion: 'wave-v1',
    repo: { owner: 'test', name: 'repo' },
    branches: commits.length ? [{ name: 'main', sha: commits[commits.length - 1]!.sha }] : [],
    observedFrom: referenceTime,
    observedUntil: referenceTime,
    referenceTime,
    commits,
  };
}

/** 한국 시간 날짜 문자열(YYYY-MM-DD)과 시:분으로 ISO 시각을 만든다. */
export function kst(date: string, time = '12:00'): string {
  return `${date}T${time}:00+09:00`;
}

/** 한국 시간 기준 시작일로부터 dayOffset일 뒤 정오. */
export function kstDay(start: string, dayOffset: number, time = '12:00'): string {
  const ms = Date.parse(kst(start, time)) + dayOffset * 86_400_000;
  return new Date(ms).toISOString();
}

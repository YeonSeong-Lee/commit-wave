import { describe, expect, it } from 'vitest';
import type { CommitRecord } from '../domain/types';
import { rng, shaOf } from '../domain/test-helpers';
import { branchMembership } from '../domain/retrospective';
import { Collection, MAX_COMMITS, newJob, pinnedJob, runCollection, type CollectDeps, type JobStore } from './collector';
import { shareSpecOf } from '../domain/share-link';
import { fakeGitHub, memoryStore, type FakeOptions, type FakeRepo } from './fake-github';
import { CollectFailure, checkNextUrl, nextLink, rateLimitUntil } from './github';

const NOW = Date.parse('2026-12-05T00:00:00Z');

/** 병합이 있는 무작위 DAG와 브랜치. */
function randomRepo(seed: number, size: number, branchCount: number): FakeRepo {
  const rand = rng(seed);
  const commits: CommitRecord[] = [];
  const t0 = Date.parse('2025-01-01T00:00:00Z');
  for (let i = 0; i < size; i++) {
    const parents: string[] = [];
    // 대부분은 바로 앞 기록을 잇고, 가끔 최근 기록에서 갈라진다(곁가지는 다른 브랜치의 끝이 된다).
    const back = rand() < 0.85 ? 0 : Math.floor(rand() * Math.min(i, 12));
    if (i > 0) parents.push(commits[Math.max(0, i - 1 - back)]!.sha);
    if (i > 2 && rand() < 0.15) {
      const p = commits[Math.floor(rand() * i)]!.sha;
      if (!parents.includes(p)) parents.push(p);
    }
    const date = new Date(t0 + i * 3_600_000 + Math.floor(rand() * 1_000_000)).toISOString();
    commits.push({ sha: shaOf(i + 1), parents, message: `기록 ${i + 1}`, authorName: '검사', authorDate: date, committerDate: date });
  }
  const branches = [{ name: 'main', sha: commits[size - 1]!.sha }];
  for (let b = 1; b < branchCount; b++) {
    branches.push({ name: `feature/${String.fromCharCode(97 + ((b * 7) % 26))}-${b}`, sha: commits[Math.floor(rand() * size)]!.sha });
  }
  return { owner: 'Fixture', name: 'Wave', id: 4242, defaultBranch: 'main', commits, branches };
}

function deps(fetch: CollectDeps['fetch'], store: JobStore): CollectDeps {
  return { fetch, store, now: () => NOW, serverTime: async () => '2026-12-05T00:00:00.000Z' };
}

async function collect(repo: FakeRepo, opt: FakeOptions = {}) {
  const gh = fakeGitHub(repo, opt);
  const store = memoryStore();
  const c = new Collection(newJob('fixture', 'wave'), []);
  await runCollection(c, deps(gh.fetch, store));
  return { snapshot: c.snapshot(), gh, store, job: c.job };
}

/** 조기 종료 없이 모든 브랜치를 끝까지 읽은 결과(기준값). */
function fullRead(repo: FakeRepo) {
  const bySha = new Map(repo.commits.map((c) => [c.sha, c]));
  const seen = new Set<string>();
  const stack = repo.branches.map((b) => b.sha);
  while (stack.length) {
    const s = stack.pop()!;
    if (!seen.has(s)) {
      seen.add(s);
      stack.push(...bySha.get(s)!.parents);
    }
  }
  return [...seen].sort();
}

async function failure(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof CollectFailure) return e.error;
    throw e;
  }
  throw new Error('expected failure');
}

describe('수집 (C01·C05)', () => {
  it('조기 종료해도 끝까지 읽은 결과와 같은 기록·포함 브랜치를 얻는다', async () => {
    let early = 0;
    let naiveTotal = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const repo = randomRepo(seed, 150 + seed * 40, 2 + (seed % 7));
      const { snapshot, gh } = await collect(repo);
      expect(snapshot.commits.map((c) => c.sha)).toEqual(fullRead(repo));
      expect(snapshot.repo).toEqual({ owner: 'Fixture', name: 'Wave' });
      // 공유 이력을 브랜치 수만큼 다시 받지 않는다: 기본 브랜치 뒤의 요청은 짧다.
      const commitRequests = gh.log.filter((u) => u.includes('/commits')).length;
      const naive = repo.branches.reduce((n, b) => n + Math.ceil(fullRead({ ...repo, branches: [b] }).length / 100), 0);
      expect(commitRequests).toBeLessThanOrEqual(naive);
      early += commitRequests;
      naiveTotal += naive;
    }
    // 공유 이력이 있으면 실제로 요청이 줄어야 조기 종료를 검사한 것이다.
    expect(early).toBeLessThan(naiveTotal * 0.6);
  });

  it('브랜치 순서를 바꿔도 기록 집합과 포함 브랜치가 같다', async () => {
    const repo = randomRepo(77, 420, 8);
    const a = await collect(repo);
    const shuffled = { ...repo, branches: [...repo.branches].reverse() };
    const b = await collect(shuffled);
    expect(b.snapshot.commits.map((c) => c.sha)).toEqual(a.snapshot.commits.map((c) => c.sha));
    const membership = (s: typeof a.snapshot) =>
      [...branchMembership(s).entries()].map(([sha, names]) => [sha, [...names].sort()]).sort();
    expect(membership(b.snapshot)).toEqual(membership(a.snapshot));
  });

  it('고정 SHA가 이미 완료 집합에 있으면 그 브랜치는 요청하지 않는다', async () => {
    const repo = randomRepo(5, 250, 1);
    // main의 첫 부모를 따라 50단계 내려간 기록 = main을 다 읽으면 완료 집합에 있다.
    const bySha = new Map(repo.commits.map((c) => [c.sha, c]));
    let old = repo.branches[0]!.sha;
    for (let k = 0; k < 50; k++) old = bySha.get(old)!.parents[0]!;
    repo.branches.push({ name: 'old-release', sha: old });
    const { gh, snapshot } = await collect(repo);
    expect(snapshot.branches.map((b) => b.name)).toContain('old-release');
    expect(gh.log.filter((u) => u.includes(`sha=${old}`))).toEqual([]);
  });

  it('브랜치 목록은 끝까지 읽고, 이름 경로의 다음 페이지도 따른다', async () => {
    const repo = randomRepo(9, 120, 5);
    const { snapshot, gh } = await collect(repo, { branchPageSize: 2, linkStyle: 'name' });
    expect(snapshot.branches).toHaveLength(5);
    expect(gh.log.filter((u) => u.includes('/branches'))).toHaveLength(3);
  });

  it('잘못된 출처·SHA·리소스의 다음 페이지는 따라가지 않는다', async () => {
    const repo = randomRepo(3, 260, 1);
    const cases: Array<(u: string) => string> = [
      (u) => u.replace('https://api.github.com', 'https://evil.example'),
      (u) => u.replace(/sha=[0-9a-f]+/, `sha=${shaOf(1)}`),
      (u) => u.replace('/commits', '/pulls'),
      (u) => u.replace('/repositories/4242', '/repositories/1'),
      (u) => `${u}&author=someone`,
    ];
    for (const tamperNext of cases) {
      const err = await failure(collect(repo, { tamperNext }));
      expect(err.code).toBe('invalid-response');
    }
  });

  it('상한을 넘으면 일부로 회고를 만들지 않고 멈춘다', async () => {
    const repo = randomRepo(1, 50, 1);
    // 상한 검사를 빠르게 하려고 기록 수만 부풀린다.
    const gh = fakeGitHub(repo);
    const store = memoryStore();
    const job = newJob('fixture', 'wave');
    const c = new Collection(job, Array.from({ length: MAX_COMMITS - 10 }, (_, i) => ({
      sha: (i + 1_000_000).toString(16).padStart(40, 'f'), parents: [], message: '', authorName: '', authorDate: '', committerDate: '',
    })));
    expect((await failure(runCollection(c, deps(gh.fetch, store)))).code).toBe('too-large');
    expect(() => c.snapshot()).toThrow();
  });

  it('빈 저장소와 없는 저장소를 구별한다', async () => {
    const empty = { ...randomRepo(1, 1, 1), branches: [] };
    expect((await failure(collect(empty))).code).toBe('empty');
    const gh = fakeGitHub(randomRepo(1, 1, 1));
    const c = new Collection(newJob('nobody', 'nothing'), []);
    expect((await failure(runCollection(c, deps(gh.fetch, memoryStore())))).code).toBe('not-found');
  });

  it('이메일을 보관하지 않는다', async () => {
    const { snapshot } = await collect(randomRepo(2, 30, 1));
    expect(JSON.stringify(snapshot)).not.toContain('@example.com');
  });
});

describe('링크로 다시 수집 (F02)', () => {
  it('고정 범위를 다시 읽어 같은 회고 자료를 얻고, 브랜치 목록을 다시 묻지 않는다', async () => {
    const repo = randomRepo(21, 300, 6);
    const first = await collect(repo);
    // 공유 뒤 저장소에 새 커밋과 브랜치가 생겨도 링크의 범위는 그대로다.
    const later = structuredClone(repo);
    const tip = later.commits.at(-1)!;
    later.commits.push({ ...tip, sha: shaOf(9_000_001), parents: [tip.sha], message: '공유 뒤 기록' });
    later.branches[0]!.sha = shaOf(9_000_001);
    later.branches.push({ name: 'zz-new', sha: shaOf(9_000_001) });
    const gh = fakeGitHub(later);
    const c = new Collection(pinnedJob(shareSpecOf(first.snapshot)), []);
    await runCollection(c, deps(gh.fetch, memoryStore()));
    expect(c.snapshot()).toEqual(first.snapshot);
    expect(gh.log.some((u) => u.includes('/branches'))).toBe(false);
  });

  it('고정 SHA를 원본에서 찾을 수 없으면 최신 기록으로 대신하지 않는다', async () => {
    const repo = randomRepo(22, 80, 1);
    const spec = shareSpecOf((await collect(repo)).snapshot);
    const rewritten = { ...repo, branches: [{ name: 'main', sha: repo.commits[10]!.sha }] };
    const gh = fakeGitHub(rewritten);
    const missing = { ...spec, branches: [{ name: 'main', sha: shaOf(8_888_888) }] };
    const base = gh.fetch;
    const fetch = async (url: string) => (url.includes(`sha=${shaOf(8_888_888)}`) ? new Response('{"message":"No commit found for SHA"}', { status: 422 }) : base(url));
    const c = new Collection(pinnedJob(missing), []);
    expect((await failure(runCollection(c, deps(fetch, memoryStore())))).code).toBe('source-missing');
  });
});

describe('완전성 (C04)', () => {
  it('부모가 빠진 이력은 완료로 내지 않는다', async () => {
    const repo = randomRepo(11, 120, 1);
    repo.commits[40]!.parents = [shaOf(999_999)];
    const err = await failure(collect(repo));
    expect(err.code).toBe('incomplete');
  });
});

describe('관측 시각 (C03)', () => {
  it('관측 종료 시각은 마지막 브랜치 페이지를 받은 뒤에 잰다', async () => {
    const repo = randomRepo(12, 60, 5);
    const gh = fakeGitHub(repo, { branchPageSize: 2 });
    const calls: number[] = [];
    const c = new Collection(newJob('fixture', 'wave'), []);
    await runCollection(c, {
      ...deps(gh.fetch, memoryStore()),
      serverTime: async () => {
        calls.push(gh.log.length);
        return new Date(Date.UTC(2026, 11, 5, 0, 0, calls.length)).toISOString();
      },
    });
    const lastBranchRequest = gh.log.findLastIndex((u) => u.includes('/branches')) + 1;
    expect(calls).toEqual([1, lastBranchRequest]);
    expect(c.job.observedFrom).toBe('2026-12-05T00:00:01.000Z');
    expect(c.job.observedUntil).toBe('2026-12-05T00:00:02.000Z');
    expect(c.job.referenceTime).toBe(c.job.observedUntil);
  });
});

describe('복구 (C02)', () => {
  it('헤더 뒤 본문이 끊기면 같은 페이지부터 이어받는다', async () => {
    const repo = randomRepo(4, 330, 3);
    const gh = fakeGitHub(repo, { failBodyOnce: /page=3/ });
    const store = memoryStore();
    const first = new Collection(newJob('fixture', 'wave'), []);
    expect((await failure(runCollection(first, deps(gh.fetch, store)))).code).toBe('network');
    const failedUrl = gh.log.at(-1)!;

    // 새로고침: 저장본에서 다시 시작한다.
    const saved = (await store.load('fixture/wave'))!;
    expect(saved.job.next).toEqual({ kind: 'commits', url: failedUrl });
    const resumed = new Collection(saved.job, saved.records);
    const before = gh.log.length;
    await runCollection(resumed, deps(gh.fetch, store));
    expect(gh.log[before]).toBe(failedUrl);
    expect(resumed.snapshot().commits.map((c) => c.sha)).toEqual(fullRead(repo));
  });

  it('저장에 실패하면 다음 요청을 보내지 않는다', async () => {
    const repo = randomRepo(6, 330, 1);
    const gh = fakeGitHub(repo);
    const store = memoryStore({ failOnSave: 3 });
    const c = new Collection(newJob('fixture', 'wave'), []);
    expect((await failure(runCollection(c, deps(gh.fetch, store)))).code).toBe('storage');
    expect(gh.log).toHaveLength(3);
    // 마지막 저장본은 두 번째 요청까지의 상태다.
    expect((await store.load('fixture/wave'))!.job.requests).toBe(2);
    expect(c.job.requests).toBe(2);
  });
});

describe('한도 (C03)', () => {
  it('한도에 닿으면 초기화 시각을 저장하고, 그 전에는 요청하지 않는다', async () => {
    const repo = randomRepo(8, 330, 2);
    const reset = Math.floor(NOW / 1000) + 1800;
    const gh = fakeGitHub(repo, { remaining: 3, reset });
    const store = memoryStore();
    const c = new Collection(newJob('fixture', 'wave'), []);
    const err = await failure(runCollection(c, deps(gh.fetch, store)));
    expect(err).toEqual({ code: 'rate-limited', until: reset * 1000 });
    expect(gh.log).toHaveLength(3); // 남은 0을 알린 성공 응답 뒤에는 보내지 않는다.
    const saved = (await store.load('fixture/wave'))!;
    expect(saved.job.waitUntil).toBe(reset * 1000);
    const again = new Collection(saved.job, saved.records);
    expect((await failure(again.step(deps(gh.fetch, store)))).code).toBe('rate-limited');
    expect(gh.log).toHaveLength(3);
  });

  it('Retry-After와 초기화 시각 중 늦은 쪽까지 기다린다', () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(rateLimitUntil(403, h({ 'retry-after': '120', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / 1000 + 60) }), NOW)).toBe(NOW + 120_000);
    expect(rateLimitUntil(403, h({ 'retry-after': '30', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / 1000 + 600) }), NOW)).toBe(NOW + 600_000);
    expect(rateLimitUntil(429, h({}), NOW)).toBe(NOW + 60_000);
    // 한도 신호 없는 403은 한도가 아니다(접근 불가).
    expect(rateLimitUntil(403, h({ 'x-ratelimit-remaining': '41' }), NOW)).toBeNull();
  });
});

describe('다음 페이지 검증', () => {
  const repo = { owner: 'octocat', name: 'Hello-World', id: 1296269 };
  const sha = '7fd1a60b01f91b314f59955a4e4d4e80d8edf11d';
  it('이름 경로와 숫자 ID 경로를 모두 받는다', () => {
    expect(checkNextUrl(`https://api.github.com/repositories/1296269/commits?sha=${sha}&per_page=100&page=2`, repo, { kind: 'commits', sha })).toContain('/repositories/');
    expect(checkNextUrl(`https://api.github.com/repos/Octocat/hello-world/commits?sha=${sha}&per_page=100&page=3`, repo, { kind: 'commits', sha })).toContain('page=3');
    expect(checkNextUrl('https://api.github.com/repositories/1296269/branches?per_page=100&page=2', repo, { kind: 'branches' })).toContain('page=2');
  });

  it('실제 응답의 Link 헤더를 따른다 (vitejs/vite, 2026-12-05 관측)', () => {
    const head = 'c126c33a8bf9d7b7ad0adce2a37d8b434c6a76c3';
    const header = `<https://api.github.com/repositories/257485422/commits?sha=${head}&per_page=100&page=2>; rel="next"`;
    const next = nextLink(header)!;
    expect(checkNextUrl(next, { owner: 'vitejs', name: 'vite', id: 257485422 }, { kind: 'commits', sha: head })).toBe(next);
  });
});

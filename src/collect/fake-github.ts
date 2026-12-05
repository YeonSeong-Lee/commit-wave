/**
 * 단위 검사용 가짜 GitHub. 실제 응답처럼 다음 페이지를 숫자 ID 경로(/repositories/{id}/…)로 돌려준다.
 */
import type { CommitRecord } from '../domain/types';
import type { Job, JobStore } from './collector';

export interface FakeRepo {
  owner: string;
  name: string;
  id: number;
  defaultBranch: string;
  commits: CommitRecord[];
  branches: Array<{ name: string; sha: string }>;
}

export interface FakeOptions {
  /** 이 URL 패턴의 다음 요청에서 헤더 수신 뒤 본문 실패를 일으킨다(1회). */
  failBodyOnce?: RegExp;
  /** 남은 한도. 0이 되면 403 + 초기화 시각. */
  remaining?: number;
  reset?: number;
  linkStyle?: 'id' | 'name';
  branchPageSize?: number;
  tamperNext?: (url: string) => string;
  /** 이름이 바뀐 저장소처럼, 이 옛 owner/name으로 물어도 저장소 정보를 돌려준다. */
  alias?: string;
}

function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { 'content-type': 'application/json', ...init.headers } });
}

/** 커밋 목록: sha에서 도달하는 기록을 작성 시각 내림차순으로(동률은 SHA). */
function reachable(repo: FakeRepo, tip: string): CommitRecord[] {
  const bySha = new Map(repo.commits.map((c) => [c.sha, c]));
  const seen = new Set<string>();
  const stack = [tip];
  while (stack.length) {
    const s = stack.pop()!;
    if (seen.has(s)) continue;
    seen.add(s);
    // 없는 부모(얕은 복제·손상된 자료)는 목록에 나오지 않는다.
    stack.push(...(bySha.get(s)?.parents ?? []));
  }
  return [...seen]
    .filter((s) => bySha.has(s))
    .map((s) => bySha.get(s)!)
    .sort((a, b) => (a.sha === tip ? -1 : b.sha === tip ? 1 : b.committerDate.localeCompare(a.committerDate) || a.sha.localeCompare(b.sha)));
}

export function fakeGitHub(repo: FakeRepo, opt: FakeOptions = {}) {
  const log: string[] = [];
  let remaining = opt.remaining ?? 1000;
  let failBody = opt.failBodyOnce ?? null;
  const pageSize = 100;
  const base = `https://api.github.com`;
  const nextUrl = (kind: string, params: URLSearchParams) => {
    const path = opt.linkStyle === 'name' ? `/repos/${repo.owner}/${repo.name}/${kind}` : `/repositories/${repo.id}/${kind}`;
    const url = `${base}${path}?${params}`;
    return opt.tamperNext ? opt.tamperNext(url) : url;
  };
  const rateHeaders = () => ({ 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(opt.reset ?? 2_000_000_000) });

  const fetch = async (raw: string): Promise<Response> => {
    log.push(raw);
    const url = new URL(raw);
    if (remaining <= 0) return json({ message: 'API rate limit exceeded' }, { status: 403, headers: rateHeaders() });
    remaining--;
    const fail = failBody && failBody.test(raw);
    if (fail) failBody = null;
    const respond = (body: unknown, headers: Record<string, string> = {}) => {
      if (!fail) return json(body, { headers: { ...rateHeaders(), ...headers } });
      // 헤더는 왔지만 본문 수신이 끊긴 응답.
      const stream = new ReadableStream({ start: (c) => c.error(new TypeError('network')) });
      return new Response(stream, { status: 200, headers: { ...rateHeaders(), ...headers } });
    };
    const p = url.pathname;
    const isRepo = (kind: string) =>
      p.toLowerCase() === `/repos/${repo.owner}/${repo.name}/${kind}`.toLowerCase() || p === `/repositories/${repo.id}/${kind}`;
    if (p.toLowerCase() === `/repos/${repo.owner}/${repo.name}`.toLowerCase() || (opt.alias && p.toLowerCase() === `/repos/${opt.alias}`)) {
      return respond({ id: repo.id, name: repo.name, owner: { login: repo.owner }, default_branch: repo.defaultBranch });
    }
    const page = Number(url.searchParams.get('page') ?? '1');
    if (isRepo('branches')) {
      const size = opt.branchPageSize ?? pageSize;
      const all = repo.branches.map((b) => ({ name: b.name, commit: { sha: b.sha } }));
      const items = all.slice((page - 1) * size, page * size);
      const headers: Record<string, string> = {};
      if (page * size < all.length) {
        headers.link = `<${nextUrl('branches', new URLSearchParams({ per_page: '100', page: String(page + 1) }))}>; rel="next"`;
      }
      return respond(items, headers);
    }
    if (isRepo('commits')) {
      const sha = url.searchParams.get('sha')!;
      const list = reachable(repo, sha);
      const items = list.slice((page - 1) * pageSize, page * pageSize).map((c) => ({
        sha: c.sha,
        parents: c.parents.map((s) => ({ sha: s })),
        commit: { message: c.message, author: { name: c.authorName, email: 'x@example.com', date: c.authorDate }, committer: { date: c.committerDate } },
      }));
      const headers: Record<string, string> = {};
      if (page * pageSize < list.length) {
        headers.link = `<${nextUrl('commits', new URLSearchParams({ sha, per_page: '100', page: String(page + 1) }))}>; rel="next"`;
      }
      return respond(items, headers);
    }
    return json({ message: 'Not Found' }, { status: 404 });
  };
  return { fetch, log };
}

export function memoryStore(opt: { failOnSave?: number } = {}): JobStore & { saves: number; data: Map<string, { job: Job; records: Map<string, CommitRecord> }> } {
  const data = new Map<string, { job: Job; records: Map<string, CommitRecord> }>();
  const store = {
    saves: 0,
    data,
    async save(job: Job, added: CommitRecord[]) {
      store.saves++;
      if (opt.failOnSave === store.saves) throw new Error('quota');
      const entry = data.get(job.key) ?? { job, records: new Map() };
      entry.job = structuredClone(job);
      for (const r of added) entry.records.set(r.sha, r);
      data.set(job.key, entry);
    },
    async load(key: string) {
      const e = data.get(key);
      return e ? { job: structuredClone(e.job), records: [...e.records.values()] } : null;
    },
    async remove(key: string) {
      data.delete(key);
    },
    async list() {
      return [...data.values()].map((e) => e.job);
    },
  };
  return store;
}

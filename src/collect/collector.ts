/**
 * 저장소 수집(PRD §8). 한 번의 step은 요청 하나와 저장 하나다.
 * 상태(Job)는 직렬화할 수 있고, 저장에 성공한 상태에서만 다음 요청을 보낸다.
 * 그래서 새로고침·네트워크 실패·한도 대기 뒤에도 마지막 저장본의 같은 다음 페이지부터 이어받는다.
 */
import { WAVE_V1 } from '../domain/retrospective';
import { SNAPSHOT_FORMAT, SNAPSHOT_FORMAT_VERSION, type BranchTip, type CommitRecord, type Snapshot } from '../domain/types';
import { validateSnapshot } from '../domain/validate';
import { shareKey, type ShareSpec } from '../domain/share-link';
import {
  branchesUrl,
  checkNextUrl,
  CollectFailure,
  commitsUrl,
  getJson,
  repoUrl,
  type FetchLike,
  type RateInfo,
  type RepoIdentity,
} from './github';

/** 지원 범위 상한(PRD §8). */
export const MAX_COMMITS = 20_000;

export type Step =
  | { kind: 'repo' }
  | { kind: 'branches'; url: string }
  | { kind: 'commits'; url: string }
  | { kind: 'done' };

export interface Job {
  v: 1;
  /** 저장 키: 입력한 owner/name의 소문자. */
  key: string;
  input: { owner: string; name: string };
  /** 공유 링크로 연 수집: 브랜치·시각을 링크의 값으로 고정하고 브랜치 목록을 다시 읽지 않는다. */
  pinned?: boolean;
  /** 링크의 재현 규칙 버전(고정 수집만). 이어받을 때 같은 링크 키를 다시 만든다. */
  ruleVersion?: string;
  repo: (RepoIdentity & { defaultBranch: string }) | null;
  observedFrom: string | null;
  observedUntil: string | null;
  referenceTime: string | null;
  /** 고정한 브랜치 이름·SHA. 브랜치 목록을 다 읽은 뒤에는 바뀌지 않는다. */
  branches: BranchTip[];
  /** 읽을 순서가 남은 브랜치 이름(현재 브랜치 제외). */
  queue: string[];
  /** 읽고 있는 브랜치와 그 브랜치에서 읽은 SHA. 완료 집합과 분리해 둔다. */
  current: { name: string; sha: string; read: string[] } | null;
  /** 완료 집합: 조상까지 모두 갖춘 기록(PRD §8-2). */
  complete: string[];
  next: Step;
  pages: number;
  requests: number;
  commitCount: number;
  rate: RateInfo | null;
  /** 한도 대기(epoch ms). 새로고침 뒤에도 유지한다. */
  waitUntil: number | null;
}

/** 진행 저장소. 한 step의 상태와 새 기록을 한 트랜잭션으로 저장한다. */
export interface JobStore {
  save(job: Job, newRecords: CommitRecord[]): Promise<void>;
  load(key: string): Promise<{ job: Job; records: CommitRecord[] } | null>;
  remove(key: string): Promise<void>;
  list(): Promise<Job[]>;
}

export interface CollectDeps {
  fetch: FetchLike;
  store: JobStore;
  /** 기기 시계(대기 시각 계산용). */
  now: () => number;
  /** 서버 시계(ISO). 브라우저에서는 같은 출처 응답의 Date 헤더를 쓴다. */
  serverTime: () => Promise<string>;
  signal?: AbortSignal;
}

export function jobKey(owner: string, name: string): string {
  return `${owner}/${name}`.toLowerCase();
}

/** 공유 링크의 고정 범위로 수집을 만든다(PRD §9). 저장소 확인 뒤 바로 고정 SHA부터 읽는다. */
export function pinnedJob(spec: ShareSpec): Job {
  return {
    ...newJob(spec.owner, spec.name),
    key: shareKey(spec),
    pinned: true,
    ruleVersion: spec.ruleVersion,
    branches: spec.branches.map((b) => ({ ...b })),
    observedFrom: spec.observedFrom,
    observedUntil: spec.observedUntil,
    referenceTime: spec.referenceTime,
  };
}

export function newJob(owner: string, name: string): Job {
  return {
    v: 1,
    key: jobKey(owner, name),
    input: { owner, name },
    repo: null,
    observedFrom: null,
    observedUntil: null,
    referenceTime: null,
    branches: [],
    queue: [],
    current: null,
    complete: [],
    next: { kind: 'repo' },
    pages: 0,
    requests: 0,
    commitCount: 0,
    rate: null,
    waitUntil: null,
  };
}

interface ApiRepo {
  id: number;
  name: string;
  owner: { login: string };
  default_branch: string;
}
interface ApiBranch {
  name: string;
  commit: { sha: string };
}
interface ApiCommit {
  sha: string;
  parents: Array<{ sha: string }>;
  commit: {
    message: string;
    author: { name?: string | null; date?: string | null } | null;
    committer: { date?: string | null } | null;
  };
}

const SHA = /^[0-9a-f]{40}$/;

function invalid(detail: string): never {
  throw new CollectFailure({ code: 'invalid-response', detail });
}

/** 기본 브랜치 먼저, 나머지는 이름 사전순(PRD §8-1). */
export function branchOrder(branches: readonly BranchTip[], defaultBranch: string): string[] {
  const rest = branches.map((b) => b.name).filter((n) => n !== defaultBranch).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return branches.some((b) => b.name === defaultBranch) ? [defaultBranch, ...rest] : rest;
}

function toRecord(c: ApiCommit): CommitRecord {
  if (!c || typeof c.sha !== 'string' || !SHA.test(c.sha) || !Array.isArray(c.parents) || !c.commit) invalid('commit-shape');
  const parents = c.parents.map((p) => p?.sha);
  if (!parents.every((p): p is string => typeof p === 'string' && SHA.test(p))) invalid('commit-parents');
  // 이메일은 보관하지 않는다(PRD §9).
  return {
    sha: c.sha,
    parents,
    message: typeof c.commit.message === 'string' ? c.commit.message : '',
    authorName: c.commit.author?.name ?? '',
    authorDate: c.commit.author?.date ?? '',
    committerDate: c.commit.committer?.date ?? '',
  };
}

/**
 * 진행 중인 수집. records는 이 저장소에서 읽은 모든 기록(저장된 것)이다.
 */
export class Collection {
  private readonly records: Map<string, CommitRecord>;
  private readonly completeSet: Set<string>;

  constructor(
    public job: Job,
    records: Iterable<CommitRecord>,
  ) {
    this.records = new Map([...records].map((r) => [r.sha, r]));
    this.completeSet = new Set(job.complete);
  }

  get finished(): boolean {
    return this.job.next.kind === 'done';
  }

  /** 다음 브랜치로 넘어간다. 고정 SHA가 완료 집합에 있으면 요청 없이 완료(PRD §8-3). */
  private advance(job: Job, complete: ReadonlySet<string>): void {
    const repo = job.repo!;
    while (job.queue.length > 0) {
      const name = job.queue.shift()!;
      const tip = job.branches.find((b) => b.name === name)!;
      if (complete.has(tip.sha)) continue;
      job.current = { name, sha: tip.sha, read: [] };
      job.next = { kind: 'commits', url: commitsUrl(repo, tip.sha) };
      return;
    }
    job.current = null;
    job.next = { kind: 'done' };
  }

  /**
   * 요청 하나를 보내고, 결과를 저장한 뒤 상태를 바꾼다.
   * 저장이 실패하면 메모리 상태도 바꾸지 않아, 다음 요청이 나가지 않고 마지막 저장본이 그대로 남는다.
   */
  async step(deps: CollectDeps): Promise<void> {
    const { job } = this;
    if (job.next.kind === 'done') return;
    if (job.waitUntil !== null && deps.now() < job.waitUntil) {
      throw new CollectFailure({ code: 'rate-limited', until: job.waitUntil });
    }
    // 바뀐 상태는 사본에서 만들고, 저장에 성공한 뒤에만 반영한다.
    const next: Job = structuredClone(job);
    next.waitUntil = null;
    const added: CommitRecord[] = [];
    const nextComplete = new Set<string>();

    const opts = { signal: deps.signal, now: deps.now };
    let rate: RateInfo | null = null;
    try {
      if (job.next.kind === 'repo') {
        const res = await getJson<ApiRepo>(deps.fetch, repoUrl(job.input.owner, job.input.name), opts);
        rate = res.rate;
        const d = res.data;
        if (!d || typeof d.id !== 'number' || typeof d.name !== 'string' || typeof d.owner?.login !== 'string' || typeof d.default_branch !== 'string') {
          invalid('repo-shape');
        }
        // 표기는 입력이 아니라 GitHub가 돌려준 이름을 쓴다.
        next.repo = { owner: d.owner.login, name: d.name, id: d.id, defaultBranch: d.default_branch };
        if (job.pinned) {
          // 링크의 브랜치 SHA와 시각을 그대로 쓴다. 지금의 브랜치 목록으로 바꾸지 않는다.
          next.queue = branchOrder(next.branches, next.repo.defaultBranch);
          this.advance(next, this.completeSet);
        } else {
          next.observedFrom = await deps.serverTime();
          next.next = { kind: 'branches', url: branchesUrl(next.repo) };
        }
      } else if (job.next.kind === 'branches') {
        const res = await getJson<ApiBranch[]>(deps.fetch, job.next.url, opts);
        rate = res.rate;
        if (!Array.isArray(res.data)) invalid('branches-shape');
        for (const b of res.data) {
          if (!b || typeof b.name !== 'string' || typeof b.commit?.sha !== 'string' || !SHA.test(b.commit.sha)) invalid('branch-shape');
          if (next.branches.some((x) => x.name === b.name)) invalid('branch-duplicate');
          next.branches.push({ name: b.name, sha: b.commit.sha });
        }
        next.pages++;
        if (res.next) {
          next.next = { kind: 'branches', url: checkNextUrl(res.next, next.repo!, { kind: 'branches' }) };
        } else {
          // 마지막 브랜치 페이지의 본문을 받은 뒤의 시각을 관측 종료·수집 기준 시각으로 남긴다.
          const until = await deps.serverTime();
          next.observedUntil = until;
          next.referenceTime = until;
          if (next.branches.length === 0) throw new CollectFailure({ code: 'empty' });
          next.queue = branchOrder(next.branches, next.repo!.defaultBranch);
          this.advance(next, this.completeSet);
        }
      } else {
        const cur = next.current!;
        const res = await getJson<ApiCommit[]>(deps.fetch, job.next.url, opts);
        rate = res.rate;
        if (!Array.isArray(res.data)) invalid('commits-shape');
        if (cur.read.length === 0 && res.data[0]?.sha !== cur.sha) invalid('first-commit-is-not-pinned-sha');
        const readSet = new Set(cur.read);
        for (const item of res.data) {
          const rec = toRecord(item);
          if (readSet.has(rec.sha)) continue;
          readSet.add(rec.sha);
          cur.read.push(rec.sha);
          if (!this.records.has(rec.sha) && !added.some((a) => a.sha === rec.sha)) added.push(rec);
        }
        next.commitCount = this.records.size + added.length;
        if (next.commitCount > MAX_COMMITS) throw new CollectFailure({ code: 'too-large', limit: MAX_COMMITS });
        next.pages++;

        const lookup = (sha: string) => this.records.get(sha) ?? added.find((a) => a.sha === sha);
        // 조기 종료(PRD §8-4): 고정 SHA를 읽었고, 이 브랜치에서 읽은 기록의 부모가 모두 완료 집합 또는 읽은 기록에 있다.
        const closed =
          readSet.has(cur.sha) &&
          cur.read.every((sha) => lookup(sha)!.parents.every((p) => this.completeSet.has(p) || readSet.has(p)));
        if (closed || !res.next) {
          if (!closed) throw new CollectFailure({ code: 'incomplete', detail: `branch ${cur.name} ends with missing parents` });
          for (const sha of cur.read) nextComplete.add(sha);
          next.complete = [...job.complete, ...cur.read.filter((s) => !this.completeSet.has(s))];
          // 새 완료 집합으로 건너뛸 브랜치를 판단한다.
          this.advance(next, new Set([...this.completeSet, ...nextComplete]));
        } else {
          next.next = { kind: 'commits', url: checkNextUrl(res.next, next.repo!, { kind: 'commits', sha: cur.sha }) };
        }
      }
    } catch (e) {
      if (e instanceof CollectFailure && e.error.code === 'rate-limited') {
        // 대기 조건은 저장해 새로고침 뒤에도 유지한다.
        const waiting = { ...structuredClone(job), waitUntil: e.error.until, requests: job.requests + 1 };
        await this.persist(deps, waiting, []);
      }
      throw e;
    }

    next.requests = job.requests + 1;
    next.rate = rate;
    // 성공 응답이 남은 한도 0을 알리면, 실패할 요청을 보내지 않고 초기화 시각까지 기다린다.
    if (rate?.remaining === 0 && rate.reset !== null && next.next.kind !== 'done') next.waitUntil = rate.reset;
    await this.persist(deps, next, added);
    for (const r of added) this.records.set(r.sha, r);
    for (const sha of nextComplete) this.completeSet.add(sha);
  }

  private async persist(deps: CollectDeps, job: Job, added: CommitRecord[]): Promise<void> {
    try {
      await deps.store.save(job, added);
    } catch {
      throw new CollectFailure({ code: 'storage' });
    }
    this.job = job;
  }

  /** 완료 판정: 회고 파일과 같은 검증을 통과해야 본편으로 간다(PRD §8). */
  snapshot(): Snapshot {
    const { job } = this;
    if (job.next.kind !== 'done' || !job.repo || !job.observedFrom || !job.observedUntil || !job.referenceTime) {
      throw new CollectFailure({ code: 'incomplete', detail: 'not-finished' });
    }
    const commits = [...this.records.values()].sort((a, b) => (a.sha < b.sha ? -1 : 1));
    const snap: Snapshot = {
      format: SNAPSHOT_FORMAT,
      formatVersion: SNAPSHOT_FORMAT_VERSION,
      ruleVersion: WAVE_V1.version,
      repo: { owner: job.repo.owner, name: job.repo.name },
      branches: job.branches,
      observedFrom: job.observedFrom,
      observedUntil: job.observedUntil,
      referenceTime: job.referenceTime,
      commits,
    };
    const v = validateSnapshot(snap);
    if (!v.ok) throw new CollectFailure({ code: 'incomplete', detail: v.error.code });
    return v.snapshot;
  }
}

/** 끝나거나 실패할 때까지 step을 반복한다. 각 step이 저장된 뒤 onStep을 부른다. */
export async function runCollection(c: Collection, deps: CollectDeps, onStep?: (job: Job) => void): Promise<void> {
  while (!c.finished) {
    if (deps.signal?.aborted) throw new CollectFailure({ code: 'aborted' });
    await c.step(deps);
    onStep?.(c.job);
  }
}

/**
 * GitHub REST 호출 하나. 토큰 없이 공개 저장소만 읽는다(PRD §8).
 * 오류는 코드로 구분하고, 한국어 문구는 화면에서 고른다.
 */

export const API_ORIGIN = 'https://api.github.com';

export type CollectError =
  | { code: 'not-found' } // 주소 오류·저장소 부재·비공개
  | { code: 'source-missing' } // 링크가 고정한 기록(SHA)을 원본에서 찾을 수 없음
  | { code: 'empty' } // 브랜치·기록이 없는 저장소
  | { code: 'network' } // 연결 또는 본문 수신 실패: 같은 다음 페이지부터 다시
  | { code: 'rate-limited'; until: number } // 이 시각(epoch ms) 이후 이어받기
  | { code: 'too-large'; limit: number }
  | { code: 'invalid-response'; detail: string } // 출처·SHA·리소스·형식이 맞지 않음
  | { code: 'storage' } // 저장 실패: 다음 요청을 보내지 않는다
  | { code: 'incomplete'; detail: string } // 완료 검증 실패
  | { code: 'locked' } // 다른 탭이 같은 저장소를 수집 중
  | { code: 'aborted' };

export class CollectFailure extends Error {
  constructor(readonly error: CollectError) {
    super(error.code);
  }
}

export interface RateInfo {
  remaining: number | null;
  /** 한도 초기화 시각(epoch ms). */
  reset: number | null;
}

export interface ApiPage<T> {
  data: T;
  /** 검증 전의 다음 페이지 URL(rel="next"). */
  next: string | null;
  rate: RateInfo;
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

function num(v: string | null): number | null {
  if (v === null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function rateOf(headers: Headers): RateInfo {
  const reset = num(headers.get('x-ratelimit-reset'));
  return { remaining: num(headers.get('x-ratelimit-remaining')), reset: reset === null ? null : reset * 1000 };
}

/**
 * 한도 응답의 대기 시각. Retry-After와 초기화 시각이 함께 있으면 늦은 쪽을 쓴다.
 * 두 신호가 모두 없으면 한도 응답이 아니다(null).
 */
export function rateLimitUntil(status: number, headers: Headers, now: number): number | null {
  if (status !== 403 && status !== 429) return null;
  const retryAfter = num(headers.get('retry-after'));
  const { remaining, reset } = rateOf(headers);
  const candidates: number[] = [];
  if (retryAfter !== null) candidates.push(now + retryAfter * 1000);
  if (remaining === 0 && reset !== null) candidates.push(reset);
  if (candidates.length === 0) {
    // 2차 한도는 Retry-After 없이 올 수 있다. 문서 권고대로 최소 1분 기다린다.
    if (status === 429 || remaining === 0) return now + 60_000;
    return null;
  }
  return Math.max(...candidates);
}

export function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="([^"]+)"/.exec(part.trim());
    if (m && m[2]!.split(/\s+/).includes('next')) return m[1]!;
  }
  return null;
}

export async function getJson<T>(
  fetchImpl: FetchLike,
  url: string,
  options: { signal?: AbortSignal; now: () => number },
): Promise<ApiPage<T>> {
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: options.signal });
  } catch (e) {
    if (options.signal?.aborted) throw new CollectFailure({ code: 'aborted' });
    throw new CollectFailure({ code: 'network' });
  }
  const until = rateLimitUntil(res.status, res.headers, options.now());
  if (until !== null) throw new CollectFailure({ code: 'rate-limited', until });
  if (res.status === 404 || res.status === 451 || res.status === 403) throw new CollectFailure({ code: 'not-found' });
  if (res.status === 409) throw new CollectFailure({ code: 'empty' });
  // 커밋 목록의 sha가 저장소에 없으면 422다. 최신 기록으로 대신하지 않는다.
  if (res.status === 422) throw new CollectFailure({ code: 'source-missing' });
  if (res.status >= 500) throw new CollectFailure({ code: 'network' });
  if (!res.ok) throw new CollectFailure({ code: 'invalid-response', detail: `status ${res.status}` });
  let data: T;
  try {
    // 헤더를 받은 뒤에도 본문 수신은 실패할 수 있다.
    data = (await res.json()) as T;
  } catch {
    if (options.signal?.aborted) throw new CollectFailure({ code: 'aborted' });
    throw new CollectFailure({ code: 'network' });
  }
  return { data, next: nextLink(res.headers.get('link')), rate: rateOf(res.headers) };
}

export interface RepoIdentity {
  owner: string;
  name: string;
  id: number;
}

/**
 * GitHub가 준 다음 페이지 URL을 따라가기 전에 검증한다(PRD §8, LEARNINGS).
 * 이름 기반 /repos/{owner}/{name}/… 과 숫자 ID 기반 /repositories/{id}/… 를 모두 받는다.
 */
export function checkNextUrl(
  raw: string,
  repo: RepoIdentity,
  expected: { kind: 'branches' } | { kind: 'commits'; sha: string },
): string {
  const bad = (detail: string): never => {
    throw new CollectFailure({ code: 'invalid-response', detail });
  };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return bad('next-url');
  }
  if (url.origin !== API_ORIGIN || url.username || url.password || url.hash) bad('next-origin');
  const path = url.pathname.replace(/\/+$/, '');
  const byName = `/repos/${repo.owner}/${repo.name}/${expected.kind}`.toLowerCase();
  const byId = `/repositories/${repo.id}/${expected.kind}`;
  if (path.toLowerCase() !== byName && path !== byId) bad('next-resource');

  const allowed = expected.kind === 'commits' ? ['sha', 'per_page', 'page'] : ['per_page', 'page'];
  for (const key of url.searchParams.keys()) if (!allowed.includes(key)) bad(`next-query:${key}`);
  for (const key of allowed) if (url.searchParams.getAll(key).length !== 1) bad(`next-query:${key}`);
  if (url.searchParams.get('per_page') !== '100') bad('next-per-page');
  const page = url.searchParams.get('page')!;
  if (!/^[1-9][0-9]*$/.test(page) || Number(page) < 2) bad('next-page');
  if (expected.kind === 'commits' && url.searchParams.get('sha') !== expected.sha) bad('next-sha');
  return url.toString();
}

export function branchesUrl(repo: RepoIdentity): string {
  return `${API_ORIGIN}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/branches?per_page=100`;
}

export function commitsUrl(repo: RepoIdentity, sha: string): string {
  return `${API_ORIGIN}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/commits?sha=${sha}&per_page=100`;
}

export function repoUrl(owner: string, name: string): string {
  return `${API_ORIGIN}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { fakeGitHub, type FakeOptions, type FakeRepo } from '../../src/collect/fake-github';

function repoOf(size: number): FakeRepo {
  const commits = Array.from({ length: size }, (_, i) => {
    const date = new Date(Date.parse('2026-03-02T10:00:00+09:00') + i * 9 * 3_600_000).toISOString();
    return {
      sha: (i + 1).toString(16).padStart(40, '0'),
      parents: i ? [i.toString(16).padStart(40, '0')] : [],
      message: `기록 ${i + 1}\n\n본문`,
      authorName: '수집',
      authorDate: date,
      committerDate: date,
    };
  });
  return {
    owner: 'Surf',
    name: 'Board',
    id: 777,
    defaultBranch: 'main',
    commits,
    branches: [
      { name: 'main', sha: commits[size - 1]!.sha },
      { name: 'release/1.0', sha: commits[Math.floor(size / 2)]!.sha },
    ],
  };
}

interface Mock {
  log: string[];
  /** 다음 요청 하나를 끊는다(네트워크 실패). */
  abortNext?: RegExp;
  hold?: Promise<void>;
}

async function mockGitHub(target: Page | BrowserContext, repo: FakeRepo, options: FakeOptions = {}, mock: Mock = { log: [] }) {
  const gh = fakeGitHub(repo, options);
  await target.route('https://api.github.com/**', async (route) => {
    const url = route.request().url();
    mock.log.push(url);
    if (mock.abortNext?.test(url)) {
      mock.abortNext = undefined;
      return route.abort('connectionreset');
    }
    if (mock.hold) await mock.hold;
    const res = await gh.fetch(url);
    await route.fulfill({
      status: res.status,
      headers: { ...Object.fromEntries(res.headers), 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Link, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After' },
      body: await res.text(),
    });
  });
  return mock;
}

async function start(page: Page, repo: string) {
  await page.goto('/');
  await page.getByLabel('공개 GitHub 저장소').fill(repo);
  await page.getByRole('button', { name: '우리의 파도 만들기' }).click();
}

test('저장소를 수집해 회고로 들어간다', async ({ page }) => {
  const repo = repoOf(230);
  const mock = await mockGitHub(page, repo);
  await start(page, 'https://github.com/surf/board');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Board');
  await expect(page.locator('.hud-count strong')).toBeVisible({ timeout: 15_000 });
  // 1 저장소 + 1 브랜치 목록 + main 3페이지. release/1.0은 이미 완료 집합에 있어 요청하지 않는다.
  expect(mock.log).toHaveLength(5);
  expect(mock.log.some((u) => u.includes(repo.branches[1]!.sha))).toBe(false);
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  await expect(page.locator('.finale-facts')).toContainText('230개');
  // 완료 뒤 새로고침은 다시 수집하지 않는다.
  await expect(page).not.toHaveURL(/#repo=/);
});

test('연결이 끊기면 멈추고, 새로고침 뒤 저장한 페이지부터 이어받는다 (C02)', async ({ page }) => {
  const repo = repoOf(330);
  const mock = await mockGitHub(page, repo, {}, { log: [], abortNext: /page=3/ });
  await start(page, 'surf/board');
  await expect(page.getByRole('status')).toContainText('연결이 끊겼습니다');
  await expect(page.locator('.collect-facts')).toContainText('200개');
  // 저장본을 지우는 “처음부터 다시”는 이어받기로 풀리는 오류에서 보이지 않는다.
  await expect(page.getByRole('button', { name: '이어받기' })).toBeVisible();
  await expect(page.getByRole('button', { name: '처음부터 다시 수집' })).toBeHidden();
  const failed = mock.log.at(-1)!;
  const before = mock.log.length;

  await page.reload();
  await expect(page.locator('.hud-count strong')).toBeVisible({ timeout: 15_000 });
  const after = mock.log.slice(before);
  expect(after[0]).toBe(failed);
  expect(after.filter((u) => !u.includes('page=3') && !u.includes('page=4'))).toEqual([]);
});

test('한도에 닿으면 재개 시각을 알리고 요청을 멈춘다 (C03)', async ({ page }) => {
  const repo = repoOf(330);
  const reset = Math.floor(Date.now() / 1000) + 1800;
  const mock = await mockGitHub(page, repo, { remaining: 3, reset });
  await start(page, 'surf/board');
  await expect(page.getByRole('status')).toContainText('요청 한도에 닿았습니다');
  expect(mock.log).toHaveLength(3);
  await expect(page.getByRole('button', { name: '처음부터 다시 수집' })).toBeHidden();
  await page.reload();
  await expect(page.getByRole('status')).toContainText('요청 한도에 닿았습니다');
  expect(mock.log).toHaveLength(3);
});

test('두 탭에서 같은 저장소를 수집하지 않는다 (C06)', async ({ context }) => {
  let release!: () => void;
  const mock: Mock = { log: [], hold: new Promise<void>((r) => (release = r)) };
  await mockGitHub(context, repoOf(120), {}, mock);
  const a = await context.newPage();
  await start(a, 'surf/board');
  await expect.poll(() => mock.log.length).toBeGreaterThan(0);
  const b = await context.newPage();
  await b.goto('/#repo=surf/board');
  await expect(b.getByRole('status')).toContainText('다른 탭에서');
  release();
  await expect(a.locator('.hud-count strong')).toBeVisible({ timeout: 15_000 });
});

test('없는 저장소는 주소 확인을 안내한다', async ({ page }) => {
  await mockGitHub(page, repoOf(3));
  await start(page, 'nobody/nothing');
  await expect(page.getByRole('status')).toContainText('저장소를 찾을 수 없습니다');
  await expect(page.getByRole('button', { name: '이어받기' })).toBeHidden();
  await expect(page.getByRole('button', { name: '처음부터 다시 수집' })).toBeHidden();
});

test('빈 저장소는 이어받기 목록에 남지 않는다', async ({ page }) => {
  await mockGitHub(page, { ...repoOf(1), branches: [] });
  await start(page, 'surf/board');
  await expect(page.getByRole('status')).toContainText('아직 기록이 없습니다');
  await page.getByRole('button', { name: '처음으로' }).click();
  await expect(page.getByRole('button', { name: '예시로 둘러보기' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByText('남은 수집 이어받기')).toHaveCount(0);
});

test('이름이 바뀐 저장소도 시작 화면에서 같은 진행을 이어받는다', async ({ page }) => {
  const repo = repoOf(330);
  const mock = await mockGitHub(page, repo, { alias: 'old/name' }, { log: [], abortNext: /page=3/ });
  await start(page, 'old/name');
  await expect(page.getByRole('status')).toContainText('연결이 끊겼습니다');
  await page.goto('/');
  const resume = page.getByRole('button', { name: /Surf\/Board · 200개 저장됨/ });
  await resume.click();
  await expect(page.locator('.hud-count strong')).toBeVisible({ timeout: 15_000 });
  // 저장소 정보부터 다시 묻지 않는다: 이어받은 첫 요청은 끊긴 페이지다.
  const resumed = mock.log.slice(mock.log.findIndex((u) => u.includes('page=3')) + 1);
  expect(resumed[0]).toContain('page=3');
});

test('잘못된 수집 주소로 열어도 시작 화면이 뜬다', async ({ page }) => {
  await page.goto('/#repo=%E0%A4%A');
  await expect(page.getByRole('button', { name: '우리의 파도 만들기' })).toBeVisible();
});

test('링크를 복사해 열면 같은 범위를 다시 읽어 같은 회고가 된다 (F02)', async ({ page, context, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const repo = repoOf(230);
  const mock = await mockGitHub(context, repo);
  await start(page, 'surf/board');
  await expect(page.locator('.hud-count strong')).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  const facts = await page.locator('.finale-facts').innerText();
  await page.getByRole('button', { name: '링크 복사' }).click();
  await expect(page.locator('.share-status')).toContainText('링크를 복사했습니다');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('#share?');
  expect(link).not.toContain('기록 1'); // 기록이 아니라 범위만 담는다.

  // 받은 사람: 먼저 알리고, 시작해야 요청한다.
  const before = mock.log.length;
  const other = await context.newPage();
  await other.goto(link);
  await expect(other.getByRole('button', { name: '파도 만들기', exact: true })).toBeVisible();
  await expect(other.locator('.collect')).toContainText('시간당 60회');
  expect(mock.log.length).toBe(before);
  await other.getByRole('button', { name: '파도 만들기', exact: true }).click();
  await expect(other.locator('.hud-count strong')).toBeVisible({ timeout: 15_000 });
  await other.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  expect(await other.locator('.finale-facts').innerText()).toBe(facts);
  expect(mock.log.slice(before).some((u) => u.includes('/branches'))).toBe(false);
  void testInfo;
});

test('지원하지 않는 규칙 버전의 링크는 열지 않는다 (F02)', async ({ page }) => {
  const sha = 'a'.repeat(40);
  await page.goto(`/#share?rule=wave-v9&repo=surf%2Fboard&from=2026-12-05T00%3A00%3A00.000Z&until=2026-12-05T00%3A00%3A01.000Z&ref=2026-12-05T00%3A00%3A01.000Z&b=main~${sha}`);
  await expect(page.getByRole('status')).toContainText('지원하지 않는 규칙 버전(wave-v9)');
  await expect(page.getByRole('button', { name: '파도 만들기', exact: true })).toHaveCount(0);
});

test('링크의 기록이 원본에 없으면 사유를 알리고 최신 기록으로 대신하지 않는다 (F02)', async ({ page }) => {
  const repo = repoOf(20);
  const mock = await mockGitHub(page, repo);
  const missing = 'f'.repeat(40);
  await page.route(`https://api.github.com/**/commits?sha=${missing}**`, (route) =>
    route.fulfill({ status: 422, headers: { 'access-control-allow-origin': '*' }, body: '{"message":"No commit found for SHA"}' }),
  );
  await page.goto(`/#share?rule=wave-v1&repo=Surf%2FBoard&from=2026-12-05T00%3A00%3A00.000Z&until=2026-12-05T00%3A00%3A01.000Z&ref=2026-12-05T00%3A00%3A01.000Z&b=main~${missing}`);
  await page.getByRole('button', { name: '파도 만들기', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('원본 저장소에서 찾을 수 없습니다');
  await expect(page.locator('.hud-count')).toHaveCount(0);
  expect(mock.log.some((u) => u.includes(repo.branches[0]!.sha))).toBe(false);
});

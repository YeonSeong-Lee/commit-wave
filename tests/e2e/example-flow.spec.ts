import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('예시 진입 → 정·역방향 → 목록·상세 → 결말 → 파일 저장·불러오기 (U01)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('파도');
  await noHorizontalOverflow(page);

  await page.getByRole('button', { name: '예시로 둘러보기' }).click();
  await expect(page.getByText('예시 회고입니다')).toBeVisible();
  await noHorizontalOverflow(page);

  // 가장 높은 파도로 직접 이동: 숫자가 즉시 바뀐다.
  await page.getByRole('button', { name: /가장 높은 파도/ }).click();
  await expect(page.locator('.hud-count strong')).toHaveText('12');
  await expect(page.locator('.hud-period')).toHaveText('2025년 11월 17일 – 11월 23일');
  const highScroll = await page.evaluate(() => window.scrollY);

  // 다음 파도는 4주 빈 묶음을 건너뛰고 연말 주로 간다.
  await page.getByRole('button', { name: '다음 파도' }).click();
  await expect(page.locator('.hud-count strong')).toHaveText('1');
  await page.getByRole('button', { name: '다음 파도' }).click();
  await expect(page.locator('.hud-period')).toHaveText('2025년 12월 29일 – 2026년 1월 4일');
  await expect(page.locator('.hud-count strong')).toHaveText('2');

  // 역방향: 같은 스크롤 위치로 돌아오면 같은 상태.
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), highScroll);
  await expect(page.locator('.hud-count strong')).toHaveText('12');

  // 목록 → 찾기 → 상세 → 닫으면 목록의 같은 버튼으로 포커스가 돌아온다.
  // 고정(sticky) HUD 버튼을 마우스로 누르면 Playwright가 먼저 “보이게 스크롤”해 위치가 가끔 바뀐다.
  // 실제 사용자는 보이는 버튼을 바로 누르므로 포커스 + Enter로 연다.
  await page.getByRole('button', { name: /12개의 커밋 · 이 주의 기록 보기/ }).focus();
  await page.keyboard.press('Enter');
  const list = page.getByRole('dialog', { name: '2025년 11월 17일 – 11월 23일' });
  await expect(list.getByRole('listitem')).toHaveCount(12);
  await list.getByRole('searchbox').fill('핫픽스');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  const recordButton = list.getByRole('button', { name: /새벽 핫픽스/ });
  await recordButton.click();
  const detail = page.getByRole('dialog', { name: /새벽 핫픽스/ });
  await expect(detail.getByText('2025년 11월 20일 02:03')).toBeVisible();
  await expect(detail.getByText('예시 회고라 GitHub 원본이 없습니다.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(recordButton).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(page.locator('.hud-count strong')).toHaveText('12');

  // 빈 묶음 위에서는 기록 없음.
  await page.getByRole('button', { name: '다음 파도' }).click();
  await page.evaluate(() => window.scrollBy({ top: window.innerHeight * 0.5, behavior: 'instant' }));
  await expect(page.locator('.hud-count')).toContainText('4주 동안 기록 없음');

  // 결말과 파일 저장.
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  await expect(page.getByRole('heading', { name: '지나온 파도' })).toBeVisible();
  await expect(page.locator('.finale-facts')).toContainText('40개');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '회고 파일 저장' }).click();
  const download = await downloadPromise;
  const saved = await download.path();

  // 다시 열기: GitHub 요청 없이 같은 회고.
  const githubRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('api.github.com')) githubRequests.push(req.url());
  });
  await page.getByRole('button', { name: '다른 저장소로' }).click();
  await page.locator('#file').setInputFiles(saved);
  await expect(page.getByText('예시 회고입니다')).toBeVisible();
  await page.getByRole('button', { name: /가장 높은 파도/ }).click();
  await expect(page.locator('.hud-count strong')).toHaveText('12');
  expect(githubRequests).toEqual([]);
});

test('손상·미완료 파일은 열지 않는다 (F01)', async ({ page }, testInfo) => {
  const raw = JSON.parse(await readFile(new URL('../../src/example/example-retrospective.json', import.meta.url), 'utf8'));
  raw.commits.splice(3, 1);
  const path = testInfo.outputPath('broken.json');
  await import('node:fs/promises').then((fs) => fs.writeFile(path, JSON.stringify(raw)));
  await page.goto('/');
  await page.locator('#file').setInputFiles(path);
  await expect(page.getByRole('status')).toContainText('기록이 완전하지 않은 파일');
  await expect(page.getByText('예시 회고입니다')).toHaveCount(0);
});

test('320px에서도 가로로 넘치지 않는다 (U03)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: '예시로 둘러보기' }).click();
  await page.getByRole('button', { name: /가장 높은 파도/ }).click();
  await noHorizontalOverflow(page);
  const buttons = page.locator('.controls button');
  for (const b of await buttons.all()) {
    const box = await b.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    expect(box!.y + box!.height).toBeLessThanOrEqual(568);
  }
});

test('시간 막대를 눌러 그 시점으로 가고, 연도로 이동한다', async ({ page }) => {
  await page.goto('/#example');
  await expect(page.locator('.controls button')).toHaveCount(5); // ‹ › 봉우리 2025 2026
  await page.getByRole('button', { name: '2026년' }).click();
  await expect(page.locator('.hud-period')).toHaveText('2025년 12월 29일 – 2026년 1월 4일');
  const box = (await page.locator('.mini-host').boundingBox())!;
  await page.mouse.click(box.x + 2, box.y + box.height / 2);
  await expect(page.locator('.hud-period')).toHaveText('2025년 9월 1일 – 9월 7일');
});

test('키보드만으로 예시와 기록을 연다 (U02)', async ({ page }) => {
  await page.goto('/');
  const example = page.getByRole('button', { name: '예시로 둘러보기' });
  await example.focus();
  await page.keyboard.press('Enter');
  const highest = page.getByRole('button', { name: /가장 높은 파도/ });
  await highest.focus();
  await page.keyboard.press('Enter');
  const open = page.getByRole('button', { name: /12개의 커밋 · 이 주의 기록 보기/ });
  await open.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
});

test('파도와 빈 묶음을 오가도 수면 영역 크기가 같다 (다시 그리지 않음)', async ({ page }) => {
  await page.goto('/#example');
  await page.getByRole('button', { name: /가장 높은 파도/ }).click();
  const host = page.locator('.svg-host');
  const waveH = await host.evaluate((e) => e.clientHeight);
  const svgBefore = await host.locator('.surf-svg').elementHandle();
  await page.getByRole('button', { name: '다음 파도' }).click();
  await page.evaluate(() => window.scrollBy({ top: window.innerHeight * 0.5, behavior: 'instant' }));
  await expect(page.locator('.hud-count')).toContainText('기록 없음');
  await page.waitForTimeout(100);
  expect(await host.evaluate((e) => e.clientHeight)).toBe(waveH);
  expect(await svgBefore!.evaluate((e) => e.isConnected)).toBe(true);
});

function chain(dates: Array<[string, string?]>, referenceTime = '2026-12-03T00:00:00Z') {
  const commits = dates.map(([authorDate, committerDate], i) => ({
    sha: (i + 1).toString(16).padStart(40, '0'),
    parents: i ? [i.toString(16).padStart(40, '0')] : [],
    message: `기록 ${i + 1}\n\n본문`,
    authorName: '검사',
    authorDate,
    committerDate: committerDate ?? authorDate,
  }));
  return {
    format: 'commit-wave-retrospective',
    formatVersion: 1,
    ruleVersion: 'wave-v1',
    repo: { owner: 'fixture', name: 'edge' },
    branches: [{ name: 'main', sha: commits[commits.length - 1]!.sha }],
    observedFrom: referenceTime,
    observedUntil: referenceTime,
    referenceTime,
    commits,
  };
}

async function openFixture(page: Page, testInfo: { outputPath(name: string): string }, name: string, data: unknown) {
  const path = testInfo.outputPath(`${name}.json`);
  await import('node:fs/promises').then((fs) => fs.writeFile(path, JSON.stringify(data)));
  await page.goto('/');
  await page.locator('#file').setInputFiles(path);
}

test('극단적인 분포도 탐색과 결말을 제공한다 (W04)', async ({ page }, testInfo) => {
  // 기록 1개.
  await openFixture(page, testInfo, 'one', chain([['2026-05-05T12:00:00+09:00']]));
  await expect(page.locator('.hud-count strong')).toHaveText('1');
  await expect(page.getByRole('button', { name: '다음 파도' })).toBeDisabled();
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  await expect(page.locator('.finale-facts')).toContainText('1개');

  // 측정한 agent-toolkit 분포 [76,7,6,0,0,0,1] → 일 단위.
  const weekly = [76, 7, 6, 0, 0, 0, 1];
  const dates: Array<[string]> = [];
  weekly.forEach((n, w) => {
    for (let k = 0; k < n; k++) {
      const d = new Date(Date.parse('2026-01-19T10:00:00+09:00') + (w * 7 + 2 + (k % 3)) * 86_400_000 + k * 60_000);
      dates.push([d.toISOString()]);
    }
  });
  await openFixture(page, testInfo, 'daily', chain(dates));
  await expect(page.locator('.how')).toContainText('그 날에 남긴 커밋 수');
  await page.getByRole('button', { name: /가장 높은 파도/ }).click();
  await expect(page.locator('.hud-period')).toHaveText('2026년 1월 21일 (수)');
  await expect(page.locator('.hud-count strong')).toHaveText('26');
  await expect(page.getByRole('button', { name: /26개의 커밋 · 이 날의 기록 보기/ })).toBeEnabled();

  // 시각을 확인할 수 없는 기록만 있음.
  await openFixture(page, testInfo, 'untimed', chain([['1960-01-01T00:00:00Z'], ['bad', 'bad']]));
  await expect(page.locator('.surf')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '시각을 확인할 수 없는 기록 2개' })).toBeVisible();
  await page.getByRole('button', { name: /기록 1/ }).click();
  await expect(page.getByRole('dialog')).toContainText('확인할 수 없음');
});

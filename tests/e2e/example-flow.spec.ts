import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/** 출발: 무대로 내려가 화면을 채울 때까지 기다린다(부드러운 스크롤). */
async function depart(page: Page) {
  await page.getByRole('button', { name: '파도 타러 가기 →' }).click();
  await expect.poll(() => page.evaluate(() => Math.abs(document.querySelector('.surf')!.getBoundingClientRect().top))).toBeLessThan(2);
}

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

  // 다음 파도는 4주 빈 묶음을 건너뛰고 연말 주로 간다.
  await page.getByRole('button', { name: '다음 파도' }).click();
  await expect(page.locator('.hud-count strong')).toHaveText('1');
  await page.getByRole('button', { name: '다음 파도' }).click();
  await expect(page.locator('.hud-period')).toHaveText('2025년 12월 29일 – 2026년 1월 4일');
  await expect(page.locator('.hud-count strong')).toHaveText('2');

  // 역방향: 같은 길로 돌아오면 같은 상태.
  await page.getByRole('button', { name: '이전 파도' }).click();
  await page.getByRole('button', { name: '이전 파도' }).click();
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

  // 빈 묶음 위에서는 기록 없음(움직임 줄이기: → 한 번에 한 칸).
  await page.getByRole('button', { name: '다음 파도' }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.surf').evaluate((e) => e.scrollIntoView({ behavior: 'instant' }));
  await page.locator('.svg-host').focus();
  await page.keyboard.press('ArrowRight');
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
  await depart(page);
  await page.getByRole('button', { name: /가장 높은 파도/ }).click();
  await noHorizontalOverflow(page);
  const buttons = page.locator('.controls button, .pad-key');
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
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.surf').evaluate((e) => e.scrollIntoView({ behavior: 'instant' }));
  await host.focus();
  await page.keyboard.press('ArrowRight');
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
  // 파도가 없으면 게임이 키를 가로채지 않는다: Space·화살표로 페이지를 스크롤할 수 있다.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const prevented = await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    return ['Space', 'ArrowDown', 'ArrowRight'].map((code) => {
      const e = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true });
      document.body.dispatchEvent(e);
      return e.defaultPrevented;
    });
  });
  expect(prevented).toEqual([false, false, false]);
});

test('키를 누르고 있으면 달리고, 뛰어올라 기록 병을 건진다', async ({ page, isMobile }) => {
  test.skip(isMobile, '키보드 조작은 데스크톱에서 본다');
  await page.goto('/#example');
  await depart(page);
  await expect(page.locator('.svg-host')).toBeFocused();
  const start = await page.locator('.hud-period').innerText();
  await expect(page.locator('.hud-score')).toHaveAttribute('aria-label', '건진 기록 병 0/16개');
  // 첫 파도 마루 아래에서 점프한다.
  // 마루 근처에서 여러 번 짧게 뛴다. 정확한 타이밍은 사람 몫이라 검사는 “건질 수 있다”만 본다.
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 8; i++) {
    await page.keyboard.down('Space');
    await page.waitForTimeout(90);
    await page.keyboard.up('Space');
    await page.waitForTimeout(90);
  }
  await page.keyboard.up('ArrowRight');
  await expect(page.locator('.hud-score')).not.toHaveAttribute('aria-label', '건진 기록 병 0/16개');
  await expect(page.locator('.toast')).toContainText('개의 커밋');
  // 키를 떼면 멈춘다: 같은 자리에서 숫자가 바뀌지 않는다.
  await page.waitForTimeout(400);
  const stopped = await page.locator('.hud-period').innerText();
  await page.waitForTimeout(400);
  expect(await page.locator('.hud-period').innerText()).toBe(stopped);
  expect(stopped).not.toBe(start);
  // Space는 페이지를 스크롤하지 않는다.
  expect(await page.evaluate(() => Math.abs(document.querySelector('.surf')!.getBoundingClientRect().top))).toBeLessThan(2);
});

test('끝까지 가면 등대에 도착하고 결말로 이어진다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#example');
  await depart(page);
  await page.keyboard.press('Space'); // 첫 파도의 병.
  for (let i = 0; i < 40 && !(await page.locator('.goal').isVisible()); i++) await page.keyboard.press('ArrowRight');
  const goal = page.getByRole('region', { name: '등대에 도착했습니다' });
  await expect(goal).toBeVisible();
  await expect(goal).toContainText('1 / 16');
  await goal.getByRole('button', { name: '지나온 파도 보기 ↓' }).click();
  await expect(page.getByRole('heading', { name: '지나온 파도' })).toBeInViewport();
  // 결말을 읽는 동안 화살표는 서퍼가 아니라 페이지의 키다.
  const y = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  await expect(goal).toBeAttached();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(y);
  await page.locator('.surf').scrollIntoViewIfNeeded();
  await page.locator('.svg-host').focus();
  await expect(goal).toBeVisible(); // 서퍼는 그대로 등대 앞이다.

  // 돌아가 병을 하나 더 건지고 다시 오면, 패널은 그때의 수를 보여 준다.
  await page.getByRole('button', { name: '이전 파도' }).click();
  await expect(goal).toBeHidden();
  await page.locator('.svg-host').focus();
  await page.keyboard.press('Space');
  for (let i = 0; i < 40 && !(await goal.isVisible()); i++) await page.keyboard.press('ArrowRight');
  await expect(goal).toContainText('2 / 16');
  // 되돌아가면 패널은 닫히고, 다시 타기는 병을 비운다.
  await page.getByRole('button', { name: '처음부터 다시 타기' }).click();
  await expect(page.locator('.hud-score')).toHaveAttribute('aria-label', '건진 기록 병 0/16개');
  await expect(goal).toBeHidden();
});

test('연속으로 건지면 연속 표가 늘고, 다시 타면 병이 돌아오고 최고 기록이 남는다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#example');
  await depart(page);
  const chip = page.locator('.hud-combo');
  const goal = page.getByRole('region', { name: '등대에 도착했습니다' });
  await page.keyboard.press('Space');
  await expect(chip).toBeHidden(); // 하나는 연속이 아니다.
  // 한 칸씩 가며 모든 병을 건진다(빈 묶음에서는 점프해도 병이 없다).
  for (let i = 0; i < 60 && !(await goal.isVisible()); i++) {
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    if (i === 1) await expect(chip).toHaveText(/연속 [2-9]/);
  }
  await expect(goal).toContainText('16 / 16');
  await expect(goal).toContainText('최고 연속16개');
  await expect(page.locator('.goal-record')).toBeHidden(); // 첫 항해에는 비교할 기록이 없다.

  await goal.getByRole('button', { name: '다시 타기' }).click();
  await expect(page.locator('.surf-svg .pickup.got')).toHaveCount(0);
  await expect(chip).toBeHidden();
  await page.locator('.svg-host').focus();
  for (let i = 0; i < 60 && !(await goal.isVisible()); i++) await page.keyboard.press('ArrowRight');
  await expect(goal).toContainText('0 / 16');
  await expect(page.locator('.goal-record')).toHaveText('최고 기록 16개 · 연속 16');
});

test('아주 짧게 누른 Space도 점프한다', async ({ page }) => {
  await page.goto('/#example');
  await depart(page);
  await page.locator('.svg-host').focus();
  // 누르고 바로 떼기: 두 이벤트를 한 작업 안에서 보내 같은 프레임 안에 떼게 한다.
  await page.locator('.svg-host').evaluate((el) => {
    for (const type of ['keydown', 'keyup']) el.dispatchEvent(new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.svg-host')).toHaveAttribute('data-airborne', '');
});

test('마우스로 기록 목록을 열고 닫으면 Space는 다시 점프다', async ({ page, isMobile }) => {
  test.skip(isMobile);
  await page.goto('/#example');
  await depart(page);
  await page.locator('.hud-count').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.svg-host')).toBeFocused();
  await page.keyboard.down('Space');
  await expect(page.locator('.svg-host')).toHaveAttribute('data-airborne', '');
  await page.keyboard.up('Space');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('동작 줄이기 설정이 바뀌어도 연속은 끊기지 않는다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#example');
  await depart(page);
  const chip = page.locator('.hud-combo');
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(chip).toHaveText('연속 2');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(100);
  await expect(chip).toHaveText('연속 2');
});

test('이전보다 많이 건지면 신기록을 알린다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#example');
  await depart(page);
  const goal = page.getByRole('region', { name: '등대에 도착했습니다' });
  for (let i = 0; i < 60 && !(await goal.isVisible()); i++) await page.keyboard.press('ArrowRight');
  await expect(goal).toContainText('0 / 16');
  await goal.getByRole('button', { name: '다시 타기' }).click();
  await page.locator('.svg-host').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  for (let i = 0; i < 60 && !(await goal.isVisible()); i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.goal-record')).toHaveText('신기록!');
  await expect(page.locator('.goal-record')).toHaveClass(/new/);
  // 키보드로 도착하면 포커스는 버튼이 아니라 패널 제목이다(점프 연타가 결말로 넘기지 않게).
  await expect(page.getByRole('heading', { name: '등대에 도착했습니다' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(goal).toBeVisible();
});

test('터치 버튼으로 달리고 뛴다', async ({ page, isMobile }) => {
  test.skip(!isMobile, '터치 버튼은 모바일에서 본다');
  await page.goto('/#example');
  await depart(page);
  const right = page.locator('.pad-key').nth(1);
  const jump = page.locator('.pad-key.jump');
  await expect(right).toBeVisible();
  for (const b of [right, jump]) {
    const box = (await b.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
  const start = await page.locator('.hud-period').innerText();
  await right.dispatchEvent('pointerdown', { pointerId: 7 });
  await page.waitForTimeout(250);
  await jump.dispatchEvent('pointerdown', { pointerId: 8 });
  await expect(page.locator('.svg-host')).toHaveAttribute('data-airborne', '');
  await page.waitForTimeout(150);
  await jump.dispatchEvent('pointerup', { pointerId: 8 });
  await page.waitForTimeout(700); // 첫 파도(진행 1단위)를 지나도록 더 달린다.
  await right.dispatchEvent('pointerup', { pointerId: 7 });
  // 누른 동안 달렸고, 착수했다.
  expect(await page.locator('.hud-period').innerText()).not.toBe(start);
  await expect(page.locator('.svg-host')).not.toHaveAttribute('data-airborne', '');
});

test('터치 이동 버튼을 두 번 누른 채 있으면 빠르게 달린다', async ({ page, isMobile }) => {
  test.skip(!isMobile, '터치 버튼은 모바일에서 본다');
  await page.goto('/#example');
  await depart(page);
  const right = page.locator('.pad-key').nth(1);
  await right.dispatchEvent('pointerdown', { pointerId: 7 });
  await right.dispatchEvent('pointerup', { pointerId: 7 });
  await right.dispatchEvent('pointerdown', { pointerId: 9 });
  await expect(page.locator('.svg-host')).toHaveAttribute('data-fast', '');
  await right.dispatchEvent('pointerup', { pointerId: 9 });
  await expect(page.locator('.svg-host')).not.toHaveAttribute('data-fast', '');
});

test('마우스로 이동 버튼을 누른 뒤에도 Space는 점프다', async ({ page, isMobile }) => {
  test.skip(isMobile);
  await page.goto('/#example');
  await depart(page);
  await page.getByRole('button', { name: '다음 파도' }).click();
  const period = await page.locator('.hud-period').innerText();
  await expect(page.locator('.svg-host')).toBeFocused();
  await page.keyboard.down('Space');
  await expect(page.locator('.svg-host')).toHaveAttribute('data-airborne', '');
  await page.keyboard.up('Space');
  // 다음 파도가 다시 눌리지 않았다.
  expect(await page.locator('.hud-period').innerText()).toBe(period);
});

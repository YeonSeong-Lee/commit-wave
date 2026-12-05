import { describe, expect, it } from 'vitest';
import { decodeShareHash, encodeShareHash, shareKey, type ShareSpec } from './share-link';

const spec: ShareSpec = {
  ruleVersion: 'wave-v1',
  owner: 'octo-cat',
  name: 'Hello.World_2',
  branches: [
    { name: 'main', sha: 'a'.repeat(40) },
    { name: 'feature/한글~물결 & 50%', sha: 'b'.repeat(40) },
  ],
  observedFrom: '2026-12-05T14:40:48.000Z',
  observedUntil: '2026-12-05T14:40:49.000Z',
  referenceTime: '2026-12-05T14:40:49.000Z',
};

describe('공유 링크 (F02)', () => {
  it('고정 범위를 그대로 왕복한다(브랜치 이름의 특수 문자 포함)', () => {
    const hash = encodeShareHash(spec);
    expect(hash.startsWith('#share?')).toBe(true);
    expect(decodeShareHash(hash)).toEqual({ ok: true, spec });
    // 주소창을 거쳐도(퍼센트 인코딩 유지) 같다.
    expect(decodeShareHash(new URL(`https://x.test/${hash}`).hash)).toEqual({ ok: true, spec });
  });

  it('지원하지 않는 규칙 버전은 열지 않는다', () => {
    const hash = encodeShareHash({ ...spec, ruleVersion: 'wave-v9' });
    expect(decodeShareHash(hash)).toEqual({ ok: false, error: { code: 'unsupported-rule-version', version: 'wave-v9' } });
  });

  it('손상된 링크를 거부한다', () => {
    const good = encodeShareHash(spec);
    const cases = [
      good.replace('a'.repeat(40), 'a'.repeat(39)),
      good.replace(/&ref=[^&]+/, ''),
      good.replace(/&b=[^&]+/g, ''),
      good.replace('repo=octo-cat%2FHello.World_2', 'repo=octo-cat'),
      `${good}&b=main~${'c'.repeat(40)}`,
    ];
    for (const c of cases) expect(decodeShareHash(c).ok).toBe(false);
  });

  it('같은 범위는 같은 저장 키, 다른 범위는 다른 키', () => {
    expect(shareKey(spec)).toBe(shareKey(structuredClone(spec)));
    expect(shareKey({ ...spec, referenceTime: '2026-12-05T15:00:00.000Z' })).not.toBe(shareKey(spec));
    expect(shareKey(spec)).not.toBe('octo-cat/hello.world_2');
  });
});

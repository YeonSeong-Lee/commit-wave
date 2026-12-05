import { describe, expect, it } from 'vitest';
import example from '../example/example-retrospective.json';
import { kst, linearSnapshot, shaOf } from './test-helpers';
import { validateSnapshot } from './validate';

const base = () =>
  linearSnapshot([{ authorDate: kst('2026-01-01') }, { authorDate: kst('2026-01-02') }, { authorDate: kst('2026-01-03') }]);

describe('회고 자료 검증 (F01, C04)', () => {
  it('완전한 자료와 번들 예시를 받아들인다', () => {
    expect(validateSnapshot(base()).ok).toBe(true);
    expect(validateSnapshot(example)).toMatchObject({ ok: true });
  });

  it.each([
    ['객체가 아님', () => '[]', 'not-object'],
    ['형식이 다름', () => ({ ...base(), format: 'other' }), 'unknown-format'],
    ['형식 버전', () => ({ ...base(), formatVersion: 2 }), 'unsupported-format-version'],
    ['규칙 버전', () => ({ ...base(), ruleVersion: 'wave-v9' }), 'unsupported-rule-version'],
    ['수집 기준 시각 없음', () => ({ ...base(), referenceTime: undefined }), 'invalid-field'],
    ['잘못된 SHA', () => {
      const s = base();
      s.commits[0]!.sha = 'xyz';
      return s;
    }, 'invalid-field'],
    ['중복 SHA', () => {
      const s = base();
      s.commits.push({ ...s.commits[0]! });
      return s;
    }, 'duplicate-sha'],
    ['부모 누락', () => {
      const s = base();
      s.commits.splice(0, 1);
      return s;
    }, 'missing-parent'],
    ['브랜치 끝 누락', () => {
      const s = base();
      s.branches.push({ name: 'gone', sha: shaOf(77) });
      return s;
    }, 'missing-branch-tip'],
    ['범위와 무관한 기록', () => {
      const s = base();
      s.commits.push({ ...s.commits[0]!, sha: shaOf(50), parents: [] });
      return s;
    }, 'unreachable-commit'],
    ['순환', () => {
      const s = base();
      s.commits[0]!.parents = [shaOf(3)];
      return s;
    }, 'cycle'],
  ])('%s → 거부', (_, make, code) => {
    const input = make();
    const r = validateSnapshot(typeof input === 'string' ? JSON.parse(input) : input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe(code);
  });
});

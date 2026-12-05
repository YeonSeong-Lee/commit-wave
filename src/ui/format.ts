import type { Bucket, Retrospective, Unit } from '../domain/retrospective';
import { dateOfDayNumber, formatDayKo } from '../domain/seoul-time';
import type { SnapshotError } from '../domain/validate';

export type Ready = Extract<Retrospective, { kind: 'ready' }>;

export const nf = new Intl.NumberFormat('ko-KR');

export function firstLine(message: string): string {
  return message.split('\n', 1)[0]!.trim() || '(메시지 없음)';
}

/** 구간 기간 문구. 주는 월요일부터 일요일까지. */
export function bucketPeriod(b: Pick<Bucket, 'startDay' | 'endDay'>, unit: Unit): string {
  if (unit === 'day') return formatDayKo(b.startDay);
  return rangeText(b.startDay, b.endDay - 1);
}

export function rangeText(fromDay: number, lastDay: number): string {
  const a = dateOfDayNumber(fromDay);
  const b = dateOfDayNumber(lastDay);
  const start = `${a.year}년 ${a.month}월 ${a.day}일`;
  if (a.year !== b.year) return `${start} – ${b.year}년 ${b.month}월 ${b.day}일`;
  return `${start} – ${b.month}월 ${b.day}일`;
}

export function unitWord(unit: Unit): string {
  return unit === 'day' ? '날' : '주';
}

export function calmLength(days: number, unit: Unit): string {
  if (unit === 'day') return `${days}일`;
  return `${days / 7}주`;
}

/** 검증 오류 코드 → 안내 문구. 분기는 코드로만 한다(PRD §8). */
export function snapshotErrorText(error: SnapshotError): string {
  switch (error.code) {
    case 'not-object':
    case 'unknown-format':
      return '회고 파일 형식이 아닙니다. 이 앱에서 저장한 .json 파일을 골라 주세요.';
    case 'unsupported-format-version':
      return '이 앱이 읽을 수 없는 파일 형식 버전입니다.';
    case 'unsupported-rule-version':
      return '지원하지 않는 회고 규칙 버전이라 열지 않았습니다. 최신 규칙으로 바꿔 계산하지 않습니다.';
    case 'invalid-field':
      return `파일의 필수 값이 빠지거나 잘못되었습니다 (${error.field}). 손상된 파일일 수 있습니다.`;
    case 'duplicate-sha':
    case 'missing-parent':
    case 'missing-branch-tip':
    case 'unreachable-commit':
    case 'cycle':
      return '기록이 완전하지 않은 파일이라 열지 않았습니다. 수집을 끝까지 마친 회고 파일을 골라 주세요.';
  }
}

/**
 * Asia/Seoul 달력 계산. 모든 날짜·구간·연도는 이 모듈을 거친다(PRD §5.2-1).
 *
 * 날짜는 "일 번호"(1970-01-01부터 센 한국 달력 날짜의 수)로 다룬다. 구간 경계와
 * 축 위치를 정수 산술로만 계산하려는 것이다. 한국은 1987–88년에 일광 절약
 * 시간을 썼으므로 고정 +09:00 대신 Intl의 시간대 데이터를 쓴다.
 */

const MS_PER_DAY = 86_400_000;

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export interface SeoulParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function seoulParts(ms: number): SeoulParts {
  const parts: Record<string, number> = {};
  for (const p of formatter.formatToParts(new Date(ms))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour!,
    minute: parts.minute!,
  };
}

/** 그 순간의 한국 달력 날짜를 일 번호로. */
export function seoulDayNumber(ms: number): number {
  const { year, month, day } = seoulParts(ms);
  return dayNumberOf(year, month, day);
}

export function dayNumberOf(year: number, month: number, day: number): number {
  return Math.round(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function dateOfDayNumber(dayNumber: number): { year: number; month: number; day: number; weekday: number } {
  const d = new Date(dayNumber * MS_PER_DAY);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

/** 그 날짜가 속한 주의 월요일(PRD §5.2-4). */
export function mondayOf(dayNumber: number): number {
  const { weekday } = dateOfDayNumber(dayNumber);
  return dayNumber - ((weekday + 6) % 7);
}

/** ISO 8601 문자열을 epoch ms로. 해석할 수 없으면 NaN. */
export function parseInstant(iso: string): number {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(iso)) return Number.NaN;
  return Date.parse(iso);
}

const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function formatDayKo(dayNumber: number, withYear = true): string {
  const { year, month, day, weekday } = dateOfDayNumber(dayNumber);
  return `${withYear ? `${year}년 ` : ''}${month}월 ${day}일 (${WEEKDAY_KO[weekday]})`;
}

export function formatInstantKo(ms: number): string {
  const { year, month, day, hour, minute } = seoulParts(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}년 ${month}월 ${day}일 ${pad(hour)}:${pad(minute)}`;
}

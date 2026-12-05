// 예시 회고 파일을 결정적으로 만든다. 실제 저장소가 아니며 화면에 예시로 표시한다.
// 실행: node scripts/make-example.mjs
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const A = '한서연';
const B = 'Park Jiwoo';
const C = 'minjun-kim';
const BOT = 'dependabot[bot]';

// [날짜(KST), 시각, 작성자, 메시지]
const main1 = [
  ['2025-09-01', '10:12', A, '첫 기록: 바닷가 일기 프로젝트를 시작합니다'],
  ['2025-09-01', '22:40', A, 'README에 우리가 만들고 싶은 것 적어 두기'],
  ['2025-09-03', '14:05', B, '일기 목록 화면 뼈대 만들기'],
  ['2025-09-09', '09:30', B, '날짜를 한국 시간으로 보여 주기\n\n서버는 UTC로 저장하고 화면에서만 Asia/Seoul로 바꾼다.\n여행 중에 쓴 일기도 같은 날짜로 묶이도록 했다.'],
  ['2025-09-10', '18:22', C, '사진 첨부 버튼 추가'],
  ['2025-09-24', '11:48', A, '첫 사용자 인터뷰 메모 정리'],
  ['2025-10-06', '16:31', C, '사진이 많을 때 목록이 느려지는 문제 고치기'],
  ['2025-10-08', '23:58', B, '자정 직전에 저장한 일기가 다음 날로 넘어가던 버그 수정'],
  ['2025-10-15', '13:00', BOT, 'Bump vite from 8.3.0 to 8.4.0'],
];
const feature = [
  ['2025-10-20', '10:10', C, '서핑 모드 실험: 일기를 파도 높이로 보여 주기'],
  ['2025-10-22', '21:15', C, '파도 사이 간격을 날짜 길이에 맞추기'],
  ['2025-10-27', '15:40', A, '서핑 모드 문구 다듬기 — “그날의 파도”'],
];
const main2 = [
  ['2025-10-23', '09:05', B, '로그인 없이도 일기를 내보낼 수 있게 하기'],
];
const merge = ['2025-10-29', '19:00', A, "Merge branch 'feature/surf-mode-with-a-really-long-branch-name-for-layout'"];
const main3 = [
  ['2025-11-03', '10:00', A, '11월 출시 준비 목록 만들기'],
  ['2025-11-05', '17:20', B, '긴 일기 본문이 카드 밖으로 넘치지 않게 하기'],
  ['2025-11-17', '09:01', A, '출시 주간 시작'],
  ['2025-11-17', '11:34', B, '접근성: 버튼마다 읽을 수 있는 이름 붙이기'],
  ['2025-11-17', '15:02', C, '저장 실패 시 다시 시도 안내 추가'],
  ['2025-11-18', '10:40', B, '모바일에서 키보드가 입력창을 가리는 문제'],
  ['2025-11-18', '16:55', A, '출시 문구 최종안'],
  ['2025-11-18', '23:12', C, '이미지 압축 품질 조정'],
  ['2025-11-19', '08:30', B, '오프라인일 때 쓰던 일기 지키기\n\n네트워크가 끊겨도 입력한 내용을 기기에 먼저 저장하고,\n연결되면 다시 올린다. 저장에 실패하면 실패했다고 정직하게 알린다.'],
  ['2025-11-19', '14:14', A, '출시 전 마지막 점검 목록 정리'],
  ['2025-11-20', '02:03', C, '새벽 핫픽스: 첫 실행 화면이 비어 보이던 문제'],
  ['2025-11-20', '13:45', B, '버전 1.0.0'],
  ['2025-11-21', '18:00', A, '출시했습니다. 함께해 줘서 고마워요'],
  ['2025-11-22', '11:11', C, '출시 후 첫 버그 리포트 반영'],
  ['2025-11-26', '20:30', B, '사용자 의견 모아 두는 문서 추가'],
  ['2025-12-30', '22:10', A, '한 해 돌아보기 화면 초안'],
  ['2026-01-02', '10:00', A, '새해 첫 기록: 올해 하고 싶은 것들'],
  ['2026-01-07', '15:25', B, '연도별 묶음이 12월 마지막 주에서 끊기던 문제'],
  ['2026-01-13', '09:50', C, '사진 없는 일기도 표지 색을 갖게 하기'],
  ['2026-01-16', '17:05', BOT, 'Bump typescript from 6.0.3 to 7.0.1'],
  ['2026-02-23', '10:30', A, '다시 시작: 봄 업데이트 계획'],
  ['2026-02-24', '14:00', B, '일기 검색에 작성자 이름 포함'],
  ['2026-02-26', '16:45', C, '아주 긴 제목과 영어가 섞인 문장도 줄바꿈이 자연스럽게: “Sea breeze, 바닷바람, and the long long afternoon we never wanted to end”'],
  ['2026-03-04', '11:20', A, '봄 업데이트 1.1.0'],
  ['2026-03-18', '19:30', B, '마지막 정리: 다음 계절에 다시 만나요'],
];
const featureLate = [['2026-03-05', '21:00', C, '서핑 모드 다음 실험: 파도 위에 그날의 사진 띄우기']];

const iso = (date, time) => `${date}T${time}:00+09:00`;
const commits = [];
function add([date, time, authorName, message], parents) {
  const authorDate = iso(date, time);
  const sha = createHash('sha1').update(JSON.stringify([authorDate, authorName, message, parents])).digest('hex');
  commits.push({ sha, parents, message, authorName, authorDate, committerDate: authorDate });
  return sha;
}

let head = null;
for (const e of main1) head = add(e, head ? [head] : []);
const forkPoint = head;
let fhead = forkPoint;
for (const e of feature) fhead = add(e, [fhead]);
for (const e of main2) head = add(e, [head]);
head = add(merge, [head, fhead]);
for (const e of main3) head = add(e, [head]);
for (const e of featureLate) fhead = add(e, [fhead]);

const snapshot = {
  format: 'commit-wave-retrospective',
  formatVersion: 1,
  ruleVersion: 'wave-v1',
  example: true,
  repo: { owner: 'example', name: 'seaside-diary-with-a-rather-long-repository-name' },
  branches: [
    { name: 'main', sha: head },
    { name: 'feature/surf-mode-with-a-really-long-branch-name-for-layout', sha: fhead },
  ],
  observedFrom: '2026-03-20T09:00:00+09:00',
  observedUntil: '2026-03-20T09:00:02+09:00',
  referenceTime: '2026-03-20T09:00:02+09:00',
  commits,
};

const out = new URL('../src/example/example-retrospective.json', import.meta.url);
writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`wrote ${commits.length} commits`);

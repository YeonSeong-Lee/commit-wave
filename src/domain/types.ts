/** 수집한 커밋 하나. 포함 브랜치는 저장하지 않고 부모 그래프에서 계산한다(PRD §8). */
export interface CommitRecord {
  sha: string;
  parents: string[];
  message: string;
  /** 작성자 표시 이름. 이메일은 보관하지 않는다(PRD §9). */
  authorName: string;
  /** GitHub가 준 ISO 8601 시각 그대로. 기기 시계로 보정하지 않는다. */
  authorDate: string;
  committerDate: string;
}

export interface BranchTip {
  name: string;
  sha: string;
}

export const SNAPSHOT_FORMAT = 'commit-wave-retrospective';
export const SNAPSHOT_FORMAT_VERSION = 1;

/** 회고 파일의 본문. 재생에 필요한 전체 기록과 수집 기준을 담는다(PRD §9). */
export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  formatVersion: typeof SNAPSHOT_FORMAT_VERSION;
  ruleVersion: string;
  repo: { owner: string; name: string };
  /** 고정한 브랜치 이름과 마지막 SHA. */
  branches: BranchTip[];
  /** 브랜치 관측의 실제 시작·종료 시각. */
  observedFrom: string;
  observedUntil: string;
  /** 수집 기준 시각: 브랜치 관측을 마친 시점의 GitHub 서버 시각(PRD §5.2-2). */
  referenceTime: string;
  commits: CommitRecord[];
  /** 예시 회고 표시. 실제 자료로 오인하지 않게 한다. */
  example?: boolean;
}

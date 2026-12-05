/**
 * IndexedDB 진행 저장소. 한 step의 상태와 새 기록을 한 트랜잭션으로 저장하고,
 * 트랜잭션이 완료된 뒤에만 저장 성공으로 본다(PRD §8 저장과 실패).
 */
import type { CommitRecord } from '../domain/types';
import type { Job, JobStore } from './collector';

const DB_NAME = 'commit-wave';
const JOBS = 'jobs';
const COMMITS = 'commits';

interface StoredCommit {
  key: string;
  sha: string;
  record: CommitRecord;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('abort'));
  });
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore(JOBS, { keyPath: 'key' });
      db.createObjectStore(COMMITS, { keyPath: ['key', 'sha'] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

const range = (key: string) => IDBKeyRange.bound([key, ''], [key, '￿']);

export const idbStore: JobStore = {
  async save(job: Job, added: CommitRecord[]) {
    const db = await open();
    const tx = db.transaction([JOBS, COMMITS], 'readwrite');
    const finished = done(tx);
    tx.objectStore(JOBS).put(job);
    const commits = tx.objectStore(COMMITS);
    for (const record of added) commits.put({ key: job.key, sha: record.sha, record } satisfies StoredCommit);
    await finished;
  },
  async load(key: string) {
    const db = await open();
    const tx = db.transaction([JOBS, COMMITS], 'readonly');
    const job = await request<Job | undefined>(tx.objectStore(JOBS).get(key));
    if (!job) return null;
    const rows = await request<StoredCommit[]>(tx.objectStore(COMMITS).getAll(range(key)));
    return { job, records: rows.map((r) => r.record) };
  },
  async remove(key: string) {
    const db = await open();
    const tx = db.transaction([JOBS, COMMITS], 'readwrite');
    const finished = done(tx);
    tx.objectStore(JOBS).delete(key);
    tx.objectStore(COMMITS).delete(range(key));
    await finished;
  },
  async list() {
    const db = await open();
    return request<Job[]>(db.transaction(JOBS, 'readonly').objectStore(JOBS).getAll());
  },
};

/**
 * 수집 기준 시각에 쓸 서버 시각. api.github.com의 Date 헤더는 CORS로 노출되지 않아(2026-12-05 확인)
 * 같은 출처 응답의 Date 헤더를 쓴다. 정적 호스트(GitHub Pages)의 응답 시각이다.
 */
export async function hostServerTime(): Promise<string> {
  try {
    const res = await fetch(new URL('./', location.href), { method: 'HEAD', cache: 'no-store' });
    const date = res.headers.get('date');
    const ms = date ? Date.parse(date) : NaN;
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  } catch {
    // 아래 기기 시각으로 대체한다.
  }
  return new Date().toISOString();
}

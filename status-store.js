// エアコンの状態の唯一の持ち主。メモリ上の状態と chrome.storage のキャッシュは、必ずここを通して更新する。
// statuses[id] の形は status.js の extractStatuses を参照。
import { Storage, STORAGE_KEYS as KEYS } from './storage.js';

let statuses = {};
let latestRefresh = 0;
let patchesSinceRefresh = {};

async function readCache() {
  const { [KEYS.CACHED_STATUSES]: cached } = await Storage.get([KEYS.CACHED_STATUSES]);
  return cached;
}

export function getStatus(id) {
  return statuses[id];
}

// 前回の状態をキャッシュから読み込む。表示できる状態があれば true。
export async function loadCachedStatuses() {
  statuses = (await readCache()) ?? {};
  return Object.keys(statuses).length > 0;
}

// API から取得した状態で全体を置き換える。
export async function replaceStatuses(next) {
  statuses = { ...next };
  await Storage.set({ [KEYS.CACHED_STATUSES]: next });
}

// 取得を始める直前に呼び、結果が届いたら返り値の関数に渡す。
// 取得中に届いた操作の応答は、取得結果より新しいので上に重ねる。
// 後から別の取得が始まっていたら結果を捨てて false を返す。
export function beginRefresh() {
  const refresh = ++latestRefresh;
  patchesSinceRefresh = {};
  return async (fetched) => {
    if (refresh !== latestRefresh) return false;
    await replaceStatuses(Object.fromEntries(
      Object.entries(fetched).map(([id, status]) => [id, { ...status, ...patchesSinceRefresh[id] }])
    ));
    return true;
  };
}

// 操作の応答を部分的に反映する。patches = { [id]: partialStatus }
// 複数 id は 1 回の呼び出しにまとめる。キャッシュへの read-modify-write を並列に走らせると、
// 後勝ちの上書きで一部の id の更新が消える。
export async function patchStatuses(patches) {
  for (const [id, partial] of Object.entries(patches)) {
    statuses[id] = { ...statuses[id], ...partial };
    patchesSinceRefresh[id] = { ...patchesSinceRefresh[id], ...partial };
  }

  const cached = await readCache();
  if (!cached) return;
  for (const [id, partial] of Object.entries(patches)) {
    // 取得できていない id は部分的な状態しか無いので、キャッシュには残さない
    if (cached[id]) cached[id] = { ...cached[id], ...partial };
  }
  await Storage.set({ [KEYS.CACHED_STATUSES]: cached });
}

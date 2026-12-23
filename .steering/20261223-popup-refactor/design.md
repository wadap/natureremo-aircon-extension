# 設計

- `status-store.js`: メモリ上の状態と `cachedStatuses` の唯一の持ち主。更新の入口は `beginRefresh` (取得結果で全体を置換) と `patchStatuses` (操作の応答を部分反映)。取得中に届いた操作の応答は取得結果に重ね、後から別の取得が始まった場合は古い結果を捨てる。
- `detail-state.js`: 詳細画面で編集中の設定。`{ mode, tempUnit, rangeModes, temps: { auto, absolute } }` を値として持ち、操作のたびに新しい値を返す。
- `popup.js`: イベントの受付、API 呼び出し、描画。状態は持たない。

## 挙動の確認方法
API と `chrome.storage` をスタブにした popup を headless Chromium で動かし、画面の HTML、API 呼び出し、storage への書き込みを変更前後で比較する。repo は依存ゼロを保つため、スクリプトは commit しない。実機の Nature Remo は対象外。

# 本次修改（補齊「無資料」）

## 為什麼會有那麼多「無資料」
`public/data/stations.json` 只取了最新一期（2026-10）的資料。環境部的資料是陸續公布的，你們抓資料時有些測項還沒上架；另外也有些測站某些月份本來就沒測。例如歪仔歪橋，環境部現在已經公布 2026-10 的溶氧 8.1、SS 74.6、氨氮 0.06，但 stations.json 裡是空的。

## 改了哪些檔案
1. `droplet/tools/fetch-data.mjs`
   - 最新一期缺的測項，自動往回找最多 12 個月，用最近一次有數值的月份補上，並在 `dates` 欄位記錄實際月份
   - 修正：數值有千分位逗號（例如 3,200）時，原本會被讀成 3
   - API 金鑰當日額度用完時，會顯示清楚的錯誤訊息，不會直接當掉
2. `droplet/public/ui.js`：補上的數值在指標卡片下方標示「⏱ 2026-10 沒有這項檢測，這是 2026-09 的數值」；RPI 若是用不同月份合算，也會註明
3. `droplet/public/style.css`：⏱ 說明的樣式

## 怎麼更新網站（在 droplet 資料夾）
```
MOENV_API_KEY=你的金鑰 node tools/fetch-data.mjs
firebase deploy
```
回溯月數可以調整：`MOENV_BACKFILL=6` 代表只往回找 6 個月。

## GitHub Pages 自動部署
`.github/workflows/pages.yml`：推送到 main、每月 3 日和 18 日，或在 Actions 頁面手動執行時，會自動做兩件事：
1. 如果有設定金鑰，就抓環境部最新資料，缺的項目往回補 12 個月
2. 把 `droplet/public` 發布成網站

第一次設定：
1. Settings → Pages → Source 選「GitHub Actions」
2. Settings → Secrets and variables → Actions → New repository secret，名稱填 `MOENV_API_KEY`，值填環境部的金鑰
3. Actions → 部署水滴雷達 → Run workflow

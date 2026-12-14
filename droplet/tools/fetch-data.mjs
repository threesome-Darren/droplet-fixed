// 用法（在 droplet 資料夾）：  MOENV_API_KEY=你的金鑰 node tools/fetch-data.mjs
// 最新一期缺的項目會自動往回找最多 12 個月（MOENV_BACKFILL=6 可改成 6 個月）。
// 需要 Node 18+。金鑰到 https://data.moenv.gov.tw 免費申請。
// 河川水質監測資料的資料集代碼是 WQX_P_01（wqx_p_02 是別的資料集，不要用）。
import { writeFileSync, mkdirSync } from "node:fs";
const KEY = process.env.MOENV_API_KEY, ID = process.env.MOENV_DATASET || "wqx_p_01";
if (!KEY) { console.error("請先設定 MOENV_API_KEY"); process.exit(1); }

const LIMIT = 1000;
// 抓一整期資料；ym＝"2026_09" 這種格式，不給就是最新一期
async function fetchAll(ym) {
  const rows = []; let prevFirst = null;
  for (let off = 0; off < 200000; off += LIMIT) {
    const url = `https://data.moenv.gov.tw/api/v2/${ID}?api_key=${KEY}&limit=${LIMIT}&offset=${off}&format=json${ym ? "&year_month=" + ym : ""}`;
    let r;
    for (let k = 1; ; k++) {                    // 每次最多等 60 秒，失敗重試 2 次
      try { r = await fetch(url, { signal: AbortSignal.timeout(60000) }); break; }
      catch (e) { if (k >= 3) throw new Error(`連線逾時或失敗（${e.name}）`); console.warn("重試", k, e.name); }
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}（檢查金鑰或資料集代碼）`);
    const txt = await r.text();
    if (!txt.trim().startsWith("{") && !txt.trim().startsWith("[")) throw new Error("API 回應不是 JSON：" + txt.slice(0, 80));
    const j = JSON.parse(txt), a = Array.isArray(j) ? j : (j.records || []);
    const first = JSON.stringify(a[0] || null);
    if (a.length && first === prevFirst) { console.warn("API 回傳重複分頁，停止此期"); break; }
    prevFirst = first;
    rows.push(...a); console.log(ym || "最新一期", "已取得", rows.length, "筆");
    if (a.length < LIMIT) break;
  }
  return rows;
}
const rows = await fetchAll();
if (!rows.length || !rows[0].river) throw new Error("取回的資料沒有 river 欄位，資料集代碼可能不是河川水質（應為 wqx_p_01）");
// 各測項的辨識（中文名稱或英文縮寫皆可）；溶氧排除「飽和度」
const ITEMS = [
  ["DO",   x => x.itemengabbreviation === "DO" || (/溶氧/.test(x.itemname) && !/飽和/.test(x.itemname))],
  ["BOD",  x => /BOD/i.test(x.itemengabbreviation || "") || /生化需氧/.test(x.itemname)],
  ["SS",   x => x.itemengabbreviation === "SS" || /^懸浮固體/.test(x.itemname)],
  ["NH3",  x => /^NH3/i.test(x.itemengabbreviation || "") || /^氨氮/.test(x.itemname)],
  ["coli", x => /大腸桿菌群/.test(x.itemname)],
];
const parse = v => { const t = String(v ?? "").trim().replace(/,/g, ""); const m = t.match(/^(<|＜)?\s*(-?\d+(?:\.\d+)?)/); return m ? { v:+m[2], lt:!!m[1] } : null; };

// 檢查用：列出含「氧」「氮」「懸浮」「大腸」的測項名稱
const names = new Map();
for (const x of rows) if (/氧|氮|懸浮|大腸/.test(x.itemname)) names.set(x.itemname, (names.get(x.itemname) || 0) + 1);
console.log("相關測項名稱：", [...names].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n, c]) => `${n}(${c})`).join("、"));

const bySite = new Map();
for (const x of rows) { const k = x.siteid || x.sitename; if (!bySite.has(k)) bySite.set(k, []); bySite.get(k).push(x); }
const out = [];
for (const [id, list] of bySite) {
  const core = list.filter(x => ITEMS.slice(0, 4).some(([, f]) => f(x)));
  const month = String((core.length ? core : list).map(x => x.sampledate).sort().pop()).slice(0, 7);   // 該站最近一次採樣的月份
  const f = list[0], s = { id, name:f.sitename, river:f.river, basin:f.basin, county:f.county, township:f.township,
    lat:+f.twd97lat, lng:+f.twd97lon, date:month, BODlt:false };
  for (const [key, test] of ITEMS) {
    const it = list.filter(x => String(x.sampledate).slice(0, 7) === month && test(x)).sort((a, b) => String(a.sampledate).localeCompare(b.sampledate)).pop();
    const p = it && parse(it.itemvalue);
    s[key] = p ? p.v : null; if (key === "BOD" && p) s.BODlt = p.lt;
  }
  if (Number.isFinite(s.lat) && Number.isFinite(s.lng)) out.push(s);
}
// ── 回補：最新一期沒測（或還沒公布）的項目，往回找最近一次有數值的月份 ──
// 每個補上的數值都會在 s.dates[項目] 記下實際月份，網頁會標示出來。
// 回溯月數可用 MOENV_BACKFILL 調整（預設 12，設 0 就不回補）。
const BACK = Number(process.env.MOENV_BACKFILL ?? 12);
const missing = () => out.reduce((n, s) => n + ITEMS.filter(([k]) => s[k] == null).length, 0);
const byId = new Map(out.map(s => [String(s.id), s]));
const [y0, m0] = (out.map(s => s.date).sort().pop() || "").split("-").map(Number);
console.log("回補前缺少的數值：", missing());
for (let i = 1; i <= BACK && missing() > 0 && y0; i++) {
  const d = new Date(y0, m0 - 1 - i, 1), ym = `${d.getFullYear()}_${String(d.getMonth() + 1).padStart(2, "0")}`;
  let past; try { past = await fetchAll(ym); } catch (e) { console.warn("略過", ym, e.message); continue; }
  past.sort((a, b) => String(b.sampledate).localeCompare(String(a.sampledate)));   // 同月多筆取最新
  let n = 0;
  for (const x of past) {
    const s = byId.get(String(x.siteid || x.sitename)); if (!s) continue;
    for (const [key, test] of ITEMS) {
      if (s[key] != null || !test(x)) continue;
      const p = parse(x.itemvalue); if (!p) continue;
      s[key] = p.v; if (key === "BOD") s.BODlt = p.lt;
      (s.dates ||= {})[key] = String(x.sampledate).slice(0, 7); n++;
    }
  }
  console.log(ym, "補上", n, "個數值，還缺", missing());
}
mkdirSync("public/data", { recursive:true });
writeFileSync("public/data/stations.json", JSON.stringify(out));
for (const [key] of ITEMS) console.log(key, "有資料的測站：", out.filter(s => s[key] != null).length);
console.log("完成：", out.length, "個測站，", new Set(out.map(s => s.river)).size, "條河川 → public/data/stations.json");
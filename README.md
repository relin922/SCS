# 南臺科大開課總表查詢與排課工具

給南臺科技大學學生用的純靜態排課與總表查詢網站，資料來源為學校[開課總表系統](https://webap.stust.edu.tw/courinfo/)。

學校原有的 ASP.NET 查詢頁在切換條件和比對衝堂時比較麻煩，這個專案透過 GitHub Actions 定期把課表抓下來轉成靜態 JSON，前端直接部署在 GitHub Pages 上，不需要後端伺服器。

## 功能

- **班級課表預填**：選好學期與班級後直接帶入該班必修課，可自行決定是否一併帶入導師時間、寒修或自選課。
- **週課表預覽與模擬加選**：即時檢查衝堂與學分上限提醒；點課表上的空堂可直接反查該時段能選的課。手機版預設可同頁顯示週一至週五，勾選顯示週末時改為橫向捲動。
- **多條件篩選**：支援關鍵字（課名、課號、教師、班級）、開課單位、修別、通識領域、星期節次，以及「只看不衝堂」等條件組合。
- **畢業學分試算**：可依各系標準自訂門檻，勾選各學期修課紀錄與及格／不及格狀態，粗估目前進度。
- **深淺色模式與本機儲存**：所有排課紀錄與畢業門檻設定都存在瀏覽器的 `localStorage`，不會上傳任何資料。

## 專案結構

```text
.
├── .github/workflows/
│   └── deploy.yml          # 定時爬蟲與 GitHub Pages 部署流程
├── docs/                   # GitHub Pages 靜態網站目錄
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   └── data/               # 爬蟲產出的各學期課程 JSON 與 index.json
└── scraper/
    ├── scrape.py           # 南臺開課總表爬蟲
    ├── test_scrape.py      # 單元測試
    └── requirements.txt
```

## 本機執行

### 1. 安裝爬蟲套件並抓取資料

需要 Python 3.10 以上版本。

```bash
pip install -r scraper/requirements.txt

# 抓取最新 8 個學期（輸出至 docs/data）
python scraper/scrape.py

# 只抓單一學期
python scraper/scrape.py --semes 115-1

# 維護最新 8 個學期，但只重抓最新 2 個，其餘沿用本機既有 JSON
python scraper/scrape.py --count 8 --refresh-latest 2
```

常用參數：
- `--out-dir`：輸出路徑，預設 `docs/data`
- `--semes`：指定單一學期代碼（如 `115-1`），留空則依 `--count` 抓取
- `--count`：維護最新幾個學期，預設 `8`
- `--refresh-latest`：只重抓最新幾個學期，較舊學期有本機檔就略過，預設 `0`（全部檢查）
- `--delay`：請求間隔秒數，預設 `0.3`
- `--force`：即使課表內容無異動也強制覆寫 JSON 與時間戳

### 2. 跑單元測試

```bash
cd scraper
python -m unittest discover -p "test_*.py" -v
```

### 3. 預覽網頁

直接開 `index.html` 會因為瀏覽器 CORS 限制讀不到 `data/*.json`，請用本機伺服器開啟：

```bash
python -m http.server 8000 -d docs
```

接著打開 `http://localhost:8000` 即可。

## GitHub Actions 部署設定

1. 到倉庫的 **Settings → Pages**，將 **Source** 改為 **GitHub Actions**。
2. 工作流 `.github/workflows/deploy.yml` 預設會在每週日台灣時間中午 12:00 自動執行，維護最新 8 個學期並重抓最新 2 個學期，有異動才會 commit 回倉庫並重新部署。
3. 也可以從 **Actions** 頁面手動觸發，支援指定學期（`semes`）、調整重抓範圍（`refresh_latest`，設為 `0` 即全量重抓）或只重部署網頁（`skip_scrape`）。

## 注意事項

- 課程時間、學分與開課異動以南臺科技大學官方選課系統公告為準，本工具僅供排課參考。
- 爬蟲已加入請求延遲與內容比對機制，請避免把 `--delay` 調得過低造成學校伺服器負擔。

Co-Authored-By: Claude <noreply@anthropic.com>

# 南臺科技大學｜班級必修預填 × 總表即時分析工具（GitHub Pages 版）

這是一個**純靜態網站 + GitHub Actions 自動爬蟲**的選課輔助工具。  
不需要固定 IP、不需要自己開電腦或掛伺服器，只要部署到 GitHub Pages 即可隨時隨地透過網址開啟使用！

---

## 架構說明

- **自動化資料層（`scraper/scrape.py` + `.github/workflows/deploy.yml`）**
  - 由 GitHub Actions 每天定時（台灣時間 12:00）或手動觸發，直接向南臺科大課程資訊系統（`courinfo`）爬取最新開課總表。
  - 將課程資料正規化（Unicode NFC、排除第 10 節、年級解析、通識領域標記）後，輸出為靜態 JSON 至 `docs/data/` 並自動部署。
- **純靜態前端（`docs/index.html`, `docs/style.css`, `docs/app.js`）**
  - 保留單頁一覽設計（無分頁切換），支援多學期切換、班級系定必修預填、週課表視覺化、各星期獨立指定節次篩選、自動依年級由低到高排列與即時衝堂偵測。
  - 你的選課與模擬清單會自動儲存在瀏覽器 `localStorage`，重新整理不會遺失。

---

## 3 步驟部署到你自己的 GitHub Pages

### 步驟 1：建立 GitHub Repository 並上傳檔案
1. 在 GitHub 建立一個新的公開（Public）倉庫（例如 `stust-course-planner`）。
2. 將本資料夾內的所有檔案（包含隱藏資料夾 `.github/`）上傳或 `git push` 到 `main` 分支。

### 步驟 2：開啟 Actions 寫入權限與 Pages 設定
1. 進入倉庫的 **Settings** → **Actions** → **General**：
   - 拉到最下方 **Workflow permissions**，選擇 **Read and write permissions**，按下 **Save**。
2. 進入倉庫的 **Settings** → **Pages**：
   - 在 **Build and deployment** 的 **Source** 下拉選單，選擇 **GitHub Actions**。

### 步驟 3：觸發首次爬蟲並取得網址
1. 進入倉庫上方的 **Actions** 分頁，點選左側的 **「更新南臺開課總表並部署至 GitHub Pages」**。
2. 點擊右側 **Run workflow** → 確認執行（首次抓取約需 1～2 分鐘）。
3. 執行完成後，回到 **Settings** → **Pages** 或該次 Action 的 `deploy` 步驟，即可看到專屬的 `https://<你的帳號>.github.io/<倉庫名稱>/` 網址！

---

## 本機測試（選用）

如果你想在自己電腦預覽靜態網頁：

```powershell
# 1. 先抓取資料到 docs/data/
python -m pip install -r scraper/requirements.txt
python scraper/scrape.py --out-dir docs/data --count 1

# 2. 啟動本機靜態伺服器
python -m http.server 8000 --directory docs
```

接著開啟瀏覽器瀏覽 `http://localhost:8000` 即可。

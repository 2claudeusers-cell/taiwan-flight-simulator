# Taiwan Flight Simulator

在瀏覽器裡飛越臺灣的 3D 飛行模擬遊戲。使用真實地形與正射影像、兩架自製飛機（含 3D 駕駛艙）、四座機場、多種天氣，以及臺北市中心約三萬個建物。

僅供娛樂，不可用於真實飛行訓練或導航。

## 遊玩

需要支援 WebGL 2 的電腦瀏覽器，以及鍵盤和滑鼠；也可以用手把或搖桿。按鍵與靈敏度在主選單的「操控設定」調整。手機目前沒有操作介面。飛行中按 `H` 顯示操作說明。

## 開發

```
npm ci
npm run dev
```

`npm test` 執行測試，`npm run build` 產生正式版到 `dist/`。推送到 `main` 分支後，`.github/workflows/pages.yml` 會測試、建置並部署到 GitHub Pages。

說明文件：[架構](docs/ARCHITECTURE.md)、[資料來源](docs/DATA_SOURCES.md)、[測試報告](docs/TEST_REPORT.md)。

## 資料與授權

- 正射影像 © 內政部國土測繪中心，由瀏覽器直接向該中心的免申請服務讀取，本專案不儲存或重新發布。商業使用條件未確認，請勿用於商業用途。
- 機場與臺北建物資料 © [OpenStreetMap 貢獻者](https://www.openstreetmap.org/copyright)。`public/data/taipei-buildings.bin`、`src/game/airport/layouts/*.json` 和 `src/game/city/taipei.json` 的地標輪廓以 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。
- 地形：Terrain Tiles（Mapzen／AWS），SRTM 與 GMTED2010 由美國地質調查局提供，ETOPO1 由 NOAA 提供。
- 飛機、駕駛艙和地標外形為自製，不對應任何真實機型或航空公司；地標是簡化外形，不是真實模型。
- 程式碼目前沒有附開放原始碼授權。

# 架構

## 執行方式

```powershell
npm install
npm run dev        # http://localhost:5173
npm test
npm run build      # 輸出到 dist/，可放在任何靜態主機
npm run preview
```

`dev` 和 `build` 會先執行 `scripts/copy-cesium.mjs`，把 Cesium 執行時需要的檔案複製到 `public/cesium`。

## 一幀的流程

`Game.tick(dt)` 是唯一的主迴圈：

1. `Controls` 把按鍵轉成平滑的桿量。
2. `FlightModel` 以固定 1/120 秒步進，與 FPS 無關。
3. `renderPose()` 外推不足一步的時間，避免景物抖動。
4. `CameraRig` 算出鏡頭（以飛機為原點，單位公尺）。
5. `World`（CesiumJS）繪製地球。
6. `AircraftLayer`（Three.js）用同一個鏡頭繪製飛機。
7. HUD 讀取同一份 `FlightData`。

## CesiumJS 與 Three.js 整合

兩張畫布疊放：下層是 Cesium，上層是背景透明的 Three.js。

| 問題 | 做法 |
| --- | --- |
| 精度 | Three.js 以飛機為原點，數值永遠很小。只有 Cesium 使用地心座標 |
| 座標 | 機體（前、右、下）和 NED 都以 `(x, y, z) → (y, -z, -x)` 轉成 Three.js 軸向 |
| 相機 | 每幀由同一個姿態同時設定兩邊。Cesium 的視角以長邊計算，因此先換算 |
| 順序 | 先 Cesium，後 Three.js。飛機永遠在最上層 |
| 影子 | Three.js 在飛機下方的地面高度放一片只接收陰影的平面 |
| 跑道 | 以圖磚方式貼在 Cesium 地表，因此沒有深度衝突 |

**已知限制：** 兩張畫布不共用深度，所以山或建築擋在鏡頭與飛機之間時，飛機仍會顯示在前面。加入 3D 建築時需要處理，選項是讓鏡頭避開障礙物，或把飛機改由 Cesium 繪製。

## 地形

`TerrainSource` 是畫面與物理共用的唯一高程來源，所以輪子接觸的地面就是玩家看到的地面。每張來源圖磚供 16 張 Cesium 圖磚使用，減少請求。跑道附近會整平到公布的標高。

高度以海平面為準，並直接當作橢球高使用。整個場景一致偏移約 20 公尺，不影響飛行。

## 飛行動力學

`src/game/physics` 不依賴畫面，可在 Node 中測試。

- 六自由度剛體；升力、阻力、側力與三軸力矩使用無因次係數。
- 失速：線性升力平滑過渡到平板模型。
- ISA 大氣、地面效應、高速波阻、襟翼、起落架、減速板、風切與亂流。
- 起落架為彈簧阻尼加摩擦力。
- `FlightAssist` 只移動舵面，不直接改變姿態，因此仍受空氣動力限制。按 T 可關閉。

簡化：忽略慣性積、螺旋槳扭力與滑流、單發失效、重心變化與地球自轉。

目前沒有安裝 Rapier。起落架屬於飛行模型的一部分；Rapier 會在有建築碰撞需求時加入。

## 3D 駕駛艙

`src/game/aircraft/cockpit` 為每架飛機建立駕駛艙，按 C 切換。進入後隱藏外部機身和畫面上的儀表。

- 所有儀表只讀 `CockpitFrame`：`FlightData`、實際舵面位置、導航計算、地形。沒有自行產生的數值。
- Swallow 180：指針式空速表、地平儀、高度表、轉彎側滑儀、航向儀、升降速度表、轉速表、燃油表、襟翼表、磁羅盤，另有 GPS。
- Strait 200：主飛行顯示器、導航顯示器、發動機與系統顯示器。兩側螢幕顯示相同內容。
- GPS 和導航顯示器的地形來自概略高程圖磚（第 9 級）。尚未載入的區域留黑，不會畫成海。
- 指針角度在 `gaugeMath.ts`、距離與方位在 `navigation.ts`，兩者都有自動測試。

簡化：航向與方位都是真北，沒有磁差；兩具發動機共用油門，所以讀數相同；頂板旋鈕只是裝飾，不能操作。

**幀節奏：** GPU 滿載時，更新螢幕貼圖必須等佇列中的畫面全部完成，造成卡頓。因此上一幀還沒畫完時不送出新的一幀（`AircraftLayer.busy`），客機每幀最多更新一個螢幕。

## 機場

`src/game/airport/layouts/*.json` 是機場平面圖（以公尺為單位，x 向東、y 向北），畫面、物理和路線規劃共用同一份。目前有松山與桃園；清泉崗和高雄只有跑道。

| 部分 | 做法 |
| --- | --- |
| 整地 | `gradeTerrain` 把跑道、滑行道、停機坪和建築的凸包整平到公布的跑道標高，向外 570 公尺內漸變到自然地形 |
| 鋪面與標線 | `layoutPaint.ts` 即時畫成地圖圖磚，貼在地形上，不會與地面交錯閃爍 |
| 建築 | `AirportBuildings.ts` 由輪廓產生網格，每座機場一次繪製。窗戶、門和夜間燈光在著色器中計算，沒有貼圖檔 |
| 燈光 | `AirportLights.ts`：跑道、進場、滑行道燈在夜間或能見度低於 8 公里時亮起；PAPI 依觀看角度變色，白天也亮 |
| 滑行路線 | `taxi.ts` 用最短路徑從停機坪找到跑道頭，避開跑道本身，以綠燈顯示 |
| 碰撞 | `obstacles.ts` 檢查機身端點是否進入建築或空橋的輪廓與高度範圍；空橋下方可以通過 |

簡化：建築不在地面投影（只有貼地的柔和陰影）；飛機在 Three.js 層，所以不會被建築遮住；沒有其他飛機、車輛和地勤。

## 天氣

`src/game/weather/weather.ts` 定義七種天氣，是畫面與物理共用的唯一來源。日出、日落時間依當天日期計算。

| 影響 | 做法 |
| --- | --- |
| 體積雲 | `Atmosphere.ts` 以 Cesium 後製階段沿視線取樣 3D 雜訊，解析度為畫面的 40% 至 70%（依畫質）。雲固定在地面座標上，隨風飄移，並在地面投下影子 |
| 霧與霾 | 密度隨高度遞減，沿視線精確積分，因此可以爬升飛出霧層 |
| 雨 | `Rain.ts` 在鏡頭周圍繪製雨絲，方向由飛機速度和風決定；雲底以上沒有雨 |
| 光線 | 陰天雲層下方失去直射陽光，飛出雲頂後恢復 |
| 飛行 | 風、亂流（封閉雲層內更強）、濕跑道抓地力 |

簡化：分散的雲塊內部沒有額外亂流；飛機在 Three.js 層，所以不會被遠處的雲遮住；沒有雷電、積冰、擋風玻璃水滴。雲的模式每 435 公里重複一次。

## 目錄

```
src/app            頁面切換
src/config         畫質與飛行設定
src/game           主迴圈、aircraft（含 cockpit）、physics、camera、controls、airport、navigation、weather
src/geospatial     cesium、terrain、imagery
src/rendering      Three.js 圖層、造型工具、材質、動態解析度
src/ui             menus、hud
src/tests          自動測試
scripts            test-pilot.js：在瀏覽器中以鍵盤事件自動試飛；show-weather.js：切換天氣供檢查；import-airport.mjs：轉換機場圖資
```

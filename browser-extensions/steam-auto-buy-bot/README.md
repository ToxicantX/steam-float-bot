# steam-auto-buy-bot (V1 Playwright flow)

V1 后端已切到 **Playwright 网页抓取链路**：
- 搜索：打开 Steam 搜索页 URL 抓取结果卡片（含 exterior）
- 选择：前端可直接使用抓取结果进行选择
- 扫描：打开指定 listing 页，按页抓取（每页最多 10 条），逐条 hover 图片读取浮窗 float
- 过滤：按 `maxFloat / maxPrice / maxBuys` 过滤并排序返回候选
- 购买：仍为 dry-run（不真实下单）

## 启动

```bash
cd browser-extensions/steam-auto-buy-bot
npm install
npm start
```

打开：`http://localhost:3040`

## 关键接口（V1）

- `POST /api/search-items`
  - 入参：`{ keyword, weaponFilter? }`
  - 行为：Playwright 打开 `https://steamcommunity.com/market/search?...` 抓取卡片并返回 `items`
- `POST /api/scan`
  - 入参（可选）：`{ marketHashName, maxFloat, maxPrice, maxBuys, maxPages }`
  - 默认使用配置中的 `selectedMarketHashName`
  - 行为：Playwright 打开 listing 页，逐页抓取 + hover 提 float，返回：
    - `scannedRows`（所有扫描行）
    - `candidates`（过滤+排序后）
- `POST /api/buy`
  - 仍为 dry-run，仅返回计划购买 listingId

## 精确测试步骤

1. 启动服务：
   ```bash
   npm start
   ```
2. 打开页面：`http://localhost:3040`
3. 在“关键词搜索”输入例如：`AK-47`，点击“搜索枪名”
4. 在结果列表选择任意条目（会自动填充 listing URL）
5. 设置：
   - `maxFloat` 例如 `0.15`
   - `maxPrice` 例如 `20`
   - `maxBuysPerRun` 例如 `3`
6. 点击“开始扫描”
   - 预期：日志返回 `mode: playwright-v1`
   - 且包含：`scannedRows`、`candidates`、`totalScannedRows`、`totalPassed`
7. 点击“执行购买(测试)”
   - 预期：返回 `mode: dry-run`，`planned` 为 listingId 列表，不会真实购买

## 备注

- 由于 Steam 页面结构/地区价格格式会变化，价格与 float 解析是 best-effort。
- 若 hover 浮窗未出现，对应行 `floatOk=false`，不会进入候选列表。
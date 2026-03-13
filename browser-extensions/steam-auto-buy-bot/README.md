# steam-auto-buy-bot (v0.1 scaffold)

Web 控制台风格（类似 task-monitor）的自动购枪项目骨架。

## 启动

```bash
cd browser-extensions/steam-auto-buy-bot
npm install
npm start
```

打开 `http://localhost:3040`

## 当前状态

- ✅ 可视化配置面板（两步式：先搜枪，再选外观）
- ✅ 配置持久化（data/config.json）
- ✅ Steam 搜索接口接入：`/api/search-items`
- ✅ 动态外观选项接口：`/api/exteriors`
- ✅ 外观最低价预览接口：`/api/price-preview`
- ✅ 扫描/购买接口占位
- ✅ 购买接口默认 requireManualConfirm，且仅 dry-run
- ⏳ 待接入 Playwright 扫描与真实购买执行器

## 配置项

- targetItem
- maxFloat
- maxPrice
- maxSlippage
- maxBuysPerRun
- requireManualConfirm

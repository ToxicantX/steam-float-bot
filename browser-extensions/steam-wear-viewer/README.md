# Steam 枪磨损查看插件

目标页面：`https://steamcommunity.com/market/search`

## 功能
- 在 Steam 市场搜索结果中识别 CS2 外观磨损：
  - Factory New（崭新出厂）
  - Minimal Wear（略有磨损）
  - Field-Tested（久经沙场）
  - Well-Worn（破损不堪）
  - Battle-Scarred（战痕累累）
- 在物品名称下方显示彩色磨损标签（英文缩写 + 中文）。

## 安装（Chrome/Edge）
1. 打开扩展管理页：`chrome://extensions/`（或 `edge://extensions/`）
2. 打开“开发者模式”
3. 选择“加载已解压的扩展程序”
4. 选择本项目目录 `steam-wear-viewer`

## 说明
- 当前版本基于市场列表物品名中的标准外观文本进行识别。
- 如果页面结构变化，可在 `content.js` 里调整选择器。

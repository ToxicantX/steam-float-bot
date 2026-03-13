import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = 3040;

const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

const defaultConfig = {
  targetItem: 'AUG | 钢铁哨兵',
  maxFloat: 0.15,
  maxPrice: 10,
  maxSlippage: 0.3,
  maxBuysPerRun: 1,
  requireManualConfirm: true
};

function ensureConfig() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(CONFIG_PATH)) fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaultConfig, null, 2));
}

function readConfig() {
  ensureConfig();
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
}

function writeConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/config', (req, res) => {
  res.json(readConfig());
});

app.post('/api/config', (req, res) => {
  const oldCfg = readConfig();
  const merged = { ...oldCfg, ...req.body };
  writeConfig(merged);
  res.json({ ok: true, config: merged });
});

app.post('/api/scan', (req, res) => {
  const cfg = readConfig();
  // TODO: 接 Playwright/Steam 市场抓取逻辑
  res.json({
    ok: true,
    mode: 'scan-only',
    config: cfg,
    candidates: [],
    note: '扫描器尚未接入（下一步接 Playwright + 已有磨损识别链路）'
  });
});

app.post('/api/buy', (req, res) => {
  const cfg = readConfig();
  if (cfg.requireManualConfirm && !req.body?.confirmed) {
    return res.status(400).json({ ok: false, error: 'manual_confirmation_required' });
  }
  // TODO: 接入真实购买流程（建议保留 dry-run + 二次确认）
  res.json({ ok: true, mode: 'dry-run', note: '购买执行器尚未接入，当前仅演示确认流程。' });
});

app.listen(PORT, () => {
  ensureConfig();
  console.log(`steam-auto-buy-bot UI: http://localhost:${PORT}`);
});

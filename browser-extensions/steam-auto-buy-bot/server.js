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
  appid: 730,
  currency: 23,
  listingUrl: '',
  selectedMarketHashName: '',
  targetKeyword: 'AUG | 钢铁哨兵',
  selectedBaseItem: 'AUG | 钢铁哨兵',
  selectedExteriors: [],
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
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
  // 向前兼容旧配置字段
  const migrated = {
    ...defaultConfig,
    ...raw,
    targetKeyword: raw.targetKeyword || raw.targetItem || defaultConfig.targetKeyword,
    selectedBaseItem: raw.selectedBaseItem || raw.targetItem || defaultConfig.selectedBaseItem,
    selectedExteriors: Array.isArray(raw.selectedExteriors) ? raw.selectedExteriors : defaultConfig.selectedExteriors
  };
  return migrated;
}

function writeConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function parseExterior(hashName = '') {
  const m = hashName.match(/(?:\(([^)]+)\)|（([^）]+)）)$/);
  return m ? (m[1] || m[2] || '').trim() : '';
}

function baseName(hashName = '') {
  return hashName
    .replace(/\s*(?:\(([^)]+)\)|（([^）]+)）)\s*$/, '')
    .trim();
}

function weaponPrefix(hashName = '') {
  const m = hashName.match(/^([^|]+)\|/);
  return m ? m[1].trim() : 'Unknown';
}

async function steamSearch({ query, appid = 730, start = 0, count = 50 }) {
  const url = new URL('https://steamcommunity.com/market/search/render/');
  url.searchParams.set('query', query);
  url.searchParams.set('start', String(start));
  url.searchParams.set('count', String(count));
  url.searchParams.set('search_descriptions', '0');
  url.searchParams.set('sort_column', 'default');
  url.searchParams.set('sort_dir', 'desc');
  url.searchParams.set('appid', String(appid));
  url.searchParams.set('norender', '1');

  const resp = await fetch(url, {
    headers: { 'User-Agent': 'steam-auto-buy-bot/0.2' }
  });
  if (!resp.ok) throw new Error(`steam_search_http_${resp.status}`);
  return resp.json();
}

async function priceOverview({ marketHashName, appid = 730, currency = 23 }) {
  const url = new URL('https://steamcommunity.com/market/priceoverview/');
  url.searchParams.set('appid', String(appid));
  url.searchParams.set('currency', String(currency));
  url.searchParams.set('market_hash_name', marketHashName);

  const resp = await fetch(url, {
    headers: { 'User-Agent': 'steam-auto-buy-bot/0.2' }
  });
  if (!resp.ok) throw new Error(`steam_price_http_${resp.status}`);
  return resp.json();
}

function parsePriceToNumber(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/[^\d.,]/g, '');
  if (!cleaned) return null;
  const normalized = cleaned.replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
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

app.post('/api/search-items', async (req, res) => {
  try {
    const cfg = readConfig();
    const keyword = (req.body?.keyword || cfg.targetKeyword || '').trim();
    const weaponFilter = (req.body?.weaponFilter || '').trim();
    if (!keyword) return res.status(400).json({ ok: false, error: 'keyword_required' });

    const isLikelyChineseName = /[\u4e00-\u9fa5]/.test(keyword) && !keyword.includes('|');

    const fallbackQueries = isLikelyChineseName
      ? [keyword, keyword.replace(/\s+/g, '').trim()]
      : [
          keyword,
          keyword.replace(/\s*\|\s*.+$/, '').trim(),
          keyword.replace(/[|]/g, ' ').replace(/\s+/g, ' ').trim()
        ];

    let dedupQueries = fallbackQueries.filter((v, i, arr) => v && arr.indexOf(v) === i);

    // 中文关键词在部分区域可能检索不到，若给了武器前缀，追加武器兜底检索
    if (isLikelyChineseName && weaponFilter) {
      dedupQueries = [...dedupQueries, weaponFilter].filter((v, i, arr) => v && arr.indexOf(v) === i);
    }

    let data = null;
    let usedQuery = keyword;
    for (const q of dedupQueries) {
      const d = await steamSearch({ query: q, appid: cfg.appid, count: 100 });
      if ((d.total_count || 0) > 0 || (d.results || []).length > 0) {
        data = d;
        usedQuery = q;
        break;
      }
      data = d;
      usedQuery = q;
    }

    let results = (data.results || []).map((r) => ({
      hashName: r.hash_name,
      name: r.name,
      sellPriceText: r.sell_price_text,
      sellListings: r.sell_listings,
      appid: r.asset_description?.appid || cfg.appid,
      icon: r.asset_description?.icon_url ? `https://community.fastly.steamstatic.com/economy/image/${r.asset_description.icon_url}/96fx96f` : null,
      baseItem: baseName(r.hash_name),
      exterior: parseExterior(r.hash_name),
      weaponPrefix: weaponPrefix(r.hash_name)
    }));

    if (isLikelyChineseName && usedQuery === keyword) {
      results = results.filter((r) => r.baseItem.includes(keyword));
    }

    if (weaponFilter) {
      const wf = weaponFilter.toLowerCase();
      results = results.filter((r) => r.weaponPrefix.toLowerCase() === wf);
    }

    const baseMap = new Map();
    for (const it of results) {
      if (!baseMap.has(it.baseItem)) {
        baseMap.set(it.baseItem, {
          baseItem: it.baseItem,
          weaponPrefix: it.weaponPrefix,
          sampleHashName: it.hashName,
          samplePrice: it.sellPriceText,
          count: 0
        });
      }
      baseMap.get(it.baseItem).count += 1;
    }

    const weaponPrefixes = [...new Set(results.map((r) => r.weaponPrefix))].sort();

    res.json({
      ok: true,
      keyword,
      usedQuery,
      isLikelyChineseName,
      total: results.length,
      items: results,
      baseItems: [...baseMap.values()],
      weaponPrefixes
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/exteriors', async (req, res) => {
  try {
    const cfg = readConfig();
    const baseItem = (req.body?.baseItem || cfg.selectedBaseItem || '').trim();
    if (!baseItem) return res.status(400).json({ ok: false, error: 'baseItem_required' });

    const data = await steamSearch({ query: baseItem, appid: cfg.appid, count: 100 });
    const results = data.results || [];

    const variants = [];
    const seen = new Set();

    for (const r of results) {
      const hn = r.hash_name || '';
      if (baseName(hn) !== baseItem) continue;
      const ext = parseExterior(hn) || '未标注';
      const key = `${ext}::${hn}`;
      if (seen.has(key)) continue;
      seen.add(key);
      variants.push({
        exterior: ext,
        marketHashName: hn,
        samplePrice: r.sell_price_text || null,
        sellListings: r.sell_listings || 0
      });
    }

    const exteriorOptions = [...new Set(variants.map((v) => v.exterior))];
    res.json({ ok: true, baseItem, exteriorOptions, variants });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/price-preview', async (req, res) => {
  try {
    const cfg = readConfig();
    const variants = req.body?.variants || [];
    if (!Array.isArray(variants) || variants.length === 0) {
      return res.status(400).json({ ok: false, error: 'variants_required' });
    }

    const rows = [];
    for (const v of variants) {
      try {
        const p = await priceOverview({ marketHashName: v.marketHashName, appid: cfg.appid, currency: cfg.currency });
        rows.push({
          exterior: v.exterior,
          marketHashName: v.marketHashName,
          success: p.success,
          lowestPriceText: p.lowest_price || null,
          medianPriceText: p.median_price || null,
          volume: p.volume || null
        });
      } catch (e) {
        rows.push({
          exterior: v.exterior,
          marketHashName: v.marketHashName,
          success: false,
          error: e.message
        });
      }
    }

    res.json({ ok: true, rows, note: '价格来自 Steam priceoverview。' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/import-listing-url', async (req, res) => {
  try {
    const cfg = readConfig();
    const listingUrl = (req.body?.listingUrl || '').trim();
    if (!listingUrl) return res.status(400).json({ ok: false, error: 'listingUrl_required' });

    let u;
    try { u = new URL(listingUrl); } catch { return res.status(400).json({ ok: false, error: 'invalid_url' }); }

    const m = u.pathname.match(/^\/market\/listings\/(\d+)\/(.+)$/);
    if (!m) return res.status(400).json({ ok: false, error: 'invalid_listing_path' });

    const appid = Number(m[1]) || cfg.appid;
    const marketHashName = decodeURIComponent(m[2]);
    const selectedBaseItem = baseName(marketHashName);
    const exterior = parseExterior(marketHashName);

    // get price overview for direct listing
    let price = null;
    try {
      const p = await priceOverview({ marketHashName, appid, currency: cfg.currency });
      price = {
        lowestPriceText: p.lowest_price || null,
        medianPriceText: p.median_price || null,
        volume: p.volume || null,
        success: !!p.success
      };
    } catch (e) {
      price = { success: false, error: e.message };
    }

    const merged = {
      ...cfg,
      appid,
      listingUrl,
      selectedMarketHashName: marketHashName,
      selectedBaseItem,
      selectedExteriors: exterior ? [exterior] : cfg.selectedExteriors,
      targetKeyword: selectedBaseItem
    };
    writeConfig(merged);

    res.json({
      ok: true,
      appid,
      marketHashName,
      selectedBaseItem,
      exterior,
      price,
      config: merged
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/scan', async (req, res) => {
  try {
    const cfg = readConfig();

    if (!cfg.selectedBaseItem) {
      return res.status(400).json({ ok: false, error: 'selectedBaseItem_required' });
    }

    const data = await steamSearch({ query: cfg.selectedBaseItem, appid: cfg.appid, count: 120 });
    const all = (data.results || []).filter((r) => baseName(r.hash_name || '') === cfg.selectedBaseItem);

    const selectedExteriors = Array.isArray(cfg.selectedExteriors) ? cfg.selectedExteriors : [];
    const variants = all
      .map((r) => ({
        exterior: parseExterior(r.hash_name) || '未标注',
        marketHashName: r.hash_name,
        sellListings: r.sell_listings || 0,
        samplePriceText: r.sell_price_text || null
      }))
      .filter((v) => selectedExteriors.length === 0 || selectedExteriors.includes(v.exterior));

    const candidates = [];
    for (const v of variants) {
      try {
        const p = await priceOverview({ marketHashName: v.marketHashName, appid: cfg.appid, currency: cfg.currency });
        const lowestNum = parsePriceToNumber(p.lowest_price);
        const withinMaxPrice = lowestNum != null && lowestNum <= Number(cfg.maxPrice || 0);

        candidates.push({
          marketHashName: v.marketHashName,
          exterior: v.exterior,
          sellListings: v.sellListings,
          lowestPriceText: p.lowest_price || null,
          lowestPrice: lowestNum,
          withinMaxPrice,
          pass: withinMaxPrice
        });
      } catch (e) {
        candidates.push({
          marketHashName: v.marketHashName,
          exterior: v.exterior,
          sellListings: v.sellListings,
          error: e.message,
          pass: false
        });
      }
    }

    const passed = candidates.filter((c) => c.pass);

    res.json({
      ok: true,
      mode: 'scan-only',
      config: cfg,
      totalChecked: candidates.length,
      totalPassed: passed.length,
      candidates,
      note: '当前为价格与外观筛选扫描（未接入实时 float 抓取）。'
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/buy', (req, res) => {
  const cfg = readConfig();
  if (cfg.requireManualConfirm && !req.body?.confirmed) {
    return res.status(400).json({ ok: false, error: 'manual_confirmation_required' });
  }
  res.json({ ok: true, mode: 'dry-run', note: '购买执行器尚未接入，当前仅演示确认流程。' });
});

app.listen(PORT, () => {
  ensureConfig();
  console.log(`steam-auto-buy-bot UI: http://localhost:${PORT}`);
});

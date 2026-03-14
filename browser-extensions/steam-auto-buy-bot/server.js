import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = Number(process.env.PORT || 3040);

const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

const EXTERIOR_FLOAT_RANGE = {
  'Factory New': { min: 0.0, max: 0.07 },
  'Minimal Wear': { min: 0.07, max: 0.15 },
  'Field-Tested': { min: 0.15, max: 0.38 },
  'Well-Worn': { min: 0.38, max: 0.45 },
  'Battle-Scarred': { min: 0.45, max: 1.0 }
};

const defaultConfig = {
  appid: 730,
  currency: 23,
  listingUrl: '',
  targetKeyword: '',
  weaponFilter: '',
  selectedBaseItem: '',
  selectedMarketHashName: '',
  selectedExteriors: [],
  maxFloat: 0.15,
  maxPrice: 10,
  maxBuysPerRun: 1,
  requireManualConfirm: true,
  strictFloatRequired: true,
  lastScan: null
};

function ensureConfig() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(CONFIG_PATH)) fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaultConfig, null, 2));
}

function readConfig() {
  ensureConfig();
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
  return { ...defaultConfig, ...raw };
}

function writeConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function parseExterior(hashName = '') {
  const m = hashName.match(/(?:\(([^)]+)\)|（([^）]+)）)$/);
  return m ? (m[1] || m[2] || '').trim() : '';
}

function baseName(hashName = '') {
  return hashName.replace(/\s*(?:\(([^)]+)\)|（([^）]+)）)\s*$/, '').trim();
}

function weaponPrefix(hashName = '') {
  const m = hashName.match(/^([^|]+)\|/);
  return m ? m[1].trim() : 'Unknown';
}

function parsePriceToNumber(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/[^\d.,]/g, '');
  if (!cleaned) return null;
  const normalized = cleaned.replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
}

async function steamSearch({ query, appid = 730, start = 0, count = 100 }) {
  const url = new URL('https://steamcommunity.com/market/search/render/');
  url.searchParams.set('query', query);
  url.searchParams.set('start', String(start));
  url.searchParams.set('count', String(count));
  url.searchParams.set('search_descriptions', '0');
  url.searchParams.set('sort_column', 'default');
  url.searchParams.set('sort_dir', 'desc');
  url.searchParams.set('appid', String(appid));
  url.searchParams.set('norender', '1');

  const resp = await fetch(url, { headers: { 'User-Agent': 'steam-auto-buy-bot/0.3' } });
  if (!resp.ok) throw new Error(`steam_search_http_${resp.status}`);
  return resp.json();
}

async function priceOverview({ marketHashName, appid = 730, currency = 23 }) {
  const url = new URL('https://steamcommunity.com/market/priceoverview/');
  url.searchParams.set('appid', String(appid));
  url.searchParams.set('currency', String(currency));
  url.searchParams.set('market_hash_name', marketHashName);

  const resp = await fetch(url, { headers: { 'User-Agent': 'steam-auto-buy-bot/0.3' } });
  if (!resp.ok) throw new Error(`steam_price_http_${resp.status}`);
  return resp.json();
}

async function listingRender({ marketHashName, appid = 730, start = 0, count = 20 }) {
  const encodedName = encodeURIComponent(marketHashName);
  const url = new URL(`https://steamcommunity.com/market/listings/${appid}/${encodedName}/render/`);
  url.searchParams.set('start', String(start));
  url.searchParams.set('count', String(count));
  url.searchParams.set('currency', '23');
  url.searchParams.set('format', 'json');
  url.searchParams.set('norender', '1');

  const resp = await fetch(url, { headers: { 'User-Agent': 'steam-auto-buy-bot/0.3' } });
  if (!resp.ok) throw new Error(`steam_listing_http_${resp.status}`);
  return resp.json();
}

function normalizeInspectLink(link, listing) {
  if (!link) return null;
  return String(link)
    .replace('%listingid%', String(listing?.listingId || ''))
    .replace('%assetid%', String(listing?.assetId || ''));
}

async function fetchFloatByInspectLink(inspectLink, listing = null) {
  const normalized = normalizeInspectLink(inspectLink, listing || {});
  if (!normalized) {
    return { floatValue: null, floatSource: 'no_inspect_link', floatOk: false };
  }

  const url = new URL('https://api.csgofloat.com/');
  url.searchParams.set('url', normalized);

  try {
    const resp = await fetch(url, { headers: { 'User-Agent': 'steam-auto-buy-bot/0.3' } });
    if (!resp.ok) {
      return { floatValue: null, floatSource: `csgofloat_http_${resp.status}`, floatOk: false };
    }

    const payload = await resp.json();
    const floatValue = payload?.iteminfo?.floatvalue;
    if (Number.isFinite(floatValue)) {
      return { floatValue, floatSource: 'csgofloat', floatOk: true };
    }

    return { floatValue: null, floatSource: 'csgofloat_no_float', floatOk: false };
  } catch {
    return { floatValue: null, floatSource: 'csgofloat_error', floatOk: false };
  }
}

function buildAssetMap(assets = {}) {
  const map = new Map();
  for (const appAssets of Object.values(assets || {})) {
    for (const contextAssets of Object.values(appAssets || {})) {
      for (const [assetId, asset] of Object.entries(contextAssets || {})) {
        map.set(assetId, asset);
      }
    }
  }
  return map;
}

function mapListingRows(payload, { marketHashName, exterior = '', maxRows = 20 } = {}) {
  const listingInfo = payload?.listinginfo || {};
  const assetMap = buildAssetMap(payload?.assets || {});

  const rows = [];
  for (const [listingId, info] of Object.entries(listingInfo)) {
    if (rows.length >= maxRows) break;

    const asset = assetMap.get(String(info.asset?.id || '')) || null;
    const convertedPrice = Number.isFinite(info.converted_price)
      ? info.converted_price / 100
      : null;

    rows.push({
      listingId,
      marketHashName,
      exterior,
      convertedPrice,
      convertedFee: Number.isFinite(info.converted_fee) ? info.converted_fee / 100 : null,
      convertedCurrencyId: info.converted_currencyid ?? null,
      totalPrice: Number.isFinite(info.converted_price) && Number.isFinite(info.converted_fee)
        ? (info.converted_price + info.converted_fee) / 100
        : convertedPrice,
      assetId: info.asset?.id || null,
      contextId: info.asset?.contextid || null,
      appid: info.asset?.appid || null,
      inspectLink: asset?.market_actions?.[0]?.link || null,
      floatValue: null,
      floatSource: 'unavailable',
      floatOk: false
    });
  }

  rows.sort((a, b) => (a.totalPrice ?? 999999) - (b.totalPrice ?? 999999));
  return rows;
}

function mapResult(r, fallbackAppid = 730) {
  return {
    hashName: r.hash_name,
    name: r.name,
    sellPriceText: r.sell_price_text,
    sellListings: r.sell_listings,
    appid: r.asset_description?.appid || fallbackAppid,
    icon: r.asset_description?.icon_url
      ? `https://community.fastly.steamstatic.com/economy/image/${r.asset_description.icon_url}/96fx96f`
      : null,
    baseItem: baseName(r.hash_name),
    exterior: parseExterior(r.hash_name),
    weaponPrefix: weaponPrefix(r.hash_name)
  };
}

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/config', (req, res) => res.json(readConfig()));

app.post('/api/config', (req, res) => {
  const cfg = { ...readConfig(), ...req.body };
  writeConfig(cfg);
  res.json({ ok: true, config: cfg });
});

app.post('/api/import-listing-url', async (req, res) => {
  try {
    const cfg = readConfig();
    const listingUrl = String(req.body?.listingUrl || '').trim();
    if (!listingUrl) return res.status(400).json({ ok: false, error: 'listingUrl_required' });

    let u;
    try { u = new URL(listingUrl); } catch { return res.status(400).json({ ok: false, error: 'invalid_url' }); }

    const m = u.pathname.match(/^\/market\/listings\/(\d+)\/(.+)$/);
    if (!m) return res.status(400).json({ ok: false, error: 'invalid_listing_path' });

    const appid = Number(m[1]) || cfg.appid;
    const marketHashName = decodeURIComponent(m[2]);
    const selectedBaseItem = baseName(marketHashName);
    const exterior = parseExterior(marketHashName);

    const merged = {
      ...cfg,
      appid,
      listingUrl,
      targetKeyword: selectedBaseItem,
      selectedBaseItem,
      selectedMarketHashName: marketHashName,
      selectedExteriors: exterior ? [exterior] : cfg.selectedExteriors
    };

    writeConfig(merged);
    res.json({ ok: true, config: merged, selectedBaseItem, marketHashName, exterior });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/search-items', async (req, res) => {
  try {
    const cfg = readConfig();
    const keyword = String(req.body?.keyword || cfg.targetKeyword || '').trim();
    const weaponFilter = String(req.body?.weaponFilter || '').trim();
    if (!keyword) return res.status(400).json({ ok: false, error: 'keyword_required' });

    const data = await steamSearch({ query: keyword, appid: cfg.appid, count: 100 });
    let items = (data.results || []).map((r) => mapResult(r, cfg.appid));

    if (weaponFilter) {
      const wf = weaponFilter.toLowerCase();
      items = items.filter((i) => i.weaponPrefix.toLowerCase() === wf);
    }

    const baseMap = new Map();
    for (const it of items) {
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

    const merged = { ...cfg, targetKeyword: keyword, weaponFilter };
    writeConfig(merged);

    res.json({
      ok: true,
      keyword,
      total: items.length,
      items,
      baseItems: [...baseMap.values()],
      weaponPrefixes: [...new Set(items.map((i) => i.weaponPrefix))].sort(),
      searchPageUrl: `https://steamcommunity.com/market/search?appid=${cfg.appid}&q=${encodeURIComponent(keyword)}`
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/select-item', (req, res) => {
  const cfg = readConfig();
  const selected = req.body?.item;
  if (!selected?.hashName) return res.status(400).json({ ok: false, error: 'item_hashName_required' });

  const merged = {
    ...cfg,
    selectedMarketHashName: selected.hashName,
    selectedBaseItem: baseName(selected.hashName),
    selectedExteriors: selected.exterior ? [selected.exterior] : cfg.selectedExteriors,
    targetKeyword: baseName(selected.hashName)
  };
  writeConfig(merged);

  res.json({ ok: true, config: merged });
});

app.post('/api/exteriors', async (req, res) => {
  try {
    const cfg = readConfig();
    const baseItem = (req.body?.baseItem || cfg.selectedBaseItem || '').trim();
    if (!baseItem) return res.status(400).json({ ok: false, error: 'baseItem_required' });

    const data = await steamSearch({ query: baseItem, appid: cfg.appid, count: 120 });
    const variants = (data.results || [])
      .map((r) => mapResult(r, cfg.appid))
      .filter((x) => x.baseItem === baseItem)
      .map((x) => ({
        exterior: x.exterior || '未标注',
        marketHashName: x.hashName,
        samplePrice: x.sellPriceText || null,
        sellListings: x.sellListings || 0
      }));

    const dedup = [];
    const seen = new Set();
    for (const v of variants) {
      const key = `${v.exterior}::${v.marketHashName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      dedup.push(v);
    }

    res.json({ ok: true, baseItem, exteriorOptions: [...new Set(dedup.map((x) => x.exterior))], variants: dedup });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/price-preview', async (req, res) => {
  try {
    const cfg = readConfig();
    const variants = Array.isArray(req.body?.variants) ? req.body.variants : [];
    if (!variants.length) return res.status(400).json({ ok: false, error: 'variants_required' });

    const rows = [];
    for (const v of variants) {
      try {
        const p = await priceOverview({ marketHashName: v.marketHashName, appid: cfg.appid, currency: cfg.currency });
        rows.push({
          exterior: v.exterior,
          marketHashName: v.marketHashName,
          success: !!p.success,
          lowestPriceText: p.lowest_price || null,
          medianPriceText: p.median_price || null,
          volume: p.volume || null
        });
      } catch (e) {
        rows.push({ exterior: v.exterior, marketHashName: v.marketHashName, success: false, error: e.message });
      }
    }

    res.json({ ok: true, rows });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/listing-rows', async (req, res) => {
  try {
    const cfg = readConfig();
    const marketHashName = String(req.body?.marketHashName || cfg.selectedMarketHashName || '').trim();
    const exterior = String(req.body?.exterior || parseExterior(marketHashName) || '').trim();
    const start = Math.max(0, Number(req.body?.start || 0));
    const count = Math.min(100, Math.max(1, Number(req.body?.count || 20)));

    if (!marketHashName) {
      return res.status(400).json({ ok: false, error: 'marketHashName_required' });
    }

    const payload = await listingRender({ marketHashName, appid: cfg.appid, start, count });
    const rows = mapListingRows(payload, { marketHashName, exterior, maxRows: count });

    res.json({
      ok: true,
      marketHashName,
      exterior,
      totalListings: payload?.total_count ?? rows.length,
      returned: rows.length,
      rows
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post('/api/scan', async (req, res) => {
  try {
    const cfg = readConfig();
    if (!cfg.selectedBaseItem) return res.status(400).json({ ok: false, error: 'selectedBaseItem_required' });

    const data = await steamSearch({ query: cfg.selectedBaseItem, appid: cfg.appid, count: 120 });
    const selectedExteriors = Array.isArray(cfg.selectedExteriors) ? cfg.selectedExteriors : [];

    let variants = (data.results || [])
      .map((r) => mapResult(r, cfg.appid))
      .filter((x) => x.baseItem === cfg.selectedBaseItem)
      .filter((x) => !selectedExteriors.length || selectedExteriors.includes(x.exterior));

    // unique by market_hash_name
    const uniq = new Map();
    variants.forEach((v) => uniq.set(v.hashName, v));
    variants = [...uniq.values()];

    const listingCandidates = [];
    const candidates = [];
    for (const v of variants) {
      try {
        const p = await priceOverview({ marketHashName: v.hashName, appid: cfg.appid, currency: cfg.currency });
        const lowestPrice = parsePriceToNumber(p.lowest_price);
        const withinMaxPrice = lowestPrice != null && lowestPrice <= Number(cfg.maxPrice || 0);

        const range = EXTERIOR_FLOAT_RANGE[v.exterior] || null;
        const passFloat = range ? Number(cfg.maxFloat || 1) >= range.min : true;

        const pass = withinMaxPrice && passFloat;

        let listingRows = [];
        try {
          const listingPayload = await listingRender({ marketHashName: v.hashName, appid: cfg.appid, start: 0, count: 10 });
          listingRows = mapListingRows(listingPayload, {
            marketHashName: v.hashName,
            exterior: v.exterior,
            maxRows: 10
          });

          const maxFloat = Number(cfg.maxFloat || 1);
          const strictFloatRequired = cfg.strictFloatRequired !== false;
          for (const row of listingRows) {
            const rowWithinMaxPrice = row.totalPrice != null && row.totalPrice <= Number(cfg.maxPrice || 0);
            const floatInfo = await fetchFloatByInspectLink(row.inspectLink, row);
            const floatPass = floatInfo.floatOk
              ? floatInfo.floatValue <= maxFloat
              : (strictFloatRequired ? false : true);

            listingCandidates.push({
              marketHashName: v.hashName,
              displayName: v.name,
              exterior: v.exterior,
              listingId: row.listingId,
              totalPrice: row.totalPrice,
              convertedPrice: row.convertedPrice,
              convertedFee: row.convertedFee,
              inspectLink: row.inspectLink,
              floatValue: floatInfo.floatValue,
              floatSource: floatInfo.floatSource,
              floatOk: floatInfo.floatOk,
              withinMaxPrice: rowWithinMaxPrice,
              passFloat: floatPass,
              pass: rowWithinMaxPrice && floatPass
            });
          }
        } catch {
          // listing rows are best-effort scaffold and should not break existing scan flow
        }

        candidates.push({
          marketHashName: v.hashName,
          displayName: v.name,
          exterior: v.exterior,
          sellListings: v.sellListings,
          listingRowsCount: listingRows.length,
          lowestPriceText: p.lowest_price || null,
          lowestPrice,
          estimatedFloatRange: range,
          withinMaxPrice,
          passFloat,
          pass
        });
      } catch (e) {
        candidates.push({ marketHashName: v.hashName, displayName: v.name, exterior: v.exterior, error: e.message, pass: false });
      }
    }

    candidates.sort((a, b) => (a.lowestPrice ?? 999999) - (b.lowestPrice ?? 999999));
    listingCandidates.sort((a, b) => (a.totalPrice ?? 999999) - (b.totalPrice ?? 999999));
    const passed = candidates.filter((c) => c.pass);

    const lastScan = {
      at: new Date().toISOString(),
      totalChecked: candidates.length,
      totalPassed: passed.length,
      passedHashNames: passed.map((p) => p.marketHashName)
    };

    writeConfig({ ...cfg, lastScan });

    res.json({
      ok: true,
      mode: 'scan-only',
      config: { ...cfg, lastScan },
      totalChecked: candidates.length,
      totalPassed: passed.length,
      totalListingCandidates: listingCandidates.length,
      candidates,
      listingCandidates,
      note: cfg.strictFloatRequired === false
        ? '已按外观 + 价格 + 逐条实时 float筛选（float不可用时按宽松模式放行）。'
        : '已按外观 + 价格 + 逐条实时 float筛选（严格模式：float不可用即不通过）。'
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

  const qty = Math.max(1, Number(cfg.maxBuysPerRun || 1));
  const planned = (cfg.lastScan?.passedHashNames || []).slice(0, qty);

  // 当前阶段仍是安全模拟执行
  res.json({
    ok: true,
    mode: 'dry-run',
    plannedCount: planned.length,
    planned,
    note: '当前为模拟下单（dry-run）。真实购买执行器待接入。'
  });
});

app.listen(PORT, () => {
  ensureConfig();
  console.log(`steam-auto-buy-bot UI: http://localhost:${PORT}`);
});

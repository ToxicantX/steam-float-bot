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
  preferHoverFirst: true,
  apiFloatEnabled: false,
  floatApiDelayMs: 450,
  floatApiRetries: 1,
  hoverFallbackEnabled: true,
  hoverTimeoutMs: 10000,
  hoverDebugMode: true,
  hoverHeadless: false,
  lastScan: null
};

const RUNTIME_STATE = {
  lastFloatApiCallAt: 0,
  hoverBrowser: null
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


function toMarketHashNameFromListingHref(href = '') {
  try {
    const u = new URL(href, 'https://steamcommunity.com');
    const m = u.pathname.match(/^\/market\/listings\/\d+\/(.+)$/);
    if (!m) return '';
    return decodeURIComponent(m[1]);
  } catch {
    return '';
  }
}

async function scrapeSearchResultCards({ query, appid = 730, maxCards = 80, timeoutMs = 15000 }) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ userAgent: 'steam-auto-buy-bot/0.3' });
  const page = await context.newPage();
  const url = `https://steamcommunity.com/market/search?appid=${appid}&q=${encodeURIComponent(query)}`;

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

    // 更鲁棒的等待：支持不同结构与懒加载
    const startAt = Date.now();
    let found = false;
    while (Date.now() - startAt < timeoutMs) {
      const c = await page.evaluate(() => {
        const selectors = [
          '#searchResultsRows .market_listing_row_link',
          '#searchResultsRows .market_listing_row',
          '#searchResultsRows .market_listing_searchresult',
          '#searchResultsRows [id^="result_"]'
        ];
        for (const s of selectors) {
          const n = document.querySelectorAll(s).length;
          if (n > 0) return n;
        }
        return 0;
      });
      if (c > 0) {
        found = true;
        break;
      }
      await page.waitForTimeout(350);
    }

    let items = [];

    if (!found) {
      // 页面 DOM 没渲染结果时，回退到页面同源 render 请求（沿用页面会话上下文）
      const renderData = await page.evaluate(async ({ q, appid, maxCount }) => {
        try {
          const u = new URL('/market/search/render/', location.origin);
          u.searchParams.set('query', q);
          u.searchParams.set('start', '0');
          u.searchParams.set('count', String(Math.max(20, maxCount)));
          u.searchParams.set('search_descriptions', '0');
          u.searchParams.set('sort_column', 'default');
          u.searchParams.set('sort_dir', 'desc');
          u.searchParams.set('appid', String(appid));
          u.searchParams.set('norender', '1');
          const r = await fetch(u.toString(), { credentials: 'include' });
          if (!r.ok) return { ok: false, status: r.status, results: [] };
          const j = await r.json();
          return { ok: true, status: 200, results: j.results || [] };
        } catch {
          return { ok: false, status: 0, results: [] };
        }
      }, { q: query, appid, maxCount: Math.max(1, Number(maxCards) || 80) });

      if (renderData?.ok && Array.isArray(renderData.results) && renderData.results.length > 0) {
        items = renderData.results.slice(0, Math.max(1, Number(maxCards) || 80)).map((r) => ({
          href: `https://steamcommunity.com/market/listings/${appid}/${encodeURIComponent(r.hash_name || '')}`,
          name: r.name || r.hash_name || '',
          sellPriceText: r.sell_price_text || '',
          sellListings: r.sell_listings || 0,
          icon: r.asset_description?.icon_url
            ? `https://community.fastly.steamstatic.com/economy/image/${r.asset_description.icon_url}/96fx96f`
            : null
        }));
      } else {
        const title = await page.title().catch(() => 'N/A');
        const htmlSnippet = await page.content().then((h) => h.slice(0, 1200)).catch(() => '');
        throw new Error(`search_results_not_found title=${title} url=${url} snippet=${htmlSnippet.replace(/\s+/g, ' ').slice(0, 260)}`);
      }
    }

    if (!items.length) {
      await page.waitForTimeout(600);

      items = await page.evaluate((maxCount) => {
      // 统一用链接节点优先，回退用 row 节点包一层
      let cards = Array.from(document.querySelectorAll('#searchResultsRows .market_listing_row_link'));
      if (!cards.length) {
        cards = Array.from(document.querySelectorAll('#searchResultsRows .market_listing_row')).map((row) => row.closest('a') || row);
      }
      cards = cards.slice(0, maxCount);

      return cards.map((card) => {
        const href = card.getAttribute('href') || card.querySelector('a.market_listing_row_link')?.getAttribute('href') || '';
        const scope = card.matches('.market_listing_row') ? card : (card.querySelector('.market_listing_row') || card);
        const name = scope.querySelector('.market_listing_item_name')?.textContent?.trim() || '';
        const listingText = scope.querySelector('.market_listing_num_listings_qty')?.textContent?.trim() || '';
        const priceText = scope.querySelector('.normal_price')?.textContent?.trim()
          || scope.querySelector('.sale_price')?.textContent?.trim()
          || scope.querySelector('.market_table_value span')?.textContent?.trim()
          || '';
        const icon = scope.querySelector('img.market_listing_item_img')?.getAttribute('src') || null;
        return {
          href,
          name,
          sellPriceText: priceText,
          sellListings: Number.parseInt((listingText || '').replace(/[^\d]/g, ''), 10) || 0,
          icon
        };
      });
    }, Math.max(1, Number(maxCards) || 80));
    }

    const mapped = items
      .map((it) => {
        const hashName = toMarketHashNameFromListingHref(it.href);
        if (!hashName) return null;
        return {
          hashName,
          name: it.name || hashName,
          sellPriceText: it.sellPriceText || null,
          sellListings: it.sellListings || 0,
          appid,
          icon: it.icon,
          listingUrl: it.href,
          baseItem: baseName(hashName),
          exterior: parseExterior(hashName),
          weaponPrefix: weaponPrefix(hashName)
        };
      })
      .filter(Boolean);

    return { items: mapped, searchPageUrl: url };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function scrapeListingRowsViaPlaywright({
  marketHashName,
  appid = 730,
  maxPages = 2,
  maxBuys = 20,
  maxFloat = 1,
  maxPrice = Number.POSITIVE_INFINITY,
  timeoutMs = 20000
}) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ userAgent: 'steam-auto-buy-bot/0.3' });
  const page = await context.newPage();
  const listingUrl = `https://steamcommunity.com/market/listings/${appid}/${encodeURIComponent(marketHashName)}`;

  const allRows = [];
  try {
    await page.goto(listingUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await page.waitForSelector('#searchResultsRows .market_listing_row', { timeout: timeoutMs });

    const pages = Math.max(1, Number(maxPages) || 1);
    for (let pageNo = 1; pageNo <= pages; pageNo += 1) {
      if (pageNo > 1) {
        const paged = page.locator(`#searchResults_btn_next`);
        if (!(await paged.count())) break;
        const disabled = await paged.getAttribute('class');
        if (String(disabled || '').includes('disabled')) break;
        await paged.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(1000);
      }

      const rows = page.locator('#searchResultsRows .market_listing_row');
      const count = Math.min(10, await rows.count());
      for (let i = 0; i < count; i += 1) {
        const row = rows.nth(i);
        const rowId = (await row.getAttribute('id')) || '';
        const listingIdMatch = rowId.match(/^listing_(\d+)$/);
        const listingId = listingIdMatch?.[1] || null;
        if (!listingId) continue;

        const priceText = (await row.locator('.market_listing_price_with_fee').first().innerText().catch(() => ''))
          || (await row.locator('.market_listing_their_price .market_table_value span').first().innerText().catch(() => ''))
          || '';
        const totalPrice = parsePriceToNumber(priceText);

        const imageLocator = row.locator(`img[id^="listing_${listingId}_"][id$="_image"], img.market_listing_item_img`).first();
        if (await imageLocator.count()) {
          await imageLocator.hover({ timeout: 3000 }).catch(() => {});
        } else {
          await row.hover({ timeout: 3000 }).catch(() => {});
        }
        await page.waitForTimeout(500);

        const hoverText = await page.evaluate(() => {
          const ids = ['#market_action_popup', '#largeiteminfo', '#iteminfo0_item_actions', '#iteminfo1_item_actions'];
          return ids.map((id) => document.querySelector(id)?.textContent || '').filter(Boolean).join('\n');
        });
        const floatValue = extractFloatFromText(hoverText);

        allRows.push({
          listingId,
          marketHashName,
          exterior: parseExterior(marketHashName),
          priceText: priceText || null,
          totalPrice,
          floatValue,
          floatOk: Number.isFinite(floatValue),
          page: pageNo
        });
      }
    }

    const filtered = allRows
      .filter((x) => x.totalPrice != null && x.totalPrice <= Number(maxPrice))
      .filter((x) => x.floatOk && x.floatValue <= Number(maxFloat))
      .sort((a, b) => (a.totalPrice - b.totalPrice) || (a.floatValue - b.floatValue))
      .slice(0, Math.max(1, Number(maxBuys) || 1));

    return {
      listingUrl,
      scannedRows: allRows,
      filteredCandidates: filtered
    };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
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

  const retries = Math.max(0, Number(listing?.floatApiRetries ?? 2));
  const minDelayMs = Math.max(200, Number(listing?.floatApiDelayMs ?? 450));
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const sinceLastCall = Date.now() - RUNTIME_STATE.lastFloatApiCallAt;
    if (sinceLastCall < minDelayMs) {
      await sleep(minDelayMs - sinceLastCall);
    }

    try {
      RUNTIME_STATE.lastFloatApiCallAt = Date.now();
      const resp = await fetch(url, { headers: { 'User-Agent': 'steam-auto-buy-bot/0.3' } });
      if (!resp.ok) {
        const retryable = resp.status === 429 || resp.status >= 500;
        if (retryable && attempt < retries) {
          await sleep(minDelayMs * (attempt + 1));
          continue;
        }
        return {
          floatValue: null,
          floatSource: `csgofloat_http_${resp.status}`,
          floatOk: false,
          floatMeta: { attempts: attempt + 1, via: 'api' }
        };
      }

      const payload = await resp.json();
      const floatValue = payload?.iteminfo?.floatvalue;
      if (Number.isFinite(floatValue)) {
        return {
          floatValue,
          floatSource: 'csgofloat',
          floatOk: true,
          floatMeta: { attempts: attempt + 1, via: 'api' }
        };
      }

      return {
        floatValue: null,
        floatSource: 'csgofloat_no_float',
        floatOk: false,
        floatMeta: { attempts: attempt + 1, via: 'api' }
      };
    } catch {
      if (attempt < retries) {
        await sleep(minDelayMs * (attempt + 1));
        continue;
      }
      return {
        floatValue: null,
        floatSource: 'csgofloat_error',
        floatOk: false,
        floatMeta: { attempts: attempt + 1, via: 'api' }
      };
    }
  }

  return {
    floatValue: null,
    floatSource: 'csgofloat_retries_exhausted',
    floatOk: false,
    floatMeta: { attempts: retries + 1, via: 'api' }
  };
}

function extractFloatFromText(text = '') {
  const m = String(text).match(/(?:float(?:\s*value)?|磨损(?:率|值|度)?)\s*[:：]?\s*(0?\.\d{1,16})/i);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
}

async function getHoverBrowser({ headless = true } = {}) {
  if (RUNTIME_STATE.hoverBrowser) return RUNTIME_STATE.hoverBrowser;
  const { chromium } = await import('playwright');
  RUNTIME_STATE.hoverBrowser = await chromium.launch({ headless, slowMo: headless ? 0 : 120 });
  return RUNTIME_STATE.hoverBrowser;
}

async function fetchFloatByHover({ marketHashName, appid = 730, listingId, timeoutMs = 10000, debugMode = false, headless = true }) {
  if (!listingId || !marketHashName) {
    return { floatValue: null, floatSource: 'hover_missing_input', floatOk: false, floatMeta: { via: 'hover' } };
  }

  let browser;
  try {
    browser = await getHoverBrowser({ headless });
  } catch {
    return { floatValue: null, floatSource: 'hover_playwright_unavailable', floatOk: false, floatMeta: { via: 'hover' } };
  }

  const context = await browser.newContext({ userAgent: 'steam-auto-buy-bot/0.3' });
  const page = await context.newPage();
  const encodedName = encodeURIComponent(marketHashName);
  const pageUrl = `https://steamcommunity.com/market/listings/${appid}/${encodedName}`;
  try {
    await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    const listingSelector = `#listing_${listingId}`;
    await page.waitForSelector(listingSelector, { timeout: Math.min(timeoutMs, 7000) });

    const hoverTargets = [
      `#listing_${listingId}_image`,
      `${listingSelector} .market_listing_item_img`,
      `${listingSelector} .market_listing_item_img_link`,
      `${listingSelector} .market_listing_item_name_link`,
      listingSelector
    ];

    let hovered = false;
    for (const selector of hoverTargets) {
      const el = page.locator(selector).first();
      if (await el.count()) {
        await el.hover({ timeout: 1500 }).catch(() => {});
        hovered = true;
        break;
      }
    }

    if (!hovered) {
      return { floatValue: null, floatSource: 'hover_target_missing', floatOk: false, floatMeta: { via: 'hover' } };
    }

    await page.waitForTimeout(1200);
    const bodyText = await page.locator('body').innerText();
    const floatValue = extractFloatFromText(bodyText);
    if (Number.isFinite(floatValue)) {
      return { floatValue, floatSource: 'steam_hover', floatOk: true, floatMeta: { via: 'hover' } };
    }

    const hoverTexts = await page.evaluate(() => {
      const ids = ['#market_action_popup', '#iteminfo0_item_actions', '#iteminfo1_item_actions', '#largeiteminfo'];
      const byId = ids.map((id) => document.querySelector(id)?.textContent || '').filter(Boolean);
      const extra = Array.from(document.querySelectorAll('div,span'))
        .map((el) => (el.textContent || '').trim())
        .filter((t) => t && t.length < 240 && /(磨损|float)/i.test(t));
      return [...byId, ...extra].join('\n');
    });
    const parsed = extractFloatFromText(hoverTexts);
    if (Number.isFinite(parsed)) {
      return { floatValue: parsed, floatSource: 'steam_hover', floatOk: true, floatMeta: { via: 'hover' } };
    }

    if (debugMode) {
      try {
        const dbgDir = '/tmp/steam-auto-buy-bot-debug';
        fs.mkdirSync(dbgDir, { recursive: true });
        const stamp = `${Date.now()}_${listingId}`;
        await page.screenshot({ path: `${dbgDir}/hover_${stamp}.png`, fullPage: true });
        fs.writeFileSync(`${dbgDir}/hover_${stamp}.txt`, hoverTexts + '\n\n---BODY---\n' + bodyText);
      } catch {}
    }

    return { floatValue: null, floatSource: 'hover_no_float', floatOk: false, floatMeta: { via: 'hover' } };
  } catch {
    return { floatValue: null, floatSource: 'hover_error', floatOk: false, floatMeta: { via: 'hover' } };
  } finally {
    await context.close().catch(() => {});
  }
}

async function fetchFloatHybrid({ inspectLink, row, cfg, marketHashName }) {
  const hoverEnabled = cfg.hoverFallbackEnabled !== false;
  const preferHoverFirst = cfg.preferHoverFirst !== false;
  const apiEnabled = cfg.apiFloatEnabled === true;

  if (hoverEnabled && preferHoverFirst) {
    const hover = await fetchFloatByHover({
      marketHashName,
      appid: cfg.appid,
      listingId: row?.listingId,
      timeoutMs: cfg.hoverTimeoutMs,
      debugMode: cfg.hoverDebugMode === true,
      headless: cfg.hoverHeadless !== false
    });
    if (hover.floatOk) {
      return {
        ...hover,
        floatMeta: { ...hover.floatMeta, order: 'hover->api' }
      };
    }

    if (apiEnabled) {
      const api = await fetchFloatByInspectLink(inspectLink, {
        ...row,
        floatApiRetries: cfg.floatApiRetries,
        floatApiDelayMs: cfg.floatApiDelayMs
      });
      if (api.floatOk) {
        return {
          ...api,
          floatMeta: { ...(api.floatMeta || {}), fallbackFrom: hover.floatSource, order: 'hover->api' }
        };
      }

      return {
        floatValue: null,
        floatSource: `${hover.floatSource}+${api.floatSource}`,
        floatOk: false,
        floatMeta: {
          via: 'hybrid',
          order: 'hover->api',
          hoverSource: hover.floatSource,
          apiSource: api.floatSource,
          apiAttempts: api.floatMeta?.attempts || null
        }
      };
    }

    return {
      floatValue: null,
      floatSource: hover.floatSource,
      floatOk: false,
      floatMeta: {
        via: 'hybrid',
        order: 'hover-only',
        hoverSource: hover.floatSource,
        apiSource: 'disabled'
      }
    };
  }

  // default: API first, hover fallback
  if (!apiEnabled) {
    if (!hoverEnabled) {
      return { floatValue: null, floatSource: 'api_disabled+hover_disabled', floatOk: false, floatMeta: { via: 'hybrid', order: 'disabled' } };
    }
    const hover = await fetchFloatByHover({
      marketHashName,
      appid: cfg.appid,
      listingId: row?.listingId,
      timeoutMs: cfg.hoverTimeoutMs,
      debugMode: cfg.hoverDebugMode === true,
      headless: cfg.hoverHeadless !== false
    });
    if (hover.floatOk) {
      return { ...hover, floatMeta: { ...(hover.floatMeta || {}), order: 'hover-only' } };
    }
    return { floatValue: null, floatSource: hover.floatSource, floatOk: false, floatMeta: { via: 'hybrid', order: 'hover-only' } };
  }

  const api = await fetchFloatByInspectLink(inspectLink, {
    ...row,
    floatApiRetries: cfg.floatApiRetries,
    floatApiDelayMs: cfg.floatApiDelayMs
  });
  if (api.floatOk || !hoverEnabled) return api;

  const hover = await fetchFloatByHover({
    marketHashName,
    appid: cfg.appid,
    listingId: row?.listingId,
    timeoutMs: cfg.hoverTimeoutMs
  });
  if (hover.floatOk) {
    return {
      ...hover,
      floatMeta: {
        ...hover.floatMeta,
        fallbackFrom: api.floatSource,
        apiAttempts: api.floatMeta?.attempts || null,
        order: 'api->hover'
      }
    };
  }

  return {
    floatValue: null,
    floatSource: `${api.floatSource}+${hover.floatSource}`,
    floatOk: false,
    floatMeta: {
      via: 'hybrid',
      order: 'api->hover',
      apiSource: api.floatSource,
      hoverSource: hover.floatSource,
      apiAttempts: api.floatMeta?.attempts || null
    }
  };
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

    const scraped = await scrapeSearchResultCards({ query: keyword, appid: cfg.appid, maxCards: 100 });
    let items = scraped.items || [];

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
      searchPageUrl: scraped.searchPageUrl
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
    const marketHashName = String(req.body?.marketHashName || cfg.selectedMarketHashName || '').trim();
    if (!marketHashName) return res.status(400).json({ ok: false, error: 'selectedMarketHashName_required' });

    const maxFloat = Number(req.body?.maxFloat ?? cfg.maxFloat ?? 1);
    const maxPrice = Number(req.body?.maxPrice ?? cfg.maxPrice ?? Number.POSITIVE_INFINITY);
    const maxBuys = Number(req.body?.maxBuys ?? cfg.maxBuysPerRun ?? 1);
    const maxPages = Number(req.body?.maxPages ?? 2);

    const scraped = await scrapeListingRowsViaPlaywright({
      marketHashName,
      appid: cfg.appid,
      maxPages,
      maxBuys,
      maxFloat,
      maxPrice
    });

    const lastScan = {
      at: new Date().toISOString(),
      selectedMarketHashName: marketHashName,
      totalScannedRows: scraped.scannedRows.length,
      totalPassed: scraped.filteredCandidates.length,
      passedListingIds: scraped.filteredCandidates.map((x) => x.listingId)
    };

    writeConfig({ ...cfg, lastScan });

    res.json({
      ok: true,
      mode: 'playwright-v1',
      marketHashName,
      listingUrl: scraped.listingUrl,
      maxPages,
      maxFloat,
      maxPrice,
      maxBuys,
      totalScannedRows: scraped.scannedRows.length,
      totalPassed: scraped.filteredCandidates.length,
      candidates: scraped.filteredCandidates,
      scannedRows: scraped.scannedRows,
      config: { ...cfg, lastScan },
      note: '已按页面逐页抓取（每页最多10条）并通过 hover 浮窗提取 float，再按价格+float 过滤排序。'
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
  const planned = (cfg.lastScan?.passedListingIds || cfg.lastScan?.passedHashNames || []).slice(0, qty);

  // 当前阶段仍是安全模拟执行
  res.json({
    ok: true,
    mode: 'dry-run',
    plannedCount: planned.length,
    planned,
    note: '当前为模拟下单（dry-run）。真实购买执行器待接入。'
  });
});

process.on('exit', () => {
  if (RUNTIME_STATE.hoverBrowser) {
    RUNTIME_STATE.hoverBrowser.close().catch(() => {});
    RUNTIME_STATE.hoverBrowser = null;
  }
});

app.listen(PORT, () => {
  ensureConfig();
  console.log(`steam-auto-buy-bot UI: http://localhost:${PORT}`);
});

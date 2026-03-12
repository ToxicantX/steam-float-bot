(() => {
  const cache = new Map();
  const inFlight = new Set();
  const queue = [];
  const queued = new Set();
  let queueRunning = false;

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function extractFloat(text) {
    const m = text.match(/(?:磨损率|Float(?: Value)?|Wear(?: Rating)?)\s*[:：]\s*([0-1](?:\.\d+)?)/i);
    return m ? Number(m[1]) : null;
  }

  function normalizeName(name) {
    return (name || '')
      .replace(/\s+/g, ' ')
      .replace(/[（(].*?[）)]/g, '')
      .trim();
  }

  function findFloatForName(itemName) {
    const target = normalizeName(itemName);
    const nodes = [...document.querySelectorAll('div, span')];

    for (const el of nodes) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;

      const text = (el.textContent || '').trim();
      if (!text || text.length < 6 || text.length > 600) continue;
      if (target && !text.includes(target)) continue;

      const fv = extractFloat(text);
      if (typeof fv === 'number' && Number.isFinite(fv)) return fv;

      const p = (el.parentElement?.textContent || '').trim();
      if (p && (!target || p.includes(target))) {
        const pf = extractFloat(p);
        if (typeof pf === 'number' && Number.isFinite(pf)) return pf;
      }
    }

    return null;
  }

  function ensureBadge(row) {
    const nameBlock = row.querySelector('.market_listing_item_name_block');
    const nameEl = row.querySelector('.market_listing_item_name');
    const detailsEl = row.querySelector('.market_listing_row_details');
    if (!nameBlock || !nameEl) return null;

    let wrap = row.querySelector('.wear-badge-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'wear-badge-wrap';
      if (detailsEl && detailsEl.parentElement === nameBlock) nameBlock.insertBefore(wrap, detailsEl);
      else nameEl.insertAdjacentElement('afterend', wrap);
    }

    let badge = wrap.querySelector('.wear-badge');
    if (!badge) {
      badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'wear-badge wear-ww';
      badge.style.cursor = 'pointer';
      wrap.appendChild(badge);
    }

    return badge;
  }

  function setBadge(row, text, cls = 'wear-ww') {
    const badge = ensureBadge(row);
    if (!badge) return;
    badge.className = `wear-badge ${cls}`;
    badge.textContent = text;
  }

  async function readFloatForRow(row) {
    const rowId = row.id || '';
    if (!rowId) return false;
    if (inFlight.has(rowId)) return false;

    if (cache.has(rowId)) {
      setBadge(row, `磨损 ${cache.get(rowId).toFixed(6)}`, 'wear-fn');
      return true;
    }

    inFlight.add(rowId);
    try {
      const name = (row.querySelector('.market_listing_item_name')?.textContent || '').trim();
      const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;

      setBadge(row, '读取磨损中...', 'wear-ft');

      // 批量模式下主动触发 hover 读取
      trigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true }));
      trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

      let fv = null;
      const start = Date.now();
      while (Date.now() - start < 3200) {
        fv = findFloatForName(name);
        if (typeof fv === 'number' && Number.isFinite(fv)) break;
        // eslint-disable-next-line no-await-in-loop
        await sleep(120);
      }

      trigger.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true, cancelable: true }));

      if (typeof fv === 'number') {
        cache.set(rowId, fv);
        setBadge(row, `磨损 ${fv.toFixed(6)}`, 'wear-fn');
        return true;
      }

      setBadge(row, '未读到，悬浮后再点', 'wear-bs');
      return false;
    } finally {
      inFlight.delete(rowId);
    }
  }

  function enqueueRow(row) {
    const rowId = row?.id;
    if (!rowId || queued.has(rowId)) return;
    queued.add(rowId);
    queue.push(row);
  }

  async function runQueue() {
    if (queueRunning) return;
    queueRunning = true;

    try {
      while (queue.length) {
        const row = queue.shift();
        if (!row || !document.contains(row)) continue;
        const rowId = row.id;
        queued.delete(rowId);

        // eslint-disable-next-line no-await-in-loop
        await readFloatForRow(row);
        // 防止页面卡和串值
        // eslint-disable-next-line no-await-in-loop
        await sleep(220);
      }
    } finally {
      queueRunning = false;
    }
  }

  function enqueueAllVisibleRows() {
    const rows = [...document.querySelectorAll('.market_listing_row[id^="listing_"]')];
    rows.forEach((row) => {
      if (cache.has(row.id)) return;
      enqueueRow(row);
    });
    runQueue();
  }

  function ensureGlobalButton() {
    if (document.getElementById('wear-fetch-all-btn')) return;

    const anchor = document.getElementById('searchResultsRows') || document.body;
    const btn = document.createElement('button');
    btn.id = 'wear-fetch-all-btn';
    btn.type = 'button';
    btn.textContent = '获取当前页全部磨损';
    btn.style.cssText = 'position:sticky;top:8px;z-index:9999;margin:8px 0;padding:6px 10px;border:1px solid #3b82f6;border-radius:8px;background:#111827;color:#fff;cursor:pointer;font-size:12px;';
    btn.addEventListener('click', () => {
      btn.textContent = '批量获取中...';
      enqueueAllVisibleRows();
      const timer = setInterval(() => {
        if (!queueRunning && queue.length === 0) {
          btn.textContent = '获取当前页全部磨损';
          clearInterval(timer);
        }
      }, 300);
    });

    anchor.parentElement?.insertBefore(btn, anchor);
  }

  function bindRow(row) {
    if (!row || row.dataset.floatBound === '1') return;
    row.dataset.floatBound = '1';

    setBadge(row, '点击获取磨损', 'wear-ww');

    const badge = ensureBadge(row);
    if (badge) {
      badge.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        readFloatForRow(row);
      });
    }
  }

  function bindAll(root = document) {
    root.querySelectorAll('.market_listing_row[id^="listing_"]').forEach(bindRow);
  }

  function observeRows() {
    const container = document.getElementById('searchResultsRows');
    if (!container) return;

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          if (n.matches?.('.market_listing_row[id^="listing_"]')) bindRow(n);
          n.querySelectorAll?.('.market_listing_row[id^="listing_"]').forEach(bindRow);
        });
      }
    });

    observer.observe(container, { childList: true, subtree: true });
  }

  function boot() {
    bindAll();
    observeRows();
    ensureGlobalButton();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

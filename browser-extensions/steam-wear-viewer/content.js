(() => {
  const MAX_AUTO_SCAN = 30;
  const cache = new Map();

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function setBadge(row, text, cls = 'wear-ft') {
    const nameBlock = row.querySelector('.market_listing_item_name_block');
    const nameEl = row.querySelector('.market_listing_item_name');
    const detailsEl = row.querySelector('.market_listing_row_details');
    if (!nameBlock || !nameEl) return;

    let wrap = row.querySelector('.wear-badge-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'wear-badge-wrap';
      if (detailsEl && detailsEl.parentElement === nameBlock) {
        nameBlock.insertBefore(wrap, detailsEl);
      } else {
        nameEl.insertAdjacentElement('afterend', wrap);
      }
    }

    let badge = wrap.querySelector('.wear-badge');
    if (!badge) {
      badge = document.createElement('span');
      wrap.appendChild(badge);
    }

    badge.className = `wear-badge ${cls}`;
    badge.textContent = text;
  }

  function readFloatFromHoverPanel() {
    // 在页面中寻找“磨损率：0.12345”或“Float: 0.12345”
    const nodes = document.querySelectorAll('div,span');
    const re = /(磨损率|Float)\s*[:：]\s*([0-1](?:\.\d+)?)/i;

    for (const n of nodes) {
      const t = (n.textContent || '').trim();
      if (!t || t.length > 120) continue;
      const m = t.match(re);
      if (m) return Number(m[2]);
    }

    return null;
  }

  async function probeFloatByHover(row) {
    const target =
      row.querySelector('.market_listing_item_img') ||
      row.querySelector('.market_listing_item_name');

    if (!target) return null;

    target.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true }));
    target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

    for (let i = 0; i < 12; i++) {
      await sleep(120);
      const fv = readFloatFromHoverPanel();
      if (typeof fv === 'number' && Number.isFinite(fv)) {
        target.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true, cancelable: true }));
        return fv;
      }
    }

    target.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true, cancelable: true }));
    return null;
  }

  async function processRow(row) {
    if (!row || row.dataset.floatDone === '1') return;
    row.dataset.floatDone = '1';

    const rowId = row.id || '';
    if (cache.has(rowId)) {
      setBadge(row, `磨损 ${cache.get(rowId).toFixed(6)}`, 'wear-fn');
      return;
    }

    setBadge(row, '磨损读取中...', 'wear-ft');

    const fv = await probeFloatByHover(row);
    if (typeof fv === 'number') {
      cache.set(rowId, fv);
      setBadge(row, `磨损 ${fv.toFixed(6)}`, 'wear-fn');
    } else {
      setBadge(row, '请悬浮一次读取磨损', 'wear-ww');
      // 用户手动悬浮时再补抓
      row.addEventListener(
        'mouseenter',
        async () => {
          if (cache.has(rowId)) return;
          const got = readFloatFromHoverPanel() ?? (await probeFloatByHover(row));
          if (typeof got === 'number') {
            cache.set(rowId, got);
            setBadge(row, `磨损 ${got.toFixed(6)}`, 'wear-fn');
          }
        },
        { once: true }
      );
    }
  }

  async function initialScan() {
    const rows = [...document.querySelectorAll('.market_listing_row[id^="listing_"]')].slice(0, MAX_AUTO_SCAN);
    for (const row of rows) {
      // 串行，避免把页面拖卡
      // eslint-disable-next-line no-await-in-loop
      await processRow(row);
    }
  }

  function observeNewRows() {
    const container = document.getElementById('searchResultsRows');
    if (!container) return;

    const observer = new MutationObserver((mutations) => {
      const addedRows = [];
      for (const m of mutations) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          if (n.matches?.('.market_listing_row[id^="listing_"]')) addedRows.push(n);
          n.querySelectorAll?.('.market_listing_row[id^="listing_"]').forEach((r) => addedRows.push(r));
        });
      }

      // 新数据按需处理，且限制批量
      addedRows.slice(0, 10).forEach((r) => processRow(r));
    });

    observer.observe(container, { childList: true, subtree: true });
  }

  async function boot() {
    await initialScan();
    observeNewRows();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      boot();
    }, { once: true });
  } else {
    boot();
  }
})();

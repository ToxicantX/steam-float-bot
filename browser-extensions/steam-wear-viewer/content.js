(() => {
  const cache = new Map();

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

  function extractFloatFromText(text) {
    const re = /(磨损率|Float)\s*[:：]\s*([0-1](?:\.\d+)?)/i;
    const m = text.match(re);
    return m ? Number(m[2]) : null;
  }

  function readFloatFromVisibleHover() {
    // 只读取当前可见 hover 容器，避免把别的条目旧值读过来导致“重复”
    const candidates = [
      ...document.querySelectorAll('.economy_item_hoverable, .hover_box, .item_desc_content, .inventory_iteminfo')
    ];

    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const text = (el.textContent || '').trim();
      if (!text || text.length < 6) continue;
      const fv = extractFloatFromText(text);
      if (typeof fv === 'number' && Number.isFinite(fv)) return fv;
    }

    return null;
  }

  async function waitForFloat(maxMs = 2400) {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      const fv = readFloatFromVisibleHover();
      if (typeof fv === 'number') return fv;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 120));
    }
    return null;
  }

  async function resolveRowFloat(row) {
    const rowId = row.id || '';
    if (!rowId) return;

    if (cache.has(rowId)) {
      setBadge(row, `磨损 ${cache.get(rowId).toFixed(6)}`, 'wear-fn');
      return;
    }

    setBadge(row, '读取磨损中...', 'wear-ft');

    const trigger =
      row.querySelector('.market_listing_item_img') ||
      row.querySelector('.market_listing_item_name') ||
      row;

    trigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true }));
    trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

    const fv = await waitForFloat();

    if (typeof fv === 'number') {
      cache.set(rowId, fv);
      setBadge(row, `磨损 ${fv.toFixed(6)}`, 'wear-fn');
    } else {
      setBadge(row, '悬浮图片后自动读取', 'wear-ww');
    }
  }

  function bindRow(row) {
    if (!row || row.dataset.floatBound === '1') return;
    row.dataset.floatBound = '1';

    setBadge(row, '悬浮图片后自动读取', 'wear-ww');

    const trigger =
      row.querySelector('.market_listing_item_img') ||
      row.querySelector('.market_listing_item_name') ||
      row;

    const handler = () => resolveRowFloat(row);
    trigger.addEventListener('mouseenter', handler, { passive: true });
    trigger.addEventListener('mousemove', handler, { passive: true });
  }

  function bindAll(root = document) {
    root
      .querySelectorAll('.market_listing_row[id^="listing_"]')
      .forEach(bindRow);
  }

  function observeNewRows() {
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
    observeNewRows();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

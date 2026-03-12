(() => {
  const cache = new Map();
  const inFlight = new Set();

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
      if (detailsEl && detailsEl.parentElement === nameBlock) nameBlock.insertBefore(wrap, detailsEl);
      else nameEl.insertAdjacentElement('afterend', wrap);
    }

    let badge = wrap.querySelector('.wear-badge');
    if (!badge) {
      badge = document.createElement('span');
      wrap.appendChild(badge);
    }

    badge.className = `wear-badge ${cls}`;
    badge.textContent = text;
  }

  function extractFloat(text) {
    const m = text.match(/(?:磨损率|Float)\s*[:：]\s*([0-1](?:\.\d+)?)/i);
    return m ? Number(m[1]) : null;
  }

  function getVisibleHoverText() {
    const nodes = document.querySelectorAll('.hover_box, .item_desc_content, .inventory_iteminfo');
    for (const el of nodes) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const t = (el.textContent || '').trim();
      if (t.length > 10) return t;
    }
    return '';
  }

  async function resolveRowFloat(row) {
    const rowId = row.id || '';
    if (!rowId || inFlight.has(rowId)) return;

    if (cache.has(rowId)) {
      setBadge(row, `磨损 ${cache.get(rowId).toFixed(6)}`, 'wear-fn');
      return;
    }

    inFlight.add(rowId);
    try {
      const name = (row.querySelector('.market_listing_item_name')?.textContent || '').trim();
      const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;

      setBadge(row, '读取磨损中...', 'wear-ft');

      trigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true }));
      trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

      let fv = null;
      const start = Date.now();
      while (Date.now() - start < 2600) {
        const text = getVisibleHoverText();
        // 关键：必须匹配当前行名称，防止把上一条/别条的悬浮值写进来
        if (text && name && text.includes(name)) {
          fv = extractFloat(text);
          if (typeof fv === 'number' && Number.isFinite(fv)) break;
        }
        // eslint-disable-next-line no-await-in-loop
        await sleep(120);
      }

      trigger.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true, cancelable: true }));

      if (typeof fv === 'number') {
        cache.set(rowId, fv);
        setBadge(row, `磨损 ${fv.toFixed(6)}`, 'wear-fn');
      } else {
        setBadge(row, '读取失败（悬浮后重试）', 'wear-bs');
      }
    } finally {
      inFlight.delete(rowId);
    }
  }

  function bindRow(row) {
    if (!row || row.dataset.floatBound === '1') return;
    row.dataset.floatBound = '1';
    setBadge(row, '悬浮图片自动读取', 'wear-ww');

    const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;
    trigger.addEventListener('mouseenter', () => resolveRowFloat(row), { passive: true });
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
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

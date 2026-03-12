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
    const m = text.match(/(?:磨损率|Float(?: Value)?|Wear(?: Rating)?)\s*[:：]\s*([0-1](?:\.\d+)?)/i);
    return m ? Number(m[1]) : null;
  }

  function getVisibleFloatFromPage() {
    // Steam 新版悬浮卡片 class 名会变化，直接从当前可见文本里提取更稳
    const text = (document.body?.innerText || '').trim();
    if (!text) return null;
    return extractFloat(text);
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
      const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;

      setBadge(row, '读取磨损中...', 'wear-ft');

      // 用户真实悬浮时会触发，这里补一个 move 促进卡片刷新
      trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

      let fv = null;
      const start = Date.now();
      while (Date.now() - start < 3200) {
        fv = getVisibleFloatFromPage();
        if (typeof fv === 'number' && Number.isFinite(fv)) break;
        // eslint-disable-next-line no-await-in-loop
        await sleep(120);
      }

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

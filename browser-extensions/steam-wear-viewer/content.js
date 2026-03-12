(() => {
  function findInspectLink(row) {
    return row.querySelector('.market_listing_row_action a[href^="steam://rungame/"]')?.getAttribute('href') || null;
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
      const badge = document.createElement('span');
      badge.className = 'wear-badge wear-ft';
      badge.textContent = '磨损获取中...';
      wrap.appendChild(badge);

      if (detailsEl && detailsEl.parentElement === nameBlock) {
        nameBlock.insertBefore(wrap, detailsEl);
      } else {
        nameEl.insertAdjacentElement('afterend', wrap);
      }
    }

    return wrap.querySelector('.wear-badge');
  }

  function setBadge(row, text, cls = 'wear-ft') {
    const badge = ensureBadge(row);
    if (!badge) return;
    badge.className = `wear-badge ${cls}`;
    badge.textContent = text;
  }

  function formatFloat(value) {
    return Number(value).toFixed(5);
  }

  async function processRow(row) {
    if (!row || row.dataset.floatDone === '1') return;
    row.dataset.floatDone = '1';

    const inspectLink = findInspectLink(row);
    if (!inspectLink) {
      setBadge(row, '无检视链接', 'wear-ww');
      return;
    }

    setBadge(row, '磨损获取中...', 'wear-ft');

    try {
      const result = await chrome.runtime.sendMessage({
        type: 'GET_FLOAT',
        inspectLink
      });

      if (result?.ok && typeof result.floatValue === 'number') {
        setBadge(row, `磨损 ${formatFloat(result.floatValue)}`, 'wear-fn');
      } else {
        setBadge(row, '磨损获取失败', 'wear-bs');
      }
    } catch {
      setBadge(row, '磨损获取失败', 'wear-bs');
    }
  }

  function processRoot(root) {
    if (!root) return;

    if (root.matches?.('.market_listing_row[id^="listing_"]')) {
      processRow(root);
      return;
    }

    root
      .querySelectorAll?.('.market_listing_row[id^="listing_"]')
      .forEach(processRow);
  }

  function initialScan() {
    document
      .querySelectorAll('.market_listing_row[id^="listing_"]')
      .forEach(processRow);
  }

  function boot() {
    initialScan();

    const container = document.getElementById('searchResultsRows');
    if (!container) return;

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType === 1) processRoot(n);
        });
      }
    });

    observer.observe(container, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

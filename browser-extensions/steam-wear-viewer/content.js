(() => {
  const cache = new Map();
  const hoverTimerByRow = new Map();

  let currentHoverRowId = null;
  let activeTask = null;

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

  function normalizeName(name) {
    return (name || '')
      .replace(/\s+/g, ' ')
      .replace(/[（(].*?[）)]/g, '')
      .trim();
  }

  function getVisiblePayloadForName(itemName) {
    const target = normalizeName(itemName);
    const candidates = [...document.querySelectorAll('div, span')];

    for (const el of candidates) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;

      const text = (el.textContent || '').trim();
      if (!text || text.length < 6 || text.length > 500) continue;
      if (target && !text.includes(target)) continue;

      const fv = extractFloat(text);
      if (typeof fv === 'number' && Number.isFinite(fv)) {
        return { floatValue: fv, sourceText: text };
      }

      const parentText = (el.parentElement?.textContent || '').trim();
      if (parentText && (!target || parentText.includes(target))) {
        const pf = extractFloat(parentText);
        if (typeof pf === 'number' && Number.isFinite(pf)) {
          return { floatValue: pf, sourceText: parentText };
        }
      }
    }
    return null;
  }

  async function resolveRowFloatSingle(row) {
    const rowId = row.id || '';
    if (!rowId) return;

    if (cache.has(rowId)) {
      setBadge(row, `磨损 ${cache.get(rowId).toFixed(6)}`, 'wear-fn');
      return;
    }

    const itemName = (row.querySelector('.market_listing_item_name')?.textContent || '').trim();
    const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;

    setBadge(row, '读取磨损中...', 'wear-ft');

    const baseline = getVisiblePayloadForName(itemName)?.sourceText || '';
    trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

    let fv = null;
    let payloadText = '';
    const start = Date.now();

    while (Date.now() - start < 3200) {
      if (currentHoverRowId !== rowId) {
        setBadge(row, '悬浮约0.3秒自动读取', 'wear-ww');
        return;
      }

      const payload = getVisiblePayloadForName(itemName);
      if (payload && payload.sourceText && payload.sourceText !== baseline) {
        fv = payload.floatValue;
        payloadText = payload.sourceText;
        break;
      }

      // eslint-disable-next-line no-await-in-loop
      await sleep(120);
    }

    if (typeof fv === 'number' && payloadText) {
      cache.set(rowId, fv);
      setBadge(row, `磨损 ${fv.toFixed(6)}`, 'wear-fn');
    } else {
      setBadge(row, '读取失败（悬浮后重试）', 'wear-bs');
    }
  }

  async function startTask(row) {
    if (!row) return;
    const rowId = row.id || '';
    if (!rowId) return;

    // 同时只跑一个任务，避免串值
    if (activeTask) return;

    activeTask = rowId;
    try {
      await resolveRowFloatSingle(row);
    } finally {
      activeTask = null;
    }
  }

  function bindRow(row) {
    if (!row || row.dataset.floatBound === '1') return;
    row.dataset.floatBound = '1';
    setBadge(row, '悬浮约0.3秒自动读取', 'wear-ww');

    const rowId = row.id || '';
    const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;

    trigger.addEventListener('mouseenter', () => {
      currentHoverRowId = rowId;
      const old = hoverTimerByRow.get(rowId);
      if (old) clearTimeout(old);

      const t = setTimeout(() => {
        if (currentHoverRowId === rowId) startTask(row);
      }, 280);

      hoverTimerByRow.set(rowId, t);
    }, { passive: true });

    trigger.addEventListener('mouseleave', () => {
      const old = hoverTimerByRow.get(rowId);
      if (old) clearTimeout(old);
      hoverTimerByRow.delete(rowId);
      if (currentHoverRowId === rowId) currentHoverRowId = null;
    }, { passive: true });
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

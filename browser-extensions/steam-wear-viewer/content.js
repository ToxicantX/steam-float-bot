(() => {
  const cache = new Map();
  const inFlight = new Set();
  const hoverTimerByRow = new Map();
  const hoverLeaveByRow = new Map();
  const retryCountByRow = new Map();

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

  function findPayloadForName(itemName) {
    const target = normalizeName(itemName);
    const nodes = [...document.querySelectorAll('div, span')];

    for (const el of nodes) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;

      const text = (el.textContent || '').trim();
      if (!text || text.length < 6 || text.length > 800) continue;
      if (target && !text.includes(target)) continue;

      const fv = extractFloat(text);
      if (typeof fv === 'number' && Number.isFinite(fv)) {
        return { floatValue: fv, sourceText: text };
      }

      const p = (el.parentElement?.textContent || '').trim();
      if (p && (!target || p.includes(target))) {
        const pf = extractFloat(p);
        if (typeof pf === 'number' && Number.isFinite(pf)) {
          return { floatValue: pf, sourceText: p };
        }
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
      badge = document.createElement('span');
      badge.className = 'wear-badge wear-ww';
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

  async function resolveFloatByHover(row) {
    const rowId = row.id || '';
    if (!rowId || inFlight.has(rowId)) return;

    inFlight.add(rowId);
    try {
      const itemName = (row.querySelector('.market_listing_item_name')?.textContent || '').trim();
      const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;

      const baseline = findPayloadForName(itemName)?.sourceText || '';
      setBadge(row, '读取磨损中...', 'wear-ft');

      trigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true }));
      trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

      let fv = null;
      let sourceText = '';
      const started = Date.now();

      while (Date.now() - started < 3200) {
        if (hoverLeaveByRow.get(rowId) === true) break;

        const payload = findPayloadForName(itemName);
        if (payload && payload.sourceText) {
          // 前1.2秒优先等待“新内容”，避免吃到旧悬浮
          if (Date.now() - started < 1200) {
            if (payload.sourceText !== baseline) {
              fv = payload.floatValue;
              sourceText = payload.sourceText;
              break;
            }
          } else {
            // 超时后放宽：只要匹配当前名称且有 float 就接受
            fv = payload.floatValue;
            sourceText = payload.sourceText;
            break;
          }
        }

        // eslint-disable-next-line no-await-in-loop
        await sleep(120);
      }

      if (typeof fv === 'number' && sourceText) {
        retryCountByRow.set(rowId, 0);
        const prev = cache.get(rowId);
        cache.set(rowId, fv);
        if (prev == null || Math.abs(prev - fv) > 0.000001) {
          setBadge(row, `磨损 ${fv.toFixed(6)}`, 'wear-fn');
        } else {
          setBadge(row, `磨损 ${fv.toFixed(6)}`, 'wear-fn');
        }
      } else if (cache.has(rowId)) {
        retryCountByRow.set(rowId, 0);
        setBadge(row, `磨损 ${cache.get(rowId).toFixed(6)}`, 'wear-fn');
      } else {
        const c = (retryCountByRow.get(rowId) || 0) + 1;
        retryCountByRow.set(rowId, c);
        setBadge(row, c <= 2 ? '悬浮中，等待读取...' : '继续悬浮，正在重试...', 'wear-ww');

        // 悬浮未离开时自动重试，不需要移动鼠标
        if (hoverLeaveByRow.get(rowId) !== true && c < 6) {
          setTimeout(() => {
            if (hoverLeaveByRow.get(rowId) !== true && !cache.has(rowId)) {
              resolveFloatByHover(row);
            }
          }, 350);
        }
      }
    } finally {
      inFlight.delete(rowId);
    }
  }

  function bindRow(row) {
    if (!row) return;
    const rowId = row.id || '';
    if (!rowId) return;

    if (row.dataset.floatBoundId === rowId) return;
    row.dataset.floatBoundId = rowId;

    if (cache.has(rowId)) setBadge(row, `磨损 ${cache.get(rowId).toFixed(6)}`, 'wear-fn');
    else setBadge(row, '悬浮自动读取磨损', 'wear-ww');

    const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;

    trigger.addEventListener('mouseenter', () => {
      retryCountByRow.set(rowId, 0);
      hoverLeaveByRow.set(rowId, false);
      const old = hoverTimerByRow.get(rowId);
      if (old) clearTimeout(old);
      const t = setTimeout(() => resolveFloatByHover(row), 180);
      hoverTimerByRow.set(rowId, t);
    }, { passive: true });

    trigger.addEventListener('mousemove', () => {
      if (!cache.has(rowId) && !inFlight.has(rowId)) {
        const old = hoverTimerByRow.get(rowId);
        if (old) clearTimeout(old);
        const t = setTimeout(() => resolveFloatByHover(row), 220);
        hoverTimerByRow.set(rowId, t);
      }
    }, { passive: true });

    trigger.addEventListener('mouseleave', () => {
      hoverLeaveByRow.set(rowId, true);
      const old = hoverTimerByRow.get(rowId);
      if (old) clearTimeout(old);
      hoverTimerByRow.delete(rowId);
      if (!cache.has(rowId)) setBadge(row, '悬浮自动读取磨损', 'wear-ww');
    }, { passive: true });
  }

  function bindAll(root = document) {
    root.querySelectorAll('.market_listing_row[id^="listing_"]').forEach(bindRow);
  }

  function observeRows() {
    const container = document.getElementById('searchResultsRows');
    if (!container) return;

    let t = null;
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          if (n.matches?.('.market_listing_row[id^="listing_"]')) bindRow(n);
          n.querySelectorAll?.('.market_listing_row[id^="listing_"]').forEach(bindRow);
        });
      }

      if (t) clearTimeout(t);
      t = setTimeout(() => bindAll(container), 120);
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

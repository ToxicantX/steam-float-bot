(() => {
  const cache = new Map();
  const inFlight = new Set();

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
      if (!text || text.length < 6 || text.length > 600) continue;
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
    if (!rowId) return;
    if (inFlight.has(rowId)) return;

    if (cache.has(rowId)) {
      setBadge(row, `磨损 ${cache.get(rowId).toFixed(6)}`, 'wear-fn');
      return;
    }

    inFlight.add(rowId);
    try {
      const name = (row.querySelector('.market_listing_item_name')?.textContent || '').trim();
      const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;

      setBadge(row, '读取磨损中...', 'wear-ft');

      // 记录点击前可见内容，防止误用上一条悬浮值
      const baseline = findPayloadForName(name)?.sourceText || '';

      // 点击后主动触发当前条目的 hover 更新
      trigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true }));
      trigger.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

      let fv = null;
      let sourceText = '';
      const start = Date.now();
      while (Date.now() - start < 3500) {
        const payload = findPayloadForName(name);
        if (payload && payload.sourceText && payload.sourceText !== baseline) {
          fv = payload.floatValue;
          sourceText = payload.sourceText;
          break;
        }
        // eslint-disable-next-line no-await-in-loop
        await sleep(120);
      }

      if (typeof fv === 'number' && sourceText) {
        row.dataset.floatArmed = '0';
        cache.set(rowId, fv);
        setBadge(row, `磨损 ${fv.toFixed(6)}`, 'wear-fn');
      } else {
        // 点一次后进入 armed 状态：后续只要悬浮，不用再点第二次
        row.dataset.floatArmed = '1';
        setBadge(row, '请悬浮图片，自动完成读取', 'wear-ww');
      }
    } finally {
      inFlight.delete(rowId);
    }
  }

  function bindRow(row) {
    if (!row) return;

    const rowId = row.id || '';
    if (!rowId) return;

    // 分页/筛选时 Steam 可能复用同一个 row 元素并改 id，需按 id 重新绑定
    if (row.dataset.floatBoundId === rowId) return;
    row.dataset.floatBoundId = rowId;

    setBadge(row, '点击获取磨损', 'wear-ww');

    const badge = ensureBadge(row);
    if (badge) {
      const fresh = badge.cloneNode(true);
      badge.replaceWith(fresh);
      fresh.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        row.dataset.floatArmed = '1';
        readFloatForRow(row);
      });
    }

    const trigger = row.querySelector('.market_listing_item_img') || row.querySelector('.market_listing_item_name') || row;
    trigger.addEventListener('mouseenter', () => {
      if (row.dataset.floatArmed === '1' && !cache.has(rowId)) {
        readFloatForRow(row);
      }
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

      // 有些翻页是复用节点+改内容，addedNodes 不完整，补一次节流全量绑定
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

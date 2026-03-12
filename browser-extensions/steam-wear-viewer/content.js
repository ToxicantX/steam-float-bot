(() => {
  const WEAR_MAP = [
    { en: 'Factory New', zh: '崭新出厂', short: 'FN', color: 'fn' },
    { en: 'Minimal Wear', zh: '略有磨损', short: 'MW', color: 'mw' },
    { en: 'Field-Tested', zh: '久经沙场', short: 'FT', color: 'ft' },
    { en: 'Well-Worn', zh: '破损不堪', short: 'WW', color: 'ww' },
    { en: 'Battle-Scarred', zh: '战痕累累', short: 'BS', color: 'bs' }
  ];

  function detectWear(text) {
    if (!text) return null;
    for (const wear of WEAR_MAP) {
      if (
        text.includes(`(${wear.en})`) ||
        text.includes(`（${wear.en}）`) ||
        text.includes(wear.en) ||
        text.includes(`(${wear.zh})`) ||
        text.includes(`（${wear.zh}）`) ||
        text.includes(wear.zh)
      ) {
        return wear;
      }
    }
    return null;
  }

  function upsertBadge(row) {
    if (!row || row.dataset.wearDone === '1') return;

    const nameBlock = row.querySelector('.market_listing_item_name_block');
    const nameEl = row.querySelector('.market_listing_item_name');
    const detailsEl = row.querySelector('.market_listing_row_details');
    if (!nameBlock || !nameEl) return;

    const fullName = (nameEl.textContent || '').trim();
    const wear = detectWear(fullName);

    const oldBadge = row.querySelector('.wear-badge-wrap');
    if (oldBadge) oldBadge.remove();

    if (wear) {
      const badgeWrap = document.createElement('div');
      badgeWrap.className = 'wear-badge-wrap';

      const badge = document.createElement('span');
      badge.className = `wear-badge wear-${wear.color}`;
      badge.textContent = `${wear.short} · ${wear.zh}`;
      badge.title = `${wear.en} (${wear.zh})`;

      badgeWrap.appendChild(badge);

      if (detailsEl && detailsEl.parentElement === nameBlock) {
        nameBlock.insertBefore(badgeWrap, detailsEl);
      } else {
        nameEl.insertAdjacentElement('afterend', badgeWrap);
      }
    }

    row.dataset.wearDone = '1';
  }

  function processRoot(root) {
    if (!root) return;

    if (root.matches?.('.market_listing_row[id^="listing_"]')) {
      upsertBadge(root);
      return;
    }

    root
      .querySelectorAll?.('.market_listing_row[id^="listing_"]')
      .forEach(upsertBadge);
  }

  function initialScan() {
    document
      .querySelectorAll('.market_listing_row[id^="listing_"]')
      .forEach(upsertBadge);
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

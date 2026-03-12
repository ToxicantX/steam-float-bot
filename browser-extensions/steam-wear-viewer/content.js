(() => {
  const WEAR_MAP = [
    { key: 'Factory New', zh: '崭新出厂', short: 'FN', color: 'fn' },
    { key: 'Minimal Wear', zh: '略有磨损', short: 'MW', color: 'mw' },
    { key: 'Field-Tested', zh: '久经沙场', short: 'FT', color: 'ft' },
    { key: 'Well-Worn', zh: '破损不堪', short: 'WW', color: 'ww' },
    { key: 'Battle-Scarred', zh: '战痕累累', short: 'BS', color: 'bs' }
  ];

  function detectWear(text) {
    if (!text) return null;
    for (const wear of WEAR_MAP) {
      if (text.includes(`(${wear.key})`) || text.includes(wear.key)) return wear;
    }
    return null;
  }

  function enhanceRow(row) {
    if (!row || row.dataset.wearEnhanced === '1') return;

    const nameEl = row.querySelector('.market_listing_item_name');
    if (!nameEl) return;

    const fullName = nameEl.textContent?.trim() || '';
    const wear = detectWear(fullName);

    row.dataset.wearEnhanced = '1';

    if (!wear) return;

    const badge = document.createElement('span');
    badge.className = `wear-badge wear-${wear.color}`;
    badge.textContent = `${wear.short} · ${wear.zh}`;
    badge.title = `${wear.key} (${wear.zh})`;

    nameEl.insertAdjacentElement('afterend', badge);
  }

  function scan() {
    document
      .querySelectorAll('.market_listing_row_link')
      .forEach(enhanceRow);
  }

  const observer = new MutationObserver(() => scan());

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      scan();
      observer.observe(document.body, { childList: true, subtree: true });
    });
  } else {
    scan();
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();

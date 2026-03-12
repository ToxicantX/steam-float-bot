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

  function enhanceRow(row) {
    if (!row) return;

    const nameBlock = row.querySelector('.market_listing_item_name_block');
    const nameEl = row.querySelector('.market_listing_item_name');
    const detailsEl = row.querySelector('.market_listing_row_details');
    if (!nameBlock || !nameEl) return;

    const fullName = nameEl.textContent?.trim() || '';
    const wear = detectWear(fullName);

    const oldBadge = row.querySelector('.wear-badge');
    if (oldBadge) oldBadge.remove();

    row.dataset.wearEnhanced = '1';

    if (!wear) return;

    const badge = document.createElement('div');
    badge.className = `wear-badge wear-${wear.color}`;
    badge.textContent = `${wear.short} · ${wear.zh}`;
    badge.title = `${wear.en} (${wear.zh})`;

    // 强制插到名称块中，且在 details 之前，确保显示在名字下方
    if (detailsEl && detailsEl.parentElement === nameBlock) {
      nameBlock.insertBefore(badge, detailsEl);
    } else {
      nameEl.insertAdjacentElement('afterend', badge);
    }
  }

  function scan() {
    document
      .querySelectorAll('#searchResultsRows .market_listing_row')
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

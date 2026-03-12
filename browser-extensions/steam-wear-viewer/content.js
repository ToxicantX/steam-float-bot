(() => {
  const WEAR_MAP = [
    { en: 'Factory New', zh: '崭新出厂', short: 'FN', color: 'fn' },
    { en: 'Minimal Wear', zh: '略有磨损', short: 'MW', color: 'mw' },
    { en: 'Field-Tested', zh: '久经沙场', short: 'FT', color: 'ft' },
    { en: 'Well-Worn', zh: '破损不堪', short: 'WW', color: 'ww' },
    { en: 'Battle-Scarred', zh: '战痕累累', short: 'BS', color: 'bs' }
  ];

  function ensureStatusPill() {
    if (document.getElementById('wear-plugin-status')) return;
    const pill = document.createElement('div');
    pill.id = 'wear-plugin-status';
    pill.textContent = '磨损插件已运行';
    pill.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;padding:6px 10px;border-radius:999px;background:#111827;color:#fff;font-size:12px;opacity:.9;';
    document.body.appendChild(pill);
    setTimeout(() => pill.remove(), 3000);
  }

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

    const fullName = (nameEl.textContent || '').trim();
    const wear = detectWear(fullName);

    const oldBadge = row.querySelector('.wear-badge');
    if (oldBadge) oldBadge.remove();

    if (!wear) return;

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

  function scan() {
    document
      .querySelectorAll('.market_listing_row[id^="listing_"]')
      .forEach(enhanceRow);
  }

  const observer = new MutationObserver(() => scan());

  function boot() {
    ensureStatusPill();
    scan();
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

const cache = new Map();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'GET_FLOAT' || !message.inspectLink) return;

  const key = message.inspectLink;
  if (cache.has(key)) {
    sendResponse(cache.get(key));
    return;
  }

  (async () => {
    try {
      const url = `https://api.csgofloat.com/?url=${encodeURIComponent(key)}`;
      const resp = await fetch(url, { method: 'GET' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const fv = data?.iteminfo?.floatvalue;
      if (typeof fv !== 'number') throw new Error('floatvalue not found');

      const result = { ok: true, floatValue: fv };
      cache.set(key, result);
      sendResponse(result);
    } catch (err) {
      const result = { ok: false, error: err?.message || 'unknown error' };
      cache.set(key, result);
      sendResponse(result);
    }
  })();

  return true;
});

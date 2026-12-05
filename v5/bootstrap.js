(async () => {
  // Runs automatically (manifest content script, document_idle) and again when the toolbar icon is clicked.
  // An icon click sets window.__zhextManual first to bypass the automatic Han threshold.
  const manual = window.__zhextManual === true;
  window.__zhextManual = false;
  if (window.__zhextBootstrap && !manual) return !!window.__zhextContent;
  window.__zhextBootstrap = true;
  if (window.top !== window) return;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const send = async (message) => {
    for (const delay of [0, 300, 800, 2000, 4000]) {
      if (delay) await wait(delay);
      try {
        const reply = await chrome.runtime.sendMessage(message);
        if (reply?.ok) return reply;
      } catch {}
    }
    return null;
  };
  if (window.__zhextContent) {
    if (manual) await send({ type: 'START_CONTENT' });
    return true;
  }
  const hasVisiblePassword = () => {
    const inputs =
      typeof document.querySelectorAll === 'function'
        ? document.querySelectorAll('input[type="password"]')
        : [document.querySelector?.('input[type="password"]')].filter(Boolean);
    for (const el of inputs) {
      if (el.closest?.('[hidden],[aria-hidden="true"],template')) continue;
      if (typeof getComputedStyle === 'function') {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
      }
      return true;
    }
    return false;
  };
  const countHanInRoot = (root, budget) => {
    let total = 0;
    const text = (root.innerText || root.textContent || '').slice(0, budget);
    total += (text.match(/\p{Script=Han}/gu) || []).length;
    if (total >= 24 || typeof root.querySelectorAll !== 'function') return total;
    for (const el of root.querySelectorAll('*')) {
      if (el.dataset?.zhextOwned !== undefined) continue;
      if (el.shadowRoot) {
        total += countHanInRoot(el.shadowRoot, Math.max(2000, budget - 8000));
        if (total >= 24) return total;
      }
    }
    return total;
  };
  // Give slowly populated pages / SPAs up to ten seconds to reach the automatic Han threshold.
  const hanCount = () => {
    if (!document.body) return 0;
    return countHanInRoot(document.body, 40000);
  };
  if (!manual) {
    for (let i = 0; i < 4 && hanCount() < 24; i++) await wait(2500);
    if (hanCount() < 24) {
      window.__zhextBootstrap = false;
      return true;
    }
  }
  const password = hasVisiblePassword();
  const state = await send({ type: 'BOOTSTRAP_STATE', password, manual });
  if (!state?.ok) {
    window.__zhextBootstrap = false;
    return false;
  }
  if (state.state === 'blocked' || state.state === 'excluded') {
    if (!manual) return true;
    const bar = document.createElement('div');
    bar.textContent =
      state.message || globalThis.ZX_I18N?.t('status.siteExcluded') || 'This site is excluded';
    bar.style.cssText =
      'position:fixed;z-index:2147483647;bottom:12px;right:12px;background:#edf4ef;color:#20382e;padding:10px 14px;border-radius:10px;font:14px system-ui;box-shadow:0 4px 20px #0003';
    document.documentElement.append(bar);
    setTimeout(() => bar.remove(), 4500);
    return;
  }
  if (state.state === 'allowed') {
    const started = await send({ type: 'START_CONTENT' });
    if (!started?.ok) window.__zhextBootstrap = false;
    return !!started?.ok;
  }
  window.__zhextBootstrap = false;
  return false;
})();

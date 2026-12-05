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
  // Give slowly populated pages up to ten seconds to reach the automatic Han threshold.
  const hanCount = () => {
    const t = (document.body?.innerText || '').slice(0, 40000);
    return (t.match(/\p{Script=Han}/gu) || []).length;
  };
  if (!manual) {
    for (let i = 0; i < 4 && hanCount() < 80; i++) await wait(2500);
    if (hanCount() < 80) {
      window.__zhextBootstrap = false;
      return true;
    }
  }
  const password = !!document.querySelector('input[type="password"]');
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

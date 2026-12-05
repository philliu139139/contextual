const i18n = globalThis.ZX_I18N;
const t = (key, vars) => (i18n ? i18n.t(key, vars) : key);

const DEFAULT = 'https://contextual-proxy.adark7.workers.dev';
// staging acceptance only — branch streaming/staging-accept, never ship
const STAGING_PROXY = 'https://contextual-proxy-p1e-cal.adark7.workers.dev';
const input = document.querySelector('#proxy-url'),
  status = document.querySelector('#status'),
  localeSelect = document.querySelector('#ui-locale'),
  languageStatus = document.querySelector('#language-status');

function valid(raw) {
  try {
    const u = new URL(raw);
    return (
      !u.username &&
      !u.password &&
      ((u.protocol === 'https:' && (u.origin === DEFAULT || u.origin === STAGING_PROXY)) ||
        (u.protocol === 'http:' && ['127.0.0.1:8787', 'localhost:8787'].includes(u.host))) &&
      u.pathname === '/' &&
      !u.search &&
      !u.hash
    );
  } catch {
    return false;
  }
}

(async () => {
  if (i18n) {
    await i18n.initLocale();
    i18n.applyDomI18n(document);
    if (localeSelect) localeSelect.value = i18n.getLocale();
  }
  const s = await chrome.storage.local.get({ proxyUrl: DEFAULT });
  input.value = s.proxyUrl;
})();

if (localeSelect) {
  localeSelect.addEventListener('change', async () => {
    const next = i18n ? i18n.normalizeLocale(localeSelect.value) : localeSelect.value;
    await chrome.storage.local.set({ 'v5.uiLocale': next });
    if (i18n) {
      await i18n.loadLocale(next);
      i18n.applyDomI18n(document);
      const entry = i18n.SUPPORTED_LOCALES.find((l) => l.code === next);
      if (languageStatus) {
        languageStatus.textContent = t('options.languageSaved', { label: entry?.label || next });
      }
      const s = await chrome.storage.local.get({ excludedHosts: [] });
      renderHosts(s.excludedHosts);
    }
  });
}

document.querySelector('#save').addEventListener('click', async () => {
  if (!valid(input.value)) {
    status.textContent = t('options.proxyInvalid');
    return;
  }
  await chrome.storage.local.set({ proxyUrl: new URL(input.value).origin });
  status.textContent = t('options.proxySaved');
});

document.querySelector('#clear').addEventListener('click', async () => {
  await chrome.storage.local.remove(['excludedHosts', 'v5.wordStates']);
  await chrome.storage.session.clear();
  status.textContent = t('options.cleared');
});

const hostInput = document.querySelector('#excluded-host'),
  hostStatus = document.querySelector('#excluded-status'),
  hostList = document.querySelector('#excluded-list'),
  addHost = document.querySelector('#add-excluded');

// Match background.js normHost after extracting the URL hostname.
function excludedHost(raw) {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return '';
  try {
    const u = new URL(value.includes('://') ? value : 'https://' + value),
      h = u.hostname.toLowerCase().replace(/^www\./, '');
    return ['http:', 'https:'].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      h.length <= 253 &&
      h.split('.').every((x) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))
      ? h
      : '';
  } catch {
    return '';
  }
}

function renderHosts(hosts) {
  hostList.replaceChildren();
  document.querySelector('#excluded-empty').hidden = hosts.length > 0;
  for (const host of hosts) {
    const li = document.createElement('li'),
      name = document.createElement('span'),
      remove = document.createElement('button');
    name.textContent = host;
    remove.type = 'button';
    remove.textContent = t('common.remove');
    remove.setAttribute('aria-label', t('panel.removeHost', { host }));
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        const s = await chrome.storage.local.get({ excludedHosts: [] });
        await chrome.storage.local.set({
          excludedHosts: s.excludedHosts.filter((x) => x !== host),
        });
        hostStatus.textContent = t('options.excludedRemoved', { host });
        hostInput.focus();
      } catch {
        hostStatus.textContent = t('panel.removeFailed');
        remove.disabled = false;
      }
    });
    li.append(name, remove);
    hostList.append(li);
  }
}

(async () => {
  const s = await chrome.storage.local.get({ excludedHosts: [] });
  renderHosts(s.excludedHosts);
})();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.excludedHosts) renderHosts(changes.excludedHosts.newValue || []);
});

hostInput.addEventListener('input', () => {
  hostInput.removeAttribute('aria-invalid');
  hostStatus.textContent = '';
});

document.querySelector('#excluded-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (addHost.disabled) return;
  const host = excludedHost(hostInput.value);
  if (!host) {
    hostInput.setAttribute('aria-invalid', 'true');
    hostStatus.textContent = hostInput.value.trim()
      ? t('options.excludedInvalid')
      : t('options.excludedRequired');
    hostInput.focus();
    return;
  }
  addHost.disabled = true;
  try {
    const s = await chrome.storage.local.get({ excludedHosts: [] });
    if (s.excludedHosts.includes(host)) {
      hostInput.setAttribute('aria-invalid', 'true');
      hostStatus.textContent = t('options.excludedDuplicate');
      hostInput.focus();
      return;
    }
    await chrome.storage.local.set({ excludedHosts: [...s.excludedHosts, host] });
    hostInput.value = '';
    hostInput.removeAttribute('aria-invalid');
    hostStatus.textContent = t('options.excludedAdded', { host });
    hostInput.focus();
  } catch {
    hostStatus.textContent = t('ball.saveFailed');
  } finally {
    addHost.disabled = false;
  }
});

const localAlignBox = document.querySelector('#local-align-only'),
  localAlignStatus = document.querySelector('#local-align-status');
if (localAlignBox) {
  chrome.storage.local
    .get({ localAlignOnly: false })
    .then((s) => {
      localAlignBox.checked = Boolean(s.localAlignOnly);
    })
    .catch(() => {});
  localAlignBox.addEventListener('change', async () => {
    const on = Boolean(localAlignBox.checked);
    await chrome.storage.local.set({ localAlignOnly: on });
    if (localAlignStatus)
      localAlignStatus.textContent = on ? t('options.localAlignOn') : t('options.localAlignOff');
  });
}

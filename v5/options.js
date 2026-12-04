const DEFAULT = 'https://contextual-proxy.adark7.workers.dev';
// staging acceptance only — branch streaming/staging-accept, never ship
const STAGING_PROXY = 'https://contextual-proxy-p1e-cal.adark7.workers.dev';
const input = document.querySelector('#proxy-url'),
  status = document.querySelector('#status');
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
  const s = await chrome.storage.local.get({ proxyUrl: DEFAULT });
  input.value = s.proxyUrl;
})();
document.querySelector('#save').addEventListener('click', async () => {
  if (!valid(input.value)) {
    status.textContent = '地址无效：只能使用 Contextual 云端代理，或开发用的本机 8787 端口';
    return;
  }
  await chrome.storage.local.set({ proxyUrl: new URL(input.value).origin });
  status.textContent = '已保存翻译代理地址';
});
document.querySelector('#clear').addEventListener('click', async () => {
  await chrome.storage.local.remove(['excludedHosts', 'v5.wordStates']);
  await chrome.storage.session.clear();
  status.textContent = '本地状态已清除';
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
    remove.textContent = '删除';
    remove.setAttribute('aria-label', '删除 ' + host);
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        const s = await chrome.storage.local.get({ excludedHosts: [] });
        await chrome.storage.local.set({
          excludedHosts: s.excludedHosts.filter((x) => x !== host),
        });
        hostStatus.textContent = '已删除 ' + host;
        hostInput.focus();
      } catch {
        hostStatus.textContent = '删除失败，请重试';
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
      ? '主机名无效，请输入有效的网站主机名'
      : '请输入主机名';
    hostInput.focus();
    return;
  }
  addHost.disabled = true;
  try {
    const s = await chrome.storage.local.get({ excludedHosts: [] });
    if (s.excludedHosts.includes(host)) {
      hostInput.setAttribute('aria-invalid', 'true');
      hostStatus.textContent = '该主机名已存在';
      hostInput.focus();
      return;
    }
    await chrome.storage.local.set({ excludedHosts: [...s.excludedHosts, host] });
    hostInput.value = '';
    hostInput.removeAttribute('aria-invalid');
    hostStatus.textContent = '已添加 ' + host;
    hostInput.focus();
  } catch {
    hostStatus.textContent = '保存失败，请重试';
  } finally {
    addHost.disabled = false;
  }
});

const localAlignOnly = document.querySelector('#local-align-only'),
  localAlignStatus = document.querySelector('#local-align-status');
(async () => {
  const s = await chrome.storage.local.get({ localAlignOnly: false });
  localAlignOnly.checked = s.localAlignOnly === true;
})();
localAlignOnly.addEventListener('change', async () => {
  await chrome.storage.local.set({ localAlignOnly: localAlignOnly.checked });
  localAlignStatus.textContent = localAlignOnly.checked
    ? '已打开仅本地对齐（不请求 /v1/align）'
    : '已关闭仅本地对齐';
});

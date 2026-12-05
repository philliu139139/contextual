/**
 * Contextual / zh-ext v5
 * URL safety, sensitive-site blocking, host exclusion, and allowed proxy checks.
 */
(function (root) {
  const DEFAULT_PROXY = 'https://contextual-proxy.adark7.workers.dev';
  // staging acceptance only — branch streaming/staging-accept, never ship
  const STAGING_PROXY = 'https://contextual-proxy-p1e-cal.adark7.workers.dev';
  // staging acceptance only — branch streaming/staging-accept, never ship
  const ACCEPT_FIXTURE_ORIGIN = 'https://localhost:8443';

  const SENSITIVE = [
    'icbc.com.cn',
    'ccb.com',
    'boc.cn',
    'abchina.com',
    'cmbchina.com',
    'alipay.com',
    'paypal.com',
    'mail.google.com',
    'outlook.live.com',
    'mail.qq.com',
    'mail.163.com',
    'nhs.uk',
    'mayoclinic.org',
    '12306.cn',
  ];

  const SAFE_LOCAL_HOSTS = ['127.0.0.1:8787', 'localhost:8787'];
  const LIVE_HOST = new URL(DEFAULT_PROXY).host;
  const STAGING_HOST = new URL(STAGING_PROXY).host;

  const normHost = (h) =>
    String(h)
      .toLowerCase()
      .replace(/^www\./, '');

  const proxyAllowed = (u) =>
    !u.username &&
    !u.password &&
    ((u.protocol === 'https:' && (u.host === LIVE_HOST || u.host === STAGING_HOST)) ||
      (u.protocol === 'http:' && SAFE_LOCAL_HOSTS.includes(u.host)));

  const tr = (key, fallback, vars) =>
    typeof root.ZX_I18N?.t === 'function' ? root.ZX_I18N.t(key, vars) : fallback;

  function unsafe(url, password) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return tr('status.pageUnavailable', 'Unavailable on this page');
    }
    const h = normHost(u.hostname);
    const labels = h.split('.');
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) {
      return tr('status.pageUnavailable', 'Unavailable on this page');
    }
    if (u.protocol !== 'https:') return tr('status.pageUnavailable', 'Unavailable on this page');
    if (
      u.origin !== ACCEPT_FIXTURE_ORIGIN &&
      (h === 'localhost' ||
        h.endsWith('.local') ||
        h.endsWith('.internal') ||
        labels.length < 2 ||
        /^\d{1,3}(\.\d{1,3}){3}$/.test(h) ||
        h.includes(':'))
    ) {
      return tr('status.pageUnavailable', 'Unavailable on this page');
    }
    if (
      SENSITIVE.some((x) => h === x || h.endsWith('.' + x)) ||
      labels.some((x) =>
        ['bank', 'banking', 'pay', 'payment', 'mail', 'health', 'medical'].includes(x)
      ) ||
      h.endsWith('.gov') ||
      h.endsWith('.gov.cn') ||
      /(^|\/)(login|signin|auth|oauth|password|checkout)(\/|$)/i.test(u.pathname) ||
      password
    ) {
      return tr('status.sensitiveBlocked', 'Blocked on sensitive page');
    }
    return '';
  }

  function excluded(url, settingsValue) {
    const host = normHost(new URL(url).hostname);
    return (settingsValue?.excludedHosts || []).some((x) => host === x || host.endsWith('.' + x));
  }

  const api = {
    DEFAULT_PROXY,
    STAGING_PROXY,
    ACCEPT_FIXTURE_ORIGIN,
    SENSITIVE,
    SAFE_LOCAL_HOSTS,
    LIVE_HOST,
    STAGING_HOST,
    normHost,
    proxyAllowed,
    unsafe,
    excluded,
  };
  root.ZX_URL_POLICY = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof self !== 'undefined' ? self : globalThis);

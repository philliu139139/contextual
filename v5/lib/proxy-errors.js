/**
 * Contextual / zh-ext v5
 * Proxy error normalization, retryability classification, and local-align state helpers.
 */
(function (root) {
  // Accept both proxy error envelopes; Retry-After is seconds or an HTTP date.
  function proxyError(data, response) {
    const detail = data.error && typeof data.error === 'object' ? data.error : data;
    const code = detail.code || 'proxy_error';
    const raw = response.headers?.get('Retry-After');
    const retryAfter =
      raw && /^\d+$/.test(raw)
        ? Number(raw)
        : raw
          ? Math.max(0, Math.ceil((Date.parse(raw) - Date.now()) / 1000))
          : 0;
    const message =
      code === 'daily_cap'
        ? '今天的 AI 额度用完了，明早 8 点恢复'
        : code === 'quota_exhausted'
          ? '今日 AI 额度已用完，北京时间 08:00 重置'
          : code === 'rate_limit'
            ? '请求较多，请稍后重试'
            : detail.message || '代理请求失败';
    return Object.assign(new Error(message), {
      code,
      status: response.status,
      retryAfter: Number.isFinite(retryAfter) ? retryAfter : 0,
    });
  }

  // Wrap DOMExceptions: their numeric, read-only code must never become a proxy code.
  function alignError(err) {
    if (err.code === 'cancelled') return err;
    if (['TimeoutError', 'AbortError'].includes(err.name)) {
      return Object.assign(new Error('翻译请求超时，正在自动重试'), { code: 'timeout' });
    }
    if (err.name === 'TypeError') {
      return Object.assign(new Error('网络连接失败，请稍后重试'), { code: 'network' });
    }
    return err;
  }

  function transientAlign(err) {
    const code = String(err?.code || '');
    if (
      err?.fallbackCode ||
      ['rate_limit', 'daily_cap', 'quota_exhausted', 'cancelled', 'sensitive', 'excluded'].includes(
        code
      ) ||
      (err?.status >= 400 && err.status < 500)
    ) {
      return false;
    }
    return (
      ['timeout', 'network', 'proxy_error', 'proxy_unreachable'].includes(code) ||
      err?.status >= 500 ||
      /^5\d\d$/.test(code) ||
      /^upstream(?:_|$)/.test(code)
    );
  }

  function applyLocalAlign(result, aligned, { keepDailyCap = false } = {}) {
    Object.assign(result, {
      links: aligned.links || [],
      groups: aligned.groups || [],
      partial: Boolean(aligned.partial),
      missing: Array.isArray(aligned.missing) ? aligned.missing : [],
      status: 'ok',
      alignmentReady: true,
      error: keepDailyCap
        ? { code: 'daily_cap', message: '今天的 AI 额度用完了，明早 8 点恢复' }
        : null,
      local: true,
      localAlignLabel: aligned.localAlignLabel || '本地对齐（参考）',
      alignedAt: Date.now(),
    });
    if (keepDailyCap) result.dailyCap = true;
    return result;
  }

  function applyPartialCapNoLocal(result) {
    Object.assign(result, {
      links: [],
      groups: [],
      partial: true,
      missing: [],
      status: 'ok',
      alignmentReady: true,
      error: null,
      local: false,
      localAlignLabel: '',
      alignedAt: Date.now(),
    });
    delete result.dailyCap;
    return result;
  }

  function wordLocalAlignLabel(p, tokenId) {
    const label = p?.localAlignLabel || '';
    if (!label) return '';
    const id = String(tokenId ?? '');
    return (p.links || []).some((l) => String(l.t) === id && l.e) ? label : '';
  }

  function alignAllFailed(aligned) {
    // Useful partial (any linked English) is never a total failure — Option A single-call
    // reports chunks.total=1/failed=1 whenever coverage is incomplete; that must stay ok+部分未译.
    if (Array.isArray(aligned?.links) && aligned.links.some((l) => l && l.e)) return false;
    const c = aligned?.chunks;
    if (c && Number(c.total) > 0 && Number(c.failed) === Number(c.total)) return true;
    if (Array.isArray(c?.diag) && c.diag.length && c.diag.every((d) => !d.ok)) return true;
    if (
      aligned?.partial &&
      Array.isArray(aligned.links) &&
      aligned.links.length &&
      aligned.links.every((l) => l.status === '待确认' || !l.e)
    ) {
      return true;
    }
    return false;
  }

  const api = {
    proxyError,
    alignError,
    transientAlign,
    applyLocalAlign,
    applyPartialCapNoLocal,
    wordLocalAlignLabel,
    alignAllFailed,
  };
  root.ZX_PROXY_ERRORS = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof self !== 'undefined' ? self : globalThis);

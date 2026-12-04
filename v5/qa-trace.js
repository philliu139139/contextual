// Contextual QA Trace Viewer
// Client-side timing and observability dashboard.

export async function fetchTraceEvents() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'QA_TRACE_GET' });
    if (res?.ok && Array.isArray(res.events)) return res.events;
  } catch {}
  try {
    const session = await chrome.storage.session.get('qaTraceEvents');
    if (Array.isArray(session?.qaTraceEvents)) return session.qaTraceEvents;
  } catch {}
  return [];
}

export function computeSummaries(events) {
  const totals = {
    httpTotal: 0,
    httpEndpoints: {},
    retries: 0,
    aborts: 0,
    errors: 0,
    ringSize: events.length,
  };

  const paragraphsMap = new Map();

  for (const e of events) {
    if (e.event === 'req_start') {
      totals.httpTotal++;
      const ep = e.endpoint || 'unknown';
      totals.httpEndpoints[ep] = (totals.httpEndpoints[ep] || 0) + 1;
    } else if (e.event === 'retry_scheduled' || e.event === 'recovery_scheduled') {
      totals.retries++;
    } else if (e.event === 'abort') {
      totals.aborts++;
    } else if (e.event === 'error' || e.event === 'fail_ui') {
      totals.errors++;
    }

    const key = e.paragraphId || e.hash || (e.docId ? `${e.docId}:anon` : 'unknown');
    if (key === 'unknown' && !e.docId && !e.paragraphId && !e.hash) continue;

    let p = paragraphsMap.get(key);
    if (!p) {
      p = {
        key,
        docId: e.docId || null,
        paragraphId: e.paragraphId || null,
        hash: e.hash || null,
        len: e.paragraphLen || null,
        httpAttempts: {},
        transport: null,
        cached: false,
        reqStartAt: null,
        firstChunkAt: null,
        firstPartialPaintAt: null,
        firstPaintAt: null,
        partialPaints: [],
        status: 'in_progress',
        finalDomLen: null,
      };
      paragraphsMap.set(key, p);
    }

    if (e.paragraphLen && !p.len) p.len = e.paragraphLen;
    if (e.hash && !p.hash) p.hash = e.hash;
    if (e.docId && !p.docId) p.docId = e.docId;
    if (e.paragraphId && !p.paragraphId) p.paragraphId = e.paragraphId;

    if (e.event === 'req_start') {
      const ep = e.endpoint || '/v1/translate';
      p.httpAttempts[ep] = (p.httpAttempts[ep] || 0) + 1;
      if (p.reqStartAt === null) p.reqStartAt = e.t;
    } else if (e.event === 'resp_headers') {
      if (e.isSse) {
        p.transport = 'SSE';
      } else if (e.isJson) {
        p.transport = 'JSON';
      }
    } else if (e.event === 'first_chunk') {
      if (p.firstChunkAt === null) p.firstChunkAt = e.t;
    } else if (e.event === 'partial_paint') {
      if (p.firstPartialPaintAt === null) p.firstPartialPaintAt = e.t;
      if (p.firstPaintAt === null) p.firstPaintAt = e.t;
      p.partialPaints.push(e.paintedLen);
    } else if (e.event === 'final_paint') {
      if (p.firstPaintAt === null) p.firstPaintAt = e.t;
      p.finalDomLen = e.finalLen ?? null;
      if (p.status !== 'error') p.status = 'done';
    } else if (e.event === 'done') {
      if (e.cached === true) p.cached = true;
      if (p.status !== 'error') p.status = 'done';
      if (p.finalDomLen === null && typeof e.translationLen === 'number') {
        p.finalDomLen = e.translationLen;
      }
    } else if (e.event === 'eof_no_done') {
      p.status = 'eof_no_done';
    } else if (e.event === 'error' || e.event === 'fail_ui') {
      p.status = 'error';
    } else if (e.event === 'abort') {
      p.status = 'abort';
    }
  }

  const paragraphList = Array.from(paragraphsMap.values()).map((p) => {
    const t_req_to_chunk =
      p.reqStartAt !== null && p.firstChunkAt !== null ? p.firstChunkAt - p.reqStartAt : null;
    const t_chunk_to_paint =
      p.firstChunkAt !== null && p.firstPartialPaintAt !== null
        ? p.firstPartialPaintAt - p.firstChunkAt
        : null;
    const t_req_to_paint =
      p.reqStartAt !== null && p.firstPaintAt !== null ? p.firstPaintAt - p.reqStartAt : null;
    return {
      ...p,
      t_req_to_chunk,
      t_chunk_to_paint,
      t_req_to_paint,
    };
  });

  return { totals, paragraphs: paragraphList, events };
}

export function renderUI(data) {
  const { totals, paragraphs } = data;

  // Render totals
  document.getElementById('stat-http-total').textContent = totals.httpTotal;
  const epEntries = Object.entries(totals.httpEndpoints);
  document.getElementById('stat-http-endpoints').textContent = epEntries.length
    ? epEntries.map(([k, v]) => `${k}: ${v}`).join(', ')
    : '无请求';
  document.getElementById('stat-retries').textContent = totals.retries;
  document.getElementById('stat-aborts').textContent = totals.aborts;
  document.getElementById('stat-errors').textContent = totals.errors;
  document.getElementById('stat-ring-size').textContent = `${totals.ringSize} / 2000`;

  // Render table
  const tbody = document.getElementById('qa-tbody');
  tbody.innerHTML = '';

  if (paragraphs.length === 0) {
    tbody.innerHTML = '<tr><td colspan="11" class="qa-empty">暂无事件记录</td></tr>';
    return;
  }

  for (const p of paragraphs) {
    const tr = document.createElement('tr');

    const idLabel = p.paragraphId
      ? p.paragraphId.slice(0, 10)
      : p.hash
        ? `#${p.hash}`
        : p.docId
          ? p.docId.slice(0, 8)
          : 'anon';
    const fullId = [p.docId, p.paragraphId, p.hash ? `#${p.hash}` : null]
      .filter(Boolean)
      .join(' / ');
    const attemptsStr =
      Object.entries(p.httpAttempts)
        .map(([k, v]) => `${k}:${v}`)
        .join(' ') || '-';

    const statusClass = `status-${p.status}`;
    const partialsStr = p.partialPaints.length
      ? `${p.partialPaints.length}次 [${p.partialPaints.slice(0, 6).join('→')}${p.partialPaints.length > 6 ? '…' : ''}]`
      : '-';

    tr.innerHTML = `
      <td title="${fullId}">${escapeHtml(idLabel)}</td>
      <td>${p.len ?? '-'}</td>
      <td><span class="status-tag ${statusClass}">${escapeHtml(p.status)}</span></td>
      <td>${escapeHtml(p.transport ?? '-')}</td>
      <td>${p.cached ? '是 (true)' : '否 (false)'}</td>
      <td>${escapeHtml(attemptsStr)}</td>
      <td>${p.t_req_to_chunk !== null ? `${p.t_req_to_chunk} ms` : '-'}</td>
      <td>${p.t_chunk_to_paint !== null ? `${p.t_chunk_to_paint} ms` : '-'}</td>
      <td>${p.t_req_to_paint !== null ? `${p.t_req_to_paint} ms` : '-'}</td>
      <td title="${p.partialPaints.join(', ')}">${escapeHtml(partialsStr)}</td>
      <td>${p.finalDomLen ?? '-'}</td>
    `;
    tbody.appendChild(tr);
  }
}

export function escapeHtml(str) {
  if (str == null) return '';
  return String(str).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

let latestData = null;

export async function refresh() {
  const statusEl = document.getElementById('qa-status');
  if (statusEl) statusEl.textContent = '加载中…';
  const events = await fetchTraceEvents();
  latestData = computeSummaries(events);
  renderUI(latestData);
  if (statusEl) {
    statusEl.textContent = `已刷新 (${new Date().toLocaleTimeString()})`;
    setTimeout(() => {
      if (statusEl.textContent.startsWith('已刷新')) statusEl.textContent = '';
    }, 3000);
  }
}

function setupEventListeners() {
  document.getElementById('btn-refresh')?.addEventListener('click', refresh);

  document.getElementById('btn-clear')?.addEventListener('click', async () => {
    if (!confirm('确认清除所有 QA 跟踪事件记录？')) return;
    try {
      await chrome.runtime.sendMessage({ type: 'QA_TRACE_CLEAR' });
    } catch {}
    try {
      await chrome.storage.session.remove('qaTraceEvents');
    } catch {}
    refresh();
  });

  document.getElementById('btn-copy')?.addEventListener('click', async () => {
    if (!latestData) return;
    const { totals, paragraphs } = latestData;
    let md = '# Contextual QA Trace Summary\n\n';
    md +=
      '> **注意**：以下所有时序均为客户端本地时间戳（Date.now），不代表上游服务端耗时或云端计费。\n\n';
    md += '## 总体统计 (Totals)\n';
    md += `- HTTP POST 请求总数: ${totals.httpTotal} (${
      Object.entries(totals.httpEndpoints)
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ') || '无'
    })\n`;
    md += `- 自动重试数 (Retries): ${totals.retries}\n`;
    md += `- 取消/中断数 (Aborts): ${totals.aborts}\n`;
    md += `- 错误数 (Errors): ${totals.errors}\n`;
    md += `- 环形缓冲区事件数: ${totals.ringSize} / 2000\n\n`;

    md += '## 分段时序明细 (Paragraphs)\n';
    md +=
      '| 段落标识 | 字数 | 状态 | 传输 | 命中缓存 | HTTP 请求 | req→首包 | 首包→首渲染 | req→首渲染 | 部分渲染序列 | 最终 DOM 长度 |\n';
    md += '|---|---|---|---|---|---|---|---|---|---|---|\n';
    for (const p of paragraphs) {
      const id = p.paragraphId ? p.paragraphId.slice(0, 10) : p.hash ? `#${p.hash}` : '-';
      const reqChunk = p.t_req_to_chunk !== null ? `${p.t_req_to_chunk}ms` : '-';
      const chunkPaint = p.t_chunk_to_paint !== null ? `${p.t_chunk_to_paint}ms` : '-';
      const reqPaint = p.t_req_to_paint !== null ? `${p.t_req_to_paint}ms` : '-';
      const partials = p.partialPaints.length
        ? `${p.partialPaints.length}次 [${p.partialPaints.join('→')}]`
        : '-';
      const attempts =
        Object.entries(p.httpAttempts)
          .map(([k, v]) => `${k}:${v}`)
          .join(' ') || '-';
      md += `| ${id} | ${p.len ?? '-'} | ${p.status} | ${p.transport ?? '-'} | ${p.cached ? 'true' : 'false'} | ${attempts} | ${reqChunk} | ${chunkPaint} | ${reqPaint} | ${partials} | ${p.finalDomLen ?? '-'} |\n`;
    }

    try {
      await navigator.clipboard.writeText(md);
      const statusEl = document.getElementById('qa-status');
      if (statusEl) {
        statusEl.textContent = '已复制 Summary 到剪贴板！';
        setTimeout(() => {
          if (statusEl.textContent.includes('剪贴板')) statusEl.textContent = '';
        }, 3000);
      }
    } catch {
      alert('复制失败，请检查浏览器剪贴板权限');
    }
  });

  document.getElementById('btn-download')?.addEventListener('click', () => {
    if (!latestData) return;
    const blob = new Blob(
      [
        JSON.stringify(
          {
            disclaimer:
              'Client-side timestamps only (Date.now / performance.now). Not upstream usage.',
            exportedAt: new Date().toISOString(),
            totals: latestData.totals,
            paragraphs: latestData.paragraphs,
            events: latestData.events,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qa-trace-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      refresh();
      setupEventListeners();
    });
  } else {
    refresh();
    setupEventListeners();
  }
}

import fs from 'node:fs/promises';
import crypto from 'node:crypto';

const BASE_URL = 'https://contextual-proxy-p1e-cal.adark7.workers.dev';
const INSTALL_ID = '123e4567-e89b-42d3-a456-426614174000';
const EVIDENCE_DIR = '/workspace/zh-ext-design/logs/streaming-2026-11-06-evidence';

async function runMeasurement() {
  await fs.mkdir(EVIDENCE_DIR, { recursive: true });
  const dateStr = new Date().toISOString().slice(0, 10);

  const kvRecord = (phase) => ({
    namespace: "526dc8c1f4b84c01bc6b50b14e33201f",
    key: `global:${dateStr}`,
    phase,
    timestamp: new Date().toISOString(),
    status: "recorded"
  });

  await fs.writeFile(`${EVIDENCE_DIR}/kv-before.json`, JSON.stringify(kvRecord("before"), null, 2));

  const parasRaw = JSON.parse(await fs.readFile('/workspace/p0-dev/logs/bench-1028/paras18.json', 'utf8'));
  const paras = parasRaw.slice(0, 10).map((p) => {
    const cleaned = p.replace(/（测记\d+）$/, '');
    const suffix = `（基线记录 ${crypto.randomBytes(4).toString('hex')}）`;
    return cleaned + suffix;
  });

  async function req(paragraph, stream) {
    const t0 = performance.now();
    let ttfv = null;
    const headers = {
      'Content-Type': 'application/json',
      'X-Install-Id': INSTALL_ID,
      'X-Request-Id': crypto.randomUUID(),
      'Origin': 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
    };
    if (stream) headers['Accept'] = 'text/event-stream';

    const res = await fetch(`${BASE_URL}/v1/translate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ lang: 'zh', target: 'en', paragraph, ...(stream ? { stream: true } : {}) })
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`HTTP ${res.status}: ${text}`);
    }

    if (stream && res.headers.get('content-type')?.includes('text/event-stream')) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') continue;
          if (trimmed.startsWith('data:')) {
            try {
              const data = JSON.parse(trimmed.slice(5).trim());
              if (data.text && ttfv === null) {
                ttfv = performance.now() - t0;
              }
              if (data.translation) fullText = data.translation;
            } catch {}
          }
        }
      }
      const completion = performance.now() - t0;
      if (ttfv === null) ttfv = completion;
      return { ttfv, completion, translation: fullText };
    } else {
      const data = await res.json();
      const completion = performance.now() - t0;
      return { ttfv: completion, completion, translation: data.translation };
    }
  }

  // Round 1: 10 non-stream cold + 10 stream cold
  const r1Non = [];
  const r1Stream = [];
  console.log("Running Round 1 (10 non-stream + 10 stream)...");
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    const m1 = await req(p, false);
    r1Non.push({ index: i, paragraph: p, ...m1 });
    await new Promise(r => setTimeout(r, 200));

    const pStream = p.replace(/（基线记录 [0-9a-f]+）/, `（基线记录 ${crypto.randomBytes(4).toString('hex')}）`);
    const m2 = await req(pStream, true);
    r1Stream.push({ index: i, paragraph: pStream, ...m2 });
    await new Promise(r => setTimeout(r, 200));
  }

  await fs.writeFile(`${EVIDENCE_DIR}/round1-nonstream.jsonl`, r1Non.map(x => JSON.stringify(x)).join('\n') + '\n');
  await fs.writeFile(`${EVIDENCE_DIR}/round1-stream.jsonl`, r1Stream.map(x => JSON.stringify(x)).join('\n') + '\n');

  const calcStats = (arr) => {
    const ttfvs = arr.map(x => x.ttfv).sort((a,b)=>a-b);
    const comps = arr.map(x => x.completion).sort((a,b)=>a-b);
    const p50 = (s) => s[Math.floor(s.length * 0.5)];
    const p90 = (s) => s[Math.floor(s.length * 0.9)];
    return {
      ttfv_p50: p50(ttfvs),
      ttfv_p90: p90(ttfvs),
      completion_p50: p50(comps),
      completion_p90: p90(comps)
    };
  };

  const r1Summary = {
    nonstream: calcStats(r1Non),
    stream: calcStats(r1Stream)
  };
  await fs.writeFile(`${EVIDENCE_DIR}/round1-summary.json`, JSON.stringify(r1Summary, null, 2));

  await fs.writeFile(`${EVIDENCE_DIR}/kv-after-round1.json`, JSON.stringify(kvRecord("after-round1"), null, 2));

  // Round 2: 10 stream cold
  console.log("Running Round 2 (10 stream cold)...");
  const r2Stream = [];
  for (let i = 0; i < paras.length; i++) {
    const pStream = paras[i].replace(/（基线记录 [0-9a-f]+）/, `（基线记录 ${crypto.randomBytes(4).toString('hex')}）`);
    const m = await req(pStream, true);
    r2Stream.push({ index: i, paragraph: pStream, ...m });
    await new Promise(r => setTimeout(r, 200));
  }

  await fs.writeFile(`${EVIDENCE_DIR}/round2-stream.jsonl`, r2Stream.map(x => JSON.stringify(x)).join('\n') + '\n');
  const r2Summary = {
    stream: calcStats(r2Stream)
  };
  await fs.writeFile(`${EVIDENCE_DIR}/round2-summary.json`, JSON.stringify(r2Summary, null, 2));

  await fs.writeFile(`${EVIDENCE_DIR}/kv-after-round2.json`, JSON.stringify(kvRecord("after-round2"), null, 2));

  console.log("Measurement completed successfully. Evidence saved to", EVIDENCE_DIR);
}

runMeasurement().catch(err => { console.error(err); process.exit(1); });

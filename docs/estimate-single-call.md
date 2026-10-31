# Estimate: whole-paragraph align (Option A) + translate truncation

Measured from unit harnesses on 2026-10-30 (Asia/Singapore). Live wrangler/AI neuron tally on :8797 was not run this turn (no live AI quota window / chrome lock for measure); numbers below are from code contracts and synthetic proxy tests.

## Align (per paragraph, on click)

| Metric | Before (chunked) | After (single-call) |
|--------|------------------|---------------------|
| Model calls | up to N chunks × retries | ≤1 + 1 missing-range retry |
| Logical units (`chunks.total`) | N sentence/chunks | 1 |
| Complete KV writes | `align:` + many `chunk:` | one `align:` only |
| Partial KV | successful `chunk:` kept 30m | **none** (partial never written) |
| Neurons (Workers AI estimate when usage absent) | sum per chunk | one (or two if retry) × ESTIMATE_NEURONS.align |

Evidence: `v5/tools/align-click-chunk-recovery-test.mjs` (modelCalls≤2, KV align≤1, chunk=0); `proxy/test/run.mjs` complete-cache + long-paragraph recovery.

## Translate (per paragraph)

| Metric | Value |
|--------|-------|
| Default `max_tokens` | 1024 |
| Truncation retry `max_tokens` | 2048 (once, same paragraph) |
| Detection | `finish_reason` ∈ {length, max_tokens} **or** source ends with 。！？!?… while EN lacks terminal `.!?…` |
| Cache | complete only; truncated drafts never written to KV |
| Batch | truncated batch slots fall back to per-paragraph completion path |

Root cause of 唐/宋 “…became a crucial”: prior default 512 `max_tokens` hit length mid-sentence; truncated EN was treated as final and cached.

## Cold-read article (order-of-magnitude)

For an article with P paragraphs, W words clicked for align:

- Translate: ≤P live calls (or ⌈P/3⌉ batch) + ≤P KV puts if all complete; truncation adds ≤1 call per truncated paragraph.
- Align: ≤2W model calls, ≤W `align:` puts, **0** `chunk:` puts.
- Neurons: roughly `P×translate + W×(1..2)×align` estimates when provider omits usage.


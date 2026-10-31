# Translate first（本地 P0）

本分支不部署。线上部署须经 Phil 批准；生产配置绝不能设置 `LOCAL_DEV`。

## 接口

两个接口均为 POST JSON，沿用现有 CORS 来源限制，以及 UUID 格式的
`X-Install-Id`、`X-Request-Id` 校验（不是账户认证），共用全局日预算。

- `/v1/translate`：单段 `{lang, target, paragraph, tokens?}`，或预取合批 `{lang, target, paragraphs:[..]}`（1..3 段，每段 1..1200，合计 ≤1200；不可同时带 `paragraph`/`tokens`）。
  tokens 仅单段可选，按 align 的非空词列表规则校验。当前与 align 一样译为英文，lang/target 保留作契约与缓存区分。
  单段返回 `{translation, mode, provider, cached}`；合批返回 `{translations:[..], mode, provider, cached, cachedFlags:[..]}`。translation(s) 为纯文本，无词语对齐。
  合批按段查 KV：命中不进模型，未命中合并一次上游调用；若输出无法拆成对应条数，回退为逐段请求，不丢段。
  rate:translate 与 chargeBudget 按一次 HTTP 计（回退时 neurons 累加后仍只 charge 一次）。
  上游失败或输出不可用时返回 `translation:"待确认"`（合批则对应元素为待确认），不缓存该段。
- `/v1/align`：`{lang, target, paragraph, tokens, translation?}`；沿用 tokens 校验。
  translation 可选，须为 string，最长 12000；空白字符串沿用旧的生成译文行为。
  返回 `{translation, links, groups, chunks, missing, partial, provider, mode, cached, usage?}`。
  links 为 `{t,e,span,status}`，groups 为 `{t:[tokenId,...],e,span}`，span 是 translation 的 JS 字符串偏移。

**硬规则：align 不得改写已经展示的译文。客户端应把 translate 返回的 translation 原样传回 align。**
非空 translation 是权威文本，上游只生成 pairs/groups，响应原样回显（含前后空白）；
即使模型改写、某个 chunk 失败或全部失败，返回的 translation 也保持不变。
多 chunk 的 links/groups 会重新定位到权威译文，找不到的链接标为「待确认」。
缓存区分权威译文；不完整 align 不写整段缓存。

## 延迟与预算

| 项目 | Translate | Align |
|---|---|---|
| 超时默认值 | 每次调用 20000ms | 首次 12000ms，失败重试 25000ms |
| max_tokens | 512（合批按段数放大，上限 2048） | 1024 |
| hedge | 首次调用 4000ms 仍未返回时，恰好再发一份 | 无；仅原有失败重试 |
| 每安装每分钟桶 | translate: 60 | align: 30 |
| KV 限流 key | rate:translate:installId:minute | rate:align:installId:minute |

Align 超时可由 `ALIGN_FIRST_TIMEOUT_MS` / `ALIGN_RETRY_TIMEOUT_MS` 覆盖。
模型选项支持 maxTokens 覆盖；请求体不能提高输出上限。保留 `enable_thinking:false`。
Translate 的两份请求中，先返回可用纯文本者胜出；副本失败仍等待原请求，最多一份副本。
HTTP 上游使用 AbortController 取消败者；Workers AI binding 无保证可取消的接口，忽略迟到结果。
只按最终采用的一次结果 chargeBudget（无 usage 时估算 12 neurons），迟到败者不写缓存、不追加预算。
这记录的是本代理采用量；上游实际执行了两次时，供应商仍可能产生两次资源消耗。
缓存 TTL 为 24h，key 包含模型/提示版本、provider、lang、target、paragraph；失败和「待确认」不写缓存。
日预算上限及所有既有速率上限均保持原值；translate 不占用 align 桶。

## 本地 fault hook 与实测

仅 `env.LOCAL_DEV === "1"` 或 `"true"` 时，translate body 的 `faultStallMs:15000`
会延迟首次上游调用（最大 60000ms），副本不继承延迟。无 flag 时忽略该字段。
采用 body 字段，不添加 CORS 请求头。命中缓存时不触发 fault。

单测：`cd proxy && PATH=~/node22/bin:$PATH node test/run.mjs`。

本分支含本地用的 `PROVIDER=openai`（OpenAI 兼容网关，与 magpie 工作区一致），供 8787/18788 实测；
线上仍用 workers-ai。fixtures 的 `server.mjs` 透传 `OPENAI_*`，并在设置了环境变量时透传 `LOCAL_DEV`（生产绝不设置）。
下列数字是本地 Magpie 网关延迟，不代表线上 Workers AI。

```sh
export PATH=~/node22/bin:$PATH
cd /workspace/zh-ext-wt/p0-tfirst
PROXY_SRC=/workspace/zh-ext-wt/p0-tfirst/proxy/src LOCAL_DEV=1 \
  node --env-file=/workspace/p0-step0-fixtures/local-proxy/local.env \
  proxy/test/bench-translate.mjs
```

`bench-translate.mjs` 自起 18788、跑 serial/c6/stalled，写 `/workspace/p0-dev/logs/bench-1028/tfirst-proxy-latency.{json,md}`，然后关掉自己的 18788；不碰 8787。

LOCAL_DEV 为 `"1"`／`"true"` 时，每个实际上游调用（含 hedge 副本、失败／被取消调用）在结束时写 `/workspace/p0-dev/logs/tfirst-usage.jsonl`（`USAGE_LOG` 可覆盖）；一行一次上游调用，含 `paragraphs` 字段（单段 1，合批为未命中段数）；缓存不记，缺失 tokens 记 null；用 `node test/summarize-usage.mjs [路径] [--since ISO]` 汇总请求数、hedge 数及 prompt/completion tokens，生产不导入文件系统、不写日志。

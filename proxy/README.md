# contextual-proxy

Cloudflare Workers 代理，提供健康检查、段落翻译对齐和按词语境 AI 讲解。模型：Workers AI `@cf/zai-org/glm-4.7-flash`（`env.AI` 绑定，关闭思维链）。

已部署：https://contextual-proxy.adark7.workers.dev（`wrangler deploy`，KV 绑定 `CACHE`）。本地：`npx wrangler dev --port 8787`（AI 远程、KV 本地）。测试：`node test/run.mjs`。

## 防滥用

- CORS：只允许 `chrome-extension://<32位id>` 来源（可用 `EXTENSION_IDS="id1,id2"` 钉死）和 localhost/127.0.0.1（开发；`ALLOW_LOCALHOST="0"` 可关闭）。无 Origin 的 POST 一律 403。
- 每安装每分钟：align 30 次、ai 10 次；每安装每日 AI 10 次。
- 全局日预算（UTC 日，KV 键 `global:YYYY-MM-DD`）：`DAILY_NEURON_CAP`（默认 8000 neurons，低于免费 10k）和 `DAILY_REQUEST_CAP`（默认 1500 次模型请求）。每次真实模型调用后累加实际 `usage.neurons`（缺失时按 align 40 / ai 8 估算）；缓存命中不计。达到上限返回 429 `{code:"daily_cap",message,resetAt}`。KV 写失败（如免费版每日写入上限）时，本 isolate 当天停止模型调用（fail-closed）。注意：KV 计数非原子，并发下是软上限，可能略超数十 neurons。
- AI 回答：重复/思维泄漏检测后重试一次；说明文字强制简体（`src/zh-simplify.js` 繁→简表；原句引用保留原字形）。

## 接口

- `GET /v1/health` 返回当前 provider、运行模式和模型/提示词版本。
- `POST /v1/align` 接收 `{paragraph,tokens:[{id,t}],lang,target}`，返回 `{translation,links:[{t,e,status}],groups,provider,mode,cached}`。结果会经过范围、token id 和译文子串校验；模型输出不可解析时返回“待确认”译文及逐 token 待确认链接。
- `POST /v1/ai` 接收 A6 `ai.ask` 字段 `preset,word,pinyin,sentenceZh,sentenceEn,group,pageTitle,lang`，返回 `{text,quota:{limit,remaining,resetAt}}`。额度按安装 id 和 UTC 日计数，限流/额度错误通过 429 的 `code` 返回。

对齐缓存按模型版本、提示词版本、provider、目标语言、来源语言、原段落和 token 数据计算 SHA-256 键；成功 live 结果保留一天，mock 或待确认结果保留十分钟。AI 回答不缓存。缓存与限流/额度计数使用 `CACHE` KV。

## 本地开发

依赖 Wrangler 已随本项目提供，不需要联网安装。使用本地 mock：

```sh
PATH=/home/box/node22/bin:$PATH npx --no-install wrangler dev --local --ip 127.0.0.1 --port 8787 --var PROVIDER:mock
```

仅允许配置好的 Chrome 扩展来源和 localhost 来源。非浏览器调用需传 localhost `Origin`。POST 还需合法 UUID 格式的 `X-Install-Id` 与 `X-Request-Id`。

## Provider 配置

- `PROVIDER`：`workers-ai`、`deepseek` 或 `mock`。默认配置为 Workers AI；binding 不可用或上游调用失败时使用 mock。不会自动切到 DeepSeek。
- `AI`：Cloudflare Workers AI binding，模型为 `@cf/zai-org/glm-4.7-flash`。
- `DEEPSEEK_API_KEY`：可选 Worker secret；只有显式选择 DeepSeek 且设置该 secret 时才调用。
- `DEEPSEEK_MODEL`：可选 DeepSeek 模型名。
- `PROMPT_VERSION`：提示词版本标识。
- `MODEL_VERSION`：模型版本标识。
- `EXTENSION_ID`：允许跨域访问的 Chrome 扩展 id。
- `CACHE`：KV namespace binding，用于缓存和配额计数。

真实运行 Workers AI 需要用户批准后执行 `wrangler login` 并配置 Cloudflare 账号。此原型未登录、未连接远程资源，也未部署。DeepSeek 是可选后备，需要单独显式选择；不会因为 Workers AI 失败而自动调用。

## 契约待确认

预设固定为 `explain/examples/grammar`（解释/例句/语法），与 A6 客户端和 PROMPTS.md 一致（16:50 修正：此前误用 mnemonic）。AI 回答由客户端标为“AI 生成·待审”。

Context7 文档查询工具在本次会话不可用；Cloudflare API 细节尚未通过 Context7 核验。

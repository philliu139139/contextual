# contextual-proxy

Cloudflare Workers 代理原型，提供健康检查、段落翻译对齐和按词语境 AI 讲解。

## 接口

- `GET /v1/health` 返回当前 provider、运行模式和模型/提示词版本。
- `POST /v1/align` 接收 `{paragraph,tokens:[{id,t}],lang,target}`，返回 `{translation,links:[{t,e,status}],groups,provider,mode,cached}`。结果会经过范围、token id 和译文子串校验；模型输出不可解析时返回“待确认”译文及逐 token 待确认链接。
- `POST /v1/ai` 接收 `preset,word,pinyin,sentenceZh,sentenceEn,group,pageTitle,lang`，返回 `{text,quota:{limit,remaining,resetAt}}`。额度按安装 id 和 UTC 日计数，限流/额度错误通过 429 的 `code` 返回。预设固定为 `explain` / `examples` / `grammar`。AI 回答由客户端标为“AI 生成·待审”。提示词契约见 `PROMPTS.md`。

对齐缓存按模型版本、提示词版本、provider、目标语言、来源语言、原段落和 token 数据计算 SHA-256 键；完整 live 结果保留一天；部分、mock 或待确认结果不写入段落缓存，部分结果的成功块保留三十分钟供恢复复用。AI 回答不缓存。缓存与限流/额度计数使用 `CACHE` KV。

## 本地开发

在 `proxy/` 执行 `npm install` 后，用本地 mock：

```sh
npx wrangler dev --local --ip 127.0.0.1 --port 8787 --var PROVIDER:mock
```

任意 `chrome-extension://` 来源（32 位 `a`–`p` 的扩展 id）都允许，除非设置了 `EXTENSION_IDS`（逗号分隔，只放行列出的 id）。`EXTENSION_IDS` 为空时，同一判断会回落到 `EXTENSION_ID`。`http://localhost` 与 `http://127.0.0.1`（可带端口）默认允许；`ALLOW_LOCALHOST="0"` 时拒绝。非浏览器调用需传上述 localhost `Origin`。没有 `Origin` 的 `GET /v1/health` 允许，其他无 `Origin` 请求拒绝。POST 还需合法 UUID 格式的 `X-Install-Id`。

## Provider 配置

- `PROVIDER`：`workers-ai`、`deepseek` 或 `mock`。默认配置为 Workers AI；binding 不可用或上游调用失败时使用 mock。不会自动切到 DeepSeek。
- `AI`：Cloudflare Workers AI binding，模型为 `@cf/zai-org/glm-4.7-flash`。
- `DEEPSEEK_API_KEY`：可选 Worker secret；只有显式选择 DeepSeek 且设置该 secret 时才调用。
- `DEEPSEEK_MODEL`：可选 DeepSeek 模型名。
- `PROMPT_VERSION`：提示词版本标识。
- `MODEL_VERSION`：模型版本标识。
- `EXTENSION_IDS`：可选，逗号分隔的 Chrome 扩展 id。未设置时接受任意符合格式的扩展来源（见上）。
- `ALLOW_LOCALHOST`：`"0"` 拒绝 localhost / 127.0.0.1；未设置或其他值则允许。
- `CACHE`：KV namespace binding，用于缓存和配额计数。

当前部署：`https://contextual-proxy.adark7.workers.dev`（`PROMPT_VERSION` 为 `a24-v9`）。

## 分块完整性

对齐响应另含 `partial` 和 `missing`。失败块会重试；已完成块可从块缓存复用，部分段落不会写入完整段落缓存。纯标点尾块会合并或跳过，避免不可译尾块。客户端应标记部分译文并允许重试，不把非空的部分结果当作完整结果。离线回归：在 `proxy/` 下运行 `node test/run.mjs`。

块缓存将对齐 Map 存为条目数组，命中时恢复 Map；旧版丢失条目的对象会被忽略并重新生成，避免部分重试返回服务器错误。扩展对部分结果先进行一次自动恢复，仍未完成则如实标记并提供重试。

完整原句若得到以逗号、冒号、分号或破折号结尾的明显未完英文，会被拒绝并重试；原文标题或无终止符的片段不会因此被误拒绝。

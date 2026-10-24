# contextual-proxy 提示词契约

提示词正文只在 `src/prompts.js`。`aiSystem(preset)` 把 `AI_COMMON` 和当前预设的追加（`explain` / `examples` / `grammar`）拼成系统消息。用户消息是入参对象的 `JSON.stringify`，不是单独的指令模板。本文不复制正文，也不规定模型供应商。

## 输入

`POST /v1/ai` 的 JSON：

- `preset`：`explain` | `examples` | `grammar`
- `word`、`pinyin`、`sentenceZh`、`sentenceEn`、`pageTitle`、`lang`：字符串。按 UTF-16 码元计的上限：word 64、pinyin 128、sentenceZh 1200、sentenceEn 12000、pageTitle 200、lang 24
- `group`：`null`，或 `{zhText, enText}`（`zhText` ≤ 1200，`enText` ≤ 12000，同样按 UTF-16 码元）

没有完整句对时，客户端把 `sentenceZh` / `sentenceEn` 设为整段中英原文，不把 token 释义拼成原句。`lang` 为学习者语言；英语母语为 `en`。

缺字段、类型不对或超长时返回 400，不调用模型。

## 输出

可用回答为 `{text, quota:{limit, remaining, resetAt}, provider, mode, usage:{neurons}}`。AI 回答不缓存。界面自行附加“AI 生成·待审”。

- `explain` / `grammar`：`text` 为模型纯文本。代理拒绝空文本、超过 400 个 Unicode 码点、以 `{` 或 `[` 开头，以及退化文本。`prompts.js` 里的 90 / 110 码点是给模型的上限；代理不按该上限截断。
- `examples`：模型应输出恰好两项的 JSON 数组，每项 `{zh, en}`。代理校验通过后，把 `text` 合成两段“中文\nEnglish”，中间空一行。每条中文最多 35 个 Unicode 码点，英文最多 160。不合格则整段拒绝，不截断。

## 拒答

对 `explain` / `grammar`，正文若恰好是下面任一句，视为不可用：

- `待确认：无法定位这个词在本句中的用法。`
- `待确认：本句材料不足，无法可靠说明这个词的语法作用。`

`examples` 只要不是合格的两项数组就不可用，包括只含 `error` 的对象。

不可用回答返回 502，`error.code` 为 `network`，`error.message` 为“回答暂不可用”。不计入该安装的成功次数。共享神经元预算仍计入已消耗的用量。正文里只是局部写了“待确认”的讲解仍作为可用 `text` 返回，并计入成功次数。

## 额度

每个 `X-Install-Id` 每个 UTC 日最多 10 次成功回答。`quota.resetAt` 为下一 UTC 午夜。用尽时返回 429，`code` 为 `quota_exhausted`，且不调用模型。

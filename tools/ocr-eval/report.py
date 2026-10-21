#!/usr/bin/env python3
"""Generate docs/OCR-EVAL.md from real evaluation result JSON files."""

import argparse
import json
import os
import sys
from datetime import datetime


def load_result(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def c1_metrics(result):
    concurrency = result["concurrency_results"]
    if "1" in concurrency:
        return concurrency["1"]
    return concurrency[sorted(concurrency, key=int)[0]]


def throughput_text(result):
    parts = []
    for key in sorted(result["concurrency_results"], key=int):
        item = result["concurrency_results"][key]
        parts.append(f"{item['throughput_pages_per_sec']:.4f} pps ({key} 并发)")
    return "；".join(parts)


def pct(value):
    return f"{value * 100:.2f}%"


def seconds(ms):
    return f"{ms / 1000.0:.2f} s"


def history_section(history_path):
    fixed_reason = (
        "上一轮评估的样本每行约 60 个汉字，在 1240px 宽页面上可能超出右边界而被截断，"
        "但 ground truth 仍保留完整句子，导致 CER 被高估。该缺陷现已修复："
        "`make_samples.py` 使用字体的 `getlength`/`textbbox` 实际测量宽度，按左右页边距"
        "自动换行，使 ground truth 行与实际绘制行一一对应，并在生成时断言每行右边界"
        "小于页宽减右边距。旧结果不用于本轮结论。"
    )
    if not history_path or not os.path.exists(history_path):
        return f"## 历史说明：样本缺陷已修复（原因说明）\n\n{fixed_reason}\n"

    old = load_result(history_path)
    old_single = old.get("single_page_metrics", {})
    measured = []
    if old_single.get("mean_accuracy") is not None:
        measured.append(f"准确率 {pct(old_single['mean_accuracy'])}")
    if old_single.get("mean_cer") is not None:
        measured.append(f"CER {pct(old_single['mean_cer'])}")
    if old_single.get("p50_latency_ms") is not None:
        measured.append(f"p50 {seconds(old_single['p50_latency_ms'])}")
    if old_single.get("p95_latency_ms") is not None:
        measured.append(f"p95 {seconds(old_single['p95_latency_ms'])}")
    measured_text = "、".join(measured) if measured else "旧指标见旧结果文件"
    return (
        "## 历史说明：样本缺陷已修复（原因说明）\n\n"
        f"上一轮评估记录为：{measured_text}。{fixed_reason}\n"
    )


def build_markdown(mobile, server, history_path, mobile_path, server_path):
    mobile_c1 = c1_metrics(mobile)
    server_c1 = c1_metrics(server)
    rows = [
        ("mobile", mobile, mobile_c1),
        ("server", server, server_c1),
    ]

    lines = [
        "# PaddleOCR 本地评估报告 (OCR-EVAL)",
        "",
        f"- 生成时间：`{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}`",
        f"- mobile 结果：`{mobile_path}`",
        f"- server 结果：`{server_path}`",
        "- 环境：本机 CPU；每页为一张 1240x1754 合成页面；未使用 GPU 或云资源。",
        "- 运行时：关闭 oneDNN/MKLDNN；每个 worker 使用独立 PaddleOCR 模型实例。",
        f"- 识别批大小：`{mobile.get('text_recognition_batch_size', '未记录')}`（两个模型一致）。",
        "",
        "## 1. 两个模型对比",
        "",
        "| 模型 | 原始准确率 | 去空白与标点准确率 | p50 单页延迟（1 并发） | p95 单页延迟（1 并发） | 吞吐 | 模型加载时间 |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]

    for label, result, metrics in rows:
        lines.append(
            f"| {label} | {pct(metrics['mean_accuracy'])} | "
            f"{pct(metrics['mean_normalized_accuracy'])} | "
            f"{seconds(metrics['p50_page_duration_ms'])} | "
            f"{seconds(metrics['p95_page_duration_ms'])} | "
            f"{throughput_text(result)} | "
            f"{result['model_load_time_ms']:.2f} ms |"
        )

    best_raw_accuracy = max(
        mobile_c1["mean_accuracy"], server_c1["mean_accuracy"]
    )
    best_normalized_accuracy = max(
        mobile_c1["mean_normalized_accuracy"],
        server_c1["mean_normalized_accuracy"],
    )
    best_latency = min(
        mobile_c1["p95_page_duration_ms"], server_c1["p95_page_duration_ms"]
    )

    lines.extend(
        [
            "",
            "## 2. 与门槛对比",
            "",
            "| 门槛 | 本轮实测 | 结论 / 外推公式 |",
            "|---|---|---|",
            f"| 准确率 ≥ 95% | 原始准确率最高 {pct(best_raw_accuracy)}；"
            f"去空白与标点准确率最高 {pct(best_normalized_accuracy)} | "
            f"原始口径{'达到' if best_raw_accuracy >= 0.95 else '未达到'}，"
            f"去空白标点口径{'达到' if best_normalized_accuracy >= 0.95 else '未达到'}；"
            "合成样本结果不能替代真实扫描件验收 |",
            f"| 单页延迟 ≤ 5 秒 | 两个模型 1 并发下较小 p95 为 {seconds(best_latency)} | "
            f"{'达到' if best_latency <= 5000 else '未达到'}；仅本机 CPU 结果 |",
            "| 20 并发 | 本轮最多实测 2 个独立 worker，未实测 20 并发 | "
            "`单实例可承载并发 ≈ 单实例吞吐(页/秒) × 5 秒`；"
            "`所需实例数 = ceil(20 / 单实例可承载并发)` |",
            "| 月度成本 ≤ $400 | 未查询或使用云报价 | "
            "`月成本 = 所需实例数 × 单实例月租价 + 存储/带宽`；单实例月租价：**待核实** |",
            "",
            "## 3. 详细并发结果",
            "",
            "| 模型 | 并发 | 页数 | 总耗时 | 吞吐 | 平均单页 | p50 单页 | p95 单页 | 原始准确率 | 去空白标点准确率 |",
            "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
        ]
    )

    for label, result, _ in rows:
        for key in sorted(result["concurrency_results"], key=int):
            item = result["concurrency_results"][key]
            lines.append(
                f"| {label} | {key} | {item['page_count']} | "
                f"{item['total_batch_seconds']:.2f} s | "
                f"{item['throughput_pages_per_sec']:.4f} pps | "
                f"{item['mean_page_duration_ms']:.2f} ms | "
                f"{item['p50_page_duration_ms']:.2f} ms | "
                f"{item['p95_page_duration_ms']:.2f} ms | "
                f"{pct(item['mean_accuracy'])} | "
                f"{pct(item['mean_normalized_accuracy'])} |"
            )

    lines.extend(
        [
            "",
            "说明：并发 2 的批次墙钟时间包含子进程启动和各自加载模型的时间；"
            "单页延迟只统计 `predict()` 调用。",
            "",
            "## 4. 20 并发与成本外推",
            "",
            "本轮没有创建云资源，也没有进行 20 并发压测。以下仅为公式，不把外推值当作实测结果：",
            "",
            "- 单实例可承载并发 ≈ `单实例吞吐（页/秒） × 目标单页延迟（5 秒）`。",
            "- 所需实例数 = `ceil(20 / 单实例可承载并发)`。",
            "- 月成本 = `所需实例数 × 单实例月租价 + 存储与带宽`。",
            "- 单实例月租价：**待核实**；未查询实时云报价，因此不给出成本结论。",
            "",
            "## 5. 局限",
            "",
            "- 样本由本地字体合成，并非真实扫描件，不能代表纸张、印章、折痕、光照和低分辨率场景。",
            "- 测试环境为本机 CPU，结果受当前机器负载、CPU 型号和模型下载缓存影响。",
            "- 模型加载时间为单次实测，包含初始化与本地缓存状态影响。",
            "- 20 并发、生产网络、对象存储和队列开销均未实测。",
            "- 原始 CER 会受空白和标点差异影响；去空白与标点 CER 仅用于补充观察。",
            "",
            history_section(history_path),
            "## 6. 保守结论",
            "",
            f"- mobile 在合成样本上的原始/去空白标点准确率为 "
            f"{pct(mobile_c1['mean_accuracy'])} / {pct(mobile_c1['mean_normalized_accuracy'])}，"
            f"1 并发 p95 为 {seconds(mobile_c1['p95_page_duration_ms'])}。",
            f"- server 在合成样本上的原始/去空白标点准确率为 "
            f"{pct(server_c1['mean_accuracy'])} / {pct(server_c1['mean_normalized_accuracy'])}，"
            f"1 并发 p95 为 {seconds(server_c1['p95_page_duration_ms'])}。",
            "- 即使某个合成样本口径达到 95%，也不能据此认定真实扫描件达到验收门槛；"
            "当前最稳妥的结论是：可以继续做小规模真实样本验证，但尚不能承诺生产可用。",
            "- 单页 5 秒门槛与 20 并发、$400/月成本门槛需要真实扫描件、目标部署规格和"
            "已核实单价后才能给出最终结论。",
            "",
            "下一步：用无版权问题的真实中文扫描件复测；在目标服务器规格上做 20 并发压测；"
            "核实云实例单价后重新计算月成本。",
            "",
        ]
    )
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mobile", default="results/2026-10-21-mobile.json")
    parser.add_argument("--server", default="results/2026-10-21-server.json")
    parser.add_argument("--history", default="results/2026-10-21.json")
    parser.add_argument("--output", default="../../docs/OCR-EVAL.md")
    args = parser.parse_args()

    for path in (args.mobile, args.server):
        if not os.path.exists(path):
            print(f"Error: missing result file: {path}", file=sys.stderr)
            return 1

    mobile = load_result(args.mobile)
    server = load_result(args.server)
    markdown = build_markdown(
        mobile, server, args.history, args.mobile, args.server
    )

    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    temp_path = f"{args.output}.tmp"
    with open(temp_path, "w", encoding="utf-8") as f:
        f.write(markdown)
    os.replace(temp_path, args.output)
    print(f"Wrote {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

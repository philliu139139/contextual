#!/usr/bin/env python3
"""
Evaluate PaddleOCR on generated scan samples.

Any metrics in the result JSON must come from a real OCR run. If OCR fails,
this script exits non-zero and does not write a result file.
"""

import argparse
import gc
import json
import multiprocessing
import os
import sys
import time
import unicodedata
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime

import jiwer
import numpy as np
import psutil

os.environ["HOME"] = "/tmp"
os.environ["DISABLE_MODEL_SOURCE_CHECK"] = "True"
os.environ["FLAGS_use_mkldnn"] = "0"
os.environ["PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT"] = "0"

MODEL_NAMES = {
    "mobile": {
        "text_detection_model_name": "PP-OCRv5_mobile_det",
        "text_recognition_model_name": "PP-OCRv5_mobile_rec",
    },
    "server": {
        "text_detection_model_name": "PP-OCRv5_server_det",
        "text_recognition_model_name": "PP-OCRv5_server_rec",
    },
}

RECOGNITION_BATCH_SIZE = 1
DETECTION_LIMIT_SIDE_LEN = 960
DETECTION_LIMIT_TYPE = "max"
_global_ocr = None


def init_worker(model):
    global _global_ocr
    os.environ["HOME"] = "/tmp"
    os.environ["DISABLE_MODEL_SOURCE_CHECK"] = "True"
    os.environ["FLAGS_use_mkldnn"] = "0"
    os.environ["PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT"] = "0"

    from paddleocr import PaddleOCR

    _global_ocr = PaddleOCR(
        text_detection_model_name=MODEL_NAMES[model]["text_detection_model_name"],
        text_recognition_model_name=MODEL_NAMES[model]["text_recognition_model_name"],
        text_det_limit_side_len=DETECTION_LIMIT_SIDE_LEN,
        text_det_limit_type=DETECTION_LIMIT_TYPE,
        text_recognition_batch_size=RECOGNITION_BATCH_SIZE,
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
    )


def normalize_for_cer(text):
    return "".join(
        char
        for char in text
        if not char.isspace() and not unicodedata.category(char).startswith("P")
    )


def evaluate_single_page(task):
    filename, gt_text = task
    img_path = os.path.abspath(os.path.join("samples", filename))
    if not os.path.exists(img_path):
        raise FileNotFoundError(f"Image not found: {img_path}")

    started = time.perf_counter()
    res_list = list(_global_ocr.predict(img_path))
    duration_ms = (time.perf_counter() - started) * 1000.0

    rec_texts = []
    for result in res_list:
        if isinstance(result, dict) and "rec_texts" in result:
            rec_texts.extend(result["rec_texts"])

    if not rec_texts:
        raise RuntimeError(f"OCR returned no rec_texts for {filename}")

    hyp_text = "\n".join(rec_texts)
    raw_cer = float(jiwer.cer(gt_text, hyp_text))
    normalized_cer = float(
        jiwer.cer(normalize_for_cer(gt_text), normalize_for_cer(hyp_text))
    )

    return {
        "filename": filename,
        "duration_ms": round(duration_ms, 2),
        "cer": round(raw_cer, 4),
        "accuracy": round(max(0.0, 1.0 - raw_cer), 4),
        "normalized_cer": round(normalized_cer, 4),
        "normalized_accuracy": round(max(0.0, 1.0 - normalized_cer), 4),
        "recognized_text_sample": hyp_text[:200],
    }


def summarize_pages(pages, total_batch_seconds, concurrency, model, load_included):
    latencies = [page["duration_ms"] for page in pages]
    return {
        "workers": concurrency,
        "page_count": len(pages),
        "total_batch_seconds": round(total_batch_seconds, 2),
        "throughput_pages_per_sec": round(
            len(pages) / total_batch_seconds if total_batch_seconds > 0 else 0.0, 4
        ),
        "mean_page_duration_ms": round(float(np.mean(latencies)), 2),
        "p50_page_duration_ms": round(float(np.percentile(latencies, 50)), 2),
        "p95_page_duration_ms": round(float(np.percentile(latencies, 95)), 2),
        "mean_accuracy": round(float(np.mean([p["accuracy"] for p in pages])), 4),
        "mean_cer": round(float(np.mean([p["cer"] for p in pages])), 4),
        "mean_normalized_accuracy": round(
            float(np.mean([p["normalized_accuracy"] for p in pages])), 4
        ),
        "mean_normalized_cer": round(
            float(np.mean([p["normalized_cer"] for p in pages])), 4
        ),
        "model_worker": model,
        "model_load_included_in_batch_wall_time": load_included,
    }


def run_parent_pages(tasks):
    pages = []
    batch_started = time.perf_counter()
    for task in tasks:
        print(f"Running OCR on {task[0]}...", flush=True)
        pages.append(evaluate_single_page(task))
    return pages, time.perf_counter() - batch_started


def run_process_pool(tasks, workers, model):
    pages = []
    batch_started = time.perf_counter()
    with ProcessPoolExecutor(
        max_workers=workers,
        mp_context=multiprocessing.get_context("spawn"),
        initializer=init_worker,
        initargs=(model,),
    ) as executor:
        futures = {executor.submit(evaluate_single_page, task): task[0] for task in tasks}
        for future in as_completed(futures):
            page = future.result()
            pages.append(page)
            print(f"Finished {page['filename']} in {page['duration_ms']:.2f} ms", flush=True)
    pages.sort(key=lambda page: page["filename"])
    return pages, time.perf_counter() - batch_started


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", choices=sorted(MODEL_NAMES), required=True)
    parser.add_argument(
        "--concurrency",
        nargs="+",
        type=int,
        default=[1],
        help="Worker counts to benchmark. At most 2 to fit the available memory.",
    )
    return parser.parse_args()


def main():
    global _global_ocr
    args = parse_args()
    concurrency_levels = sorted(set(args.concurrency))
    if any(level < 1 or level > 2 for level in concurrency_levels):
        print("Error: --concurrency values must be 1 or 2 on this machine.", file=sys.stderr)
        return 2

    ground_truth_path = "samples/ground_truth.json"
    if not os.path.exists(ground_truth_path):
        print(f"Error: {ground_truth_path} not found.", file=sys.stderr)
        return 1

    with open(ground_truth_path, "r", encoding="utf-8") as f:
        gt_data = json.load(f)

    page_files = sorted(gt_data)
    tasks = [(filename, gt_data[filename]["full_text"]) for filename in page_files]
    print(f"Loaded {len(page_files)} sample pages for {args.model} model.", flush=True)
    print(
        f"Models: {MODEL_NAMES[args.model]['text_detection_model_name']}, "
        f"{MODEL_NAMES[args.model]['text_recognition_model_name']}",
        flush=True,
    )

    vm = psutil.virtual_memory()
    available_mb = vm.available / (1024 * 1024)
    print(f"Available memory: {available_mb:.1f} MB", flush=True)

    load_started = time.perf_counter()
    init_worker(args.model)
    model_load_time_ms = (time.perf_counter() - load_started) * 1000.0
    print(f"Model load time: {model_load_time_ms:.2f} ms", flush=True)

    concurrency_results = {}
    page_details = None
    for level in concurrency_levels:
        print(f"Running concurrency benchmark with workers={level}...", flush=True)
        if level == 1:
            pages, batch_seconds = run_parent_pages(tasks)
            load_included = False
        else:
            if _global_ocr is not None:
                del _global_ocr
                _global_ocr = None
                gc.collect()
            pages, batch_seconds = run_process_pool(tasks, level, args.model)
            load_included = True

        concurrency_results[str(level)] = summarize_pages(
            pages, batch_seconds, level, args.model, load_included
        )
        if page_details is None:
            page_details = pages
        print(
            f"workers={level}: {batch_seconds:.2f}s, "
            f"{concurrency_results[str(level)]['throughput_pages_per_sec']:.4f} pages/s",
            flush=True,
        )

    if _global_ocr is not None:
        del _global_ocr
        _global_ocr = None
        gc.collect()

    single = concurrency_results.get("1")
    if single is None:
        single = next(iter(concurrency_results.values()))

    report = {
        "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "model": args.model,
        "model_names": MODEL_NAMES[args.model],
        "text_recognition_batch_size": RECOGNITION_BATCH_SIZE,
        "text_detection_limit_side_len": DETECTION_LIMIT_SIDE_LEN,
        "text_detection_limit_type": DETECTION_LIMIT_TYPE,
        "environment": {
            "python": sys.version,
            "platform": sys.platform,
            "cpu_count": os.cpu_count(),
            "available_memory_mb": round(available_mb, 1),
            "mkldnn_enabled": False,
            "text_recognition_batch_size": RECOGNITION_BATCH_SIZE,
            "worker_model_isolation": "one PaddleOCR instance per process",
        },
        "cer_normalization": (
            "remove all whitespace and Unicode punctuation "
            "(unicodedata.category starts with P)"
        ),
        "model_load_time_ms": round(model_load_time_ms, 2),
        "single_page_metrics": {
            "mean_latency_ms": single["mean_page_duration_ms"],
            "p50_latency_ms": single["p50_page_duration_ms"],
            "p95_latency_ms": single["p95_page_duration_ms"],
            "mean_accuracy": single["mean_accuracy"],
            "mean_cer": single["mean_cer"],
            "mean_normalized_accuracy": single["mean_normalized_accuracy"],
            "mean_normalized_cer": single["mean_normalized_cer"],
        },
        "concurrency_results": concurrency_results,
        "page_details": page_details,
    }

    os.makedirs("results", exist_ok=True)
    date_slug = datetime.now().strftime("%Y-%m-%d")
    json_path = os.path.join("results", f"{date_slug}-{args.model}.json")
    temp_path = f"{json_path}.tmp"
    with open(temp_path, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    os.replace(temp_path, json_path)

    print(f"Saved evaluation JSON to {json_path}", flush=True)
    print(
        f"Accuracy: {single['mean_accuracy'] * 100:.2f}% raw, "
        f"{single['mean_normalized_accuracy'] * 100:.2f}% without whitespace/punctuation",
        flush=True,
    )
    print(
        f"Latency: p50 {single['p50_page_duration_ms']:.2f} ms, "
        f"p95 {single['p95_page_duration_ms']:.2f} ms",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

# PaddleOCR local evaluation

This directory evaluates whether self-hosted PaddleOCR can meet the PRD 9.6
scan-PDF OCR gate. It is an offline, CPU-only experiment. No cloud resource is
created and no paid API is called.

## Gate (pending user confirmation)

| Metric | Target |
|---|---|
| Concurrent pages | 20 |
| Chinese recognition accuracy | >= 95% |
| Per-page latency | <= 5 s |
| Monthly OCR cost | <= $400 |

## Run

```bash
cd tools/ocr-eval
uv venv --python 3.13 .venv
uv pip install --python .venv/bin/python -r requirements.txt
.venv/bin/python make_samples.py
.venv/bin/python eval.py --max-concurrency 4
```

`eval.py` writes a timestamped JSON result to `results/` and updates
`docs/OCR-EVAL.md` with numbers from that run. It loads one PaddleOCR model per
concurrency level and shares that model across worker threads to limit memory.
The default OCR model is downloaded from PaddleOCR's official model source.

## Samples

`make_samples.py` creates 10 synthetic A4-proportion pages (1240x1754):
6 simplified Chinese, 2 traditional Chinese, and 2 Chinese-English mixed.
Content is original generic prose plus vocabulary examples derived from the
local CC-CEDICT file in `data/raw/`. Each image is lightly rotated, blurred,
noised, and JPEG-compressed to imitate a scan. Ground truth is stored in
`samples/ground_truth.json`.

## Limits

- This machine is an 8-core CPU host with roughly 4-5 GB RAM available during
  the run. It is not the intended production GPU/CPU server.
- Synthetic clean-font pages are easier than real scans (skew, shadows,
  stamps, handwriting, complex layouts, and low-quality paper are missing).
- Results are order-of-magnitude evidence only. Production validation needs a
  representative scan corpus on the planned server hardware.
- 20-way concurrency cannot be safely validated on this host. Throughput can
  be used only for a rough capacity extrapolation.

## Licenses

PaddleOCR and PaddlePaddle are Apache-2.0 licensed. Sources checked
2026-10-21:

- https://github.com/PaddlePaddle/PaddleOCR/blob/main/LICENSE
- https://github.com/PaddlePaddle/Paddle/blob/develop/LICENSE

Model files may carry their own notices; review the downloaded model metadata
before redistribution.

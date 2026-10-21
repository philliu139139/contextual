import os
import json
import random
import gzip
from PIL import Image, ImageDraw, ImageFont, ImageFilter

SAMPLES_DIR = "samples"
GROUND_TRUTH_PATH = os.path.join(SAMPLES_DIR, "ground_truth.json")

def find_cjk_font():
    import subprocess
    try:
        out = subprocess.check_output(["fc-list", ":lang=zh", "file"], text=True)
        paths = [line.strip().split(':')[0] for line in out.splitlines() if line.strip()]
        for p in paths:
            if "NotoSerifCJK-Regular" in p or "NotoSerifCJK" in p:
                return p
        for p in paths:
            if "NotoSansCJK" in p:
                return p
        if paths:
            return paths[0]
    except Exception:
        pass
    fallbacks = [
        "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf"
    ]
    for f in fallbacks:
        if os.path.exists(f):
            return f
    return None

def load_cedict_sentences():
    words = []
    cedict_path = "../../data/raw/cedict_1_0_ts_utf-8_mdbg.txt.gz"
    if os.path.exists(cedict_path):
        try:
            with gzip.open(cedict_path, "rt", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("#") or not line.strip():
                        continue
                    parts = line.split(" ")
                    if len(parts) >= 2:
                        simplified = parts[1]
                        if 2 <= len(simplified) <= 6 and all(ord(c) > 127 for c in simplified):
                            words.append(simplified)
        except Exception:
            pass
    if not words:
        words = ["学习", "中文", "浏览器", "插件", "光学字符识别", "扫描件", "数据隐私", "开源模型", "准确率", "吞吐量"]
    return words

def generate_text(lang_type, words):
    lines = []
    num_lines = random.randint(8, 14)
    for _ in range(num_lines):
        if lang_type == "hans":
            selected = random.sample(words, min(len(words), random.randint(3, 6)))
            line = "".join(selected) + "。这是用于本地 OCR 评估的模拟扫描正文内容，旨在检验字符识别率与排版恢复能力。"
        elif lang_type == "hant":
            selected = random.sample(words, min(len(words), random.randint(3, 6)))
            line = "".join(selected) + "。這是用於本地 OCR 評估的模擬掃描正文內容，旨在檢驗字符識別率與排版恢復能力。"
        else:
            line = f"Section {random.randint(1,10)}: 中文学习 Browser Extension 核心功能与 OCR 评估测试代码。"
        lines.append(line)
    return lines

def render_page(lines, font_path, output_img_path):
    width, height = 1240, 1754
    img = Image.new("RGB", (width, height), color=(250, 248, 245))
    draw = ImageDraw.Draw(img)

    try:
        font = ImageFont.truetype(font_path, 32)
    except Exception:
        font = ImageFont.load_default()

    draw.text((100, 80), "zh-ext OCR Evaluation Benchmark Document", fill=(40, 40, 40), font=font)
    draw.line([(100, 130), (width - 100, 130)], fill=(120, 120, 120), width=2)

    y = 180
    for line in lines:
        draw.text((100, y), line, fill=(20, 20, 20), font=font)
        y += 75
        if y > height - 120:
            break

    angle = random.uniform(-1.2, 1.2)
    img = img.rotate(angle, resample=Image.BICUBIC, expand=False, fillcolor=(250, 248, 245))
    img = img.filter(ImageFilter.GaussianBlur(radius=0.3))

    os.makedirs(os.path.dirname(output_img_path), exist_ok=True)
    img.save(output_img_path, "JPEG", quality=88)

def main():
    os.makedirs(SAMPLES_DIR, exist_ok=True)
    font_path = find_cjk_font()
    print(f"Using CJK font: {font_path}")
    words = load_cedict_sentences()
    ground_truth = {}

    for i in range(1, 11):
        if i <= 6:
            lang_type = "hans"
        elif i <= 8:
            lang_type = "hant"
        else:
            lang_type = "mixed"

        lines = generate_text(lang_type, words)
        filename = f"page_{i:02d}.jpg"
        img_path = os.path.join(SAMPLES_DIR, filename)
        render_page(lines, font_path, img_path)

        ground_truth[filename] = {
            "lang": "zh-Hant" if lang_type == "hant" else "zh-Hans",
            "lines": lines,
            "full_text": "\n".join(lines)
        }
        print(f"Generated {filename} ({lang_type}), {len(lines)} lines.")

    with open(GROUND_TRUTH_PATH, "w", encoding="utf-8") as f:
        json.dump(ground_truth, f, ensure_ascii=False, indent=2)
    print(f"Saved ground truth to {GROUND_TRUTH_PATH}")

if __name__ == "__main__":
    main()

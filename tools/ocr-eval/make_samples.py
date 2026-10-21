import gzip
import json
import os
import random
import re
import subprocess

from PIL import Image, ImageDraw, ImageFilter, ImageFont

SAMPLES_DIR = "samples"
GROUND_TRUTH_PATH = os.path.join(SAMPLES_DIR, "ground_truth.json")

PAGE_WIDTH = 1240
PAGE_HEIGHT = 1754
LEFT_MARGIN = 100
RIGHT_MARGIN = 100
TOP_MARGIN = 80
BOTTOM_MARGIN = 100
TITLE_FONT_SIZE = 26
BODY_FONT_SIZE = 30
BODY_LINE_HEIGHT = 60


def find_cjk_font():
    try:
        out = subprocess.check_output(["fc-list", ":lang=zh", "file"], text=True)
        paths = [line.strip().split(":")[0] for line in out.splitlines() if line.strip()]
        for path in paths:
            if "NotoSerifCJK-Regular" in path or "NotoSerifCJK" in path:
                return path
        for path in paths:
            if "NotoSansCJK" in path:
                return path
        if paths:
            return paths[0]
    except Exception:
        pass

    fallbacks = [
        "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf",
    ]
    for path in fallbacks:
        if os.path.exists(path):
            return path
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
        words = [
            "学习",
            "中文",
            "浏览器",
            "插件",
            "光学字符识别",
            "扫描件",
            "数据隐私",
            "开源模型",
            "准确率",
            "吞吐量",
        ]
    return words


def generate_paragraphs(lang_type, words):
    paragraphs = []
    for _ in range(random.randint(8, 10)):
        selected = random.sample(words, min(len(words), random.randint(3, 6)))
        if lang_type == "hans":
            paragraph = "".join(selected) + "。这是用于本地 OCR 评估的模拟扫描正文内容，旨在检验字符识别率与排版恢复能力。"
        elif lang_type == "hant":
            paragraph = "".join(selected) + "。這是用於本地 OCR 評估的模擬掃描正文內容，旨在檢驗字符識別率與排版恢復能力。"
        else:
            paragraph = (
                f"Section {random.randint(1, 10)}: 中文学习 Browser Extension "
                "核心功能与 OCR 评估测试代码。"
            )
        paragraphs.append(paragraph)
    return paragraphs


def wrap_text(text, draw, font, max_width):
    """Wrap text using the font's measured width, not a character-count estimate."""
    tokens = re.findall(r"[A-Za-z0-9]+(?:[.:/_-][A-Za-z0-9]+)*|\s+|.", text)
    lines = []
    current = ""

    for token in tokens:
        if token.isspace():
            if not current or current.endswith(" "):
                continue
            token = " "

        candidate = current + token
        if draw.textlength(candidate, font=font) <= max_width:
            current = candidate
            continue

        if current.strip():
            lines.append(current.rstrip())
        current = token.lstrip()

        while current and draw.textlength(current, font=font) > max_width:
            fitting = ""
            for char in current:
                if draw.textlength(fitting + char, font=font) <= max_width:
                    fitting += char
                else:
                    break
            if not fitting:
                fitting = current[0]
            lines.append(fitting)
            current = current[len(fitting):]

    if current.strip():
        lines.append(current.rstrip())
    return lines


def render_page(title, paragraphs, font_path, output_img_path):
    img = Image.new("RGB", (PAGE_WIDTH, PAGE_HEIGHT), color=(250, 248, 245))
    draw = ImageDraw.Draw(img)

    if not font_path:
        raise RuntimeError("No CJK font found; refusing to render an unreadable sample.")
    title_font = ImageFont.truetype(font_path, TITLE_FONT_SIZE)
    body_font = ImageFont.truetype(font_path, BODY_FONT_SIZE)

    rendered = []
    title_bbox = draw.textbbox((LEFT_MARGIN, TOP_MARGIN), title, font=title_font)
    draw.text((LEFT_MARGIN, TOP_MARGIN), title, fill=(40, 40, 40), font=title_font)
    rendered.append(
        {
            "text": title,
            "bbox": title_bbox,
            "right": title_bbox[2],
            "bottom": title_bbox[3],
        }
    )
    draw.line(
        [(LEFT_MARGIN, 130), (PAGE_WIDTH - RIGHT_MARGIN, 130)],
        fill=(120, 120, 120),
        width=2,
    )

    max_text_width = PAGE_WIDTH - LEFT_MARGIN - RIGHT_MARGIN
    body_lines = []
    for paragraph in paragraphs:
        body_lines.extend(wrap_text(paragraph, draw, body_font, max_text_width))

    max_body_lines = (PAGE_HEIGHT - BOTTOM_MARGIN - 180) // BODY_LINE_HEIGHT
    if len(body_lines) > max_body_lines:
        raise RuntimeError(
            f"Generated {len(body_lines)} body lines, but only {max_body_lines} fit "
            "inside the page margins."
        )

    y = 180
    for line in body_lines:
        bbox = draw.textbbox((LEFT_MARGIN, y), line, font=body_font)
        draw.text((LEFT_MARGIN, y), line, fill=(20, 20, 20), font=body_font)
        rendered.append(
            {
                "text": line,
                "bbox": bbox,
                "right": bbox[2],
                "bottom": bbox[3],
            }
        )
        y += BODY_LINE_HEIGHT

    right_limit = PAGE_WIDTH - RIGHT_MARGIN
    bottom_limit = PAGE_HEIGHT - BOTTOM_MARGIN
    for item in rendered:
        if item["right"] >= right_limit:
            raise AssertionError(
                f"Line right edge {item['right']}px is not inside the right margin "
                f"({right_limit}px): {item['text']!r}"
            )
        if item["bottom"] >= bottom_limit:
            raise AssertionError(
                f"Line bottom edge {item['bottom']}px is not inside the bottom margin "
                f"({bottom_limit}px): {item['text']!r}"
            )

    angle = random.uniform(-1.2, 1.2)
    img = img.rotate(angle, resample=Image.BICUBIC, expand=False, fillcolor=(250, 248, 245))
    img = img.filter(ImageFilter.GaussianBlur(radius=0.3))

    os.makedirs(os.path.dirname(output_img_path), exist_ok=True)
    img.save(output_img_path, "JPEG", quality=88)
    return [item["text"] for item in rendered], rendered


def main():
    random.seed(20261021)
    os.makedirs(SAMPLES_DIR, exist_ok=True)
    font_path = find_cjk_font()
    print(f"Using CJK font: {font_path}")
    words = load_cedict_sentences()
    ground_truth = {}
    title = "zh-ext OCR Evaluation Benchmark Document"

    for i in range(1, 11):
        if i <= 6:
            lang_type = "hans"
        elif i <= 8:
            lang_type = "hant"
        else:
            lang_type = "mixed"

        paragraphs = generate_paragraphs(lang_type, words)
        filename = f"page_{i:02d}.jpg"
        img_path = os.path.join(SAMPLES_DIR, filename)
        lines, rendered = render_page(title, paragraphs, font_path, img_path)

        for item in rendered:
            assert item["right"] < PAGE_WIDTH - RIGHT_MARGIN, (
                f"{filename}: right edge {item['right']} >= "
                f"{PAGE_WIDTH - RIGHT_MARGIN}: {item['text']!r}"
            )

        ground_truth[filename] = {
            "lang": "zh-Hant" if lang_type == "hant" else "zh-Hans",
            "lines": lines,
            "full_text": "\n".join(lines),
        }
        widest = max(item["right"] for item in rendered)
        print(
            f"Generated {filename} ({lang_type}), {len(lines)} drawn lines, "
            f"widest right edge {widest}px < {PAGE_WIDTH - RIGHT_MARGIN}px."
        )

    with open(GROUND_TRUTH_PATH, "w", encoding="utf-8") as f:
        json.dump(ground_truth, f, ensure_ascii=False, indent=2)
    print(f"Saved ground truth to {GROUND_TRUTH_PATH}")


if __name__ == "__main__":
    main()

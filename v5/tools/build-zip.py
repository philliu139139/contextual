from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parent.parent
out = root.parent / 'zh-ext-v5-preview.zip'
EXCLUDED_DIRS = {'tools', 'logs', 'node_modules', '__pycache__'}
EXCLUDED_FILES = {'CHROMEWEBSTORE.md', 'README.md', 'demo.html', 'demo.js', 'demo.css'}

with ZipFile(out, 'w', ZIP_DEFLATED) as archive:
    for file in sorted(root.rglob('*')):
        rel = file.relative_to(root)
        if not file.is_file():
            continue
        if any(p.startswith('.') or p in EXCLUDED_DIRS for p in rel.parts):
            continue
        if file.suffix in {'.bak', '.log'}:
            continue
        if rel.name in EXCLUDED_FILES:
            continue
        if len(rel.parts) == 2 and rel.parts[0] == 'data' and rel.name.startswith('demo-'):
            continue
        archive.write(file, rel)
print(out, out.stat().st_size, 'bytes')

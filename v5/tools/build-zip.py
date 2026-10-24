from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
root=Path(__file__).resolve().parent.parent
out=root.parent/'zh-ext-v5-preview.zip'
with ZipFile(out,'w',ZIP_DEFLATED) as archive:
 for file in sorted(root.rglob('*')):
  rel=file.relative_to(root)
  if not file.is_file() or any(p.startswith('.') or p in {'tools','logs','node_modules','__pycache__'} for p in rel.parts) or file.suffix in {'.bak','.log'} or file.name=='CHROMEWEBSTORE.md':continue
  # demo.html/js and data/demo-*.json are the design preview. demo.css stays: side_panel.html and credits.html link it.
  if file.name in {'demo.html','demo.js'} or (rel.parts[:1]==('data',) and file.name.startswith('demo-') and file.suffix=='.json'):continue
  archive.write(file,rel)
print(out, out.stat().st_size, 'bytes')

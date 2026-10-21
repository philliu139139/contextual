import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const chromePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const outDir = path.resolve('tests/e2e');
const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--no-sandbox']
});

try {
  const textPage = await browser.newPage();
  await textPage.setContent(
    '<html><body><p style="font-size:28px;font-family:sans-serif">我喜欢学习中文</p></body></html>'
  );
  await textPage.pdf({
    path: path.join(outDir, 'fixture.pdf'),
    format: 'A4',
    printBackground: true
  });

  const imagePage = await browser.newPage();
  await imagePage.setViewport({ width: 794, height: 1123 });
  await imagePage.setContent(`
    <html><body style="margin:0;background:white">
      <div style="width:794px;height:1123px;background:
        repeating-linear-gradient(0deg,#f4f1e8 0 3px,#e8e2d5 3px 6px);">
        <div style="margin:120px 90px;padding:60px;border:8px solid #8c877d;
          transform:rotate(-2deg);color:#777;font:48px serif;text-align:center">
          SCANNED DOCUMENT
        </div>
      </div>
    </body></html>
  `);
  const screenshot = await imagePage.screenshot({ encoding: 'base64' });
  await imagePage.setContent(
    `<html><body style="margin:0"><img style="width:794px;height:1123px" src="data:image/png;base64,${screenshot}"></body></html>`
  );
  await imagePage.pdf({
    path: path.join(outDir, 'scanned-fixture.pdf'),
    format: 'A4',
    printBackground: true
  });
} finally {
  await browser.close();
}

for (const name of ['fixture.pdf', 'scanned-fixture.pdf']) {
  console.log(`${name}: ${fs.statSync(path.join(outDir, name)).size} bytes`);
}

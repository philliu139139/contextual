import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../content.js',import.meta.url),'utf8');
assert.ok(source.includes('function splitParagraph('),'long paragraphs need a splitter');
const fn=source.slice(source.indexOf('function splitParagraph('),source.indexOf('\n',source.indexOf('function splitParagraph(')));
const split=vm.runInNewContext(`(${fn})`);
const cases=['中'.repeat(1207),'文'.repeat(1300),'字'.repeat(3000),('中文，').repeat(1000),('中文。').repeat(1000),'甲'.repeat(1100)+'。'+'乙'.repeat(200)+'，'+'丙'.repeat(1300),('中😀').repeat(1000),'短段不变。',''];
for(const text of cases){const chunks=split(text);assert.equal(chunks.join(''),text);assert.ok(chunks.every(s=>s.length<=1200));if(text)assert.ok(chunks.every(s=>s.length>0));}
for(const mark of '。！？；'){const text='甲'.repeat(1099)+mark+'乙'.repeat(200)+'，'+'丙'.repeat(1000);assert.equal(split(text)[0],text.slice(0,1100));}
assert.equal(split('甲'.repeat(1099)+'，'+'乙'.repeat(200))[0].length,1100);
assert.equal(split(('短句。').repeat(1000))[0].length,1200,'greedily merge sentences');
assert.ok(split('甲'.repeat(1199)+'😀乙')[0].length===1199,'do not break surrogate pairs');
console.log('PASS splitter: 1207/1300/3000, hard/comma/sentence boundaries, UTF-16, exact rejoin, greedy merge');

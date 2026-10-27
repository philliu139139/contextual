// DEV-ONLY: real extension + owned local mock proxy (8787); fixtures are served by request interception.
// Asserts that references, navboxes, metadata tables, headings, footer/aside and Baike reference lists never get queued, while body paragraphs do.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
const T=(n,k=1)=>`${'中国是位于东亚的社会主义国家，首都为北京市，人口众多。'.repeat(k)}（${n}）`;
const BODY=[1,2,3].map(i=>`<p data-body>${T('正文'+i)}</p>`).join('');
const JUNK=[
 `<ol class="references"><li>${T('ref1')}</li><li>${T('ref2')}</li></ol>`,
 `<div class="reflist"><ol><li>${T('reflist')}</li></ol></div>`,
 `<div class="mw-references-wrap"><p>${T('wrap')}</p></div>`,
 `<p>${T('cite-wrapper')}<cite>${T('cite')}</cite></p>`.replace(/^<p>.*?<cite>/,'<cite><span>').replace(/<\/cite><\/p>$/,'</span></cite>'),
 `<div class="navbox"><div class="navbox-inner"><ul><li>${T('navbox')}</li></ul></div></div>`,
 `<table class="vertical-navbox"><tr><td>${T('vnav')}</td></tr></table>`,
 `<div role="navigation"><p>${T('role-nav')}</p></div>`,
 `<table class="infobox"><tr><td>${T('infobox')}</td></tr></table>`,
 `<table class="metadata"><tr><td>${T('metadata')}</td></tr></table>`,
 `<table class="ambox"><tr><td>${T('ambox')}</td></tr></table>`,
 `<div class="hatnote">${T('hatnote')}</div>`,
 `<div class="noprint">${T('noprint')}</div>`,
 `<div class="catlinks"><ul><li>${T('catlinks')}</li></ul></div>`,
 `<div id="toc"><ul><li>${T('toc')}</li></ul></div>`,
 `<div class="toc"><ul><li>${T('toc2')}</li></ul></div>`,
 ...[1,2,3,4,5,6].map(i=>`<h${i}>${T('heading'+i)}<span class="mw-editsection">${T('edit')}</span></h${i}>`),
];
const wiki=`<!doctype html><meta charset=utf-8><div id="mw-content-text"><div class="mw-parser-output">${BODY}${JUNK.join('')}</div></div>`;
const generic=`<!doctype html><meta charset=utf-8><main>${BODY}<table><tr><td data-body>${T("generic-td")}</td></tr></table><h2>References</h2><p data-body>${T("generic-after-heading")}</p><footer><p>${T('footer')}</p></footer><aside><p>${T('aside')}</p></aside><h2>${T('h2')}</h2><nav><p>${T('nav')}</p></nav></main>`;
const baike=`<!doctype html><meta charset=utf-8><div class="mainContent_abc"><div class="para_x" data-body>${T('正文1')}</div><div class="para_y" data-body>${T('正文2')}</div><div class="para_z" data-body>${T('正文3')}</div><div class="referenceList_q"><div class="para_r">${T('参考资料')}</div></div><div class="reference_w"><div class="para_v">${T('ref')}</div></div></div>`;
const mock=spawn(process.execPath,['/workspace/p0-step0-fixtures/mock-proxy/server.mjs','8787','normal'],{env:{...process.env,PROXY_SRC:new URL('../../proxy/src',import.meta.url).pathname},stdio:['ignore','pipe','pipe']});
let log='',browser;
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('mock start timeout')),5000);mock.stdout.on('data',d=>{log+=d;if(log.includes('mock normal on')){clearTimeout(timer);resolve();}});mock.stderr.on('data',d=>{clearTimeout(timer);reject(new Error(String(d)));});mock.on('error',reject);});
 browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,enableExtensions:true,args:['--no-sandbox','--host-resolver-rules=MAP p0fixture.test 127.0.0.1','--ignore-certificate-errors']});
 const id=await browser.installExtension(new URL('..',import.meta.url).pathname);
 const worker=await (await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().startsWith(`chrome-extension://${id}/`))).worker();
 await worker.evaluate(()=>chrome.storage.local.set({proxyUrl:'http://127.0.0.1:8787'}));
 for(const [name,html] of [['wiki',wiki],['wiki-bare',`<div id="mw-content-text"><div class="mw-parser-output">${BODY}<h2>References</h2><p>${T('after-bare-heading')}</p></div></div>`],['generic',generic],['baike',baike],['wiki-tea',fs.readFileSync(new URL('fixtures/zh-wiki-tea-trim.html',import.meta.url),'utf8')]]){
  const expected=name==='wiki-tea'?10:name==='generic'?5:3;const page=await browser.newPage();await page.setViewport({width:1200,height:12000});await page.setRequestInterception(true);
  page.on('request',r=>{const h=new URL(r.url()).hostname;if(h==='contextual-proxy.adark7.workers.dev')return r.abort();if(r.isNavigationRequest())return r.respond({status:200,contentType:'text/html; charset=utf-8',body:html});return r.continue();});
  await page.goto(`https://p0fixture.test:8443/${name}.html`,{waitUntil:'load'});await page.bringToFront();
  // every body paragraph must get a status host / translation
  await page.waitForFunction(expected=>{const b=[...document.querySelectorAll('[data-body]')];return b.length===expected&&b.every(e=>e.nextElementSibling?.hasAttribute('data-zhext-owned'));},{timeout:20000,polling:200},expected);
  await new Promise(r=>setTimeout(r,3000)); // let the 600ms scan loop and IntersectionObserver see everything
  const r=await page.evaluate(()=>{const owned=[...document.querySelectorAll('[data-zhext-owned]')].filter(e=>e.shadowRoot&&e.id!=='zhext-proxy-issue');const wrong=owned.filter(h=>!h.previousElementSibling?.hasAttribute('data-body')).map(h=>h.previousElementSibling?.outerHTML.slice(0,80));return {owned:owned.length,wrong};});
  assert.deepEqual(r.wrong,[],`${name}: excluded blocks were queued`);assert.equal(r.owned,expected,`${name}: expected exactly ${expected} queued body paragraphs`);
  if(name==='wiki'){await page.evaluate(()=>{const root=document.querySelector('.mw-parser-output');root.insertAdjacentHTML('beforeend','<h2>Notes</h2><p id="lazy-backmatter">這是一段後來才加入頁面的中文文末資料，不應該建立翻譯狀態。</p>');});await new Promise(r=>setTimeout(r,1500));assert.equal(await page.$eval('#lazy-backmatter',el=>el.nextElementSibling?.hasAttribute('data-zhext-owned')||false),false,'lazy back-matter cutoff refreshes each scan');}
  console.log(`PASS skip-blocks ${name}: ${expected} body paragraphs eligible, 0 excluded queued`);await page.close();
 }
}finally{await browser?.close();mock.kill();}

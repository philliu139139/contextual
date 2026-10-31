import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage();page.on('pageerror',e=>console.log('PAGE ERROR',e.message));await page.setRequestInterception(true);page.on('request',r=>r.respond({status:200,contentType:'text/html',body:'<!doctype html><body></body>'}));await page.goto('https://fixture.test');await page.setContent('<div class="mainContent_hash"><div class="para_hash" id="first"><span>中国传统文化历史悠久，茶叶是一种常见的饮料。</span></div><div class="para_hash" id="second"><span>今天我们学习中文，也一起了解世界各地的生活。</span></div><div class="starMapMultiItemInfoDesc_hash">这是文章内部的推荐卡片也不能当成段落翻译。</div></div><div class="sidebar_hash" id="junk">这是侧边推荐内容不应该被发送到翻译服务。</div>');
 await page.evaluate(()=>{window.sent=[];window.chrome={storage:{onChanged:{addListener(){},removeListener(){}}},runtime:{onMessage:{addListener(){},removeListener(){}},sendMessage:async m=>{if(m.type!=='PARAGRAPH_REQUEST')return {ok:true};sent.push(m.paragraph);return {ok:true,data:{tokens:[{i:0,w:'中国',s:0,e:2}],lexicon:{中国:{pinyin:'zhong1 guo2',gloss:'China'}},translation:'A complete English translation.',status:'ok',links:[],groups:[]}}}}}});
 // A deterministic digest is necessary on this about:blank fixture (not a secure origin).
 await page.evaluate(()=>{if(!crypto.subtle)Object.defineProperty(crypto,'subtle',{value:{digest:async()=>new Uint8Array(32).buffer}})});
 await page.addScriptTag({content:fs.readFileSync(new URL('../content.js',import.meta.url),'utf8')});
 await new Promise(r=>setTimeout(r,1500));
 const result=await page.evaluate(()=>({sent,hosts:[...document.querySelectorAll('[data-zhext-owned]')].filter(h=>h.shadowRoot?.querySelector('.translation')).map(h=>h.parentElement.id),nested:document.querySelectorAll('.zhext-v5-token .zhext-v5-token').length}));
 console.log(JSON.stringify(result));assert.equal(result.sent.length,2,'only the two article paragraphs, no Baike sidebar');assert.deepEqual(result.hosts.sort(),['first','second']);assert.equal(result.nested,0);
 await page.evaluate(()=>document.querySelector('#first').append(document.createTextNode('')));await new Promise(r=>setTimeout(r,1000));assert.equal(await page.evaluate(()=>sent.length),2,'rescan does not duplicate paragraphs');
 console.log('PASS Baike div/span paragraphs; excludes sidebar; paragraph-contained translations; no nested/repeated processing');
}finally{await browser.close()}

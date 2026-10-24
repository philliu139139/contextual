// A first-pass completeness check of the public article: scroll every eligible paragraph into view, never press retry.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const b=await m.puppeteer.connect({browserURL:'http://127.0.0.1:9333',defaultViewport:null});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const report={url:process.argv[2]||'https://www.gov.cn/yaowen/liebiao/202610/content_7084060.htm',paragraphs:[],retryClicks:0};const label=report.url.includes('wikipedia.org')?'wiki':'gov';
try{
 await sleep(60000-Date.now()%60000+500);
 let p=label==='wiki'?(await b.pages()).find(p=>p.url().startsWith('https://zh.wikipedia.org/wiki/')):null;if(p){report.usedLoadedPage=true;await p.bringToFront();report.title=await p.title();}else{p=await b.newPage();await p.bringToFront();const res=await p.goto(report.url,{waitUntil:'domcontentloaded',timeout:45000});report.http=res.status();}await sleep(2000);
 const allow=await p.evaluateHandle(()=>document.querySelector('#zhext-consent')?.shadowRoot?.querySelector('[data-action="allow"]'));if(allow.asElement())await allow.asElement().click();await sleep(1000);
 const paragraphs=await p.$$(label==='wiki'?'#mw-content-text .mw-parser-output p':'#UCAP-CONTENT p');report.articleParagraphs=paragraphs.length;
 const expected=[];for(const el of paragraphs){if(await el.evaluate(e=>{const t=e.textContent.trim();return t.length>=12&&(t.match(/\p{Script=Han}/gu)||[]).length>=8&&(t.match(/\p{Script=Han}/gu)||[]).length/Math.max(1,(t.match(/\S/gu)||[]).length)>=.25&&!e.closest('nav,aside,footer,.infobox,.navbox,.hatnote,.metadata')}))expected.push(el)}report.eligible=expected.length;
 console.log(label+' article paragraphs',paragraphs.length,'eligible',expected.length);
 for(const [i,el] of expected.entries()){const stepStart=Date.now();
  await el.evaluate(e=>e.scrollIntoView({block:'center'}));await sleep(300);
  let state;const start=Date.now();do{await sleep(1000);state=await el.evaluate(e=>{const sh=e.nextElementSibling?.shadowRoot;const tr=sh?.querySelector('.translation')?.textContent.trim()||'';const unfinished=/[。！？.!?][”’」』）)\]"']*$/.test(e.textContent.trim())&&/[,，:：;；\-–—][”’」』）)\]"']*$/.test(tr);return {unfinished,chars:e.textContent.length,filled:!!sh?.querySelector('.translation')?.textContent.trim()&&sh.querySelector('.translation').textContent.trim()!=='待确认',partial:!!sh?.querySelector('.partial'),note:sh?.querySelector('.status')?.textContent,translationChars:sh?.querySelector('.translation')?.textContent.length||0}})}while(!state.filled&&!state.note&&Date.now()-start<250000);
  report.paragraphs.push(state);console.log('paragraph',i+1,JSON.stringify(state));if(Date.now()-stepStart<3500)await sleep(3500-(Date.now()-stepStart));
 }
 report.filled=report.paragraphs.filter(p=>p.filled).length;report.partial=report.paragraphs.filter(p=>p.partial).length;report.unfinished=report.paragraphs.filter(p=>p.unfinished).length;report.pass=report.unfinished===0&&report.eligible>0&&report.filled===report.eligible&&report.partial===0;
 report.screenshot=label==='gov'?'30-gov-article-first-pass.png':'31-wiki-article-complete.png';execFileSync('ffmpeg',['-loglevel','error','-y','-f','x11grab','-video_size','1440x900','-i',':77','-frames:v','1','/workspace/zh-ext-design/design-v5/shots/a24-user/'+report.screenshot]);
 console.log(label.toUpperCase()+' RESULT',JSON.stringify({eligible:report.eligible,filled:report.filled,partial:report.partial,unfinished:report.unfinished,pass:report.pass}));
}catch(e){report.error=e.message;report.pass=false;console.log(label.toUpperCase()+' ERROR',e.message)}finally{fs.writeFileSync('/workspace/zh-ext-design/design-v5/shots/a24-user/'+label+'-report.json',JSON.stringify(report,null,2)+'\n');await b.disconnect()}

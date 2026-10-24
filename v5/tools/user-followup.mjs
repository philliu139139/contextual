// Follow-up real-input checks in the same freshly installed browser. Reads all native panels, not the oldest hidden one.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
const b=await m.puppeteer.connect({browserURL:'http://127.0.0.1:9333',defaultViewport:null});
const out='/workspace/zh-ext-design/design-v5/shots/a24-user',env={...process.env,DISPLAY:':77'},steps=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let count=18,options,changed=false;
const xdo=(...args)=>execFileSync('xdotool',args,{env});
const shot=name=>{const file=`${count++}-${name}.png`;execFileSync('ffmpeg',['-loglevel','error','-y','-f','x11grab','-video_size','1440x900','-i',':77','-frames:v','1',out+'/'+file]);return file};
const step=(name,ok,data={})=>{steps.push({name,ok,...data});console.log(ok?'PASS':'FAIL',name,JSON.stringify(data));};
async function setProxy(value){await options.bringToFront();await options.click('#proxy-url');xdo('key','--clearmodifiers','ctrl+a');await options.keyboard.type(value);await options.click('#save');await sleep(500);return await options.evaluate(async()=>{const s=await chrome.storage.local.get('proxyUrl');return s.proxyUrl});}
async function clickWord(page,label){await page.bringToFront();await sleep(300);const handle=await page.evaluateHandle(()=>[...document.querySelectorAll('.zhext-v5-token')].find(e=>{const r=e.getBoundingClientRect();return r.top>80&&r.bottom<innerHeight-90&&r.width>8&&!e.closest('a')&&/\p{Script=Han}{2}/u.test(e.textContent)}));const el=handle.asElement();if(!el){step(label,false,{reason:'no visible word'});return null;}const selected=await el.evaluate(e=>e.textContent);await el.click();await sleep(2000);xdo('key','Escape');const panels=[];for(const t of b.targets().filter(t=>t.url().includes('/side_panel.html'))){const p=await t.asPage();const data=await p.evaluate(()=>({visible:document.visibilityState==='visible',word:document.querySelector('.word-name')?.textContent,status:document.querySelector('#page-status')?.textContent}));panels.push({path:new URL(t.url()).pathname+new URL(t.url()).search,...data});}const correct=panels.find(p=>p.visible&&p.word===selected&&/tabId=\d+/.test(p.path));step(label,!!correct,{selected,panel:correct,screenshot:shot(label)});return correct;}
try{
 const pages=await b.pages();options=pages.find(p=>p.url().includes('/options.html'));const wiki=pages.find(p=>p.url().startsWith('https://zh.wikipedia.org/wiki/'));
 await clickWord(wiki,'wiki-bound-card-verified');
 changed=true;step('offline proxy saved through options',await setProxy('http://127.0.0.1:8787')==='http://127.0.0.1:8787',{screenshot:shot('offline-option-saved')});
 const before=new Set(b.targets());xdo('key','--clearmodifiers','ctrl+t');xdo('type','--delay','5','https://www.gov.cn/yaowen/liebiao/202610/content_7084060.htm');xdo('key','Return');await sleep(6000);
 const p=(await b.pages()).find(p=>!before.has(p.target())&&p.url().startsWith('https://www.gov.cn/'));if(!p)throw Error('gov article navigation failed');
 for(let n=0;n<40;n++){if(await p.evaluate(()=>!!document.querySelector('#zhext-consent')))break;await sleep(500);}
 const allow=await p.evaluateHandle(()=>document.querySelector('#zhext-consent')?.shadowRoot?.querySelector('[data-action="allow"]'));if(allow.asElement())await allow.asElement().click();
 await p.mouse.move(750,550);await p.mouse.wheel({deltaY:550});
 let state={};for(let n=0;n<40;n++){await sleep(500);state=await p.evaluate(()=>{const banner=document.querySelector('#zhext-proxy-issue')?.shadowRoot?.querySelector('section');return {banner:!!banner,background:banner?getComputedStyle(banner).backgroundColor:null,offline:[...document.querySelectorAll('[data-zhext-owned]')].filter(h=>h.shadowRoot?.querySelector('.translation[data-offline="true"]')).length,tokens:document.querySelectorAll('.zhext-v5-token').length}});if(state.banner&&state.offline>0)break;}
 step('unreachable proxy shows orange page banner',state.banner&&state.offline>0,{...state,screenshot:shot('offline-orange-banner')});const panel=await clickWord(p,'offline-dictionary-word-card');step('offline side panel explains failure, dictionary remains usable',!!panel&&panel.status.includes('无法连接'),{panel});
 step('default proxy restored and saved',await setProxy('https://contextual-proxy.adark7.workers.dev')==='https://contextual-proxy.adark7.workers.dev',{screenshot:shot('default-proxy-restored')});changed=false;
}catch(e){step('follow-up exception',false,{message:e.message})}
finally{if(changed&&options){const value=await setProxy('https://contextual-proxy.adark7.workers.dev');step('default restored in cleanup',value==='https://contextual-proxy.adark7.workers.dev')}fs.writeFileSync(out+'/followup-report.json',JSON.stringify({steps},null,2)+'\n');await b.disconnect()}

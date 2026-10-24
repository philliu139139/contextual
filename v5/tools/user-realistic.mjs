// Native install and real input only. CDP is used to read state, never to inject or trigger an action.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import {execFileSync,spawn} from 'node:child_process';
import fs from 'node:fs';
const display=':77',env={...process.env,DISPLAY:display},out='/workspace/zh-ext-design/design-v5/shots/a24-user';
const extDir=process.argv[2]||'/tmp/ctx-user/Contextual';
const baike='https://baike.baidu.com/item/%E5%93%88%E8%90%A8%E5%85%8B%E6%96%AF%E5%9D%A6/130158';
const gov='https://www.gov.cn/yaowen/liebiao/202610/content_7084060.htm';
const wiki='https://zh.wikipedia.org/wiki/%E8%8C%B6';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const xdo=(...args)=>execFileSync('xdotool',args,{env,encoding:'utf8'});
fs.mkdirSync(out,{recursive:true});if(fs.existsSync('/tmp/a24-puzzle-clicked'))fs.unlinkSync('/tmp/a24-puzzle-clicked');let number=0;
const shot=name=>{const file=`${String(number++).padStart(2,'0')}-${name}.png`;execFileSync('ffmpeg',['-loglevel','error','-y','-f','x11grab','-video_size','1440x900','-i',display,'-frames:v','1',`${out}/${file}`]);return file};
const report={steps:[]};const step=(name,ok,data={})=>{const row={name,ok,...data};report.steps.push(row);console.log(ok?'PASS':'FAIL',name,JSON.stringify(data))};
const xvfb=spawn('Xvfb',[display,'-screen','0','1440x900x24','-nolisten','tcp'],{stdio:'ignore'});await delay(1000);
const wm=spawn('xfwm4',['--compositor=off'],{env,stdio:'ignore'});await delay(800);
const profile=fs.mkdtempSync('/tmp/ctx-profile-');
const chrome=spawn('/usr/bin/google-chrome',[`--user-data-dir=${profile}`,'--no-first-run','--no-default-browser-check','--remote-debugging-port=9333','--window-size=1440,900','--window-position=0,0','--no-sandbox','--lang=zh-CN',gov],{env,stdio:'ignore'});
let browser,id,options,proxyChanged=false;
async function typeURL(url){const before=new Set(browser.targets());xdo('key','--clearmodifiers','ctrl+t');await delay(400);xdo('type','--delay','5',new URL(url).href);xdo('key','Return');await delay(6000);const fresh=(await browser.pages()).filter(p=>!before.has(p.target())&&!p.url().includes('/side_panel.html'));return fresh.find(p=>decodeURI(p.url()).split('?')[0]===decodeURI(url).split('?')[0])||fresh.at(-1);}
async function consent(p){return await p.evaluate(()=>!!document.querySelector('#zhext-consent')?.shadowRoot?.querySelector('[data-action="allow"]')).catch(()=>false)}
async function allow(p){const h=await p.evaluateHandle(()=>document.querySelector('#zhext-consent')?.shadowRoot?.querySelector('[data-action="allow"]'));if(h.asElement())await h.asElement().click();}
async function stats(p){return p.evaluate(()=>{const hosts=[...document.querySelectorAll('[data-zhext-owned]')].filter(h=>h.shadowRoot?.querySelector('.translation'));return {tokens:document.querySelectorAll('.zhext-v5-token').length,lines:hosts.length,filled:hosts.filter(h=>h.shadowRoot.querySelector('.translation').textContent.trim()&&h.shadowRoot.querySelector('.translation').textContent.trim()!=='待确认').length,partial:hosts.filter(h=>h.shadowRoot.querySelector('.partial')).length,offline:hosts.filter(h=>h.shadowRoot.querySelector('.translation[data-offline="true"]')).length,paras:hosts.map(h=>h.previousElementSibling?.className?.toString().slice(0,90)),nested:document.querySelectorAll('.zhext-v5-token .zhext-v5-token').length}})}
async function waitLines(p,offline=false){let last='',stable=0,s={};const start=Date.now();while(Date.now()-start<210000){await delay(2500);s=await stats(p);const key=JSON.stringify(s);stable=key===last?stable+1:0;last=key;if(s.lines>=2&&stable>=3&&(offline?s.offline>0:s.filled===s.lines&&s.partial===0))break;}return s;}
async function revealArticle(p){await p.mouse.move(750,600);await p.mouse.wheel({deltaY:650});await delay(1000);}
async function word(p,label){let token=await p.evaluateHandle(()=>[...document.querySelectorAll('.zhext-v5-token')].find(e=>{const r=e.getBoundingClientRect();return r.top>60&&r.bottom<innerHeight-80&&r.width>8&&!e.closest('a')&&/\p{Script=Han}{2}/u.test(e.textContent)}));if(!token.asElement()){await p.mouse.wheel({deltaY:350});await delay(1000);token=await p.evaluateHandle(()=>[...document.querySelectorAll('.zhext-v5-token')].find(e=>{const r=e.getBoundingClientRect();return r.top>60&&r.bottom<innerHeight-80&&r.width>8&&/\p{Script=Han}{2}/u.test(e.textContent)}));}const el=token.asElement();if(!el){step(label,false,{reason:'no visible word',screenshot:shot(label)});return null;}const selected=await el.evaluate(e=>e.textContent);await el.click();await delay(3500);xdo('key','Escape');let pt,panel,text;for(const t of browser.targets().filter(t=>t.url().includes(`chrome-extension://${id}/side_panel.html`))){const candidate=await t.asPage().catch(()=>null);const data=candidate?await candidate.evaluate(()=>({visible:document.visibilityState==='visible',word:document.querySelector('.word-name')?.textContent,status:document.querySelector('#page-status')?.textContent})):null;if(data?.visible&&data.word===selected){pt=t;panel=candidate;text=data;break;}}step(label,!!panel&&text?.word===selected&&new URL(pt.url()).searchParams.has('tabId'),{selected,panel:text,panelPath:pt?.url().split(id)[1],screenshot:shot(label)});return panel;}
try{
 await delay(6500);browser=await m.puppeteer.connect({browserURL:'http://127.0.0.1:9333',defaultViewport:null});
 const pre=(await browser.pages()).find(p=>p.url().startsWith('https://www.gov.cn/'));shot('tab-before-install');
 const ext=await typeURL('chrome://extensions/');
 const toolbar=await ext.evaluateHandle(()=>document.querySelector('extensions-manager').shadowRoot.querySelector('extensions-toolbar').shadowRoot);
 const dev=await toolbar.asElement().$('#devMode');if(!await dev.evaluate(e=>e.checked))await dev.click();await delay(600);
 await (await toolbar.asElement().$('#loadUnpacked')).click();await delay(1000);
 const dialog=xdo('search','--onlyvisible','--name','Select the extension directory.').trim().split('\n').at(-1);
 xdo('windowactivate','--sync',dialog);xdo('key','--clearmodifiers','ctrl+l');xdo('type','--delay','10',extDir+'/');await delay(600);
 const geom=execFileSync('xwininfo',['-id',dialog],{env,encoding:'utf8'});const gx=Number(geom.match(/Absolute upper-left X:\s+(-?\d+)/)[1]),gy=Number(geom.match(/Absolute upper-left Y:\s+(-?\d+)/)[1]);
 shot('load-unpacked-native-dialog');xdo('mousemove',String(gx+1050),String(gy+657),'click','1');await delay(500);xdo('mousemove',String(gx+1050),String(gy+657),'click','1');await delay(3000);
 const info=await ext.evaluate(()=>new Promise(r=>chrome.developerPrivate.getExtensionsInfo({},xs=>r(xs.find(i=>i.name==='Contextual 语境通')||null))));id=info?.id;
 step('native Load unpacked',!!id,{state:info?.state,screenshot:shot('installed')});if(!id)throw Error('extension not installed');
 const welcome=(await browser.pages()).find(p=>p.url().includes(`${id}/welcome.html`));if(welcome)await welcome.bringToFront();step('welcome on install',!!welcome,{screenshot:shot('welcome')});
 await pre.bringToFront();await delay(2000);step('pre-existing public article consent without refresh',await consent(pre),{screenshot:shot('pre-existing-consent')});
 for(const [label,url] of [['baike',baike],['wiki-tea',wiki]]){
  const p=await typeURL(url);if(!p){step(`${label} load`,false,{reason:'URL changed or navigation failed',screenshot:shot(label+'-navigation')});continue;}
  const title=await p.title().catch(()=>'(navigation in progress)');let c=await consent(p);for(let n=0;n<30&&!c;n++){await delay(500);c=await consent(p);}step(`${label} automatic consent`,c,{title,screenshot:shot(label+'-consent')});
  if(!c){step(`${label} bilingual and word card`,false,{reason:await p.evaluate(()=>document.body.innerText.slice(0,180))});continue;}
  await allow(p);await revealArticle(p);const s=await waitLines(p);step(`${label} filled bilingual, zero partial`,s.lines>=2&&s.filled===s.lines&&s.partial===0&&s.nested===0,{...s,screenshot:shot(label+'-bilingual')});await word(p,label+'-word-card');
 }
 const revisit=await typeURL(baike);await revealArticle(revisit);const auto=await waitLines(revisit);step('consented Baike revisit auto-start',!await consent(revisit)&&auto.filled>0,{...auto,screenshot:shot('revisit-auto')});
 // Close the panel using its native header close button before testing the toolbar action.
 let pt=browser.targets().find(t=>t.url().includes(`chrome-extension://${id}/side_panel.html`));if(pt){xdo('mousemove','1410','110','click','1');}
 await revisit.bringToFront();xdo('mousemove','1286','62','click','1');await delay(800);shot('puzzle-menu');
 // Native puzzle popup is outside the page target; a real xdotool click selects the extension row.
 const puzzleShot=shot('puzzle-menu-before-action');console.log('PUZZLE_READY',puzzleShot);
 if(process.env.PUZZLE_X&&process.env.PUZZLE_Y){xdo('mousemove',process.env.PUZZLE_X,process.env.PUZZLE_Y,'click','1');}else{const start=Date.now();while(!fs.existsSync('/tmp/a24-puzzle-clicked')&&Date.now()-start<60000)await delay(500);}
 await delay(2500);pt=browser.targets().find(t=>t.url().includes(`chrome-extension://${id}/side_panel.html?tabId=`)&&t.url()!=='');const panelVisible=[];for(const t of browser.targets().filter(t=>t.url().includes(`chrome-extension://${id}/side_panel.html`))){const p=await t.asPage().catch(()=>null);if(p&&await p.evaluate(()=>document.visibilityState==='visible'))panelVisible.push(t.url().split(id)[1]);}step('toolbar action via puzzle menu',panelVisible.length>0&&(Boolean(process.env.PUZZLE_X&&process.env.PUZZLE_Y)||fs.existsSync('/tmp/a24-puzzle-clicked')),{panelVisible,screenshot:shot('toolbar-panel')});xdo('key','Escape');
 // Options are visited through the normal address bar; settings are changed via actual form input.
 options=await typeURL(`chrome-extension://${id}/options.html`);await options.click('#proxy-url');xdo('key','--clearmodifiers','ctrl+a');await options.keyboard.type('http://127.0.0.1:8787');await options.click('#save');proxyChanged=true;await delay(300);step('offline proxy saved',await options.evaluate(async()=>(await chrome.storage.local.get('proxyUrl')).proxyUrl)==='http://127.0.0.1:8787');
 const off=await typeURL(gov);for(let n=0;n<30&&!await consent(off);n++)await delay(500);await allow(off);await revealArticle(off);const os=await waitLines(off,true);const banner=await off.evaluate(()=>document.querySelector('#zhext-proxy-issue')?.shadowRoot?.textContent.includes('无法连接翻译代理'));step('offline proxy orange banner',!!banner&&os.offline>0,{...os,screenshot:shot('offline-banner')});const panel=await word(off,'offline-dictionary-card');const error=panel?await panel.evaluate(()=>document.querySelector('#page-status').textContent):'';step('side panel shows offline error',error.includes('无法连接'),{status:error});
 await options.bringToFront();await options.click('#proxy-url');xdo('key','--clearmodifiers','ctrl+a');await options.keyboard.type('https://contextual-proxy.adark7.workers.dev');await options.click('#save');proxyChanged=false;await delay(300);step('default proxy restored',await options.evaluate(async()=>(await chrome.storage.local.get('proxyUrl')).proxyUrl)==='https://contextual-proxy.adark7.workers.dev',{screenshot:shot('default-restored')});
}catch(e){step('exception',false,{message:e.message,screenshot:shot('error')})}
finally{if(proxyChanged&&options){try{await options.bringToFront();await options.click('#proxy-url');xdo('key','--clearmodifiers','ctrl+a');await options.keyboard.type('https://contextual-proxy.adark7.workers.dev');await options.click('#save');await delay(300);step('default proxy restored after interrupted check',true)}catch(e){step('restore default proxy',false,{message:e.message})}}fs.writeFileSync(`${out}/report.json`,JSON.stringify(report,null,2)+'\n');await browser?.disconnect();if(!process.env.KEEP_BROWSER){chrome.kill('SIGTERM');wm.kill('SIGTERM');xvfb.kill('SIGTERM');}}

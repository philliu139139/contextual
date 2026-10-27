// DEV-ONLY: terminate the actual MV3 worker, then immediately open a new HTTPS fixture tab.
import {puppeteer} from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
// MOCK_LOG reuses the runner's normal mock; standalone runs own and clean up their mock.
const mock=process.env.MOCK_LOG?null:spawn(process.execPath,['/workspace/p0-step0-fixtures/mock-proxy/server.mjs','8787','normal'],{env:{...process.env,PROXY_SRC:new URL('../../proxy/src',import.meta.url).pathname},stdio:['ignore','pipe','pipe']});
let log='',browser;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 if(mock)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('本地 mock 启动超时（8787 必须空闲）')),5000);mock.stdout.on('data',data=>{log+=data;if(log.includes('mock normal on')){clearTimeout(timer);resolve();}});mock.stderr.on('data',data=>{clearTimeout(timer);reject(Error(String(data)));});mock.on('error',reject);});
 browser=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,enableExtensions:true,args:['--no-sandbox','--window-size=1366,900','--host-resolver-rules=MAP contextual-proxy.adark7.workers.dev ~NOTFOUND, MAP p0fixture.test 127.0.0.1','--ignore-certificate-errors']});
 const id=await browser.installExtension(new URL('..',import.meta.url).pathname),prefix=`chrome-extension://${id}/`;
 const getWorker=async()=>await (await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().startsWith(prefix))).worker();
 await (await getWorker()).evaluate(()=>chrome.storage.local.set({proxyUrl:'http://127.0.0.1:8787'}));
 await browser.waitForTarget(t=>t.url()===prefix+'welcome.html');
 const cdp=await browser.target().createCDPSession(),swCdp=await (await browser.pages())[0].createCDPSession();await swCdp.send('ServiceWorker.enable');
 async function stopWorker(){const {targetInfos}=await cdp.send('Target.getTargets');const target=targetInfos.find(t=>t.type==='service_worker'&&t.url.startsWith(prefix));assert.ok(target,'worker target exists before termination');const gone=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{browser.off('targetdestroyed',onGone);reject(Error('worker target did not terminate'));},5000);function onGone(t){if(t.type()==='service_worker'&&t.url().startsWith(prefix)){clearTimeout(timer);browser.off('targetdestroyed',onGone);resolve();}}browser.on('targetdestroyed',onGone);});await (await getWorker()).close();await swCdp.send('ServiceWorker.stopAllWorkers');await gone;return target.targetId;}
 async function open(){const stopped=await stopWorker();const start=Date.now(),page=await browser.newPage();await page.setRequestInterception(true);page.on('request',r=>new URL(r.url()).hostname==='contextual-proxy.adark7.workers.dev'?r.abort():r.continue());await page.goto('https://p0fixture.test:8443/wiki-tea.html',{waitUntil:'load'});await page.bringToFront();assert.ok(!(await cdp.send('Target.getTargets')).targetInfos.some(t=>t.targetId===stopped),'old worker target was actually terminated');return {page,start};}
 const filled=page=>page.evaluate(()=>[...document.querySelectorAll('[data-zhext-owned]')].filter(h=>h.shadowRoot?.querySelector('.translation')?.textContent.trim()).length);
 for(let trial=1;trial<=3;trial++){
  const {page,start}=await open();
  await page.evaluate(()=>[...document.querySelectorAll('#mw-content-text p')].find(p=>(p.innerText.match(/\p{Script=Han}/gu)||[]).length>=8)?.scrollIntoView());
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')].some(h=>h.shadowRoot?.querySelector('.translation')?.textContent.trim()),{timeout:Math.max(1,40000-(Date.now()-start))});
  const elapsed=Date.now()-start;assert.ok(elapsed<40000);
  // Force competing fallback injections against the already-started document.
  const worker=await getWorker();await worker.evaluate(async()=>{const [tab]=await chrome.tabs.query({url:['https://p0fixture.test/*']});await Promise.all([1,2,3].map(()=>chrome.scripting.executeScript({target:{tabId:tab.id},files:['bootstrap.js']})));});
  await pause(2500);
  const counts=await page.evaluate(()=>{const owned=[...document.querySelectorAll('[data-zhext-owned]')],hosts=owned.filter(h=>h.shadowRoot?.querySelector('.translation'));return {hosts:hosts.length,duplicates:owned.filter(h=>h.previousElementSibling?.hasAttribute('data-zhext-owned')).length,detached:hosts.filter(h=>!h.previousElementSibling?.querySelector('.zhext-v5-token')).length};});
  assert.ok(counts.hosts>0);assert.equal(counts.duplicates,0);assert.equal(counts.detached,0,'each fixture paragraph has exactly one immediately adjacent translation host');
  console.log(`PASS cold SW ${trial}/3: first translation=${elapsed}ms, filled=${await filled(page)}, hosts=${counts.hosts}, duplicate/unaligned hosts=${counts.duplicates}/${counts.detached}`);await page.close();
 }
 await (await getWorker()).evaluate(()=>chrome.storage.local.set({excludedHosts:['p0fixture.test']}));
 const alignCount=()=>((process.env.MOCK_LOG?readFileSync(process.env.MOCK_LOG,'utf8'):log).match(/POST \/v1\/align /g)||[]).length;await pause(500);const before=alignCount();
 const {page}=await open();for(const y of [0,700,1400,2100]){await page.evaluate(y=>scrollTo(0,y),y);await pause(150);}await pause(5000);
 assert.equal(await filled(page),0);assert.equal(alignCount()-before,0,'excluded cold-start tab must send no mock align requests');
 const marker=await (await getWorker()).evaluate(async()=>{const [tab]=await chrome.tabs.query({url:['https://p0fixture.test/*']});return (await chrome.storage.session.get(`started:${tab.id}`))[`started:${tab.id}`];});assert.equal(marker.skipped,true);
 console.log('PASS excluded cold SW: translations=0, mock align requests=0, session skipped=true');
}finally{if(browser)await browser.close();mock?.kill();}

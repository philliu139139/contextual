// DEV-ONLY: existing tabs must show consent without reloading after runtime installation.
import {puppeteer} from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const extension=fileURLToPath(new URL('..',import.meta.url));
let failed=0;
for(const frozen of [false,true]){
 const browser=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,enableExtensions:true,args:['--no-sandbox','--window-size=1366,900','--host-resolver-rules=MAP p0fixture.test 127.0.0.1','--ignore-certificate-errors']});
 let worker,page;
 try{
  page=await browser.newPage();let loads=0;page.on('load',()=>loads++);
  await page.goto('https://p0fixture.test:8443/wiki-tea.html',{waitUntil:'load'});
  await browser.newPage();assert.equal(await page.evaluate(()=>document.hidden),true);
  const cdp=await page.createCDPSession();
  if(frozen)await cdp.send('Page.setWebLifecycleState',{state:'frozen'});
  const id=await browser.installExtension(extension);
  const target=await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().startsWith(`chrome-extension://${id}/`));
  worker=await target.worker();await worker.evaluate(()=>chrome.storage.local.set({proxyUrl:'http://127.0.0.1:8787'}));
  await browser.waitForTarget(t=>t.url()===`chrome-extension://${id}/welcome.html`);
  if(frozen)await cdp.send('Page.setWebLifecycleState',{state:'active'});
  const start=Date.now();await page.bringToFront();
  await page.waitForSelector('#zhext-consent',{timeout:8000});
  const visible=await page.evaluate(()=>{const bar=document.querySelector('#zhext-consent').shadowRoot.querySelector('section'),r=bar.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight;});
  assert.equal(visible,true);assert.equal(loads,1,'must not reload the preinstall page');
  console.log(`PASS preinstall ${frozen?'frozen':'background'} consent visible in ${Date.now()-start}ms; loads=${loads}`);
 }catch(e){failed++;console.error(`FAIL preinstall ${frozen?'frozen':'background'}: ${e.stack}`);if(worker)console.log(await worker.evaluate(async()=>{const tabs=await chrome.tabs.query({url:['https://p0fixture.test/*']});return Promise.all(tabs.map(async t=>{try{return await chrome.scripting.executeScript({target:{tabId:t.id},func:()=>({bootstrap:window.__zhextBootstrap,han:(document.body.innerText.match(/\p{Script=Han}/gu)||[]).length,password:!!document.querySelector('input[type="password"]'),bar:!!document.getElementById('zhext-consent')})})}catch(e){return String(e)}}))}));}finally{await browser.close()}
}
process.exitCode=failed?1:0;

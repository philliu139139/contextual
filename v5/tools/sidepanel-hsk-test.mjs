// DEV-ONLY: run with the normal mock on 127.0.0.1:8787 and the HTTPS fixture server.
// Catches missing card HSK labels and loss of selected-word metadata in session snapshots.
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';
import assert from 'node:assert/strict';

const browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,enableExtensions:true,args:['--no-sandbox','--host-resolver-rules=MAP p0fixture.test 127.0.0.1','--ignore-certificate-errors']});
try{
 const id=await browser.installExtension(new URL('..',import.meta.url).pathname);
 const target=await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().startsWith(`chrome-extension://${id}/`));
 const worker=await target.worker();
 await worker.evaluate(async()=>{const proxyUrl='http://127.0.0.1:8787';await chrome.storage.local.set({proxyUrl,consents:{'https://p0fixture.test:8443':{allow:true,updatedAt:Date.now(),disclosureVersion:'a22-v1',proxyUrl}}});});
 const page=await browser.newPage();
 await page.setRequestInterception(true);
 page.on('request',r=>new URL(r.url()).hostname==='contextual-proxy.adark7.workers.dev'?r.abort():r.continue());
 await page.goto('https://p0fixture.test:8443/baike-kz.html',{waitUntil:'domcontentloaded'});
 await page.waitForSelector('.zhext-v5-token[data-word="首都"]',{timeout:60000});
 const tabId=await worker.evaluate(async()=>{const tabs=await chrome.tabs.query({url:'https://p0fixture.test:8443/*'});return tabs[0].id;});
 const panelUrl=`chrome-extension://${id}/side_panel.html?tabId=${tabId}`;
 let panel=await browser.newPage();
 await panel.goto(panelUrl);await worker.evaluate(id=>chrome.tabs.update(id,{active:true}),tabId);
 await panel.evaluate(()=>{window.wordEvents=[];chrome.runtime.onMessage.addListener(m=>{if(m.type==='PANEL_WORD')window.wordEvents.push(m);});});
 await worker.evaluate(id=>chrome.tabs.update(id,{active:true}),tabId);
 await page.click('.zhext-v5-token[data-word="首都"]');
 await panel.waitForFunction(()=>window.wordEvents.some(m=>m.item.word==='首都'),{timeout:10000,polling:100});
 const event=await panel.evaluate(()=>window.wordEvents.find(m=>m.item.word==='首都'));
 assert.equal(event.tabId,tabId);
 assert.equal(event.item.lexicon.hsk,3);
 async function checkCard(word,label){
  await panel.waitForFunction(word=>document.querySelector('.word-name')?.textContent===word,{timeout:10000,polling:100},word);
  const card=await panel.$eval('.large-card',el=>({text:el.innerText,pinyin:el.querySelector('.word-pinyin').textContent,gloss:el.querySelector('.word-gloss').textContent}));
  assert.ok(card.text.includes(label),`${word}: expected ${label}; card=${card.text}`);
  assert.ok(card.pinyin&&!card.pinyin.includes('待确认'));
  assert.ok(card.gloss&&!card.gloss.includes('待确认'));
  return card;
 }
 const live=await checkCard('首都','HSK 3');
 console.log('PASS real WORD_CLICK → PANEL_WORD: 首都 / HSK 3 /',live.pinyin,'/',live.gloss);
 await panel.close();
 const snapshot=await worker.evaluate(async tabId=>{const key=`doc:${tabId}`,bag=await chrome.storage.session.get(key);docs.clear();return bag[key].lastWord;},tabId);
 assert.equal(snapshot.lexicon.hsk,3);
 panel=await browser.newPage();await panel.goto(panelUrl);await worker.evaluate(id=>chrome.tabs.update(id,{active:true}),tabId);
 await checkCard('首都','HSK 3');
 console.log('PASS reopened panel after clearing worker doc cache: session snapshot / 首都 / HSK 3');
 await worker.evaluate(id=>chrome.tabs.update(id,{active:true}),tabId);
 const words=await page.$$eval('.zhext-v5-token',els=>els.map(el=>el.dataset.word));
 const unlisted=await worker.evaluate(async words=>{const dict=await dictionary();return words.find(w=>/\p{Script=Han}/u.test(w)&&dict[w]?.[0]===0);},words);
 assert.ok(unlisted,'fixture must include a dictionary word with hsk=0');
 await page.click(`.zhext-v5-token[data-word=${JSON.stringify(unlisted)}]`);
 await checkCard(unlisted,'HSK 未收录');
 console.log('PASS real word with hsk=0:',unlisted,'/ HSK 未收录');
 await panel.close();
 await worker.evaluate(async tabId=>{const key=`doc:${tabId}`,bag=await chrome.storage.session.get(key);delete bag[key].lastWord.lexicon.hsk;await chrome.storage.session.set(bag);docs.clear();},tabId);
 panel=await browser.newPage();await panel.goto(panelUrl);await worker.evaluate(id=>chrome.tabs.update(id,{active:true}),tabId);
 await checkCard(unlisted,'HSK 未收录');
 console.log('PASS snapshot missing hsk: HSK 未收录; 4/4 cases');
}finally{await browser.close();}

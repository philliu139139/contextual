// Translate-only pages must not paint the paragraph status as 「还没好」 before any click.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as m from '/home/box/.npm/_npx/15c61037b1978c83/node_modules/chrome-devtools-mcp/build/src/third_party/index.js';

const contentSrc=fs.readFileSync(new URL('../content.js',import.meta.url),'utf8');
const browser=await m.puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
try{
  const page=await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request',r=>r.respond({status:200,contentType:'text/html; charset=utf-8',
    body:'<main><p>茶是中国的传统饮料，这一段只翻译、不点词。</p></main>'}));
  await page.goto('https://fixture.test/translate-only');
  await page.evaluate(()=>{
    window.__listeners=[];
    window.chrome={
      runtime:{
        sendMessage:m=>{
          if(m?.type!=='PARAGRAPH_REQUEST')return Promise.resolve({ok:true});
          return Promise.resolve({ok:true,data:{
            paragraphId:m.paragraphId,hash:m.hash,translation:'Tea is a traditional Chinese drink.',
            tokens:[],lexicon:{},links:[],groups:[],missing:[],status:'translated',
            alignmentReady:false,error:null,segMode:'fallback',warnings:[],partial:false,
          }});
        },
        onMessage:{addListener(f){window.__listeners.push(f)},removeListener(f){const i=window.__listeners.indexOf(f);if(i>=0)window.__listeners.splice(i,1)}},
      },
      storage:{local:{get:async()=>({})},onChanged:{addListener(){},removeListener(){}}},
    };
  });
  await page.addScriptTag({content:contentSrc});
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-zhext-owned]')]
    .some(h=>h.shadowRoot?.querySelector('.translation')?.textContent==='Tea is a traditional Chinese drink.'),{timeout:8000});
  const state=await page.evaluate(()=>{
    const hosts=[...document.querySelectorAll('[data-zhext-owned]')];
    const host=hosts.find(h=>h.shadowRoot?.querySelector('.translation'));
    return {
      translation:host?.shadowRoot?.querySelector('.translation')?.textContent||'',
      status:host?.shadowRoot?.querySelector('.status')?.textContent||'',
    };
  });
  assert.equal(state.translation,'Tea is a traditional Chinese drink.');
  assert.ok(!state.status.includes('还没好'),`translated paragraph status must not say 还没好: ${state.status}`);
  assert.equal(state.status,'');
  console.log('PASS no-hanging-weishaohao: translate-only paragraph status is empty');
}finally{
  await browser.close();
}

// Service-worker regressions: first-click delivery survives panel startup, and explicit public news access.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
const listeners={},session={};
const event=n=>({addListener:f=>{listeners[n]=f}});
const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed'),sendMessage:async()=>{},openOptionsPage:async()=>{}},storage:{session:{get:async k=>({[k]:session[k]}),set:async v=>Object.assign(session,structuredClone(v)),remove:async k=>delete session[k]},local:{get:async defaults=>typeof defaults==='object'?defaults:{},set:async()=>{}}},action:{onClicked:event('action')},sidePanel:{setOptions:async()=>{},open:async()=>{}},tabs:{onRemoved:event('removed'),onUpdated:event('updated'),query:async()=>[],create:async()=>{}},scripting:{executeScript:async()=>{}}};
const defaultFetch=async(url)=>({ok:true,json:async()=>(String(url).includes('zh-dict')||String(url).includes('zh-extra')||String(url).includes('zh-trad-index')?{}:{})});
const ctx=vm.createContext({chrome,importScripts:(...paths)=>{for(const path of paths)vm.runInContext(fs.readFileSync(new URL('../'+path,import.meta.url),'utf8'),ctx);},crypto:webcrypto,URL,Intl,TextDecoder,console,setTimeout,clearTimeout,setInterval,clearInterval,AbortSignal,AbortController,fetch:defaultFetch});
vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),ctx);
const send=(m,sender={url:'chrome-extension://test/side_panel.html'})=>new Promise(r=>listeners.message(m,sender,r));
let failed=0;
async function test(name,fn){try{await fn();console.log('PASS',name)}catch(e){failed++;console.log('FAIL',name,e.message)}}
await test('first click is recoverable when panel starts after the word message',async()=>{
 session['doc:7']={docId:'doc',paragraphs:{p:{paragraph:'茶是中国的传统饮料。',translation:'Tea is a traditional Chinese beverage.',lexicon:{茶:{pinyin:'cha2',gloss:'tea'}}}}};
 await send({type:'WORD_CLICK',docId:'doc',paragraphId:'p',token:{w:'茶',i:0}},{tab:{id:7},frameId:0,url:'https://zh.wikipedia.org/wiki/茶'});
 const r=await send({type:'GET_PANEL_STATE',tabId:7});assert.equal(r.doc.lastWord?.word,'茶');assert.equal(session['doc:7'].lastWord?.word,'茶');
});
await test('public gov.cn news article starts without consent',async()=>{const r=await send({type:'BOOTSTRAP_STATE'},{tab:{id:8},frameId:0,url:'https://www.gov.cn/yaowen/liebiao/202610/content_7084060.htm'});assert.equal(r.state,'allowed')});
await test('whole-word click broadcasts PANEL_WORD, persists lastWord, and opens the side panel synchronously',async()=>{
 const broadcasts=[];let opened=0;
 const originalSend=chrome.runtime.sendMessage,originalOpen=chrome.sidePanel.open;
 chrome.runtime.sendMessage=async message=>{broadcasts.push(message)};
 chrome.sidePanel.open=async()=>{opened++};
 try{
  const token={w:'躺平主義',i:0,s:0,e:4},entry={pinyin:'tang3 ping2 zhu3 yi4',gloss:'lying-flat philosophy'};
  session['doc:17']={docId:'bold-doc',paragraphs:{p:{paragraph:'躺平主義是这段中文正文中的完整词组。',translation:'Lying-flat philosophy is the phrase in this paragraph.',status:'ok',alignmentReady:true,tokens:[token],lexicon:{躺平主義:entry},links:[],groups:[]}}};
  const pending=send({type:'WORD_CLICK',docId:'bold-doc',paragraphId:'p',token,lexicon:entry},{tab:{id:17},frameId:0,url:'https://zh.wikipedia.org/wiki/躺平主義'});
  assert.equal(opened,1,'sidePanel.open must run synchronously inside WORD_CLICK to preserve user gesture');
  const result=await pending;
  assert.equal(result.ok,true);
  const messages=broadcasts.filter(message=>message.type==='PANEL_WORD');assert.equal(messages.length,1);assert.equal(messages[0].tabId,17);assert.equal(messages[0].item.word,'躺平主義');assert.equal(messages[0].item.tokenId,'0');assert.equal(messages[0].item.lexicon.pinyin,entry.pinyin);
  assert.equal(session['doc:17'].lastWord.word,'躺平主義');assert.equal((await send({type:'GET_PANEL_STATE',tabId:17})).doc.lastWord.word,'躺平主義');
 }finally{chrome.runtime.sendMessage=originalSend;chrome.sidePanel.open=originalOpen}
});
await test('government login and password pages remain blocked',async()=>{for(const [url,password] of [['https://www.gov.cn/login',false],['https://www.gov.cn/yaowen/liebiao/202610/content_7084060.htm',true],['https://other.gov.cn/private',false]]){const r=await send({type:'BOOTSTRAP_STATE',password},{tab:{id:9},frameId:0,url});assert.equal(r.state,'blocked')}});
await test('legacy consent decisions do not block public pages; exclusions still block subdomains',async()=>{
 const get=chrome.storage.local.get;
 try{for(const allow of [false,true]){chrome.storage.local.get=async defaults=>({...defaults,consents:{'https://fixture.test':{allow}},excludedHosts:['excluded.test']});
 assert.equal((await send({type:'BOOTSTRAP_STATE'},{tab:{id:9},frameId:0,url:'https://fixture.test'})).state,'allowed');
 for(const url of ['https://excluded.test','https://sub.excluded.test']){const sender={tab:{id:9},frameId:0,url};assert.equal((await send({type:'BOOTSTRAP_STATE'},sender)).state,'excluded');assert.equal((await send({type:'PARAGRAPH_REQUEST',paragraph:'被排除站点的中文正文'},sender)).error.code,'excluded');assert.equal((await send({type:'PAGE_UPDATED',noParagraphs:true},sender)).ok,false);}
 }}finally{chrome.storage.local.get=get}
});
await test('sensitive and password paragraph requests never reach the proxy',async()=>{
 const fetch=ctx.fetch;let requests=0;ctx.fetch=async()=>{requests++;throw Error('must not fetch')};
 try{for(const [url,password] of [['https://mail.google.com',false],['https://fixture.test',true]]){const r=await send({type:'PARAGRAPH_REQUEST',paragraph:'敏感页面中的中文内容',password},{tab:{id:9},frameId:0,url});assert.equal(r.ok,false);assert.equal(r.error.code,'sensitive');}assert.equal(requests,0);}finally{ctx.fetch=fetch}
});
await test('session snapshot quota cannot discard a successful translation',async()=>{
 const originalSet=chrome.storage.session.set,originalGet=chrome.storage.local.get;
 chrome.storage.session.set=async()=>{throw Error('QUOTA_BYTES quota exceeded')};
 chrome.storage.local.get=async defaults=>({...defaults,proxyUrl:'http://127.0.0.1:8787'});
 ctx.fetch=async url=>({ok:true,json:async()=>String(url).includes('zh-dict.json')||String(url).includes('zh-extra.json')||String(url).includes('zh-trad-index.json')?{}:{translation:'A complete paragraph.',links:[],groups:[],partial:false}});
 try{const r=await send({type:'PARAGRAPH_REQUEST',docId:'quota',paragraphId:'q',hash:'q',paragraph:'中文段落用于验证会话存储满时仍然显示翻译。'},{tab:{id:12},frameId:0,url:'https://fixture.test/article'});assert.equal(r.ok,true);assert.equal(r.data.translation,'A complete paragraph.');const panel=await send({type:'GET_PANEL_STATE',tabId:12});assert.equal(panel.doc.paragraphs.q.translation,'A complete paragraph.');}finally{chrome.storage.session.set=originalSet;chrome.storage.local.get=originalGet}
});
await test('in-page rescan injects bootstrap.js without the manual flag',async()=>{const calls=[];const orig=chrome.scripting.executeScript;chrome.scripting.executeScript=async spec=>{calls.push(spec);};try{assert.equal((await send({type:'START_BOOTSTRAP'},{url:'https://example.com/next'})).ok,false);const r=await send({type:'START_BOOTSTRAP'},{tab:{id:31},frameId:0,url:'https://example.com/next'});assert.equal(r.ok,true);assert.equal(calls.length,1);assert.equal(calls[0].files?.length,1);assert.equal(calls[0].files[0],'bootstrap.js');assert.equal(calls[0].target.tabId,31);assert.equal('func' in calls[0],false);}finally{chrome.scripting.executeScript=orig;}});
await test('SSE upstream error rejects partial translation through the background failure path',async()=>{
 const originalFetch=ctx.fetch;
 const partials=[];
 ctx.fetch=async()=>new Response('event: delta\ndata: {"text":"Half a translation"}\n\nevent: error\ndata: {"error":{"code":"upstream_error","message":"Incomplete translation stream"}}\n\n',{headers:{'content-type':'text/event-stream'}});
 try{
  await assert.rejects(()=>ctx.proxy('/v1/translate',{paragraph:'流式错误。',lang:'zh',target:'en'},{proxyUrl:'http://localhost:8787'},null,'123e4567-e89b-42d3-a456-426614174000',null,true,text=>partials.push(text)),error=>error.code==='upstream_error');
  assert.deepEqual(partials,['Half a translation']);
 }finally{ctx.fetch=originalFetch;}
});
process.exitCode=failed?1:0;

// Service-worker regressions: first-click delivery survives panel startup, and explicit public news access.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
const listeners={},session={};
const event=n=>({addListener:f=>{listeners[n]=f}});
const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed'),sendMessage:async()=>{},openOptionsPage:async()=>{}},storage:{session:{get:async k=>({[k]:session[k]}),set:async v=>Object.assign(session,structuredClone(v)),remove:async k=>delete session[k]},local:{get:async defaults=>typeof defaults==='object'?defaults:{},set:async()=>{}}},action:{onClicked:event('action')},sidePanel:{setOptions:async()=>{},open:async()=>{}},tabs:{onRemoved:event('removed'),onUpdated:event('updated'),query:async()=>[],create:async()=>{}},scripting:{executeScript:async()=>{}}};
const ctx=vm.createContext({chrome,importScripts:()=>{},crypto:webcrypto,URL,Intl,console,setTimeout,setInterval,clearInterval,AbortSignal,fetch});
vm.runInContext(fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),ctx);
const send=(m,sender={url:'chrome-extension://test/side_panel.html'})=>new Promise(r=>listeners.message(m,sender,r));
let failed=0;
async function test(name,fn){try{await fn();console.log('PASS',name)}catch(e){failed++;console.log('FAIL',name,e.message)}}
await test('first click is recoverable when panel starts after the word message',async()=>{
 session['doc:7']={docId:'doc',paragraphs:{p:{paragraph:'茶是中国的传统饮料。',translation:'Tea is a traditional Chinese beverage.',lexicon:{茶:{pinyin:'cha2',gloss:'tea'}}}}};
 await send({type:'WORD_CLICK',docId:'doc',paragraphId:'p',token:{w:'茶',i:0}},{tab:{id:7},frameId:0,url:'https://zh.wikipedia.org/wiki/茶'});
 const r=await send({type:'GET_PANEL_STATE',tabId:7});assert.equal(r.doc.lastWord?.word,'茶');assert.equal(session['doc:7'].lastWord?.word,'茶');
});
await test('public gov.cn news article can ask for consent',async()=>{const r=await send({type:'BOOTSTRAP_STATE'},{tab:{id:8},frameId:0,url:'https://www.gov.cn/yaowen/liebiao/202610/content_7084060.htm'});assert.equal(r.state,'consent')});
await test('government login and password pages remain blocked',async()=>{for(const [url,password] of [['https://www.gov.cn/login',false],['https://www.gov.cn/yaowen/liebiao/202610/content_7084060.htm',true],['https://other.gov.cn/private',false]]){const r=await send({type:'BOOTSTRAP_STATE',password},{tab:{id:9},frameId:0,url});assert.equal(r.state,'blocked')}});
await test('session snapshot quota cannot discard a successful translation',async()=>{
 const originalSet=chrome.storage.session.set,originalGet=chrome.storage.local.get;
 chrome.storage.session.set=async()=>{throw Error('QUOTA_BYTES quota exceeded')};
 chrome.storage.local.get=async defaults=>({...defaults,proxyUrl:'https://contextual-proxy.adark7.workers.dev',consents:{'https://fixture.test':{allow:true,disclosureVersion:'a22-v1',proxyUrl:'https://contextual-proxy.adark7.workers.dev'}}});
 ctx.fetch=async url=>({ok:true,json:async()=>String(url).includes('zh-dict.json')?{}:{translation:'A complete paragraph.',links:[],groups:[],partial:false}});
 try{const r=await send({type:'PARAGRAPH_REQUEST',docId:'quota',paragraphId:'q',hash:'q',paragraph:'中文段落用于验证会话存储满时仍然显示翻译。'},{tab:{id:12},frameId:0,url:'https://fixture.test/article'});assert.equal(r.ok,true);assert.equal(r.data.translation,'A complete paragraph.');const panel=await send({type:'GET_PANEL_STATE',tabId:12});assert.equal(panel.doc.paragraphs.q.translation,'A complete paragraph.');}finally{chrome.storage.session.set=originalSet;chrome.storage.local.get=originalGet}
});
function persistLocal(){const local={};const origGet=chrome.storage.local.get,origSet=chrome.storage.local.set;chrome.storage.local.get=async defaults=>{if(typeof defaults==='string')return defaults in local?{[defaults]:structuredClone(local[defaults])}:{};if(Array.isArray(defaults)){const o={};for(const k of defaults)if(k in local)o[k]=structuredClone(local[k]);return o;}const o={...defaults};for(const k of Object.keys(o))if(k in local)o[k]=structuredClone(local[k]);return o;};chrome.storage.local.set=async vals=>{for(const[k,v]of Object.entries(vals))local[k]=structuredClone(v);};return{local,restore(){chrome.storage.local.get=origGet;chrome.storage.local.set=origSet;}};}
await test('excluding a host without www still excludes the www visit',async()=>{const store=persistLocal();try{const set=await send({type:'CONSENT_SET',origin:'https://example.com',decision:'exclude'},{tab:{id:21},frameId:0,url:'https://example.com/a'});assert.equal(set.ok,true);assert.deepEqual(store.local.excludedHosts,['example.com']);const r=await send({type:'BOOTSTRAP_STATE'},{tab:{id:21},frameId:0,url:'https://www.example.com/b'});assert.equal(r.state,'excluded');}finally{store.restore();}});
await test('excluding a www host is stored without www and stays excluded',async()=>{const store=persistLocal();try{const set=await send({type:'CONSENT_SET',origin:'https://www.example.com',decision:'exclude'},{tab:{id:22},frameId:0,url:'https://www.example.com/a'});assert.equal(set.ok,true);assert.deepEqual(store.local.excludedHosts,['example.com']);for(const[url,manual]of[['https://www.example.com/b',false],['https://www.example.com/b',true],['https://example.com/c',false]]){const r=await send({type:'BOOTSTRAP_STATE',manual},{tab:{id:22},frameId:0,url});assert.equal(r.state,'excluded',`${url} manual=${manual}`);}}finally{store.restore();}});
await test('in-page rescan injects bootstrap.js without the manual flag',async()=>{const calls=[];const orig=chrome.scripting.executeScript;chrome.scripting.executeScript=async spec=>{calls.push(spec);};try{assert.equal((await send({type:'START_BOOTSTRAP'},{url:'https://example.com/next'})).ok,false);const r=await send({type:'START_BOOTSTRAP'},{tab:{id:31},frameId:0,url:'https://example.com/next'});assert.equal(r.ok,true);assert.equal(calls.length,1);assert.equal(calls[0].files?.length,1);assert.equal(calls[0].files[0],'bootstrap.js');assert.equal(calls[0].target.tabId,31);assert.equal('func' in calls[0],false);}finally{chrome.scripting.executeScript=orig;}});
process.exitCode=failed?1:0;

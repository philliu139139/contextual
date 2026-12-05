// Deterministic navigation/race checks complement the real Chrome follow test.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const listeners={},nodes=new Map(),requests=[];
const element=()=>({textContent:'',hidden:false,dataset:{},replaceChildren(){},addEventListener(){}});
const $=s=>{if(!nodes.has(s))nodes.set(s,element());return nodes.get(s)};
const event=name=>({addListener:f=>listeners[name]=f});
let current={id:1,url:'https://a.test',status:'complete'},deferQuery=false,resolveQuery;
const chrome={runtime:{sendMessage:m=>m?.type==='PANEL_HOVER'?Promise.resolve({ok:true}):new Promise(resolve=>requests.push({m,resolve})),onMessage:event('message')},tabs:{query:async options=>{assert.deepEqual({...options},{active:true,currentWindow:true});return deferQuery?new Promise(r=>{resolveQuery=r}):[current]},onActivated:event('activated'),onUpdated:event('updated')},storage:{local:{get:async d=>({...(typeof d==='object'&&d?d:{}),'v5.bilingualOn':true})},onChanged:event('storage')}};
const ctx=vm.createContext({chrome,location:{search:'?tabId=999'},URLSearchParams,document:{querySelector:$,querySelectorAll:()=>[]},console});
const tick=()=>new Promise(r=>setImmediate(r));
const doc=(id,paragraphs={})=>({ok:true,doc:{docId:id,paragraphs},states:{}});
vm.runInContext(fs.readFileSync(new URL('../lib/panel-helpers.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../side_panel.js',import.meta.url),'utf8'),ctx);await tick();
assert.equal(requests[0].m.tabId,1,'initial active tab overrides stale URL tabId');
const first=requests.shift();current={id:2,url:'https://b.test',status:'complete'};deferQuery=true;listeners.activated({tabId:2});await tick();
// An old page can finish a paragraph while the active-tab query is still pending.
listeners.message({type:'PAGE_UPDATED',tabId:1});const oldUpdate=requests.shift();resolveQuery([current]);deferQuery=false;await tick();const second=requests.shift();assert.equal(second?.m.tabId,2,'old PAGE_UPDATED must not cancel active-tab resolution');second.resolve({ok:true,doc:{docId:'b',noParagraphs:true,paragraphs:{}}});await tick();first.resolve(doc('a',{p:{status:'ok'}}));oldUpdate.resolve(doc('a',{p:{status:'ok'}}));await tick();assert.equal($('#page-status').textContent,'No Chinese paragraphs found','late old-tab response is discarded');
listeners.message({type:'PAGE_UPDATED',tabId:1});assert.equal(requests.length,0,'other-tab updates ignored');
listeners.message({type:'PAGE_UPDATED',tabId:2});const beforeNavigation=requests.shift();listeners.updated(2,{status:'loading'},{url:'https://b.test/new'});assert.equal($('#page-status').textContent,'Looking for Chinese text on this page…');assert.match($('#overview-metrics').textContent,/0 paragraphs/);beforeNavigation.resolve(doc('old',{p:{status:'ok'}}));await tick();assert.equal($('#page-status').textContent,'Looking for Chinese text on this page…','pre-navigation response is discarded');
listeners.updated(2,{status:'complete'},{url:'https://b.test/new'});requests.shift().resolve(doc('new',{p:{status:'waiting',error:{code:'rate_limit',retryDelay:30,message:'Too many requests'}}}));await tick();assert.match($('#page-status').textContent,/retrying automatically in ~30s · Word lookup available/);assert.match($('#overview-hint').textContent,/retrying automatically in ~30s/);
for(const code of ['daily_cap','quota_exhausted']){listeners.message({type:'PAGE_UPDATED',tabId:2});requests.shift().resolve(doc('new',{p:{status:'error',error:{code,message:'ignored-proxy-text'}}}));await tick();for(const sel of ['#page-status','#overview-hint']){assert.match($(sel).textContent,/Today's free AI quota is used up\. Resets at 00:00 UTC\./);assert.match($(sel).textContent,/Word lookup available/);}}
listeners.message({type:'PAGE_UPDATED',tabId:2});requests.shift().resolve(doc('new',{p:{status:'ok'}}));await tick();assert.equal($('#page-status').textContent,'Connected','successful replacement clears previous error/waiting');assert.equal($('#page-status').dataset.state,'');assert.equal($('#overview-hint').textContent,'Click any word in the article to look it up.');
listeners.message({type:'PAGE_UPDATED',tabId:2});requests.shift().resolve({ok:true,doc:null});await tick();assert.equal($('#page-status').textContent,'Open a Chinese web page to get started');
current={id:3,url:'chrome://version',status:'complete'};listeners.activated({tabId:3});await tick();assert.equal($('#page-status').textContent,'Unavailable on this page');assert.equal(requests.length,0,'unsupported pages never request state');
console.log('PASS active tab overrides URL; stale responses and other-tab messages ignored; loading resets; waiting=30s; daily_cap/quota_exhausted=08:00; empty and unsupported states');

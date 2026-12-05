// Failed/deferred installation injection must recover, including after worker restart.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),session={};
let attempts=[],reject=true,tabs=[{id:7,url:'https://fixture.test/article',status:'complete'},{id:8,url:'https://fixture.test/restored',discarded:true,status:'unloaded'}];
function start(){
 const events={},event=n=>({addListener:f=>events[n]=f});
 const chrome={runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:event('message'),onInstalled:event('installed')},storage:{local:{get:async()=>({debugTiming:false})},session:{get:async k=>({[k]:session[k]}),set:async v=>Object.assign(session,structuredClone(v)),remove:async k=>delete session[k]}},action:{onClicked:event('action')},tabs:{onRemoved:event('removed'),onUpdated:event('updated'),onActivated:event('activated'),query:async()=>tabs,get:async id=>tabs.find(t=>t.id===id),create:async()=>{}},scripting:{executeScript:async o=>{attempts.push(o.target.tabId);if(reject)throw Error('Cannot access contents of the tab');return [{frameId:0,result:true}]}}};
 const ctx = vm.createContext({chrome,importScripts(...paths){for(const p of paths)vm.runInContext(fs.readFileSync(new URL('../'+p,import.meta.url),'utf8'),ctx);},URL,Intl,console,setTimeout,setInterval,clearInterval});
 vm.runInContext(source,ctx);return events;
}
const settle=()=>new Promise(r=>setTimeout(r,30));
let events=start();await events.installed({reason:'install'});await settle();
assert.deepEqual(attempts,[7],'discarded tab must be deferred');
events=start();reject=false;events.activated?.({tabId:7});await settle();
assert.deepEqual(attempts,[7,7],'failed injection must retry on activation after worker restart');
tabs[1]={...tabs[1],discarded:false,status:'complete'};events.updated(8,{status:'complete'});await settle();
assert.deepEqual(attempts,[7,7,8],'restored tab must retry on load completion');
events.activated?.({tabId:7});events.updated(8,{status:'complete'});events.activated?.({tabId:99});await settle();
assert.deepEqual(attempts,[7,7,8],'successful and unrelated tabs must not be reinjected');
console.log('PASS failed injection survives worker restart; discarded tab recovers; successful/unrelated tabs are ignored');
const bootstrap=fs.readFileSync(new URL('../bootstrap.js',import.meta.url),'utf8'),window={};window.top=window;
let messages=0;
const context=vm.createContext({window,setTimeout:fn=>queueMicrotask(fn),document:{body:{innerText:'中文'.repeat(100)},getElementById:()=>null,querySelector:()=>null},chrome:{runtime:{sendMessage:async()=>{messages++;if(messages===1)throw Error('Receiving end does not exist');return {ok:true,state:'allowed'}}}}});
assert.equal(await vm.runInContext(bootstrap,context),true);assert.equal(messages,3);
assert.equal(await vm.runInContext(bootstrap,context),false);assert.equal(messages,3,'a concurrent/repeated bootstrap must not send again');
console.log('PASS bootstrap state failure retries automatically; repeated injection sends no duplicate messages');

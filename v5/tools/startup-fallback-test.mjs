// Session-backed fallback must cover fresh tabs and survive worker restart.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8'),session={};
let injections=[],excludedHosts=[];const tab={id:7,url:'https://fixture.test/article',status:'complete'};
function start(){
 const events={},timers=[],event=n=>({addListener:f=>events[n]=f});
 const chrome={runtime:{onMessage:event('message'),onInstalled:event('installed')},storage:{session:{get:async k=>({[k]:session[k]}),set:async v=>Object.assign(session,structuredClone(v)),remove:async k=>{for(const key of [k].flat())delete session[key];}},local:{get:async defaults=>({...defaults,excludedHosts})}},action:{onClicked:event('action')},sidePanel:{setOptions:async()=>{}},tabs:{onRemoved:event('removed'),onUpdated:event('updated'),onActivated:event('activated'),get:async()=>({...tab})},scripting:{executeScript:async o=>{injections.push(o);return [{frameId:0,result:true}];}}};
 const ctx = vm.createContext({chrome,importScripts(...paths){for(const p of paths)vm.runInContext(fs.readFileSync(new URL('../'+p,import.meta.url),'utf8'),ctx);},URL,Intl,console,setTimeout:fn=>timers.push(fn),setInterval,clearInterval});
 vm.runInContext(source,ctx);
 return {events,send:(m,sender={tab:{id:7},frameId:0,url:tab.url,documentId:'doc-a'})=>new Promise(r=>events.message(m,sender,r)),flush:async()=>{while(timers.length)await timers.shift()();await new Promise(r=>setImmediate(r));}};
}
let sw=start();sw.events.updated(7,{status:'complete'});await sw.flush();assert.equal(injections.length,1,'a fresh unstarted tab needs bootstrap fallback');assert.deepEqual(Array.from(injections[0].files),['bootstrap.js']);
await sw.send({type:'START_CONTENT'});assert.equal(injections.at(-1).target.documentIds[0],'doc-a','start targets the requesting document');assert.equal(session['started:7'].url,tab.url);assert.equal(session['started:7'].documentId,'doc-a');
sw=start();const count=injections.length;sw.events.activated({tabId:7});sw.events.updated(7,{status:'complete'});await sw.flush();assert.equal(injections.length,count,'started marker must survive worker restart');
sw.events.updated(7,{status:'loading'});await sw.flush();assert.equal(session['started:7'],undefined);sw.events.updated(7,{status:'complete'});await sw.flush();assert.equal(injections.length,count+1,'reload must permit fallback');
excludedHosts=['fixture.test'];assert.equal((await sw.send({type:'BOOTSTRAP_STATE'})).state,'excluded');assert.equal(session['started:7'].skipped,true);
sw=start();const skippedCount=injections.length;sw.events.activated({tabId:7});sw.events.updated(7,{status:'complete'});await sw.flush();assert.equal(injections.length,skippedCount,'excluded pages must not repeatedly inject');
excludedHosts=[];tab.url='https://fixture.test/login';assert.equal((await sw.send({type:'BOOTSTRAP_STATE'})).state,'blocked');assert.equal(session['started:7'].skipped,true);assert.equal(session['started:7'].url,tab.url);
sw.events.removed(7);await sw.flush();assert.equal(session['started:7'],undefined);
console.log('PASS fresh-tab fallback; started/skipped markers survive SW restart; reload resets; excluded/blocked suppressed; close cleans session');

import assert from 'node:assert/strict';
import {harness} from './streaming-integ-harness.mjs';
let failures=0;
async function test(name,fn){try{await fn();console.log('PASS',name);}catch(error){failures++;console.log('FAIL',name,error.message);}}
for(const action of ['STOP','removed','loading','bilingual-off'])await test(action+' aborts active stream, clears state, no partial storage',async()=>{
 const h=harness(),work=h.request();await h.flush();assert.equal(h.calls.length,1);
 h.calls[0].delta('Half');await h.flush();h.calls[0].delta(' text');await h.flush();
 if(action==='STOP')await h.send({type:'STOP',docId:'old'});
 if(action==='removed')h.listeners.removed(1);
 if(action==='loading')h.listeners.updated(1,{status:'loading'});
 if(action==='bilingual-off')h.listeners.storage({'v5.bilingualOn':{newValue:false}},'local');
 await h.flush();assert.equal(h.calls[0].signal.aborted,true);
 const count=h.messages.length;assert.equal((await work).data.status,'cancelled');
 await h.advance(65000);assert.equal(h.calls.length,1);assert.equal(h.messages.length,count);
 assert.equal(h.session['doc:1'],undefined);assert.equal(h.writes.some(write=>write['doc:1']),false);
 assert.equal(h.run('translateQueue.length+alignQueue.length+alignBackoffs.size+inflightBatches.size+pendingParagraphs.size+deferredParagraphs.size+inflightTranslations.size'),0);
});
await test('old document STOP leaves new document and another tab active',async()=>{
 const h=harness(),old=h.request(),fresh=h.request('new',1,'new'),other=h.request('other',2,'other');await h.advance(400);
 assert.equal(h.calls.length,3);await h.send({type:'STOP',docId:'old'});await h.flush();
 assert.deepEqual(h.calls.map(call=>call.signal.aborted),[true,false,false]);assert.equal((await old).data.status,'cancelled');
 h.calls[1].done('New complete');h.calls[2].done('Other complete');await h.flush();await Promise.all([fresh,other]);
 assert.equal(h.session['doc:1'].docId,'new');assert.equal(h.session['doc:2'].docId,'other');
 await h.send({type:'STOP',docId:'old'});assert.equal(h.session['doc:1'].docId,'new');
});
await test('queued and backoff work never revives; resume uses fresh signal',async()=>{
 const h=harness(),first=h.request(),queued=h.request('old',1,'queued');await h.flush();
 h.calls[0].error(new TypeError('mock offline'));await h.flush();assert.equal(h.run('alignBackoffs.size'),1);
 await h.send({type:'STOP',docId:'old'});await h.flush();await h.advance(65000);
 assert.equal(h.calls.length,1);assert.equal((await first).data.status,'cancelled');assert.equal((await queued).data.status,'cancelled');
 const resumed=h.request('old');await h.flush();assert.equal(h.calls.length,2);assert.equal(h.calls[1].signal.aborted,false);
 h.calls[1].done('Resumed complete');await h.flush();assert.equal((await resumed).data.translation,'Resumed complete');
 await h.send({type:'STOP',docId:'old'});await h.send({type:'STOP',docId:'old'});await h.advance(65000);assert.equal(h.calls.length,2);
});
await test('settings wait cannot enqueue after STOP',async()=>{
 const h=harness();let release;h.context.heldSettings=new Promise(resolve=>release=resolve);h.run('settings=()=>heldSettings');
 const work=h.request();await h.flush();await h.send({type:'STOP',docId:'old'});release({proxyUrl:'http://localhost:8787',excludedHosts:[]});await h.flush();
 assert.equal(h.calls.length,0);assert.equal((await work).data.status,'cancelled');
});
process.exitCode=failures?1:0;
await test('old-document prefetch cancel cannot abort new-document background batch',async()=>{
 const h=harness(),old=h.request('old',1,'old','background'),fresh=h.request('new',1,'new','background');await h.advance(200);
 assert.equal(h.calls.length,2);await h.send({type:'PREFETCH_CANCEL',docId:'old'});await h.flush();
 assert.deepEqual(h.calls.map(call=>call.signal.aborted),[true,false]);assert.equal((await old).data.status,'cancelled');
 h.calls[1].done('New complete');await h.flush();assert.equal((await fresh).data.translation,'New complete');
});
await test('STOP scopes queued alignment and active alignment by document',async()=>{
 const h=harness();h.context.sender=h.sender();
 const enqueue=docId=>{h.context.docInput=docId;return h.run("alignViaScheduler({msg:{docId:docInput,paragraphId:'align',paragraph:'中文'},tokens:[],settings:{proxyUrl:'http://localhost:8787'},sender,kind:'align'})").catch(error=>error);};
 const old=enqueue('old'),fresh=enqueue('new');await h.advance(200);assert.equal(h.calls.length,2);
 await h.send({type:'STOP',docId:'old'});await h.flush();assert.deepEqual(h.calls.map(call=>call.signal.aborted),[true,false]);assert.equal((await old).code,'cancelled');
 h.calls[1].rawDone('{"translation":"Full alignment","links":[]}');await h.flush();assert.equal((await fresh).translation,'Full alignment');
});
await test('global bilingual off cancels all affected tabs; on uses new signal',async()=>{
 const h=harness(),first=h.request(),other=h.request('other',2);await h.advance(200);
 h.listeners.storage({'v5.bilingualOn':{newValue:false}},'local');await h.flush();assert.ok(h.calls.every(call=>call.signal.aborted));
 assert.equal((await first).data.status,'cancelled');assert.equal((await other).data.status,'cancelled');
 const disabled=await h.request();assert.equal(disabled.data.status,'cancelled');assert.equal(h.calls.length,2);
 h.listeners.storage({'v5.bilingualOn':{newValue:true}},'local');const resumed=h.request();await h.advance(200);assert.equal(h.calls[2].signal.aborted,false);
 h.calls[2].done('Enabled complete');await h.flush();assert.equal((await resumed).data.translation,'Enabled complete');
});

for(const action of ['STOP','bilingual-off','navigation','removed'])await test(`saturated admission wait aborts on ${action}, ends polling/keepAlive, no leaks`,async()=>{
 const h=harness();
 h.run('activeRequests=48');
 const work=h.request('old',1,'p1');
 await h.flush();
 assert.equal(h.calls.length,0);
 assert.equal(h.run('activeRequests'),48);
 assert.equal(h.run('activePerTab.get(1)'),undefined);
 assert.equal(h.intervals.size,1);
 assert.ok(h.timers.size>0);
 if(action==='STOP')await h.send({type:'STOP',docId:'old'},1);
 if(action==='bilingual-off')h.listeners.storage({'v5.bilingualOn':{newValue:false}},'local');
 if(action==='navigation')h.listeners.updated(1,{status:'loading'});
 if(action==='removed')h.listeners.removed(1);
 await h.advance(100);
 const res=await Promise.race([work,new Promise((_,reject)=>setTimeout(()=>reject(new Error('admission wait hung after '+action)),100))]);
 assert.equal(res.data.status,'cancelled');
 assert.equal(h.intervals.size,0);
 assert.equal(h.timers.size,0);
 assert.equal(h.run('activeRequests'),48);
 assert.equal(h.run('activePerTab.get(1)'),undefined);
 assert.equal(h.run('pendingParagraphs.has(1)'),false);
});
await test('saturated per-tab admission cancel preserves other tab and normal release',async()=>{
 const h=harness();
 h.run('activePerTab.set(1,44);activeRequests=44');
 const tab1Work=h.request('old',1,'p1'),tab2Work=h.request('tab2doc',2,'p2');
 await h.flush();
 assert.equal(h.calls.length,1);
 assert.equal(h.run('activeRequests'),45);
 assert.equal(h.run('activePerTab.get(2)'),1);
 await h.send({type:'STOP',docId:'old'},1);
 await h.advance(100);
 assert.equal((await tab1Work).data.status,'cancelled');
 assert.equal(h.run('activePerTab.get(1)'),44);
 h.calls[0].done('Tab 2 done');
 await h.flush();
 assert.equal((await tab2Work).data.translation,'Tab 2 done');
 assert.equal(h.run('activePerTab.get(2)'),undefined);
 assert.equal(h.run('activeRequests'),44);
});
await test('admission cancel controls: normal cycle, repeated stop, cancel-before-wait and fresh signal',async()=>{
 const h=harness();
 const normal=h.request('normal',1,'pNormal');
 await h.flush();
 assert.equal(h.run('activeRequests'),1);
 assert.equal(h.run('activePerTab.get(1)'),1);
 h.calls[0].done('Normal done');
 await h.flush();
 assert.equal((await normal).data.translation,'Normal done');
 assert.equal(h.run('activeRequests'),0);
 assert.equal(h.run('activePerTab.get(1)'),undefined);

 h.run('activeRequests=48');
 const sat=h.request('old',1,'pSat');
 await h.flush();
 await h.send({type:'STOP',docId:'old'},1);
 await h.send({type:'STOP',docId:'old'},1);
 await h.advance(100);
 assert.equal((await sat).data.status,'cancelled');
 assert.equal(h.run('activeRequests'),48);

 h.listeners.storage({'v5.bilingualOn':{newValue:false}},'local');
 const preCancelled=h.request('old2',1,'pPre');
 await h.advance(100);
 assert.equal((await preCancelled).data.status,'cancelled');
 assert.equal(h.run('activeRequests'),48);

 h.run('activeRequests=0');
 h.listeners.storage({'v5.bilingualOn':{newValue:true}},'local');
 const fresh=h.request('newDoc',1,'pFresh');
 await h.advance(200);
 assert.equal(h.calls.length,2);
 assert.equal(h.calls[1].signal.aborted,false);
 h.calls[1].done('Fresh done');
 await h.flush();
 assert.equal((await fresh).data.translation,'Fresh done');
 assert.equal(h.run('activeRequests'),0);
});

process.exitCode=failures?1:0;

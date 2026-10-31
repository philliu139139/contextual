// Deterministic startup regressions: transient SW failures, slow DOM and exhausted retries.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../bootstrap.js',import.meta.url),'utf8');
async function run({failState=0,failStart=0,hanAt=0,never=false}={}){
 const window={};window.top=window;let elapsed=0;const calls=[],delays=[];
 const context=vm.createContext({window,document:{body:{get innerText(){return elapsed>=hanAt?'中文'.repeat(100):'';}},querySelector:()=>null},setTimeout:(fn,ms)=>{delays.push(ms);elapsed+=ms;queueMicrotask(fn);},chrome:{runtime:{sendMessage:async m=>{calls.push(m.type);const n=calls.filter(x=>x===m.type).length;if(never)return n%2?undefined:{ok:false};if(m.type==='BOOTSTRAP_STATE'&&n<=failState){if(n===1)throw Error('Receiving end does not exist');return null;}if(m.type==='START_CONTENT'&&n<=failStart)return {ok:false};if(m.type==='START_CONTENT')window.__zhextContent=true;return {ok:true,state:'allowed'};}}}});
 const first=vm.runInContext(source,context);await vm.runInContext(source,context);const result=await first;return {window,calls,delays,elapsed,result};
}
let r=await run({failState:2});assert.equal(r.result,true);assert.equal(r.calls.filter(x=>x==='BOOTSTRAP_STATE').length,3);assert.equal(r.calls.filter(x=>x==='START_CONTENT').length,1);assert.equal(r.window.__zhextContent,true);console.log('PASS state: first 2 messages fail, third recovers, START_CONTENT=1 despite concurrent bootstrap');
r=await run({failStart:2});assert.equal(r.result,true);assert.equal(r.calls.filter(x=>x==='START_CONTENT').length,3);console.log('PASS START_CONTENT retries 2 failed acknowledgements and starts once');
r=await run({hanAt:7500});assert.equal(r.result,true);assert.ok(r.elapsed>=7500);assert.equal(r.calls.filter(x=>x==='START_CONTENT').length,1);console.log('PASS slow DOM: Chinese appears at 7500ms and starts');
r=await run({never:true});assert.equal(r.result,false);assert.equal(r.window.__zhextBootstrap,false);assert.equal(r.calls.length,5);console.log('PASS exhausted: 5 state attempts release bootstrap guard');
r=await run({hanAt:Infinity});assert.equal(r.window.__zhextBootstrap,false);assert.equal(r.calls.length,0);assert.equal(r.elapsed,10000);console.log('PASS insufficient Chinese: 10000ms bounded wait, messages=0');

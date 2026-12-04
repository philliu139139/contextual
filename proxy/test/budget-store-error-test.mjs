import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {budgetState,chargeBudget,fetchHandler,resetBudgetTripForTests} from '../src/index.js';

globalThis.crypto??=webcrypto;
globalThis.fetch=async()=>{throw new Error('Network guard: all fetch denied; Worker invoked in process only');};
console.log('Network guard: global fetch denied; in-process Worker and KV stubs only.');
let failures=0,passes=0;
async function test(name,fn){resetBudgetTripForTests();try{await fn();passes++;console.log('PASS',name);}catch(error){failures++;console.log('FAIL',name,error.stack);}}
function fixture({writeFailure=false,counter=null}={}){
  const values=new Map(),tasks=[];
  const env={PROVIDER:'mock',CACHE:{
    async get(key,type){if(key.startsWith('global:'))return counter;const value=values.get(key);return value===undefined?null:type==='json'?JSON.parse(value):value;},
    async put(key,value){if(writeFailure&&key.startsWith('global:'))throw new Error('KV write fixture');values.set(key,String(value));}
  }};
  const send=async(body)=>{
    const request=new Request('http://localhost:8787/v1/translate',{method:'POST',headers:{
      Origin:'http://localhost:8787','Content-Type':'application/json','X-Install-Id':crypto.randomUUID(),'X-Request-Id':crypto.randomUUID()
    },body:JSON.stringify({lang:'zh',target:'en',...body})});
    const response=await fetchHandler(request,env,{waitUntil:task=>tasks.push(task)});
    await Promise.all(tasks);
    return response;
  };
  return {env,send};
}
for(const body of [{paragraph:'fixture'},{paragraph:'fixture',stream:true},{paragraphs:['one','two']}]){
  await test(`KV trip returns 503 budget_store_error (${body.stream?'stream':body.paragraphs?'batch':'single'})`,async()=>{
    const h=fixture({writeFailure:true});
    assert.equal(await chargeBudget(h.env,Date.now(),12),false);
    assert.equal((await budgetState(h.env,Date.now())).tripped,true);
    const response=await h.send(body),data=await response.json();
    assert.equal(response.status,503);
    assert.equal(data.code,'budget_store_error');
    assert.doesNotMatch(data.message,/额度.*(?:用完|耗尽)/);
    assert.equal(data.resetAt,undefined);
  });
}
for(const counter of [{neurons:8000,requests:1},{neurons:0,requests:1500}]){
  await test('real configured budget cap remains daily_cap/429',async()=>{
    const h=fixture({counter}),response=await h.send({paragraph:'fixture'}),data=await response.json();
    assert.equal(response.status,429);assert.equal(data.code,'daily_cap');assert.ok(data.resetAt);
  });
}
await test('KV trip expires by UTC date, without asserting platform recovery',async()=>{
  const h=fixture({writeFailure:true}),now=Date.UTC(2026,10,7,23,59,59);
  await chargeBudget(h.env,now,12);
  assert.equal((await budgetState(h.env,now)).ok,false);
  assert.equal((await budgetState(h.env,now+1000)).ok,true);
});
resetBudgetTripForTests();
console.log(`SUMMARY ${passes} passed, ${failures} failed`);
process.exitCode=failures?1:0;

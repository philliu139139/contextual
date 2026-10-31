import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const require=createRequire(import.meta.url),path=new URL('../lib/align-pack.js',import.meta.url);
assert.ok(fs.existsSync(path),'align-pack helper must exist');
const {packParagraphs,unpackAligned}=require(path.pathname);
const items=['茶叶','中国','文化'].map(paragraph=>({paragraph,tokens:[{id:'a:0',t:paragraph[0]},{id:'b-1',t:paragraph[1]}]}));
const packed=packParagraphs(items);assert.equal(packed.paragraph,'茶叶\n中国\n文化');assert.equal(packed.tokens[2].id,'n1');
const aligned={translation:'Tea. China. Culture.',links:[{t:'0-a:0',e:'Tea',span:[0,3],status:'ok'},{t:'1-a:0',e:'China',span:[5,10],status:'ok'},{t:'2-a:0',e:'Culture',span:[12,19],status:'ok'},{t:'n1',span:null}],groups:[{t:['1-a:0','1-b-1'],e:'China',span:[5,10]}]};
aligned.links.push(...aligned.links.slice(0,3).map(l=>({...l,t:l.t.replace('a:0','b-1')})));
let out=unpackAligned(items,aligned);assert.equal(out.length,3);assert.deepEqual(out.map(x=>x.translation),['Tea','. China','. Culture.']);assert.equal(out[1].links[0].t,'a:0');assert.deepEqual(out[1].groups[0].t,['a:0','b-1']);
for(const r of out)for(const l of [...r.links,...r.groups])if(l.span){assert.ok(l.span[0]>=0&&l.span[1]<=r.translation.length);assert.equal(r.translation.slice(...l.span),l.e);}
assert.equal(unpackAligned(items,{...aligned,links:aligned.links.map(l=>l.t==='1-a:0'?{...l,span:[1,6]}:l)}),null);
assert.equal(unpackAligned(items,{...aligned,links:aligned.links.filter(l=>!l.t.startsWith('1-'))}),null);
assert.equal(packParagraphs([{paragraph:'中'.repeat(1201),tokens:[]}]),null);assert.equal(packParagraphs([{paragraph:'中',tokens:[{id:'bad id',t:'中'}]}]),null);
assert.equal(packParagraphs([{paragraph:'中',tokens:Array.from({length:1201},(_,i)=>({id:String(i),t:''}))}]),null);
out=unpackAligned(items,{...aligned,partial:true,links:aligned.links.map(l=>l.t==='1-b-1'?{...l,e:'',span:null,status:'待确认'}:l)});assert.deepEqual(out.map(x=>x.partial),[false,true,false]);assert.deepEqual(out[1].missing,[[1,2]]);
assert.equal(unpackAligned(items,{...aligned,groups:[{t:['0-a:0','1-a:0'],span:[0,10]}]}),null);
console.log('PASS align pack: bounds, ids, groups, monotonic spans, ambiguity, per-item partial/missing');
// Optional real three-paragraph proxy capture; synthetic cases above stay self-contained.
const samplePath='/workspace/p0-r3/pack-sample.json';if(fs.existsSync(samplePath)){const sample=JSON.parse(fs.readFileSync(samplePath,'utf8')),real=sample.paragraphs.map((paragraph,k)=>({paragraph,tokens:sample.request.tokens.filter(t=>t.id.startsWith(k+'-')).map(t=>({...t,id:t.id.slice(String(k).length+1)}))})),result=unpackAligned(real,sample.response);assert.ok(result,'real sample must split unambiguously');assert.equal(result.length,3);for(const r of result)for(const entry of [...r.links,...r.groups])if(entry.span){assert.ok(entry.span[0]>=0&&entry.span[1]<=r.translation.length);assert.equal(r.translation.slice(...entry.span),entry.e);}console.log('PASS real three-paragraph align capture');}

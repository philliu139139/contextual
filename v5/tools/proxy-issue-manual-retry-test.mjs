import assert from 'node:assert/strict';
import fs from 'node:fs';
import {contentHarness} from './streaming-content-harness.mjs';

const source=fs.readFileSync(new URL('../content.js',import.meta.url),'utf8');
function productionSlice(start,end){
  const from=source.indexOf(start),to=source.indexOf(end,from);
  assert.ok(from>=0&&to>from,`Production source boundaries: ${start}`);
  return source.slice(from,to);
}
function fixture(error){
  const h=contentHarness({source,send:async message=>{
    if(message.type==='PARAGRAPH_REQUEST')return {ok:true,data:{
      status:'error',translation:'',tokens:[],lexicon:{},links:[],groups:[],
      error:{...error}
    }};
  }});
  const create=h.context.document.createElement;
  // Extend only the harness DOM: materialize notice controls from production HTML
  // and bubble dispatched clicks to the production shadow-root listener.
  h.context.document.createElement=tag=>{
    const node=create(tag);
    node.attachShadow=()=>{
      const shadow=create();
      Object.defineProperty(shadow,'innerHTML',{set(html){
        this.children=[];
        for(const match of html.matchAll(/<(i|button)\b([^>]*)>([^<]*)<\/\1>/g)){
          const child=create(match[1]);
          child.className=/class="([^"]*)"/.exec(match[2])?.[1]||'';
          const action=/data-a="([^"]*)"/.exec(match[2])?.[1];
          if(action)child.dataset.a=action;
          child.textContent=match[3];
          child.dispatchEvent=event=>{
            Object.defineProperty(event,'target',{value:child});
            const tasks=(shadow.handlers[event.type]||[]).map(fn=>fn(event));
            h.clickFinished=Promise.all(tasks);
            return true;
          };
          this.append(child);
        }
      }});
      const query=shadow.querySelector.bind(shadow);
      shadow.querySelector=selector=>{
        const action=/^\[data-a=["']?([^"'\]]+)["']?\]$/.exec(selector)?.[1];
        return action?shadow.children.find(child=>child.dataset.a===action)||null:query(selector);
      };
      node.shadowRoot=shadow;
      return shadow;
    };
    return node;
  };
  h.run(productionSlice(' const proxyIssue=',' const paragraphBlock='));
  // function drain() sits at column 0 in content.js (no leading space).
  h.run(productionSlice(' function promotePending()','function drain()'));
  h.run(productionSlice(' async function requestParagraph(',' async function process('));
  h.requests=()=>h.events.filter(message=>message.type==='PARAGRAPH_REQUEST');
  h.clickNotice=async()=>{
    const notice=h.root.children.find(child=>child.id==='zhext-proxy-issue'&&child.isConnected);
    assert.ok(notice,'process must render the production proxyIssue notice');
    assert.ok(notice.shadowRoot.querySelector('.m').textContent);
    const button=notice.shadowRoot.querySelector('[data-a=retry]');
    assert.ok(button,'retry control must come from the production notice HTML');
    button.dispatchEvent(new Event('click',{bubbles:true}));
    assert.equal(button.disabled,true);
    await h.clickFinished;
    assert.equal(button.disabled,false);
  };
  return h;
}

let failures=0;
async function test(name,fn){
  try{await fn();console.log('PASS',name);}
  catch(error){failures++;console.log('FAIL',name,error.stack);}
}
for(const primaryCode of ['daily_cap','budget_store_error']){
  await test(primaryCode+': notice retry sends manualRetry through real requestParagraph',async()=>{
    const h=fixture({code:'proxy_error',primaryCode,fallbackCode:'upstream_error',status:503});
    await h.start();
    assert.equal(h.requests().length,1);
    assert.equal('manualRetry' in h.requests()[0],false);
    await h.clickNotice();
    assert.equal(h.requests().length,2);
    assert.equal(h.requests()[1].manualRetry,true);
    assert.equal(h.requests()[1].paragraphId,h.requests()[0].paragraphId);
  });
}
await test('scheduled recovery never sends manualRetry, including after a notice click',async()=>{
  const h=fixture({code:'proxy_unreachable',status:503});
  await h.start();
  await h.clickNotice();
  const before=h.requests().length;
  assert.equal(before,2);
  for(const delay of [15000,45000,45000]){
    const scheduled=[...h.timers].filter(([,timer])=>timer.ms===delay);
    assert.equal(scheduled.length,1);
    const [id,timer]=scheduled[0];
    h.timers.delete(id);
    timer.fn();
    await h.flush();
    assert.equal('manualRetry' in h.requests().at(-1),false);
  }
  assert.equal(h.requests().length,before+3);
  assert.equal(h.timers.size,0);
});
process.exitCode=failures?1:0;

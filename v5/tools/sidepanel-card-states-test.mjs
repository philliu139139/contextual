import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function element(tag='div'){
  return {tag,children:[],dataset:{},attributes:{},handlers:{},textContent:'',
    append(...children){this.children.push(...children)},replaceChildren(...children){this.children=children},
    setAttribute(name,value){this.attributes[name]=value},addEventListener(name,callback){this.handlers[name]=callback}};
}
const elements=new Map(),timers=new Map();let now=0,timerId=0;
const select=selector=>{if(!elements.has(selector))elements.set(selector,element());return elements.get(selector)};
const context=vm.createContext({URLSearchParams,location:{search:'?tabId=1'},
  Date:{now:()=>now},setTimeout(callback,delay){timers.set(++timerId,{callback,at:now+delay});return timerId},clearTimeout(id){timers.delete(id)},
  document:{querySelector:select,createElement:element,createTextNode:text=>({textContent:text})},
  chrome:{runtime:{getURL:path=>path,sendMessage:async()=>({ok:true})}},
  fetch:async path=>({json:async()=>path.includes('zh-tags')?{'躺平':['slang']}:{'躺平':[{id:123,by:'reader',text:'躺平。',en:'Lie flat.'}]}})});
const source=fs.readFileSync(new URL('../side_panel.js',import.meta.url),'utf8');
vm.runInContext(source.slice(0,source.indexOf('function resetPage(')),context);
const run=script=>vm.runInContext(script,context);
const descendants=node=>[node,...(node.children||[]).flatMap(descendants)];
const nodes=()=>descendants(select('#large-card-host'));
const find=className=>nodes().find(node=>node.className===className);
const text=()=>nodes().map(node=>node.textContent).join(' ');
const tick=async()=>{for(let step=0;step<10;step++)await Promise.resolve()};
async function advance(milliseconds){now+=milliseconds;for(const [id,timer] of [...timers])if(timer.at<=now){timers.delete(id);timer.callback()}await tick()}

run("latest={docId:'doc',paragraphs:{}};active={word:'茶',tokenId:'1',paragraphId:'p',sentenceEn:'还没好',alignNote:'还没好',lexicon:{pinyin:'chá',gloss:'tea'}};queue=[active];renderCards()");
assert.match(text(),/tea/);
assert.match(text(),/语境翻译加载中…/);
assert.equal(find('context-skeleton').attributes['aria-hidden'],'true');
assert.equal(find('context-status').attributes['aria-live'],'polite');
await advance(7999);assert.doesNotMatch(text(),/还没好，再等一下/);
run('renderCards()');await advance(1);assert.match(text(),/还没好，再等一下/);
await advance(22000);assert.match(text(),/还没好，再等一下/,'30s is an acceptance deadline, not a product error timer');
run("active={...active,sentenceEn:'Tea is a drink.',alignNote:'',highlightEn:'Tea',highlightSpan:[0,3]};queue=[active];renderCards()");
assert.equal(find('sentence-en-hit').textContent,'Tea');
assert.doesNotMatch(text(),/语境翻译加载中|还没好/);

run("active={...active,partial:true,alignNote:'部分未译'};queue=[active];renderCards()");
assert.match(text(),/部分未译/);assert.ok(find('context-retry'));
assert.equal(find('sentence-en-hit'),undefined,'partial cannot display an unconfirmed highlight');
run("active={...active,partial:false,alignNote:'对齐失败'};queue=[active];renderCards()");
assert.match(text(),/翻译失败/);assert.doesNotMatch(text(),/对齐失败/);

run("queue=[{word:'一',lexicon:{pinyin:'yī'}},{word:'二',lexicon:{pinyin:'èr'}},active];renderCards()");
assert.equal(select('#compact-cards').children.length,1);
const previous=descendants(select('#compact-cards')).find(node=>node.tag==='button');
assert.equal(previous.textContent,'‹ 上一个：二 èr');
assert.equal(previous.title,previous.textContent);previous.handlers.click();
assert.equal(run('active.word'),'二');
assert.match(select('#compact-cards').children.map(node=>descendants(node).map(child=>child.textContent).join(' ')).join(' '),/上一个：茶/);

run("active={word:'躺平',paragraphId:'slang',sentenceEn:'Lie flat.',localAlignLabel:'本地对齐（参考）',lexicon:{gloss:'lie flat'}};queue=[active];renderCards()");await tick();
const gloss=find('word-gloss');assert.ok(descendants(gloss).some(node=>node.textContent==='slang · 参考'));
const examples=find('offline-examples');assert.ok(descendants(examples.children[0]).some(node=>node.textContent==='本地对齐（参考）'));
assert.equal(find('tatoeba-attr').textContent,'Tatoeba #123 · @reader');
assert.equal(examples.children.at(-1).className,'example-attributions');
console.log('PASS sidepanel card states: A/B 8s, 30s remains B, result clears waiting, partial/failure, one keyboard history button, reference and attribution');

let pageState={busy:false,partial:true,failed:false,translation:'Tea is a drink.',available:true},clicks=0;
context.chrome.scripting={executeScript:async options=>{assert.equal(options.target.tabId,1);if(options.args[2]){clicks++;pageState={...pageState,busy:true}}return [{result:{...pageState}}]}};
run("clearCardWork();active={word:'茶',tokenId:'1',paragraphId:'p',sentenceEn:'Tea is a drink.',partial:true,alignNote:'部分未译',lexicon:{gloss:'tea'}};queue=[active];renderCards()");
const retry=find('context-retry');const first=retry.handlers.click();const second=retry.handlers.click();await Promise.all([first,second]);
assert.equal(clicks,1,'repeated card clicks share one page retry');assert.match(text(),/语境翻译加载中…/);assert.doesNotMatch(text(),/部分未译/);
await advance(8000);assert.match(text(),/还没好，再等一下/);
pageState={...pageState,busy:false,partial:false,translation:'Tea is ready.'};await run('syncRetry(active)');
assert.match(text(),/Tea is ready\./);assert.doesNotMatch(text(),/还没好|部分未译/);
run("active={...active,partial:true,alignNote:'部分未译'};cardWaits.clear();renderCards()");
pageState={...pageState,busy:true,partial:true};await advance(500);
assert.match(text(),/语境翻译加载中…/,'page initiated retry reaches card');assert.equal(clicks,1,'observation does not launch another request');
pageState={...pageState,busy:false,failed:true};await run('syncRetry(active)');assert.match(text(),/翻译失败/);
let resolveOld;
context.chrome.scripting.executeScript=()=>new Promise(resolve=>{resolveOld=resolve});
const oldResult=run('syncRetry(active)');run("clearCardWork();latest={docId:'new'};active={word:'水',paragraphId:'water',sentenceEn:'Water',lexicon:{gloss:'water'}};queue=[active];renderCards()");
resolveOld([{result:{busy:true}}]);await oldResult;assert.doesNotMatch(text(),/语境翻译加载中/,'stale injection result cannot affect another document');
run("clearCardWork();receiveCard({word:'一',paragraphId:'one',sentenceEn:'One'});receiveCard({word:'二',paragraphId:'two',sentenceEn:'Two'});selectCard(queue[0]);receiveCard({word:'二',paragraphId:'two',sentenceEn:'Two updated'})");
assert.equal(run('active.word'),'一','background update does not steal selected history');
run('clearCardWork()');await advance(8000);assert.equal(run('active.word'),'一');
console.log('PASS shared retry: double click deduplication, page→card loading, failure, completion, stale injection guard and history refresh');

const retryFunction=run('pageRetryState').toString();let pageClicks=0;
function root(translation){
 const button={disabled:false,click(){pageClicks++;this.disabled=true}};
 const selectors={'.translation':{textContent:translation},'button.retry':button,'.status':{textContent:' · 部分未译'},'.partial':{}};
 return {button,querySelector:selector=>selectors[selector],querySelectorAll:()=>[]};
}
const firstRoot=root('Same sentence.'),secondRoot=root('Same sentence.');
const pageTokens=[{dataset:{paragraphId:'one'}},{dataset:{paragraphId:'two'}}];
const parent={querySelectorAll:selector=>selector==='[data-zhext-owned]'?[{shadowRoot:firstRoot},{shadowRoot:secondRoot}]:pageTokens};
pageTokens.forEach(token=>token.parentElement=parent);
const pageDocument={querySelectorAll:()=>pageTokens,querySelector:()=>null};
const bridge=vm.runInNewContext('('+retryFunction+')',{document:pageDocument});
assert.equal(bridge('two','Same sentence.',true).busy,true);
assert.equal(firstRoot.button.disabled,false,'split paragraphs with identical English retry the correct part');assert.equal(secondRoot.button.disabled,true);
bridge('two','Same sentence.',true);assert.equal(pageClicks,1,'page disabled state prevents duplicate requests');
assert.equal(bridge('missing','Same sentence.',true),null);assert.equal(pageClicks,1,'unknown paragraph never retries another paragraph');
console.log('PASS actual injected bridge: split paragraph selection, duplicate page click guard, missing target');

// Pending click with waitingAlign:true (even with empty alignNote/sentenceEn) shows waiting, upgrades at 8s, and clears on ready update.
run("clearCardWork();latest={docId:'doc',paragraphs:{}};receiveCard({word:'茶',tokenId:'0',paragraphId:'pend',sentenceEn:'',alignNote:'',waitingAlign:true,lexicon:{pinyin:'chá',gloss:'tea'}})");
assert.match(text(),/语境翻译加载中…/);
assert.equal(find('context-skeleton').attributes['aria-hidden'],'true');
await advance(8000);
assert.match(text(),/还没好，再等一下/);
run("receiveCard({word:'茶',tokenId:'0',paragraphId:'pend',sentenceEn:'Tea is a drink.',alignNote:'',waitingAlign:false,highlightEn:'Tea',highlightSpan:[0,3],lexicon:{pinyin:'chá',gloss:'tea'}})");
assert.equal(find('sentence-en-hit').textContent,'Tea');
assert.doesNotMatch(text(),/语境翻译加载中|还没好/);
console.log('PASS sidepanel waitingAlign:true pending -> 8s delayed -> ready clears waiting');

// A: stale pageResult.busy + paragraph align_failed → failed UI (not 还没好)
run("clearCardWork();latest={docId:'doc',paragraphs:{p1:{status:'align_failed',error:{code:'align_failed'},translation:'Tea is a drink.'}}};receiveCard({word:'茶',tokenId:'0',paragraphId:'p1',sentenceEn:'还没好',alignNote:'还没好',waitingAlign:true,lexicon:{pinyin:'chá',gloss:'tea'}})");
run("(()=>{const s=cardWaits.get(cardKey(active))||{};s.pageResult={busy:true,failed:false,translation:''};s.retrying=true;cardWaits.set(cardKey(active),s);renderCards();})()");
assert.match(text(),/翻译失败/);
assert.doesNotMatch(text(),/还没好/);
assert.match(text(),/重试/);
console.log('PASS A fail wins over stale page busy/waiting');

// B: refresh with terminal error paragraph keeps the open card and shows 翻译失败
run("clearCardWork();latest={docId:'doc',paragraphs:{p1:{status:'error',error:{code:'timeout',message:'翻译请求超时，正在自动重试'},translation:''}},lastWord:{word:'茶',tokenId:'0',paragraphId:'p1',sentenceEn:'还没好',alignNote:'还没好',waitingAlign:true,lexicon:{pinyin:'chá',gloss:'tea'}}};active=null;queue=[];");
run("(()=>{const lw=latest.lastWord,para=latest.paragraphs[lw.paragraphId];if((lw.waitingAlign||lw.alignNote==='还没好')&&para&&['error','offline','align_failed'].includes(para.status)){lw.waitingAlign=false;lw.alignNote='翻译失败';lw.sentenceEn='翻译失败';}receiveCard(lw);})()");
assert.match(text(),/茶/);
assert.match(text(),/翻译失败/);
assert.doesNotMatch(text(),/还没好/);
console.log('PASS B timeout/error keeps card with 翻译失败');

// C: after 还没好, late PANEL_WORD success fills EN without re-click
run("clearCardWork();latest={docId:'doc',paragraphs:{}};receiveCard({word:'茶',tokenId:'0',paragraphId:'late',sentenceEn:'还没好',alignNote:'还没好',waitingAlign:true,lexicon:{pinyin:'chá',gloss:'tea'}})");
run("(()=>{const s=cardWaits.get(cardKey(active))||{};s.since=Date.now()-9000;cardWaits.set(cardKey(active),s);renderCards();})()");
assert.match(text(),/还没好，再等一下/);
run("receiveCard({word:'茶',tokenId:'0',paragraphId:'late',sentenceEn:'Tea is a drink.',alignNote:'',waitingAlign:false,highlightEn:'Tea',highlightSpan:[0,3],lexicon:{pinyin:'chá',gloss:'tea'}})");
assert.equal(find('sentence-en-hit').textContent,'Tea');
assert.match(text(),/Tea\s+is a drink/);
assert.doesNotMatch(text(),/还没好|语境翻译加载中/);
console.log('PASS C late success after 还没好 fills EN');

// Load full side_panel lifecycle helpers (resetPage, available, refresh, showOverview) for open-card identity tests.
let panelStateReply = { ok: true, doc: null, states: {} };
context.chrome.runtime.sendMessage = async (msg) => {
  if (msg?.type === 'GET_PANEL_STATE') return JSON.parse(JSON.stringify(panelStateReply));
  return { ok: true };
};
context.chrome.runtime.openOptionsPage = () => {};
context.chrome.runtime.onMessage = { addListener() {} };
context.chrome.storage = {
  local: { get: async () => ({ 'v5.ballDisabled': false, 'v5.ballHiddenSites': [] }), set: async () => {} },
  onChanged: { addListener() {} },
};
context.chrome.tabs = {
  query: async () => [{ id: 1, url: 'https://zh.wikipedia.org/zh-tw/%E8%8C%B6', status: 'complete' }],
  onActivated: { addListener() {} },
  onUpdated: { addListener() {} },
};
vm.runInContext(
  source.slice(source.indexOf('function resetPage('), source.indexOf("$('#overview-toggle')")),
  context
);

const failures = [];
async function runCase(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}: ${err.message}`);
    failures.push({ name, err });
  }
}

// 1. resegment-keeps-open-card
await runCase('resegment-keeps-open-card', async () => {
  run("clearCardWork();tabUrl='https://zh.wikipedia.org/zh-tw/%E8%8C%B6';loading=false;onOverview=false;panelView='cards';$('#overview').hidden=true;latest={docId:'doc-1',paragraphs:{p2:{paragraph:'茶是世界上最廣泛飲用的飲品之一。',status:'pending',translation:''}}};active=null;queue=[];");
  // Open card on early coarse token identity (e.g. Intl.Segmenter '世界上' at char offset 2, tokenId '2')
  run("receiveCard({docId:'doc-1',word:'世界上',tokenId:'2',start:2,s:2,e:5,early:true,paragraphId:'p2',sentenceZh:'茶是世界上最廣泛飲用的飲品之一。',sentenceEn:'还没好',alignNote:'还没好',waitingAlign:true,lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  await advance(5000);
  // Deliver re-segmented update for the same click intent (same paragraphId + same char offset 2, refined word '世界', new tokenId '5')
  run("receiveCard({docId:'doc-1',word:'世界',tokenId:'5',start:2,s:2,e:4,paragraphId:'p2',sentenceZh:'茶是世界上最廣泛飲用的飲品之一。',sentenceEn:'还没好',alignNote:'还没好',waitingAlign:true,lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  await advance(3000);
  assert.equal(select('#cards-layer').hidden, false, 'resegment-keeps-open-card: cards-layer must stay visible');
  assert.equal(select('#overview').hidden, true, 'resegment-keeps-open-card: overview must stay hidden');
  assert.equal(run('active?.word'), '世界', 'resegment-keeps-open-card: active card shows refined word 世界');
  assert.equal(run('queue.length'), 1, 'resegment-keeps-open-card: same click re-segmented must not create duplicate history entry');
  assert.equal(select('#compact-cards').children.length, 0, 'resegment-keeps-open-card: must not render bogus ‹ 上一个 button for same click');
  assert.match(text(), /还没好，再等一下/, 'resegment-keeps-open-card: 8s wait timer must survive re-segmentation key update');
});

// 2. translate-arrival-keeps-open-card
await runCase('translate-arrival-keeps-open-card', async () => {
  // Side panel had prior docId before reload; user clicks early word on new doc while loading/translating, then PAGE_UPDATED refresh arrives when translation finishes.
  run("clearCardWork();tabUrl='https://zh.wikipedia.org/zh-tw/%E8%8C%B6';loading=false;onOverview=false;panelView='cards';latest={docId:'doc-prev',paragraphs:{}};active=null;queue=[];");
  run("receiveCard({docId:'doc-curr',word:'世界',tokenId:'2',start:2,s:2,e:4,paragraphId:'p2',sentenceZh:'茶是世界上最廣泛飲用的飲品之一。',sentenceEn:'还没好',alignNote:'还没好',waitingAlign:true,lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  panelStateReply = {
    ok: true,
    doc: {
      docId: 'doc-curr',
      paragraphs: {
        p1: { status: 'translated', translation: 'Tea is made from the leaves of Camellia sinensis.', tokens: [{ w: '茶', i: 0 }] },
        p2: { status: 'translated', translation: 'Tea is the most widely consumed drink in the world.', alignmentReady: false, tokens: [{ w: '世界', i: 5, s: 2, e: 4 }] },
      },
    },
    states: {},
  };
  await run('refresh()');
  assert.ok(run('Boolean(active)'), 'translate-arrival-keeps-open-card: active must not become null when translation arrives');
  assert.equal(run('active?.word'), '世界', 'translate-arrival-keeps-open-card: open word card 世界 stays active');
  assert.equal(select('#cards-layer').hidden, false, 'translate-arrival-keeps-open-card: cards-layer stays visible');
  assert.equal(select('#overview').hidden, true, 'translate-arrival-keeps-open-card: overview stays hidden');
  assert.match(text(), /世界/, 'translate-arrival-keeps-open-card: DOM keeps word card 世界');
});

// 3. timeout-keeps-failed-card
await runCase('timeout-keeps-failed-card', async () => {
  run("clearCardWork();tabUrl='https://zh.wikipedia.org/zh-tw/%E8%8C%B6';loading=false;onOverview=false;panelView='cards';latest={docId:'doc-prev',paragraphs:{}};active=null;queue=[];");
  run("receiveCard({docId:'doc-curr',word:'世界',tokenId:'2',start:2,s:2,e:4,paragraphId:'p2',sentenceZh:'茶是世界上最廣泛飲用的飲品之一。',sentenceEn:'还没好',alignNote:'还没好',waitingAlign:true,lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  panelStateReply = {
    ok: true,
    doc: {
      docId: 'doc-curr',
      paragraphs: {
        p2: { status: 'error', error: { code: 'timeout', message: '翻译请求超时，正在自动重试' }, translation: '' },
      },
    },
    states: {},
  };
  await run('refresh()');
  assert.ok(run('Boolean(active)'), 'timeout-keeps-failed-card: active card must not be dropped to overview on timeout');
  assert.equal(select('#cards-layer').hidden, false, 'timeout-keeps-failed-card: cards-layer stays visible on timeout');
  assert.equal(select('#overview').hidden, true, 'timeout-keeps-failed-card: overview stays hidden on timeout');
  assert.match(text(), /世界/, 'timeout-keeps-failed-card: DOM still shows headword 世界');
  assert.match(text(), /翻译失败/, 'timeout-keeps-failed-card: DOM shows 翻译失败');
  assert.match(text(), /重试/, 'timeout-keeps-failed-card: DOM shows 重试');
  assert.doesNotMatch(text(), /语境翻译加载中|还没好/, 'timeout-keeps-failed-card: waiting copy cleared on timeout');
});

// 4. retry-success-clears-stale-en
await runCase('retry-success-clears-stale-en', async () => {
  run("clearCardWork();tabUrl='https://zh.wikipedia.org/zh-tw/%E8%8C%B6';loading=false;onOverview=false;panelView='cards';latest={docId:'doc-curr',paragraphs:{p2:{status:'align_failed',error:{code:'align_failed'},translation:'STALE OLD ENGLISH LINE'}}};active=null;queue=[];");
  run("receiveCard({docId:'doc-curr',word:'世界',tokenId:'5',start:2,paragraphId:'p2',sentenceEn:'STALE OLD ENGLISH LINE',alignNote:'翻译失败',waitingAlign:false,lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  assert.match(text(), /翻译失败/, 'precondition: card is in failed state');
  // Retry succeeds and sends PANEL_WORD / receiveCard with fresh English before latest.paragraphs.p2 is refreshed
  run("receiveCard({docId:'doc-curr',word:'世界',tokenId:'5',start:2,paragraphId:'p2',sentenceEn:'Tea is the second most popular drink in the world.',alignNote:'',waitingAlign:false,partial:false,highlightEn:'world',highlightSpan:[44,49],lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  assert.equal(run('contextState(active)'), 'ready', 'retry-success-clears-stale-en: phase must leave failed/waiting and become ready');
  assert.doesNotMatch(text(), /STALE OLD ENGLISH LINE/, 'retry-success-clears-stale-en: must not render stale paragraph.translation');
  assert.match(text(), /Tea is the second most popular drink in the\s+world\./, 'retry-success-clears-stale-en: must render fresh English sentence');
  assert.equal(find('sentence-en-hit')?.textContent, 'world', 'retry-success-clears-stale-en: must render highlight on fresh English');
  assert.doesNotMatch(text(), /翻译失败|重试|语境翻译加载中|还没好/, 'retry-success-clears-stale-en: must clear failed/waiting chrome');
});

// 5. retry-after-fail-restarts-waiting-then-done
await runCase('retry-after-fail-restarts-waiting-then-done', async () => {
  const FRESH = 'Tea is one of the most widely consumed drinks in the world.';
  run("clearCardWork();tabUrl='https://zh.wikipedia.org/zh-tw/%E8%8C%B6';loading=false;onOverview=false;panelView='cards';latest={docId:'doc-rf',paragraphs:{p2:{status:'align_failed',error:{code:'align_failed'},translation:'STALE OLD ENGLISH LINE'}}};active=null;queue=[];");
  run("receiveCard({docId:'doc-rf',word:'世界',tokenId:'2',start:2,paragraphId:'p2',sentenceEn:'STALE OLD ENGLISH LINE',alignNote:'翻译失败',waitingAlign:false,lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  assert.match(text(), /翻译失败/, 'precondition: card is in failed state');
  run("(()=>{const s=cardWaits.get(cardKey(active))||{};s.since=Date.now()-30000;cardWaits.set(cardKey(active),s);})()");
  // User clicked 重试: background re-enters waiting (paragraph translated, align pending) and pushes 还没好.
  run("latest.paragraphs.p2={status:'translated',translation:'STALE OLD ENGLISH LINE',alignmentReady:false}");
  run("receiveCard({docId:'doc-rf',word:'世界',tokenId:'2',start:2,paragraphId:'p2',sentenceEn:'STALE OLD ENGLISH LINE',alignNote:'还没好',waitingAlign:true,lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  assert.equal(run('contextState(active)'), 'waiting', 'retry-after-fail-restarts-waiting-then-done: retry enters waiting');
  assert.doesNotMatch(text(), /还没好，再等一下/, 'retry-after-fail-restarts-waiting-then-done: stale cardWaits.since must not jump straight to delayed copy');
  assert.match(text(), /语境翻译加载中…/, 'retry-after-fail-restarts-waiting-then-done: 8s timer restarts at 0 → loading copy first');
  assert.ok(find('context-skeleton'), 'retry-after-fail-restarts-waiting-then-done: skeleton shown first');
  assert.doesNotMatch(text(), /翻译失败/, 'retry-after-fail-restarts-waiting-then-done: failed chrome cleared while waiting');
  run("latest.paragraphs.p2={status:'ok',alignmentReady:true,translation:" + JSON.stringify(FRESH) + "}");
  run("receiveCard({docId:'doc-rf',word:'世界',tokenId:'2',start:2,paragraphId:'p2',sentenceEn:" + JSON.stringify(FRESH) + ",alignNote:'',waitingAlign:false,partial:false,highlightEn:'world',lexicon:{pinyin:'shì jiè',gloss:'world'}})");
  assert.equal(run('contextState(active)'), 'ready', 'retry-after-fail-restarts-waiting-then-done: done → ready');
  assert.doesNotMatch(text(), /翻译失败|还没好|语境翻译加载中|STALE OLD ENGLISH LINE/, 'retry-after-fail-restarts-waiting-then-done: no failed/waiting/stale copy');
  assert.match(text(), /Tea is one of the most widely consumed drinks in the/, 'retry-after-fail-restarts-waiting-then-done: fresh English shown');
});

if (failures.length) {
  throw new assert.AssertionError({
    message: `${failures.length} open-card case(s) failed: ${failures.map((f) => f.name).join(', ')}`,
  });
}

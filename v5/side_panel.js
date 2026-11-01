const q=new URLSearchParams(location.search),tabId0=Number(q.get('tabId'));let tabId=tabId0,tabUrl='',loading=false,generation=0,followVersion=0,latest=null,queue=[],active=null,states={},onOverview=false;const aiStates=new Map();const aiKey=item=>JSON.stringify([latest?.docId,item.paragraphId,item.word,item.lexicon?.pinyin,item.sentenceZh,item.sentenceEn]);
let offlineExamplesCache=null,zhTagsCache=null;
const cardWaits=new Map();let cardTimer=null,retryTimer=null,cardEpoch=0,lastReceivedKey='';
const cardDocId=item=>item?.docId||latest?.docId||'';
const cardStart=item=>item?.start??item?.s;
const cardKey=item=>JSON.stringify([tabId,cardDocId(item),item?.paragraphId,cardStart(item)!=null?Number(cardStart(item)):`${item?.tokenId??''}:${item?.word??''}`]);
const cardResolved=item=>item?.waitingAlign===false&&item.alignNote!=='对齐失败'&&item.alignNote!=='翻译失败'&&item.alignNote!=='还没好'&&Boolean(item.sentenceEn)&&!['还没好','对齐失败','翻译失败','待确认','今天的 AI 额度用完了，明早 8 点恢复'].includes(item.sentenceEn);
function clearCardWork(){globalThis.clearTimeout?.(cardTimer);globalThis.clearTimeout?.(retryTimer);cardTimer=null;retryTimer=null;cardEpoch++;cardWaits.clear();lastReceivedKey='';}
function selectCard(item){active=item;queue=[...queue.filter(record=>cardKey(record)!==cardKey(item)),item].slice(-2);renderCards();}
function receiveCard(item){if(!item.docId&&(active?.paragraphId===item.paragraphId&&active?.docId||latest?.docId))item.docId=active?.paragraphId===item.paragraphId&&active?.docId||latest?.docId;if(cardStart(item)==null){const match=[active,...queue].find(r=>r&&r.paragraphId===item.paragraphId&&cardDocId(r)===cardDocId(item)&&cardStart(r)!=null&&(String(r.tokenId)===String(item.tokenId)||r.word===item.word));if(match)item.start=Number(cardStart(match));}else if(active&&cardStart(active)==null&&active.paragraphId===item.paragraphId&&cardDocId(active)===cardDocId(item)&&(String(active.tokenId)===String(item.tokenId)||active.word?.includes(item.word)||item.word?.includes(active.word))){const oldKey=cardKey(active);active.start=Number(cardStart(item));const nextKey=cardKey(active);if(oldKey!==nextKey){if(cardWaits.has(oldKey)){cardWaits.set(nextKey,cardWaits.get(oldKey));cardWaits.delete(oldKey);}if(lastReceivedKey===oldKey)lastReceivedKey=nextKey;}}const identity=cardKey(item),select=identity!==lastReceivedKey;lastReceivedKey=identity;const state=cardWaits.get(identity);const wasWaiting=Boolean(active&&cardKey(active)===identity&&contextState(active)==='waiting');const nowWaiting=Boolean(item.waitingAlign||item.alignNote==='还没好');const nowFailed=item.alignNote==='翻译失败'||item.alignNote==='对齐失败';if(state){delete state.pageResult;state.retrying=false;state.userRetrying=false;if(nowFailed||(nowWaiting&&!wasWaiting))delete state.since;}queue=queue.map(record=>cardKey(record)===identity?item:record);if(select||!active||cardKey(active)===identity)selectCard(item);}
function contextState(item){
 const paragraph=latest?.paragraphs?.[item.paragraphId];
 if(item.dailyCap||latest?.dailyCap||['daily_cap','quota_exhausted'].includes(paragraph?.error?.code))return 'quota';
 const state=cardWaits.get(cardKey(item)),page=state?.pageResult,resolved=cardResolved(item);
 if(page?.failed)return 'failed';
 if(item.alignNote==='对齐失败'||item.alignNote==='翻译失败'||item.sentenceEn==='对齐失败'||item.sentenceEn==='翻译失败'||(!resolved&&(['error','offline','align_failed'].includes(paragraph?.status)||paragraph?.error?.code==='align_failed'))){
  if(state&&!state.userRetrying){state.retrying=false;if(state.pageResult)state.pageResult.busy=false;}
  if(!state?.userRetrying)return 'failed';
 }
 if(page)return page.busy?'waiting':page.partial?'partial':'ready';
 if(item.waitingAlign||item.alignNote==='还没好'||item.sentenceEn==='还没好'||(!resolved&&paragraph?.status==='waiting'))return 'waiting';
 if(item.partial||item.alignNote==='部分未译')return 'partial';
 return 'ready';
}
function pageRetryState(paragraphId,sentenceEn,activate){
 const token=[...document.querySelectorAll('.zhext-v5-token')].find(node=>node.dataset.paragraphId===paragraphId);
 if(!token)return null;
 let parent=token.parentElement,hosts=[];
 while(parent){hosts=[...parent.querySelectorAll('[data-zhext-owned]')].filter(host=>host.shadowRoot&&host.id!=='zhext-proxy-issue');if(hosts.length)break;parent=parent.parentElement;}
 const roots=[];
 function collect(root){if(root.querySelector('.translation'))roots.push(root);for(const child of root.querySelectorAll('*'))if(child.shadowRoot)collect(child.shadowRoot);}
 for(const host of hosts)collect(host.shadowRoot);
 if(!roots.length)return null;
 let root=roots.length===1?roots[0]:null;
 if(!root){const paragraphIds=[...new Set([...parent.querySelectorAll('.zhext-v5-token')].map(node=>node.dataset.paragraphId))];if(paragraphIds.length===roots.length)root=roots[paragraphIds.indexOf(paragraphId)];}
 if(!root){const matches=roots.filter(candidate=>candidate.querySelector('.translation')?.textContent===sentenceEn);if(matches.length===1)root=matches[0];}
 if(!root)return null;
 const noteBefore=root.querySelector('.status')?.textContent||'';
 const button=root.querySelector('button.retry')||(/无法连接|暂不可用/.test(noteBefore)?document.querySelector('#zhext-proxy-issue')?.shadowRoot?.querySelector('[data-a="retry"]'):null);
 if(activate&&button&&!button.disabled)button.click();
 const note=root.querySelector('.status')?.textContent||'';
 const quota=/额度用完了|明早 8 点恢复|08:00 重置/.test(note);
 return {busy:Boolean(button?.disabled)&&!quota,partial:Boolean(root.querySelector('.partial')),failed:/对齐失败|翻译失败|无法连接|暂不可用|上游|请求较多/.test(note),translation:root.querySelector('.translation')?.textContent||'',available:Boolean(button)&&!quota};
}
async function syncRetry(item,activate=false){
 if(!chrome.scripting?.executeScript)return;
 const identity=cardKey(item),epoch=cardEpoch;
 const state=cardWaits.get(identity)||{};cardWaits.set(identity,state);const requestVersion=(state.requestVersion||0)+1;state.requestVersion=requestVersion;
 try{
  const results=await chrome.scripting.executeScript({target:{tabId},func:pageRetryState,args:[item.paragraphId,item.sentenceEn||'',activate]});
  if(epoch!==cardEpoch||!active||cardKey(active)!==identity||cardWaits.get(identity)?.requestVersion!==requestVersion)return;
  const result=results[0]?.result;if(!result)return;
  const previous=cardWaits.get(identity)||{};
  const oldPhase=contextState(active),oldEnglish=previous.pageResult?.translation||active.sentenceEn;
  if(result.busy&&!previous.retrying)previous.since=Date.now();
  if(activate&&result.busy)previous.userRetrying=true;else if(!result.busy)previous.userRetrying=false;
  previous.retrying=result.busy;previous.pageResult=result;cardWaits.set(identity,previous);
  if(oldPhase!==contextState(active)||oldEnglish!==result.translation)renderCards();
 }catch{}
}
function watchRetry(item){
 if(!chrome.scripting?.executeScript||onOverview)return;
 const identity=cardKey(item),epoch=cardEpoch;
 retryTimer=globalThis.setTimeout?.(async()=>{
  retryTimer=null;await syncRetry(item);
  if(epoch===cardEpoch&&active&&cardKey(active)===identity&&!retryTimer&&['partial','failed','waiting'].includes(contextState(active)))watchRetry(active);
 },500);
}
function renderContext(card,item){
 globalThis.clearTimeout?.(cardTimer);globalThis.clearTimeout?.(retryTimer);
 const identity=cardKey(item),state=cardWaits.get(identity)||{};cardWaits.set(identity,state);
 let phase=contextState(item);if(state.retrying&&phase!=='failed'&&phase!=='quota')phase='waiting';
 const context=document.createElement('section');context.className='word-context';card.append(context);
 const announce=text=>{const live=$('#card-announcement');if(live&&live.textContent!==text)live.textContent=text;};
 if(phase==='waiting'){
  if(state.since===undefined)state.since=Date.now();
  const delayed=Date.now()-state.since>=8000;
  if(!delayed){const skeleton=document.createElement('div');skeleton.className='context-skeleton';skeleton.setAttribute('aria-hidden','true');skeleton.append(document.createElement('span'),document.createElement('span'));context.append(skeleton);}
  const status=document.createElement('div');status.className=delayed?'context-status context-delayed':'context-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.setAttribute('aria-atomic','true');
  const label=document.createElement('span');label.textContent=delayed?'还没好，再等一下':'语境翻译加载中…';status.append(label);
  const progress=document.createElement('div');progress.className='context-progress';progress.setAttribute('aria-hidden','true');progress.append(document.createElement('span'));status.append(progress);context.append(status);announce(label.textContent);
  if(!delayed)cardTimer=globalThis.setTimeout?.(()=>{if(active&&cardKey(active)===identity&&!onOverview)renderCards();},Math.max(0,8000-(Date.now()-state.since)));
 }else{
  delete state.since;
  const pendingSpecial=['还没好','对齐失败','翻译失败','待确认','今天的 AI 额度用完了，明早 8 点恢复'];
  const paragraph=latest?.paragraphs?.[item.paragraphId];
  const itemEn=item.sentenceEn&&!pendingSpecial.includes(item.sentenceEn)?item.sentenceEn:'';
  const english=state.pageResult?.translation||((phase==='ready'||phase==='partial')?(itemEn||paragraph?.translation):(paragraph?.translation||item.sentenceEn));
  if(english&&!pendingSpecial.includes(english)){
   const sentence=document.createElement('p');sentence.className='sentence-en';const hit=phase==='ready'?String(item.highlightEn||''):'';const span=item.highlightSpan;let start=-1,end=-1;
   if(hit&&Array.isArray(span)&&span.length===2&&english.slice(span[0],span[1]).toLowerCase()===hit.toLowerCase()){start=span[0];end=span[1];}
   else if(hit){start=english.toLowerCase().indexOf(hit.toLowerCase());end=start+hit.length;}
   if(start>=0){sentence.textContent=english;const mark=document.createElement('mark');mark.className='sentence-en-hit';mark.textContent=english.slice(start,end);sentence.replaceChildren(document.createTextNode(english.slice(0,start)),mark,document.createTextNode(english.slice(end)));}else sentence.textContent=english;
   context.append(sentence);
  }
  if(phase==='partial'||phase==='failed'){
   const note=document.createElement('div');note.className='context-notice';note.setAttribute('role','status');note.setAttribute('aria-live','polite');note.setAttribute('aria-atomic','true');
   const icon=document.createElement('span');icon.className='context-info';icon.textContent='i';icon.setAttribute('aria-hidden','true');
   const label=document.createElement('span');label.textContent=phase==='partial'?'部分未译':'翻译失败';
   const retry=document.createElement('button');retry.type='button';retry.className='context-retry';retry.textContent='重试';retry.addEventListener('click',async()=>{if(retry.disabled)return;retry.disabled=true;await syncRetry(item,true);retry.disabled=false;});note.append(icon,label,retry);context.append(note);announce(label.textContent);
  }else if(phase==='quota'){const note=document.createElement('p');note.className='align-note';note.textContent='今天的 AI 额度用完了，明早 8 点恢复';context.append(note);announce(note.textContent);}
  else announce('');
 }
 if(phase==='partial'||phase==='failed'||state.retrying)watchRetry(item);
}
async function loadOfflineExamples(){if(!offlineExamplesCache)offlineExamplesCache=await fetch(chrome.runtime.getURL('data/offline-examples.json')).then(r=>r.json()).catch(()=>({}));return offlineExamplesCache;}
async function loadZhTags(){if(!zhTagsCache)zhTagsCache=await fetch(chrome.runtime.getURL('data/zh-tags.json')).then(r=>r.json()).catch(()=>({}));return zhTagsCache;}
function tatoebaAttr(s){const id=s?.id,by=s?.by||'unknown';const label=`Tatoeba #${id} · @${by}`;const url=id?`https://tatoeba.org/sentences/show/${id}`:'https://tatoeba.org/';return {label,url};}
const $=s=>document.querySelector(s);const keyFor=x=>`${x.word}|${x.pinyin||''}`;const send=message=>chrome.runtime.sendMessage(message).catch(()=>{});
/** Scroll the EN highlight into view inside #card-scroll (design-v5: mark + card-scroll overflow). */
function scrollHighlightIntoView(mark){if(!mark||typeof mark.scrollIntoView!=='function')return;mark.scrollIntoView({block:'nearest',inline:'nearest'});}
globalThis.scrollHighlightIntoView=scrollHighlightIntoView;

function status(text,offline=false){$('#page-status').textContent=text;$('#page-status').dataset.state=offline?'offline':''}
function renderOverview(){const rows=latest?.paragraphs||{};const ps=Object.values(rows),tokens=ps.flatMap(p=>p.tokens||[]).filter(t=>/\p{Script=Han}/u.test(t.w));const unique=new Set(tokens.map(t=>t.w));$('#overview-metrics').textContent=`已处理 ${ps.length} 段 · ${tokens.length} 个词次 · ${unique.size} 个去重词`;
 const covered=tokens.filter(t=>{const entry=ps.find(p=>p.lexicon?.[t.w])?.lexicon?.[t.w];return entry?.hsk>0&&entry.hsk<=4}).length;$('#coverage-line').textContent=`HSK 4 词汇覆盖估算约 ${tokens.length?Math.round(covered/tokens.length*100):0}%`;
 $('#coverage-note').textContent=`基于当前页 ${tokens.length} 个已处理词次（不含标点），${covered} 个词条标为 HSK 1–4；只统计可见且处理完成的段落。`;}
function renderWordCards(){
 if(onOverview)return;
 const compact=$('#compact-cards'),large=$('#large-card-host');compact.replaceChildren();large.replaceChildren();
 const rec=queue.filter(record=>cardKey(record)!==cardKey(active)).at(-1);
 if(rec){const row=document.createElement('li');const button=document.createElement('button');button.type='button';button.className='previous-card';const prevPy=rec.lexicon?.pinyin||rec.pinyin||'';button.textContent=prevPy?`‹ 上一个：${rec.word} ${prevPy}`:`‹ 上一个：${rec.word}`;button.title=button.textContent;button.addEventListener('click',()=>selectCard(rec));row.append(button);compact.append(row);}
 if(!active){$('#cards-layer').hidden=true;return;}
 $('#cards-layer').hidden=false;const item=active,entry=item.lexicon||{},card=document.createElement('article');card.className='large-card word-card';card.dataset.key=keyFor({word:item.word,pinyin:entry.pinyin});card.dataset.wordState=states[card.dataset.key]?.state||'';
 const head=document.createElement('header');head.className='large-card-header';const title=document.createElement('h2');title.className='word-name';title.textContent=item.word;const pinyin=document.createElement('span');pinyin.className='word-pinyin';pinyin.textContent=entry.pinyin||'拼音待确认';head.append(title,pinyin);card.append(head);
 const hsk=document.createElement('p');hsk.className='word-hsk';hsk.textContent=entry.hsk>0?`HSK ${entry.hsk}`:'HSK 未收录';card.append(hsk);
 const gloss=document.createElement('p');gloss.className='word-gloss';const tagHost=document.createElement('span');tagHost.className='word-tags';const definition=document.createElement('span');definition.textContent=entry.gloss||'释义待确认';gloss.append(tagHost,definition);card.append(gloss);
 if(entry.measure){const measure=document.createElement('p');measure.textContent=entry.measure;card.append(measure);}
 const quotaMsg='今天的 AI 额度用完了，明早 8 点恢复';const itemQuota=Boolean(item.dailyCap||item.sentenceEn===quotaMsg||latest?.dailyCap);
 renderContext(card,item);
 const exHost=document.createElement('section');exHost.className='offline-examples';card.append(exHost);
 const exampleHeader=document.createElement('header');exampleHeader.className='offline-example-header';const heading=document.createElement('h3');heading.textContent='离线例句';exampleHeader.append(heading);
 if(item.localAlignLabel){const label=document.createElement('span');label.className='local-align-label';label.textContent=item.localAlignLabel;exampleHeader.append(label);}exHost.append(exampleHeader);
 void (async()=>{
  const tags=await loadZhTags();for(const tag of tags[item.word]||tags[entry.word]||[]){const badge=document.createElement('span');badge.className='tag-badge tag-ref';badge.textContent=tag+' · 参考';badge.title='来自开放词典标签，未经人工核对';tagHost.append(badge);}
  const sentences=(await loadOfflineExamples())[item.word]||[];
  if(!sentences.length){const empty=document.createElement('p');empty.className='offline-examples-empty';empty.textContent='暂无离线例句';exHost.append(empty);return;}
  const attributions=document.createElement('footer');attributions.className='example-attributions';
  for(const sentence of sentences){const block=document.createElement('figure');block.className='offline-example';const chinese=document.createElement('p');chinese.className='example-zh';chinese.textContent=sentence.text;const english=document.createElement('p');english.className='example-en';english.textContent=sentence.en||'';block.append(chinese,english);exHost.append(block);const {label,url}=tatoebaAttr(sentence);const link=document.createElement('a');link.className='tatoeba-attr';link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=label;link.title=label;attributions.append(link);}
  exHost.append(attributions);
 })();
 const controls=document.createElement('div');controls.className='word-state-controls';for(const [state,label]of[['known','认识'],['learning','在学'],['ignored','忽略']]){const b=document.createElement('button');b.type='button';b.className='word-state-button';b.dataset.state=state;b.setAttribute('aria-pressed',String(states[keyFor({word:item.word,pinyin:entry.pinyin})]?.state===state));b.textContent=label;b.addEventListener('click',async()=>{const k=keyFor({word:item.word,pinyin:entry.pinyin});const current=states[k]?.state;await send({type:'WORD_STATE_SET',key:k,state:current===state?'new':state});});controls.append(b)}card.append(controls);
 const ai=document.createElement('section');ai.className='ai-box';const h=document.createElement('h3');h.textContent='本句 AI';ai.append(h);const text=document.createElement('p');text.className='ai-status';const requestKey=aiKey(item),aiState=aiStates.get(requestKey);text.setAttribute('aria-live','polite');text.textContent=itemQuota?quotaMsg:(aiState?.text||'选择一个问题，回答会标为“AI 生成·待审”。');ai.append(text);for(const [preset,label]of[['explain','解释'],['examples','例句'],['grammar','语法']]){const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=itemQuota||Boolean(aiState?.pending);b.title=itemQuota?quotaMsg:'';b.addEventListener('click',async()=>{if(itemQuota||aiStates.get(requestKey)?.pending)return;const result={pending:true,text:'正在请求…'};aiStates.set(requestKey,result);renderCards();try{const response=await send({type:'AI_REQUEST',payload:{preset,word:item.word,pinyin:entry.pinyin||'',sentenceZh:item.sentenceZh||'',sentenceEn:contextState(item)==='waiting'||contextState(item)==='failed'?'':item.sentenceEn||'',group:item.group||null,pageTitle:(item.pageTitle||'').slice(0,200),lang:'en'}});result.text=response?.ok&&response.data?.text?`${response.data.text} · AI 生成·待审`:response?.error?.message||'AI 请求失败，请稍后重试';}catch{result.text='连接失败，请稍后重试';}finally{result.pending=false;if(active&&aiKey(active)===requestKey)renderCards();}});ai.append(b)}card.append(ai);large.append(card);const hitMark=typeof card.querySelector==='function'?card.querySelector('.sentence-en-hit'):null;if(hitMark)scrollHighlightIntoView(hitMark);}
let panelView=['wordbook','ai','settings'].includes(q.get('view'))?q.get('view'):'cards';
function renderCards(){renderWordCards();syncPanelView();}
function syncPanelView(){
 const views=$('#entry-views');
 if(!views?.querySelectorAll)return;
 for(const button of views.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.panelView===panelView));
 $('#entry-wordbook').hidden=panelView!=='wordbook';$('#entry-settings').hidden=panelView!=='settings';$('#entry-ai-empty').hidden=panelView!=='ai'||Boolean(active);
 if(panelView==='wordbook'||panelView==='settings'||panelView==='ai'&&!active){$('#overview').hidden=true;$('#cards-layer').hidden=true;}
 if(panelView==='ai'&&active){$('#overview').hidden=true;$('#cards-layer').hidden=false;const ai=$('.ai-box');ai?.scrollIntoView?.({block:'nearest'});}
 if(panelView==='wordbook'){
  const list=$('#wordbook-list');list.replaceChildren();const labels={known:'认识',learning:'在学',ignored:'忽略'};
  for(const [key,value]of Object.entries(states)){if(!labels[value.state])continue;const row=document.createElement('li');const [word,pinyin]=key.split('|');row.textContent=`${word} ${pinyin||''} · ${labels[value.state]}`;list.append(row);}
  $('#wordbook-empty').hidden=list.children.length>0;
 }
}
async function renderBallSettings(){
 if(!$('#entry-settings'))return;
 try{const saved=await chrome.storage.local.get({'v5.ballDisabled':false,'v5.ballHiddenSites':[]});const list=$('#ball-hidden-sites');list.replaceChildren();$('#ball-hidden-empty').hidden=saved['v5.ballHiddenSites'].length>0;
  $('#ball-settings-status').textContent=saved['v5.ballDisabled']?'悬浮球已永久隐藏，可点击上方按钮恢复。':'';
  for(const host of saved['v5.ballHiddenSites']){const row=document.createElement('li'),label=document.createElement('span'),button=document.createElement('button');row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--line);padding:6px 0';label.textContent=host;button.type='button';button.className='text-button';button.textContent='删除';button.setAttribute('aria-label','删除 '+host);button.addEventListener('click',async()=>{try{const current=await chrome.storage.local.get({'v5.ballHiddenSites':[]});await chrome.storage.local.set({'v5.ballHiddenSites':current['v5.ballHiddenSites'].filter(site=>site!==host)});}catch{$('#ball-settings-status').textContent='删除失败，请重试';}});row.append(label,button);list.append(row);}
 }catch{$('#ball-settings-status').textContent='设置读取失败，请重试';}
}
$('#entry-views')?.addEventListener('click',event=>{const view=event.target.dataset.panelView;if(!view)return;panelView=view;onOverview=false;renderCards();if(view==='settings')void renderBallSettings();});
$('#restore-ball')?.addEventListener('click',async()=>{const reply=await send({type:'RESTORE_BALL',tabId});$('#ball-settings-status').textContent=reply?.ok?'本页悬浮球已恢复':'恢复失败，请在网页右键菜单中重试';});
void renderBallSettings();
function syncCardFromParagraph(item,para){if(!item||!para)return item;const start=cardStart(item);if(start!=null&&Array.isArray(para.tokens)&&para.tokens[0]?.s!=null&&!para.tokens.some(t=>String(t.i)===String(item.tokenId)&&t.w===item.word)){const hit=para.tokens.find(t=>t.s!=null&&Number(start)>=t.s&&Number(start)<t.e);if(hit){item.word=hit.w;item.tokenId=String(hit.i);item.s=hit.s;item.e=hit.e;if(para.lexicon?.[hit.w]?.pinyin)item.lexicon=para.lexicon[hit.w];}}const isFail=['error','offline','align_failed'].includes(para.status)||para.error?.code==='align_failed';if(isFail){const keep=String(para.translation||'').trim();item.waitingAlign=false;item.dailyCap=Boolean(para.error?.code==='daily_cap'||para.error?.code==='quota_exhausted'||latest?.dailyCap);item.alignNote=item.dailyCap?'':'翻译失败';item.sentenceEn=item.dailyCap?'今天的 AI 额度用完了，明早 8 点恢复':((keep&&keep!=='待确认'&&keep!=='还没好')?keep:'翻译失败');const st=cardWaits.get(cardKey(item));if(st&&!st.userRetrying){delete st.since;delete st.pageResult;st.retrying=false;}}else if(para.status==='translated'||para.status==='fallback'||para.status==='pending'||para.status==='waiting'||para.alignmentReady===false){const keep=String(para.translation||'').trim();if(item.waitingAlign||item.alignNote==='还没好'||item.sentenceEn==='还没好'){item.waitingAlign=true;item.alignNote='还没好';if(keep&&keep!=='待确认')item.sentenceEn=keep;}}return item;}
function resetPage(text,{keepCard=false}={}){generation++;latest=null;if(!keepCard){clearCardWork();active=null;queue=[];aiStates.clear();$('#overview').hidden=false;}else if(!onOverview&&$('#overview'))$('#overview').hidden=true;$('#overview-hint').textContent=text==='此页暂不可用'?'请打开一个中文网页。':'打开一个中文网页即可开始';status(text);renderOverview();renderCards()}
const available=()=>/^https?:\/\//i.test(tabUrl);
async function followActive(){generation++;const version=++followVersion;const [t]=await chrome.tabs.query({active:true,currentWindow:true}).catch(()=>[]);if(version!==followVersion)return;const nextId=t?.id||0,nextUrl=t?.url||'';const sameTabPage=nextId===tabId&&Boolean(tabUrl)&&(()=>{try{return new URL(nextUrl).href.split('#')[0]===new URL(tabUrl).href.split('#')[0]}catch{return nextUrl===tabUrl}})();tabId=nextId;tabUrl=nextUrl;loading=t?.status==='loading';resetPage(available()?'正在寻找本页中文段落…':'此页暂不可用',{keepCard:sameTabPage&&Boolean(active)&&available()});void refresh()}
async function refresh(){if(!available()||loading)return;const id=tabId,version=++generation;let r;try{r=await send({type:'GET_PANEL_STATE',tabId:id})}catch{if(version===generation&&id===tabId)status('等待本页');return}if(version!==generation||id!==tabId)return;if(!r?.ok){status('等待本页');return}const priorKey=active?cardKey(active):'';const keepActiveForDoc=Boolean(active&&r.doc&&(!active.docId||active.docId===r.doc.docId||r.doc.paragraphs?.[active.paragraphId]));if(latest?.docId&&latest.docId!==r.doc?.docId&&!keepActiveForDoc){clearCardWork();active=null;queue=[];aiStates.clear();renderCards()}latest=r.doc;states=r.states||{};if(active&&latest?.docId&&!active.docId)active.docId=latest.docId;if(priorKey&&active){const nextKey=cardKey(active);if(nextKey!==priorKey&&cardWaits.has(priorKey)){cardWaits.set(nextKey,cardWaits.get(priorKey));cardWaits.delete(priorKey);}if(lastReceivedKey===priorKey)lastReceivedKey=nextKey;}if(!latest){resetPage('打开一个中文网页即可开始',{keepCard:Boolean(active&&available())});return}const rows=latest.paragraphs||{};const p=Object.values(rows);const isQuota=x=>['daily_cap','quota_exhausted'].includes(x?.error?.code);const isAlignFail=x=>x?.status==='align_failed'||x?.error?.code==='align_failed';const QUOTA_MSG='今天的 AI 额度用完了，明早 8 点恢复';const bad=p.find(isQuota)||p.find(x=>x.status==='offline'||x.status==='error'||x.status==='align_failed')||p.find(x=>x.status==='waiting');const error=bad?.error;const quota=Boolean(latest.dailyCap)||isQuota(bad);const alignFailed=!quota&&isAlignFail(bad);const waiting=!quota&&bad?.status==='waiting'?`请求较多，排队中，约 ${error?.retryDelay||error?.retryAfter||60} 秒后自动重试`:'';const issue=quota?QUOTA_MSG:waiting||(bad?.status==='offline'?'翻译代理无法连接':alignFailed?'翻译失败':'翻译暂不可用');const showBad=quota||Boolean(bad);status(latest.noParagraphs?'未找到中文段落':showBad?`${issue} · 查词可用`:(p.length?'已连接本页':'正在寻找本页中文段落…'),showBad);$('#overview-hint').textContent=latest.noParagraphs?'滚动或页面加载更多内容后会自动继续检测。':!showBad?'点击正文词语即可查词。':quota||waiting?`${quota?QUOTA_MSG:waiting} · 查词可用`:bad.status==='offline'?`无法连接 ${error?.host||'翻译代理'}。中国大陆网络可能无法访问 workers.dev；可在设置里更换代理。点击正文词语仍可查词。`:alignFailed?'翻译失败 · 查词可用':(error?.message||'翻译暂不可用。点击正文词语仍可查词。');renderOverview();if(latest.lastWord){const lw=latest.lastWord,para=latest.paragraphs?.[lw.paragraphId];if(!lw.docId&&latest.docId)lw.docId=latest.docId;syncCardFromParagraph(lw,para);if(!onOverview&&$('#overview'))$('#overview').hidden=true;receiveCard(lw)}else if(active){syncCardFromParagraph(active,latest.paragraphs?.[active.paragraphId]);if(!onOverview&&$('#overview'))$('#overview').hidden=true;renderCards()}else if(!onOverview&&panelView==='cards'){if($('#overview'))$('#overview').hidden=false;renderCards()}}
function showOverview(){panelView='cards';onOverview=true;$('#cards-layer').hidden=true;$('#overview').hidden=false;syncPanelView()}$('#overview-toggle').addEventListener('click',showOverview);$('#back-overview').addEventListener('click',showOverview);$('#open-options').addEventListener('click',()=>chrome.runtime.openOptionsPage());chrome.runtime.onMessage.addListener(m=>{if(m.tabId!==tabId)return;if(m.type==='PANEL_WORD'){loading=false;if(panelView!=='ai')panelView='cards';const item=m.item;if(!item)return;onOverview=false;$('#overview').hidden=true;if(item.dailyCap||item.sentenceEn==='今天的 AI 额度用完了，明早 8 点恢复'||latest?.dailyCap){if(latest)latest.dailyCap=true;status('今天的 AI 额度用完了，明早 8 点恢复 · 查词可用',true);}receiveCard(item);}if(m.type==='PAGE_UPDATED')void refresh();if(m.type==='PAGE_ERROR')resetPage(m.message||'此页暂不可用');if(m.type==='PANEL_HOVER'){document.querySelectorAll('.word-token.is-active').forEach(x=>x.classList.remove('is-active'));for(const id of m.tokenIds||[])document.querySelectorAll(`.word-token[data-paragraph-id="${CSS.escape(m.paragraphId)}"][data-token-id="${CSS.escape(String(id))}"]`).forEach(x=>x.classList.add('is-active'));}});chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&(changes['v5.ballDisabled']||changes['v5.ballHiddenSites']))void renderBallSettings();if(area==='local'&&changes['v5.wordStates']){states=changes['v5.wordStates'].newValue||{};renderCards()}});chrome.tabs.onActivated.addListener(()=>{void followActive()});chrome.tabs.onUpdated.addListener((id,change,t)=>{if(id!==tabId)return;if(change.status==='loading'){const next=t?.url||change.url||tabUrl;const samePage=(()=>{try{return new URL(next).href.split('#')[0]===new URL(tabUrl||next).href.split('#')[0]}catch{return !tabUrl||next===tabUrl}})();tabUrl=next;loading=true;if(!samePage||!active){resetPage(available()?'正在寻找本页中文段落…':'此页暂不可用')}else{status(available()?'正在寻找本页中文段落…':'此页暂不可用')}}if(change.status==='complete'){tabUrl=t?.url||change.url||tabUrl;loading=false;if(available())void refresh();else resetPage('此页暂不可用')}});void followActive();

(()=>{
 if(window.__zhextContent)return;window.__zhextContent=true;const docId=crypto.randomUUID(),siteUrl=location.href,sitePath=location.origin+location.pathname,processed=new WeakSet(),paragraphs=new Map(),queued=new Set(),eventController=new AbortController();let stopped=false,wordStates={};const owned=n=>n?.closest?.('[data-zhext-owned]');let debugTiming=false;void chrome.storage?.local?.get?.({debugTiming:false}).then(st=>{debugTiming=st.debugTiming===true;}).catch(()=>{});
 const retryWaits=new Map(),pendingRetry=new Set(),initialRetry=new WeakMap();let issueHost=null;
 // Recovery releases the page slot during backoff and always rejoins the viewport queue.
 const recoveryStates=new WeakMap(),recoveryTimers=new Set();
 const recoveryState=key=>{let state=recoveryStates.get(key);if(!state)recoveryStates.set(key,state={attempts:0,timer:null});return state;};
 const clearRecovery=(key,reset=false)=>{const state=recoveryState(key);if(state.timer!==null){clearTimeout(state.timer);recoveryTimers.delete(state.timer);state.timer=null;}if(reset)state.attempts=0;};
 const clearIssue=()=>{if(!pendingRetry.size){issueHost?.remove();issueHost=null;}};
 const recovered=(key,retry)=>{pendingRetry.delete(retry);clearRecovery(key,true);clearIssue();};
 const transientFailure=data=>{const err=data.error||{},code=String(err.code||'');if(!['error','offline'].includes(data.status)||['daily_cap','quota_exhausted','sensitive','excluded','rate_limit','upstream_error','align_failed','cancelled'].includes(code)||err.status>=400&&err.status<500)return false;return ['timeout','network','proxy_error','proxy_unreachable'].includes(code)||err.status>=500||/^5\d\d$/.test(code)||/^upstream(?:_|$)/.test(code);};
 const scheduleRecovery=(key,data,retry)=>{const state=recoveryState(key);if(stopped||state.timer!==null||state.attempts>=3||!transientFailure(data))return;state.timer=setTimeout(()=>{recoveryTimers.delete(state.timer);state.timer=null;if(stopped)return;state.attempts++;void retry(true);},state.attempts===0?15000:45000);recoveryTimers.add(state.timer);};
 // Never fail silently: one page-level notice when the translation proxy is unreachable or refuses (daily cap etc.).
 const proxyIssue=(data,refetch)=>{pendingRetry.add(refetch);const msg=data.error?.code==='daily_cap'||data.error?.code==='quota_exhausted'?'今天的 AI 额度用完了，明早 8 点恢复':data.error?.code==='proxy_unreachable'||data.status==='offline'?`无法连接翻译代理（${data.error?.host||'Contextual 云端代理'}）。如果你在中国大陆网络，workers.dev 域名可能无法访问；可稍后重试或在设置里换用其他代理。点词查词仍可用。`:(data.error?.message||'翻译服务暂不可用，点词查词仍可用。');if(!issueHost){issueHost=document.createElement('div');issueHost.dataset.zhextOwned='';issueHost.id='zhext-proxy-issue';const sh=issueHost.attachShadow({mode:'open'});sh.innerHTML='<style>:host{all:initial}section{position:fixed;z-index:2147483647;bottom:12px;left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;max-width:min(92vw,820px);padding:12px 16px;border-radius:12px;background:#fff4e8;color:#5a3412;box-shadow:0 5px 28px #3b220f40;font:14px/1.45 system-ui}button{border:0;border-radius:8px;padding:7px 12px;background:#8a4b1c;color:#fff;font:inherit;cursor:pointer}button.secondary{background:#f3dfc9;color:#5a3412}span{flex:1}</style><section role="alert"><span><b>Contextual 语境通</b>：<i class="m"></i></span><button data-a="retry">重试</button><button class="secondary" data-a="settings">设置</button><button class="secondary" data-a="close" aria-label="关闭">×</button></section>';sh.addEventListener('click',async e=>{const a=e.target?.dataset?.a;if(a==='close'){issueHost.remove();issueHost=null;return;}if(a==='settings'){chrome.runtime.sendMessage({type:'OPEN_OPTIONS'}).catch(()=>{});return;}if(a==='retry'){const b=e.target;b.disabled=true;b.textContent='重试中…';const jobs=[...pendingRetry];for(const f of jobs)await f();b.disabled=false;b.textContent='重试';clearIssue();}});document.documentElement.append(issueHost);}issueHost.shadowRoot.querySelector('.m').textContent=msg;};
 const paragraphBlock=n=>n.parentElement?.closest('[class*="mainContent_"]')?n.parentElement.closest('[class*="para_"]')||n.parentElement.closest(BLOCK_SEL):n.parentElement?.closest(BLOCK_SEL);
 const cleanText=el=>{const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT,{acceptNode:n=>(paragraphBlock(n)!==el||n.parentElement?.closest('script,style,noscript,rt,button,input,textarea,select,code,pre,[contenteditable="true"],[data-zhext-owned]'))?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});let out='',nodes=[],n;while(n=w.nextNode()){const start=out.length;out+=n.nodeValue;nodes.push({node:n,start,end:out.length});}return {text:out,nodes};};
 const SKIP_SEL='.side-box,.sistersitebox,.mbox-small,.mbox-text,.tmbox,.ombox,.cmbox,.thumb,.thumbcaption,figure,figcaption,.gallery,.mw-heading,[role="note"],nav,header,footer,aside,button,form,h1,h2,h3,h4,h5,h6,[role="navigation"],[aria-hidden="true"],[inert],.reflist,.references,ol.references,.mw-references-wrap,cite,.navbox,.navbox-inner,.vertical-navbox,.infobox,.metadata,.ambox,.hatnote,.noprint,.mw-editsection,.catlinks,#toc,.toc,[class*="referenceList"],[class*="reference_"],[class*="Reference_"],[class*="lemmaReference"]';
 const WIKI_SKIP_SEL='table,caption,.refbegin,.mw-cite-backlink,.reference-text,.portalbox,.navbar';let wikiCuts=new Map();
 const excludedBlock=el=>{const wiki=el.closest('#mw-content-text'),cut=wikiCuts.get(wiki);return el.matches('.mw-parser-output,#UCAP-CONTENT,[class*="mainContent_"]')||el.closest(SKIP_SEL)||(wiki&&(el.closest(WIKI_SKIP_SEL)||(cut&&Boolean(cut.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING))));};
 const eligible=el=>{if(!el.isConnected||processed.has(el)||owned(el)||excludedBlock(el))return false;const s=cleanText(el).text.trim(),han=(s.match(/\p{Script=Han}/gu)||[]).length;return s.length>=12&&han>=8&&han/Math.max(1,(s.match(/\S/gu)||[]).length)>=.25;};
 const style=document.createElement('style');style.dataset.zhextOwned='';style.textContent='.zhext-v5-token{background:rgba(105,164,136,.18);border-radius:3px;cursor:pointer;position:relative;z-index:3}.zhext-v5-token.is-active{background:rgba(105,164,136,.42)}.zhext-v5-token[data-word-state=known]{background:transparent;box-shadow:none}.zhext-v5-token[data-word-state=learning]{background:#DCEDE7;box-shadow:inset 0 -2px #387363;border-radius:2px}@media (prefers-color-scheme:dark){.zhext-v5-token[data-word-state=learning]{background:#203E35;box-shadow:inset 0 -2px #78B39E}}.zhext-v5-token[data-word-state=ignored]{background:transparent;box-shadow:none}';document.documentElement.append(style);
 const BLOCK_SEL='p,li,blockquote,dd,dt,td,th,div,section,article,figcaption,h1,h2,h3,h4,h5,h6';
 // Baike's explicit para owns nested text; other sites use the innermost block ancestor.
 const findBlocks=root=>{const out=new Set();const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:n=>/\p{Script=Han}/u.test(n.nodeValue)&&!n.parentElement?.closest('script,style,noscript,textarea,code,pre,[data-zhext-owned]')&&!n.parentElement?.closest(SKIP_SEL)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT});let n;while(n=w.nextNode()){const b=paragraphBlock(n);if(b&&b!==document.body)out.add(b);}// Each candidate owns only the text whose closest block is that candidate.
 // Parent prose and child prose are disjoint, so neither needs to be discarded.
 return [...out];};
 // Keep waiting work in the page, where viewport priority can still be updated.
 function splitParagraph(text){const out=[];let at=0;while(text.length-at>1200){let end=at+1200,cut=0;for(let i=end-1;i>=at;i--)if('。！？；'.includes(text[i])){cut=i+1;break;}if(!cut)for(let i=end-1;i>=at;i--)if(text[i]==='，'){cut=i+1;break;}if(!cut){cut=end;if(/[\uD800-\uDBFF]/.test(text[cut-1])&&/[\uDC00-\uDFFF]/.test(text[cut]))cut--;}out.push(text.slice(at,cut));at=cut;}if(at<text.length)out.push(text.slice(at));return out;}
 const waiting=[],pendingHosts=new WeakMap();let running=0,runningBackground=0;
 const workEl=job=>job.el||job;
 const partStatus=(part,message)=>{part.message=message;const parts=part.parts;part.parent.shadowRoot.querySelector('.status').textContent=parts.some(p=>p.message==='翻译中…')?'翻译中…':parts.find(p=>p.message&&p.message!=='排队中…')?.message||(parts.some(p=>p.message)?'排队中…':'');};
 const statusHost=(el,message)=>{let host=pendingHosts.get(el);if(!host){host=document.createElement('span');host.dataset.zhextOwned='';host.attachShadow({mode:'open'}).innerHTML='<style>:host{display:block;margin:.3em 0 .8em;font:inherit;color:#466f5d;position:relative;z-index:1}.translation{display:var(--zhext-translation-display,block);padding:.18em .7em;border-left:2px solid #8bb49c;background:rgba(109,157,130,.08);line-height:1.55}.translation-token{border-radius:3px}.translation-token.is-active{background:rgba(105,164,136,.34)}.status{display:var(--zhext-translation-display,block);font:12px/1.5 system-ui;color:#74847a;margin-left:.6em}.translation[data-offline="true"]{display:none}.partial{color:#9a5b2e}.retry{font:12px system-ui;margin-left:.3em;padding:0 .5em;border:1px solid #8bb49c;border-radius:3px;background:#fff;color:#245648;cursor:pointer}.retry:disabled{opacity:.6;cursor:default}</style><span class="status" role="status"></span>';el.append(host);pendingHosts.set(el,host);}host.shadowRoot.querySelector('.status').textContent=message;return host;};const stampTiming=(host,m)=>{if(!debugTiming||!host||!m)return;const set=(k,v)=>{if(v==null||v==='')return;host.dataset[k]=String(v);};set('translatedAt',m.translatedAt);set('alignQueuedAt',m.alignQueuedAt);set('alignStartedAt',m.alignStartedAt);set('alignedAt',m.alignedAt);if(m.alignQueueIndex!=null&&m.alignQueueIndex!=='')host.dataset.alignQueueIndex=String(m.alignQueueIndex);};
 const inView=el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight;};
 // Only unresolved background requests need geometry checks; promotion is one-shot per request.
 const partialRequests=new Map();
 const pendingPromotions=new Map();let promotionTimer=null;
 function promotePending(){if(stopped||document.visibilityState!=='visible')return;for(const [request,el]of pendingPromotions){if(!el?.isConnected||request.priority!=='background'||!inView(el))continue;request.priority='visible';chrome.runtime.sendMessage({type:'PRIORITY_PROMOTE',docId:request.docId,paragraphId:request.paragraphId,hash:request.hash}).catch(()=>{});}}
 function drain(){if(stopped||document.visibilityState!=='visible')return;while(waiting.length){const ranked=waiting.map((job,i)=>{const el=workEl(job),r=el.getBoundingClientRect(),visible=inView(el);return {job,i,visible,rank:visible?0:r.top>=innerHeight?1:2,top:r.top};}).sort((a,b)=>a.rank-b.rank||(a.rank<2?a.top-b.top:0)||a.i-b.i),next=ranked.find(j=>j.visible||j.rank===1&&j.top<innerHeight*2||!workEl(j.job).isConnected)||ranked[0];if(next.visible?running-runningBackground>=20:runningBackground>=6||running-runningBackground>0){if(!waiting._drainWake)waiting._drainWake=setTimeout(()=>{waiting._drainWake=null;drain();},250);break;}const job=waiting.splice(next.i,1)[0],el=workEl(job),part=job.el?(job.part===null?null:job.part||job):null;if(!el.isConnected||excludedBlock(el)){queued.delete(el);job.resolve?.('stopped');continue;}const priority=next.visible?'visible':'background';running++;if(!next.visible)runningBackground++;if(next.visible){if(part)partStatus(part,'翻译中…');else statusHost(el,'翻译中…');}void (job.run?job.run(priority):process(el,part,priority)).then(job.resolve).finally(()=>{running--;if(!next.visible)runningBackground--;drain();});}}
 const queuePart=(part,run)=>new Promise(resolve=>{waiting.push({el:part.el,part,run,resolve});drain();});
 const queueRetry=(el,part,run)=>part?queuePart(part,run):new Promise(resolve=>{waiting.push({el,part:null,run,resolve});drain();});
 function enqueue(el){if(stopped||document.documentElement?.dataset?.zhextBilingual==='off'||!eligible(el)||queued.has(el))return false;queued.add(el);const host=statusHost(el,'排队中…'),text=cleanText(el).text;if(text.length<=1200){waiting.push(el);return true;}host.style.cssText='display:block;height:auto';processed.add(el);const parts=[];let offset=0;for(const chunk of splitParagraph(text)){const holder=document.createElement('span');holder.attachShadow({mode:'open'}).innerHTML='<span class="status" role="status">排队中…</span>';host.shadowRoot.append(holder);const part={el,text:chunk,offset,host:holder,parent:host,parts,message:'排队中…'};parts.push(part);waiting.push(part);offset+=chunk.length;}return true;}
 document.addEventListener('visibilitychange',()=>{promotePending();drain();},{signal:eventController.signal});
 let lastY=scrollY,anchorY=scrollY,lastEventAt=0,jumpCancelled=false;
 document.addEventListener('scroll',()=>{const now=Date.now(),y=scrollY;if(now-lastEventAt>300){anchorY=lastY;jumpCancelled=false;}if(!jumpCancelled&&Math.abs(y-anchorY)>innerHeight*.9){jumpCancelled=true;promotePending();const nearViewport=el=>{if(!el?.isConnected)return false;const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight*2;};const keepParagraphs=[...[...pendingPromotions].filter(([,el])=>nearViewport(el)).map(([request])=>({docId:request.docId,paragraphId:request.paragraphId,hash:request.hash}))];chrome.runtime.sendMessage({type:'PREFETCH_CANCEL',docId,keepParagraphs}).catch(()=>{});}lastY=y;lastEventAt=now;ensureNearViewportQueued();drain();if(promotionTimer===null&&pendingPromotions.size)promotionTimer=setTimeout(()=>{promotionTimer=null;promotePending();},100);},{passive:true,signal:eventController.signal});
 const watched=new WeakSet(),watchedList=[];let watchedCount=0,ioRef=null,lastScan=0,scanTimer=0,emptyState=null,emptyHost=null;
 // Bounded re-admit: only watched, not-yet-queued nodes within ~2 viewports (scroll/IO miss recovery).
 function ensureNearViewportQueued(){if(stopped)return;for(const el of watchedList){if(!el.isConnected||queued.has(el)||processed.has(el)||pendingHosts.has(el)||!eligible(el))continue;const r=el.getBoundingClientRect();if(r.width<=0||r.height<=0||r.bottom<=0||r.top>=innerHeight*2)continue;enqueue(el);}}
 function scanStatus(){const empty=watchedCount===0;if(empty===emptyState)return;emptyState=empty;if(empty){emptyHost=document.createElement('div');emptyHost.id='zhext-no-paragraph';emptyHost.dataset.zhextOwned='';emptyHost.setAttribute('role','status');emptyHost.textContent='Contextual 语境通：本页未找到中文段落。滚动或页面加载更多内容后会自动继续检测。';emptyHost.style.cssText='position:fixed;z-index:2147483647;inset:auto 12px 12px auto;margin:0;max-width:360px;border:0;background:#edf4ef;color:#20382e;padding:10px 14px;border-radius:10px;font:14px/1.4 system-ui;box-shadow:0 4px 20px #0003';const close=document.createElement('button');close.type='button';close.textContent='关闭';close.addEventListener('click',()=>emptyHost?.remove());emptyHost.append(close);if('popover' in HTMLElement.prototype)emptyHost.popover='manual';document.documentElement.append(emptyHost);if(emptyHost.popover)emptyHost.showPopover();}else{emptyHost?.remove();emptyHost=null;}chrome.runtime.sendMessage({type:'PAGE_UPDATED',docId,noParagraphs:empty}).catch(()=>{});}
 function observe(){if(stopped)return;const now=Date.now();if(now-lastScan<600){clearTimeout(scanTimer);scanTimer=setTimeout(observe,650);return;}lastScan=now;wikiCuts=new Map();for(const wiki of document.querySelectorAll('#mw-content-text')){const cut=[...wiki.querySelectorAll('h2')].find(h=>/^(?:相關條目|相关条目|参见|參見|注|注释|註釋|脚注|腳註|参考资料|參考資料|参考文献|參考文獻|延伸阅读|延伸閱讀|外部链接|外部連結|See also|References|Further reading|External links|Notes)$/i.test((h.querySelector('.mw-headline')||h).textContent.replace(/\[.*?\]/g,'').trim()));if(cut)wikiCuts.set(wiki,cut);}const baikeRoot=document.querySelector('[class*="mainContent_"]');const preferred=baikeRoot?[...baikeRoot.querySelectorAll('[class*="para_"]')]:[...document.querySelectorAll('#mw-content-text .mw-parser-output,#UCAP-CONTENT')];const roots=preferred.length?preferred:[...document.querySelectorAll('article,main,[role="main"]')];const outer=roots.filter(r=>!roots.some(o=>o!==r&&o.contains(r)));let candidates=[...new Set((outer.length?outer:[document.body]).flatMap(r=>findBlocks(r)))].filter(eligible);if(!ioRef)ioRef=new IntersectionObserver(entries=>{for(const ent of entries){if(!ent.isIntersecting||ent.intersectionRect.width<=0||ent.intersectionRect.height<=0)continue;const r=ent.target.getBoundingClientRect();if(r.bottom<=0||r.top>=innerHeight*2)continue;if(enqueue(ent.target))ioRef.unobserve(ent.target);}promotePending();drain();},{root:null,rootMargin:`0px 0px ${innerHeight}px 0px`,threshold:0});for(const el of candidates){if(watched.has(el))continue;watched.add(el);watchedList.push(el);watchedCount++;ioRef.observe(el);viewportRef.observe(el);}scanStatus();}
 // Keep layout-only viewport reentry observable; a positive threshold also wakes after zero-area edge contact.
 const viewportRef=new IntersectionObserver(()=>{ensureNearViewportQueued();promotePending();drain();},{threshold:[0,Number.EPSILON]});
 // Waiting keeps the paragraph's existing queue slot; every retry still uses background admission + align scheduling.
 async function requestParagraph(request,onWaiting,el){if(request.priority==='background'&&el)pendingPromotions.set(request,el);try{for(let retryAttempt=request.retryAttempt||0;retryAttempt<=5&&!stopped;retryAttempt++){request.retryAttempt=retryAttempt;let response;for(let attempt=0;attempt<2;attempt++){try{const reply=chrome.runtime.sendMessage({...request,retryAttempt});promotePending();response=await reply;if(response)break;}catch{}if(stopped)break;}if(response?.ok&&response.data?.status==='waiting'&&retryAttempt<5){onWaiting?.(response.data);await new Promise(resolve=>{const timer=setTimeout(()=>{retryWaits.delete(timer);resolve();},response.data.error.retryDelay*1000);retryWaits.set(timer,resolve);});continue;}return response||{ok:false,error:{code:'message_disconnected',message:'扩展连接已中断，请刷新页面后重试。'}};}return {ok:false,error:{code:'stopped',message:'页面处理已停止。'}};}finally{pendingPromotions.delete(request);}}
 async function process(el,part=null,priority=inView(el)?'visible':'background',id=crypto.randomUUID()){if(stopped||!el.isConnected||(!part&&!eligible(el)))return;queued.add(el);const setStatus=message=>{if(part){part.host.shadowRoot.querySelector('.status').textContent=message;partStatus(part,message);}else statusHost(el,message);};setStatus(priority==='visible'?'翻译中…':'排队中…');const {text,nodes}=part?{text:part.text,nodes:null}:cleanText(el);const hash=await digest(text);const request={type:'PARAGRAPH_REQUEST',priority,docId,paragraphId:id,hash,paragraph:text,password:!!document.querySelector('input[type="password"]')};const onWaiting=data=>{if(!stopped&&el.isConnected)setStatus(data.error.message);};const hostEarly=part?.host||pendingHosts.get(el)||statusHost(el,'翻译中…');let shownTranslation=null,wrapped=false;
 const wrap=data=>{paragraphs.set(id,{el,data,nodes,text});if(wrapped)return;wrapped=true;const sourceNodes=part?cleanText(el).nodes:nodes;for(const token of [...data.tokens].sort((a,b)=>b.s-a.s)){const range=locate(sourceNodes,token.s+(part?.offset||0),token.e+(part?.offset||0));if(!range)continue;try{const span=document.createElement('span');span.className='zhext-v5-token';span.dataset.tokenId=String(token.i);span.dataset.paragraphId=id;span.dataset.word=token.w;span.dataset.key=`${token.w}|${data.lexicon[token.w]?.pinyin||''}`;range.surroundContents(span);}catch{}}applyWordStates();};
 let pendingAligned=null,alignSeen=false;
 const receivePartial=m=>{if(stopped||!el.isConnected||m.hash!==hash||typeof m.translation!=='string')return;
  if(m.type==='PARAGRAPH_ALIGNED'){pendingAligned=m;if(shownTranslation===null&&m.translation&&m.translation!=='待确认')shownTranslation=m.translation;return;}
  shownTranslation=m.translation;const data={tokens:[],lexicon:{},...m,translation:shownTranslation};wrap(data);stampTiming(hostEarly,{translatedAt:m.translatedAt||Date.now()});if(part?.parent)stampTiming(part.parent,{translatedAt:m.translatedAt||Date.now()});
  let line=hostEarly.shadowRoot.querySelector('.translation');
  if(!line){
    line=document.createElement('span');
    line.className='translation';
    line.lang='en';
    if(line.setAttribute){line.setAttribute('lang','en');line.setAttribute('aria-busy','true');}
    if(hostEarly.setAttribute)hostEarly.setAttribute('aria-busy','true');
    const st=hostEarly.shadowRoot.querySelector('.status');
    if(st&&hostEarly.shadowRoot.insertBefore)hostEarly.shadowRoot.insertBefore(line,st);
    else hostEarly.shadowRoot.append(line);
  }else{
    if(line.setAttribute)line.setAttribute('aria-busy','true');
    if(hostEarly.setAttribute)hostEarly.setAttribute('aria-busy','true');
  }
  line.textContent=shownTranslation;
  line.dataset.partial='true';
  const status=hostEarly.shadowRoot.querySelector('.status');if(status)status.textContent='';if(part)partStatus(part,'');
 };
 partialRequests.set(id,{hash,receive:receivePartial});let response=await requestParagraph(request,onWaiting,el);
 if(!stopped&&response?.ok&&response.data.partial){const retry=await requestParagraph(request,onWaiting,el);if(retry?.ok&&retry.data){if(retry.data.translation&&retry.data.translation!=='待确认')response=retry;else if(retry.data.status==='offline'||retry.data.status==='error')Object.assign(response.data,{status:retry.data.status,error:retry.data.error});}else if(retry?.error)Object.assign(response.data,{status:'error',error:retry.error});}
 if(response?.ok&&response.data?.status==='cancelled'){partialRequests.delete(id);if(!stopped&&el.isConnected){setStatus('排队中…');waiting.push({el,part,run:priority=>process(el,part,priority,id)});drain();}return 'cancelled';}
 queued.delete(el);if(stopped||!el.isConnected)return;
 if(!response?.ok){
   partialRequests.delete(id);
   const hadStream=shownTranslation!==null;
   shownTranslation=null;
   const line=hostEarly.shadowRoot.querySelector('.translation');
   if(line){
     line.textContent='';
     line.dataset.partial='false';
     if(line.removeAttribute)line.removeAttribute('aria-busy');
   }
   if(hostEarly.removeAttribute)hostEarly.removeAttribute('aria-busy');
   let retry=initialRetry.get(part||el);
   if(!retry){
     let retryQueued=false;
     retry=async(automatic=false)=>{
       if(!automatic)clearRecovery(part||el,true);
       if(retryQueued||stopped)return 'error';
       retryQueued=true;
       try{return await queueRetry(el,part,priority=>process(el,part,priority,id));}finally{retryQueued=false;}
     };
     initialRetry.set(part||el,retry);
   }
   const isDailyCap=response?.error?.code==='daily_cap'||response?.error?.code==='quota_exhausted';
   const isOffline=response?.error?.code==='proxy_unreachable'||response?.error?.status==='offline'||response?.status==='offline';
   const failText=isDailyCap?'今天的 AI 额度用完了，明早 8 点恢复':isOffline?'翻译代理无法连接 · 点词查词仍可用':(response?.error?.message&&!hadStream?response.error.message:'翻译失败');
   setStatus(failText);
   if(hadStream&&!isDailyCap){
     const st=hostEarly.shadowRoot.querySelector('.status');
     let retryBtn=hostEarly.shadowRoot.querySelector('.retry');
     if(!retryBtn){
       retryBtn=document.createElement('button');
       retryBtn.type='button';
       retryBtn.className='retry';
       retryBtn.textContent='重试';
       if(st)st.append(' ',retryBtn);
       else hostEarly.shadowRoot.append(retryBtn);
     }
     retryBtn.disabled=false;
     retryBtn.addEventListener('click',async()=>{
       retryBtn.disabled=true;
       retryBtn.textContent='重试中…';
       await retry();
     });
   }
   const failure={status:isOffline?'offline':'error',error:response?.error||{code:'request_failed',message:failText}};
   proxyIssue(failure,retry);
   scheduleRecovery(part||el,failure,retry);
   return 'error';
 }
 processed.add(el);pendingRetry.delete(initialRetry.get(part||el));initialRetry.delete(part||el);
 const data=response.data;
 if(!['error','offline'].includes(data.status))recovered(part||el,null);
 if(shownTranslation!==null){
   if(['error','offline'].includes(data.status)){
     shownTranslation=null;
     data.translation='';
   }else{
     data.translation=shownTranslation;
   }
 }
 wrap(data);
 const host=part?.host||pendingHosts.get(el)||statusHost(el,'翻译中…');stampTiming(host,data);if(part?.parent)stampTiming(part.parent,data);
 const shadow=host.shadowRoot;
 shadow.replaceChildren();
 const css=document.createElement('style');
 css.textContent=':host{display:block;margin:.3em 0 .8em;font:inherit;color:#466f5d}.translation{display:var(--zhext-translation-display,block);padding:.18em .7em;border-left:2px solid #8bb49c;background:rgba(109,157,130,.08);line-height:1.55}.translation-token{border-radius:3px}.translation-token.is-active{background:rgba(105,164,136,.34)}.status{display:var(--zhext-translation-display,block);font:12px system-ui;color:#74847a;margin-left:.6em}.translation[data-offline="true"]{display:none}.partial{color:#9a5b2e}.retry{font:12px system-ui;margin-left:.3em;padding:0 .5em;border:1px solid #8bb49c;border-radius:3px;background:#fff;color:#245648;cursor:pointer}.retry:disabled{opacity:.6;cursor:default}';
 shadow.append(css);
 const line=document.createElement('span');
 line.className='translation';
 line.lang='en';
 if(line.setAttribute)line.setAttribute('lang','en');
 const note=document.createElement('span');
 note.className='status';
 let refetching=false,refetchQueued=false;
 const render=()=>{
   if(part)partStatus(part,data.localAlignLabel||(data.error?.code==='daily_cap'||data.error?.code==='quota_exhausted'?'今天的 AI 额度用完了，明早 8 点恢复':data.status==='align_failed'||data.error?.code==='align_failed'?'对齐失败':data.status==='offline'?'翻译代理无法连接':data.status==='error'||data.status==='waiting'?(data.error?.message&&data.error.message!=='段落处理失败，请稍后重试。'?data.error.message:'翻译失败'):data.partial?'部分未译':''));
   line.replaceChildren();
   line.dataset.offline=String(!data.translation);
   if(data.translation){
     const ranges=[];
     for(const link of data.links||[]){
       if(!link.e)continue;
       const sliceOk=Array.isArray(link.span)&&data.translation.slice(link.span[0],link.span[1]).toLowerCase()===String(link.e).toLowerCase();
       const at=sliceOk?link.span[0]:data.translation.toLowerCase().indexOf(String(link.e).toLowerCase());
       if(at>=0)ranges.push({start:at,end:at+(sliceOk?link.span[1]-link.span[0]:link.e.length),id:String(link.t),text:sliceOk?data.translation.slice(link.span[0],link.span[1]):data.translation.slice(at,at+link.e.length)});
     }
     ranges.sort((a,b)=>a.start-b.start||b.end-a.end);
     let cursor=0;
     for(const x of ranges){
       if(x.start<cursor)continue;
       line.append(document.createTextNode(data.translation.slice(cursor,x.start)));
       const span=document.createElement('span');
       span.className='translation-token';
       span.dataset.tokenId=x.id;
       span.textContent=x.text;
       line.append(span);
       cursor=x.end;
     }
     line.append(document.createTextNode(data.translation.slice(cursor)));
   }
   note.replaceChildren();
   const alignFailed=data.status==='align_failed'||data.error?.code==='align_failed';
   const dailyCap=data.error?.code==='daily_cap'||data.error?.code==='quota_exhausted';
   const isOffline=data.status==='offline'||data.error?.code==='proxy_unreachable';
   const isError=data.status==='error';
   const needsRetry=alignFailed||(isError&&!dailyCap)||(isOffline&&!dailyCap)||(data.status==='error'&&['rate_limit','upstream_error'].includes(String(data.error?.code||'')));
   note.textContent=data.localAlignLabel||(dailyCap?'今天的 AI 额度用完了，明早 8 点恢复':alignFailed?'对齐失败':isOffline?'翻译代理无法连接 · 点词查词仍可用':isError?(data.error?.message&&data.error.message!=='段落处理失败，请稍后重试。'?data.error.message:'翻译失败'):data.status==='translated'?'':data.status==='waiting'?(data.error?.message||'翻译暂不可用'):`${''}${data.translation==='待确认'?' · 翻译待确认':''}`);
   if(host.removeAttribute)host.removeAttribute('aria-busy');
   if(line.removeAttribute)line.removeAttribute('aria-busy');
   if(data.status==='ok'||data.status==='translated'){
     if(line.setAttribute)line.setAttribute('aria-live','polite');
   }else{
     if(line.removeAttribute)line.removeAttribute('aria-live');
   }
   if(needsRetry){
     const btn=document.createElement('button');
     btn.type='button';
     btn.className='retry';
     btn.textContent='重试';
     btn.disabled=refetching||dailyCap;
     btn.addEventListener('click',async()=>{btn.disabled=true;btn.textContent='重试中…';await refetch();});
     note.append(' ',btn);
   }else if(data.partial){
     const warn=document.createElement('span');
     warn.className='partial';
     warn.textContent=' · 部分未译';
     const btn=document.createElement('button');
     btn.type='button';
     btn.className='retry';
     btn.textContent='重试';
     btn.disabled=refetching;
     btn.addEventListener('click',async()=>{btn.disabled=true;btn.textContent='重试中…';await refetch();});
     note.append(warn,' ',btn);
   }
 };
 const refetch=async(automatic=false)=>{if(!automatic){clearRecovery(part||el,true);if(data.status==='align_failed'||data.error?.code==='align_failed'){data.status='translated';data.alignmentReady=false;if(data.error?.code==='align_failed')data.error=null;}}if(refetchQueued||refetching||stopped)return data.status;refetchQueued=true;let cancelled=false;try{const status=await queueRetry(el,part,refetchNow);cancelled=status==='cancelled';return status;}finally{refetchQueued=false;if(cancelled&&!stopped&&el.isConnected)void refetch(true);}};
 const refetchNow=async(priority=inView(el)?'visible':'background')=>{if(refetching||stopped)return data.status;refetching=true;alignSeen=false;partialRequests.set(id,{hash,receive:receiveUpdate});const again=await requestParagraph({type:'PARAGRAPH_REQUEST',priority,docId,paragraphId:id,hash,paragraph:text,password:!!document.querySelector('input[type="password"]')},waiting=>{Object.assign(data,{status:'waiting',error:waiting.error});render();},el);if(stopped||!el.isConnected){refetching=false;return 'stopped';}if(again?.ok&&again.data?.status==='cancelled'){refetching=false;return 'cancelled';}if(again?.ok&&again.data){const terminal=data.status==='align_failed'||data.error?.code==='align_failed'||data.error?.code==='daily_cap'||(data.status==='ok'&&data.alignmentReady);if(!terminal)Object.assign(data,{translation:shownTranslation===null?again.data.translation:shownTranslation,links:again.data.links||data.links,groups:again.data.groups||data.groups,partial:again.data.partial,missing:again.data.missing,status:again.data.status,error:again.data.error});else if(shownTranslation===null&&again.data.translation&&again.data.translation!=='待确认')data.translation=again.data.translation;}else if(again?.error){if(!(data.status==='ok'&&data.alignmentReady)&&data.status!=='align_failed'&&data.error?.code!=='daily_cap')Object.assign(data,{status:'error',error:again.error});}refetching=false;if(alignSeen){partialRequests.delete(id);}else{partialRequests.set(id,{hash,receive:receiveUpdate});}if(data.status==='align_failed'||data.error?.code==='align_failed'||data.error?.code==='daily_cap')partialRequests.delete(id);render();if((data.status==='offline'||data.status==='error')&&data.error?.code!=='daily_cap'&&data.error?.code!=='align_failed'){proxyIssue(data,refetch);scheduleRecovery(part||el,data,refetch);}else if(!(data.status==='error'&&(data.error?.code==='daily_cap'||data.error?.code==='align_failed'))&&data.status!=='align_failed')recovered(part||el,refetch);return data.status;};
 const receiveUpdate=m=>{if(stopped||!el.isConnected||m.hash!==hash)return;if((data.error?.code==='daily_cap'||data.error?.code==='quota_exhausted')&&!(m.local||m.localAlignLabel)){alignSeen=true;partialRequests.delete(id);pendingPromotions.delete(request);return;}const translation=data.translation;Object.assign(data,m,{translation});stampTiming(host,m);if(part?.parent)stampTiming(part.parent,m);render();const terminalAlign=m.status==='ok'||m.status==='align_failed'||data.error?.code==='align_failed'||data.error?.code==='daily_cap';if((data.status==='offline'||data.status==='error')&&data.error?.code!=='daily_cap'&&data.error?.code!=='align_failed'){proxyIssue(data,refetch);scheduleRecovery(part||el,data,refetch);}if(terminalAlign){alignSeen=true;partialRequests.delete(id);pendingPromotions.delete(request);}};
 partialRequests.set(id,{hash,receive:receiveUpdate});if(data.status!=='translated')partialRequests.delete(id);if(pendingAligned&&data.status==='translated'){const early=pendingAligned;pendingAligned=null;receiveUpdate(early);}else pendingAligned=null;
 render();
 if((data.status==='offline'||data.status==='error')&&data.error?.code!=='daily_cap'&&data.error?.code!=='align_failed'){proxyIssue(data,refetch);scheduleRecovery(part||el,data,refetch);}else if(data.status==='error'&&(data.error?.code==='daily_cap'||data.error?.code==='align_failed')){/* terminal: message in note, no auto-recovery banner */}else recovered(part||el,refetch);
 shadow.append(line,note);
 line.addEventListener('pointerover',e=>{const x=e.target.closest?.('.translation-token');if(!x)return;line.querySelectorAll('.translation-token.is-active').forEach(y=>y.classList.remove('is-active'));x.classList.add('is-active');const grp=(data.groups||[]).find(g=>g.t?.includes(x.dataset.tokenId));active(grp?.t||[x.dataset.tokenId],id);});
 line.addEventListener('pointerout',e=>{if(e.target.closest?.('.translation-token'))line.querySelectorAll('.translation-token.is-active').forEach(y=>y.classList.remove('is-active'));});
 if(!part)el.append(host);
 return data.status;
}
 async function digest(text){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');}
 function locate(nodes,start,end){const a=nodes.find(x=>start>=x.start&&start<x.end),b=nodes.find(x=>end>x.start&&end<=x.end);if(!a||!b)return null;const r=document.createRange();r.setStart(a.node,start-a.start);r.setEnd(b.node,end-b.start);try{if(r.collapsed||r.toString().length!==end-start)return null;}catch{return null;}return r;}
 function active(ids,pid){document.querySelectorAll('.zhext-v5-token.is-active').forEach(e=>e.classList.remove('is-active'));const scope=pid?`[data-paragraph-id="${CSS.escape(pid)}"]`:'';for(const id of Array.isArray(ids)?ids:ids?[ids]:[])document.querySelectorAll(`.zhext-v5-token${scope}[data-token-id="${CSS.escape(String(id))}"]`).forEach(e=>e.classList.add('is-active'));}
 document.addEventListener('pointerover',e=>{const t=e.target.closest?.('.zhext-v5-token');if(!t)return;const p=paragraphs.get(t.dataset.paragraphId),token=p?.data.tokens.find(x=>String(x.i)===t.dataset.tokenId),group=(p?.data.groups||[]).find(g=>g.t?.includes(t.dataset.tokenId));const ids=group?.t||[t.dataset.tokenId];active(ids,t.dataset.paragraphId);chrome.runtime.sendMessage({type:'PANEL_HOVER',paragraphId:t.dataset.paragraphId,tokenIds:ids}).catch(()=>{});},{signal:eventController.signal});
 document.addEventListener('pointerout',e=>{if(e.target.closest?.('.zhext-v5-token'))active(null)},{signal:eventController.signal});
 const offsetInClean=(el,clientX,clientY)=>{const {text,nodes}=cleanText(el);if(!nodes.length)return null;let node=null,offset=0;if(document.caretPositionFromPoint){const pos=document.caretPositionFromPoint(clientX,clientY);if(pos?.offsetNode){node=pos.offsetNode;offset=pos.offset;}}else if(document.caretRangeFromPoint){const rg=document.caretRangeFromPoint(clientX,clientY);if(rg){node=rg.startContainer;offset=rg.startOffset;}}if(!node)return null;if(node.nodeType!==3){const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);node=walk.nextNode();offset=0;if(!node)return null;}const hit=nodes.find(n=>n.node===node);if(!hit)return null;const at=hit.start+Math.min(Math.max(0,offset),hit.end-hit.start);return {at,text,nodes};};
 const tokenAt=(p,at)=>{const tokens=p?.data?.tokens||[];const hit=tokens.find(t=>at>=t.s&&at<t.e);if(hit)return hit;if(at<0||at>=(p.text||'').length)return null;const ch=Array.from(p.text.slice(at))[0];if(!ch||!/\p{Script=Han}/u.test(ch))return null;const near=tokens.find(t=>t.s<=at&&at<t.e)||tokens.find(t=>Math.abs(((t.s+t.e)/2)-at)<8&&/\p{Script=Han}/u.test(t.w));if(near)return near;return {w:ch,s:at,e:at+ch.length,i:-1-at};};
 const emitClick=(paragraphId,token,lexicon)=>{window.__zhextBall?.close();const rec=paragraphs.get(paragraphId);const snap=rec?.data||{};const tid=String(token.i);const g=(snap.groups||[]).find(x=>x.t?.includes(tid)||x.t?.includes(String(tid)));const zh=g?g.t.map(id=>snap.tokens?.find(tok=>String(tok.i)===String(id))?.w||'').join(''):'';const group=zh&&typeof g.e==='string'?{zhText:zh,enText:g.e}:null;chrome.runtime.sendMessage({type:'WORD_CLICK',docId,paragraphId,token,lexicon,hash:snap.hash,paragraph:rec?.text||snap.paragraph||'',translation:snap.translation||'',status:snap.status||'',alignmentReady:snap.alignmentReady===true,partial:Boolean(snap.partial),links:Array.isArray(snap.links)?snap.links:[],group}).catch(()=>{});};
 document.addEventListener('click',e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;const t=e.target.closest?.('.zhext-v5-token');if(t){const p=paragraphs.get(t.dataset.paragraphId),token=p?.data.tokens.find(x=>String(x.i)===t.dataset.tokenId);if(!token)return;e.preventDefault();emitClick(t.dataset.paragraphId,token,p.data.lexicon[token.w]);return;}// Caret fallback for unwrapped Han in a processed paragraph (daily_cap / locate miss).
 if(owned(e.target)||e.target.closest?.('[data-zhext-owned]'))return;let el=e.target;if(el?.nodeType===3)el=el.parentElement;el=el?.closest?.('p,li,dd,blockquote,h1,h2,h3,h4,h5,h6,td,th,div');if(!el||owned(el)||el.closest?.('[data-zhext-owned]'))return;const entry=[...paragraphs.entries()].find(([,rec])=>rec.el===el||rec.el.contains(e.target));if(!entry)return;const [paragraphId,rec]=entry;const pos=offsetInClean(rec.el,e.clientX,e.clientY);if(!pos)return;const token=tokenAt(rec,pos.at);if(!token)return;e.preventDefault();emitClick(paragraphId,token,rec.data.lexicon?.[token.w]);},{signal:eventController.signal});
 const mo=new MutationObserver(records=>{if(document.querySelector('input[type="password"]')){stop();chrome.runtime.sendMessage({type:'STOP',docId}).catch(()=>{});return;}if((location.origin+location.pathname)!==sitePath){stop();chrome.runtime.sendMessage({type:'STOP',docId}).finally(()=>chrome.runtime.sendMessage({type:'START_BOOTSTRAP'})).catch(()=>{});return;}if(records.every(r=>owned(r.target)||r.target.closest?.('.zhext-v5-token')||[...r.addedNodes,...r.removedNodes].every(n=>n.nodeType===1&&(owned(n)||n.classList?.contains('zhext-v5-token')))))return;if(!scanTimer)scanTimer=setTimeout(()=>{scanTimer=0;observe()},650)});function stop(){if(stopped)return;stopped=true;window.__zhextBall?.destroy();window.__zhextBootstrap=false;window.__zhextContent=false;eventController.abort();clearTimeout(scanTimer);clearTimeout(promotionTimer);clearTimeout(waiting._drainWake);waiting._drainWake=null;pendingPromotions.clear();partialRequests.clear();ioRef?.disconnect();viewportRef.disconnect();pendingRetry.clear();for(const timer of recoveryTimers)clearTimeout(timer);recoveryTimers.clear();for(const [timer,resolve]of retryWaits){clearTimeout(timer);resolve();}retryWaits.clear();for(const job of waiting)job.resolve?.('stopped');waiting.length=0;chrome.storage.onChanged.removeListener(onStorageChange);chrome.runtime.onMessage.removeListener(onRuntimeMessage);mo.disconnect();document.querySelectorAll('.zhext-v5-token').forEach(e=>e.replaceWith(document.createTextNode(e.textContent)));document.querySelectorAll('[data-zhext-owned]').forEach(e=>e.remove());}mo.observe(document.documentElement,{childList:true,subtree:true});observe();if(typeof window!=='undefined'&&window.addEventListener){window.addEventListener('beforeunload',stop,{signal:eventController.signal});window.addEventListener('pagehide',stop,{signal:eventController.signal});}
 function applyWordStates(){document.querySelectorAll('.zhext-v5-token').forEach(e=>{e.dataset.wordState=wordStates[e.dataset.key]?.state||'';});}function onStorageChange(changes,area){if(area!=='local')return;if(changes['v5.bilingualOn']){const on=changes['v5.bilingualOn'].newValue!==false;if(document.documentElement){document.documentElement.dataset.zhextBilingual=on?'on':'off';document.documentElement.style.setProperty('--zhext-translation-display',on?'block':'none');}if(!on){document.querySelectorAll('[data-zhext-owned]').forEach(h=>{const st=h.shadowRoot?.querySelector('.status');if(st&&(st.textContent==='翻译中…'||st.textContent==='排队中…'))st.textContent='';});}if(on){ensureNearViewportQueued();drain();}}if(changes.debugTiming)debugTiming=changes.debugTiming.newValue===true;if(changes['v5.wordStates']){wordStates=changes['v5.wordStates'].newValue||{};applyWordStates();}}function onRuntimeMessage(m){if((m.type==='PARAGRAPH_PARTIAL'||m.type==='PARAGRAPH_ALIGNED')&&m.docId===docId){partialRequests.get(m.paragraphId)?.receive(m);return;}if(m.type==='PANEL_HOVER'&&m.tokenIds)active(m.tokenIds,m.paragraphId);if(m.type==='STOP')stop();}chrome.storage.onChanged.addListener(onStorageChange);chrome.runtime.onMessage.addListener(onRuntimeMessage);void (async()=>{const got=await chrome.storage.local.get('v5.wordStates');wordStates=got['v5.wordStates']||{};applyWordStates();})().catch(()=>{});
})();

importScripts('lib/cedict-clean.js','lib/align-pack.js','lib/zh-simplify.js','lib/wordmap.min.js','lib/local-align.js');
const DEFAULT_PROXY = 'https://contextual-proxy.adark7.workers.dev';
const SENSITIVE = ['icbc.com.cn','ccb.com','boc.cn','abchina.com','cmbchina.com','alipay.com','paypal.com','mail.google.com','outlook.live.com','mail.qq.com','mail.163.com','nhs.uk','mayoclinic.org','12306.cn'];
const safeHosts = ['127.0.0.1:8787','localhost:8787'];const LIVE_HOST = new URL(DEFAULT_PROXY).host;const proxyAllowed=u=>!u.username&&!u.password&&((u.protocol==='https:'&&u.host===LIVE_HOST)||(u.protocol==='http:'&&safeHosts.includes(u.host)));
// Separate translate/align queues: align never starts while any admitted translate is pending, and never shares translate slots/quota.
const docs = new Map();let activeRequests=0;const activePerTab=new Map();const alignStarts=[],translateStarts=[],backgroundStarts=[];const MAX_TRANSLATE_INFLIGHT=8,BACKGROUND_INFLIGHT=6,ALIGN_MAX_INFLIGHT=2,TRANSLATE_GAP=150,ALIGN_GAP=150,ALIGN_TIMEOUT_MS=35000,TRANSLATE_WINDOW=56,ALIGN_WINDOW=28,TRANSLATE_BATCH_MAX=3,TRANSLATE_BATCH_CHARS=1200;let translateVisibleInflight=0,translateBgInflight=0,alignInflight=0,lastTranslateAt=-Infinity,lastAlignAt=-Infinity,pumpTimer=null;const translateQueue=[],alignQueue=[],inflightBatches=new Set(),alignBackoffs=new Set();
const queueFor=job=>job.kind==='translate'?translateQueue:alignQueue;
const translatePending=()=>translateQueue.length>0||translateVisibleInflight+translateBgInflight>0||[...alignBackoffs].some(e=>e.job.kind==='translate');
// Retain only active requests, including admission/settings/dictionary waits. No stale promotion IDs.
const pendingParagraphs=new Map(),deferredParagraphs=new Map();let alignPausedUntil=0;
const sameParagraph=(a,b)=>a.docId===b.docId&&a.paragraphId===b.paragraphId&&a.hash===b.hash;
function promoteParagraph(msg,sender){const tabId=sender.tab?.id;if(!Number.isInteger(tabId)||sender.frameId!==0||typeof msg.docId!=='string'||typeof msg.paragraphId!=='string')return;
 let changed=false;
 for(const pending of pendingParagraphs.get(tabId)||[])if(sameParagraph(pending,msg)){pending.priority='visible';pending.promoted=true;changed=true;}
 for(const job of [...translateQueue,...[...alignBackoffs].map(entry=>entry.job)].filter(j=>j.kind==='translate'))if(job.sender.tab?.id===tabId&&sameParagraph(job.msg,msg)&&job.priority==='background'){job.priority='visible';job.single=true;changed=true;}
 for(const batch of inflightBatches)if(batch.kind==='translate')for(const job of batch.jobs)if(job.sender.tab?.id===tabId&&sameParagraph(job.msg,msg)){job.priority='visible';changed=true;}
 if(changed)pump();}
function cancelPrefetch(sender,msg={}){const tabId=sender.tab?.id;if(!Number.isInteger(tabId)||sender.frameId!==0)return;
 const cancelled=()=>Object.assign(new Error('cancelled'),{code:'cancelled'}),keep=Array.isArray(msg.keepParagraphs)?msg.keepParagraphs:[];
 for(const pending of pendingParagraphs.get(tabId)||[])if(pending.priority==='background'&&!pending.promoted)pending.cancelled=true;
 for(const entry of alignBackoffs)if(entry.job.sender.tab?.id===tabId&&entry.job.priority==='background'){clearTimeout(entry.timer);alignBackoffs.delete(entry);entry.job.reject(cancelled());}
 for(let i=translateQueue.length-1;i>=0;i--)if(translateQueue[i].sender.tab?.id===tabId&&translateQueue[i].priority==='background'){const [job]=translateQueue.splice(i,1);job.reject(cancelled());}
 for(let i=alignQueue.length-1;i>=0;i--){const job=alignQueue[i];if(job.sender.tab?.id!==tabId)continue;if(job.priority==='background'){alignQueue.splice(i,1);const original=[...inflightBatches].flatMap(b=>b.jobs).find(j=>j.promotedCopy&&j.sender.tab?.id===tabId&&sameParagraph(j.msg,job.msg));if(original){original.promotedCopy=false;continue;}job.reject(cancelled());continue;}if(job.priority==='visible'&&!keep.some(p=>sameParagraph(job.msg,p))){job.priority='background';job.msg.priority='background';job.msg.promoted=false;}}
 for(const batch of inflightBatches)if(batch.isBackground&&batch.jobs[0].sender.tab?.id===tabId&&!batch.jobs.some(j=>j.priority==='visible'||j.msg.promoted||keep.some(p=>sameParagraph(j.msg,p))))batch.controller.abort(cancelled());
 for(const [key,pending] of [...deferredParagraphs]){if(pending.sender.tab?.id!==tabId||keep.some(p=>sameParagraph(pending.msg,p)))continue;if(pending.msg.priority==='background'&&!pending.msg.promoted&&!pending.alignRequested){clearTimeout(pending.timer);deferredParagraphs.delete(key);continue;}if(pending.msg.priority==='visible'||pending.msg.promoted){pending.msg.priority='background';pending.msg.promoted=false;clearTimeout(pending.timer);pending.timer=null;}}
 pump();}
// Diagnostics use one cached switch: no per-request clock reads or log payloads while disabled.
let debugTiming=false,localAlignOnly=false,localAlignFallback=false;void chrome.storage.local.get({debugTiming:false,localAlignOnly:false,localAlignFallback:false}).then(s=>{debugTiming=s.debugTiming===true;localAlignOnly=s.localAlignOnly===true;localAlignFallback=s.localAlignFallback===true;}).catch(()=>{});
chrome.storage.onChanged?.addListener((changes,area)=>{if(area!=='local')return;if(changes.debugTiming)debugTiming=changes.debugTiming.newValue===true;if(changes.localAlignOnly)localAlignOnly=changes.localAlignOnly.newValue===true;if(changes.localAlignFallback)localAlignFallback=changes.localAlignFallback.newValue===true;});
// Keep paragraph admission caps; network concurrency is owned by the translate/align schedulers.
async function acquire(tabId){while(activeRequests>=48||(activePerTab.get(tabId)||0)>=44)await new Promise(r=>setTimeout(r,40));activeRequests++;activePerTab.set(tabId,(activePerTab.get(tabId)||0)+1);return()=>{activeRequests--;const n=(activePerTab.get(tabId)||1)-1;if(n)activePerTab.set(tabId,n);else activePerTab.delete(tabId);};}
let dictPromise;
const uuid = () => crypto.randomUUID();
const normHost = h => String(h).toLowerCase().replace(/^www\./,'');
function unsafe(url, password) {
  let u; try { u = new URL(url); } catch { return '此页暂不可用'; }
  const h=normHost(u.hostname), labels=h.split('.');
  if (!['http:','https:'].includes(u.protocol) || u.username || u.password) return '此页暂不可用';
  if (u.protocol !== 'https:') return '此页暂不可用';
  if (h==='localhost'||h.endsWith('.local')||h.endsWith('.internal')||labels.length<2||/^\d{1,3}(\.\d{1,3}){3}$/.test(h)||h.includes(':')) return '此页暂不可用';
  if (SENSITIVE.some(x=>h===x||h.endsWith('.'+x))||labels.some(x=>['bank','banking','pay','payment','mail','health','medical'].includes(x))||h.endsWith('.gov')||h.endsWith('.gov.cn')||/(^|\/)(login|signin|auth|oauth|password|checkout)(\/|$)/i.test(u.pathname)||password) return '敏感页面已拦截';
  return '';
}

async function settings(){return await chrome.storage.local.get({proxyUrl:DEFAULT_PROXY,excludedHosts:[],localAlignOnly:false,localAlignFallback:false});}
async function dictionary(){if(!dictPromise)dictPromise=(async()=>{const dict=await fetch(chrome.runtime.getURL('data/zh-dict.json')).then(r=>r.json());try{const extra=await fetch(chrome.runtime.getURL('data/zh-extra.json')).then(r=>r.json());for(const [w,ex]of Object.entries(extra||{})){if(!dict[w])dict[w]=[0,0,[ex.pinyin||'',ex.gloss||'参考释义','']];}}catch{}try{tradIndexCache=await fetch(chrome.runtime.getURL('data/zh-trad-index.json')).then(r=>r.json());}catch{tradIndexCache={};}return dict;})();return dictPromise;}
let tradIndexCache=null;
function headKey(word,dict){if(dict[word])return word;const via=tradIndexCache&&tradIndexCache[word];if(via&&dict[via])return via;let simp=word;try{simp=ZX_SIMPLIFY.toSimplified(word)}catch{}if(dict[simp])return simp;return null;}
function segment(text,dict){const seg=new Intl.Segmenter('zh',{granularity:'word'});const inDict=w=>Boolean(headKey(w,dict));const isHan=s=>/\p{Script=Han}/u.test(s);const pieces=[];let han=null;const flushHan=()=>{if(!han)return;let i=0;const base=han.s,str=han.t;while(i<str.length){let found='';for(let n=Math.min(8,str.length-i);n>0;n--){const w=str.slice(i,i+n);if(inDict(w)){found=w;break;}}if(!found)found=Array.from(str.slice(i))[0];pieces.push({w:found,s:base+i,e:base+i+found.length});i+=found.length;}han=null;};for(const part of seg.segment(text)){const hanWord=part.isWordLike&&isHan(part.segment);if(hanWord){if(han&&han.s+han.t.length===part.index)han.t+=part.segment;else{flushHan();han={s:part.index,t:part.segment};}continue;}flushHan();if(!part.isWordLike){pieces.push({w:part.segment,s:part.index,e:part.index+part.segment.length});continue;}let i=0;while(i<part.segment.length){let found='';for(let n=Math.min(8,part.segment.length-i);n>0;n--){const w=part.segment.slice(i,i+n);if(inDict(w)){found=w;break;}}if(!found)found=Array.from(part.segment.slice(i))[0];pieces.push({w:found,s:part.index+i,e:part.index+i+found.length});i+=found.length;}}flushHan();return pieces.map((x,i)=>({...x,i}));}
function lookup(word,dict){const key=headKey(word,dict);const row=key?dict[key]:null;if(!row)return {word,pinyin:'',gloss:'释义待确认',hsk:0,measure:''};const clean=typeof ZX_CEDICT!=='undefined'&&ZX_CEDICT.cleanGloss?g=>ZX_CEDICT.cleanGloss(g).join('；'):g=>String(g||'');const entries=row.slice(2,5).map(x=>({pinyin:x[0]||'',gloss:clean(x[1]||''),measure:x[2]||''}));return {word,hsk:row[0]||0,freqRank:row[1]||0,...(entries[0]||{pinyin:'',gloss:'释义待确认',measure:''}),entries};}

// Accept both proxy error envelopes; Retry-After is seconds or an HTTP date.
function proxyError(data,response){const detail=data.error&&typeof data.error==='object'?data.error:data,code=detail.code||'proxy_error',raw=response.headers?.get('Retry-After'),retryAfter=raw&&/^\d+$/.test(raw)?Number(raw):raw?Math.max(0,Math.ceil((Date.parse(raw)-Date.now())/1000)):0;const message=code==='daily_cap'?'今天的 AI 额度用完了，明早 8 点恢复':code==='quota_exhausted'?'今日 AI 额度已用完，北京时间 08:00 重置':code==='rate_limit'?'请求较多，请稍后重试':detail.message||'代理请求失败';return Object.assign(new Error(message),{code,status:response.status,retryAfter:Number.isFinite(retryAfter)?retryAfter:0});}
async function proxy(path,payload,settingsValue,timing=null,installValue=null,batchSignal=null){const base=new URL(settingsValue.proxyUrl||DEFAULT_PROXY);if(!proxyAllowed(base))throw new Error('代理地址仅支持 Contextual 云端代理或本机 8787 端口');const headers={'content-type':'application/json','x-install-id':(installValue||await installId()),'x-request-id':uuid()},trace=path==='/v1/align'&&debugTiming&&timing;let startedAt=trace?Date.now():0,status=0,errorCode='';try{const response=await fetch(base.href.replace(/\/$/,'')+path,{method:'POST',headers,body:JSON.stringify(payload),redirect:'error',signal:batchSignal?AbortSignal.any([batchSignal,AbortSignal.timeout(path==='/v1/translate'?20000:ALIGN_TIMEOUT_MS)]):AbortSignal.timeout(path==='/v1/align'?ALIGN_TIMEOUT_MS:path==='/v1/translate'?20000:100000)});if(trace)status=response.status;const data=await response.json().catch(err=>{if(path==='/v1/align'&&(response.ok||response.status>=500)&&['TimeoutError','AbortError','TypeError'].includes(err.name))throw err;return {};});if(batchSignal?.aborted)throw batchSignal.reason;if(!response.ok)throw proxyError(data,response);return data;}catch(err){if(batchSignal?.aborted&&batchSignal.reason?.code==='cancelled')err=batchSignal.reason;if(path==='/v1/align'||path==='/v1/translate')err=alignError(err);if(trace)errorCode=err.code||err.name||'error';throw err;}finally{if(trace){const now=Date.now();console.log('[zhext-timing]',JSON.stringify({timestamp:new Date(now).toISOString(),tabId:timing.tabId,queueWaitMs:timing.queueWaitMs,requestMs:now-startedAt,status,errorCode,activeRequests,alignLast60s:alignStarts.filter(t=>t>now-60000).length,batchSize:timing.batchSize}));}}}
// Wrap DOMExceptions: their numeric, read-only code must never become a proxy code.
function alignError(err){if(err.code==='cancelled')return err;if(['TimeoutError','AbortError'].includes(err.name))return Object.assign(new Error('翻译请求超时，正在自动重试'),{code:'timeout'});if(err.name==='TypeError')return Object.assign(new Error('网络连接失败，请稍后重试'),{code:'network'});return err;}
function transientAlign(err){const code=String(err?.code||'');if(['rate_limit','daily_cap','quota_exhausted','cancelled','sensitive','excluded'].includes(code)||err?.status>=400&&err.status<500)return false;return ['timeout','network','proxy_error','proxy_unreachable'].includes(code)||err?.status>=500||/^5\d\d$/.test(code)||/^upstream(?:_|$)/.test(code);}
function localAlignPayload(tokens,translation,lexicon){return ZX_LOCAL_ALIGN.align({tokens,translation:translation||'',lexicon:lexicon||{},threshold:ZX_LOCAL_ALIGN.DEFAULT_THRESHOLD});}
function applyLocalAlign(result,aligned,{keepDailyCap=false}={}){Object.assign(result,{links:aligned.links||[],groups:aligned.groups||[],partial:Boolean(aligned.partial),missing:Array.isArray(aligned.missing)?aligned.missing:[],status:'ok',alignmentReady:true,error:keepDailyCap?{code:'daily_cap',message:'今天的 AI 额度用完了，明早 8 点恢复'}:null,local:true,localAlignLabel:aligned.localAlignLabel||'本地对齐（参考）',alignedAt:Date.now()});if(keepDailyCap)result.dailyCap=true;return result;}
function applyPartialCapNoLocal(result){Object.assign(result,{links:[],groups:[],partial:true,missing:[],status:'ok',alignmentReady:true,error:null,local:false,localAlignLabel:'',alignedAt:Date.now()});delete result.dailyCap;return result;}function wordLocalAlignLabel(p,tokenId){const label=p?.localAlignLabel||'';if(!label)return '';const id=String(tokenId??'');return (p.links||[]).some(l=>String(l.t)===id&&l.e)?label:'';}
function lightStem(w){const s=String(w||'').toLowerCase();if(s.length<=3)return s;if(s.endsWith('ies')&&s.length>4)return s.slice(0,-3)+'y';if(s.endsWith('ing')&&s.length>5)return s.slice(0,-3);if(s.endsWith('ed')&&s.length>4)return s.slice(0,-2);if(s.endsWith('es')&&s.length>4)return s.slice(0,-2);if(s.endsWith('s')&&!s.endsWith('ss')&&s.length>3)return s.slice(0,-1);return s;}
function glossContentSenses(entry){const gloss=String(entry?.gloss||(entry?.entries&&entry.entries[0]?.gloss)||'');const stop=new Set(['the','and','for','with','from','that','this','are','was','were','has','have','had','not','but','its','his','her','who','whom','which','into','onto','over','under','than','then','also','only','just','like','such','other','their','them','they','you','your','our','out','any','all','can','may','more','most','some','very','era','title','name','personal','princely','reigned','sixth','bound','form','used','before','after','verb','indicate','action','progress','sb','sth','located','abbr','to','be','a','an','of','is','or','on','in','at','by','as','it','if','so','up','do','did','does','been','being','will','would','could','should','shall','upon','about']);const senses=[];for(const part of gloss.split(/[;；]/)){const cleaned=part.replace(/\([^)]*\)/g,' ').replace(/\[[^\]]*\]/g,' ').replace(/[^\p{L}\p{N}\s'-]/gu,' ').replace(/\s+/g,' ').trim();if(!cleaned)continue;const toks=(cleaned.match(/[A-Za-z][A-Za-z'-]{1,}/g)||[]).map(t=>t.toLowerCase()).filter(w=>!stop.has(w)&&w.length>1);if(toks.length)senses.push(toks);}return senses;}
// Function-word ZH whose gloss EN is rarely literal; allow only a small EN allowlist (never arbitrary content words like "cold").
const FUNC_ZH_GATE=new Set(['在','的','了','中','上','下','与','與','和','及','或','把','被','从','從','向','对','對','给','給','跟','比','也','都','就','还','還','又','而','并','並','或是','以及']);
const FUNC_EN_GATE=new Set(['at','in','on','of','for','from','by','as','with','into','onto','upon','about','and','or','also','too','then','than']);
const FUNC_EN_FOR_ZH={
 '在':new Set(['at','in','on']),
 '从':new Set(['from']),
 '從':new Set(['from']),
 '对':new Set(['to','for','toward','towards']),
 '對':new Set(['to','for','toward','towards']),
 '给':new Set(['to','for']),
 '給':new Set(['to','for']),
 '向':new Set(['to','toward','towards','toward']),
 '和':new Set(['and','with']),
 '与':new Set(['and','with']),
 '與':new Set(['and','with']),
 '及':new Set(['and']),
 '或':new Set(['or']),
 '把':new Set(['ba']),
 '被':new Set(['by']),
 '的':new Set(['of',"s"]),
 '了':new Set([]),
 '中':new Set(['in','among','during']),
 '上':new Set(['on','above','up']),
 '下':new Set(['under','below','down']),
 '比':new Set(['than']),
 '也':new Set(['also','too']),
 '都':new Set(['all','both']),
 '就':new Set(['then','just']),
 '还':new Set(['still','also']),
 '還':new Set(['still','also']),
 '又':new Set(['again','also']),
 '而':new Set(['and','but']),
 '并':new Set(['and']),
 '並':new Set(['and']),
 '或是':new Set(['or']),
 '以及':new Set(['and']),
 '跟':new Set(['with','and']),
};
function glossCapStopword(w){return /^(?:the|a|an|and|or|of|to|in|on|for|with|from|by|as|at|into|onto|upon|that|this|its|his|her|their|them|they|you|your|our|out|any|all|can|may|had|has|have|not|but|than|then|also|only|just|was|were|is|are|be|been|being)$/i.test(String(w||''));}
function glossContentWords(entry){const gloss=String(entry?.gloss||(entry?.entries&&entry.entries[0]?.gloss)||'');const words=[];const seen=new Set();for(const part of gloss.split(/[;；]/)){const cleaned=part.replace(/\([^)]*\)/g,' ').replace(/\[[^\]]*\]/g,' ').replace(/[^\p{L}\p{N}\s'-]/gu,' ').replace(/\s+/g,' ').trim();if(!cleaned)continue;for(const w of(cleaned.match(/[A-Za-z][A-Za-z'-]{1,}/g)||[])){const low=w.toLowerCase();if(glossCapStopword(low)||low.length<2||seen.has(low))continue;seen.add(low);words.push(low);}}return words;}
function properNounGlossOverlap(cur,entry){// Capitalised tokens vs gloss content words (stopwords stripped, whole-word/stem).
 // Sentence-initial = first char of highlight (trimmed span). Stopword capitals (The/A/An) never pass.
 // Non-stopword proper nouns (Qianlong) pass even when sentence-initial if they whole-word match gloss.
 const glossWords=glossContentWords(entry);if(!glossWords.length)return false;const glossSet=new Set(glossWords);const glossStems=new Set(glossWords.map(lightStem));const re=/[A-Z][A-Za-z'-]{2,}/g;let m;while((m=re.exec(cur))){const low=m[0].toLowerCase();if(glossCapStopword(low))continue;if(glossSet.has(low)||glossStems.has(lightStem(low)))return true;}return false;}
function glossPhraseInHighlight(curToks,phraseToks){if(!phraseToks.length||curToks.length<phraseToks.length)return false;for(let i=0;i<=curToks.length-phraseToks.length;i++){if(phraseToks.every((t,j)=>curToks[i+j]===t||lightStem(curToks[i+j])===lightStem(t)))return true;}return false;}
function glossOverlapHighlight(e,entry,zhWord){const cur=String(e||'').trim();if(!cur)return false;const curToks=(cur.match(/[A-Za-z][A-Za-z'-]{1,}/g)||[]).map(t=>t.toLowerCase());const curStems=new Set(curToks.map(lightStem));if(zhWord&&FUNC_ZH_GATE.has(String(zhWord))){const allow=FUNC_EN_FOR_ZH[String(zhWord)]||FUNC_EN_GATE;if(curToks.length===1&&curToks.some(t=>allow.has(t)||allow.has(lightStem(t))))return true;/* still allow real gloss overlap below */}
const senses=glossContentSenses(entry);if(!senses.length){if(properNounGlossOverlap(cur,entry))return true;return highlightUseful(cur);}
for(const toks of senses){if(toks.length===1){const t=toks[0],st=lightStem(t);// Single-token sense must not accept a multi-word highlight via head-only (茶→"tea plant").
if(curToks.length===1&&curStems.has(st))return true;// teahouse ↔ "Tea houses": joined tokens + explicit plural suffix only (no substring)
const joined=curToks.join('');if(joined===t||joined===t+'s'||joined===t+'es'||t===joined+'s'||t===joined+'es')return true;if(lightStem(joined)===st||lightStem(joined)===t)return true;continue;}
  // Multi-token sense: full phrase, or single-token highlight matching the head (根據→According from "according to").
  const head=toks[0],headStem=lightStem(head);if(glossPhraseInHighlight(curToks,toks.slice(0,3)))return true;if(curToks.length===1&&(curStems.has(headStem)))return true;}
if(properNounGlossOverlap(cur,entry))return true;return false;}
function collectGlossHits(translation,anchor,clamp){if(!translation||!anchor)return [];const lower=translation.toLowerCase();const base=String(anchor).toLowerCase();const needles=[base];if(!base.includes(' ')&&base.length>=6){for(let i=3;i<=base.length-3;i++)needles.push(base.slice(0,i)+' '+base.slice(i));}const lo=clamp?clamp[0]:0,hi=clamp?clamp[1]:translation.length;const hits=[];const seen=new Set();for(const needle of needles){let from=lo;while(from<=hi){const at=lower.indexOf(needle,from);if(at<0||at>=hi)break;if(at+needle.length>hi){from=at+1;continue;}const before=at===0?'':translation[at-1];let end=at+needle.length;while(end<translation.length&&end<hi&&/[A-Za-z]/.test(translation[end]))end++;const after=translation[end]||'';const boundary=ch=>!ch||/[^A-Za-z0-9]/.test(ch);if(boundary(before)&&boundary(after)){const key=at+':' +end;if(!seen.has(key)){seen.add(key);hits.push([at,end]);}}from=at+1;}}return hits;}
function locateGlossHighlight(translation,entry,hintSpan){const anchors=glossAnchors(entry);if(!translation||!anchors.length)return null;const hint=Array.isArray(hintSpan)?hintSpan[0]:null;const clamp=enSentenceBounds(translation,hint??0);const phrases=anchors.filter(a=>/\s/.test(a));const pool=[...phrases,...anchors.filter(a=>!/\s/.test(a))];// Re-locate only when a gloss anchor occurs EXACTLY ONCE in the current EN sentence (enSentenceBounds). 0 or >1 → no highlight.
for(const a of pool){const hits=collectGlossHits(translation,a,clamp);if(hits.length!==1)continue;const trimmed=trimEnHighlight(translation,hits[0]);return {e:translation.slice(trimmed[0],trimmed[1]),span:trimmed};}return null;}
function hasLongerCompoundNeighbor(p,zhWord){const w=String(zhWord||'');if(!w||!p)return false;return (p.tokens||[]).some(t=>typeof t?.w==='string'&&t.w.length>w.length&&t.w.startsWith(w));}
function locateUniqueShortGloss(translation,entry,hintSpan){const anchors=(glossAnchors(entry)||[]).filter(a=>a&&!/\s/.test(a));if(!translation||!anchors.length)return null;const hint=Array.isArray(hintSpan)?hintSpan[0]:null;const clamp=enSentenceBounds(translation,hint??0);for(const a of anchors){const hits=collectGlossHits(translation,a,clamp);if(hits.length!==1)continue;const trimmed=trimEnHighlight(translation,hits[0]);return {e:translation.slice(trimmed[0],trimmed[1]),span:trimmed};}return null;}
function sanitizeFocusLink(result,tokenId,entry,zhWord){if(!result||!Array.isArray(result.links)||tokenId==null)return;const id=String(tokenId);const idx=result.links.findIndex(l=>String(l.t)===id);if(idx<0)return;const link=result.links[idx];if(!link?.e)return;/* partial+待确认: never promote via gloss re-locate */if(result.partial&&link.status==='待确认')return;const word=zhWord||entry?.word||'';const multi= /\s/.test(String(link.e).trim());if(multi&&hasLongerCompoundNeighbor(result,word)){const short=locateUniqueShortGloss(result.translation||'',entry,link.span);if(short&&glossOverlapHighlight(short.e,entry,word)){result.links[idx]={...link,e:short.e,span:short.span,status:'ok'};return;}result.links[idx]={...link,e:'',span:null,status:link.status==='ok'?'待确认':(link.status||'待确认')};return;}if(glossOverlapHighlight(link.e,entry,word))return;const found=locateGlossHighlight(result.translation||'',entry,link.span);if(found&&glossOverlapHighlight(found.e,entry,word)){result.links[idx]={...link,e:found.e,span:found.span,status:'ok'};return;}result.links[idx]={...link,e:'',span:null,status:link.status==='ok'?'待确认':(link.status||'待确认')};}
function wordHighlight(p,tokenId,entry,zhWord){const raw=(p?.links||[]).find(l=>String(l.t)===String(tokenId??''));if(p?.partial&&raw&&(raw.status==='待确认'||!raw.e))return {highlightEn:'',highlightSpan:null};const link=raw&&raw.e?raw:null;if(!link)return {highlightEn:'',highlightSpan:null};const word=zhWord||entry?.word||'';const multi=/\s/.test(String(link.e).trim());if(multi&&hasLongerCompoundNeighbor(p,word)){const short=locateUniqueShortGloss(p?.translation||'',entry,link.span);if(short&&(!entry||glossOverlapHighlight(short.e,entry,word)))return {highlightEn:short.e,highlightSpan:short.span};return {highlightEn:'',highlightSpan:null};}if(!entry||glossOverlapHighlight(link.e,entry,word))return {highlightEn:link.e,highlightSpan:Array.isArray(link.span)?link.span:null};const found=locateGlossHighlight(p?.translation||'',entry,link.span);if(found&&glossOverlapHighlight(found.e,entry,word))return {highlightEn:found.e,highlightSpan:found.span};return {highlightEn:'',highlightSpan:null};}

function zhSentenceBounds(text, at){let a=Math.max(0,at|0),b=a;while(a>0&&!/[。！？；\n]/.test(text[a-1]))a--;while(b<text.length&&!/[。！？；\n]/.test(text[b]))b++;if(b<text.length)b++;return [a,b];}
function enSentenceBounds(text, hint){if(!text)return [0,0];const marks=[];for(let i=0;i<text.length;i++)if(/[.!?]/.test(text[i])&&(i+1>=text.length||/\s/.test(text[i+1])))marks.push(i+1);const ends=[0,...marks.filter(x=>x>0&&x<text.length),text.length];let best=[0,text.length],bestD=Infinity;const h=hint==null?0:Number(hint)||0;for(let i=0;i<ends.length-1;i++){let a=ends[i],b=ends[i+1];const mid=(a+b)/2,d=Math.abs(mid-h);if(d<bestD){bestD=d;best=[a,b];}}let [a,b]=best;while(a<b&&/\s/.test(text[a]))a++;while(b>a&&/\s/.test(text[b-1]))b--;return [a,b];}
function alignWindowForClick(paragraph,fullTokens,translation,focusTokenId){const tokens=Array.isArray(fullTokens)?fullTokens:[];if(!paragraph||!tokens.length)return null;const focus=tokens.find(t=>String(t.i??t.id)===String(focusTokenId));if(!focus||focus.s==null)return null;let [zs,ze]=zhSentenceBounds(paragraph,focus.s);let win=tokens.filter(t=>t.s!=null&&t.s<ze&&t.e>zs);// Long ZH sentences keep coarse maps; shrink to ，/、 clause when window is large.
if(win.length>36||(ze-zs)>90){let a=focus.s,b=focus.e??focus.s;while(a>zs&&!/[，、；]/.test(paragraph[a-1]))a--;while(b<ze&&!/[，、；。！？]/.test(paragraph[b]))b++;if(b<ze&&/[，、；。！？]/.test(paragraph[b]))b++;const clause=tokens.filter(t=>t.s!=null&&t.s<b&&t.e>a);if(clause.length>=1){zs=a;ze=b;win=clause;}}
if(!win.length)return null;// Full-paragraph ZH window: keep authority translation verbatim (no EN trim/window).
if(zs===0&&ze>=paragraph.length)return null;const zh=paragraph.slice(zs,ze);const hintEn=Math.round(((focus.s-zs)/Math.max(1,ze-zs))*(translation||'').length);const [es,ee]=enSentenceBounds(translation||'',hintEn);const enSlice=(translation||'').slice(es,ee);// Preserve authority verbatim when the EN window covers the whole translation (trim-equal).
if(enSlice.trim()===(translation||'').trim())return null;const en=enSlice.trim()||translation||'';const payload=win.map((t,i)=>({id:String(t.i),t:t.w||t.t}));return {paragraph:zh,tokens:payload,translation:en,enOffset:es,globalIds:win.map(t=>String(t.i)),focusLocal:win.findIndex(t=>String(t.i)===String(focusTokenId))};}
function mergeAlignLinks(prev,incoming,enOffset=0){const byId=new Map((prev||[]).filter(l=>l&&l.e).map(l=>[String(l.t),{...l}]));for(const l of incoming||[]){if(!l||!l.e)continue;const span=Array.isArray(l.span)?[l.span[0]+(enOffset||0),l.span[1]+(enOffset||0)]:l.span;byId.set(String(l.t),{...l,span,e:l.e});}return [...byId.values()];}
function highlightUseful(e){const t=String(e||'').trim();if(t.length<2)return false;if(/^(the|a|an|of|to|in|on|and|or|for)$/i.test(t))return false;return true;}
// Repair wrong-clause AI spans when lexicon gloss English appears elsewhere in the translation.
function glossAnchors(entry){const gloss=String(entry?.gloss||(entry?.entries&&entry.entries[0]?.gloss)||'');const stop=new Set(['the','and','for','with','from','that','this','are','was','were','has','have','had','not','but','its','his','her','who','whom','which','into','onto','over','under','than','then','also','only','just','like','such','other','their','them','they','you','your','our','out','any','all','can','may','more','most','some','very','era','title','name','personal','princely','reigned','sixth','to','be','a','an','of','is','or','on','in','at','by','as','it','if','so','up','do','did','does','been','being','will','would','could','should','shall','upon','about']);const phrases=[];const words=[];const seen=new Set();for(const part of gloss.split(/[;；]/)){const cleaned=part.replace(/\([^)]*\)/g,' ').replace(/\[[^\]]*\]/g,' ').replace(/[^\p{L}\p{N}\s'-]/gu,' ').replace(/\s+/g,' ').trim();if(!cleaned)continue;const toks=(cleaned.match(/[A-Za-z][A-Za-z'-]{1,}/g)||[]).filter(w=>!stop.has(w.toLowerCase()));if(toks.length>=2){const phrase=toks.slice(0,3).join(' ');const pk=phrase.toLowerCase();if(!seen.has(pk)){seen.add(pk);phrases.push(phrase);}}for(const w of toks){const key=w.toLowerCase();if(seen.has(key))continue;seen.add(key);words.push(w);}}return [...phrases,...words].slice(0,6);}
function locateGlossSpan(translation,anchor,hintStart,clamp){if(!translation||!anchor)return null;const lower=translation.toLowerCase();const base=String(anchor).toLowerCase();const needles=[base];if(!base.includes(' ')&&base.length>=6){for(let i=3;i<=base.length-3;i++)needles.push(base.slice(0,i)+' '+base.slice(i));}const lo=clamp?clamp[0]:0,hi=clamp?clamp[1]:translation.length;const hits=[];for(const needle of needles){let from=lo;while(from<=hi){const at=lower.indexOf(needle,from);if(at<0||at>=hi)break;if(at+needle.length>hi){from=at+1;continue;}const before=at===0?'':translation[at-1];let end=at+needle.length;while(end<translation.length&&end<hi&&/[A-Za-z]/.test(translation[end]))end++;const after=translation[end]||'';const boundary=ch=>!ch||/[^A-Za-z0-9]/.test(ch);if(boundary(before)&&boundary(after))hits.push([at,end]);from=at+1;}}if(!hits.length)return null;if(hintStart==null||!Number.isFinite(hintStart))return hits[0];let best=hits[0],bestD=Math.abs(hits[0][0]-hintStart);for(const h of hits){const d=Math.abs(h[0]-hintStart);if(d<bestD){best=h;bestD=d;}}return best;}
function trimEnHighlight(translation,span){if(!translation||!Array.isArray(span)||span.length!==2)return span;let a=span[0]|0,b=span[1]|0;if(a<0||b<=a||b>translation.length)return span;const func=/^(?:the|a|an|of|to|in|on|and|or|for|was|were|is|are|be|been|being|by|with|from|as|at|into|that|this|its|his|her|their|them|they|you|your|our|out|any|all|can|may|had|has|have|not|but|than|then|also|only|just)$/i;const slice=()=>translation.slice(a,b);// Trim trailing / leading function words (never keep "… was").
for(let guard=0;guard<8;guard++){const s=slice().trimEnd();const m=s.match(/^(.*?)(\s+)(\S+)$/);if(!m||!func.test(m[3]))break;b=a+m[1].length;while(b>a&&/\s/.test(translation[b-1]))b--;}for(let guard=0;guard<8;guard++){const s=slice().trimStart();const m=s.match(/^(\S+)(\s+)(.*)$/);if(!m||!func.test(m[1]))break;const lead=slice().match(/^\s*/)?.[0].length||0;const firstLen=m[1].length;a=a+lead+firstLen;while(a<b&&/\s/.test(translation[a]))a++;}while(a<b&&/\s/.test(translation[a]))a++;while(b>a&&/\s/.test(translation[b-1]))b--;return a<b?[a,b]:span;}
function highlightNeedsGlossRepair(e,entry){const phrases=glossAnchors(entry).filter(a=>/\s/.test(a));if(!phrases.length)return false;const cur=String(e||'').toLowerCase().trim();const best=String(phrases[0]).toLowerCase();if(!cur)return true;if(cur===best)return false;const words=best.split(/\s+/).filter(Boolean);return words.includes(cur)&&cur!==best;}
function lexiconForRepair(lexicon,words,dict){const out={...(lexicon||{})};for(const w of words||[]){if(!w)continue;const cur=out[w];if(cur&&cur.gloss&&cur.gloss!=='释义待确认')continue;out[w]=lookup(w,dict);}return out;}
function repairLinksWithGloss(aligned,tokens,lexicon,translation,focusTokenId){if(!aligned||!Array.isArray(aligned.links)||!translation)return aligned;const byId=new Map(aligned.links.map(l=>[String(l.t),{...l}]));let changed=false;const focusOnly=focusTokenId!=null;const weak=new Set(['tea','fine','quality','house','houses','shop','shops','good','great','high','low','new','old','big','small']);const matchAnchor=(curE,a)=>{const al=String(a).toLowerCase();if(curE===al)return true;if(curE.includes(al)&&al.includes(' '))return true;if(curE.includes(al)&&!al.includes(' ')&&al.length>=6)return true;if(!al.includes(' ')&&al.length>=6){for(let i=3;i<=al.length-3;i++){if(curE.includes(al.slice(0,i)+' '+al.slice(i)))return true;}}return false;};const trailingFunc=e=>/\b(?:was|were|is|are|be|been|being|the|a|an|of|to|in|on|and|or|for|by|with|from|as|at)\s*$/i.test(String(e||'').trim());for(const tok of tokens||[]){const w=tok.t||tok.w;const id=String(tok.id!=null?tok.id:tok.i);if(focusOnly&&id!==String(focusTokenId))continue;const anchors=glossAnchors(lexicon?.[w]);if(!anchors.length)continue;const cur=byId.get(id);/* PM: incomplete align + unconfirmed token must stay unhighlighted — do not invent e from gloss unique-once */if(aligned.partial&&(!cur?.e||cur.status==='待确认'))continue;const hint=cur?.span?.[0];const clamp=enSentenceBounds(translation,hint??0);const phrases=anchors.filter(a=>/\s/.test(a));const strong=anchors.filter(a=>!/\s/.test(a)&&!weak.has(String(a).toLowerCase())&&String(a).length>=5);const pool=[...phrases,...(strong.length?strong:anchors.filter(a=>!/\s/.test(a)))];let hit=null,anchorUsed=null;for(const a of pool){hit=locateGlossSpan(translation,a,hint,clamp);if(hit){anchorUsed=a;break;}}if(!hit){for(const a of pool){hit=locateGlossSpan(translation,a,hint,null);if(hit){anchorUsed=a;break;}}}if(!hit){for(const a of anchors){hit=locateGlossSpan(translation,a,hint,null);if(hit){anchorUsed=a;break;}}}if(!hit){if(focusOnly&&cur&&cur.e&&!glossOverlapHighlight(cur.e,lexicon?.[w],w)){byId.set(id,{t:id,e:'',span:null,status:'待确认'});changed=true;}continue;}hit=trimEnHighlight(translation,hit);const has=Boolean(cur&&cur.e);const curE=String(cur?.e||'').toLowerCase().trim();const bestPhrase=phrases[0]?String(phrases[0]).toLowerCase():'';const exactPhrase=bestPhrase&&curE===bestPhrase;const anchorOk=exactPhrase||(!bestPhrase&&pool.some(a=>matchAnchor(curE,a)&&!trailingFunc(curE)));const spanLen=cur?.span?cur.span[1]-cur.span[0]:0;const huge=spanLen>64;const partialVsPhrase=Boolean(bestPhrase)&&!exactPhrase&&(matchAnchor(curE,bestPhrase.split(/\s+/)[0])||curE.includes(bestPhrase.split(/\s+/)[0]));const bad=!has||!anchorOk||huge||!highlightUseful(cur?.e)||trailingFunc(cur?.e)||partialVsPhrase;if(!bad)continue;const trimmed=trimEnHighlight(translation,hit);const phrase=translation.slice(trimmed[0],trimmed[1]);byId.set(id,{t:id,e:phrase,span:trimmed,status:'ok'});changed=true;}if(!changed)return aligned;const links=aligned.links.map(l=>byId.get(String(l.t))||l);for(const [id,l] of byId){if(!links.some(x=>String(x.t)===id))links.push(l);}return {...aligned,links};}
function wordAlignNote(p,tokenId){if(!p)return '';const id=String(tokenId??'');const linked=(p?.links||[]).some(l=>String(l.t)===id&&l.e);if(linked)return '';const waiting=(p.alignmentReady===false||p.status==='translated'||p.status==='fallback')&&p.status!=='ok'&&p.status!=='align_failed';if(waiting)return '还没好';if(p.status==='ok'||p.alignmentReady){if(p.partial)return '部分未译';const raw=(p?.links||[]).find(l=>String(l.t)===id);if(raw&&(raw.status==='待确认'||!raw.e))return raw.status==='待确认'?'待确认':'';}return '';}function retryAlign(job,err){if(job.promotedCopy){if(job.settled)return;const id=job.sender.tab?.id;const live=[...alignQueue,...[...alignBackoffs].map(e=>e.job),...[...inflightBatches].flatMap(b=>b.jobs)].some(j=>j!==job&&!j.promotedCopy&&j.sender.tab?.id===id&&sameParagraph(j.msg,job.msg));if(live)return;job.promotedCopy=false;}if(!transientAlign(err)||(job.kind==='align'&&job.meta?.httpAttempts>=2)||(job.attempts||0)>=(job.kind==='align'?1:2)){job.reject(err);return;}job.attempts=(job.attempts||0)+1;job.single=true;const entry={job,timer:null};entry.timer=setTimeout(()=>{alignBackoffs.delete(entry);job.enqueuedAt=Date.now();queueFor(job).push(job);pump();},job.attempts===1?1000:4000);alignBackoffs.add(entry);}
async function alignViaScheduler({msg,tokens,settings,timing,priority='visible',sender,kind='align',translation,meta=null}){const installValue=await installId();if(msg.cancelled&&!msg.promoted)throw Object.assign(new Error('cancelled'),{code:'cancelled'});return new Promise((resolve,reject)=>{const prio=msg.promoted?'visible':priority==='background'?'background':'visible';const job={msg,tokens,settings,timing,installValue,kind,translation,priority:prio,sender,enqueuedAt:Date.now(),attempts:0,settled:false,single:Boolean(msg.promoted)||(kind==='translate'?prio==='visible':translation!==undefined),meta};job.resolve=v=>{if(job.settled)return;job.settled=true;resolve(v)};job.reject=e=>{if(job.settled)return;job.settled=true;reject(e)};if(meta&&meta.alignQueuedAt==null)meta.alignQueuedAt=job.enqueuedAt;queueFor(job).push(job);
 // Coalesce background translates briefly so siblings can pack into one request (visible starts immediately).
 if(kind==='translate'&&prio==='background'){if(pumpTimer===null)pumpTimer=setTimeout(()=>{pumpTimer=null;pump();},40);}else pump();});}
// Translate 56/60s, align 28/60s; background translate may batch up to 3/1200chars and shares the translate window. Align never borrows translate slots.
// Resolve storage before enqueue so the gap/window gate sits directly before fetch.
function pump(){
 if(pumpTimer!==null){clearTimeout(pumpTimer);pumpTimer=null;}
 if(!translateQueue.length&&!alignQueue.length)return;
 const now=Date.now();for(const starts of [translateStarts,alignStarts,backgroundStarts])while(starts.length&&starts[0]<=now-60000)starts.shift();
 let nextWait=Infinity;
 const startTranslate=()=>{
  const rank=j=>j.priority==='visible'?0:1;
  const candidates=translateQueue.map((job,index)=>({job,index})).sort((a,b)=>rank(a.job)-rank(b.job)||a.index-b.index);
  let at=-1;
  for(const {job,index}of candidates){
   const background=job.priority==='background';
   if(background?(translateBgInflight>=BACKGROUND_INFLIGHT||translateVisibleInflight+translateBgInflight>=MAX_TRANSLATE_INFLIGHT+BACKGROUND_INFLIGHT):translateVisibleInflight>=MAX_TRANSLATE_INFLIGHT)continue;
   const windowAt=translateStarts.length>=TRANSLATE_WINDOW?translateStarts[0]+60000:0;
   const wait=Math.max(lastTranslateAt+TRANSLATE_GAP-now,windowAt-now);
   if(wait>0){nextWait=Math.min(nextWait,wait);continue;}at=index;break;
  }
  if(at<0)return false;
  const head=translateQueue.splice(at,1)[0],isBackground=head.priority==='background',jobs=[head];
  let packedChars=head.msg.paragraph.length;
  // Prefetch only: pack up to 3 background paragraphs / 1200 chars. Visible stays one-per-request.
  if(isBackground&&!head.single){for(let i=0;i<translateQueue.length&&jobs.length<TRANSLATE_BATCH_MAX;){const j=translateQueue[i];if(j.priority!=='background'||j.single||j.sender.tab?.id!==head.sender.tab?.id||JSON.stringify(j.settings)!==JSON.stringify(head.settings)){i++;continue;}const next=packedChars+j.msg.paragraph.length;if(next>TRANSLATE_BATCH_CHARS)break;jobs.push(translateQueue.splice(i,1)[0]);packedChars=next;}}
  lastTranslateAt=now;translateStarts.push(now);if(isBackground){backgroundStarts.push(now);translateBgInflight++;}else translateVisibleInflight++;
  const batch={jobs,isBackground,kind:'translate',controller:new AbortController()};inflightBatches.add(batch);
  const timing=head.timing?{...head.timing,queueWaitMs:now-head.enqueuedAt,batchSize:jobs.length}:null;
  void (async()=>{try{
   if(jobs.length===1){head.resolve(await proxy('/v1/translate',{lang:'zh',target:'en',paragraph:head.msg.paragraph,tokens:head.tokens},head.settings,timing,head.installValue,batch.controller.signal));}
   else{
    const data=await proxy('/v1/translate',{lang:'zh',target:'en',paragraphs:jobs.map(j=>j.msg.paragraph)},head.settings,timing,head.installValue,batch.controller.signal);
    const list=Array.isArray(data?.translations)?data.translations:null;
    if(!list||list.length!==jobs.length){for(const j of jobs){j.single=true;j.enqueuedAt=Date.now();translateQueue.push(j);}}
    else jobs.forEach((j,k)=>j.resolve({translation:list[k],mode:data.mode,provider:data.provider,cached:Boolean(data.cachedFlags?.[k])}));
   }
  }catch(err){err=alignError(err);jobs.forEach(j=>retryAlign(j,err));}finally{inflightBatches.delete(batch);if(isBackground)translateBgInflight--;else translateVisibleInflight--;pump();}})();
  return true;
 };
 const startAlign=()=>{
  // Promoted/clicked visible aligns may bypass translate-first so a word click is not starved by a hung translate.
  const promoteBypass=j=>j.priority==='visible'&&(j.msg?.promoted||j.userClick);
  if(alignInflight>=ALIGN_MAX_INFLIGHT)return false;
  if(translatePending()&&!alignQueue.some(promoteBypass))return false;
  const rank=j=>j.priority==='visible'?0:1;
  const candidates=alignQueue.map((job,index)=>({job,index})).sort((a,b)=>rank(a.job)-rank(b.job)||a.index-b.index);
  let at=-1;
  for(const {job,index}of candidates){
   if(translatePending()&&!promoteBypass(job))continue;
   if(job.translation!==undefined&&alignmentTight()){alignQueue.splice(index,1);job.resolve({deferred:true});pump();return true;}
   const background=job.priority==='background';
   if(background&&alignInflight>=ALIGN_MAX_INFLIGHT)continue;
   const windowAt=alignStarts.length>=ALIGN_WINDOW?alignStarts[0]+60000:0;
   const wait=Math.max(lastAlignAt+ALIGN_GAP-now,windowAt-now);
   if(wait>0){nextWait=Math.min(nextWait,wait);continue;}at=index;break;
  }
  if(at<0)return false;
  const head=alignQueue.splice(at,1)[0],jobs=[head],item=j=>({paragraph:j.msg.paragraph,tokens:j.tokens});let packed=null;
  if(head.priority==='background'&&!head.single){for(let i=0;i<alignQueue.length&&jobs.length<3;){const j=alignQueue[i];if(j.priority!=='background'||j.single||j.sender.tab?.id!==head.sender.tab?.id||JSON.stringify(j.settings)!==JSON.stringify(head.settings)){i++;continue;}const candidate=ZX_PACK.packParagraphs([...jobs,j].map(item));if(!candidate||candidate.paragraph.length>700)break;jobs.push(alignQueue.splice(i,1)[0]);packed=candidate;}}
  lastAlignAt=now;alignStarts.push(now);alignInflight++;for(const j of jobs){if(j.meta){j.meta.httpAttempts=(j.meta.httpAttempts||0)+1;if(j.meta.alignStartedAt==null)j.meta.alignStartedAt=now;if(j.meta.alignQueueIndex==null)j.meta.alignQueueIndex=Math.max(0,alignQueue.length);}}
  const batch={jobs,isBackground:head.priority==='background',kind:'align',controller:new AbortController()};inflightBatches.add(batch);
  const timing=head.timing?{...head.timing,queueWaitMs:now-head.enqueuedAt,batchSize:jobs.length}:null;
  void (async()=>{try{let aligned;if((head.settings?.localAlignOnly||localAlignOnly)&&head.translation!==undefined){aligned=localAlignPayload(item(head).tokens,head.translation,{});if(jobs.length===1)head.resolve(aligned);else jobs.forEach(j=>j.resolve(localAlignPayload(item(j).tokens,j.translation||head.translation,{})));}else{aligned=await proxy('/v1/align',{lang:'zh',target:'en',...(packed||item(head)),...(head.translation===undefined?{}:{translation:head.translation})},head.settings,timing,head.installValue,batch.controller.signal);if(jobs.length===1)head.resolve(aligned);else{const results=ZX_PACK.unpackAligned(jobs.map(item),aligned);if(results)jobs.forEach((j,k)=>j.resolve(results[k]));else for(const j of jobs){j.priority='visible';j.single=true;j.enqueuedAt=Date.now();alignQueue.push(j);}}}}catch(err){err=alignError(err);if(head.translation!==undefined&&(err.code==='rate_limit'||(err.status===429&&err.code!=='daily_cap'&&err.code!=='quota_exhausted')))alignPausedUntil=Date.now()+Math.max(err.retryAfter||60,1)*1000;jobs.forEach(j=>retryAlign(j,err));}finally{inflightBatches.delete(batch);alignInflight--;pump();}})();
  return true;
 };
 // Drain translates first; promoted/clicked aligns may still start while translatePending.
 while(startTranslate()){}
 while(startAlign()){}
 if(translatePending()&&alignQueue.length&&!alignQueue.some(j=>j.priority==='visible'&&(j.msg?.promoted||j.userClick)))nextWait=Math.min(nextWait,250);
 if(Number.isFinite(nextWait)&&(translateQueue.length||alignQueue.length))pumpTimer=setTimeout(()=>{pumpTimer=null;pump();},Math.max(0,nextWait));
}
async function installId(){const got=await chrome.storage.local.get('installId');if(got.installId)return got.installId;const id=uuid();await chrome.storage.local.set({installId:id});return id;}
function excluded(url,s){const host=normHost(new URL(url).hostname);return s.excludedHosts.some(x=>host===x||host.endsWith('.'+x));}
// Session quota measures allocated object memory, not JSON length. Persist only panel data.
async function persistDoc(tabId,doc){
 const dailyCap=Boolean(doc.dailyCap)||Object.values(doc.paragraphs||{}).some(p=>p?.error?.code==='daily_cap'||p?.error?.code==='quota_exhausted');
 if(dailyCap)doc.dailyCap=true;
 const snapshot={docId:doc.docId,origin:doc.origin,updatedAt:doc.updatedAt,noParagraphs:Boolean(doc.noParagraphs),dailyCap,paragraphs:{},...(doc.lastWord?{lastWord:doc.lastWord}:{})};
 for(const [id,p] of Object.entries(doc.paragraphs||{}))snapshot.paragraphs[id]={paragraph:p.paragraph,translation:p.translation,status:p.status,error:p.error||null,hash:p.hash||null,links:Array.isArray(p.links)?p.links:[],groups:Array.isArray(p.groups)?p.groups:[],local:Boolean(p.local),localAlignLabel:p.localAlignLabel||'',alignmentReady:p.alignmentReady,partial:Boolean(p.partial),tokens:(p.tokens||[]).filter(t=>/\p{Script=Han}/u.test(t.w)).map(t=>({w:t.w,i:t.i})),lexicon:Object.fromEntries(Object.entries(p.lexicon||{}).map(([w,entry])=>[w,{hsk:entry.hsk||0}]))};
 try{await chrome.storage.session.set({[`doc:${tabId}`]:snapshot});}catch{console.warn('[Contextual] session snapshot unavailable');}
}
async function docFor(tabId){if(docs.has(tabId))return docs.get(tabId);const bag=await chrome.storage.session.get(`doc:${tabId}`),doc=bag[`doc:${tabId}`];if(doc)docs.set(tabId,doc);return doc;}
function clearDeferred(tabId){for(const [key,p]of deferredParagraphs)if(p.sender.tab.id===tabId){clearTimeout(p.timer);deferredParagraphs.delete(key);}}
const alignmentTight=()=>Date.now()<alignPausedUntil||alignStarts.filter(t=>t>Date.now()-60000).length>=27;
const deferredKey=(msg,sender)=>JSON.stringify([sender.tab.id,msg.docId,msg.paragraphId,msg.hash]);
async function notifyParagraph(msg,sender,data,type='PARAGRAPH_PARTIAL'){
 try{await chrome.tabs.sendMessage(sender.tab.id,{type,docId:msg.docId,paragraphId:msg.paragraphId,hash:msg.hash,...data},{frameId:0});}catch{}
}

function alignAllFailed(aligned){
 // Useful partial (any linked English) is never a total failure — Option A single-call
 // reports chunks.total=1/failed=1 whenever coverage is incomplete; that must stay ok+部分未译.
 if(Array.isArray(aligned?.links)&&aligned.links.some(l=>l&&l.e))return false;
 const c=aligned?.chunks;
 if(c&&Number(c.total)>0&&Number(c.failed)===Number(c.total))return true;
 if(Array.isArray(c?.diag)&&c.diag.length&&c.diag.every(d=>!d.ok))return true;
 if(aligned?.partial&&Array.isArray(aligned.links)&&aligned.links.length&&aligned.links.every(l=>l.status==='待确认'||!l.e))return true;
 return false;
}


function syncLastWordFromParagraph(tabId, docId, paragraphId, result, {keepWaiting=false}={}){
 const doc=docs.get(tabId);if(!doc||doc.docId!==docId||!doc.lastWord||doc.lastWord.paragraphId!==paragraphId)return null;
 const lw=doc.lastWord;lw.docId=docId;
 const charStart=lw.start??lw.s;
 if(charStart!=null&&Array.isArray(result?.tokens)&&result.tokens[0]?.s!=null&&!result.tokens.some(t=>String(t.i)===String(lw.tokenId)&&t.w===lw.word)){
  const hit=result.tokens.find(t=>t.s!=null&&Number(charStart)>=t.s&&Number(charStart)<t.e);
  if(hit){lw.word=hit.w;lw.tokenId=String(hit.i);lw.s=hit.s;lw.e=hit.e;if(result.lexicon?.[hit.w]?.pinyin)lw.lexicon=result.lexicon[hit.w];}
 }
 const keep=String(result?.translation||'').trim();
 const q=Boolean(doc.dailyCap||result?.error?.code==='daily_cap'||result?.error?.code==='quota_exhausted');
 const af=result?.status==='align_failed'||result?.error?.code==='align_failed';
 const terminal=q||af||['error','offline'].includes(result?.status);
 if(keepWaiting&&!terminal){lw.waitingAlign=true;lw.alignNote='还没好';lw.sentenceEn=(keep&&keep!=='待确认')?keep:'还没好';}
 else if(terminal){
  lw.waitingAlign=false;lw.dailyCap=q;
  lw.sentenceEn=q?'今天的 AI 额度用完了，明早 8 点恢复':((keep&&keep!=='待确认')?keep:'翻译失败');
  lw.alignNote=q?'':'翻译失败';
  lw.partial=Boolean(result?.partial)||af;
  if(result&&(result.links||result.translation))Object.assign(lw,wordHighlight(result,lw.tokenId,lw.lexicon,lw.word));
 }else{
  const lwEntry=lw.lexicon||{};
  if(result)sanitizeFocusLink(result,lw.tokenId,lwEntry,lw.word);
  lw.waitingAlign=false;lw.sentenceEn=keep||lw.sentenceEn||'';lw.alignNote=wordAlignNote(result,lw.tokenId);lw.partial=Boolean(result?.partial);
  if(result){Object.assign(lw,wordHighlight(result,lw.tokenId,lwEntry,lw.word));lw.localAlignLabel=wordLocalAlignLabel(result,lw.tokenId);lw.local=Boolean(result.local);}
 }
 chrome.runtime.sendMessage({type:'PANEL_WORD',tabId,item:lw}).catch(()=>{});
 return lw;
}
async function completeAlignment(pending){
 if(pending.running||pending.timer)return;const {msg,sender,result,settings:s,timing,tokens}=pending;if(deferredParagraphs.get(deferredKey(msg,sender))!==pending)return;
 pending.alignRequested=true;
 if(alignmentTight()){
  if((msg.priority==='visible'||msg.promoted)&&!pending.timer)pending.timer=setTimeout(()=>{pending.timer=null;void completeAlignment(pending);},Math.max(1000,alignPausedUntil-Date.now(),(alignStarts[0]||Date.now())+60001-Date.now()));
  return;
 }
 pending.running=true;
 try{
  const useLocalOnly=Boolean(s?.localAlignOnly||localAlignOnly);
  const useLocalFallback=s.localAlignFallback===true;
  const stickyCap=()=>{const doc=docs.get(sender.tab.id);if(doc?.docId===msg.docId&&doc.dailyCap)return true;const e=result.error?.code||doc?.paragraphs?.[msg.paragraphId]?.error?.code;return e==='daily_cap'||e==='quota_exhausted';};
  // localAlignOnly: never call /v1/align; fill high-confidence links from wordMAP.
  if(useLocalOnly&&result.translation){
   const aligned=localAlignPayload(tokens,result.translation,result.lexicon);
   applyLocalAlign(result,aligned,{keepDailyCap:false});
   result.error=null;
   deferredParagraphs.delete(deferredKey(msg,sender));
   await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');
   const docLocal=docs.get(sender.tab.id);if(docLocal?.docId===msg.docId&&docLocal.lastWord?.paragraphId===msg.paragraphId){docLocal.lastWord.waitingAlign=false;docLocal.lastWord.sentenceEn=result.translation;Object.assign(docLocal.lastWord,wordHighlight(result,docLocal.lastWord.tokenId,docLocal.lastWord.lexicon,docLocal.lastWord.word));docLocal.lastWord.localAlignLabel=wordLocalAlignLabel(result,docLocal.lastWord.tokenId);docLocal.lastWord.local=Boolean(result.local);docLocal.lastWord.alignNote=wordAlignNote(result,docLocal.lastWord.tokenId);docLocal.lastWord.partial=Boolean(result.partial);chrome.runtime.sendMessage({type:'PANEL_WORD',tabId:sender.tab.id,item:docLocal.lastWord}).catch(()=>{});}
   return;
  }
  // daily_cap sticky + local fallback (default OFF; explicit true enables local paint).
  if(stickyCap()){
   if(useLocalFallback&&result.translation){
    try{const aligned=localAlignPayload(tokens,result.translation,result.lexicon);applyLocalAlign(result,aligned,{keepDailyCap:true});}
    catch{applyLocalAlign(result,{links:[],groups:[],partial:true,missing:[],localAlignLabel:'本地对齐（参考）'},{keepDailyCap:true});}
    deferredParagraphs.delete(deferredKey(msg,sender));
    const docCap=docs.get(sender.tab.id);if(docCap?.docId===msg.docId){docCap.dailyCap=true;docCap.paragraphs=docCap.paragraphs||{};docCap.paragraphs[msg.paragraphId]=Object.assign(docCap.paragraphs[msg.paragraphId]||{},result,{paragraph:docCap.paragraphs[msg.paragraphId]?.paragraph||msg.paragraph});}
    await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');
    if(docCap?.docId===msg.docId&&docCap.lastWord?.paragraphId===msg.paragraphId){docCap.lastWord.waitingAlign=false;docCap.lastWord.sentenceEn=result.translation;Object.assign(docCap.lastWord,wordHighlight(result,docCap.lastWord.tokenId,docCap.lastWord.lexicon,docCap.lastWord.word));docCap.lastWord.localAlignLabel=wordLocalAlignLabel(result,docCap.lastWord.tokenId);docCap.lastWord.local=Boolean(result.local);docCap.lastWord.dailyCap=true;docCap.lastWord.alignNote=wordAlignNote(result,docCap.lastWord.tokenId);docCap.lastWord.partial=Boolean(result.partial);chrome.runtime.sendMessage({type:'PANEL_WORD',tabId:sender.tab.id,item:docCap.lastWord}).catch(()=>{});}
   }else{
    applyPartialCapNoLocal(result);
    deferredParagraphs.delete(deferredKey(msg,sender));
    const docCap=docs.get(sender.tab.id);if(docCap?.docId===msg.docId){docCap.dailyCap=true;docCap.paragraphs=docCap.paragraphs||{};docCap.paragraphs[msg.paragraphId]=Object.assign(docCap.paragraphs[msg.paragraphId]||{},result,{paragraph:docCap.paragraphs[msg.paragraphId]?.paragraph||msg.paragraph});}
    await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');
    if(docCap?.docId===msg.docId&&docCap.lastWord?.paragraphId===msg.paragraphId){docCap.lastWord.waitingAlign=false;docCap.lastWord.sentenceEn=result.translation||'';Object.assign(docCap.lastWord,wordHighlight(result,docCap.lastWord.tokenId,docCap.lastWord.lexicon,docCap.lastWord.word));docCap.lastWord.localAlignLabel='';docCap.lastWord.local=false;docCap.lastWord.dailyCap=true;docCap.lastWord.alignNote=wordAlignNote(result,docCap.lastWord.tokenId);docCap.lastWord.partial=true;chrome.runtime.sendMessage({type:'PANEL_WORD',tabId:sender.tab.id,item:docCap.lastWord}).catch(()=>{});}
   }
   pending.running=false;return;
  }
  const alignPriority=(msg.priority==='visible'||msg.promoted)?'visible':'background';
  const fullTok=Array.isArray(result.tokens)&&result.tokens.length&&result.tokens[0]?.s!=null?result.tokens:null;
  const focusId=pending.focusTokenId!=null?String(pending.focusTokenId):(docs.get(sender.tab.id)?.lastWord?.paragraphId===msg.paragraphId?String(docs.get(sender.tab.id).lastWord.tokenId):null);
  const win=focusId&&fullTok&&result.translation?alignWindowForClick(msg.paragraph||result.paragraph||'',fullTok,result.translation,focusId):null;
  const alignTokens=win?win.tokens:tokens;
  const alignMsg=win?{...msg,paragraph:win.paragraph}:msg;
  const alignTranslation=win?win.translation:result.translation;
  let aligned=await alignViaScheduler({msg:alignMsg,sender,tokens:alignTokens,settings:s,timing,priority:alignPriority,kind:'align',translation:alignTranslation,meta:pending});
  if(deferredParagraphs.get(deferredKey(msg,sender))!==pending)return;
  if(aligned.deferred){pending.running=false;void completeAlignment(pending);return;}
  // Remap sentence-local links (ids already global when win uses global token ids).
  const wasFailed=pending.retryAfterFail||result.status==='align_failed'||result.error?.code==='align_failed'||['error','offline'].includes(result.status)||docs.get(sender.tab.id)?.lastWord?.alignNote==='翻译失败';
  if(win&&Array.isArray(aligned.links)){
    aligned={...aligned,links:aligned.links.map(l=>{const span=Array.isArray(l.span)?[l.span[0]+(win.enOffset||0),l.span[1]+(win.enOffset||0)]:l.span;return {...l,span};}),translation:result.translation};
  }else if((!result.translation||result.translation==='待确认'||wasFailed)&&aligned.translation&&aligned.translation!=='待确认'){
    result.translation=aligned.translation;
  }
  if(result.translation){const dict=await dictionary();const words=alignTokens.map(t=>t.t||t.w);result.lexicon=lexiconForRepair(result.lexicon,words,dict);aligned=repairLinksWithGloss(aligned,alignTokens.map(t=>({id:t.id,t:t.t})),result.lexicon,result.translation,focusId);}
  const mergedLinks=mergeAlignLinks(result.links,aligned.links,0);
  aligned={...aligned,links:mergedLinks};
  if(alignAllFailed(aligned)&&!mergedLinks.some(l=>highlightUseful(l.e))){
   Object.assign(result,{links:mergedLinks,groups:aligned.groups||[],partial:true,missing:Array.isArray(aligned.missing)?aligned.missing:[],status:'align_failed',alignmentReady:true,error:{code:'align_failed',message:'翻译失败'},translatedAt:result.translatedAt||pending.translatedAt||null,alignQueuedAt:pending.alignQueuedAt||null,alignStartedAt:pending.alignStartedAt||null,alignQueueIndex:pending.alignQueueIndex??null,alignedAt:Date.now()});
   const docFail=docs.get(sender.tab.id);if(docFail?.docId===msg.docId){docFail.paragraphs=docFail.paragraphs||{};docFail.paragraphs[msg.paragraphId]=Object.assign(docFail.paragraphs[msg.paragraphId]||{},result,{paragraph:docFail.paragraphs[msg.paragraphId]?.paragraph||msg.paragraph});}
   deferredParagraphs.delete(deferredKey(msg,sender));
   await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');
   syncLastWordFromParagraph(sender.tab.id,msg.docId,msg.paragraphId,result);
  }else{
  Object.assign(result,{links:mergedLinks,groups:aligned.groups||result.groups||[],partial:Boolean(aligned.partial),missing:Array.isArray(aligned.missing)?aligned.missing:[],chunks:aligned.chunks||null,translation:result.translation||aligned.translation||'',status:'ok',alignmentReady:true,error:null,translatedAt:result.translatedAt||pending.translatedAt||null,alignQueuedAt:pending.alignQueuedAt||null,alignStartedAt:pending.alignStartedAt||null,alignQueueIndex:pending.alignQueueIndex??null,alignedAt:Date.now()});
  if(focusId!=null){const focusTok=(alignTokens||[]).find(t=>String(t.id)===String(focusId));const fw=focusTok?.t||focusTok?.w||'';const fentry=result.lexicon?.[fw];sanitizeFocusLink(result,focusId,fentry,fw);}
  // Keep pending so a later click on another sentence can align+merge; clear running lock only.
  const doc=docs.get(sender.tab.id);if(doc?.docId===msg.docId){doc.paragraphs=doc.paragraphs||{};doc.paragraphs[msg.paragraphId]=Object.assign(doc.paragraphs[msg.paragraphId]||{},result,{paragraph:doc.paragraphs[msg.paragraphId]?.paragraph||msg.paragraph});}
  deferredParagraphs.delete(deferredKey(msg,sender));
  await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');
  syncLastWordFromParagraph(sender.tab.id,msg.docId,msg.paragraphId,result);

  }
 }catch(err){
  if(err.code==='daily_cap'||err.code==='quota_exhausted'){
   const useLocalFallback=s.localAlignFallback===true;
   if(useLocalFallback&&result.translation){
    try{const aligned=localAlignPayload(tokens,result.translation,result.lexicon);applyLocalAlign(result,aligned,{keepDailyCap:true});}
    catch{applyLocalAlign(result,{links:[],groups:[],partial:true,missing:[],localAlignLabel:'本地对齐（参考）'},{keepDailyCap:true});}
   }else{
    applyPartialCapNoLocal(result);
   }
   deferredParagraphs.delete(deferredKey(msg,sender));
   const docCap=docs.get(sender.tab.id);if(docCap?.docId===msg.docId){docCap.dailyCap=true;docCap.paragraphs=docCap.paragraphs||{};docCap.paragraphs[msg.paragraphId]=Object.assign(docCap.paragraphs[msg.paragraphId]||{},result,{paragraph:docCap.paragraphs[msg.paragraphId]?.paragraph||msg.paragraph});}
   await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');
   if(docCap?.docId===msg.docId&&docCap.lastWord?.paragraphId===msg.paragraphId){docCap.lastWord.waitingAlign=false;docCap.lastWord.sentenceEn=result.translation||(result.error?.message||'');docCap.lastWord.localAlignLabel=wordLocalAlignLabel(result,docCap.lastWord.tokenId);docCap.lastWord.local=Boolean(result.local);docCap.lastWord.dailyCap=true;docCap.lastWord.alignNote=wordAlignNote(result,docCap.lastWord.tokenId);docCap.lastWord.partial=Boolean(result.partial);chrome.runtime.sendMessage({type:'PANEL_WORD',tabId:sender.tab.id,item:docCap.lastWord}).catch(()=>{});}
  }else if(err.code==='rate_limit'||err.code==='upstream_error'||(err.status===429&&err.code!=='daily_cap'&&err.code!=='quota_exhausted')){
   alignPausedUntil=Date.now()+Math.max(err.retryAfter||60,1)*1000;
   pending.upstreamRedrives=(pending.upstreamRedrives||0)+1;
   if((pending.httpAttempts||0)<2&&pending.upstreamRedrives<=1&&deferredParagraphs.get(deferredKey(msg,sender))===pending){
    // One combined extra round for rate_limit / upstream_error, then fail explicitly.
    pending.alignRequested=false;pending.running=false;
    pending.timer=setTimeout(()=>{pending.timer=null;void completeAlignment(pending);},Math.max(1000,alignPausedUntil-Date.now()));
   }else if(deferredParagraphs.get(deferredKey(msg,sender))===pending){
    result.status='error';result.alignmentReady=true;result.error={code:err.code||'rate_limit',status:err.status,message:err.code==='upstream_error'?'上游模型暂不可用':'请求较多，请稍后重试'};
    deferredParagraphs.delete(deferredKey(msg,sender));
    await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');
    const docRl=docs.get(sender.tab.id);if(docRl?.docId===msg.docId&&docRl.lastWord?.paragraphId===msg.paragraphId){docRl.lastWord.waitingAlign=false;docRl.lastWord.alignNote='翻译失败';docRl.lastWord.sentenceEn=result.error.message;chrome.runtime.sendMessage({type:'PANEL_WORD',tabId:sender.tab.id,item:docRl.lastWord}).catch(()=>{});}
   }
  }else if(err.code==='cancelled'&&deferredParagraphs.get(deferredKey(msg,sender))===pending){pending.alignRequested=false;pending.cancelRedrives=(pending.cancelRedrives||0)+1;if((pending.httpAttempts||0)>=2||pending.cancelRedrives>2){result.status='error';result.alignmentReady=true;result.error={code:'cancelled',message:'翻译失败'};deferredParagraphs.delete(deferredKey(msg,sender));const docC=docs.get(sender.tab.id);if(docC?.docId===msg.docId){docC.paragraphs=docC.paragraphs||{};docC.paragraphs[msg.paragraphId]=Object.assign(docC.paragraphs[msg.paragraphId]||{},result,{paragraph:docC.paragraphs[msg.paragraphId]?.paragraph||msg.paragraph});}await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');syncLastWordFromParagraph(sender.tab.id,msg.docId,msg.paragraphId,result);}}
  else if(err.code!=='cancelled'&&deferredParagraphs.get(deferredKey(msg,sender))===pending){result.status=err.code==='align_failed'?'align_failed':(err.code==='network'?'offline':'error');result.alignmentReady=true;result.error={code:err.code==='network'?'proxy_unreachable':(err.code||'align_error'),status:err.status,message:(err.code==='align_failed'||err.code==='timeout')?'翻译失败':(err.message||'翻译失败')};deferredParagraphs.delete(deferredKey(msg,sender));const docErr=docs.get(sender.tab.id);if(docErr?.docId===msg.docId){docErr.paragraphs=docErr.paragraphs||{};docErr.paragraphs[msg.paragraphId]=Object.assign(docErr.paragraphs[msg.paragraphId]||{},result,{paragraph:docErr.paragraphs[msg.paragraphId]?.paragraph||msg.paragraph});}await notifyParagraph(msg,sender,result,'PARAGRAPH_ALIGNED');syncLastWordFromParagraph(sender.tab.id,msg.docId,msg.paragraphId,result);}
 }finally{pending.running=false;const doc=docs.get(sender.tab.id);if(doc?.docId===msg.docId)await persistDoc(sender.tab.id,doc);}
 if(deferredParagraphs.has(deferredKey(msg,sender))&&(msg.priority==='visible'||msg.promoted)&&(Date.now()<alignPausedUntil||!pending.alignRequested))void completeAlignment(pending);
}
async function processParagraph(msg, sender,timing=null){const tabId=sender.tab?.id;if(!Number.isInteger(tabId)||sender.frameId!==0)throw new Error('无效页面来源');const s=await settings(),url=sender.url||'',gate=unsafe(url,Boolean(msg.password));if(gate||excluded(url,s))throw Object.assign(new Error(gate||'此站点已排除'),{code:gate?'sensitive':'excluded'});const dict=await dictionary(),tokens=segment(msg.paragraph,dict);const tokenPayload=tokens.map(t=>({id:String(t.i),t:t.w}));let aligned={translation:'',links:[],groups:[],status:'offline'};let translatedAt=null;try{const prior=docs.get(tabId),saved=prior?.docId===msg.docId?prior.paragraphs?.[msg.paragraphId]:null;
 // Refetches reuse click-owned running work and already-aligned results.
 if(saved&&saved.hash===msg.hash&&((saved.status==='ok'&&saved.alignmentReady)||deferredParagraphs.get(deferredKey(msg,sender))?.alignRequested))return {...saved};
 // Sticky daily_cap: never re-translate/re-align the same paragraph after quota.
 if(saved&&saved.hash===msg.hash&&(saved.error?.code==='daily_cap'||saved.error?.code==='quota_exhausted')){
  const lexicon=Object.fromEntries([...new Set(tokens.map(t=>t.w))].map(w=>[w,lookup(w,dict)]));
  let sticky={paragraphId:msg.paragraphId,hash:msg.hash,tokens,lexicon,translation:saved.translation||'',links:saved.links||[],groups:saved.groups||[],partial:Boolean(saved.partial),missing:Array.isArray(saved.missing)?saved.missing:[],status:'error',alignmentReady:true,error:{code:'daily_cap',message:'今天的 AI 额度用完了，明早 8 点恢复'},segMode:saved.segMode||'dict',warnings:saved.warnings||[],translatedAt:saved.translatedAt||null};
  if((s.localAlignFallback===true)&&sticky.translation){
   try{const aligned=localAlignPayload(tokenPayload,sticky.translation,lexicon);applyLocalAlign(sticky,aligned,{keepDailyCap:true});}
   catch{applyLocalAlign(sticky,{links:[],groups:[],partial:true,missing:[],localAlignLabel:'本地对齐（参考）'},{keepDailyCap:true});}
  }else{
   applyPartialCapNoLocal(sticky);
  }
  const paragraphs=prior?.paragraphs||{};paragraphs[msg.paragraphId]={...sticky,paragraph:msg.paragraph};const current={docId:msg.docId,origin:new URL(url).origin,updatedAt:Date.now(),paragraphs,dailyCap:true,...(prior.lastWord?{lastWord:prior.lastWord}:{})};docs.set(tabId,current);await persistDoc(tabId,current);chrome.runtime.sendMessage({type:'PAGE_UPDATED',tabId}).catch(()=>{});
  return sticky;
 }
 if(saved&&saved.hash===msg.hash&&saved.translation&&saved.translation!=='待确认')aligned={translation:saved.translation};
 else aligned=await alignViaScheduler({msg,tokens:tokenPayload,settings:s,timing,priority:msg.priority,sender,kind:'translate'});
 aligned={...aligned,links:[],groups:[],alignmentReady:false,status:aligned.translation==='待确认'?'fallback':'translated'};
 translatedAt=Date.now();const early={paragraphId:msg.paragraphId,hash:msg.hash,tokens,lexicon:Object.fromEntries([...new Set(tokens.map(t=>t.w))].map(w=>[w,lookup(w,dict)])),...aligned,translatedAt};
 const latest=docs.get(tabId);if(latest&&latest.docId!==msg.docId)return early;const doc=latest||{docId:msg.docId,origin:new URL(url).origin,paragraphs:{}};doc.paragraphs[msg.paragraphId]={...early,paragraph:msg.paragraph};docs.set(tabId,doc);
 await notifyParagraph(msg,sender,early);
 }catch(err){if(err.code==='cancelled')return {paragraphId:msg.paragraphId,hash:msg.hash,status:'cancelled'};const host=(()=>{try{return new URL(s.proxyUrl||DEFAULT_PROXY).host}catch{return ''}})();aligned=err?.code&&!['health','network'].includes(err.code)?{translation:'',links:[],groups:[],status:'error',error:{code:err.code,status:err.status,message:String(err.message||'翻译服务暂不可用').slice(0,160),host,retryAfter:err.retryAfter||0}}:{translation:'',links:[],groups:[],status:'offline',error:{code:'proxy_unreachable',host}};// quota_exhausted is the proxy's DAILY AI quota, even with Retry-After: 60.
 const attempt=Math.max(0,Math.min(5,Number(msg.retryAttempt)||0));
 if(err.code==='daily_cap'||err.code==='quota_exhausted'){aligned.status='error';aligned.error.message='今天的 AI 额度用完了，明早 8 点恢复';aligned.error.code='daily_cap';}
 else if(err.code==='rate_limit'||err.code==='upstream_error'){if(attempt<1){const delay=Math.max(err.retryAfter||60,60);aligned.status='waiting';aligned.error.retryDelay=delay;aligned.error.message=err.code==='upstream_error'?`上游暂不可用，约 ${delay} 秒后自动重试一次`:`请求较多，约 ${delay} 秒后自动重试一次`;}else{aligned.status='error';aligned.error.message=err.code==='upstream_error'?'上游模型暂不可用':'请求较多，请稍后重试';}}
 console.warn('[Contextual] proxy',aligned.status,aligned.error.code,host);}
 const result={paragraphId:msg.paragraphId,hash:msg.hash,tokens,lexicon:Object.fromEntries([...new Set(tokens.map(t=>t.w))].map(w=>[w,lookup(w,dict)])),translation:aligned.translation,links:aligned.links||[],groups:aligned.groups||[],partial:Boolean(aligned.partial),missing:Array.isArray(aligned.missing)?aligned.missing:[],status:aligned.status,alignmentReady:aligned.alignmentReady!==false&&aligned.status==='ok',error:aligned.error||null,segMode:'dict',warnings:[],translatedAt:typeof translatedAt==='number'?translatedAt:aligned.translatedAt||null};const prior=await docFor(tabId);const live=docs.get(tabId);if(live&&live.docId!==msg.docId)return result;if(prior&&live?.docId===prior.docId&&live.lastWord&&!prior.lastWord)prior.lastWord=live.lastWord;if(live?.docId===msg.docId&&live.lastWord&&(!prior||prior.docId!==msg.docId)){/* keep click card across loading wipe */}const paragraphs=prior?.docId===msg.docId?(prior.paragraphs||{}):{};const clicked=deferredParagraphs.get(deferredKey(msg,sender));const resultTerminal=['error','offline','align_failed'].includes(result.status)||result.error?.code==='daily_cap'||result.error?.code==='quota_exhausted';if(resultTerminal&&clicked){clearTimeout(clicked.timer);deferredParagraphs.delete(deferredKey(msg,sender));}paragraphs[msg.paragraphId]=(clicked?.alignRequested&&!resultTerminal)?clicked.result:{...result,paragraph:msg.paragraph};let snapshotKeys=Object.keys(paragraphs);while(snapshotKeys.length>200||JSON.stringify(paragraphs).length>4*1024*1024){const id=snapshotKeys.shift();delete paragraphs[id];for(const [key,p]of deferredParagraphs)if(p.sender.tab.id===tabId&&p.msg.docId===msg.docId&&p.msg.paragraphId===id){clearTimeout(p.timer);deferredParagraphs.delete(key);}}const carryLw=(prior?.docId===msg.docId&&prior.lastWord)||(live?.docId===msg.docId&&live.lastWord)||null;const current={docId:msg.docId,origin:new URL(url).origin,updatedAt:Date.now(),paragraphs,dailyCap:Boolean(prior?.docId===msg.docId&&prior.dailyCap)||result.error?.code==='daily_cap'||result.error?.code==='quota_exhausted'||Object.values(paragraphs).some(p=>p?.error?.code==='daily_cap'||p?.error?.code==='quota_exhausted'),...(carryLw?{lastWord:carryLw}:{})};const lw=current.lastWord;
 docs.set(tabId,current);
 const retryAfterFail=lw?.paragraphId===msg.paragraphId&&lw.alignNote==='翻译失败';
 if(lw?.paragraphId===msg.paragraphId&&(resultTerminal||!clicked?.alignRequested)){
  syncLastWordFromParagraph(tabId,msg.docId,msg.paragraphId,paragraphs[msg.paragraphId],{keepWaiting:!resultTerminal&&(result.status==='translated'||result.status==='fallback')});
 }
 await persistDoc(tabId,current);chrome.runtime.sendMessage({type:'PAGE_UPDATED',tabId}).catch(()=>{});
 if(result.status==='translated'||result.status==='fallback'){
  if(!clicked?.alignRequested){const pending={msg,sender,result:paragraphs[msg.paragraphId],tokens:tokenPayload,settings:s,timing,translatedAt:paragraphs[msg.paragraphId]?.translatedAt||null};deferredParagraphs.set(deferredKey(msg,sender),pending);if(lw?.paragraphId===msg.paragraphId){lw.waitingAlign=true;pending.retryAfterFail=retryAfterFail;pending.focusTokenId=String(lw.tokenId);pending.msg.promoted=true;pending.msg.priority='visible';pending.alignRequested=false;void completeAlignment(pending);}}
 }
 return result;}
const BALL_MENU = 'zhext-ball', BALL_SHOW_MENU = 'zhext-show-ball';
let ballWrites = Promise.resolve(), ballMenuVersion = 0;
function ballContext(sender) {
 const tabId=sender.tab?.id;
 if(!Number.isInteger(tabId)||sender.frameId!==0||!/^https?:\/\//.test(sender.url||''))throw new Error('invalid_ball_sender');
 return {tabId,host:new URL(sender.url).hostname};
}
async function ballState(tabId,host){
 const local=await chrome.storage.local.get({'v5.bilingualOn':true,'v5.ballPosition':.5,'v5.ballDisabled':false,'v5.ballHiddenSites':[]});
 const key=`ballHidden:${tabId}`,session=await chrome.storage.session.get(key);
 return {ok:true,bilingualOn:local['v5.bilingualOn']!==false,position:local['v5.ballPosition'],hidden:Boolean(session[key]||local['v5.ballDisabled']||local['v5.ballHiddenSites'].includes(host))};
}
function writeBallVisibility(tabId,host,scope,hidden){
 const task=ballWrites.catch(()=>{}).then(async()=>{
  if(scope==='session')await chrome.storage.session.set({[`ballHidden:${tabId}`]:hidden});
  if(scope==='site'){const local=await chrome.storage.local.get({'v5.ballHiddenSites':[]});const sites=local['v5.ballHiddenSites'].filter(site=>site!==host);if(hidden)sites.push(host);await chrome.storage.local.set({'v5.ballHiddenSites':sites});}
  if(scope==='global')await chrome.storage.local.set({'v5.ballDisabled':hidden});
  if(scope==='all'){const local=await chrome.storage.local.get({'v5.ballHiddenSites':[]});await chrome.storage.local.set({'v5.ballDisabled':false,'v5.ballHiddenSites':local['v5.ballHiddenSites'].filter(site=>site!==host)});await chrome.storage.session.remove(`ballHidden:${tabId}`);}
  void refreshBallMenu();return await ballState(tabId,host);
 });
 ballWrites=task;return task;
}
async function refreshBallMenu(){
 if(!chrome.contextMenus)return;
 const version=++ballMenuVersion;
 try{const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});const visible=Boolean(tab?.id&&/^https?:\/\//.test(tab.url||'')&&(await ballState(tab.id,new URL(tab.url).hostname)).hidden);if(version===ballMenuVersion)await chrome.contextMenus.update(BALL_MENU,{visible});}catch{}
}
async function restoreBall(tab){
 if(!tab?.id||!/^https?:\/\//.test(tab.url||''))return;
 await writeBallVisibility(tab.id,new URL(tab.url).hostname,'all',false);
 try{await chrome.tabs.sendMessage(tab.id,{type:'SHOW_BALL'},{frameId:0});}
 catch{await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content/ball.js']});await chrome.tabs.sendMessage(tab.id,{type:'SHOW_BALL'},{frameId:0}).catch(()=>{});}
}
chrome.contextMenus?.onClicked.addListener((info,tab)=>{if(info.menuItemId===BALL_SHOW_MENU)void restoreBall(tab).catch(()=>{});});
chrome.action.onClicked.addListener(tab=>{if(!tab?.id)return;const tabId=tab.id;chrome.sidePanel.setOptions({tabId,path:`side_panel.html?tabId=${tabId}`,enabled:true}).catch(()=>{});chrome.sidePanel.open({tabId}).catch(()=>{});void (async()=>{try{await chrome.scripting.executeScript({target:{tabId},func:()=>{window.__zhextManual=true;}});await chrome.scripting.executeScript({target:{tabId},files:['bootstrap.js']});}catch{}})();});
// Startup markers survive worker suspension; navigation resets them for the next document.
const startupUrl=url=>{const u=new URL(url);return u.origin+u.pathname+u.search;};
async function markStarted(sender,skipped=false){if(!sender.tab?.id)return;await chrome.storage.session.set({[`started:${sender.tab.id}`]:{url:startupUrl(sender.url),documentId:sender.documentId||'',skipped}});}
chrome.runtime.onMessage.addListener((m,sender,sendResponse)=>{
 if(m.type==='OPEN_SIDE_PANEL'){
  if(sender.frameId!==0||!Number.isInteger(sender.tab?.id)||!/^https?:\/\//.test(sender.url||'')||!['wordbook','ai','settings'].includes(m.view)){sendResponse({ok:false,error:{code:'invalid_panel_request'}});return;}
  const tabId=sender.tab.id;
  chrome.sidePanel.setOptions({tabId,path:`side_panel.html?tabId=${tabId}&view=${m.view}`,enabled:true}).catch(()=>{});
  chrome.sidePanel.open({tabId}).then(()=>sendResponse({ok:true}),()=>sendResponse({ok:false,error:{code:'panel_open_failed'}}));
  return true;
 }
 (async()=>{try{
 if(m.type==='BALL_STATE'){const {tabId,host}=ballContext(sender);return await ballState(tabId,host);}
 if(m.type==='BALL_VISIBILITY'){const {tabId,host}=ballContext(sender);if(!['session','site','global'].includes(m.scope)||typeof m.hidden!=='boolean')return {ok:false};return await writeBallVisibility(tabId,host,m.scope,m.hidden);}
 if(m.type==='RESTORE_BALL'){
  if(!sender.url?.startsWith(chrome.runtime.getURL('side_panel.html'))||!Number.isInteger(m.tabId))return {ok:false};
  const tab=await chrome.tabs.get(m.tabId);await restoreBall(tab);return {ok:true};
 }
if(m.type==='BOOTSTRAP_STATE'){const s=await settings(),url=sender.url||'',gate=unsafe(url,Boolean(m.password));const origin=new URL(url).origin;if(excluded(url,s)){await markStarted(sender,true);return {ok:true,state:'excluded'};}if(gate){await markStarted(sender,true);return {ok:true,state:'blocked',message:gate};}return {ok:true,state:'allowed',origin};}

 if(m.type==='PREFETCH_CANCEL'){cancelPrefetch(sender,m);return {ok:true};}
 if(m.type==='PRIORITY_PROMOTE'){promoteParagraph(m,sender);return {ok:true};}
 if(m.type==='PARAGRAPH_REQUEST'){const tabId=sender.tab?.id;let pending=pendingParagraphs.get(tabId);if(!pending)pendingParagraphs.set(tabId,pending=new Set());pending.add(m);const keepAlive=setInterval(()=>{void chrome.runtime.getPlatformInfo().catch(()=>{});},20000);try{const timing=debugTiming?{tabId:sender.tab?.id,acquireMs:0}:null,queuedAt=timing?Date.now():0,release=await acquire(sender.tab?.id);if(timing)timing.acquireMs=Date.now()-queuedAt;try{return {ok:true,data:await processParagraph(m,sender,timing)};}finally{release();}}finally{clearInterval(keepAlive);pending.delete(m);if(!pending.size&&pendingParagraphs.get(tabId)===pending)pendingParagraphs.delete(tabId);}}
 if(m.type==='PAGE_UPDATED'&&sender.tab?.id){if(sender.frameId!==0||typeof m.noParagraphs!=='boolean')return {ok:false};const tabId=sender.tab.id,s=await settings(),url=sender.url||'';if(unsafe(url,false)||excluded(url,s))return {ok:false};const prior=await docFor(tabId),doc=prior?.docId===m.docId?prior:{docId:m.docId,origin:new URL(url).origin,paragraphs:{}};doc.noParagraphs=m.noParagraphs;doc.updatedAt=Date.now();docs.set(tabId,doc);await persistDoc(tabId,doc);chrome.runtime.sendMessage({type:'PAGE_UPDATED',tabId}).catch(()=>{});return {ok:true};}
 if(m.type==='START_CONTENT'){if(!sender.tab?.id)return {ok:false};await chrome.sidePanel.setOptions({tabId:sender.tab.id,path:`side_panel.html?tabId=${sender.tab.id}`,enabled:true}).catch(()=>{});try{await chrome.scripting.executeScript({target:{tabId:sender.tab.id,...(sender.documentId?{documentIds:[sender.documentId]}:{})},files:['content/ball.js']});await chrome.scripting.executeScript({target:{tabId:sender.tab.id,...(sender.documentId?{documentIds:[sender.documentId]}:{})},files:['content.js']});await markStarted(sender);return {ok:true};}catch{return {ok:false,error:{code:'unavailable'}};}}
  if(m.type==='START_BOOTSTRAP'){if(!sender.tab?.id)return {ok:false};try{await chrome.scripting.executeScript({target:{tabId:sender.tab.id},files:['bootstrap.js']});return {ok:true};}catch{return {ok:false,error:{code:'unavailable'}}};}
if(m.type==='OPEN_OPTIONS'){await chrome.runtime.openOptionsPage();return {ok:true};}
 if(m.type==='STOP'){const tabId=sender.tab?.id;clearDeferred(tabId);pendingParagraphs.delete(tabId);docs.delete(tabId);await chrome.storage.session.remove(`doc:${tabId}`);return {ok:true};}

 if(m.type==='WORD_CLICK'){let d=await docFor(sender.tab?.id);if(!d&&sender.tab?.id&&m.docId&&([...(pendingParagraphs.get(sender.tab.id)||[])].some(x=>x.docId===m.docId)||m.paragraph)){d={docId:m.docId,origin:sender.url?new URL(sender.url).origin:'',paragraphs:{}};docs.set(sender.tab.id,d);}if(!d||d.docId!==m.docId)return {ok:false,error:{code:'stale'}};d.paragraphs=d.paragraphs||{};let p=d.paragraphs[m.paragraphId];
 if((!p||!p.translation)&&(m.translation||m.paragraph)){const nextTranslation=m.translation||p?.translation||'';p={paragraph:m.paragraph||p?.paragraph||'',translation:nextTranslation,status:m.status||p?.status||(nextTranslation?'translated':'pending'),alignmentReady:m.alignmentReady===true,partial:Boolean(m.partial),links:Array.isArray(m.links)?m.links:(p?.links||[]),hash:m.hash||p?.hash,tokens:p?.tokens,lexicon:p?.lexicon||{}};d.paragraphs[m.paragraphId]=p;}
 else if(p){if(!p.hash&&m.hash)p.hash=m.hash;if((!p.translation||p.translation==='待确认')&&m.translation)p.translation=m.translation;if(!p.paragraph&&m.paragraph)p.paragraph=m.paragraph;if(p.status==='pending'&&p.translation)p.status=m.status&&m.status!=='pending'?m.status:'translated';}
 const dict=await dictionary();
 let clickTok=m.token;const clickStart=m.token?.start??m.token?.s;if(p?.paragraph&&clickStart!=null){const full=Array.isArray(p.tokens)&&p.tokens[0]?.s!=null?p.tokens:segment(p.paragraph,dict);if(clickTok?.early||clickTok?.i<0||!Number.isInteger(clickTok?.i)||!full.some(t=>String(t.i)===String(clickTok?.i)&&t.w===clickTok?.w)){const hit=full.find(t=>Number(clickStart)>=t.s&&Number(clickStart)<t.e);if(hit)clickTok={w:hit.w,i:hit.i,s:hit.s,e:hit.e};}}
 const looked=lookup(clickTok.w,dict);const raw=m.lexicon||p?.lexicon?.[clickTok.w];const entry=(raw&&raw.pinyin)?raw:looked;const itemQuota=Boolean(d.dailyCap||p?.error?.code==='daily_cap'||p?.error?.code==='quota_exhausted');const keepEn=String(p?.translation||m.translation||'').trim();const alignFailed=p?.status==='align_failed'||p?.error?.code==='align_failed';const failEn=p?.local?'':(itemQuota?'今天的 AI 额度用完了，明早 8 点恢复':alignFailed?((keepEn&&keepEn!=='待确认')?keepEn:'翻译失败'):(p?.status==='error'||p?.status==='offline')?(p?.error?.message||p?.translation||''):'');const terminalFail=Boolean(itemQuota||alignFailed||p?.status==='error'||p?.status==='offline');const ready=Boolean(p&&(p.status==='ok'||p.alignmentReady===true)&&p.status!=='translated'&&p.status!=='fallback'&&p.status!=='pending');if(p&&entry)sanitizeFocusLink(p,clickTok.i,entry,clickTok.w);const hl0=wordHighlight(p,clickTok.i,entry,clickTok.w);const needGlossFix=highlightNeedsGlossRepair(hl0.highlightEn,entry);const needSentenceAlign=Boolean(keepEn&&keepEn!=='待确认')&&!itemQuota&&!alignFailed&&(p?.status==='ok'||p?.alignmentReady===true)&&(p?.links||[]).some(l=>highlightUseful(l.e))&&(!highlightUseful(hl0.highlightEn)||needGlossFix);const waitingAlign=!ready&&!terminalFail;
 const sentenceEn=failEn||((keepEn&&keepEn!=='待确认')?keepEn:(waitingAlign?'还没好':''));
 const alignNote=alignFailed?'翻译失败':(waitingAlign?'还没好':wordAlignNote(p,clickTok.i));
 const item={docId:m.docId,word:clickTok.w,tokenId:String(clickTok.i),...(clickStart!=null?{start:Number(clickStart),s:clickTok?.s??Number(clickStart),...(clickTok?.e!=null?{e:clickTok.e}:{})}:{}),lexicon:entry||{},paragraphId:m.paragraphId,sentenceZh:p?.paragraph||m.paragraph||'',sentenceEn,dailyCap:itemQuota,localAlignLabel:wordLocalAlignLabel(p,clickTok.i),local:Boolean(p?.local),partial:Boolean(p?.partial),waitingAlign,alignNote,group:m.group||null,...hl0};d.lastWord=item;docs.set(sender.tab.id,d);await persistDoc(sender.tab.id,d);if(p&&(p.status==='ok'||p.alignmentReady===true))await notifyParagraph({docId:m.docId,paragraphId:m.paragraphId,hash:p.hash||m.hash},sender,p,'PARAGRAPH_ALIGNED');chrome.runtime.sendMessage({type:'PANEL_WORD',tabId:sender.tab.id,item}).catch(()=>{});
 if(waitingAlign&&(p?.hash||m.hash))promoteParagraph({docId:m.docId,paragraphId:m.paragraphId,hash:p?.hash||m.hash},sender);
 if(p&&!d.dailyCap&&!['daily_cap','quota_exhausted'].includes(p.error?.code)&&(((p.status==='translated'||p.status==='fallback'||(p.alignmentReady===false&&Boolean(keepEn)))&&p.alignmentReady!==true&&p.status!=='ok'&&p.status!=='align_failed'&&p.status!=='pending')||needSentenceAlign)){
  const clickSettings=await settings();
  const paraHash=p.hash||m.hash;
  let pending=[...deferredParagraphs.values()].find(x=>x.sender.tab?.id===sender.tab.id&&sameParagraph(x.msg,{docId:m.docId,paragraphId:m.paragraphId,hash:paraHash}));
  if(!pending){
   const paragraph=p.paragraph||m.paragraph||'';
   if(paragraph){
    const full=Array.isArray(p.tokens)&&p.tokens[0]?.s!=null?p.tokens:segment(paragraph,dict);
    p.tokens=full;
    const tokenPayload=full.map(t=>({id:String(t.i),t:t.w}));
    const clickMsg={docId:m.docId,paragraphId:m.paragraphId,hash:paraHash,paragraph,priority:'visible',promoted:true};
    pending={msg:clickMsg,sender,result:p,tokens:tokenPayload,settings:clickSettings,timing:null,translatedAt:p.translatedAt||null};
    deferredParagraphs.set(deferredKey(clickMsg,sender),pending);
   }
  }
  if(pending){pending.focusTokenId=String(clickTok.i);pending.msg.promoted=true;pending.msg.priority='visible';pending.alignRequested=false;void completeAlignment(pending);}
 }
 return {ok:true};}

 if(m.type==='AI_REQUEST'){if(!sender.url?.startsWith(chrome.runtime.getURL('side_panel.html')))return {ok:false,error:{code:'untrusted'}};const s=await settings();try{return {ok:true,data:await proxy('/v1/ai',m.payload,s)};}catch(e){const message=e.code==='rate_limit'?'AI 请求太频繁，请稍后再试':e.code==='quota_exhausted'||e.code==='daily_cap'?'今天的 AI 额度用完了，明早 8 点恢复':e.code==='daily_cap'?e.message:e.name==='TypeError'||e.name==='TimeoutError'||e.name==='AbortError'?'连接失败，请检查代理地址或网络后重试':'AI 请求失败，请稍后重试';return {ok:false,error:{code:e.code||'error',message}};}}
 if(m.type==='GET_PANEL_STATE'){const tabId=Number(m.tabId);if(!sender.url?.startsWith(chrome.runtime.getURL('side_panel.html')))return {ok:false,error:{code:'untrusted'}};const d=await docFor(tabId);const local=await chrome.storage.local.get('v5.wordStates');return {ok:true,doc:d||null,states:local['v5.wordStates']||{}};}
 if(m.type==='WORD_STATE_SET'){if(!sender.url?.startsWith(chrome.runtime.getURL('side_panel.html'))||!['new','learning','known','ignored'].includes(m.state))return {ok:false,error:{code:'untrusted'}};const local=await chrome.storage.local.get('v5.wordStates'),states=local['v5.wordStates']||{};states[m.key]={state:m.state,updatedAt:new Date().toISOString()};await chrome.storage.local.set({'v5.wordStates':states});return {ok:true};}
 if(m.type==='PANEL_HOVER'){if(sender.tab?.id)chrome.runtime.sendMessage({...m,tabId:sender.tab.id}).catch(()=>{});return {ok:true};}
 return {ok:false,error:{code:'unknown'}};}catch(e){return {ok:false,error:{code:e.code||'error',message:e.message||'请求失败'}};}})().then(sendResponse);return true;});

// Persist the one-time install list across worker restarts; the map only coalesces in-flight attempts.
const installInjections=new Map();
function retryInstallTab(tabId){if(installInjections.has(tabId))return installInjections.get(tabId);const task=(async()=>{const key=`installTab:${tabId}`;try{if(!(await chrome.storage.session.get(key))[key])return;const tab=await chrome.tabs.get(tabId);if(tab.discarded||tab.frozen||tab.status==='unloaded')return;if(!/^https?:\/\//.test(tab.url||'')){await chrome.storage.session.remove(key);return;}const results=await chrome.scripting.executeScript({target:{tabId},files:['bootstrap.js']});if(results.some(r=>r.frameId===0&&r.result===true))await chrome.storage.session.remove(key);}catch{console.warn('[Contextual] 安装接入未完成，切回或加载完成后重试',tabId);}})().finally(()=>installInjections.delete(tabId));installInjections.set(tabId,task);return task;}
// Coalesce only the short grace period in memory; the durable decision is in session storage.
const startupChecks=new Set();
function checkTabStartup(tabId){if(startupChecks.has(tabId))return;startupChecks.add(tabId);setTimeout(async()=>{try{const tab=await chrome.tabs.get(tabId);if(tab.discarded||tab.frozen||tab.status!=='complete'||!/^https?:\/\//.test(tab.url||''))return;const key=`started:${tabId}`,started=(await chrome.storage.session.get(key))[key];if(started?.url===startupUrl(tab.url))return;await chrome.scripting.executeScript({target:{tabId},files:['bootstrap.js']});}catch{}finally{startupChecks.delete(tabId);}},2000);}
chrome.tabs.onActivated?.addListener(({tabId})=>{void retryInstallTab(tabId);checkTabStartup(tabId);void refreshBallMenu();});
chrome.tabs.onRemoved.addListener(tabId=>{clearDeferred(tabId);pendingParagraphs.delete(tabId);docs.delete(tabId);void chrome.storage.session.remove(`ballHidden:${tabId}`);void chrome.storage.session.remove(`doc:${tabId}`);void chrome.storage.session.remove(`installTab:${tabId}`);void chrome.storage.session.remove(`started:${tabId}`);});
chrome.tabs.onUpdated.addListener((tabId,change)=>{if(change.status==='loading'){const prior=docs.get(tabId);const inflight=Boolean([...translateQueue,...alignQueue,...[...alignBackoffs].map(e=>e.job),...[...inflightBatches].flatMap(b=>b.jobs)].some(j=>j.sender?.tab?.id===tabId))||Boolean(pendingParagraphs.get(tabId)?.length)||[...deferredParagraphs.values()].some(p=>p.sender?.tab?.id===tabId);const keepLw=inflight&&prior?.lastWord?{...prior.lastWord}:null;const keepDocId=prior?.docId,keepOrigin=prior?.origin,keepCap=Boolean(prior?.dailyCap);clearDeferred(tabId);pendingParagraphs.delete(tabId);docs.delete(tabId);void chrome.storage.session.remove(`doc:${tabId}`);void chrome.storage.session.remove(`started:${tabId}`);if(keepLw&&keepDocId){docs.set(tabId,{docId:keepDocId,origin:keepOrigin||'',updatedAt:Date.now(),paragraphs:{},lastWord:keepLw,dailyCap:keepCap});}}if(change.status==='complete'||change.frozen===false){void retryInstallTab(tabId);checkTabStartup(tabId);void refreshBallMenu();}});

chrome.runtime.onInstalled.addListener(async({reason})=>{if(reason!=='install'&&reason!=='update')return;
 if(chrome.contextMenus){await chrome.contextMenus.removeAll();chrome.contextMenus.create({id:BALL_MENU,title:'语境通',contexts:['page','selection','link','image'],visible:false});chrome.contextMenus.create({id:BALL_SHOW_MENU,parentId:BALL_MENU,title:'显示悬浮球',contexts:['page','selection','link','image']});void refreshBallMenu();}
 if(reason==='install')chrome.tabs.create({url:chrome.runtime.getURL('welcome.html')}).catch(()=>{});
 const tabs=await chrome.tabs.query({url:['http://*/*','https://*/*']}).catch(()=>[]);
 await chrome.storage.session.set(Object.fromEntries(tabs.filter(t=>t.id).map(t=>[`installTab:${t.id}`,true])));
 for(const t of tabs){if(t.id)void retryInstallTab(t.id);}
});

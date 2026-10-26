(async()=>{
 // Runs automatically (manifest content script, document_idle) and again when the toolbar icon is clicked.
 // An icon click sets window.__zhextManual first, so the consent bar is shown even if it was dismissed before.
 const manual=window.__zhextManual===true;window.__zhextManual=false;
 if(window.__zhextBootstrap&&!manual)return !!(window.__zhextContent||document.getElementById('zhext-consent'));window.__zhextBootstrap=true;
 if(window.top!==window)return;
 if(window.__zhextContent){if(manual)chrome.runtime.sendMessage({type:'START_CONTENT'}).catch(()=>{});return true;}
 if(document.getElementById('zhext-consent'))return true;
 // Auto mode only prompts on pages with a meaningful amount of Chinese text (SPAs get one more look later).
 const hanCount=()=>{const t=(document.body?.innerText||'').slice(0,40000);return (t.match(/\p{Script=Han}/gu)||[]).length;};
 if(!manual&&hanCount()<80){await new Promise(r=>setTimeout(r,2500));if(hanCount()<80){window.__zhextBootstrap=false;return true;}}
 const password=!!document.querySelector('input[type="password"]');
 const state=await chrome.runtime.sendMessage({type:'BOOTSTRAP_STATE',password,manual}).catch(()=>null);
 if(!state?.ok){window.__zhextBootstrap=false;return false;}
 if(state.state==='blocked'||state.state==='excluded'){if(!manual)return true;const bar=document.createElement('div');bar.textContent=state.message||'此站点已排除';bar.style.cssText='position:fixed;z-index:2147483647;bottom:12px;right:12px;background:#edf4ef;color:#20382e;padding:10px 14px;border-radius:10px;font:14px system-ui;box-shadow:0 4px 20px #0003';document.documentElement.append(bar);setTimeout(()=>bar.remove(),4500);return;}
 if(state.state==='allowed'){const started=await chrome.runtime.sendMessage({type:'START_CONTENT'}).catch(()=>null);if(!started?.ok)window.__zhextBootstrap=false;return !!started?.ok;}
 if(state.state==='dismissed'&&!manual)return true;
 const host=document.createElement('div');host.id='zhext-consent';host.attachShadow({mode:'open'});const root=host.shadowRoot;root.innerHTML=`<style>:host{all:initial}section{position:fixed;z-index:2147483647;bottom:12px;left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;max-width:min(92vw,850px);padding:12px 16px;border-radius:12px;background:#f2f7f3;color:#18362b;box-shadow:0 5px 28px #172b2240;font:14px/1.4 system-ui}button{border:0;border-radius:8px;padding:8px 12px;background:#245d49;color:white;font:inherit;cursor:pointer}button.secondary{background:#e3ece6;color:#284a3b}span{flex:1}</style><section role="region" aria-label="Contextual 语境通 · 双语阅读同意"><span><b>Contextual 语境通</b>：开启后，本站可见的中文段落会发送到你在设置里填写的翻译服务（默认为 Contextual 云端代理，由 Cloudflare Workers AI 生成英文对照），以后访问本站会自动显示对照。是否开启？</span><button data-action="allow">同意</button><button class="secondary" data-action="dismiss">不用了</button><button class="secondary" data-action="exclude">此站点不再提示</button></section>`;document.documentElement.append(host);
 root.addEventListener('click',async e=>{const decision=e.target?.dataset?.action;if(!decision)return;await chrome.runtime.sendMessage({type:'CONSENT_SET',origin:state.origin,decision});host.remove();if(decision==='allow')chrome.runtime.sendMessage({type:'START_CONTENT'});});
 return true;
})();

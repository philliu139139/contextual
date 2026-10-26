(async()=>{
 // Runs automatically (manifest content script, document_idle) and again when the toolbar icon is clicked.
 // An icon click sets window.__zhextManual first to bypass the automatic Han threshold.
 const manual=window.__zhextManual===true;window.__zhextManual=false;
 if(window.__zhextBootstrap&&!manual)return !!window.__zhextContent;window.__zhextBootstrap=true;
 if(window.top!==window)return;
 if(window.__zhextContent){if(manual)chrome.runtime.sendMessage({type:'START_CONTENT'}).catch(()=>{});return true;}
 // Auto mode only starts on pages with a meaningful amount of Chinese text (SPAs get one more look later).
 const hanCount=()=>{const t=(document.body?.innerText||'').slice(0,40000);return (t.match(/\p{Script=Han}/gu)||[]).length;};
 if(!manual&&hanCount()<80){await new Promise(r=>setTimeout(r,2500));if(hanCount()<80){window.__zhextBootstrap=false;return true;}}
 const password=!!document.querySelector('input[type="password"]');
 const state=await chrome.runtime.sendMessage({type:'BOOTSTRAP_STATE',password,manual}).catch(()=>null);
 if(!state?.ok){window.__zhextBootstrap=false;return false;}
 if(state.state==='blocked'||state.state==='excluded'){if(!manual)return true;const bar=document.createElement('div');bar.textContent=state.message||'此站点已排除';bar.style.cssText='position:fixed;z-index:2147483647;bottom:12px;right:12px;background:#edf4ef;color:#20382e;padding:10px 14px;border-radius:10px;font:14px system-ui;box-shadow:0 4px 20px #0003';document.documentElement.append(bar);setTimeout(()=>bar.remove(),4500);return;}
 if(state.state==='allowed'){const started=await chrome.runtime.sendMessage({type:'START_CONTENT'}).catch(()=>null);if(!started?.ok)window.__zhextBootstrap=false;return !!started?.ok;}
 return false;
})();

// align-click-card: after click + real proxy-shaped align, card shows EN with hit highlight.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const fixture = {"paragraph": "在先秦两汉文献中，「茶」尚未作为独立字广泛使用。", "tokens": [{"i": 0, "w": "在"}, {"i": 1, "w": "先秦"}, {"i": 2, "w": "两汉"}, {"i": 3, "w": "文献"}, {"i": 4, "w": "中"}, {"i": 5, "w": "，"}, {"i": 6, "w": "「"}, {"i": 7, "w": "茶"}, {"i": 8, "w": "」"}, {"i": 9, "w": "尚未"}, {"i": 10, "w": "作为"}, {"i": 11, "w": "独立"}, {"i": 12, "w": "字"}, {"i": 13, "w": "广泛"}, {"i": 14, "w": "使用"}, {"i": 15, "w": "。"}], "translation": "In pre-Qin and Han dynasty texts, the character \"茶\" (tea) had not yet been widely used as an independent character.", "links": [{"t": "0", "e": "In", "span": [0, 2], "status": "ok"}, {"t": "1", "e": "pre-Qin", "span": [3, 10], "status": "ok"}, {"t": "2", "e": "and Han dynasty", "span": [11, 26], "status": "ok"}, {"t": "3", "e": "texts", "span": [27, 32], "status": "ok"}, {"t": "4", "e": "", "span": null, "status": "implicit"}, {"t": "5", "e": "", "span": null, "status": "implicit"}, {"t": "6", "e": "", "span": null, "status": "implicit"}, {"t": "7", "e": "", "span": null, "status": "待确认"}, {"t": "8", "e": "", "span": null, "status": "implicit"}, {"t": "9", "e": "had not yet been", "span": [58, 74], "status": "ok"}, {"t": "10", "e": "as", "span": [87, 89], "status": "ok"}, {"t": "11", "e": "independent", "span": [93, 104], "status": "ok"}, {"t": "12", "e": "character", "span": [105, 114], "status": "ok"}, {"t": "13", "e": "widely", "span": [75, 81], "status": "ok"}, {"t": "14", "e": "used", "span": [82, 86], "status": "ok"}, {"t": "15", "e": "", "span": null, "status": "implicit"}], "groups": [{"t": ["1", "2", "3", "4"], "e": "In pre-Qin and Han dynasty texts", "span": [0, 32]}]};
const firstTok = fixture.tokens.find(t => t.w === '文献');
const firstLink = fixture.links.find(l => String(l.t) === String(firstTok.i) && l.e);
const secondTok = fixture.tokens.find(t => t.w === '先秦');
const secondLink = fixture.links.find(l => String(l.t) === String(secondTok.i) && l.e);
assert.ok(firstLink?.e, 'fixture must include 文献 English from real /v1/align');
assert.ok(secondLink?.e, 'fixture must include 先秦 English from real /v1/align');

function textOf(n){
  if(!n) return '';
  if(n.children && n.children.length) return n.children.map(textOf).join('');
  return n.textContent||'';
}

function node(tag='div'){
  return {
    tag, children:[], dataset:{}, handlers:{}, className:'', textContent:'',
    append(...items){
      for(const it of items){
        if(it==null) continue;
        if(typeof it==='string'||typeof it==='number'){
          this.children.push({tag:'#text', textContent:String(it), children:[]});
        } else this.children.push(it);
      }
    },
    replaceChildren(...items){ this.children=[]; this.textContent=''; this.append(...items); },
    setAttribute(){},
    addEventListener(type,fn){ this.handlers[type]=fn; },
    querySelector(sel){
      if(sel==='.sentence-en') return this.children.find(c=>c.className==='sentence-en')||null;
      if(sel==='.sentence-en-hit') return this.children.find(c=>c.className==='sentence-en-hit')||null;
      if(sel==='.local-align-label') return this.children.find(c=>c.className==='local-align-label')||null;
      return null;
    },
  };
}

function loadPanel(){
  const elements=new Map();
  const ctx=vm.createContext({
    location:{search:'?tabId=1'}, URLSearchParams,
    document:{
      querySelector(selector){ if(!elements.has(selector)) elements.set(selector, node()); return elements.get(selector); },
      createElement:node,
      createTextNode(text){ return {tag:'#text', textContent:String(text), children:[]}; },
    },
    chrome:{ runtime:{ getURL:(p)=>'chrome-extension://test/'+p, sendMessage:async()=>({ok:true,data:{text:'Answer'}}) } },
    fetch:async()=>({ok:true, json:async()=>({})}),
    CSS:{ escape:s=>String(s) },
  });
  const source=fs.readFileSync(new URL('../side_panel.js', import.meta.url), 'utf8');
  // Same trick as sidepanel-pending-ai-test: stop before resetPage/followActive wipe state.
  vm.runInContext(source.slice(0, source.indexOf('function resetPage(')), ctx);
  return { ctx, elements };
}

function render(ctx, item){
  const payload=JSON.stringify(item);
  vm.runInContext(`active=${payload};queue=[active];renderCards()`, ctx);
}

function cardOf(elements){
  return elements.get('#large-card-host').children[0];
}

function sentenceInfo(card){
  const sent=card.children.find(c=>c.className==='sentence-en');
  if(!sent) return { sent:null, hit:null, texts:card.children.map(c=>textOf(c)) };
  const hit=sent.children.find(c=>c.className==='sentence-en-hit');
  return { sent: textOf(sent), hit: hit?textOf(hit):null, texts:card.children.map(c=>textOf(c)) };
}

{
  const { ctx, elements } = loadPanel();
  render(ctx, {
    word:'文献', tokenId:String(firstTok.i), paragraphId:'p1',
    sentenceZh: fixture.paragraph, sentenceEn:'还没好',
    lexicon:{ pinyin:'wén xiàn', gloss:'literature' },
  });
  let card=cardOf(elements);
  assert.ok(card.children.some(c=>textOf(c)==='还没好'), 'first paint keeps 还没好');
  assert.equal(card.children.find(c=>c.className==='sentence-en'), undefined);

  // Simulate PANEL_WORD after completeAlignment with real proxy translation + link.
  render(ctx, {
    word:'文献', tokenId:String(firstTok.i), paragraphId:'p1',
    sentenceZh: fixture.paragraph, sentenceEn: fixture.translation,
    lexicon:{ pinyin:'wén xiàn', gloss:'literature' },
    highlightEn: firstLink.e, highlightSpan: firstLink.span,
    local:false, localAlignLabel:'',
  });
  card=cardOf(elements);
  const info=sentenceInfo(card);
  assert.ok(info.sent, 'AI align must render .sentence-en (regression: showLocal gated it away / p0 never rendered)');
  assert.equal(info.sent, fixture.translation);
  assert.equal(info.hit, firstLink.e);
  assert.ok(!info.texts.includes('还没好'), '还没好 must clear after align');
  console.log('PASS first click→align: sentence-en + hit', info.hit);
}

{
  const { ctx, elements } = loadPanel();
  render(ctx, {
    word:'先秦', tokenId:String(secondTok.i), paragraphId:'p1',
    sentenceZh: fixture.paragraph, sentenceEn: fixture.translation,
    lexicon:{ pinyin:'xiān qín', gloss:'pre-Qin' },
    highlightEn: secondLink.e, highlightSpan: secondLink.span,
  });
  const info=sentenceInfo(cardOf(elements));
  assert.ok(info.sent, 'second click in same paragraph still shows sentence-en');
  assert.equal(info.hit, secondLink.e);
  console.log('PASS second click: sentence-en + hit', info.hit);
}

{
  const bg=fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  assert.match(bg, /function wordHighlight\(p,tokenId\)/);
  assert.match(bg, /\.\.\.wordHighlight\(p,m\.token\.i\)/);
  assert.match(bg, /Object\.assign\(doc\.lastWord,wordHighlight\(result,doc\.lastWord\.tokenId\)\)/);
  // Evaluate wordHighlight by slicing a balanced body (nested braces break /[^}]+/).
  const start=bg.indexOf('function wordHighlight(p,tokenId){');
  assert.ok(start>=0);
  let i=start+('function wordHighlight(p,tokenId)').length, depth=0, end=-1;
  for(; i<bg.length; i++){ if(bg[i]==='{') depth++; else if(bg[i]==='}'){ depth--; if(depth===0){ end=i+1; break; } } }
  const wordHighlight=vm.runInNewContext('('+bg.slice(start,end)+')');
  const hl=wordHighlight({ links: fixture.links }, firstTok.i);
  assert.equal(hl.highlightEn, firstLink.e);
  assert.deepEqual(hl.highlightSpan, firstLink.span);
  const hl2=wordHighlight({ links: fixture.links }, secondTok.i);
  assert.equal(hl2.highlightEn, secondLink.e);
  console.log('PASS wordHighlight from real proxy links');
}

console.log('PASS align-click-card-test');

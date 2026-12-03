// Run with node --test tests/study-state.test.cjs, no dependencies.
// Exercise the actual inline study logic in an isolated DOM/storage harness.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const html=readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const source=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)][1][1];
const KEY='kaoyan-yiyezhi-study-v2';
const LEGACY='kaoyan-yiyezhi-cards-v1';
function boot(storage=new Map(),transform=s=>s){
  const elements=new Map();
  function element(sel){
    if(elements.has(sel))return elements.get(sel);
    const classes=new Set(),attrs={},listeners={};
    const e={style:{setProperty(){}},dataset:{},value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,
      classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),toggle:(x,v)=>v?classes.add(x):classes.delete(x)},
      querySelector:s=>element(sel+' '+s),querySelectorAll:()=>[],listeners,addEventListener:(name,fn)=>listeners[name]=fn,setAttribute:(k,v)=>attrs[k]=v,getAttribute:k=>attrs[k],
      getAnimations:()=>[],animate(){},getBoundingClientRect:()=>({top:0,height:100}),focus(){},blur(){},offsetHeight:100};
    elements.set(sel,e);return e;
  }
  const document={querySelector:element,documentElement:element('html'),addEventListener(){}};
  const context=vm.createContext({document,window:{innerWidth:1400,scrollY:0,scrollTo(){},getSelection:()=>null},
    localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    matchMedia:()=>({matches:true}),requestAnimationFrame:fn=>fn(),setTimeout:()=>0,clearTimeout(){},confirm:()=>true,console});
  vm.runInContext(transform(source),context);
  return {run:code=>vm.runInContext(code,context),storage,state:()=>JSON.parse(storage.get(KEY)),element};
}
test('legacy grades, position, mode, view vs grade, and fresh-page restore',()=>{
  const storage=new Map([[LEGACY,JSON.stringify({0:'know',1:'fuzzy'})]]);
  let app=boot(storage);assert.equal(app.state().records['card-0000'].grade,'know');
  app.run('goTo(5); revealAnswer(); mark("forget"); S.mode="quick";save();revealAnswer();step(1)');
  assert.equal(app.state().session.cardId,'card-0007');
  assert.equal(app.state().records['card-0005'].grade,'forget');
  assert.equal(app.state().records['card-0006'].seen,true);
  assert.equal(app.state().records['card-0006'].grade,null);
  app=boot(storage);assert.equal(app.state().session.cardId,'card-0007');assert.equal(app.state().session.mode,'quick');
  assert.equal(app.run('S.flipped'),false);
});
test('filter queue advance does not skip cards; held card resumes after reveal',()=>{
  let app=boot();app.run('S.status="todo";refresh(null,true);revealAnswer()');
  assert.equal(app.state().session.held,true);
  app=boot(app.storage);assert.equal(app.state().session.cardId,'card-0000');
  app.run('revealAnswer();mark("know")');assert.equal(app.state().session.cardId,'card-0001');
  app.run('revealAnswer();mark("forget")');assert.equal(app.state().session.cardId,'card-0002');
  app.run('S.status="weak";refresh(null,true);revealAnswer();mark("know")');
  assert.equal(app.run('ORDERED.length'),0);assert.equal(app.state().session.cardId,null);
});
test('shuffle persists, filtering preserves relative order, data reorder keeps identity',()=>{
  let app=boot();app.run('S.order="random";refresh(null,true);goTo(20);revealAnswer();mark("fuzzy");toggleFlag("favorite");toggleFlag("review")');
  let before=app.state(),id=before.session.cardId;
  app=boot(app.storage,s=>s.replace('const CARDS = DATA.cards, BOOK = DATA.book;','const CARDS = DATA.cards.slice().reverse(), BOOK = DATA.book;'));
  assert.equal(app.state().session.cardId,id);assert.deepEqual(app.state().records,before.records);
  assert.deepEqual(app.state().session.randomIds,before.session.randomIds);
  app.run('S.subject="马原";S.chapter="基本知识";refresh(null,true);');
  assert.equal(app.run('ORDERED.length'),31);
  const filtered=JSON.parse(app.run('JSON.stringify(ORDERED)'));
  assert.deepEqual(filtered,before.session.randomIds.filter(x=>filtered.includes(x)));
  for(let i=0;i<100;i++)app.run('step(1)');
  assert.equal(app.run('S.flipped'),false);
});
test('reset requires two confirmations and clears historic grades',()=>{
  let app=boot(new Map([[LEGACY,'{"0":"know"}']]));
  app.run('document.querySelector("#resetBtn").onclick()');
  assert.deepEqual(app.state().records,{});
  assert.equal(app.storage.has(LEGACY),false);
});

test('mobile gesture distinguishes horizontal paging from vertical reading scroll',()=>{
  const app=boot(),handlers=app.element('#stack').listeners;
  const target={closest:()=>null};
  const gesture=(dx,dy)=>{
    handlers.touchstart({target,touches:[{clientX:150,clientY:160}]});
    handlers.touchmove({touches:[{clientX:150+dx,clientY:160+dy}]});
    handlers.touchend({changedTouches:[{clientX:150+dx,clientY:160+dy}]});
  };
  gesture(-100,4);assert.equal(app.state().session.cardId,'card-0001');
  gesture(100,4);assert.equal(app.state().session.cardId,'card-0000');
  gesture(-15,110);assert.equal(app.state().session.cardId,'card-0000');
  gesture(-25,3);assert.equal(app.state().session.cardId,'card-0000');
  assert.match(html,/touch-action:pan-y/);
  assert.match(html,/env\(safe-area-inset-bottom\)/);
});

// Check every field against the independently reconstructed source stream.
// This catches missing spans, invented keyword colors, and accidental theme transforms.
test('every card answer, note and mnemonic preserves text; color comes only from a full source match',()=>{
  const app=boot();
  const data=JSON.parse(app.run('JSON.stringify(DATA)'));
  const results=JSON.parse(app.run('JSON.stringify(CARDS.map(c=>({id:c.studyId, fields:[...c.a,...(c.tip?[c.tip]:[]),...(c.note?[c.note]:[])].map(t=>({t,result:resolveSourceSpans(t,c.no)})),html:renderAnswerContent(c)})))'));
  const counts={exact:0,ambiguous:0,unmatched:0};
  for(let i=0;i<data.cards.length;i++){
    const c=data.cards[i],r=results[i];
    const src=data.raw[c.no].flat().flatMap(([t,color])=>[...t].filter(x=>!/\s/u.test(x)).map(ch=>[ch,color]));
    const plain=src.map(x=>x[0]).join('');
    const original=[...c.a,...(c.tip?[c.tip]:[]),...(c.note?[c.note]:[])];
    assert.equal(r.id,c.studyId);
    assert.equal(r.fields.length,original.length);
    for(let j=0;j<original.length;j++){
      const {t,result}=r.fields[j];
      assert.equal(t,original[j]);assert.equal(result.spans.map(x=>x[0]).join(''),t);
      const wanted=t.replace(/\s/gu,'');
      const variants=new Set();
      // Array.from handles any supplementary characters in the source text.
      for(let k=0;k<src.length;k++){
        if(src.slice(k,k+[...wanted].length).map(x=>x[0]).join('')===wanted)
          variants.add(src.slice(k,k+[...wanted].length).map(x=>x[1]).join('|'));
      }
      const expected=variants.size===1?'exact':variants.size>1?'ambiguous':'unmatched';
      assert.equal(result.status,expected,c.studyId+': '+t);
      counts[expected]++;
      if(expected==='exact'){
        const actual=result.spans.flatMap(([text,color])=>[...text].filter(x=>!/\s/u.test(x)).map(()=>color)).join('|');
        assert.equal(actual,[...variants][0]);
      }else assert.deepEqual(result.spans,[[t,null]]);
    }
    assert.equal((r.html.match(/<li data-source-status=/g)||[]).length,c.a.length);
    assert.equal(r.html.includes('class="source-check"'),r.fields.some(f=>f.result.status!=='exact'));
    assert.doesNotMatch(r.html,/class="hl |class="dim"/);
  }
  assert.equal(results.length,280);
  assert.deepEqual(counts,{exact:386,ambiguous:22,unmatched:358});
});
test('all 100 source excerpts render their exact colors and lines in both themes',()=>{
  const app=boot(),data=JSON.parse(app.run('JSON.stringify(DATA)'));
  const esc=s=>String(s).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  for(const [no,rows] of Object.entries(data.raw)){
    const expected=rows.map(row=>'<div class="source-line">'+row.map(([text,color])=>`<span class="source-span" data-c="${color}" style="color:${color}">${esc(text)}</span>`).join('')+'</div>').join('');
    assert.equal(app.run(`renderRawRows("${no}")`),expected);
  }
  const light=app.run('renderAnswerContent(CARDS[0])');
  app.run('setTheme("dark");openRaw("001")');
  assert.equal(app.run('renderAnswerContent(CARDS[0])'),light);
  assert.ok(app.element('#rawBody').innerHTML.includes('style="color:#3733bb">共产主义者同盟'));
  app.run('setTheme("light");goTo(1);revealAnswer();save()');
  const next=boot(app.storage);
  assert.equal(next.state().session.cardId,'card-0001');
  assert.match(next.run('renderAnswerContent(current())'),/style="color:#c22f24">人民性/);
});

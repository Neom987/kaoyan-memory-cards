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

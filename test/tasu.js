// 見積・発注：「＋ 1行足す」は区分を勝手に決めない／場所・名称は入力中に候補が出る（./reset.sh のあとに node tasu.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows;
  await q("delete from lines where case_id='C1302'");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LT1','C1302',1,'クロス貼替','洋室',20,'㎡',1500,1000,'内装'),('LT2','C1302',2,'巾木交換','納戸',5,'m',800,500,'内装')");
  await q("insert into prices(id,name,alias,kind,unit,price,who) values ('PRT1','見本の単価表の工事','見本の別名','内装','式',1000,'')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1400,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>{ tab='order'; oFilter='すべて'; oCase='C1302'; oView='make'; oMode='見積'; render(); }); await p.waitForTimeout(500);
  await p.click('#addLine'); await p.waitForTimeout(1500);
  const nw=(await q("select id,kind,name from lines where case_id='C1302' and id not in ('LT1','LT2')"));
  ok('「＋ 1行足す」：区分は空のまま入る（内装に決めない）', nw.length===1&&nw[0].kind==='', nw);
  ok('足した行は「区分なし」に出て、区分の欄は（区分なし）', (await p.inputValue(`tr[data-l="${nw[0].id}"] [data-lf="kind"]`))==='');
  ok('足した行の「場所」にカーソルがある', await p.evaluate(id=>{ const a=document.activeElement; return !!a&&a.dataset.lf==='spec'&&a.closest('tr').dataset.l===id; },nw[0].id));
  const names=await p.$$eval('#dlName option',o=>o.map(x=>x.value)), specs=await p.$$eval('#dlSpec option',o=>o.map(x=>x.value));
  ok('名称の候補：単価表の工事名・別名と、これまで使った名称が出る', names.includes('見本の単価表の工事')&&names.includes('見本の別名')&&names.includes('クロス貼替')&&names.includes('巾木交換'), names.slice(0,8));
  ok('場所の候補：基本の場所と、これまで使った場所が出る', specs.includes('キッチン')&&specs.includes('洋室')&&specs.includes('納戸'), specs.slice(0,8));
  ok('場所・名称の欄が候補につながっている', (await p.getAttribute(`tr[data-l="${nw[0].id}"] [data-lf="name"]`,'list'))==='dlName'&&(await p.getAttribute(`tr[data-l="${nw[0].id}"] [data-lf="spec"]`,'list'))==='dlSpec');
  await p.fill(`tr[data-l="${nw[0].id}"] [data-lf="name"]`,'候補に無い新しい工事'); await p.press(`tr[data-l="${nw[0].id}"] [data-lf="name"]`,'Tab'); await p.waitForTimeout(1500);
  ok('候補に無い名称も、そのまま入れられる', (await q("select name from lines where id=$1",[nw[0].id]))[0].name==='候補に無い新しい工事');
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

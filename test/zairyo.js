// 材料・経費の子明細：項目の「＋材」で足す・見積のタブ＝予定／発注のタブ＝実際に注文した額・注文済みの分が案件の原価と月次に入る・案件No（./reset.sh のあとに node zairyo.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  await q("update cases set sales_rep='hq', sales=28000 where id='C1302'");
  await q("delete from lines where case_id='C1302'");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LA','C1302',1,'シングルレバー水栓交換','洗面所',1,'台',28000,8000,'設備'),('LB','C1302',2,'ルームクリーニング','全室',1,'式',30000,20000,'清掃')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const ctx=await b.newContext({viewport:{width:1540,height:840},deviceScaleFactor:1,permissions:['clipboard-read','clipboard-write']}); const p=await ctx.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1700), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  const num=s=>+String(s).replace(/[^\d-]/g,'');
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  const open=async m=>{ await p.evaluate(m=>{ tab='order'; oCase='C1302'; oMode=m; render(); },m); await w(); };
  await open('見積');
  const cost0=await p.evaluate(()=>costOf('C1302'));
  // 案件No
  ok('明細の上に「案件No AW-1302」。押すとコピーする', (await T('.ccode')).includes('AW-1302'));
  await p.click('.ccode'); await w();
  ok('コピーした知らせが出る', (await T('body')).includes('案件No AW-1302 をコピーした'));
  // 見積のタブ：＋材 で子明細を足す
  ok('項目の名称の右に「＋材」', !!(await p.$('tr[data-l="LA"] [data-madd="LA"]')));
  await p.click('tr[data-l="LA"] [data-madd="LA"]'); await w();
  ok('押すと、その項目のすぐ下に子の行ができる（親と同じ表の中）', await p.evaluate(()=>{ const a=document.querySelector('tr[data-l="LA"]'), k=a&&a.nextElementSibling; return !!k&&k.classList.contains('ko')&&k.children.length>=10; }));
  const fill=async(f,v)=>{ const i=await p.$(`tr.ko .mi[data-mf="${f}"]`); await i.fill(String(v)); await i.dispatchEvent('change'); await w(); };
  await fill('name','シングルレバー混合水栓 TKS05301J'); await fill('shop','Amazon'); await fill('budget',9300); await saved();
  let m=await one("select * from mats where case_id='C1302'");
  ok('保存される（品名・買う先・予定の単価・親の項目）', !!m&&m.name.includes('TKS05301J')&&m.shop==='Amazon'&&+m.budget===9300&&m.line_id==='LA'&&!m.bought_date, m&&{n:m.name,s:m.shop,b:m.budget,l:m.line_id});
  const est=await p.evaluate(()=>{ const tr=document.querySelector('tr[data-l="LA"]'), td=[...tr.children]; return {prof:td[13].textContent, sum:document.querySelector('#sumK').textContent, mbk:(document.querySelector('.mbk')||{}).textContent||''}; });
  ok('見積のタブ：親の粗利は、子の予定も引く（28,000 − 8,000 − 9,300 ＝ 10,700）', num(est.prof)===10700, est);
  ok('合計の行：原価に子の予定が入る（8,000＋20,000＋9,300）・「うち材料・経費」', est.sum.includes('37,300')&&est.mbk.includes('9,300'), est);
  ok('まだ注文していないので、案件の原価（案件台帳・月次）は変わらない', (await p.evaluate(()=>costOf('C1302')))===cost0);
  // 発注のタブ：実際の額
  await open('発注');
  const od0=await p.evaluate(()=>{ const td=[...document.querySelector('tr.ko').children]; return {bud:td[8].textContent, act:td[12].textContent, btn:document.querySelector('tr.ko .mst').textContent}; });
  ok('発注のタブ：実行予算に 9,300、実際原価は「未注文」、「注文した」のボタン', num(od0.bud)===9300&&od0.act.includes('未注文')&&od0.btn==='注文した', od0);
  await fill('price',9980); await saved();
  m=await one("select * from mats where case_id='C1302'");
  ok('実際の単価を入れると「注文済み」になる（注文した日が入る）', +m.price===9980&&!!m.bought_date, {p:m.price,d:m.bought_date});
  const od1=await p.evaluate(()=>{ const td=[...document.querySelector('tr.ko').children]; return {act:td[12].textContent, diff:td[13].textContent, btn:document.querySelector('tr.ko .mst').textContent, cost:costOf('C1302'), inc:costIncOf('C1302')}; });
  ok('実際原価 9,980・差額 −680・「注文済」', num(od1.act)===9980&&num(od1.diff)===-680&&od1.btn.includes('注文済'), od1);
  ok('案件の原価に入る（＋9,980。税込は＋10,978）', od1.cost===cost0+9980, {cost0,...od1});
  // ボタンで注文済みにする（予定の単価のまま）
  await p.click('tr[data-l="LA"] [data-madd="LA"]'); await w();
  const id2=await p.evaluate(()=>DB.mats[DB.mats.length-1].id);
  await p.evaluate(id=>{ const i=document.querySelector(`tr[data-m="${id}"] .mi[data-mf="name"]`); i.value='フレキ管'; i.dispatchEvent(new Event('change',{bubbles:true})); },id2); await w();
  const yo=await p.evaluate(id=>{ const td=[...document.querySelector(`tr[data-m="${id}"]`).children]; return td[8].textContent; },id2);
  ok('発注のタブで足した子明細は、予定が無い（—）', yo.includes('—'), yo);
  await p.evaluate(id=>{ const i=document.querySelector(`tr[data-m="${id}"] .mi[data-mf="price"]`); i.value='660'; i.dispatchEvent(new Event('change',{bubbles:true})); },id2); await saved();
  ok('実際の額を入れると「予算外」の印', (await p.evaluate(id=>document.querySelector(`tr[data-m="${id}"]`).textContent,id2)).includes('予算外'));
  await p.click(`tr[data-m="${id2}"] .mst`); await saved();
  ok('「注文済」をもう一度押すと、まだ注文していないに戻る（原価から外れる）', (await p.evaluate(()=>costOf('C1302')))===cost0+9980&&!(await one("select bought_date from mats where id=$1",[id2])).bought_date);
  await p.click(`tr[data-m="${id2}"] .mst`); await saved();
  ok('「注文した」を押すと注文済みになり、原価に入る', (await p.evaluate(()=>costOf('C1302')))===cost0+9980+660);
  // 合計・月次
  const sum=await p.evaluate(()=>{ const td=[...document.querySelector('tr.sumrow').children].map(x=>x.textContent); return td; });
  ok('合計の行：実行予算 37,300・実際原価 38,640（8,000＋20,000＋9,980＋660）', sum.some(x=>num(x)===37300)&&sum.some(x=>num(x)===38640), sum.slice(1));
  const pl=await p.evaluate(()=>{ const c=DB.cases.find(x=>x.id==='C1302'); c.done=fmtD(new Date()); tab='pl'; plSga=true; render(); const tr=[...document.querySelectorAll('.plt tr')].find(r=>r.textContent.includes('材料・経費（台帳）')); return tr?tr.textContent:''; });
  ok('月次の表：売上原価の内訳に「材料・経費（台帳）」の行が出て、注文済みの額が入る', pl.replace(/,/g,'').includes('10640'), pl.slice(0,120));
  // 発注書・見積書には出ない
  await open('まとめ');
  ok('まとめのタブ：子の行が親の下に出る（注文済の印）', (await p.$$('tr.ko')).length===2&&(await T('tr.ko')).includes('注文済'));
  const lines=await one("select count(*)::int n from lines where case_id='C1302'");
  ok('子明細は明細の行とは別（発注書・見積書に載る行は増えていない）', lines.n===2);
  // 消す・元に戻す
  await open('発注');
  await p.click(`tr[data-m="${id2}"] [data-mdel]`); await saved();
  ok('子明細を×で消せる', (await one("select count(*)::int n from mats where case_id='C1302'")).n===1);
  await p.evaluate(()=>undo()); await saved();
  ok('元に戻すで戻る', (await one("select count(*)::int n from mats where case_id='C1302'")).n===2);
  await p.click('tr[data-l="LA"] [data-dell]'); await saved();
  ok('親の項目を消すと、子明細も消える', (await one("select count(*)::int n from mats where case_id='C1302'")).n===0);
  await p.evaluate(()=>undo()); await saved();
  ok('元に戻すと、親も子も戻る', (await one("select count(*)::int n from mats where case_id='C1302'")).n===2&&(await one("select count(*)::int n from lines where case_id='C1302'")).n===2);
  // 項目に付けない材料・経費
  await p.click('#addMat'); await w();
  ok('下の「＋ 材料・経費」：項目に付けない行（駐車場代など）を足せる', !!(await p.$('tr.khead'))&&(await T('tr.khead')).includes('付けていないもの'));
  // 読み直しても残る
  await p.reload(); await p.waitForTimeout(1800); await open('発注');
  ok('読み直しても、子明細と原価はそのまま', (await p.$$('tr.ko')).length===3&&(await p.evaluate(()=>costOf('C1302')))===cost0+9980+660);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

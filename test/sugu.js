// 承諾された工程から、すぐ発注書を作る：その職種の行にチェックが付いて、発注の窓が開く／発注のタブ：単価表から実際原価をまとめて入れる（./reset.sh のあとに node sugu.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  await q("update cases set sales_rep='hq' where id='C1302'");
  await q("delete from lines where case_id='C1302'");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LA','C1302',1,'ルームクリーニング','全室',1,'式',30000,0,'清掃'),('LB','C1302',2,'エアコン洗浄','',2,'台',9000,0,'清掃'),('LC','C1302',3,'単価表に無い工事','LDK',20,'㎡',1200,0,'内装')");
  await q("insert into prices(id,name,unit,sell,price) values ('PRA','ルームクリーニング','式',30000,20000),('PRB','エアコン洗浄','台',9000,6000) on conflict do nothing");
  await q("update procs set who='長沼俊介', kind='清掃', start_date=current_date+3, end_date=current_date+3, ask='受諾', order_id='' where id='P1'");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:800},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1700), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>openCasePage('C1302','工程')); await w();
  ok('工程のタブ：受けてもらえた工程に「発注書を作る →」', !!(await p.$('[data-ocproc="P1"]')));
  await p.click('[data-ocproc="P1"]'); await w();
  const st=await p.evaluate(()=>({tab:cpTab,mode:oMode,sel:Object.keys(oSel).filter(k=>oSel[k]).sort().join(','),dlg:!!document.querySelector('.ask #oqKind'),kind:(document.querySelector('.ask #oqKind')||{}).value,who:(document.querySelector('.ask #oqWho')||{}).value}));
  ok('押すと：見積・発注（発注のタブ）が開き、その職種（清掃）の行だけにチェックが付いて、発注の窓がすぐ開く。業者と職種も入っている', st.tab==='見積・発注'&&st.mode==='発注'&&st.sel==='LA,LB'&&st.dlg&&st.kind==='清掃'&&st.who==='長沼俊介', st);
  await p.click('.ask #askYes'); await saved();
  const od=await one("select o.who,o.kind,o.proc_id,(select count(*)::int from lines l where l.order_id=o.id) n from orders o where o.case_id='C1302' order by o.created_at desc limit 1");
  ok('そのまま発注書ができる（清掃の2行・承諾された工程に紐づく）', !!od&&od.who==='長沼俊介'&&od.kind==='清掃'&&od.n===2&&(await one("select order_id from procs where id='P1'")).order_id!=='', od);
  // 発注のタブ：単価表から実際原価をまとめて入れる
  await p.evaluate(()=>{ document.querySelectorAll('.ask').forEach(x=>x.remove()); openCasePage('C1302','見積・発注'); oMode='発注'; render(); }); await w();
  await q("update lines set order_id='', price=0 where case_id='C1302'"); await q("delete from orders where case_id='C1302'"); await q("update procs set order_id='' where id='P1'");
  await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1400); await p.evaluate(()=>render()); await w();
  ok('発注のタブ：下の帯に「単価表から実際原価をまとめて入れる（3行）」', (await T('#applyPrice')).includes('単価表から実際原価をまとめて入れる（3行）'));
  await p.click('#applyPrice'); await saved();
  const pr=await q("select id,price from lines where case_id='C1302' order by id");
  ok('押すと、単価表にある行の実際原価がまとめて入る（無い行はそのまま）', pr.map(x=>x.price).join(',')==='20000,6000,0'&&(await T('#applyPrice')).includes('（1行）'), pr);
  await p.setViewportSize({width:1440,height:640}); await w(); await p.evaluate(()=>{ fitLnw(); }); await w();
  const vis=await p.evaluate(()=>{ const t=document.querySelector('.lnw'), r=t.getBoundingClientRect(), tr=t.querySelector('tbody tr[data-l]'); return {h:Math.round(tr.getBoundingClientRect().height),win:innerHeight}; });
  ok('明細の1行の高さは 27px 以下（低い画面でも行がたくさん見える）', vis.h<=27, vis);
  // 販売・原価・粗利は、合計の行の左に出る（右上には出さない）。「表を広げる」で、上の欄をかくして表を画面いっぱいに
  const sk=await T('#sumK');
  ok('合計の行の左に、販売・原価・粗利が出る。上の右端には出ない', sk.includes('販売')&&sk.includes('原価')&&sk.includes('粗利')&&!(await p.$('.okpi')), sk);
  const rows=()=>p.evaluate(()=>{ const f=document.querySelector('.lnw tfoot').getBoundingClientRect(), h=document.querySelector('.lnw thead').getBoundingClientRect(); return {top:Math.round(document.querySelector('.lnw').getBoundingClientRect().top),h:Math.round(f.top-h.bottom)}; });
  const r0=await rows(); await p.click('#lnMaxB'); await w(); const r1=await rows();
  ok('「表を広げる」：表が画面の上まで広がる。物件名は表の上に残る', r1.top<r0.top-80&&(await T('.lnzone.max h3')).includes((await one("select prop from cases where id='C1302'")).prop), {r0,r1});
  await p.reload(); await p.waitForTimeout(1800); await p.evaluate(()=>{ openCasePage('C1302','見積・発注'); }); await w();
  ok('押した状態は、読み直しても覚えている。「元の大きさに戻す」で戻る', !!(await p.$('.lnzone.max'))&&(await T('#lnMaxB')).includes('元の大きさに戻す'));
  await p.click('#lnMaxB'); await w();
  ok('戻すと、上の欄がまた出る', !(await p.$('.lnzone.max'))&&(await rows()).top===r0.top, await rows());
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

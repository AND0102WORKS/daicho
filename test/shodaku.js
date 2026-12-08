// 承諾済みの工程の日程を変えるとき：確認の窓（やめる／話が付いている／日程を変えて打診し直す）。黙って変わらない（./reset.sh のあとに node shodaku.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const TK='aa11bb22cc33dd44ee55ff66';
  await q("update vendors set token=$1, active=true where id='V1'",[TK]);
  await q("insert into vendor_push(org,vendor_id,endpoint,p256dh,auth) values ('hq','V1','https://push.example.com/x','K','A')");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LD1','C1302',1,'ルームクリーニング','全室',1,'式',30000,22000,'清掃')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); const dl=[]; p.on('dialog',x=>{ dl.push(x.message()); x.accept(); });
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), w=()=>p.waitForTimeout(400);
  const now=()=>one("select who,start_date::text s,coalesce(end_date::text,'') e,coalesce(ask,'') ask from procs where id='P1'");
  const nlog=async()=>+(await one("select count(*) n from notify_log")).n;
  const jobs=async()=>(await q("select proc_id,start_date::text s from my_jobs($1,'2020-01-01','2030-12-31')",[TK])).filter(x=>x.proc_id==='P1');
  const asks=async()=>(await q("select proc_id,start_date::text s from my_asks($1)",[TK])).filter(x=>x.proc_id==='P1');
  const accept=async()=>{ await q("select answer_ask($1,'P1',true)",[TK]); await p.evaluate(()=>dbResync('t')); await p.waitForTimeout(1500); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>{ tab='proc'; pCase='C1302'; pHide=true; avOne='清掃'; render(); }); await p.waitForTimeout(800);
  const days=await p.$$eval('.avwrap td.av.free[data-ask^="長沼俊介|"]',a=>a.map(x=>x.dataset.ask));
  const A=days[days.length-9], C=days[days.length-5], sel=d=>`td.av[data-ask="${d}"]`, dA=A.split('|')[1], dC=C.split('|')[1];
  // 打診 → 業者が承諾
  await p.click(sel(A)); await w(); await p.click(sel(A)); await w(); await p.click('.ask [data-askgo="ask"]'); await p.waitForTimeout(3500);
  await accept();
  let n=await now(); const n0=await nlog();
  ok('はじめ：業者が承諾した（業者ページの予定に出る）', n.ask==='受諾'&&n.s===dA&&(await jobs()).length===1, n);
  // (1) 予定表：同じ人の別の日を2回 → 確認の窓
  await p.click(sel(C)); await w(); await p.click(sel(C)); await w();
  let t=await T('.ask');
  ok('予定表で同じ人の別の日を2回押す：「承諾済みの日程を変えますか」の窓。ボタンは3つ', t.includes('承諾済みの日程を変えますか')&&t.includes('やめる')&&t.includes('話が付いている')&&t.includes('日程を変えて打診し直す')&&(await p.$$('.ask')).length===1, t.slice(0,160));
  ok('窓が出ている間は、まだ何も変わっていない', JSON.stringify(await now())===JSON.stringify(n));
  await p.screenshot({path:__dirname+'/shodaku1.png'});
  await p.click('.ask [data-rego="undo"]'); await p.waitForTimeout(1500);
  ok('「やめる」：日付も承諾もそのまま', JSON.stringify(await now())===JSON.stringify(n)&&!(await p.$('.ask')));
  await p.click(sel(C)); await w(); await p.click(sel(C)); await w(); await p.click('.ask [data-rego="keep"]'); await p.waitForTimeout(1800);
  n=await now();
  ok('「話が付いている」：日付が変わり、承諾のまま。業者には知らせない', n.s===dC&&n.ask==='受諾'&&(await nlog())===n0&&(await jobs())[0].s===dC, n);
  // (2) 上の工程の行のマスを2回 → 窓 → 打診し直す
  const D=(await p.$$eval('td.pc[data-pid="P1"]',a=>a.map(x=>x.dataset.day)))[5];
  await p.click(`td.pc[data-pid="P1"][data-day="${D}"]`); await w(); await p.click(`td.pc[data-pid="P1"][data-day="${D}"]`); await w();
  if(!(await p.$('.ask .reask'))){ const y=await p.$('#askYes'); if(y){ await y.click(); await w(); } }
  ok('工程の行のマスを2回押す：同じ確認の窓が出る', (await T('.ask')).includes('承諾済みの日程を変えますか'));
  ok('窓が出ている間は、まだ何も変わっていない（2）', (await now()).s===dC);
  await p.click('.ask [data-rego="ask"]'); await p.waitForTimeout(3500);
  n=await now();
  ok('「日程を変えて打診し直す」：新しい日付で打診中に戻り、業者の携帯に知らせる', n.s===D&&n.ask==='打診中'&&(await nlog())===n0+1, {n,log:await nlog()});
  ok('業者ページ：承諾済みの予定から外れ、新しい日付の打診として出る', (await jobs()).length===0&&(await asks()).length===1&&(await asks())[0].s===D);
  // (3) 日付の欄で直す
  await accept();
  ok('もう一度承諾してもらう', (await now()).ask==='受諾');
  const nd=days[days.length-2].split('|')[1];
  await p.$eval('[data-p="P1"] input[data-pf="date"]',(x,v)=>{ x.value=v; x.dispatchEvent(new Event('change',{bubbles:true})); },nd); await w();
  ok('日付の欄で直す：同じ確認の窓が出る', (await T('.ask')).includes('承諾済みの日程を変えますか'));
  await p.click('.ask [data-rego="undo"]'); await p.waitForTimeout(1500);
  n=await now();
  ok('「やめる」：日付も承諾もそのまま。欄も元の日付に戻る', n.s===D&&n.ask==='受諾'&&(await p.$eval('[data-p="P1"] input[data-pf="date"]',x=>x.value))===D, n);
  // (4) 手配ボードで別の人に移す：前の人の承諾は無くなる
  await p.evaluate(()=>{ const v0=DB.vendors.find(v=>v.name==='長沼俊介'); DB.vendors.push(Object.assign({},v0,{id:'VTC9',name:'清掃次郎',full:'',token:''})); });
  await p.evaluate(d=>applyMove('P1','清掃次郎',d),D); await p.waitForTimeout(1800);
  n=await now();
  ok('手配ボードで別の人に移す：承諾の印は外れる（新しい人は承諾していない）', n.who==='清掃次郎'&&n.ask==='', n);
  ok('画面のエラーなし', errs.length===0, errs);
  await b.close(); srv.kill(); await c.end();
  console.log(res.every(x=>x)?'ALL OK':'NG あり'); process.exit(res.every(x=>x)?0:1);
})();

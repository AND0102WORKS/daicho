// 設定 → 単価表：販売価格と原価（発注単価）を分けて持つ。見積・発注で使う（./reset.sh のあとに node tanka.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  await q("delete from prices"); await q("delete from lines where case_id='C1302'");
  await q("insert into prices(id,name,kind,unit,price) values ('PRA','見本クロス貼替','内装','㎡',850)");   // 今までの単価（原価だけ）
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind,src) values ('LA','C1302',1,'見本クロス貼替','洋室',10,'㎡',0,0,'内装',''),('LB','C1302',2,'見本クロス貼替','LDK',20,'㎡',0,0,'内装','PO'),('LC','C1302',3,'見本ルームクリーニング','',1,'式',0,0,'','')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1500,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(400), saved=()=>p.waitForTimeout(1500), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>{ tab='master'; mTab='単価'; render(); }); await w();
  const head=await T('#main thead'), bar=await T('#main .bseg');
  ok('設定のタブの名前は「単価表」。列に「販売価格」と「原価」がある', bar.includes('単価表')&&!bar.includes('発注単価')&&head.includes('販売価格')&&head.includes('原価'), head);
  ok('今までの単価は、原価にそのまま残る（販売価格は空）', (await p.inputValue('tr[data-pr="PRA"] [data-f="price"]'))==='850'&&(await p.inputValue('tr[data-pr="PRA"] [data-f="sell"]'))==='0');
  await p.fill('tr[data-pr="PRA"] [data-f="sell"]','1200'); await p.press('tr[data-pr="PRA"] [data-f="sell"]','Tab'); await saved();
  const pa=await one("select sell,price from prices where id='PRA'");
  ok('販売価格を入れると保存される。原価は変わらない', pa.sell===1200&&pa.price===850, pa);
  ok('粗利と率が出る（¥350・29%）', (await T('tr[data-pr="PRA"]')).includes('350')&&(await T('tr[data-pr="PRA"]')).includes('29%'));
  // 貼り付けて取り込む：数字2つ＝販売・原価。1つ＝原価
  await p.click('#impPrice'); await w();
  await p.fill('#prT','見本ルームクリーニング\t式\t18000\t12000\n見本コーキング打替\t式\t1500'); await p.click('.ask #askYes'); await saved();
  const rc=await one("select sell,price from prices where name='見本ルームクリーニング'"), ck=await one("select sell,price from prices where name='見本コーキング打替'");
  ok('貼り付け：数字が2つの行は 販売・原価 の順に入る。1つの行は原価に入る', rc.sell===18000&&rc.price===12000&&ck.sell===0&&ck.price===1500, {rc,ck});
  // 見積・発注：「予定原価をまとめて入れる」（確かめの窓でそのまま入れる）
  await p.evaluate(()=>{ tab='order'; oFilter='すべて'; oCase='C1302'; oView='make'; oMode='見積'; render(); }); await w();
  ok('ボタンの名前は「予定原価をまとめて入れる」（12/19）', (await T('#bulkPrice')).includes('予定原価をまとめて入れる'));
  await p.click('#bulkPrice'); await w(); await p.click('#bGo'); await saved();
  const la=await one("select sell,price from lines where id='LA'"), lb=await one("select sell,price from lines where id='LB'"), lc=await one("select sell,price from lines where id='LC'");
  ok('手で足した行：販売が空なら販売価格、原価が空なら原価が入る', la.sell===1200&&la.price===850&&lc.sell===18000&&lc.price===12000, {la,lc});
  ok('依頼元の発注書から来た行：原価（原価）だけ入り、販売は触らない', lb.sell===0&&lb.price===850, lb);
  ok('区分は勝手に付けない', (await one("select kind from lines where id='LC'")).kind==='');
  // 「単価表を開く」から選ぶ：販売価格と原価の両方が見える
  await q("update lines set sell=0,price=0 where id='LA'"); await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1300);
  await p.click('[data-pick2="LA"]'); await w(); await p.click('.psug [data-pold]'); await w();   // ▾ の窓の「単価表を開く」から（12/18）
  const dlg=await T('.ask .dlg');
  ok('「表」の窓に、販売価格と原価の列がある', dlg.includes('販売価格')&&dlg.includes('原価')&&dlg.includes('1,200')&&dlg.includes('850'), dlg.slice(0,160));
  await p.click('.ask button[data-pp="PRA"]'); await saved();
  const la2=await one("select sell,price from lines where id='LA'");
  ok('選ぶと、原価が原価に、販売が空なら販売価格も入る', la2.sell===1200&&la2.price===850, la2);
  await p.evaluate(()=>{ tab='master'; mTab='単価'; render(); }); await w(); await p.screenshot({path:__dirname+'/tanka.png'});
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

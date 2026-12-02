// 見積・発注：見積のタブ＝販売価格と原価／発注のタブ＝実行予算と実際原価（./reset.sh のあとに node yosan.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  await q("delete from lines where case_id='C1302'");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LY1','C1302',1,'クロス貼替','洋室',10,'㎡',1500,1000,'内装'),('LY2','C1302',2,'巾木交換','洋室',5,'m',800,0,'内装')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1700,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1500), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  const mode=async m=>{ await p.evaluate(m=>{ tab='order'; oFilter='すべて'; oCase='C1302'; oView='make'; oMode=m; render(); },m); await w(); };
  const setP=async(id,v)=>{ await p.fill(`tr[data-l="${id}"] [data-lf="price"]`,String(v)); await p.keyboard.press('Tab'); await saved(); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await mode('見積');
  let h=await T('.lnw thead');
  ok('見積のタブ：見出しは「販売価格」と「原価」', h.includes('販売価格（お客様から）')&&h.includes('原価（業者へ払う見込み）')&&!h.includes('実行予算'), h.slice(0,80));
  await mode('発注'); h=await T('.lnw thead');
  ok('発注のタブ：見出しは「実行予算」と「実際原価」。販売価格の列は無い', h.includes('実行予算')&&h.includes('実際原価')&&!h.includes('販売価格')&&h.includes('差額'), h.slice(0,90));
  let r=await T('tr[data-l="LY1"]');
  ok('発注のタブ：直す前は、実行予算＝実際原価（¥10,000）で差額 ¥0', (r.match(/10,000/g)||[]).length>=1&&(await p.inputValue('tr[data-l="LY1"] [data-lf="price"]'))==='1000'&&(await one("select budget from lines where id='LY1'")).budget===null, r);
  // 発注のタブで原価を直す → 実行予算は残り、実際原価だけ変わる
  await setP('LY1',1200);
  let d=await one("select price,budget from lines where id='LY1'");
  ok('発注のタブで原価を直すと、それまでの原価（1,000）が実行予算として残り、実際原価が 1,200 になる', d.price===1200&&d.budget===1000, d);
  r=await T('tr[data-l="LY1"]');
  ok('行に 実行予算 ¥10,000・実際原価 ¥12,000・差額 −¥2,000・粗利 ¥3,000 が出る', r.includes('10,000')&&r.includes('12,000')&&/-\s?¥?2,000|−¥?2,000|¥-2,000/.test(r)&&r.includes('3,000'), r);
  const f=await T('.lnw tfoot');
  ok('合計の行に、実行予算の合計・実際原価の合計・差額が出る', f.includes('10,000')&&f.includes('12,000'), f.slice(-120));
  // 原価が空だった行：発注のタブで初めて入れても、実行予算は別にならない（同じ数字で付いてくる）
  await setP('LY2',500);
  d=await one("select price,budget from lines where id='LY2'");
  ok('原価が空だった行は、発注のタブで入れても実行予算と分かれない', d.price===500&&d.budget===null, d);
  // 見積のタブ：原価の欄は実行予算。直すと実行予算だけ変わる
  await mode('見積');
  ok('見積のタブの原価は、実行予算（1,000）のまま', (await p.inputValue('tr[data-l="LY1"] [data-lf="price"]'))==='1000');
  await setP('LY1',1100);
  d=await one("select price,budget from lines where id='LY1'");
  ok('見積のタブで原価を直すと、実行予算だけ変わる（実際原価 1,200 はそのまま）', d.price===1200&&d.budget===1100, d);
  await setP('LY2',600);
  d=await one("select price,budget from lines where id='LY2'");
  ok('分かれていない行は、見積のタブで直すと両方が同じ数字になる', d.price===600&&d.budget===null, d);
  // 発注書に出るのは実際原価
  await mode('発注'); await p.check('tr[data-l="LY1"] .lchk'); await w(); await p.click('#mkOrder'); await w(); await p.click('.ask #askYes'); await saved();
  const sh=await T('.ob');
  ok('発注書に出るのは実際原価（¥12,000）', sh.includes('12,000')&&!sh.includes('11,000'), sh.slice(0,120));
  await p.click('.ask #askNo').catch(()=>{}); await w(); await mode('発注'); await p.screenshot({path:__dirname+'/yosan.png'});
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

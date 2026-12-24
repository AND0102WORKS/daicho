// 新しい案件を書類から読み取る：依頼書の PDF・写真・メールの文 → 候補 → チェックして欄に入れる（./reset.sh のあとに node yomitori.js。先に node mkirai.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:+(process.env.DSF||1)});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), w=()=>p.waitForTimeout(400), saved=()=>p.waitForTimeout(1800);
  const V=s=>p.inputValue(s);
  const cands=()=>p.$$eval('.ncr',a=>a.map(x=>[x.querySelector('.ncl').textContent,(x.querySelector('[data-ncv]')||{}).value])).then(Object.fromEntries);
  const shot=async n=>{ if(process.env.SHOT)await p.screenshot({path:process.env.SHOT+'-'+n+'.png'}); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  await p.evaluate(()=>{ if(tab!=='ledger'){ tab='ledger'; render(); } }); await w(200); await p.click('#addCase'); await w();
  ok('新しい案件の窓の上に「書類から読み取る」', (await T('#ncDrop')).includes('書類から読み取る')&&(await T('#ncDrop')).includes('どこにも送らない'));
  await shot(0);
  await p.setInputFiles('#ncFile',__dirname+'/samples/irai-sample.pdf'); await p.waitForSelector('.nccand',{timeout:20000}); await p.waitForTimeout(800);
  const vm=await cands();
  ok('PDF：読んだ値が候補に出る', vm['物件名・号室']==='見本パークワンズ 1201'&&vm['顧客']==='日本財託'&&/東京都江東区見本町/.test(vm['住所']||'')&&vm['間取り']==='1LDK'&&vm['依頼元の物件コード']==='053151-1201'&&vm['解約日']==='2026-12-20'&&vm['立会日']==='2026-12-21'&&vm['立会の時刻']==='10:00'&&vm['起算日（次回入居日）']==='2027-01-10'&&/メールボックス/.test(vm['鍵情報']||''), vm);
  ok('左に書類を映す', !(await p.$eval('#ncView',x=>x.hidden))&&!!(await p.$('#ncPage canvas')));
  ok('まだ欄には入っていない（人が入れる）', (await V('#ncProp'))===''&&(await V('#ncClient'))==='');
  await shot(1);
  const ai=await p.$$eval('.ncr',a=>a.findIndex(x=>x.querySelector('.ncl').textContent==='住所')); await p.click(`.ncr input[data-nci="${ai}"]`);
  await p.click('#ncFill'); await w();
  ok('チェックしたものだけ欄に入る（住所は外したので空）', (await V('#ncProp'))==='見本パークワンズ 1201'&&(await V('#ncClient'))==='日本財託'&&(await V('#ncAddr'))===''&&(await V('#ncMeet'))==='2026-12-21'&&(await V('#ncMeetT'))==='10:00'&&(await V('#ncCode'))==='053151-1201');
  ok('書類から入れた欄に印', (await p.$$('.ncdlg .fromdoc')).length>=6);
  ok('案件タイプは読まない（空のまま）', (await V('#ncKind'))==='');
  await shot(2);
  await p.selectOption('#ncKind','原状回復工事一式'); await p.click('#askYes'); await saved();
  const cs=await one("select prop,client,addr,prop_code,cancel_date::text cd,meet_date::text md,meet_time,kisan::text ks,madori from cases where prop='見本パークワンズ 1201'");
  ok('案件ができる', !!cs&&cs.client==='日本財託'&&cs.prop_code==='053151-1201'&&cs.cd==='2026-12-20'&&cs.md==='2026-12-21'&&cs.ks==='2027-01-10'&&cs.madori==='1LDK'&&!cs.addr, cs);
  // 同じ物件をもう一度：台帳にある・届いた依頼にある
  await q(`insert into inbox(key,client,prop,room,prop_code,net,recv_date,mail_only) values ('NZX','日本財託','見本パークワンズ','1201','053151-1201',0,current_date,true)`);
  await p.evaluate(()=>reloadInbox()); await p.waitForTimeout(800);
  await p.evaluate(()=>{ if(tab!=='ledger'){ tab='ledger'; render(); } }); await w(200); await p.click('#addCase'); await w();
  await p.click('#ncPasteOpen'); await p.fill('#ncPasteTx','お世話になっております。\n下記、立会のご依頼です。\n\n物件コード：053151-1201\n物件名：見本パークワンズ　号室：1201\n住所：東京都江東区見本町3-4-5\n立会日：12月21日 10時\n'); await p.click('#ncPasteGo'); await p.waitForSelector('.nccand'); await w();
  const vm2=await cands();
  ok('メールの文も読める', vm2['物件名・号室']==='見本パークワンズ 1201'&&vm2['依頼元の物件コード']==='053151-1201'&&vm2['立会日']==='2026-12-21'&&vm2['立会の時刻']==='10:00', vm2);
  await p.click('#ncFill'); await w();
  const wn=await T('#ncWarn');
  ok('同じ物件：台帳にある・届いた依頼にある', wn.includes('台帳に同じ物件の進行中の案件がある')&&wn.includes('届いた依頼に同じ物件がある'), wn);
  await shot(4);
  await p.click('#askNo'); await w();
  // 写真（OCR）
  await p.evaluate(()=>{ if(tab!=='ledger'){ tab='ledger'; render(); } }); await w(200); await p.click('#addCase'); await w();
  await p.setInputFiles('#ncFile',__dirname+'/samples/irai-sample.png'); await p.waitForSelector('.nccand',{timeout:120000}); await w();
  const vm3=await cands();
  ok('写真（OCR）でも物件名・日付が候補に出る。読み違いの注意つき', /ークワンズ/.test(vm3['物件名・号室']||'')&&vm3['解約日']==='2026-12-20'&&(await T('.nccand')).includes('読み違い'), vm3);
  await p.click('#askNo'); await w();
  // 明細のある発注書：明細も取り込む（チェックしたときだけ）
  await p.evaluate(()=>{ if(tab!=='ledger'){ tab='ledger'; render(); } }); await w(200); await p.click('#addCase'); await w();
  await p.setInputFiles('#ncFile',__dirname+'/samples/po-sample.pdf'); await p.waitForSelector('.nccand',{timeout:20000}); await w();
  ok('発注書：明細の行があれば「明細も取り込む」（最初はチェックなし）', (await T('#ncLinesBox')).includes('明細')&&!(await p.isChecked('#ncLines')), await T('#ncLinesBox'));
  await shot(3);
  if(await p.$('#ncFill')){ await p.click('#ncFill'); await w(); }
  if(!(await V('#ncProp')))await p.fill('#ncProp','見本発注書の物件 101');
  if(!(await V('#ncClient')))await p.selectOption('#ncClient','日本財託'); await p.selectOption('#ncKind','原状回復工事一式');
  await p.check('#ncLines'); await p.click('#askYes'); await p.waitForSelector('.dlg.ested'); await w();
  ok('案件を作ったあと、読み取りの確認の画面に進む', (await T('.dlg.ested')).includes('読み取った明細'));
  await p.click('.dlg.ested #askYes'); await saved();
  const nl=await one("select count(*)::int n from lines where case_id=$1",[await p.evaluate(()=>cpCase||selCase)]);
  ok('明細が案件に入る', nl.n>0, nl);
  // 業務の画面を印刷した PDF（欄の名前が上・値が真下。右にコメントの囲み）。見本は mkweb.js が作る
  await p.evaluate(()=>{ if(tab!=='ledger'){ tab='ledger'; render(); } }); await w(200); await p.click('#addCase'); await w();
  await p.setInputFiles('#ncFile',__dirname+'/samples/web-sample-t.pdf'); await p.waitForSelector('.nccand',{timeout:20000}); await w();
  const vw=await cands();
  ok('画面の印刷（文字入り）：名前の真下の値を読む。右のコメントを号室にしない', vw['物件名・号室']==='見本テラス東 405'&&vw['依頼元の物件コード']==='054321-0405'&&vw['立会日']==='2026-12-14'&&vw['解約日']==='2026-12-12'&&/キーボックス/.test(vw['鍵情報']||'')&&!vw['立会の時刻'], vw);
  await p.click('#askNo'); await w();
  await p.evaluate(()=>{ if(tab!=='ledger'){ tab='ledger'; render(); } }); await w(200); await p.click('#addCase'); await w();
  await p.setInputFiles('#ncFile',__dirname+'/samples/web-sample.pdf'); await p.waitForSelector('.nccand',{timeout:120000}); await w();
  const vw2=await cands();
  ok('画面の印刷（文字の無い PDF → 絵として読む）：物件名・号室・物件コード・日付', /テラス東 405$/.test(vw2['物件名・号室']||'')&&vw2['依頼元の物件コード']==='054321-0405'&&vw2['立会日']==='2026-12-14'&&vw2['解約日']==='2026-12-12'&&(await T('.nccand')).includes('読み違い'), vw2);
  await p.click('#askNo'); await w();
  ok('画面のエラーなし', errs.length===0, errs);
  await b.close(); srv.kill(); await c.end();
  const ng=res.filter(x=>!x).length; console.log(ng?`NG ${ng}`:'ALL OK'); process.exit(ng?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });

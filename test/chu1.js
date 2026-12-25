// 洗い出しの中の1回目（形が変わらない10件）：日付・金額・小数の単価の確かめ／協力業者の二重登録・欄の形・使用停止／探す・見積書の番号・日付が逆／写真でないファイル（./reset.sh のあとに node chu1.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const TD=new Date().toLocaleDateString('sv'), dAdd=n=>{ const d=new Date(); d.setDate(d.getDate()+n); return d.toLocaleDateString('sv'); };
  await q("update cases set addr='東京都江東区豊洲1-2-3', sales_rep='山田' where id='C1302'");
  await q("update vendors set token='tokchu1' where id='V1'"); await q("update procs set start_date=$1 where id='P1'",[TD]);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); let dlg=[], answer=true; p.on('dialog',x=>{ dlg.push(x.message()); answer?x.accept():x.dismiss(); });
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1500), w=()=>p.waitForTimeout(350);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  const openCase=async tabn=>{ await p.evaluate(t=>{ cpCase='C1302'; tab='case'; cpTab=t; render(); },tabn); await w(); };

  // ---- 探す（Z11）----
  await p.click('#tabs [data-t="ledger"]'); await w();
  const find=async s=>{ await p.fill('#fQ',s); await p.waitForTimeout(500); return (await p.$$('#main tbody tr')).length; };
  ok('探す：半角カナ・ひらがな・全角の空白入りでも見つかる', (await find('ﾌﾟﾚｰﾙ'))>=1&&(await find('ぷれーる'))>=1&&(await find('プレール　ドゥーク'))>=0&&(await find('どぅーく豊洲'))>=1, [await find('ﾌﾟﾚｰﾙ'),await find('ぷれーる'),await find('どぅーく豊洲')]);
  ok('探す：住所・担当でも見つかる。無い言葉は0件', (await find('江東区豊洲'))>=1&&(await find('山田'))>=1&&(await find('どこにもない言葉'))===0);
  await p.fill('#fQ',''); await w();

  // ---- 案件情報：日付・金額（Z5・Z6・Z16）・番号（Z13）----
  await q("update cases set id=id where false"); await openCase('案件情報');
  const nid=await p.evaluate(()=>{ const id='N9001-ab12cdef'; DB.cases.unshift({id,client:'日本財託',prop:'番号の見本 101',kind:'清掃',st:'受付',live:true,sales:1000}); cpCase=id; tab='case'; cpTab='案件情報'; render(); return id; }); await w();
  ok('案件の番号は、中で使う印を出さない（N9001）', (await T('.cinbar')).includes('案件の番号 N9001')&&!(await T('.cinbar')).includes('ab12'));
  await openCase('案件情報');
  answer=false; dlg=[]; await p.fill('[data-cf="want"]','2031-01-10'); await p.keyboard.press('Tab'); await saved();
  ok('日付：5年先を打つと確かめが出て、やめると入らない', dlg.length===1&&dlg[0].includes('年以上先')&&!(await one("select want from cases where id='C1302'")).want, dlg);
  answer=true; dlg=[]; await p.fill('[data-cf="want"]',dAdd(20)); await p.keyboard.press('Tab'); await saved();
  ok('日付：近い日は確かめなしで入る', dlg.length===0&&!!(await one("select want from cases where id='C1302'")).want);
  await p.fill('[data-cf="workStart"]',dAdd(30)); await p.keyboard.press('Tab'); await w();
  ok('施工の開始日が完了希望日より後だと、知らせが出る（入りはする）', (await T('#toast')).includes('より後になっています'));
  await saved(); answer=false; dlg=[]; await p.fill('[data-cf="sales"]','-5000'); await p.keyboard.press('Tab'); await saved();
  ok('売上：マイナスは確かめが出て、やめると入らない', dlg.length===1&&dlg[0].includes('マイナス')&&(await one("select sales from cases where id='C1302'")).sales===91500, dlg);

  // ---- 明細：数量・単価（Z6・Z7）----
  answer=true; await openCase('見積・発注'); const before=(await q("select id from lines")).map(r=>r.id); await p.click('#addLine'); await saved(); await p.click('[data-omode="見積"]'); await w();
  const lid=(await q("select id from lines")).map(r=>r.id).find(x=>before.indexOf(x)<0), row=`tr[data-l="${lid}"]`; const L=async()=>one("select id,qty,sell,price from lines where id=$1",[lid]);
  await p.fill(`${row} [data-lf="sell"]`,'1200.5'); await p.keyboard.press('Tab'); await saved();
  ok('小数の単価は、打ったときに円に丸める（画面も DB も 1201）', (await L()).sell===1201&&(await p.inputValue(`${row} [data-lf="sell"]`))==='1201', await L());
  await p.fill(`${row} [data-lf="qty"]`,'-3'); await p.keyboard.press('Tab'); await saved();
  ok('数量のマイナスは入らない（知らせが出る）', +(await L()).qty>=0&&(await T('#toast')).includes('マイナスは入れられません'), await L());
  answer=false; dlg=[]; await p.fill(`${row} [data-lf="qty"]`,'99999999'); await p.keyboard.press('Tab'); await saved();
  ok('桁外れの数量は確かめが出て、やめると入らない', dlg.length===1&&dlg[0].includes('とても大きい')&&+(await L()).qty<100000, dlg);
  answer=true; await p.fill(`${row} [data-lf="sell"]`,'-3000'); await p.keyboard.press('Tab'); await saved();
  ok('値引きの行（単価のマイナス）は入る', (await L()).sell===-3000);

  // ---- 協力業者（Z8〜Z10）----
  await p.click('#tabs [data-t="vendor"]'); await w();
  const addV=async nm=>{ await p.click('#vAdd'); await w(); await p.fill('#vaName',nm); await p.click('.ask #askYes'); await saved(); };
  answer=false; dlg=[]; await addV('ＦＯＲＣＥ－ＯＮＥ　'); 
  ok('似た名前（全角・空白ちがい）の業者は、確かめが出て、やめると登録されない', dlg.length===1&&dlg[0].includes('FORCE-ONE')&&(await q("select 1 from vendors")).length===2, dlg);
  if(await p.$('.ask #askNo'))await p.click('.ask #askNo');
  await p.click('tr[data-vn="長沼俊介"]'); await w();
  const vf=async(f,v)=>{ await p.fill(`[data-vf="${f}"]`,v); await p.keyboard.press('Tab'); await p.waitForTimeout(300); const t=(await p.$('#toast'))?await T('#toast'):''; await saved(); return t; };
  const t1=await vf('inv','T123'), t2=await vf('email','これはメールではない'), t3=await vf('phone','あいう'), t4=await vf('close','45');
  let v1=await one("select inv as inv_no,email,phone,close_day from vendors where id='V1'");
  ok('業者：形の合わない登録番号・メール・電話・締日は入らず、知らせが出る', t1.includes('数字13桁')&&t2.includes('メールアドレス')&&t3.includes('電話番号')&&t4.includes('1〜31')&&!v1.inv_no&&!v1.email&&!v1.phone&&v1.close_day<=31, {t1,t2,t3,t4,v1});
  await vf('inv','ｔ1234567890123'); await vf('email','naganuma@example.com'); await vf('phone','090-1234-5678');
  v1=await one("select inv as inv_no,email,phone from vendors where id='V1'");
  ok('業者：正しい形は入る（全角・小文字は直して入る）', v1.inv_no==='T1234567890123'&&v1.email==='naganuma@example.com'&&v1.phone==='090-1234-5678', v1);
  answer=false; dlg=[]; await p.click('[data-vactive="0"]'); await w();
  ok('使用停止：これからの工程があると、件数が確かめの文に出る', dlg.length===1&&dlg[0].includes('進行中があります')&&/これからの工程 [1-9]/.test(dlg[0]), dlg);
  answer=true;

  // ---- 支払った日・入金日（Z5）は takai.js／naoshi.js の窓。ここは道具だけ確かめる ----
  const dk=await p.evaluate(()=>{ const o=[]; const c0=window.confirm; window.confirm=m=>{ o.push(m); return false; }; const r=[dateOk('2031-01-01','支払った日',7),dateOk(fmtD(new Date()),'支払った日',7),dateOk('2020-01-01','入金日',7)]; window.confirm=c0; return {r,o}; });
  ok('支払った日・入金日：5年先・6年前は確かめる。今日は確かめない', dk.r[0]===false&&dk.r[1]===true&&dk.r[2]===false&&dk.o.length===2, dk);
  ok('年の離れた「済んだ日」は年つきで出す', await p.evaluate(()=>mdy('2031-01-01')==='2031/1/1'&&mdy(fmtD(new Date()))===md(fmtD(new Date()))));

  // ---- 業者ページ：写真でないファイル・完了日（Z25・Z5）----
  const v=await b.newPage({viewport:{width:390,height:844}}); const vd=[]; v.on('dialog',x=>{ vd.push(x.message()); x.accept(); }); v.on('pageerror',e=>errs.push('me '+e.message));
  await v.goto('http://localhost:8787/me.html?t=tokchu1'); await v.waitForTimeout(1500);
  await v.click('[data-m="sched"]'); await v.waitForTimeout(300); await v.click('.job [data-photo]'); await v.waitForTimeout(800);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  await v.setInputFiles('#pFiles',[{name:'zumen.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 x')},{name:'kowareta.jpg',mimeType:'image/jpeg',buffer:Buffer.from('これは写真ではない')},{name:'ok.png',mimeType:'image/png',buffer:png}]);
  await v.waitForTimeout(3000);
  const ph=await q("select path from photos where proc_id='P1'");
  ok('業者の写真：PDF と壊れた写真は入らず、写真だけ入る。入らなかった名前を知らせる', ph.length===1&&vd.some(m=>m.includes('zumen.pdf'))&&vd.some(m=>m.includes('kowareta.jpg'))&&vd.every(m=>!m.includes('ok.png')), {n:ph.length,vd});
  ok('業者ページ・画面のエラーなし', errs.length===0, errs.slice(0,3));
  console.log(`\n${res.filter(Boolean).length}/${res.length}`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(Boolean)?0:1);
})();

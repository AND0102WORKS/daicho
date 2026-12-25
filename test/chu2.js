// 洗い出しの中の2回目（形が変わる9件）：要確認の種類・返事待ち・もう一度知らせる・あとで／案件の中止／業者ページの担当者の電話・承諾後の相談・依頼元の名前・プロフィールの変更の申請／台帳のスマホ幅（./reset.sh のあとに node chu2.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='c2c2bb22cc33dd44ee55ff66';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("update vendors set token=$1, active=true, type='外注', sched=false, email='naga@example.com', phone='090-1111-2222' where id='V1'",[VT]);
  await q("update procs set who='' where who='長沼俊介'");
  await q("insert into settings(org,key,value) values ('hq','co',$1) on conflict (org,key) do update set value=excluded.value",[JSON.stringify({name:'見本工務店',tel:'03-0000-0000'})]);
  await q("insert into vendor_bank(vendor_id,org,bank) values ('V1','hq','みほん銀行 本店 普通 1234567 ナガヌマ') on conflict (vendor_id) do update set bank=excluded.bank").catch(async()=>{ await q("insert into vendor_bank(vendor_id,bank) values ('V1','みほん銀行 本店 普通 1234567 ナガヌマ') on conflict (vendor_id) do update set bank=excluded.bank"); });
  const mk=(id,prop,st)=>q("insert into cases(id,client,prop,kind,st,live,sales,addr,site_mgr) values ($1,'日本財託',$2,'原状回復工事一式',$3,true,50000,'東京都見本区1-2-3','山田')",[id,prop,st||'受注']);
  for(const [i,p,s] of [['K1','見本そうだん 201'],['K2','見本あした 101'],['K3','見本だしん 108'],['K4','見本ほうこく 305'],['K5','見本みつもり 502','見積提出']]) await mk(i,p,s);
  const pr=(id,cs,d,o)=>q(`insert into procs(id,case_id,kind,who,start_date,end_date,amt,order_id) values ($1,$2,'クロス','長沼俊介',current_date+$3::int,current_date+$3::int,30000,$4)`,[id,cs,d,o||'']);
  const od=(id,cs,st,pid,d,sent)=>q("insert into orders(id,no,case_id,who,kind,st,token,proc_id,start_date,sent) values ($1,$2,$3,'長沼俊介','クロス',$4,$5,$6,current_date+$7::int,current_date-$8::int)",[id,'AW-H09'+id.slice(1),cs,st,'tok'+id+'000000000000000',pid,d,sent||0]);
  await pr('Q1','K1',5,'O1'); await od('O1','K1','承諾','Q1',5,3);      // 承諾済み（あとで相談を送る）
  await pr('Q2','K2',1,'O2'); await od('O2','K2','送付済','Q2',1,10);   // 作業日が明日・承諾なし
  await pr('Q3','K3',10); await q("update procs set ask='打診中', ask_at=now()-interval '6 days' where id='Q3'");   // 打診して6日
  await pr('Q4','K4',-5,'O4'); await od('O4','K4','承諾','Q4',-5,12);   // 作業の最終日から5日・完了報告なし
  await q("update cases set est_date=current_date-60, est_amt=50000 where id='K5'");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const errs=[];

  // ================= 業者ページ =================
  const v=await b.newPage({viewport:{width:390,height:844}}); v.on('pageerror',e=>errs.push('me:'+e.message)); let va=[]; v.on('dialog',x=>{ va.push(x.message()); x.accept(); });
  const vw=n=>v.waitForTimeout(n||500), VTx=s=>v.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await v.goto('http://localhost:8787/me.html?t='+VT); await vw(2200);
  const info=async pid=>{ await v.evaluate(id=>openInfo(id),pid); await vw(900); return VTx('#docBody'); };
  let t=await info('Q1');
  ok('案件の詳細：依頼元の名前は、初めは出ない', !t.includes('依頼元')&&!t.includes('日本財託'), t.slice(0,90));
  ok('案件の詳細：現場の担当の名前と「電話する」（電話が無い人は会社の電話）', t.includes('現場の担当')&&t.includes('山田')&&(await v.$eval('#docBody .telb',a=>a.getAttribute('href')))==='tel:0300000000');
  await v.screenshot({path:__dirname+'/chu2-v1.png'}).catch(()=>{});
  ok('承諾した現場の詳細に「日程・内容を相談する」が出る', (await v.$$('#docBody .talkb')).length===1&&(await v.$eval('#docBody .talkb',a=>a.getAttribute('href'))).includes('talk=1'));
  t=await info('Q2');
  ok('承諾の前の現場の詳細には出ない（発注書の中に相談のボタンがある）', (await v.$$('#docBody .talkb')).length===0);
  await v.click('#docClose').catch(()=>{});
  const A=await v.evaluate(async tk=>{ const r=await sb.rpc('my_asks',{p_token:tk}); return r.data; },VT);
  ok('打診の一覧にも、依頼元の名前は渡らない（DB が返さない）', A.length===1&&!A[0].client, A.map(x=>x.client));

  // 発注書のページ：承諾のあとの相談
  const o=await b.newPage({viewport:{width:390,height:844}}); o.on('pageerror',e=>errs.push('order:'+e.message)); let oa=[]; o.on('dialog',x=>{ oa.push(x.message()); x.accept(); });
  await o.goto('http://localhost:8787/order.html?t=tokO1000000000000000&talk=1'); await o.waitForTimeout(1800);
  ok('発注書：承諾済みでも、相談の窓が開く（承諾は取り消されないと書いてある）', (await o.$$('#talkm')).length===1&&(await o.textContent('#talkm')).includes('承諾は取り消されません'));
  await o.click('#tkGo'); await o.waitForTimeout(300);
  ok('承諾のあとの相談は、空のままでは送れない', oa.length===1&&(await o.$$('#talkm')).length===1, oa);
  await o.fill('#tkNote','前の現場が延びて、入れなくなりました'); await o.click('#tkGo'); await o.waitForTimeout(1500);
  let r=await one("select st,talk from orders where id='O1'");
  ok('送ると、発注は「承諾」のまま、相談が残る', r.st==='承諾'&&r.talk&&r.talk.note.includes('延びて')&&(await o.textContent('#doc, body')).includes('相談を送りました'), r);
  await o.close();

  // プロフィール：振込先（下4桁）・変更の申請
  await v.evaluate(()=>setMode('prof')).catch(async()=>{ await v.click('.who'); }); await vw(1200);
  t=await VTx('#profView');
  ok('プロフィール：振込先は口座番号の下4桁だけ', t.includes('振込先')&&t.includes('・・・4567')&&!t.includes('1234567'), t.match(/振込先.{0,40}/));
  await v.click('#profReq'); await vw();
  va=[]; await v.fill('#rqBank','新しい口座は 7654321 です'); await v.click('#rqGo'); await vw();
  ok('変更の申請：口座番号は受け取らない（知らせが出て、送られない）', va.length===1&&va[0].includes('口座番号')&&(await q("select 1 from vendor_changes")).length===0, va);
  await v.fill('#rqBank','振込先を変えたい'); va=[]; await v.fill('#rqPhone','あいう'); await v.click('#rqGo'); await vw();
  ok('変更の申請：形の合わない電話は送れない', va.length===1&&(await q("select 1 from vendor_changes")).length===0, va);
  await v.fill('#rqPhone','080-3333-4444'); await v.click('#rqGo'); await vw(1500);
  r=await one("select body,st from vendor_changes"); t=await VTx('#profView');
  await v.screenshot({path:__dirname+'/chu2-v2.png',fullPage:true}).catch(()=>{});
  ok('申請すると、会社に届く。業者の登録はまだ変わらない。プロフィールに「申請中」', r&&r.st==='申請中'&&r.body.phone==='080-3333-4444'&&r.body.bank_note==='振込先を変えたい'&&(await one("select phone from vendors where id='V1'")).phone==='090-1111-2222'&&t.includes('変更を申請中')&&t.includes('080-3333-4444'), r);

  // ================= 台帳 =================
  const p=await b.newPage({viewport:{width:1440,height:900}}); p.on('pageerror',e=>errs.push('daicho:'+e.message)); let dlg=[], answer=true, ptxt=''; p.on('dialog',x=>{ dlg.push(x.message()); answer?x.accept(x.type()==='prompt'?ptxt:undefined):x.dismiss(); });
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1600), w=()=>p.waitForTimeout(400);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1800);

  // 要確認
  await p.click('#tabs [data-t="check"]'); await w();
  const rows=()=>p.$$eval('.ckw tbody tr',a=>a.map(x=>x.dataset.ckrow+'：'+x.children[0].textContent.trim()));
  let R=await rows();
  ok('要確認：承諾済みへの相談が一番上。作業日が明日の承諾なし・打診6日・完了報告なし・見積60日が出る', R[0]==='talk|O1：承諾済みに相談'&&R.includes('ord|O2：作業日が明日')&&R.includes('ask|Q3：返事待ち 6日')&&R.includes('rep|Q4：作業の最終日から 5日')&&R.includes('est|K5：見積から 60日'), R);
  ok('急ぐもの（赤）が先に並ぶ', (await p.$$eval('.ckw tbody tr .ckt',a=>a.map(x=>x.classList.contains('rd')?'r':'a').join(''))).match(/^r+a+$/));
  await p.screenshot({path:__dirname+'/chu2-2.png'}).catch(()=>{});
  const cats=await p.$$eval('.ckcats button',a=>a.map(x=>x.textContent.trim()));
  ok('種類で絞るボタンに件数が出る', cats[0].startsWith('すべて')&&cats.some(x=>/^業者の返事待ち 4$/.test(x))&&cats.some(x=>/^業者からの相談 1$/.test(x)), cats);
  await p.click('.ckcats [data-ckcat="talk"]'); await w();
  ok('「業者からの相談」で絞ると、その1件だけ', (await rows()).length===1&&(await p.$$('.ckh')).length===0);
  await p.click('.ckcats [data-ckcat=""]'); await w();
  ok('電話のボタン（業者の電話）が出る', (await p.$eval('[data-ckrow="ord|O2"] a[href^="tel:"]',a=>a.getAttribute('href')))==='tel:09011112222');
  await p.click('[data-ckrow="ord|O2"] [data-cknudge]'); await p.waitForTimeout(2500);
  r=await q("select kind from notify_log where order_id='O2'"); let m=await one("select by,sig from check_marks where key='ord|O2' and kind='nudge'");
  ok('もう一度知らせる：業者に送り直し、いつ・だれが知らせたかが残る', r.length>=1&&m&&m.sig.includes('メール')&&(await T('[data-ckrow="ord|O2"]')).includes('でもう一度知らせた'), {log:r.length,m});
  ok('見積の返事（顧客）と完了報告には「もう一度知らせる」を出さない', (await p.$$('[data-ckrow="est|K5"] [data-cknudge]')).length===0&&(await p.$$('[data-ckrow="rep|Q4"] [data-cknudge]')).length===0);
  const badge0=await T('#tabs [data-t="check"] .bdg');
  await p.click('[data-ckrow="ask|Q3"] [data-cklater]'); await w(); await p.click('[data-ckm="ask|Q3"] [data-ckd="3"]'); await saved();
  m=await one("select until::text u,by from check_marks where key='ask|Q3' and kind='later'"); R=await rows();
  ok('あとで（3日後まで）：一覧から消え、左の数字も1つ減る。だれが後回しにしたかが残る', !R.some(x=>x.startsWith('ask|Q3'))&&m&&m.u&&+(await T('#tabs [data-t="check"] .bdg'))===+badge0-1, {m,badge0});
  await p.click('#ckLaterT'); await w(); R=await rows();
  ok('「あとで」にした分を見る：その1件が出て、「一覧に戻す」で戻る', R.length===1&&R[0].startsWith('ask|Q3')&&(await T('.ckw')).includes('「あとで」にした'));
  await p.click('[data-ckback="ask|Q3"]'); await saved(); await p.click('#ckLaterT').catch(()=>{}); await w(); R=await rows();
  ok('戻すと、また一覧に出る', R.some(x=>x.startsWith('ask|Q3')), R);
  await p.click('[data-ckrow="est|K5"] [data-cklater]'); await w(); await p.click('[data-ckm="est|K5"] [data-ckd=""]'); await saved();
  ok('確かめた（状態が変わるまで）：消える', !(await rows()).some(x=>x.startsWith('est|K5')));
  // 前からある確かめにも「あとで」
  ok('前からある確かめ（発注書なし など）にも「あとで」が付く', (await p.$$('.ck [data-cklater]')).length>=1);

  // 設定：日数・業者に見せるもの・担当者の電話
  await p.evaluate(()=>{ tab='master'; mTab='事業者情報'; render(); }); await w();
  if(!(await p.$$('#ckdSave')).length){ const tabs=await p.$$eval('[data-mtab]',a=>a.map(x=>x.dataset.mtab)); console.log('mtabs',tabs); }
  await p.fill('#ckd_ask','10'); await p.click('#ckdSave'); await saved();
  await p.click('#tabs [data-t="check"]'); await w();
  ok('設定で「打診の返事」を10日にすると、6日の打診は出なくなる', !(await rows()).some(x=>x.startsWith('ask|Q3'))&&(await one("select value from settings where key='check_days'")).value.ask===10);
  await p.evaluate(()=>{ tab='master'; mTab='事業者情報'; render(); }); await w();
  await p.screenshot({path:__dirname+'/chu2-3.png',fullPage:true}).catch(()=>{});
  ok('設定：依頼元の名前は初めは「出さない」、担当の電話は「出す」', !(await p.isChecked('#vvClient'))&&(await p.isChecked('#vvTel')));
  await p.check('#vvClient'); await p.fill('[data-stel="山田"]','あ'); await p.click('#vvSave'); await w();
  ok('担当者の電話：形が合わないと保存しない', (await q("select 1 from settings where key='vendor_view'")).length===0);
  await p.fill('[data-stel="山田"]','080-5555-6666'); await p.click('#vvSave'); await saved();
  const I=await v.evaluate(async tk=>{ const r=await sb.rpc('my_case_info',{p_token:tk,p_proc:'Q1'}); return r.data; },VT);
  ok('「出す」にすると依頼元の名前が業者ページに出る。担当の電話は、入れた番号になる', I.client==='日本財託'&&I.mgr==='山田'&&I.mgr_tel==='080-5555-6666', {c:I.client,m:I.mgr,t:I.mgr_tel});
  await p.uncheck('#vvTel'); await p.click('#vvSave'); await saved();
  const I2=await v.evaluate(async tk=>{ const r=await sb.rpc('my_case_info',{p_token:tk,p_proc:'Q1'}); return r.data; },VT);
  ok('担当の電話を「出さない」にすると、名前も電話も渡らない', !I2.mgr&&!I2.mgr_tel, I2.mgr);

  // 協力業者：変更の申請
  await p.click('#tabs [data-t="vendor"]'); await w();
  t=await T('.vchg');
  ok('協力業者：変更の申請の帯（今の値 → 新しい値。振込先は「電話で確かめてから」）', t.includes('1件')&&t.includes('090-1111-2222')&&t.includes('080-3333-4444')&&t.includes('振込先を変えたい')&&t.includes('電話で確かめて'), t.slice(0,160));
  await p.screenshot({path:__dirname+'/chu2-4.png'}).catch(()=>{});
  dlg=[]; answer=true; await p.click('[data-vchgok]'); await p.waitForTimeout(2500);
  r=await one("select st,done_by from vendor_changes");
  ok('反映する：業者の電話が変わり、申請は「反映」。帯が消える', (await one("select phone from vendors where id='V1'")).phone==='080-3333-4444'&&r.st==='反映'&&(await p.$$('.vchg')).length===0&&dlg[0].includes('振込先はここでは変わりません'), {r,dlg});

  // 案件の中止
  const dr=async id=>{ await p.evaluate(i=>{ tab='ledger'; selCase=i; render(); },id); await w(); };
  await dr('K1'); await p.click('#stopCase'); await w();
  ok('中止：業者に出した発注がある案件は、中止にできない（先に取り消す）', (await T('#stopM')).includes('このままでは中止にできません')&&(await T('#stopM')).includes('AW-H091')&&(await p.$$('#stopGo')).length===0);
  await p.click('#stopNo'); await dr('K5'); await p.click('#stopCase'); await w(); await p.click('#stopGo'); await w();
  ok('中止：理由が空だと進めない', (await p.$$('#stopM')).length===1&&!(await one("select stop_at from cases where id='K5'")).stop_at);
  await p.fill('#stopWhy','オーナーの都合で取りやめ'); await p.screenshot({path:__dirname+'/chu2-5.png'}).catch(()=>{}); await p.click('#stopGo'); await saved();
  r=await one("select stop_at,stop_why,stop_by,live from cases where id='K5'");
  ok('中止にすると、印・理由・だれが、が残り、運用中から外れる（消えない）', r.stop_at&&r.stop_why==='オーナーの都合で取りやめ'&&r.stop_by&&r.live===false, r);
  await p.evaluate(()=>{ selCase=null; cpCase='K5'; tab='case'; cpTab='概要'; render(); }); await w();
  ok('案件ページの上に「中止」の印（ステータスは変えられない）', (await T('.cphead')).includes('中止')&&(await p.$$('.cphead .stsel')).length===0);
  await dr('K5'); dlg=[]; await p.click('#stopUndo'); await saved();
  r=await one("select stop_at,live from cases where id='K5'");
  ok('中止を取り消すと、運用中に戻る', !r.stop_at&&r.live===true, r);

  // スマホの幅
  const s=await b.newPage({viewport:{width:390,height:844}}); s.on('pageerror',e=>errs.push('sp:'+e.message)); s.on('dialog',x=>x.accept());
  await s.goto('http://localhost:8787/'); await s.waitForTimeout(1800);
  const vis=async sel=>s.$eval(sel,e=>getComputedStyle(e).display!=='none');
  await s.click('#mnav').then(()=>s.click('#tabs [data-t="ledger"]')); await s.waitForTimeout(500);
  ok('スマホ：メニューは畳まれ、左上の ☰ と画面の名前だけ', (await vis('#mnav'))&&!(await vis('#tabs'))&&(await s.textContent('#mnavT')).includes('案件台帳')&&(await s.$eval('.top',e=>e.getBoundingClientRect().height))<70);
  ok('スマホ：案件台帳は1件1枚のカード。横にはみ出さない', (await s.$eval('table.led tbody tr',e=>getComputedStyle(e).display))==='grid'&&(await s.evaluate(()=>document.documentElement.scrollWidth))<=390, await s.evaluate(()=>document.documentElement.scrollWidth));
  await s.screenshot({path:__dirname+'/chu2-sp1.png'});
  await s.click('#mnav'); await s.waitForTimeout(300);
  ok('スマホ：☰ を押すとメニューが全画面で開く', (await vis('#tabs'))&&(await s.$eval('.top',e=>e.getBoundingClientRect().height))>700);
  await s.screenshot({path:__dirname+'/chu2-sp2.png'});
  await s.click('#tabs [data-t="check"]'); await s.waitForTimeout(500);
  ok('スマホ：選ぶとメニューが閉じ、その画面になる', !(await vis('#tabs'))&&(await s.textContent('#mnavT')).includes('要確認')&&(await s.evaluate(()=>document.documentElement.scrollWidth))<=390);
  await s.screenshot({path:__dirname+'/chu2-sp3.png'});
  await s.evaluate(()=>{ openCasePage('K1'); }); await s.waitForTimeout(600);
  const cw=await s.evaluate(()=>document.documentElement.scrollWidth);
  ok('スマホ：案件ページの概要は横にはみ出さない。タブは横に送る1列', cw<=390&&(await s.$eval('.cptabs',e=>getComputedStyle(e).flexWrap))==='nowrap', cw);
  await s.screenshot({path:__dirname+'/chu2-sp4.png'});
  for(const tb of ['案件情報','工程','写真']){ await s.evaluate(t=>{ cpTab=t; render(); },tb); await s.waitForTimeout(400); const x=await s.evaluate(()=>document.documentElement.scrollWidth); ok(`スマホ：案件ページの「${tb}」は横にはみ出さない`, x<=390, x); }

  await p.screenshot({path:__dirname+'/chu2-1.png'});
  ok('画面のエラーなし', errs.length===0, errs);
  console.log(`\n${res.filter(Boolean).length}/${res.length}`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(Boolean)?0:1);
})();

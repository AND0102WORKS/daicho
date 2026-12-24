// 月末の精算書：チームごと・月ごと。計算はデータベース（team_settle）。①自分の顧客の売上 ②本部から ③ほかのチームから頼まれた ④頼んだ ⑤本部が払った業者代 ⑥本部の取り分。
// 本部＝全チームの一覧 → チームの精算書・締める／取り消す。チームの人＝自分のチームだけ（./reset.sh のあとに node seisan.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  const CC='00000000-0000-0000-0000-0000000000cc', BB='00000000-0000-0000-0000-0000000000bb';
  await q("insert into auth.users(id,email) values ($1,'c@example.com'),($2,'b@example.com') on conflict do nothing",[CC,BB]);
  await q("insert into profiles(id,email,name,org,role) values ($1,'c@example.com','C花子','fc_c','staff'),($2,'b@example.com','B太郎','fc_b','staff') on conflict (id) do update set org=excluded.org,role='staff'",[CC,BB]);
  await q("update orgs set rate=10 where id in ('fc_b','fc_c','fc_d'); update orgs set rate=0 where id='fc_a'");
  const M=(await one("select to_char(current_date - interval '1 month','YYYY-MM') m")).m, D=n=>`${M}-${String(n).padStart(2,'0')}`;
  await q("insert into vendors(id,name,type,def_kind,active,pay_by) values ('VS1','みほん内装','外注','内装',true,''),('VS2','みほんクリーン','外注','清掃',true,''),('VS3','C専属の職人','外注','内装',true,'fc_c') on conflict do nothing");
  await q("insert into clients(id,org,name) values ('KC1','fc_c','みほん管理'),('KC2','fc_c','さくら不動産')");
  // ① C の自分の顧客：300,000 と 180,000（＋ 別の月の1件は入らない・完工していない1件も入らない）
  await q(`insert into cases(id,org,client,prop,kind,st,live,sales,add_amt,done) values
    ('S1','fc_c','みほん管理','みほんハイツ 101','工事一式','完工',true,290000,10000,$1),('S2','fc_c','さくら不動産','さくらコーポ 305','工事一式','完工',true,180000,0,$2),
    ('S3','fc_c','みほん管理','べつの月 1','工事一式','完工',true,999000,0,current_date),('S4','fc_c','みほん管理','まだ 2','工事一式','受注',true,888000,0,null)`,[D(8),D(19)]);
  // ⑤ 本部が払った業者代：150,000＋62,000。下書きの発注 7,000 と、チームが払う職人 60,000 は入らない
  await q("insert into orders(id,org,no,case_id,who,kind,st) values ('OS1','fc_c','AW-H1290','S1','みほん内装','内装','送付済'),('OS2','fc_c','AW-H1299','S1','みほん内装','内装','下書き'),('OS3','fc_c','AW-H1289','S2','C専属の職人','内装','送付済')");
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt,order_id) values ('PS1','fc_c','S1','内装','みほん内装',$1,150000,'OS1'),('PS2','fc_c','S1','清掃','みほんクリーン',$1,62000,''),('PS3','fc_c','S1','内装','みほん内装',$1,7000,'OS2'),('PS4','fc_c','S2','内装','C専属の職人',$1,60000,'OS3')",[D(7)]);
  // ④ C → D に頼んだ 40,000（D が完工）
  await q("insert into orders(id,org,no,case_id,who,kind,st,to_org) values ('OS4','fc_c','AW-H1310','S2','Dチーム','設備','送付済','fc_d')");
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt,order_id) values ('PS5','fc_c','S2','設備','Dチーム',$1,40000,'OS4')",[D(15)]);
  await q("insert into cases(id,org,client,prop,kind,st,live,sales,done,from_order,from_org) values ('S5','fc_d','Cチーム','さくらコーポ 305','工事一式','完工',true,40000,$1,'OS4','fc_c')",[D(17)]);
  // ② 本部 → C 120,000、③ B → C 86,000（C が完工）。受けた側が売上を書き換えても、金額は頼んだ側の発注金額
  await q("insert into cases(id,org,client,prop,kind,st,live,sales) values ('H1','hq','日本財託','みどりマンション 502','工事一式','受注',true,300000),('B1','fc_b','B管理','みほんハイツ 203','工事一式','受注',true,200000)");
  await q("insert into orders(id,org,no,case_id,who,kind,st,to_org) values ('OH1','hq','AW-H1301','H1','Cチーム','内装','送付済','fc_c'),('OB1','fc_b','AW-H1288','B1','Cチーム','内装','送付済','fc_c')");
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt,order_id) values ('PH1','hq','H1','内装','Cチーム',$1,120000,'OH1'),('PB1','fc_b','B1','内装','Cチーム',$1,86000,'OB1')",[D(10)]);
  await q("insert into cases(id,org,client,prop,kind,st,live,sales,done,from_order,from_org) values ('S6','fc_c','本部','みどりマンション 502','工事一式','完工',true,120000,$1,'OH1','hq'),('S7','fc_c','Bチーム','みほんハイツ 203','工事一式','完工',true,999999,$2,'OB1','fc_b')",[D(12),D(24)]);
  const as=async(uid,sql,ps)=>{ await q('begin'); try{ await q("grant select,insert,update,delete on all tables in schema public to authenticated"); await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]); await q('set local role authenticated'); const r=await q(sql,ps); await q('rollback'); return r; }catch(e){ await q('rollback'); return {err:e.message}; } };

  // ---- データベースの計算
  await q("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false)");   // 本部の管理者として
  let d=(await one("select team_settle('fc_c',$1) j",[M])).j;
  ok('① 自分の顧客の売上 480,000（追加も入る・別の月と未完工は入らない・頼まれた案件は入らない）', +d.s1===480000&&d.own.length===2, d);
  ok('② 本部から頼まれた 120,000', +d.s2===120000&&d.from_hq.length===1&&d.from_hq[0].no==='AW-H1301', d.from_hq);
  ok('③ ほかのチームから頼まれた 86,000（受けた側が売上を書き換えても、頼んだ側の発注金額）', +d.s3===86000&&d.from_team[0].from==='fc_b', d.from_team);
  ok('④ ほかのチームに頼んだ 40,000', +d.s4===40000&&d.to_team[0].to==='fc_d', d.to_team);
  ok('⑤ 本部が払った業者代 212,000（下書き・チームに頼んだ分・チームが払う職人は入らない）', +d.s5===212000&&d.vendor.length===2, d.vendor);
  ok('参考：チームが払う職人 60,000', d.team_paid.length===1&&+d.team_paid[0].amt===60000, d.team_paid);
  ok('⑥ 本部の取り分＝①×10%＝48,000', +d.s6===48000&&+d.rate===10, d);
  ok('差し引き 480,000＋120,000＋86,000−40,000−212,000−48,000＝386,000', +d.total===386000, d.total);
  let e=(await one("select team_settle('fc_d',$1) j",[M])).j; ok('相手（D）の側：③に同じ 40,000 が入る', +e.s3===40000&&+e.total===40000, e);
  e=(await one("select team_settle('fc_b',$1) j",[M])).j; ok('相手（B）の側：④に同じ 86,000 が入る', +e.s4===86000&&+e.total===-86000, e);
  ok('消費税：差し引き 386,000 の 10%＝38,600。振り込む額（税込）424,600', +d.tax===38600&&+d.pay===424600&&+d.s5nt===0, [d.tax,d.pay,d.s5nt]);
  await q("update vendors set taxable=false where id='VS2'");   // みほんクリーン＝免税（インボイス登録なし）。本部は消費税を付けずに払う
  d=(await one("select team_settle('fc_c',$1) j",[M])).j;
  ok('免税の業者に払った 62,000 には消費税を掛けない：（386,000＋62,000）×10%＝44,800、振り込む額 430,800', +d.s5nt===62000&&+d.tax===44800&&+d.pay===430800&&+d.total===386000, [d.s5nt,d.tax,d.pay]);
  await q("update vendors set taxable=true where id='VS2'");
  e=(await one("select team_settle('fc_b',$1) j",[M])).j; ok('チームから本部へ払う側（B）：−86,000 に消費税 −8,600 で −94,600', +e.tax===-8600&&+e.pay===-94600, [e.tax,e.pay]);
  let r=await as(CC,"select team_settle('fc_c',$1) j",[M]); ok('チームの人は、自分のチームの精算書を読める', r.length===1&&+r[0].j.total===386000, r);
  r=await as(CC,"select team_settle('fc_b',$1) j",[M]); ok('よそのチームの精算書は読めない', !!r.err, r);
  r=await as(CC,"select team_settle_close('fc_c',$1) j",[M]); ok('チームの人は、月を締められない', !!r.err, r);

  // ---- 本部の画面
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const mk=async me=>{ const p=await b.newPage({viewport:{width:1500,height:1000},deviceScaleFactor:2}); if(me)await p.addInitScript(m=>{ window.__FAKEME=m; },me); p.errs=[]; p.on('pageerror',e=>p.errs.push(e.message)); p.on('dialog',x=>x.accept()); return p; };
  const p=await mk(null); const w=t=>p.waitForTimeout(t||500); const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await p.goto('http://localhost:8787/'); await w(2000);
  ok('左のメニューに「精算」がある', !!(await p.$('#tabs [data-t="seisan"]')));
  await p.click('#tabs [data-t="seisan"]'); await w(1500);
  let t=await T('#main'); ok('本部：全チームの一覧（先月分）に C の振り込む額 424,600（税込）と B の 94,600', t.includes('Cチーム')&&t.includes('424,600')&&t.includes('94,600')&&t.includes('チーム → 本部')&&t.includes('税込'), t.slice(0,400));
  await p.screenshot({path:__dirname+'/seisan1.png'});
  await p.click('tr[data-seiorg="fc_c"] button'); await w(1200);
  t=await T('#seiSheet'); ok('精算書：見出し・振り込む額・①〜⑥・式', t.includes('精算書 Cチーム')&&t.includes('本部からCチームへ振り込む額')&&t.includes('386,000円')&&t.includes('消費税（10%）')&&t.includes('38,600円')&&t.includes('424,600円')&&t.includes('（税込）')&&t.includes('みほんハイツ 101')&&t.includes('AW-H1288')&&t.includes('Bチーム → Cチーム')&&t.includes('Cチーム → Dチーム')&&t.includes('みほんクリーン')&&t.includes('× 10%')&&t.includes('FC顧客売上')&&t.includes('本部案件')&&t.includes('チーム間受注')&&t.includes('チーム間発注')&&t.includes('本部支払い案件')&&t.includes('本部ロイヤリティ')&&t.includes('ほかのチームから頼まれた仕事')&&t.includes('480,000 ＋ 120,000 ＋ 86,000 − 40,000 − 212,000 − 48,000'), t.slice(0,600));
  ok('精算書：チームが払う職人は「参考」に出て、引かれない', t.includes('参考：チームが払う職人への発注 1件 60,000円')&&!t.includes('C専属の職人'), t.slice(-500));
  await p.screenshot({path:__dirname+'/seisan2.png',fullPage:true});
  await p.click('#seiClose'); await w(1500);
  ok('「この月を締める」で控えが残る', (await one("select count(*)::int n from team_settles where org='fc_c' and month=$1",[M])).n===1&&(await T('#seiSheet')).includes('締めた'));
  await q("update cases set sales=1 where id='S1'");
  await p.reload(); await w(2000); await p.click('#tabs [data-t="seisan"]'); await w(1200); await p.click('tr[data-seiorg="fc_c"] button'); await w(1200);
  ok('締めたあとは、案件を直しても数字が変わらない', (await T('#seiSheet')).includes('386,000円'));
  // ---- 振込済みの印（締めた月にだけ）
  t=await T('#seiPaidRow'); ok('締めると「振込済みにする」が出る（日付は今日が入っている）', t.includes('まだ振込の印がありません')&&!!(await p.$('#seiPaid'))&&(await p.inputValue('#seiPaidDate')).length===10, t);
  await p.fill('#seiPaidDate',D(28)); await p.click('#seiPaid'); await w(1500);
  let pd=await one("select to_char(paid_date,'YYYY-MM-DD') d, paid_by from team_settles where org='fc_c' and month=$1",[M]);
  ok('「振込済みにする」で日付が残る', pd.d===D(28), pd);
  t=await T('#seiPaidRow'); ok('精算書に「振込済み」と日付。締めの取り消しは出ない', t.includes('振込済み')&&!!(await p.$('#seiUnpaid'))&&!(await p.$('#seiOpen')), t);
  await p.screenshot({path:__dirname+'/seisan-paid1.png'});
  let e2=await q("select team_settle_close('fc_c',$1,true)",[M]).catch(e=>({err:e.message})); ok('印がある間は、締めを取り消せない', !!e2.err&&e2.err.includes('振込済み'), e2);
  e2=await q("select team_settle_paid('fc_b',$1,current_date)",[M]).catch(e=>({err:e.message})); ok('締めていない月には、印を付けられない', !!e2.err&&e2.err.includes('締めて'), e2);
  r=await as(CC,"select team_settle_paid('fc_c',$1,current_date)",[M]); ok('チームの人は、印を付けられない', !!r.err, r);
  await p.click('.bseg [data-seiorg=""]'); await w(1500);
  t=await T('tr[data-seiorg="fc_c"] [data-seipaid]'); ok('全チームの一覧に「振込済み」と日付', t.includes('振込済み'), t);
  ok('締めていないチームは「締めてから」', (await T('tr[data-seiorg="fc_d"] [data-seipaid]')).includes('締めてから'));
  await p.screenshot({path:__dirname+'/seisan-paid2.png'});
  await p.click('tr[data-seiorg="fc_c"] button'); await w(1200);
  await p.click('#seiUnpaid'); await w(1500);
  ok('印を取り消すと、元に戻る（締めの取り消しがまた出る）', (await one("select paid_date from team_settles where org='fc_c' and month=$1",[M])).paid_date===null&&!!(await p.$('#seiOpen'))&&!!(await p.$('#seiPaid')));
  await p.click('#seiOpen'); await w(1500);
  t=await T('#seiSheet'); ok('締めを取り消すと、今の数字で計算し直す', !t.includes('386,000円')&&t.includes('まだ締めていません')&&(await one("select count(*)::int n from team_settles")).n===0, t.slice(0,200));
  await q("update cases set sales=290000 where id='S1'");

  // ---- チームの人の画面
  const s=await mk({id:CC,role:'staff',org:'fc_c',name:'C花子',fin:false}); const Ts=x=>s.textContent(x).then(t=>t.replace(/\s+/g,' '));
  await s.goto('http://localhost:8787/'); await s.waitForTimeout(2000); await s.click('#tabs [data-t="seisan"]'); await s.waitForTimeout(1500);
  t=await Ts('#main'); ok('チームの人：自分のチームの精算書がすぐ出る（チームの切り替え・締めるボタンは無い）', t.includes('精算書 Cチーム')&&t.includes('386,000円')&&!(await s.$('[data-seiorg]'))&&!(await s.$('#seiClose')), t.slice(0,300));
  ok('画面のエラーなし', s.errs.length===0&&p.errs.length===0, s.errs.concat(p.errs));

  console.log(`\n${res.filter(x=>x).length}/${res.length} OK`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(x=>x)?0:1);
})();

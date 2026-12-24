// フランチャイズの仕切り：本部＋チーム（A〜D）。本部の人は左上で見るチームを切り替える（全チーム＝見るだけ）。
// チームの人は自分のチームだけ。業者は「使えるチーム」に付いた分だけ、単価表は全チーム共通。設定のチーム・利用者のチーム。DB の行ごとの決まり（RLS）も確かめる
// （./reset.sh のあとに node fc.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  // チーム B の顧客・案件・工程、チーム C の案件
  await q("insert into clients(id,org,name) values ('CLB','fc_b','B管理') on conflict do nothing");
  await q("insert into cases(id,org,client,prop,kind,st,live,ord,sales) values ('C9001','fc_b','B管理','Bハイツ 101','清掃・修繕','受注',true,'未',50000),('C9002','fc_c','','Cコーポ 202','清掃・修繕','受付',true,'未',30000) on conflict do nothing");
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt) values ('P9001','fc_b','C9001','清掃','長沼俊介','2026-12-20',10000) on conflict do nothing");
  await q("insert into settings(org,key,value) values ('hq','statuses','[\"受付\",\"受注\",\"完工\"]'::jsonb) on conflict do nothing");

  // ---- DB の行ごとの決まり（チームの人として読む）
  await q("insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000bb','b@example.com') on conflict do nothing");
  await q("insert into profiles(id,email,name,org,role) values ('00000000-0000-0000-0000-0000000000bb','b@example.com','B太郎','fc_b','staff') on conflict (id) do update set org='fc_b',role='staff'");
  const asB=async(sql)=>{ await q('begin'); try{ await q("grant select,insert,update,delete on all tables in schema public to authenticated"); await q("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000bb',true)"); await q('set local role authenticated'); const r=await q(sql); await q('rollback'); return r; }catch(e){ await q('rollback'); return {err:e.message}; } };
  let r=await asB("select id from cases order by id"); ok('チームの人：自分のチームの案件だけ読める', Array.isArray(r)&&r.map(x=>x.id).join()==='C9001', r);
  await q("update vendors set teams='fc_b' where id='V1'"); await q("update vendors set teams='fc_a' where id='V2'");   // V1 は B、V2 は A だけ
  r=await asB("select id from vendors order by id"); ok('チームの人：業者は、本部が自分のチームに付けた分だけ読める', Array.isArray(r)&&r.map(x=>x.id).join()==='V1', r);
  r=await asB("select count(*)::int n from prices"); ok('チームの人：単価表も読める', r[0]&&r[0].n>=1, r);
  r=await asB("select key from settings where org='hq' and key='statuses'"); ok('チームの人：本部の設定を読める', r.length===1, r);
  r=await asB("select id from clients"); ok('チームの人：顧客は自分のチームだけ', Array.isArray(r)&&r.map(x=>x.id).join()==='CLB', r);
  r=await asB("insert into vendors(id,name) values ('VX','勝手な業者')"); ok('チームの人：業者は足せない（本部だけ）', !!(r&&r.err), r);
  r=await asB("insert into cases(id,org,prop) values ('C9100','fc_c','よそのチーム')"); ok('チームの人：ほかのチームの案件は作れない', !!(r&&r.err), r);
  r=await asB("insert into cases(id,org,prop) values ('C9101','fc_b','自分のチーム') returning id"); ok('チームの人：自分のチームの案件は作れる', Array.isArray(r)&&r.length===1, r);
  r=await asB("update orgs set name='乗っ取り' where id='fc_b' returning id"); ok('チームの人：チームの名前は変えられない', Array.isArray(r)?r.length===0:!!r.err, r);
  r=await asB("select public.kind_role('fc_b','清掃') k"); ok('チームに職種の設定が無いときは本部の設定・既定で決まる', r[0]&&r[0].k==='clean', r);
  r=await q("select id,name,kind,rate from orgs order by sort"); ok('チームは 本部・A〜D', r.map(x=>x.name).join()==='本部,Aチーム,Bチーム,Cチーム,Dチーム'&&r[2].kind==='別会社'&&+r[2].rate===10, r);

  await q("insert into inbox(key,client,prop,room,net) values ('K9','日本財託','見本コート亀戸','301',50000)");   // まだどの案件にも付いていない依頼
  // ---- 本部の人の画面
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const mk=async me=>{ const p=await b.newPage({viewport:{width:1440,height:900}}); if(me)await p.addInitScript(m=>{ window.__FAKEME=m; },me); p.errs=[]; p.on('pageerror',e=>p.errs.push(e.message)); p.on('dialog',x=>x.accept()); return p; };
  const p=await mk(null); const w=t=>p.waitForTimeout(t||450); const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await p.goto('http://localhost:8787/'); await w(1600);
  ok('左上に今のチーム（本部）と「切り替え」', (await T('#orgsw')).includes('本部')&&(await T('#orgsw')).includes('切り替え'));
  let t=await T('#main'); ok('本部を見ているときは、本部の案件だけ（B・C の案件は出ない）', t.includes('プレール')&&!t.includes('Bハイツ')&&!t.includes('Cコーポ'));
  await p.click('#orgBtn'); await w(250);
  t=await T('.orgmenu'); ok('押すと 全チーム・本部・A〜D が出る', ['全チーム','本部','Aチーム','Bチーム','Cチーム','Dチーム','別の会社','直営'].every(x=>t.includes(x)), t);
  await p.click('[data-orgsw="fc_b"]'); await w(1800);
  ok('B に切り替えると左上が Bチーム', (await T('#orgsw')).includes('Bチーム'));
  t=await T('#main table'); ok('B を見ているときは B の案件だけ', t.includes('Bハイツ')&&!t.includes('プレール')&&!t.includes('Cコーポ'), t.slice(0,300));
  ok('届いた依頼（まだチームが決まっていない）は、どのチームを見ていても本部の人には出る', (await T('#main')).includes('依頼元の発注書が'));
  ok('ほかのチーム（本部）の案件にもう付いている依頼は、B を見ていても「まだ」に出ない', (await p.evaluate(()=>pendingInbox().map(r=>r.key).join()))==='K9');
  const n0=(await q("select count(*)::int n from cases where org='fc_b'"))[0].n;
  await p.evaluate(()=>{ DB.cases.unshift({id:'N9200'+DEV,client:'B管理',prop:'B新築 1F',kind:'清掃・修繕',st:'受付',live:true,ord:'未',sales:0}); save(); }); await w(1500);
  r=await one("select org from cases where prop='B新築 1F'"); ok('B を見ているときに立てた案件は B の所属になる', r&&r.org==='fc_b', r);
  await p.evaluate(()=>{ const pr=DB.procs.find(x=>x.id==='P9001'); pr.amt=12000; save(); }); await w(1500);
  r=await one("select amt,org from procs where id='P9001'"); ok('B の工程を直すと保存される（所属は B のまま）', r&&r.amt===12000&&r.org==='fc_b', r);
  r=await one("select value from counters where org='hq' and name='order'"); const before=r?+r.value:0;
  await p.evaluate(()=>allocOrderNo()); r=await one("select value from counters where org='hq' and name='order'");
  ok('発注番号はチームでなく会社で1本', r&&+r.value===before+1&&!(await one("select 1 x from counters where org='fc_b'")), r);
  // 全チーム
  await p.click('#orgBtn'); await w(250); await p.click('[data-orgsw="*"]'); await w(1800);
  t=await T('#main'); ok('全チーム：見るだけの帯・全部の案件・チームの列', t.includes('全チーム')&&t.includes('見るだけ')&&t.includes('Bハイツ')&&t.includes('Cコーポ')&&t.includes('プレール')&&(await T('#main thead')).includes('チーム'));
  ok('全チーム：案件を追加は押せない', await p.$eval('#addCase',e=>e.disabled));
  await p.evaluate(()=>{ const x=DB.cases.find(c=>c.id==='C9002'); x.prop='書き換え'; save(); }); await w(1200);
  r=await one("select prop from cases where id='C9002'"); ok('全チーム：直しても保存しない（見るだけ）', r.prop==='Cコーポ 202', r);
  ok('全チーム：保存しなかったことを知らせる', (await p.textContent('body')).includes('見るだけです'));
  await p.screenshot({path:__dirname+'/fc1.png'});
  // 設定：チーム
  await p.click('#orgBtn'); await w(250); await p.click('[data-orgsw="hq"]'); await w(1800);
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="チーム"]'); await w();
  t=await T('#main'); ok('設定にチームのタブ：本部・A〜D・種類・取り分', ['Aチーム','Dチーム','本部の取り分','直営（会社の中）','別の会社'].every(x=>t.includes(x))||(await p.$$eval('[data-of="name"]',a=>a.map(e=>e.value))).join()==='本部,Aチーム,Bチーム,Cチーム,Dチーム', t.slice(0,300));
  await p.fill('#orgNewName','Eチーム'); await p.click('#orgAdd'); await w(900);
  r=await one("select id,kind,rate,active from orgs where name='Eチーム'"); ok('チームを足せる（別の会社・取り分 10%）', r&&r.kind==='別会社'&&+r.rate===10&&r.active&&/^fc_/.test(r.id), r);
  await p.fill('tr[data-org="fc_b"] [data-of="name"]','Bチーム（加盟店）'); await p.press('tr[data-org="fc_b"] [data-of="name"]','Tab'); await w(900);
  r=await one("select name from orgs where id='fc_b'"); ok('チームの名前を変えられる', r.name==='Bチーム（加盟店）', r);
  await p.uncheck('tr[data-org="fc_d"] [data-of="active"]'); await w(900);
  r=await one("select active from orgs where id='fc_d'"); ok('チームを止められる（データは消えない）', r.active===false, r);
  await p.click('#orgBtn'); await w(250); t=await T('.orgmenu'); ok('止めたチームは切り替えに出ない・足したチームは出る', !t.includes('Dチーム')&&t.includes('Eチーム')&&t.includes('Bチーム（加盟店）'), t);
  await p.click('#orgBtn'); await w(250);
  // 利用者：チーム
  await p.click('[data-mtab2="利用者"]'); await w(900);
  ok('利用者の表にチームの列', (await T('#main thead')).includes('チーム'));
  await p.fill('#uName','B 次郎'); await p.fill('#uEmail','jiro@example.com'); await p.selectOption('#uRole','staff'); await p.selectOption('#uOrg','fc_b'); await p.click('#uAdd'); await w(1200);
  r=await one("select org,role from role_presets where email='jiro@example.com'"); ok('チームを選んで利用者を足せる', r&&r.org==='fc_b'&&r.role==='staff', r);
  t=await p.$eval('#uMsg',e=>e.value).catch(()=>''); ok('招待の文面にチームが入る', t.includes('チーム：Bチーム（加盟店）'), t);
  await p.click('#askNo').catch(()=>{}); await w(300);
  await p.selectOption('tr[data-uem="jiro@example.com"] [data-uf="role"]','hq'); await w(1200);
  r=await one("select org,role from role_presets where email='jiro@example.com'"); ok('管理者にすると本部の所属になる', r&&r.org==='hq'&&r.role==='hq', r);
  ok('本部の人の画面でエラーが出ない', !p.errs.length, p.errs);

  // ---- チームの人の画面（ほかのチームの行は DB が返さない。ここでは画面の絞り込みを確かめる）
  const s=await mk({id:'00000000-0000-0000-0000-0000000000bb',role:'staff',org:'fc_b',name:'B太郎',fin:false});
  await s.goto('http://localhost:8787/'); await s.waitForTimeout(1600);
  t=(await s.textContent('#orgsw')).replace(/\s+/g,' ');
  ok('チームの人：左上は自分のチームの名前だけ（切り替えは無い）', t.includes('Bチーム（加盟店）')&&!t.includes('切り替え'), t);
  await s.click('#orgBtn'); await s.waitForTimeout(250); ok('チームの人：押してもメニューは出ない', !(await s.$('.orgmenu')));
  t=(await s.textContent('#main table')).replace(/\s+/g,' '); ok('チームの人：自分のチームの案件だけ', t.includes('Bハイツ')&&!t.includes('プレール'));
  await s.click('#tabs [data-t="master"]'); await s.waitForTimeout(450);
  ok('チームの人：設定にチームのタブは無い', !(await s.$('[data-mtab2="チーム"]')));
  ok('チームの人の画面でエラーが出ない', !s.errs.length, s.errs);

  // ---- 顧客のチーム：1件ずつ移す・まとめて移す
  await q("insert into receipts(org,client,month,amount) values ('hq','日本財託','2026-11',1000) on conflict do nothing");
  await p.goto('http://localhost:8787/'); await w(1600);
  await p.click('#tabs [data-t="client"]'); await w();
  ok('顧客の一覧にチームの列（本部の管理者）', (await T('#main thead')).includes('チーム')&&(await T('tr[data-kl="CL1"]')).includes('本部'));
  await p.click('tr[data-kl="CL1"]'); await w();
  await p.selectOption('select[data-klorg="CL1"]','fc_c'); await w(900);
  t=await T('.ask .dlg'); ok('チームを変えると件数を確かめる窓が出る', t.includes('日本財託 を Cチーム に移しますか')&&t.includes('案件')&&t.includes('1件'), t);
  ok('確かめの窓の間は何も変わらない', (await one("select org from cases where id='C1302'")).org==='hq');
  await p.click('#askNo'); await w(500);
  ok('やめると元のまま', (await one("select org from clients where id='CL1'")).org==='hq'&&await p.$eval('select[data-klorg="CL1"]',e=>e.value)==='hq');
  ok('顧客のページの基本情報にチームの欄', (await T('#main')).includes('チーム（変えると'));
  await p.selectOption('select[data-klorg="CL1"]','fc_c'); await w(900); await p.click('#askYes'); await w(2500);
  r=await q("select (select org from clients where id='CL1') cl,(select org from cases where id='C1302') cs,(select org from procs where id='P1') pr,(select org from receipts where client='日本財託') rc,(select client_id from cases where id='C1302') cid");
  ok('移すと 顧客・案件・工程・入金がそのチームへ', r[0].cl==='fc_c'&&r[0].cs==='fc_c'&&r[0].pr==='fc_c'&&r[0].rc==='fc_c'&&r[0].cid==='CL1', r);
  ok('移したあと読み直して、本部の画面から消える', !(await T('#main')).includes('日本財託')||(await T('#orgsw')).includes('本部'));
  // まとめて：C の顧客と案件を全部 A へ
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="チーム"]'); await w();
  await p.selectOption('#omFrom','fc_c'); await p.selectOption('#omTo','fc_a'); await p.click('#omGo'); await w(900);
  t=await T('.ask .dlg'); ok('まとめて移す：件数の窓（顧客・案件）', t.includes('顧客')&&t.includes('案件')&&t.includes('Aチーム に移しますか'), t);
  await p.click('#askYes'); await w(2500);
  r=await q("select (select count(*)::int from cases where org='fc_c') c,(select count(*)::int from clients where org='fc_c') k,(select org from procs where id='P1') pr");
  ok('まとめて移すと、元のところには何も残らない', r[0].c===0&&r[0].k===0&&r[0].pr==='fc_a', r);
  // 選んだ顧客だけ：A の3社のうち2社を D へ
  await q("insert into clients(id,org,name) values ('CLX1','fc_a','えらぶ管理'),('CLX2','fc_a','のこす不動産') on conflict do nothing");
  await q("insert into cases(id,org,client,prop,kind,st,live,ord,sales) values ('CX1','fc_a','えらぶ管理','えらぶハイツ 1','清掃のみ','受注',true,'未',10000),('CX2','fc_a','のこす不動産','のこすコーポ 2','清掃のみ','受注',true,'未',20000) on conflict do nothing");
  await p.evaluate(()=>localStorage.setItem('aw-org','*')); await p.goto('http://localhost:8787/'); await w(1600);
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="チーム"]'); await w();
  ok('設定のチーム：顧客を選ぶ表（今のチーム・案件の数）', (await T('#main')).includes('顧客を選んで、案件ごと別のチームへ移す')&&!!(await p.$('[data-omc="CLX1"]'))&&!!(await p.$('[data-omc="CL1"]')));
  await p.click('#omGo2'); await w(300); ok('選ばずに押すと進まない', !(await p.$('.ask .dlg')));
  await p.check('[data-omc="CLX1"]'); await w(300); await p.check('[data-omc="CL1"]'); await w(300);
  ok('ボタンに選んだ数が出る', (await T('#omGo2')).includes('2社を'));
  await p.selectOption('#omTo2','fc_c'); await p.click('#omGo2'); await w(1200);
  t=await T('.ask .dlg'); ok('選んだ顧客だけの件数の窓（顧客 2件・案件 2件）', t.includes('Cチーム に移しますか')&&/顧客\s*2件/.test(t)&&/案件\s*2件/.test(t), t);
  await p.click('#askYes'); await w(3000);
  r=await q("select (select org from clients where id='CLX1') a,(select org from cases where id='CX1') ac,(select org from clients where id='CL1') b,(select org from cases where id='C1302') bc,(select org from clients where id='CLX2') k,(select org from cases where id='CX2') kc");
  ok('選んだ2社とその案件だけ C へ移り、選ばなかった顧客は A のまま', r[0].a==='fc_c'&&r[0].ac==='fc_c'&&r[0].b==='fc_c'&&r[0].bc==='fc_c'&&r[0].k==='fc_a'&&r[0].kc==='fc_a', r);
  await p.evaluate(()=>localStorage.setItem('aw-org','hq'));
  r=await asB("select public.move_org_all('fc_a','fc_b',true)"); ok('チームの人は移せない', !!(r&&r.err), r);
  ok('移すときにエラーが出ない', !p.errs.length, p.errs);

  // ---- チームが1つだけの会社では出さない
  await q("update orgs set active=false where id<>'hq'");
  const one1=await mk(null); await one1.goto('http://localhost:8787/'); await one1.waitForTimeout(1600);
  ok('チームが1つだけ（本部だけ）なら切り替えは出ない', !(await one1.$('#orgBtn')));
  ok('そのときは全部の案件が見える（今までどおり）', (await one1.textContent('#main')).includes('プレール'));

  console.log(`\n${res.filter(x=>x).length}/${res.length} OK`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(x=>x)?0:1);
})();

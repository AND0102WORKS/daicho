// 業者・顧客を番号でつなぐ土台（./reset.sh のあとに node ids.js）
//  名前から番号を自動で埋める／マスタで名前を変えると、完了報告・請求書・支払済み・入金の記録も一緒に変わる
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async s=>(await q(s))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  ok('最初から入っている工程に業者の番号が入っている', (await one("select vendor_id from procs where id='P1'")).vendor_id==='V1');
  ok('案件に顧客の番号が入っている', !!(await one("select client_id from cases where id='C1302'")).client_id);
  await q("insert into procs(id,case_id,kind,who) values ('PN1','C1302','内装','FORCE-ONE'),('PN2','C1302','内装',''),('PN3','C1302','内装','マスタに無い人')");
  const pn=await q("select id,vendor_id from procs where id like 'PN%' order by id");
  ok('工程を足すと番号が入る。業者が空・マスタに無い名前なら番号は空', pn[0].vendor_id==='V2'&&pn[1].vendor_id===null&&pn[2].vendor_id===null, pn);
  await q("insert into vendors(id,name,full_name,type,def_kind) values ('V9','マスタに無い人','','外注','内装')");
  ok('あとからマスタに足すと、その名前の工程に番号が入る', (await one("select vendor_id from procs where id='PN3'")).vendor_id==='V9');
  // お金の記録
  await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,extra,st) values ('RI','hq','P1','C1302','長沼俊介','2026-11-19',22000,0,'承認')");
  await q("insert into invoices(id,org,who,month,subtotal,tax,total,st) values ('IV1','hq','長沼俊介','2026-11',22000,2200,24200,'発行')");
  await q("insert into payments(org,who,month,amount) values ('hq','長沼俊介','2026-11',24200)");
  await q("insert into receipts(org,client,month,amount) values ('hq','日本財託','2026-11',100650)");
  ok('完了報告・請求書・支払済み・入金の記録にも番号が入る', (await one("select vendor_id from reports where id='RI'")).vendor_id==='V1'&&(await one("select vendor_id from invoices where id='IV1'")).vendor_id==='V1'
    &&(await one("select vendor_id from payments where who='長沼俊介'")).vendor_id==='V1'&&!!(await one("select client_id from receipts where client='日本財託'")).client_id);
  // 台帳で業者名を変える（マスタの入力欄と同じ動き）
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1300,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept(x.type()==='prompt'?'長沼 俊介（新）':undefined));
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>{ tab='vendor'; vpId='V1'; vpTab='基本情報'; render(); }); await p.waitForTimeout(400);
  await p.click('#vRename'); await p.waitForTimeout(2200);   // 協力業者のページの「名前を変える」
  const after={v:(await one("select name from vendors where id='V1'")).name, p:(await one("select who,vendor_id from procs where id='P1'")),
    r:(await one("select who,vendor_id from reports where id='RI'")), i:(await one("select who from invoices where id='IV1'")).who, pay:(await one("select who,amount from payments where vendor_id='V1'"))};
  ok('業者名を変えると、工程の名前も変わり、番号はそのまま', after.v==='長沼 俊介（新）'&&after.p.who==='長沼 俊介（新）'&&after.p.vendor_id==='V1', after.p);
  ok('完了報告・請求書・支払済みの記録も新しい名前になる（古い名前のまま取り残されない）', after.r.who==='長沼 俊介（新）'&&after.r.vendor_id==='V1'&&after.i==='長沼 俊介（新）'&&after.pay.who==='長沼 俊介（新）'&&after.pay.amount===24200, after);
  ok('業者の請求の一覧（my_billing）が、名前を変えたあとも承認済みの報告と請求書を返す', (b=>b.items.length===1&&b.items[0].proc_id==='P1'&&b.invoices.length===1)((await one("select my_billing((select token from vendors where id='V1')) b")).b));
  // 顧客名を変える
  await p.evaluate(()=>{ tab='master'; mTab='顧客'; render(); }); await p.waitForTimeout(400);
  const cid=(await one("select client_id from cases where id='C1302'")).client_id;
  await p.fill('tr[data-cm="日本財託"] .mc[data-f="name"]','日本財託（新）'); await p.keyboard.press('Tab'); await p.waitForTimeout(2200);
  const ca=await one("select client,client_id from cases where id='C1302'"), rc=await one("select client,amount from receipts where client_id='"+cid+"'");
  ok('顧客名を変えると、案件・入金の記録も新しい名前になり、番号はそのまま', ca.client==='日本財託（新）'&&ca.client_id===cid&&rc.client==='日本財託（新）'&&rc.amount===100650, {ca,rc});
  ok('顧客名を変えても、業者への支払済みの記録は変わらない', (await one("select count(*)::int n from payments where who='長沼 俊介（新）'")).n===1);
  // 名前を変える前の画面のままの人が、前の名前で保存したとき（2026-12-16）
  await q("update procs set who='長沼俊介', memo='古い画面から' where id='P1'");
  const st1=await one("select who,vendor_id from procs where id='P1'");
  ok('前の名前で保存しても、番号は外れず、名前は今の名前に直る', st1.who==='長沼 俊介（新）'&&st1.vendor_id==='V1', st1);
  await q("insert into procs(id,case_id,kind,who) values ('PN4','C1302','内装','長沼俊介')");
  ok('前の名前で足した工程にも、番号が付く', (r=>r.who==='長沼 俊介（新）'&&r.vendor_id==='V1')(await one("select who,vendor_id from procs where id='PN4'")));
  await q("update cases set client='日本財託', memo=memo where id='C1302'");
  const st2=await one("select client,client_id from cases where id='C1302'");
  ok('顧客も、前の名前で保存して番号が外れない', st2.client==='日本財託（新）'&&st2.client_id===cid, st2);
  ok('業者ページの予定（my_schedule）が、そのあとも工程を返す', (await q("select * from my_schedule((select token from vendors where id='V1'),'2000-01-01','2100-01-01')")).some(r=>r.proc_id==='P1'));
  // 支払済み・入金・休みの記録（2026-12-19）：名前と月が行の見出し。前の名前で書かれても、今の名前の行に入る
  ok('名前を変えたあと、前の名前の行（0 円の片付けの行）を画面が作らない', (await one("select count(*)::int n from payments where who='長沼俊介'")).n===0&&(await one("select count(*)::int n from receipts where client='日本財託'")).n===0);
  await q("insert into payments(org,who,month,amount) values ('hq','長沼俊介','2026-11',30000) on conflict (org,who,month) do update set amount=excluded.amount");
  const py=await q("select who,month,amount,vendor_id from payments order by who,month");
  ok('前の名前で支払済みを入れても、今の名前の行に入る（前の名前の行に取り残されない）', py.length===1&&py[0].who==='長沼 俊介（新）'&&py[0].amount===30000&&py[0].vendor_id==='V1', py);
  await q("insert into payments(org,who,month,amount) values ('hq','長沼俊介','2026-11',0) on conflict (org,who,month) do update set amount=excluded.amount");
  ok('前の名前の 0 円の書き込み（古い版の画面の片付け）では、今の行の金額は消えない', (await one("select amount from payments where vendor_id='V1' and month='2026-11'")).amount===30000);
  await q("delete from payments where who='長沼俊介'");
  await q("insert into receipts(org,client,month,amount) values ('hq','日本財託','2026-11',120000) on conflict (org,client,month) do update set amount=excluded.amount");
  const rc2=await q("select client,amount from receipts where client_id='"+cid+"'");
  ok('前の名前で入金を入れても、今の名前の行に入る', rc2.length===1&&rc2[0].client==='日本財託（新）'&&rc2[0].amount===120000, rc2);
  await q("insert into days_off(org,who,month,days) values ('hq','長沼俊介','2026-12','{5,6}') on conflict (org,who,month) do update set days=excluded.days");
  ok('前の名前で休みを入れても、今の名前の行に入る', (r=>r.length===1&&r[0].who==='長沼 俊介（新）'&&r[0].vendor_id==='V1')(await q("select who,vendor_id from days_off where month='2026-12'")));
  await q("insert into vendors(id,name,full_name,type,def_kind) values ('V10','長沼俊介','','外注','内装')");
  await q("insert into procs(id,case_id,kind,who) values ('PN5','C1302','内装','長沼俊介')");
  ok('前の名前を別の業者が使い始めたら、その名前はその業者のもの', (await one("select vendor_id from procs where id='PN5'")).vendor_id==='V10'&&(await one("select vendor_id from procs where id='P1'")).vendor_id==='V1');
  ok('前の名前の表は、ログインした人にも読めない', (await one("select has_table_privilege('authenticated','vendor_names','select') a, has_table_privilege('anon','client_names','select') b")).a===false);
  const mis=await one(`select (select count(*) from procs p join vendors v on v.id=p.vendor_id where v.name<>p.who)+(select count(*) from procs p where coalesce(who,'')<>'' and vendor_id is null and exists(select 1 from vendors v where v.name=p.who))
    +(select count(*) from cases c join clients x on x.id=c.client_id where x.name<>c.client) n`);
  ok('名前と番号の食い違いは 0 件', +mis.n===0, mis);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

// 業者ページに出す始まりの日（./reset.sh のあとに node hajime.js）
//  設定 vendor_from より前の工程・発注・完了報告・請求書・打診は、業者ページと発注書のページに出さない。台帳のデータはそのまま
const {Client}=require('pg');
const VT='aa11bb22cc33dd44ee55ff66';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  await q("update vendors set token=$1, active=true where id='V1'",[VT]);
  const vn=(await one("select name from vendors where id='V1'")).name;
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt) values ('PA','hq','C1302','清掃',$1,current_date-10,20000),('PB','hq','C1302','内装',$1,current_date+3,30000)",[vn]);
  await q("insert into procs(id,org,case_id,kind,who,start_date,ask,ask_at) values ('PC','hq','C1302','リペア補修',$1,current_date+5,'打診中',now()-interval '10 days')",[vn]);
  await q("insert into orders(id,org,no,case_id,who,kind,start_date,st,created_at,token) values ('OA','hq','AW-H9001','C1302',$1,'清掃',current_date-10,'承諾',now()-interval '10 days','tokA')",[vn]);
  await q("update procs set order_id='OA' where id='PA'");
  await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,extra,st,created_at) values ('RA','hq','PA','C1302',$1,current_date-9,20000,0,'承認',now()-interval '9 days')",[vn]);
  await q("insert into invoices(id,org,who,kind,month,items,subtotal,tax,total,issued_at) values ('IA','hq',$1,'請求書','2026-11','[]',0,0,0,now()-interval '8 days')",[vn]);
  const cnt=async()=>({sch:(await q("select proc_id from my_schedule($1,current_date-30,current_date+30)",[VT])).map(r=>r.proc_id).sort().join(','),
    ask:(await q("select * from my_asks($1)",[VT])).length, ord:(await q("select * from my_orders($1)",[VT])).length, job:(await q("select * from my_job_orders($1)",[VT])).length,
    bill:(await one("select jsonb_array_length(my_billing($1)->'items') n",[VT])).n, inv:(await one("select jsonb_array_length(my_billing($1)->'invoices') n",[VT])).n,
    view:(await q("select * from order_view('tokA')")).length});
  let x=await cnt();
  ok('設定が無いときは今までどおり全部出る', x.sch.includes('PA')&&x.sch.includes('PB')&&x.ask===1&&x.ord===1&&x.job===1&&x.bill===1&&x.inv===1&&x.view===1, x);
  await q(`insert into settings(org,key,value) values ('hq','vendor_from',to_jsonb(to_char(current_date,'YYYY-MM-DD'))) on conflict (org,key) do update set value=excluded.value`);
  x=await cnt();
  ok('始まりの日を今日にすると、前の工程・打診・発注・完了報告・請求書が業者ページから消える。先の工程は出る', x.sch==='PB'&&x.ask===0&&x.ord===0&&x.job===0&&x.bill===0&&x.inv===0&&x.view===0, x);
  ok('前の発注は業者が承諾できない', (await q("select order_accept('tokA','x')"))[0].order_accept===null);
  let e=null; try{ await q("select issue_invoice_pick($1,current_date-30,current_date,array['RA'])",[VT]); }catch(er){ e=er.message; }
  ok('前の完了報告は請求書にできない', !!e&&e.includes('empty'), e);
  ok('台帳のデータはそのまま', (await one("select (select count(*) from procs where id in ('PA','PB','PC')) p, (select count(*) from orders where id='OA') o, (select count(*) from reports where id='RA') r")).p==3);
  await q("insert into procs(id,org,case_id,kind,who,start_date,ask,ask_at) values ('PD','hq','C1302','清掃',$1,current_date+7,'打診中',now())",[vn]);
  ok('今日からの打診は出る', (await q("select * from my_asks($1)",[VT])).length===1);
  await q("delete from settings where key='vendor_from'");
  x=await cnt(); ok('設定を消すと元どおり', x.sch.includes('PA')&&x.sch.includes('PB')&&x.ord===1&&x.inv===1, x);
  // ---- 精算書：使い始めの日より前に作った案件は数えない。チームに設定が無ければ本部の設定を使う ----
  { await q("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false)");
    const M=(await one("select to_char(current_date,'YYYY-MM') m")).m;
    await q("insert into cases(id,org,client,prop,kind,st,live,sales,done,created_at) values ('SOLD','fc_a','日本財託','まえの案件 1','清掃','完工',true,62300,current_date,now()-interval '30 days'),('SNEW','fc_a','日本財託','あとの案件 2','清掃','完工',true,50000,current_date,now())");
    await q("insert into procs(id,org,case_id,kind,who,start_date,amt) values ('SPO','fc_a','SOLD','清掃',$1,current_date,11000),('SPN','fc_a','SNEW','清掃',$1,current_date,7000)",[vn]);
    const st=async()=>{ const r=(await one("select team_settle('fc_a',$1) j",[M])).j; return {s1:+r.s1,s5:+r.s5,own:r.own.map(z=>z.case).sort().join(',')}; };
    let z=await st(); ok('精算書：設定が無いときは全部数える', z.s1===112300&&z.s5===18000&&z.own==='SNEW,SOLD', z);
    await q(`insert into settings(org,key,value) values ('hq','vendor_from',to_jsonb(to_char(current_date,'YYYY-MM-DD')))`);
    z=await st(); ok('精算書：本部に使い始めの日があると、チームの前の案件は売上にも業者代にも数えない', z.s1===50000&&z.s5===7000&&z.own==='SNEW', z);
    ok('チームに設定が無ければ本部の使い始めの日を使う', (await one("select vendor_from('fc_a')=current_date ok"))&&(await one("select vendor_from('fc_a')=current_date ok")).ok===true);
    await q(`insert into settings(org,key,value) values ('fc_a','vendor_from',to_jsonb(to_char(current_date-60,'YYYY-MM-DD')))`);
    z=await st(); ok('精算書：チームに自分の使い始めの日があれば、そちらを使う', z.s1===112300&&z.own==='SNEW,SOLD', z);
    await q("delete from settings where key='vendor_from'"); await q("delete from procs where id in ('SPO','SPN')"); await q("delete from cases where id in ('SOLD','SNEW')"); }
  // ---- 台帳：使い始めの日より前に作った案件を、全員の画面から隠す ----
  {
    const {chromium}=require('playwright');const {spawn}=require('child_process');
    await q("update cases set created_at=now()-interval '3 days'");
    await q(`insert into settings(org,key,value) values ('hq','vendor_from',to_jsonb(to_char(current_date,'YYYY-MM-DD'))) on conflict (org,key) do update set value=excluded.value`);
    await q("insert into cases(id,org,client,prop,kind,st,live) values ('CNEW','hq',(select name from clients limit 1),'新しい物件 301','原状回復','受注',true)");
    const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
    const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1300,height:900}});
    const errs=[]; p.on('pageerror',e=>errs.push(e.message));
    await p.goto('http://localhost:8787/'); await p.waitForTimeout(1800);
    await p.evaluate(()=>{ tab='ledger'; render(); }); await p.waitForTimeout(400);
    const ids=await p.$$eval('[data-cpage]',a=>[...new Set(a.map(x=>x.dataset.cpage))]);
    ok('台帳：使い始めの日より前に作った案件は出ない。後に作った案件は出る', ids.length===1&&ids[0]==='CNEW', ids);
    ok('台帳：「隠しています（全員共通）」の帯が出る', (await p.textContent('.hidebar.on')||'').includes('全員共通'));
    /* 支払：隠した案件の分だけの請求書は「0件・¥0」の行で残らない。出している案件の分が混ざる請求書・中身の分からない請求書は残す */
    await q("insert into procs(id,org,case_id,kind,who,start_date,amt) values ('PN','hq','CNEW','清掃',$1,current_date,5000)",[vn]);
    await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,extra,st) values ('RN','hq','PN','CNEW',$1,current_date,5000,0,'承認')",[vn]);
    const mon=(await one("select to_char(current_date,'YYYY-MM') m")).m, it=a=>JSON.stringify(a.map(x=>({report_id:x,base:5000,extra:0})));
    await q("update invoices set month=$1,items=$2,total=22000 where id='IA'",[mon,it(['RA'])]);
    await q("insert into invoices(id,org,who,kind,month,items,total) values ('IMIX','hq',$1,'請求書',$2,$3,27500),('INONE','hq',$1,'請求書',$2,'[]',3300)",[vn,mon,it(['RA','RN'])]);
    await p.reload(); await p.waitForTimeout(1800);
    const pay=()=>p.evaluate(m=>{ ME.fin=true; tab='pay'; payMon=m; pMode='month'; pView='vendor'; pWho=''; pSt=''; render();
      const a=[...document.querySelectorAll('[data-invdoc]')].map(x=>x.dataset.invdoc).sort().join(','); payBankList(); const t=[...document.querySelectorAll('.ask')].pop(), b=t.innerText; t.remove(); return {a,b,n:DB.invoices.length}; },mon);
    let y=await pay();
    ok('支払：隠した案件だけの請求書は出ない。混ざった請求書・中身の分からない請求書は出る', y.a==='IMIX,INONE', y.a);
    ok('振込の一覧も同じ', !y.b.includes('22,000')&&y.b.includes('27,500')&&y.b.includes('3,300'));
    ok('請求書のデータは3枚とも残っている', y.n===3&&(await one("select count(*)::int n from invoices")).n===3);
    await q("delete from invoices where id in ('IMIX','INONE')"); await p.reload(); await p.waitForTimeout(1800);
    y=await pay(); ok('隠した案件の請求書だけなら、業者の行ごと消える', y.a===''&&!(await p.$(`[data-pwho="${vn}"] [data-invdoc]`)), y.a);
    await q("delete from settings where key='vendor_from'"); await p.reload(); await p.waitForTimeout(1800);
    y=await pay(); ok('使い始めの日を外すと、請求書は元どおり出る', y.a==='IA'&&y.b.includes('22,000'), y.a);
    await p.evaluate(()=>setHideOld(true)); y=await pay();
    ok('このブラウザだけ隠したとき：支払の表からは消え、振込の一覧には残る（払い漏れを防ぐ）', y.a===''&&y.b.includes('22,000'), y.a);
    ok('台帳：データは消えていない', (await one("select count(*)::int n from cases")).n>1);
    await p.screenshot({path:'/tmp/w/hajime-daicho.png',clip:{x:0,y:0,width:1300,height:420}});
    ok('ページのエラーなし', errs.length===0, errs);
    await b.close(); srv.kill();
  }
  console.log(res.every(Boolean)?'ALL OK':'NG あり'); await c.end(); process.exit(res.every(Boolean)?0:1);
})().catch(e=>{ console.error(e); process.exit(1); });

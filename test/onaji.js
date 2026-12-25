// 別のチームに同じ名前の顧客がいても混ざらない（顧客は名前でなく番号でつなぐ）。./reset.sh のあとに node onaji.js
//  全チームの画面：顧客の一覧・顧客のページ・案件の締日／備考テンプレートが、その案件の顧客（同じチームの方）のものになる
//  データベース：案件のメンバー・休みの予定・業者の請求書の番号を、業者の番号で見る
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  // 本部の「日本財託」（月末締め）と、B チームの「日本財託」（20日締め・備考テンプレートあり）
  await q(`insert into clients(id,org,name,close_day,tpls) values ('CLB2','fc_b','日本財託',20,'[{"id":"t1","title":"Bの決まり","body":"Bチームだけの備考","always":true}]'::jsonb)`);
  await q("insert into cases(id,org,client,prop,kind,st,live,ord,sales,done) values ('C9001','fc_b','日本財託','Bハイツ 101','清掃・修繕','受注',true,'未',50000,'2026-11-25'),('C9002','fc_b','日本財託','Bハイツ 202','清掃・修繕','受注',true,'未',30000,null)");
  const ids=await q("select id,client_id from cases where id in ('C1302','C9001') order by id");
  ok('DB：同じ名前でも、案件にはそれぞれのチームの顧客の番号が付く', ids[0].client_id==='CL1'&&ids[1].client_id==='CLB2', ids);

  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1300,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1200);
  await p.evaluate(()=>{ localStorage.setItem('aw-org','*'); }); await p.reload(); await p.waitForTimeout(1800);
  const r=await p.evaluate(()=>{ const hq=DB.clients.find(x=>x.id==='CL1'), bb=DB.clients.find(x=>x.id==='CLB2'), cb=DB.cases.find(x=>x.id==='C9001'), ch=DB.cases.find(x=>x.id==='C1302');
    return {all:orgAll(), n:DB.clients.filter(x=>x.name==='日本財託').length, ofB:clientOfCase(cb).id, ofH:clientOfCase(ch).id,
      openH:klOpen(hq).map(x=>x.id), openB:klOpen(bb).map(x=>x.id).sort(), tplB:tplsOf('C9001').length, tplH:tplsOf('C1302').length,
      monB:cycMonth(cb), monH:cycMonth(Object.assign({},ch,{done:'2026-11-25'}))}; });
  ok('全チームの画面に、同じ名前の顧客が2社いる', r.all&&r.n===2, r);
  ok('案件の顧客は、その案件のチームの顧客になる', r.ofB==='CLB2'&&r.ofH==='CL1', r);
  ok('顧客の進行中の案件は、その顧客の分だけ（別のチームの同じ名前の分が混ざらない）', r.openH.indexOf('C9001')<0&&r.openH.indexOf('C1302')>=0&&r.openB.join()==='C9002', r);
  ok('備考テンプレートは、その案件の顧客のもの', r.tplB===1&&r.tplH===0, r);
  ok('請求月は、その案件の顧客の締日で決まる（B は20日締め → 11/25 完工は12月、本部は月末締め → 11月）', r.monB==='2026-12'&&r.monH==='2026-11', r);
  await p.evaluate(()=>{ tab='client'; klId='CLB2'; klTab='案件'; render(); }); await p.waitForTimeout(400);
  const t=await p.textContent('#main');
  ok('B の顧客のページには B の案件だけが出る', t.includes('Bハイツ 101')&&t.includes('Bハイツ 202')&&!t.includes('プレール'), t.slice(0,200));

  // ---- データベースの手続き（業者の番号で見る）
  const tok=(await one("select token from vendors where id='V1'")).token;
  await q("insert into case_members(org,case_id,vendor_id,who) values ('fc_b','C9002','V1','テスト')");
  ok('案件のメンバー：自分の工程が無い案件は「見るだけ」に出る', (await one("select my_member_cases($1) r",[tok])).r.some(x=>x.case_id==='C9002'));
  await q("insert into procs(id,org,case_id,kind,who) values ('P9002','fc_b','C9002','清掃',(select name from vendors where id='V1'))");
  ok('案件のメンバー：自分の工程ができたら「見るだけ」から外れる（番号で見る）', !(await one("select my_member_cases($1) r",[tok])).r.some(x=>x.case_id==='C9002'));
  await q("update vendors set sched=true where id='V1'");
  const m1=(await one("select to_char(date_trunc('month',(now() at time zone 'Asia/Tokyo'))+interval '1 month','YYYY-MM') m")).m;
  await q("select submit_plan($1,$2,'{3,4}','')",[tok,m1]);
  await q("update vendors set name='名前を変えた人' where id='V1'");
  const pl=(await one("select my_plan($1) r",[tok])).r.months.find(x=>x.month===m1);
  ok('休みの予定：業者の名前を変えたあとも、出した予定が読める', pl&&pl.days.join()==='3,4', pl);
  await q("select submit_plan($1,$2,'{3,4,5}','')",[tok,m1]);
  ok('休みの予定：出し直しても行は1つ（前の名前の行が残らない）', (await one("select count(*)::int n from days_off where vendor_id='V1' and month=$1",[m1])).n===1);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

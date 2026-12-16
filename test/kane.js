// 金額の計算をデータベース側の1か所に：画面の売上・原価・粗利・月次と、DB の case_money が1件ずつ同じ。発注金額のずれの点検（./reset.sh のあとに node kane.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  await q(`insert into cases(id,org,client,prop,kind,st,live,ord,sales,add_amt,plan,done,bill) values
    ('K1','hq','日本財託','見本マンション 101','工事一式','完工',true,'済',1000000,50000,'2026-11-20','2026-11-22','2026-11'),
    ('K2','hq','日本財託','見本コーポ 305','工事一式','施工中',true,'済',400000,0,'2026-12-25',null,''),
    ('K3','hq','日本財託','見本ハイツ 201','清掃のみ','受注',true,'未',0,0,null,null,''),
    ('K4','fc_b','','Bハイツ 1','清掃のみ','完工',true,'済',86000,null,'2026-12-10','2026-12-12','2026-12')`);
  await q(`insert into orders(id,no,case_id,who,kind,st) values ('KO1','AW-H9901','K1','長沼俊介','清掃','送付済'),('KO2','AW-H9902','K2','長沼俊介','清掃','送付済')`);
  await q(`insert into procs(id,org,case_id,kind,who,start_date,amt,order_id) values
    ('KP1','hq','K1','清掃','長沼俊介','2026-11-15',23500,'KO1'),('KP2','hq','K1','内装','長沼俊介','2026-11-16',600000,''),
    ('KP3','hq','K2','清掃','長沼俊介','2026-12-20',10010,'KO2'),('KP4','fc_b','K4','清掃','長沼俊介','2026-12-11',60000,'')`);
  await q(`insert into lines(id,case_id,no,name,qty,unit,sell,price,kind,order_id,cost_qty) values
    ('KL1','K1',1,'ルームクリーニング',1,'式',30000,20000,'清掃','KO1',null),('KL2','K1',2,'エアコン洗浄',2,'台',8000,5000,'清掃','KO1',0.5),
    ('KL3','K2',1,'巾木',1.5,'m',900,333,'清掃','KO2',null),('KL4','K2',2,'クロス',3,'㎡',1200,1001,'清掃','KO2',9.5),('KL5','K2',3,'未発注の行',1,'式',5000,4000,'清掃','',null)`);
  await q(`insert into reports(id,proc_id,case_id,who,extra,st) values ('KR1','KP1','K1','長沼俊介',1000,'承認')`);
  await q(`insert into mats(id,org,case_id,line_id,name,qty,unit,budget,price,bought_date) values
    ('KM1','hq','K1','KL1','洗剤',1.5,'個',300,333,'2026-11-10'),('KM2','hq','K1','KL1','まだ買っていない',2,'個',500,480,null),('KM3','hq','K2','','ネジ',0.5,'箱',5,5,'2026-12-01')`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1500,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  await p.addInitScript(()=>{ localStorage.setItem('aw-org','*'); });
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1800);
  const js=()=>p.evaluate(()=>DB.cases.map(c=>({id:c.id,sales:salesEx(c),cost:costOf(c.id),mat:matCost(c.id),gross:grossOf(c),m:String(planOf(c)||'').slice(0,7)})));
  const cmp=async()=>{ const a=await js(), d=await q('select * from case_money'); const D={}; d.forEach(r=>D[r.id]=r);
    const bad=a.filter(x=>{ const r=D[x.id]; return !r||+r.sales!==x.sales||+r.cost!==x.cost||+r.cost_mat!==x.mat||+r.gross!==x.gross||r.month_done!==x.m; });
    return {n:a.length,dn:d.length,bad:bad.map(x=>[x,D[x.id]&&{s:D[x.id].sales,c:D[x.id].cost,m:D[x.id].cost_mat,g:D[x.id].gross,mo:D[x.id].month_done}])}; };
  let r=await cmp();
  ok('画面と DB：全部の案件で 売上・原価・材料・粗利・計上の月 が同じ', r.n>=5&&r.n===r.dn&&!r.bad.length, r);
  const k1=(await q("select * from case_money where id='K1'"))[0];
  ok('K1：売上 1,050,000（追加受注こみ）・原価 624,000（発注 623,500＋注文済みの材料 500。まだ買っていない材料は入らない）・粗利 426,000', +k1.sales===1050000&&+k1.cost===624000&&+k1.cost_mat===500&&+k1.gross===426000, k1);
  const k2=(await q("select * from case_money where id='K2'"))[0];
  ok('K2：端数（0.5×5＝2.5 → 3）は画面と同じ丸め', +k2.cost_mat===3&&+k2.cost===10013, k2);
  // 月次の合計
  const pl=await p.evaluate(()=>{ const a={}; DB.cases.forEach(c=>{ const m=String(planOf(c)||'').slice(0,7); a[m]=a[m]||{s:0,c:0}; a[m].s+=salesEx(c); a[m].c+=costOf(c.id); }); return a; });
  const dm=await q("select month_done m,sum(sales) s,sum(cost) c from case_money group by 1");
  ok('月ごとの売上・原価の合計も同じ', dm.every(x=>pl[x.m]&&pl[x.m].s===+x.s&&pl[x.m].c===+x.c)&&dm.length===Object.keys(pl).length, dm);
  // 点検：発注金額のずれ
  let z=await q('select * from order_money_check');
  ok('点検：発注の明細の合計（＋承認済みの追加金額）と工程の発注金額が合っていれば0行', z.length===0, z);
  // 画面で明細の原価を直す → 工程の発注金額 → DB の原価（全チームは見るだけなので、本部を見て直す）
  await p.evaluate(()=>{ localStorage.setItem('aw-org','hq'); }); await p.addInitScript(()=>{ localStorage.setItem('aw-org','hq'); }); await p.reload(); await p.waitForTimeout(1800);
  await p.evaluate(()=>{ const l=DB.lines.find(x=>x.id==='KL1'); l.price=25000; syncOrderAmt('KO1'); save(); }); await p.waitForTimeout(1500);
  r=await cmp(); z=await q('select * from order_money_check');
  const k1b=(await q("select * from case_money where id='K1'"))[0];
  ok('画面で発注済みの明細の原価を直すと、DB の原価も同じ数字になる（629,000）・点検は0行のまま', !r.bad.length&&+k1b.cost===629000&&z.length===0, [r.bad,k1b.cost,z]);
  await q("update procs set amt=amt+7 where id='KP3'");
  z=await q('select * from order_money_check');
  ok('ずれた行があれば、点検に出る（工程・入っている額・計算した額）', z.length===1&&z[0].proc_id==='KP3'&&+z[0].amt===10017&&+z[0].calc===10010, z);
  // 画面はデータベースの数字を出す（自分では計算しない）
  ok('画面は DB の計算（case_money）を読み込んでいる', await p.evaluate(()=>!!MONEY&&!!MONEY.K1&&MONEY.K1.c===629000));
  const seen=await p.evaluate(async()=>{ const l=DB.lines.find(x=>x.id==='KL1'); l.price=26000; syncOrderAmt('KO1'); save(); const now=costOf('K1'); await new Promise(r=>setTimeout(r,1800)); return [now,costOf('K1')]; });
  ok('直した直後は前の数字のまま、保存されると DB の数字（630,000）に変わる', seen[0]===629000&&seen[1]===630000, seen);
  await q("update cases set add_amt=70000 where id='K1'");
  const s2=await p.evaluate(async()=>{ await moneyLoad(); const c=DB.cases.find(x=>x.id==='K1'); return [salesEx(c),grossOf(c),c.add]; });
  ok('DB の数字が変われば、画面の売上・粗利はそれに従う（画面の手元の値では計算しない）', s2[0]===1070000&&s2[1]===440000&&+s2[2]===50000, s2);
  await q("update cases set add_amt=50000 where id='K1'");
  const s3=await p.evaluate(()=>{ const c={id:'KNEW',sales:1000,add:200}; DB.procs.push({id:'KPX',case:'KNEW',amt:300}); const r=[salesEx(c),costOf('KNEW')]; DB.procs.pop(); return r; });
  ok('まだ保存していない新しい案件だけ、同じ決まりで画面が計算する', s3[0]===1200&&s3[1]===300, s3);
  // 行ごとの決まり：Bチームの人には自分のチームの金額だけ
  await q("insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000b1','kb@example.com') on conflict do nothing");
  await q("insert into profiles(id,email,name,org,role) values ('00000000-0000-0000-0000-0000000000b1','kb@example.com','B','fc_b','staff') on conflict (id) do update set org='fc_b',role='staff'");
  let rls=null; await q('begin'); try{ await q("grant select on all tables in schema public to authenticated"); await q("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',true)"); await q('set local role authenticated'); rls=await q('select id from case_money order by 1'); }catch(e){ rls=String(e.message); }
  await q('rollback');
  ok('チームの人が見ると、自分のチームの案件の金額だけ', Array.isArray(rls)&&rls.length===1&&rls[0].id==='K4', rls);
  ok('画面のエラーなし', !errs.length, errs);
  console.log(`\n${res.filter(x=>x).length}/${res.length} OK`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(x=>x)?0:1);
})();

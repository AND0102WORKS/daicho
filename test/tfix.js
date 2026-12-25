// チームをまたぐ動きの直し：締めたあとの完工・直しが精算から抜けない／二重にならない・チームが払う業者の請求書・所属が分かれない・
// 本部の所属の人の見える範囲・案件1件を移す・チームどうしの発注（消せない・金額の変更・追加・受けられない・印を守る）・チームの人の支払・
// 単価表を直しても保存が止まらない・全チームは見るだけ（./reset.sh のあとに node tfix.js。人ごとの権限で動かす）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  const U={hq:'00000000-0000-0000-0000-0000000000aa',b:'00000000-0000-0000-0000-0000000000bb',c:'00000000-0000-0000-0000-0000000000cc',v:'00000000-0000-0000-0000-0000000000dd',s:'00000000-0000-0000-0000-0000000000ee'};
  // 権限（Supabase では最初から付いている分）
  await q("grant usage on schema public,auth to authenticated");
  const no=['client_files','vendor_push','app_secrets','counters','vendor_names','client_names','team_settles','team_settle_marks','audit'];
  for(const t of (await q("select tablename t from pg_tables where schemaname='public'")).map(x=>x.t)) if(!no.includes(t))await q(`grant select,insert,update,delete on "${t}" to authenticated`);
  await q("grant select on case_money to authenticated; grant usage on all sequences in schema public to authenticated");
  const add=async(k,name,org,role)=>{ await q("insert into auth.users(id,email) values ($1,$2) on conflict do nothing",[U[k],k+'@example.com']);
    await q("insert into profiles(id,email,name,org,role,fin) values ($1,$2,$3,$4,$5,true) on conflict (id) do update set org=excluded.org,role=excluded.role,name=excluded.name,fin=true",[U[k],k+'@example.com',name,org,role]); };
  await add('b','B太郎','fc_b','staff'); await add('c','C花子','fc_c','staff'); await add('v','本部の閲覧','hq','viewer'); await add('s','本部のスタッフ','hq','staff');
  await q("update orgs set rate=10 where id in ('fc_b','fc_c','fc_d'); update orgs set rate=0 where id='fc_a'");
  const M=(await one("select to_char(current_date - interval '1 month','YYYY-MM') m")).m, N=(await one("select to_char(current_date,'YYYY-MM') m")).m, D=n=>`${M}-${String(n).padStart(2,'0')}`;
  const today=(await one("select to_char(current_date,'YYYY-MM-DD') d")).d;
  await q("insert into vendors(id,name,type,def_kind,active,pay_by,teams) values ('VT1','みほん内装','外注','内装',true,'','fc_b,fc_c'),('VT3','C専属の職人','外注','内装',true,'fc_c','fc_c') on conflict do nothing").catch(async()=>{
    await q("insert into vendors(id,name,type,def_kind,active,pay_by) values ('VT1','みほん内装','外注','内装',true,''),('VT3','C専属の職人','外注','内装',true,'fc_c') on conflict do nothing"); });
  await q("insert into clients(id,org,name) values ('KC1','fc_c','みほん管理'),('KB1','fc_b','B管理')");
  const as=async(k,sql,ps,keep)=>{ await q('begin'); try{ await q("select set_config('request.jwt.claim.sub',$1,true)",[U[k]]); await q('set local role authenticated'); const r=await q(sql,ps); await q(keep?'commit':'rollback'); return r; }catch(e){ await q('rollback'); return {err:e.message}; } };
  const adm=(sql,ps)=>as('hq',sql,ps,true);   // 本部の管理者として（残す）
  const settle=async(org,m)=>{ const r=await adm("select team_settle($1,$2) j",[org,m]); return r.err?r:r[0].j; };

  // ================= 精算：締めたあと =================
  await q("insert into cases(id,org,client,prop,kind,st,live,sales,done) values ('X1','fc_c','みほん管理','みほんハイツ 101','工事一式','完工',true,100000,$1)",[D(8)]);
  let d=await settle('fc_c',M); ok('締める前：先月の精算書に 100,000', +d.s1===100000, d);
  let r=await adm("select team_settle_close('fc_c',$1) j",[M]); ok('先月を締める', !r.err, r);
  await q("insert into cases(id,org,client,prop,kind,st,live,sales,done) values ('X2','fc_c','みほん管理','あとから完工 202','工事一式','完工',true,50000,$1)",[D(20)]);
  d=await settle('fc_c',N); ok('締めたあとに、先月の日付で完工にした案件は、今月の精算書に入る（どの月からも抜けない）', +d.s1===50000&&d.own.some(x=>x.late), d);
  let v=await adm("select team_settle_view('fc_c',$1) j",[M]); ok('締めた先月の精算書は、締めたときのまま', !v.err&&+(v[0].j.data||v[0].j).s1===100000, v);
  await q("update cases set done=$1 where id='X1'",[today]);
  d=await settle('fc_c',N); ok('締めた月に数えた案件の完了日を今月に直しても、今月にもう一度は入らない', +d.s1===50000, d);
  await q("update cases set sales=120000 where id='X1'");
  d=await settle('fc_c',N); ok('締めた月に数えた案件の金額を直すと、差額（+20,000）だけが今月に入る', +d.s1===70000&&d.own.some(x=>x.adj), d);
  r=await adm("select team_settle_close('fc_c',$1) j",[N]); ok('今月も締められる', !r.err, r);
  r=await adm("select team_settle_close('fc_c',$1,true) j",[M]); ok('あとの月を締めてあると、前の月の締めは取り消せない', !!r.err, r);
  r=await adm("select team_settle_close('fc_c',$1,true) j",[N]); ok('今月の締めは取り消せる', !r.err, r);
  r=await adm("select team_settle_close('fc_c',$1,true) j",[M]); ok('今月を取り消したあとなら、先月も取り消せる', !r.err, r);
  d=await settle('fc_c',M); ok('取り消すと、先月の精算書は今の数字で計算し直す（X2 の 50,000。X1 は完了日が今月）', +d.s1===50000, d);

  // ================= チームが払う業者の請求書 =================
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt) values ('PT3','fc_c','X2','内装','C専属の職人',$1,30000),('PT1','fc_c','X2','内装','みほん内装',$1,40000)",[D(18)]);
  await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,st) values ('RT3','fc_c','PT3','X2','C専属の職人',$1,30000,'承認'),('RT1','fc_c','PT1','X2','みほん内装',$1,40000,'承認')",[D(19)]);
  await q("insert into invoices(id,org,who,month,kind,st,total) values ('IT3','hq','C専属の職人',$1,'請求書','請求済',33000),('IT1','hq','みほん内装',$1,'請求書','請求済',44000)",[M]);
  await q("update reports set invoice_id='IT3' where id='RT3'; update reports set invoice_id='IT1' where id='RT1'");
  r=await q("select id,org from invoices where id in ('IT1','IT3') order by id"); ok('チームが払う業者の請求書は、そのチームの分になる（本部が払う業者の分は本部のまま）', r[0].org==='hq'&&r[1].org==='fc_c', r);
  r=await as('c',"select id from invoices order by id"); ok('C の人：自分のチームが払う請求書だけ読める', Array.isArray(r)&&r.map(x=>x.id).join()==='IT3', r);
  r=await as('c',"select team_pay_state('fc_c') j"); ok('C の人：本部あての請求書は読めないが、請求済みかどうかは分かる', !r.err&&r[0].j.RT1&&r[0].j.RT1.st==='請求済', r);
  r=await as('b',"select team_pay_state('fc_c') j"); ok('B の人には、C の支払の状態は返らない', !!r.err||!r[0].j||!Object.keys(r[0].j).length, r);

  // ================= 所属が分かれない・見える範囲・1件を移す =================
  await as('c',"update cases set org='fc_b', memo='古い画面から' where id='X2'",null,true);
  r=await one("select org,memo from cases where id='X2'"); ok('チームの人の保存では、案件の所属は変わらない（ほかの中身は入る）', r.org==='fc_c'&&r.memo==='古い画面から', r);
  r=await as('v',"select id from cases where id in ('X1','X2')"); ok('本部の所属の「閲覧だけ」の人：チームの案件が見える', Array.isArray(r)&&r.length===2, r);
  r=await as('v',"update cases set memo='x' where id='X1' returning id"); ok('閲覧だけの人は、書けない', Array.isArray(r)?r.length===0:!!r.err, r);
  r=await as('s',"update cases set memo='本部のスタッフ' where id='X1' returning id"); ok('本部の所属のスタッフ：チームの案件を読み書きできる', Array.isArray(r)&&r.length===1, r);
  r=await as('b',"select id from cases where id in ('X1','X2')"); ok('B の人には、C の案件は見えない', Array.isArray(r)&&r.length===0, r);
  await q("insert into cases(id,org,client,prop,kind,st,live,sales) values ('X3','hq','みほん管理','まちがえて本部 303','工事一式','受注',true,70000)");
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt) values ('PX3','hq','X3','内装','みほん内装',$1,10000)",[today]);
  r=await as('c',"select move_case_org('X3','fc_c',false) j"); ok('チームの人は、案件を移せない', !!r.err, r);
  r=await adm("select move_case_org('X3','fc_c',true) j"); ok('管理者：移す前に、何件動くか確かめられる（まだ動かない）', !r.err&&+r[0].j.rows>=1&&(await one("select org from cases where id='X3'")).org==='hq', r);
  r=await adm("select move_case_org('X3','fc_c',false) j"); const mv=await one("select (select org from cases where id='X3') c,(select org from procs where id='PX3') p");
  ok('管理者：案件1件を、工程ごと別のチームへ移せる', !r.err&&mv.c==='fc_c'&&mv.p==='fc_c', [r,mv]);

  // ================= チームどうしの発注 =================
  await q("insert into cases(id,org,client,prop,kind,st,live,sales) values ('B1','fc_b','B管理','Bハイツ 203','工事一式','受注',true,200000)");
  await q("insert into orders(id,org,no,case_id,who,kind,st,to_org) values ('OB1','fc_b','AW-H9001','B1','Cチーム','内装','送付済','fc_c')");
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt,order_id) values ('PB1','fc_b','B1','内装','Cチーム',$1,86000,'OB1')",[today]);
  r=await as('b',"select team_order_send('OB1') id",null,true); const RC=r.err?'':r[0].id; ok('B が C に頼む → C の台帳に案件ができる', !!RC&&(await one("select sales from cases where id=$1",[RC])).sales==86000, r);
  r=await as('c',"delete from cases where id=$1 returning id",[RC]); ok('受けた側は、頼まれた案件を消せない', !!r.err, r);
  r=await as('b',"delete from orders where id='OB1' returning id"); ok('頼んだ側は、頼んだ発注を消せない（取り消しは印で残す）', !!r.err, r);
  r=await as('b',"delete from cases where id='B1' returning id"); ok('頼んだ側は、頼んである案件を消せない', !!r.err, r);
  await as('c',"update cases set sales=1, from_order='', from_org='' where id=$1",[RC],true);
  r=await one("select sales,from_order,from_org from cases where id=$1",[RC]); ok('受けた側は、頼まれた印と発注額を書き換えられない', +r.sales===86000&&r.from_order==='OB1'&&r.from_org==='fc_b', r);
  await as('c',"insert into cases(id,org,client,prop,from_order,from_org,sales) values ('XF','fc_c','にせ','にせの頼まれ','OB1','fc_b',999)",null,true);
  r=await one("select from_order from cases where id='XF'"); ok('頼まれた印を付けた案件を、自分で作ることはできない', !r||!r.from_order, r);
  // 金額の変更
  await as('b',"update procs set amt=90000 where id='PB1'",null,true);
  const link=async k=>{ const x=await as(k,"select team_links($1) j",[k==='b'?'fc_b':'fc_c']); return x.err?x:(x[0].j||[]).find(y=>y.order==='OB1'); };
  let L=await link('c'); ok('頼んだ側が金額を変えると、受けた側に「前 → 今」が出る', L&&+L.amt===86000&&+L.now===90000, L);
  await q("update cases set st='完工', done=$1 where id=$2",[today,RC]);
  d=await settle('fc_c',N); ok('受けた側が確かめるまで、精算は前の金額（86,000）', +d.s3===86000, d);
  r=await as('b',"select team_order_agree('OB1')"); ok('金額の変更を確かめられるのは、受けた側だけ', !!r.err, r);
  r=await as('c',"select team_order_agree('OB1')",null,true); d=await settle('fc_c',N); const e=await settle('fc_b',N);
  ok('受けた側が確かめると、両方の精算と受けた側の売上が 90,000 になる', !r.err&&+d.s3===90000&&+e.s4===90000&&+(await one("select sales from cases where id=$1",[RC])).sales===90000, [r,d.s3,e.s4]);
  // 追加
  await as('c',"update cases set add_amt=15000 where id=$1",[RC],true);
  L=await link('b'); ok('受けた側が追加受注を入れると、頼んだ側に申請として出る', L&&+L.add_req===15000&&+L.add===0, L);
  d=await settle('fc_c',N); ok('認められるまで、追加は精算に入らない', +d.s3===90000, d);
  r=await as('c',"select team_order_add_ok('OB1')"); ok('追加を認められるのは、頼んだ側だけ', !!r.err, r);
  r=await as('b',"select team_order_add_ok('OB1')",null,true); d=await settle('fc_c',N);
  const cm=await one("select cost from case_money where id='B1'");
  ok('頼んだ側が認めると、精算（105,000）と頼んだ側の案件の原価に入る', !r.err&&+d.s3===105000&&+cm.cost===105000, [r,d.s3,cm]);
  // 受けられない・取り消し
  await q("insert into orders(id,org,no,case_id,who,kind,st,to_org) values ('OB2','fc_b','AW-H9002','B1','Cチーム','清掃','送付済','fc_c')");
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt,order_id) values ('PB2','fc_b','B1','清掃','Cチーム',$1,20000,'OB2')",[today]);
  r=await as('b',"select team_order_send('OB2') id",null,true); const RC2=r.err?'':r[0].id;
  r=await as('c',"select team_order_decline('OB2','人手が足りない',true)",null,true); L=(await as('b',"select team_links('fc_b') j"))[0].j.find(y=>y.order==='OB2');
  ok('受けた側の「受けられない」が、頼んだ側に理由つきで出る', !r.err&&L&&L.decl&&L.decl.note==='人手が足りない', [r,L]);
  await as('b',"update orders set st='取り消し' where id='OB2'",null,true);
  L=(await as('c',"select team_links('fc_c') j"))[0].j.find(y=>y.order==='OB2'); ok('頼んだ側が取り消すと、受けた側に「取り消し」が出る', L&&L.st==='取り消し', L);
  await q("update cases set st='完工', done=$1 where id=$2",[today,RC2]); d=await settle('fc_c',N); ok('取り消した発注は、受けた側が完工にしても精算に入らない', +d.s3===105000, d);
  r=await as('c',"delete from cases where id=$1 returning id",[RC2]); ok('取り消されたあとは、受けた側が案件を消せる', Array.isArray(r)&&r.length===1, r);

  // ================= 画面（人ごとの権限で） =================
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname,env:Object.assign({},process.env,{FAKESB_RLS:'1'})}); await new Promise(r=>setTimeout(r,900));
  const br=await chromium.launch({args:['--no-proxy-server']});
  const ME={hq:{id:U.hq,role:'hq',org:'hq',name:'本部花子',fin:true},b:{id:U.b,role:'staff',org:'fc_b',name:'B太郎',fin:true},c:{id:U.c,role:'staff',org:'fc_c',name:'C花子',fin:true},v:{id:U.v,role:'viewer',org:'hq',name:'本部の閲覧',fin:true}};
  const open=async(k,org)=>{ const cx=await br.newContext({viewport:{width:1500,height:1000}}); const p=await cx.newPage(); await p.addInitScript(([m,o])=>{ window.__FAKEME=m; if(o)localStorage.setItem('aw-org',o); },[ME[k],org||'']);
    p.errs=[]; p.on('pageerror',e=>p.errs.push(e.message)); p.on('dialog',x=>x.accept()); await p.goto('http://localhost:8787/'); await p.waitForTimeout(1900);
    p.w=t=>p.waitForTimeout(t||500); p.T=s=>p.textContent(s||'#main').then(t=>t.replace(/\s+/g,' ')); return p; };
  const errs=[];
  // 単価表：本部の行は見るだけ。無理に直しても、ほかの保存は止まらない
  await q("insert into procs(id,org,case_id,kind,who,start_date,amt) values ('PB9','fc_b','B1','内装','みほん内装',$1,30000)",[today]);
  await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,st) values ('RB9','fc_b','PB9','B1','みほん内装',$1,30000,'報告済')",[today]);
  let p=await open('b');
  await p.evaluate(()=>{ tab='master'; mTab='単価'; render(); }); await p.w();
  ok('B の人：本部の単価の行は「本部の単価」と出て、消すボタンが無い', (await p.$$('#main tr.prro')).length>=1&&(await p.T()).includes('本部の単価')&&!(await p.$('#main tr.prro [data-delpr]')));
  const before=(await one("select price from prices order by id limit 1")).price;
  await p.evaluate(()=>{ DB.prices[0].price=(+DB.prices[0].price||0)+7; DB.cases.find(x=>x.id==='B1').memo='単価のあとでも保存される'; save(); }); await p.w(2200);
  r=await one("select (select price from prices order by id limit 1) pr,(select memo from cases where id='B1') memo");
  ok('本部の単価を無理に直しても DB は変わらず、同じときに直した案件は保存される（保存が止まらない）', +r.pr===+before&&r.memo==='単価のあとでも保存される', r);
  ok('断られた単価は、画面でも元に戻る', +(await p.evaluate(()=>DB.prices[0].price))===+before);
  await p.evaluate(()=>approveReport('RB9')); await p.w(1800);
  ok('そのあとの承認も保存される', (await one("select st from reports where id='RB9'")).st==='承認');
  // 頼んだ側（B）の案件：受けた側の追加が認めた額で出る
  await p.evaluate(()=>{ openCasePage('B1','見積・発注'); }); await p.w(900);
  let t=await p.T('body'); ok('頼んだ側の「この案件の発注」に、認めた追加（＋追加 ¥15,000）が出る', t.includes('＋追加 ¥15,000'), t.slice(t.indexOf('この案件の発注'),t.indexOf('この案件の発注')+300));
  errs.push(...p.errs); await p.context().close();
  // 受けた側（C）：頼まれた案件の見出し
  await q("update procs set amt=95000 where id='PB1'");
  p=await open('c'); await p.evaluate(id=>{ openCasePage(id,'概要'); },RC); await p.w(900); t=await p.T('body');
  ok('受けた側の案件の上に「発注額を変えました 90,000 → 95,000」と、確かめるボタンが出る', t.includes('発注額を変えました')&&t.includes('90,000')&&t.includes('95,000')&&!!(await p.$('[data-tlagree]')), t.slice(0,300));
  await p.click('[data-tlagree]'); await p.w(1800);
  ok('押すと、決めた金額が 95,000 になる', +(await one("select team_amt from orders where id='OB1'")).team_amt===95000&&!(await p.$('[data-tlagree]')));
  // C の人の支払：本部あての請求書は状態だけ
  await p.evaluate(()=>{ tab='pay'; render(); }); await p.w(700); t=await p.T();
  ok('チームの人の支払：「支払は本部がまとめて行う」の案内が出て、支払明細書を作るボタンは出ない', t.includes('本部がまとめて')&&!(await p.$('#main [data-mkstmt]')), t.slice(0,200));
  errs.push(...p.errs); await p.context().close();
  // 本部の人：全チームは見るだけ
  p=await open('hq','*'); await p.w(600);
  await p.evaluate(()=>{ const c=DB.cases.find(x=>x.id==='X1'); c.memo='全チームで直した'; save(); }); await p.w(2500);
  ok('全チームで直しても保存されず、画面も元に戻る', (await one("select memo from cases where id='X1'")).memo!=='全チームで直した'&&(await p.evaluate(()=>DB.cases.find(x=>x.id==='X1').memo))!=='全チームで直した');
  errs.push(...p.errs); await p.context().close();
  // 本部の所属の「閲覧だけ」の人：切り替えが出る
  p=await open('v','fc_c'); t=await p.T('#orgsw'); ok('本部の所属の閲覧だけの人にも、チームの切り替えが出て、C の案件が見える', t.includes('Cチーム')&&(await p.evaluate(()=>DB.cases.some(x=>x.id==='X1'))), t);
  errs.push(...p.errs); await p.context().close();
  // 管理者：案件の引き出しに「チームを移す」
  p=await open('hq','fc_c'); await p.evaluate(()=>{ selCase='X3'; render(); }); await p.w(700);
  ok('管理者：案件の引き出しに「チームを移す…」が出る', !!(await p.$('#mvCase')));
  errs.push(...p.errs); await p.context().close();
  ok('画面のエラーなし', errs.length===0, errs);

  await br.close(); srv.kill(); await c.end();
  console.log(`\n${res.filter(Boolean).length}/${res.length} OK`); process.exit(res.every(Boolean)?0:1);
})().catch(e=>{ console.error(e); process.exit(1); });

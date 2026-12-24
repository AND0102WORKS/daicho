// 請求書を「支払に使う口座」ごとに分ける：設定のチームに口座の名前 → 業者は1回押すだけで、口座ごとに請求書が分かれる（請求書1枚＝口座1つ＝振込1回）
// 支払の画面に払う口座とチーム別の内訳・振込の一覧は口座ごと・会社が出す支払明細書も口座ごと（./reset.sh のあとに node kouza.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='c0ffee11c0ffee22c0ffee33';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  const CC='00000000-0000-0000-0000-0000000000cc';
  await q("insert into auth.users(id,email) values ($1,'c@example.com') on conflict do nothing",[CC]);
  await q("insert into profiles(id,email,name,org,role) values ($1,'c@example.com','C花子','fc_c','staff') on conflict (id) do update set org=excluded.org,role='staff'",[CC]);
  await q("insert into vendors(id,name,type,def_kind,active,token,close_day,taxable,inv) values ('VK1','みほん内装','外注','内装',true,$1,31,true,'T1234567890123'),('VK2','みほんクリーン','外注','清掃',true,'',31,true,'')",[VT]);
  const mk=async(k,org,who,prop,done,base)=>{ await q("insert into cases(id,org,client,prop,kind,st,live,sales) values ($1,$2,'みほん管理',$3,'工事一式','受注',true,90000)",['K'+k,org,prop]);
    await q("insert into procs(id,org,case_id,kind,who,start_date,amt,prog) values ($1,$2,$3,'内装',$4,$5,$6,'完了')",['PK'+k,org,'K'+k,who,done,base]);
    await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,extra,st) values ($1,$2,$3,$4,$5,$6,$7,0,'承認')",['RK'+k,org,'PK'+k,'K'+k,who,done,base]); };
  await mk('A','fc_a','みほん内装','みほんハイツ 101','2026-11-10',30000);
  await mk('B','fc_b','みほん内装','さくらコーポ 305','2026-11-14',20000);
  await mk('C','fc_c','みほん内装','みどりマンション 502','2026-11-21',15555);
  await mk('D','fc_a','みほんクリーン','みほんハイツ 102','2026-11-12',8000);
  await mk('E','fc_d','みほんクリーン','あおばコーポ 201','2026-11-18',12000);
  const as=async(uid,sql,ps)=>{ await q('begin'); try{ await q("grant select,insert,update,delete on all tables in schema public to authenticated"); await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]); await q('set local role authenticated'); const r=await q(sql,ps); await q('rollback'); return r; }catch(e){ await q('rollback'); return {err:e.message}; } };

  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const p=await b.newPage({viewport:{width:1500,height:1000},deviceScaleFactor:2}); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const w=t=>p.waitForTimeout(t||450), T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await p.goto('http://localhost:8787/'); await w(2000);

  // 1) 設定 → チーム：「支払に使う口座」を入れる
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="チーム"]'); await w();
  let t=await T('#main'); ok('設定のチームに「支払に使う口座」の列と説明がある', t.includes('支払に使う口座')&&t.includes('請求書1枚＝口座1つ＝振込1回'), t.slice(0,300));
  for(const [o,a] of [['hq','本部の口座'],['fc_a','本部の口座'],['fc_b','FC用の口座'],['fc_c','FC用の口座'],['fc_d','FC用の口座']]){
    await p.fill(`tr[data-org="${o}"] [data-of="pay_acct"]`,a); await p.press(`tr[data-org="${o}"] [data-of="pay_acct"]`,'Tab'); await w(900); }
  let r=await q("select id,pay_acct from orgs order by id"); ok('口座の名前が保存される（A＝本部の口座、B・C・D＝FC用の口座）', r.map(x=>x.id+':'+x.pay_acct).join()==='fc_a:本部の口座,fc_b:FC用の口座,fc_c:FC用の口座,fc_d:FC用の口座,hq:本部の口座', r);
  ok('前に入れた名前が候補に出る', (await p.$$eval('#acctList option',a=>a.map(x=>x.value))).join()==='FC用の口座,本部の口座'||(await p.$$eval('#acctList option',a=>a.length))===2);
  await p.screenshot({path:__dirname+'/kouza1.png'});

  // 2) 業者ページ：1回押すだけで、口座ごとに2枚に分かれる
  const ctx=await b.newContext({viewport:{width:390,height:800},deviceScaleFactor:2,timezoneId:'Asia/Tokyo',locale:'ja-JP'});
  const v=await ctx.newPage(); const alerts=[]; await v.clock.setFixedTime(new Date('2026-12-04T10:00:00+09:00')); v.on('pageerror',e=>errs.push('me:'+e.message)); v.on('dialog',d=>{ alerts.push(d.message()); d.accept(); });
  await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1800); await v.click('.bnav [data-m="bill"]'); await v.waitForTimeout(1000);
  const VTx=s=>v.textContent(s).then(t=>t.replace(/\s+/g,' '));
  ok('業者ページ：3件にチェック。ボタンに「3件で請求書を作る（2枚）」', (await VTx('#bctaGo')).includes('3件で請求書を作る（2枚）'), await VTx('#bctaGo'));
  ok('下の帯の税は、請求書ごとに計算して足す（33,000＋39,111＝72,111）', (await VTx('#bctaT')).includes('72,111'), await VTx('#bctaT'));
  await v.click('#bctaGo'); await v.waitForTimeout(500);
  t=await VTx('#prem'); ok('確かめの窓：「請求書は2枚に分かれます」と件数（口座の名前は業者には出さない）', t.includes('2枚')&&t.includes('2件・1件')&&!t.includes('FC用の口座')&&t.includes('押すのは1回だけ'), t.slice(0,200));
  ok('確かめの窓に、請求書が2枚並ぶ', (await v.$$eval('#preBody .predoc',a=>a.length))===2);
  await v.screenshot({path:__dirname+'/kouza2.png'});
  await v.click('#preGo'); await v.waitForTimeout(2200);
  r=await q("select acct,subtotal,tax,total,kind,month,jsonb_array_length(items) n from invoices where who='みほん内装' order by acct");
  ok('請求書が2枚できる：FC用の口座＝35,555＋税3,556、本部の口座＝30,000＋税3,000', r.length===2&&r[0].acct==='FC用の口座'&&r[0].subtotal===35555&&r[0].tax===3556&&r[0].total===39111&&r[0].n===2&&r[1].acct==='本部の口座'&&r[1].total===33000&&r[1].n===1&&r.every(x=>x.kind==='請求書'&&x.month==='2026-11'), r);
  r=await q("select r.id, i.acct from reports r join invoices i on i.id=r.invoice_id where r.who='みほん内装' order by r.id");
  ok('物件は、それぞれの口座の請求書に載る（A→本部、B・C→FC用）', r.map(x=>x.acct).join()==='本部の口座,FC用の口座,FC用の口座', r);
  ok('出したあと「2枚に分けて出しました」と知らせ、履歴に2枚とも出る', alerts.some(a=>a.includes('2枚に分けて'))&&(await v.$$eval('.binv',a=>a.length))===2&&(await VTx('#blist')).match(/No\. \d{4}-0[12]/g).length===2&&!(await VTx('#blist')).includes('FC用の口座'), alerts);
  await v.screenshot({path:__dirname+'/kouza3.png'});

  // 3) 台帳：支払の画面に払う口座とチーム別の内訳。振込の一覧は口座ごと
  await p.reload(); await w(2200); await p.click('#tabs [data-t="pay"]'); await w(); await p.selectOption('#payMon','2026-11'); await w();
  t=await T('#main'); ok('支払の画面：請求書ごとに払う口座と、チーム別の内訳（Bチーム 20,000・Cチーム 15,555）', t.includes('FC用の口座から')&&t.includes('本部の口座から')&&/Bチーム\s*¥?20,000・Cチーム\s*¥?15,555/.test(t), t.slice(-700));
  await p.screenshot({path:__dirname+'/kouza4.png'});
  await p.evaluate(()=>{ ME.fin=true; render(); }); await w();
  await p.click('#pBank'); await w(); t=await T('.ask');
  ok('振込の一覧：口座ごとの段と小計（FC用の口座 39,111／本部の口座 33,000）', (await p.$$eval('.ask [data-pbacct]',a=>a.map(x=>x.dataset.pbacct))).join()==='FC用の口座,本部の口座'&&t.includes('FC用の口座 から払う')&&t.includes('39,111')&&t.includes('33,000')&&t.includes('72,111'), t.slice(0,300));
  await p.screenshot({path:__dirname+'/kouza5.png'});
  await p.click('#askNo'); await w();

  // 4) 会社が出す支払明細書：全チームの分をまとめ、口座ごとに1枚
  await p.click('#orgBtn'); await w(250); await p.click('[data-orgsw="fc_a"]'); await w(2200);
  await p.click('#tabs [data-t="pay"]'); await w(); await p.selectOption('#payMon','2026-11'); await w();
  await p.click('[data-mkstmt="みほんクリーン"]'); await w(2500);
  r=await q("select acct,total,kind,items from invoices where who='みほんクリーン' order by acct");
  ok('支払明細書が口座ごとに2枚（FC用の口座＝D の 12,000＋税、本部の口座＝A の 8,000＋税）', r.length===2&&r[0].acct==='FC用の口座'&&r[0].total===13200&&r[0].items[0].org==='fc_d'&&r[1].acct==='本部の口座'&&r[1].total===8800&&r.every(x=>x.kind==='支払明細書'), r);
  ok('載せた完了報告は、もう一度は載らない', (await one("select count(*)::int n from reports where who='みほんクリーン' and invoice_id=''")).n===0);
  t=await T('#main'); ok('画面に支払明細書が出る（作り直しのボタンは消える）', t.includes('支払明細書')&&!(await p.$('[data-mkstmt="みほんクリーン"]')), t.slice(0,200));
  r=await as(CC,"select make_statement('みほんクリーン','2026-11') n"); ok('チームの人は、支払明細書を作れない', !!r.err, r);

  // 5) 口座を入れていない会社：今までどおり1枚
  await q("update orgs set pay_acct=''"); await q("update reports set invoice_id='' where who='みほん内装'"); await q("delete from invoices where who='みほん内装'");
  await v.reload(); await v.waitForTimeout(1800); await v.click('.bnav [data-m="bill"]'); await v.waitForTimeout(1000);
  ok('口座を入れていなければ「（2枚）」は出ない', (await VTx('#bctaGo')).trim()==='3件で請求書を作る', await VTx('#bctaGo'));
  await v.click('#bctaGo'); await v.waitForTimeout(400); await v.click('#preGo'); await v.waitForTimeout(2000);
  r=await q("select acct,subtotal,total from invoices where who='みほん内装'"); ok('請求書は1枚（65,555＋税）', r.length===1&&r[0].acct===''&&r[0].subtotal===65555&&r[0].total===72111, r);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'NG あり '+res.filter(x=>!x).length+'/'+res.length);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(Boolean)?0:1);
})();

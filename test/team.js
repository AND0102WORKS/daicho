// チームどうしの発注：発注の窓の「ほかのチームに頼む」→ 頼んだチームの台帳に案件が1件できる（顧客の名前・販売価格は写さない）。
// 頼んだ側はふつうの発注で原価に入る・支払の一覧には出ない。受けたチームが完工にすると、頼んだ側の発注が「完了」になる
// （./reset.sh のあとに node team.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  const BB='00000000-0000-0000-0000-0000000000bb';
  await q("insert into auth.users(id,email) values ($1,'b@example.com') on conflict do nothing",[BB]);
  await q("insert into profiles(id,email,name,org,role) values ($1,'b@example.com','B太郎','fc_b','staff') on conflict (id) do update set org='fc_b',role='staff'",[BB]);
  await q("insert into cases(id,client,prop,kind,st,live,sales,addr,key_info,kisan) values ('CT1','日本財託','みほんハイツ 203','工事一式','受注',true,150000,'東京都見本区1-2-3','キーボックス 1234',current_date+3)");
  await q(`insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LT1','CT1',1,'クロス張替え（壁）','洋室',42,'m2',1500,1000,'内装'),('LT2','CT1',2,'クッションフロア張替え','',12,'m2',4000,3000,'内装'),
    ('LT3','CT1',3,'巾木交換','',18,'m',800,500,'内装'),('LT4','CT1',4,'ルームクリーニング','',1,'式',30000,22000,'清掃')`);
  const as=async(uid,sql,ps)=>{ await q('begin'); try{ await q("grant select,insert,update,delete on all tables in schema public to authenticated"); await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]); await q('set local role authenticated'); const r=await q(sql,ps); await q('rollback'); return r; }catch(e){ await q('rollback'); return {err:e.message}; } };

  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const mk=async me=>{ const p=await b.newPage({viewport:{width:1500,height:1000},deviceScaleFactor:2}); if(me)await p.addInitScript(m=>{ window.__FAKEME=m; },me); p.errs=[]; p.on('pageerror',e=>p.errs.push(e.message)); p.on('dialog',x=>x.accept()); return p; };
  const p=await mk(null); const w=t=>p.waitForTimeout(t||450); const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await p.goto('http://localhost:8787/'); await w(2000);
  await p.evaluate(()=>{ tab='order'; oCase='CT1'; oView='make'; oMode='発注'; render(); }); await w();
  for(const l of ['LT1','LT2','LT3']){ await p.check(`tr[data-l="${l}"] .lchk`); await w(200); }
  await p.click('#mkOrder'); await w();
  ok('発注の窓の上に「業者に発注／ほかのチームに頼む」', !!(await p.$('#oqTeam'))&&(await T('.ask .dlg')).includes('業者に発注'));
  await p.click('#oqTeam'); await w();
  let t=await T('.ask .dlg');
  ok('頼むチームに、自分のチーム以外が並ぶ', ['Aチーム','Bチーム','Cチーム'].every(x=>t.includes(x))&&(await p.$$('[data-otto="hq"]')).length===0, t.slice(0,200));
  ok('発注額＝選んだ行の原価の合計（87,000円）。顧客の名前・販売価格は出ない', t.includes('87,000')&&!t.includes('日本財託')&&!t.includes('1,500'), t.slice(0,300));
  ok('チームを選ぶまで、頼むボタンは押せない', await p.$eval('.ask #askYes',e=>e.disabled));
  await p.click('[data-otto="fc_b"]'); await w();
  await p.fill('#otS','2026-12-22'); await p.fill('#otE','2026-12-24');
  ok('選ぶと、ボタンが「Bチームに頼む」になる', (await T('.ask #askYes'))==='Bチームに頼む');
  await p.screenshot({path:__dirname+'/team1.png'});
  await p.click('.ask #askYes'); await w(3500);
  const o=await one("select * from orders where case_id='CT1'");
  ok('頼んだ側：ふつうの発注ができ、頼んだチームと「送付済」が入る', o&&o.to_org==='fc_b'&&o.st==='送付済'&&o.who==='Bチーム'&&/^AW-H/.test(o.no), o);
  let r=await one("select amt,who,order_id from procs where case_id='CT1'"); ok('頼んだ側：工程に発注金額 87,000円が入る', r&&+r.amt===87000&&r.order_id===o.id, r);
  r=await one("select cost,cost_plan,sales from case_money where id='CT1'"); ok('頼んだ側：案件の原価に 87,000円が入る（予定ではない）', +r.cost===87000&&+r.cost_plan===0, r);
  const nc=await one("select * from cases where from_order=$1",[o.id]);
  ok('受ける側：Bチームに案件が1件できる（依頼元＝本部・物件名・住所・鍵情報・売上＝発注額）', nc&&nc.org==='fc_b'&&nc.client==='本部'&&nc.prop==='みほんハイツ 203'&&nc.addr==='東京都見本区1-2-3'&&nc.key_info==='キーボックス 1234'&&+nc.sales===87000&&nc.from_org==='hq', nc);
  ok('受ける側：元の顧客の名前はどこにも入らない', nc&&!JSON.stringify(nc).includes('日本財託'));
  const nl=await q("select name,qty,unit,sell,price,org from lines where case_id=$1 order by no",[nc.id]);
  ok('受ける側：頼んだ3行だけ。販売単価＝頼んだ側の原価の単価、原価は空', nl.length===3&&nl[0].name==='クロス張替え（壁）'&&+nl[0].sell===1000&&+nl[0].price===0&&+nl[0].qty===42&&nl.every(l=>l.org==='fc_b')&&nl.reduce((a,l)=>a+l.qty*l.sell,0)===87000, nl);
  t=await T('#main'); ok('頼んだ側：発注の表に「Bチーム・チームに頼んだ」', t.includes('チームに頼んだ')&&t.includes('Bチームが完工にすると'), t.slice(-400));
  await p.screenshot({path:__dirname+'/team2.png',fullPage:true});
  await p.click('[data-otagain]'); await w(1200);
  ok('「頼み直す」を押しても、案件は増えない', (await one("select count(*)::int n from cases where from_order=$1",[o.id])).n===1);
  await p.evaluate(()=>{ tab='pay'; pView='proc'; pMode='range'; pFrom='2026-01-01'; pTo='2027-12-31'; render(); }); await w();
  ok('頼んだ側：支払の一覧には、チームに頼んだ分は出ない', !(await T('#main')).includes('みほんハイツ'));

  // ---- DB の決まり
  r=await as(BB,"select id from cases where id='CT1'"); ok('受けたチームの人は、頼んだ側の案件（顧客・販売価格）を読めない', r.length===0, r);
  r=await as(BB,"select id from cases where from_order=$1",[o.id]); ok('受けたチームの人は、できた案件を読める', r.length===1, r);
  r=await as(BB,"select public.team_order_send($1)",[o.id]); ok('よそのチームの発注を、勝手に頼むことはできない', !!r.err, r);

  // ---- 受けたチームの人の画面
  const s=await mk({id:BB,role:'staff',org:'fc_b',name:'B太郎',fin:false}); const Ts=x=>s.textContent(x).then(t=>t.replace(/\s+/g,' '));
  await s.goto('http://localhost:8787/'); await s.waitForTimeout(2000);
  t=await Ts('#main'); ok('受けたチーム：案件台帳に出る', t.includes('みほんハイツ 203'), t.slice(0,200));
  await s.evaluate(id=>{ tab='case'; cpCase=id; cpTab='概要'; render(); },nc.id); await s.waitForTimeout(600);
  t=await Ts('#main'); ok('受けたチーム：案件ページの上に「本部からの発注・発注額・工期」', t.includes('本部からの発注')&&t.includes('87,000')&&t.includes('12/22')&&!t.includes('日本財託'), t.slice(0,300));
  await s.screenshot({path:__dirname+'/team3.png'});
  await s.evaluate(id=>{ tab='order'; oCase=id; oView='make'; oMode='発注'; render(); },nc.id); await s.waitForTimeout(600);
  ok('受けたチーム：この案件では「ほかのチームに頼む」は出ない（また回さない）', await (async()=>{ await s.check('tr[data-l] .lchk'); await s.waitForTimeout(300); await s.click('#mkOrder'); await s.waitForTimeout(400); const has=!!(await s.$('#oqTeam')); await s.click('.ask #askNo'); return !has; })());

  // ---- 受けたチームが完工にする
  await q("update cases set done=current_date where id=$1",[nc.id]);
  r=await one("select st from orders where id=$1",[o.id]); ok('受けたチームが完工にすると、頼んだ側の発注が「完了」になる', r.st==='完了', r);
  r=await one("select prog from procs where order_id=$1",[o.id]); ok('頼んだ側の工程も「完了」になる', r.prog==='完了', r);
  await q("update cases set done=null where id=$1",[nc.id]);
  r=await one("select st from orders where id=$1",[o.id]); ok('完工を取り消すと「送付済」に戻る', r.st==='送付済', r);
  ok('画面のエラーなし', s.errs.length===0&&p.errs.length===0, s.errs.concat(p.errs));

  console.log(`\n${res.filter(x=>x).length}/${res.length} OK`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(x=>x)?0:1);
})();

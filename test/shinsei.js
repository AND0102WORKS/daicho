// 業者の追加の申請：協力業者の登録は管理者（本部）が持つ。チームの人は「業者の追加を申請」→ 管理者が確かめて
// 「承認して登録」または「差し戻す」。支払＝本部が払う／チームが払う（専属の職人）。DB の行ごとの決まりも確かめる
// （./reset.sh のあとに node shinsei.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  const BB='00000000-0000-0000-0000-0000000000bb', CC='00000000-0000-0000-0000-0000000000cc';
  await q("insert into auth.users(id,email) values ($1,'b@example.com'),($2,'c@example.com') on conflict do nothing",[BB,CC]);
  await q("insert into profiles(id,email,name,org,role) values ($1,'b@example.com','B太郎','fc_b','staff') on conflict (id) do update set org='fc_b',role='staff'",[BB]);
  await q("insert into profiles(id,email,name,org,role) values ($1,'c@example.com','C花子','fc_c','staff') on conflict (id) do update set org='fc_c',role='staff'",[CC]);
  const as=async(uid,sql)=>{ await q('begin'); try{ await q("grant select,insert,update,delete on all tables in schema public to authenticated"); await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]); await q('set local role authenticated'); const r=await q(sql); await q('rollback'); return r; }catch(e){ await q('rollback'); return {err:e.message}; } };

  await q("update vendors set teams='fc_b' where name='長沼俊介'");   // B で使える業者
  // ---- DB の行ごとの決まり
  await q("insert into vendor_requests(id,org,name,kind,by_name) values ('VRB','fc_b','B設備','設備','B太郎'),('VRC','fc_c','C塗装','塗装','C花子')");
  let r=await as(BB,"select id from vendor_requests order by id"); ok('チームの人は、自分のチームの申請だけ読める', r.length===1&&r[0].id==='VRB', r);
  r=await as(BB,"insert into vendor_requests(org,name,kind) values ('fc_b','B電気','電気') returning id,st,by_id"); ok('チームの人は、自分のチームの申請を出せる（出した人が残る）', r.length===1&&r[0].st==='申請中'&&r[0].by_id===BB, r);
  r=await as(BB,"insert into vendor_requests(id,org,name,kind,st) values ('VRX','fc_b','B電気','電気','申請中') on conflict (id) do update set name=excluded.name returning id"); ok('画面と同じ形（あれば直す・無ければ足す）でも出せる', r.length===1, r);
  r=await as(BB,"insert into vendor_requests(org,name,kind) values ('fc_c','よそ','電気') returning id"); ok('よそのチームの名前では出せない', !!r.err, r);
  r=await as(BB,"insert into vendor_requests(org,name,kind,st) values ('fc_b','ずる','電気','承認') returning id"); ok('自分で「承認」にした申請は出せない', !!r.err, r);
  r=await as(BB,"update vendor_requests set st='承認' where id='VRB' returning id"); ok('チームの人は、申請を承認にできない', !r.err&&r.length===0, r);
  r=await as(BB,"insert into vendors(id,org,name) values ('VZZ','hq','勝手に登録') returning id"); ok('チームの人は、業者をじかに登録できない', !!r.err, r);
  r=await as(BB,"delete from vendor_requests where id='VRB' returning id"); ok('自分のチームの申請は取り下げられる', r.length===1, r);
  r=await as(BB,"delete from vendor_requests where id='VRC' returning id"); ok('よそのチームの申請は消せない', !r.err&&r.length===0, r);
  await q("delete from vendor_requests");

  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const mk=async me=>{ const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2}); if(me)await p.addInitScript(m=>{ window.__FAKEME=m; },me); p.errs=[]; p.on('pageerror',e=>p.errs.push(e.message)); p.on('dialog',x=>x.accept(x.type()==='prompt'?'登録番号を先に聞いてください':undefined)); return p; };
  const TT=p=>s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  const toV=async p=>{ await p.click('#tabs [data-t="vendor"]'); await p.waitForTimeout(500); };

  // ---- チームの人（B）
  const s=await mk({id:BB,role:'staff',org:'fc_b',name:'B太郎',fin:false}); const Ts=TT(s);
  await s.goto('http://localhost:8787/'); await s.waitForTimeout(1600); await toV(s);
  ok('チームの人：「協力業者を登録」は出ず、「業者の追加を申請」が出る', !(await s.$('#vAdd'))&&!!(await s.$('#vReq')));
  await s.click('#vReq'); await s.waitForTimeout(300);
  await s.click('#askYes'); await s.waitForTimeout(300);
  ok('名前が空のままでは申請できない', !!(await s.$('#vrName'))&&(await one("select count(*)::int n from vendor_requests")).n===0);
  await s.fill('#vrName','長沼俊介'); await s.click('#askYes'); await s.waitForTimeout(400);
  ok('もう登録されている名前は申請できない', !!(await s.$('#vrName'))&&(await one("select count(*)::int n from vendor_requests")).n===0);
  await s.fill('#vrName','みどり設備'); await s.selectOption('#vrKind',{index:1}); await s.fill('#vrContact','緑川'); await s.fill('#vrPhone','090-0000-0000'); await s.fill('#vrNote','来週から頼みたい');
  await s.screenshot({path:__dirname+'/shinsei1.png'});
  await s.click('#askYes'); await s.waitForTimeout(1200);
  r=await one("select * from vendor_requests where name='みどり設備'");
  ok('申請すると、申請の表に残る（チーム・出した人・申請中）', r&&r.org==='fc_b'&&r.by_name==='B太郎'&&r.st==='申請中'&&r.contact==='緑川', r);
  let t=await Ts('#main'); ok('一覧の上に「申請した業者」と「申請中」が出る', t.includes('申請した業者')&&t.includes('みどり設備')&&t.includes('申請中'), t.slice(0,200));
  ok('まだ協力業者の一覧には入っていない', (await one("select count(*)::int n from vendors where name='みどり設備'")).n===0);
  await s.screenshot({path:__dirname+'/shinsei2.png'});
  await s.click('#vReq'); await s.waitForTimeout(300); await s.fill('#vrName','みどり設備'); await s.click('#askYes'); await s.waitForTimeout(400);
  ok('同じ名前を2回は申請できない', (await one("select count(*)::int n from vendor_requests")).n===1);
  await s.click('#askNo'); await s.waitForTimeout(200);

  // ---- 管理者（本部）：差し戻す
  const p=await mk(null); const T=TT(p);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1600); await toV(p);
  ok('管理者：「協力業者を登録」が出る（申請のボタンは出ない）', !!(await p.$('#vAdd'))&&!(await p.$('#vReq')));
  t=await T('#main'); ok('管理者：上に「業者の追加の申請が1件あります」とチーム・出した人', t.includes('業者の追加の申請が1件あります')&&t.includes('みどり設備')&&t.includes('Bチーム')&&t.includes('B太郎'), t.slice(0,200));
  await p.screenshot({path:__dirname+'/shinsei3.png'});
  await p.click('[data-vreqsee]'); await p.waitForTimeout(300);
  t=await T('.ask .dlg'); ok('確かめる窓：申請の中身と、登録番号・課税／免税・支払の欄', t.includes('緑川')&&t.includes('来週から頼みたい')&&!!(await p.$('#vsInv'))&&!!(await p.$('#vsTax'))&&!!(await p.$('#vsPay'))&&t.includes('Bチームが払う'), t.slice(0,300));
  await p.screenshot({path:__dirname+'/shinsei4.png'});
  await p.click('#vsBack'); await p.waitForTimeout(1200);
  r=await one("select st,reply from vendor_requests where name='みどり設備'"); ok('差し戻すと、理由が残る', r.st==='差し戻し'&&r.reply==='登録番号を先に聞いてください', r);
  ok('差し戻した申請は、管理者の帯から消える', !(await T('#main')).includes('業者の追加の申請が'));

  // ---- チームの人：理由を見て出し直す
  await s.reload(); await s.waitForTimeout(1600); await toV(s);
  t=await Ts('#main'); ok('チームの人：差し戻しの理由が見える', t.includes('差し戻し')&&t.includes('登録番号を先に聞いてください'), t.slice(0,200));
  await s.click('[data-vreqagain]'); await s.waitForTimeout(300);
  ok('直して出し直す：前の中身が入っている', (await s.inputValue('#vrName'))==='みどり設備'&&(await s.inputValue('#vrContact'))==='緑川');
  await s.fill('#vrEmail','midori@example.com'); await s.click('#askYes'); await s.waitForTimeout(1200);
  r=await q("select st,email from vendor_requests"); ok('出し直すと、申請中に戻る（1件のまま）', r.length===1&&r[0].st==='申請中'&&r[0].email==='midori@example.com', r);

  // ---- 管理者：承認して登録（チームが払う・免税）
  await p.reload(); await p.waitForTimeout(1600); await toV(p);
  await p.click('[data-vreqsee]'); await p.waitForTimeout(300);
  await p.fill('#vsInv','T1234567890123'); await p.click('#vsTax [data-v="0"]'); await p.click('#vsPay [data-v="fc_b"]'); await p.waitForTimeout(150);
  await p.click('#askYes'); await p.waitForTimeout(2600);
  const v=await one("select * from vendors where name='みどり設備'");
  ok('承認すると協力業者に入る（登録番号・免税・チームが払う・連絡先）', v&&v.inv==='T1234567890123'&&v.taxable===false&&v.pay_by==='fc_b'&&v.contact==='緑川'&&v.email==='midori@example.com'&&v.org==='hq', v);
  r=await one("select st,vendor_id,decided_by from vendor_requests"); ok('申請は「承認」になり、どの業者になったかが残る', r.st==='承認'&&v&&r.vendor_id===v.id&&!!r.decided_by, r);
  t=await T('#main'); ok('承認したら、その業者のページが開く', t.includes('みどり設備')&&t.includes('支払（だれが払うか）'), t.slice(0,160));
  ok('業者のページの支払は「Bチームが払う」', (await p.inputValue('[data-vf="payBy"]'))==='fc_b');
  await p.selectOption('[data-vf="payBy"]',''); await p.waitForTimeout(1900);
  ok('支払を「本部が払う」に変えられる', (await one("select pay_by from vendors where name='みどり設備'")).pay_by==='');

  // ---- チームの人：一覧に出る
  await s.reload(); await s.waitForTimeout(1600); await toV(s);
  t=await Ts('#main'); ok('チームの人：承認されると一覧に出て、申請の帯は消える', t.includes('みどり設備')&&!t.includes('申請した業者'), t.slice(0,200));

  // ---- 取り下げる
  await s.click('#vReq'); await s.waitForTimeout(300); await s.fill('#vrName','やめる工務店'); await s.click('#askYes'); await s.waitForTimeout(1200);
  await s.click('[data-vreqdel]'); await s.waitForTimeout(1200);
  ok('取り下げると、申請が消える', (await one("select count(*)::int n from vendor_requests where name='やめる工務店'")).n===0&&!(await Ts('#main')).includes('やめる工務店'));
  ok('画面のエラーなし', s.errs.length===0&&p.errs.length===0, s.errs.concat(p.errs));

  console.log(`\n${res.filter(x=>x).length}/${res.length} OK`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(x=>x)?0:1);
})();

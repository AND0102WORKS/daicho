// 洗い出しの高の3件：保存できなかったときの帯と自動の送り直し・「閲覧だけ」の人には直す物を出さない・一部入金（./reset.sh のあとに node takai.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("update cases set done='2026-11-20' where id='C1302'");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const ctx=await b.newContext({viewport:{width:1440,height:900},deviceScaleFactor:2}); const p=await ctx.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); const dlg=[]; p.on('dialog',x=>{ dlg.push(x.type()); x.accept(); });
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1700), w=()=>p.waitForTimeout(350);
  const shot=n=>p.screenshot({path:__dirname+'/'+n+'.png'});
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  const openCase=async tabn=>{ await p.evaluate(t=>{ cpCase='C1302'; tab='case'; cpTab=t; render(); },tabn); await w(); };

  // ---- 1 保存できなかったとき ----
  await openCase('案件情報');
  const memo0=(await one("select memo from cases where id='C1302'")).memo||'';
  await ctx.setOffline(true);
  await p.fill('[data-cf="memo"]','回線が切れている間に打ったメモ'); await p.keyboard.press('Tab'); await p.waitForTimeout(1500);
  ok('回線が切れている間に直すと、上に「まだ保存できていません」の帯が出る', !!(await p.$('#saveBar'))&&(await T('#saveBar')).includes('まだ保存できていません')&&(await T('#saveBar')).includes('回線が切れています'), await p.$('#saveBar')?await T('#saveBar'):'');
  await p.waitForTimeout(7000);
  ok('帯は、知らせが消えたあとも残る（6秒で消えない）', !!(await p.$('#saveBar'))&&!(await p.$('#toast')));
  ok('まだ DB には入っていない', ((await one("select memo from cases where id='C1302'")).memo||'')===memo0);
  await shot('takai1');
  await ctx.setOffline(false); await p.waitForTimeout(2500);
  ok('回線が戻ると、何もしなくても自動で保存される', (await one("select memo from cases where id='C1302'")).memo==='回線が切れている間に打ったメモ');
  ok('保存できたら帯が消える', !(await p.$('#saveBar')));
  // 回線は生きているが保存が通らない（サーバーの不調）：間をあけて自動で送り直す
  await p.route('http://localhost:8787/',r=>r.request().method()==='POST'?r.abort():r.continue());
  await p.fill('[data-cf="memo"]','サーバーが不調の間に打ったメモ'); await p.keyboard.press('Tab'); await p.waitForTimeout(1500);
  ok('保存が通らないときも帯が出る（つながると自動で保存します）', !!(await p.$('#saveBar'))&&(await T('#saveBar')).includes('自動で保存します'));
  await p.unroute('http://localhost:8787/'); await p.waitForTimeout(4500);
  ok('通るようになると、間をあけた送り直しで自動で保存される', (await one("select memo from cases where id='C1302'")).memo==='サーバーが不調の間に打ったメモ'&&!(await p.$('#saveBar')));
  await p.route('http://localhost:8787/',r=>r.request().method()==='POST'?r.abort():r.continue());
  await p.fill('[data-cf="memo"]','ボタンで保存するメモ'); await p.keyboard.press('Tab'); await p.waitForTimeout(1200);
  await p.unroute('http://localhost:8787/'); await p.click('#saveBar button'); await p.waitForTimeout(1200);
  ok('帯の「いま保存する」で、すぐ保存できる', (await one("select memo from cases where id='C1302'")).memo==='ボタンで保存するメモ'&&!(await p.$('#saveBar')));

  // ---- 3 一部入金 ----
  await p.evaluate(()=>{ window.open=()=>{ const d={write(){},close(){}}; return {document:d,focus(){},print(){}}; }; });
  await p.click('#tabs [data-t="bill"]'); await w(); await p.selectOption('#iMonth','2026-11'); await w();
  const nm=await p.getAttribute('tr[data-bopen]','data-bopen');
  await p.click('tr[data-bopen]'); await w(); await p.click('[data-bact="make"]'); await saved(); if(await p.$('#billSt'))await p.click('#billSt #askNo');
  let bl=await one("select id,total,st from bills"); const tot=bl.total, part=Math.round(tot/2), rest=tot-part, yen=n=>'¥'+n.toLocaleString('ja-JP');
  await p.click('[data-bact="paid"]'); await w();
  ok('入金の窓：請求額と同じ額のときは、選ぶ所は出ない', await p.$eval('#bpGap',e=>e.hidden)&&(await p.inputValue('#bpAmt'))===String(tot));
  await p.fill('#bpAmt',String(part)); await w();
  ok('請求額より少ない額を打つと、足りない額と2つの選び方が出る', !(await p.$eval('#bpGap',e=>e.hidden))&&(await T('#bpGap')).includes(yen(rest))&&(await T('#bpGap')).includes('一部入金にする')&&(await T('#bpGap')).includes('これで入金済みにする'), await T('#bpGap'));
  await p.click('#askYes'); await w();
  ok('選ばないと進めない（勝手に入金済みにしない）', !!(await p.$('#bpAmt'))&&(await one("select st from bills")).st==='請求済'&&(await T('#toast')).includes('選んでください'));
  await shot('takai3a');
  await p.check('[name=bpHow][value=part]'); await p.fill('#bpDate','2026-12-20'); await p.click('#askYes'); await saved();
  bl=await one("select st,paid_amt,paid_date::text d from bills"); let rc=await one("select amount from receipts where month='2026-11'");
  ok('一部入金：請求書は入金待ちのまま、入った額と日付が残り、年間の表の入金にも入る', bl.st==='請求済'&&bl.paid_amt===part&&bl.d==='2026-12-20'&&rc&&+rc.amount===part, {bl,rc});
  let t=await T('#main');
  ok('顧客の月のページ：「一部入金・残り ○円」と、入金の額・残りが出る', t.includes('一部入金・残り '+yen(rest))&&t.includes('残り '+yen(rest))&&t.includes(yen(part)), t.slice(0,260));
  ok('一部入金の請求書は取り消せない（先に入金を取り消す）・残りの入金を入れるボタン', !(await p.$('[data-bact="cancel"]'))&&!!(await p.$('[data-bact="unpaid"]'))&&(await T('[data-bact="paid"]')).includes('残りの入金を入れる'));
  await shot('takai3b');
  await p.click('#bBack'); await w(); t=await T('#main');
  const kpi=await p.$$eval('.kpi .k',a=>a.map(k=>k.innerText.replace(/\s+/g,' ')));
  ok('一覧の上の数字：入金済みは入った額だけ、残りは入金待ち（または遅れ）に残る', kpi.some(k=>k.startsWith('入金済み')&&k.includes(yen(part)))&&kpi.some(k=>/入金待ち|遅れている/.test(k)&&k.includes(yen(rest))), kpi);
  ok('一覧の行にも「一部入金・残り」', t.includes('一部入金・残り '+yen(rest)));
  await shot('takai3c');
  await p.click(`tr[data-bopen="${nm}"]`); await w(); await p.click('[data-bact="paid"]'); await w();
  ok('残りの入金の窓：今回の入金額に残りが入っている', (await p.inputValue('#bpAmt'))===String(rest)&&(await T('.ask')).includes('入金済み '+yen(part)));
  await p.fill('#bpDate','2026-12-28'); await p.click('#askYes'); await saved();
  bl=await one("select st,paid_amt,paid_date::text d from bills"); rc=await one("select amount from receipts where month='2026-11'");
  ok('残りを入れると入金済みになり、入金額は合計になる', bl.st==='入金済'&&bl.paid_amt===tot&&bl.d==='2026-12-28'&&+rc.amount===tot, {bl,rc});
  await p.click('[data-bact="unpaid"]'); await saved();
  // 手数料の差し引き：少なくても「これで入金済み」を選べば入金済み
  await p.click('[data-bact="paid"]'); await w(); await p.fill('#bpAmt',String(tot-440)); await p.check('[name=bpHow][value=done]'); await p.fill('#bpMemo','振込手数料 440'); await p.click('#askYes'); await saved();
  bl=await one("select st,paid_amt,memo from bills");
  ok('手数料の差し引きなどは「これで入金済みにする」を選ぶと入金済み（差が出る）', bl.st==='入金済'&&bl.paid_amt===tot-440&&/差 [-−]?¥?-?440/.test(await T('#main')), bl);
  await p.click('[data-bact="unpaid"]'); await saved(); await p.click('[data-bact="paid"]'); await w(); await p.fill('#bpAmt','-500'); await p.click('#askYes'); await w();
  ok('マイナスの入金額は入らない', !!(await p.$('#bpAmt'))&&(await one("select st,paid_amt from bills")).paid_amt===0); await p.click('.ask #askNo');

  // ---- 2 閲覧だけの人 ----
  await p.evaluate(()=>{ ME.role='viewer'; render(); }); await w();
  const vis=sel=>p.$$eval(sel,a=>a.filter(e=>e.offsetParent!==null&&!e.disabled).length);
  ok('閲覧だけ：請求のページに「請求書を取り消す」「入金済みにする」が出ない・印刷は出る', (await vis('[data-bact="paid"],[data-bact="cancel"],[data-bact="make"]'))===0&&(await vis('[data-bact="print"]'))===1);
  await p.click('#tabs [data-t="ledger"]'); await w();
  ok('閲覧だけ：案件台帳に「＋ 案件を追加」が出ない・探す欄と絞り込みは使える', (await vis('#addCase'))===0&&(await vis('#fQ'))===1&&(await vis('#fStatus'))===1);
  await p.click('button:has-text("その他")'); await w();
  ok('閲覧だけ：「その他」は CSV だけ（まとめて案件を立てるは出ない）', (await vis('#expCsv'))===1&&(await vis('#bulkCase'))===0); await p.mouse.click(700,700); await w();
  await openCase('案件情報');
  ok('閲覧だけ：案件情報の欄は読むだけ（打てる欄が0）', (await vis('[data-cf]'))===0&&(await p.$$('[data-cf]')).length>10);
  await shot('takai2a');
  await openCase('見積・発注');
  ok('閲覧だけ：見積・発注に、行を足す・取り込む・受注確定が出ない。見積／発注の切り替えは使える', (await vis('#addLine,#addMat,#sampleLines,[data-won],[data-estgo]'))===0&&(await vis('[data-omode]'))===3&&(await vis('tr[data-l] input,tr[data-l] select'))===0);
  await openCase('工程');
  ok('閲覧だけ：工程を足すボタン・発注済にするが出ない。月の送りは使える', (await vis('[data-addkind],#addProc2,[data-ord]'))===0&&(await vis('#pNext'))===1);
  for(const tn of ['vendor','client','master','pay','kanko','after','proc','order']){ await p.click(`#tabs [data-t="${tn}"]`); await w(); }
  await p.click('#tabs [data-t="vendor"]'); await w();
  ok('閲覧だけ：協力業者に「申請」「追加」が出ない・探す欄は使える', (await vis('#vReq,#vAdd'))===0&&(await vis('#vQ'))===1);
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2]:has-text("利用者")'); await w();
  ok('閲覧だけ：設定の利用者に、足す・招待するが出ない。タブは切り替えられる', (await vis('#main button:has-text("招待"),#main button:has-text("足す"),#main select[data-uf]'))===0&&(await vis('[data-mtab2]'))>=8);
  // 何かの拍子に手元が変わっても、保存せずに元に戻す
  const sales0=(await one("select sales from cases where id='C1302'")).sales;
  await p.evaluate(()=>{ const c=DB.cases.find(x=>x.id==='C1302'); c.sales=999; c.memo='閲覧だけの人の変更'; save(); }); await p.waitForTimeout(2200);
  const after=await one("select sales,memo from cases where id='C1302'"); const loc=await p.evaluate(()=>{ const c=DB.cases.find(x=>x.id==='C1302'); return [c.sales,c.memo]; });
  ok('閲覧だけ：手元が変わっても DB には保存されず、画面は元に戻り、知らせが出る', after.sales===sales0&&after.memo==='ボタンで保存するメモ'&&loc[0]===sales0&&loc[1]==='ボタンで保存するメモ'&&!(await p.$('#saveBar')), {after,loc});
  await p.evaluate(()=>{ ME.role='hq'; render(); }); await w(); await p.click('#tabs [data-t="ledger"]'); await w();
  ok('管理者に戻すと、ボタンは出る', (await vis('#addCase'))===1);

  ok('画面のエラーなし', errs.length===0, errs.slice(0,3));
  console.log(`\n${res.filter(Boolean).length}/${res.length}`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(Boolean)?0:1);
})();

// 案件を立てる側：依頼元の物件コード・解約日・退去日・立会日（時刻・種類）の欄。発注書は、物件コードが同じ案件を一番の候補にする（./reset.sh のあとに node iriguchi.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1900), w=()=>p.waitForTimeout(450);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2000);
  // 新しい案件：一覧表を見ながら、コード・解約日・立会日などを入れて立てる（金額は入れない）
  await p.evaluate(()=>newCaseForm()); await w();
  ok('新しい案件の窓に、解約日・退去日・立会日（時刻）・立会の種類・依頼元の物件コードの欄がある', !!(await p.$('#ncCancel'))&&!!(await p.$('#ncOut'))&&!!(await p.$('#ncMeet'))&&!!(await p.$('#ncMeetT'))&&!!(await p.$('#ncCode'))&&(await p.$$eval('#ncMeetK option',a=>a.map(o=>o.textContent))).join()==='（未設定）,室内確認,立会委託');
  await p.fill('#ncProp','見本ロード北千住 204'); await p.click('[data-nctab="site"]'); await p.fill('#ncAddr','東京都足立区見本1-20-9'); await p.selectOption('#ncClient','日本財託'); await p.selectOption('#ncKind','原状回復工事一式');
  await p.click('[data-nctab="date"]'); await p.fill('#ncCancel','2026-12-03'); await p.fill('#ncMeet','2026-12-04'); await p.fill('#ncMeetT','10:00'); await p.selectOption('#ncMeetK','室内確認'); await p.click('[data-nctab="site"]'); await p.fill('#ncCode','001612-0204'); await p.fill('#ncKey','右2回3・左1回5');
  await p.screenshot({path:__dirname+'/iriguchi1.png'});
  await p.click('#askYes'); await saved();
  const cs=await one("select id,st,sales,prop_code,cancel_date::text cd,out_date::text od,meet_date::text md,meet_time,meet_kind,key_info from cases where prop='見本ロード北千住 204'");
  ok('入れた項目が案件に入る。退去日は空のまま（解約日とは別）。金額は空・状態は最初のステータス', !!cs&&cs.prop_code==='001612-0204'&&cs.cd==='2026-12-03'&&cs.od===null&&cs.md==='2026-12-04'&&cs.meet_time==='10:00'&&cs.meet_kind==='室内確認'&&cs.st==='受付'&&cs.sales===0, cs);
  // 案件ページで直せる
  await p.evaluate(id=>{ tab='case'; cpCase=id; cpTab='案件情報'; render(); },cs.id); await w();
  ok('案件ページに、同じ項目が出る', (await p.inputValue('[data-cf="cancelDate"]'))==='2026-12-03'&&(await p.inputValue('[data-cf="meetDate"]'))==='2026-12-04'&&(await p.inputValue('[data-cf="meetTime"]'))==='10:00'&&(await p.inputValue('[data-cf="meetKind"]'))==='室内確認'&&(await p.inputValue('[data-cf="propCode"]'))==='001612-0204');
  await p.fill('[data-cf="outDate"]','2026-12-05'); await p.keyboard.press('Tab'); await saved(); await p.selectOption('[data-cf="meetKind"]','立会委託'); await saved();
  const c2=await one("select out_date::text od,meet_kind from cases where id=$1",[cs.id]);
  ok('退去日・立会の種類を、あとから入れられる', c2.od==='2026-12-05'&&c2.meet_kind==='立会委託', c2);
  await p.screenshot({path:__dirname+'/iriguchi2.png'});
  // 発注書が届く：物件名の書き方が違っても、物件コードが同じ案件を一番の候補にして、最初から選んである
  await q(`insert into inbox(key,case_no,client,prop,room,prop_code,net,plan) values ('KI1','AW-2612-0001','日本財託','ミホンロードキタセンジュ','204','001612-0204',88000,'2026-12-20'),('KI2','AW-2612-0002','日本財託','見本ロード北千住','999','009999-0999',10000,null)`);
  await p.evaluate(()=>{ tab='ledger'; render(); }); await p.evaluate(()=>typeof reloadInbox==='function'&&reloadInbox()); await p.waitForTimeout(1500);
  await p.reload(); await p.waitForTimeout(2200);
  await p.click('#impInbox'); await w();
  const cards=await p.$$eval('.ibx',a=>a.map(x=>({t:x.querySelector('.ibh').textContent.replace(/\s+/g,' '),v:x.querySelector('.ibsel').value,sel:x.querySelector('.ibsel').selectedOptions[0].textContent})));
  ok('物件コードが同じ案件：名前が違っていても候補になり、最初から選んである', cards[0].v==='m:'+cs.id&&cards[0].t.includes('物件コードが同じ案件がある')&&cards[0].sel.includes('物件コードが同じ'), cards[0]);
  ok('コードが違う発注書は、同じ建物でも勝手には選ばない', cards[1].v!=='m:'+cs.id, cards[1]);
  await p.selectOption('.ibx[data-i="1"] .ibsel','later'); await p.click('#askYes'); await saved();
  const c3=await one("select recv,sales,st,want::text w,prop,prop_code from cases where id=$1",[cs.id]);
  ok('くっつけると、受注額・希望日が入り「受注」に進む。物件名・コードはそのまま', c3.recv==='KI1'&&c3.sales===88000&&c3.st==='受注'&&c3.w==='2026-12-20'&&c3.prop==='見本ロード北千住 204'&&c3.prop_code==='001612-0204', c3);
  // 発注書から新しく作った案件にも、コードが入る
  await p.click('#impInbox'); await w(); await p.selectOption('.ibsel','new'); await p.click('#askYes'); await saved();
  ok('発注書から新しく作った案件にも、物件コードが入る', ((await one("select prop_code from cases where recv='KI2'"))||{}).prop_code==='009999-0999');
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

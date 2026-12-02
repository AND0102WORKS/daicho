// 案件のステータス：一覧でその場で変える・設定で足す／名前を変える／並べ替える／消す（./reset.sh のあとに node status.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("insert into cases(id,client,prop,kind,st,live,sales) values ('CS1','日本財託','状態見本 101','工事一式','受付',true,0),('CS2','日本財託','状態見本 102','工事一式','現調済',true,0),('CS3','日本財託','状態見本 103','清掃のみ','施工中',true,30000)");
  await q(`insert into inbox(key,case_no,client,prop,room,net) values ('KS1','AW-2611-0301','日本財託','状態見本','101',40000)`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); let dlgOk=true, dlgMsg=''; p.on('dialog',x=>{ dlgMsg=x.message(); dlgOk?x.accept():x.dismiss(); });
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1800), w=()=>p.waitForTimeout(450);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2000);
  // 一覧でその場で変える
  ok('案件台帳の一覧：ステータスがその場で選べる', (await p.$eval('tr[data-c="CS1"] .stsel',x=>x.value))==='受付'&&(await p.$$eval('tr[data-c="CS1"] .stsel option',a=>a.length))===10);
  dlgOk=false; await p.selectOption('tr[data-c="CS1"] .stsel','現調済'); await saved();
  ok('変える前に確かめの窓が出る（物件名・今の状態 → 新しい状態）。やめると変わらず、表示も元に戻る', dlgMsg.includes('状態見本 101')&&dlgMsg.includes('受付')&&dlgMsg.includes('現調済')&&(await one("select st from cases where id='CS1'")).st==='受付'&&(await p.$eval('tr[data-c="CS1"] .stsel',x=>x.value))==='受付', dlgMsg);
  dlgOk=true; await p.selectOption('tr[data-c="CS1"] .stsel','現調済'); await saved();
  ok('選ぶと保存される。行を開いたことにはならない', (await one("select st from cases where id='CS1'")).st==='現調済'&&await p.evaluate(()=>selCase!=='CS1'));
  // 案件ページ・右の入力欄でも確かめる
  await p.evaluate(()=>{ tab='case'; cpCase='CS2'; cpTab='案件情報'; render(); }); await w();
  dlgOk=false; dlgMsg=''; await p.selectOption('[data-cf="st"]','施工中'); await saved();
  ok('案件ページでも確かめる：やめると変わらない', dlgMsg.includes('状態見本 102')&&(await one("select st from cases where id='CS2'")).st==='現調済'&&(await p.$eval('[data-cf="st"]',x=>x.value))==='現調済');
  dlgOk=true; await p.selectOption('[data-cf="st"]','施工中'); await saved();
  ok('「OK」を押すと変わる', (await one("select st from cases where id='CS2'")).st==='施工中');
  await p.selectOption('[data-cf="st"]','現調済'); await saved();
  await p.evaluate(()=>{ tab='ledger'; selCase='CS2'; render(); }); await w();
  dlgOk=false; dlgMsg=''; await p.selectOption('select[data-f="st"]','施工中'); await saved();
  ok('右の入力欄でも確かめる：やめると変わらない', dlgMsg.includes('状態見本 102')&&(await one("select st from cases where id='CS2'")).st==='現調済');
  dlgOk=true; await p.evaluate(()=>{ selCase=null; render(); }); await w();
  // 設定 → ステータス
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="ステータス"]'); await w();
  let t=await T('#main');
  ok('設定 → ステータス：今の10個が並び、役目の付いた4つには説明が出る', (await p.$$('#stRows .strow')).length===10&&t.includes('受注が決まったとき')&&t.includes('完工日を入れたとき')&&(await p.$$('[data-stdel]')).length===6);
  await p.screenshot({path:__dirname+'/status1.png'});
  // 足す
  await p.click('#stAdd'); await w();
  const iNew=await p.$$eval('.strow .stn',a=>a.findIndex(x=>!x.value));
  await p.fill(`.strow[data-sti="${iNew}"] .stn`,'検査待ち');
  // 名前を変える（現調済 → 立会済）
  const iGen=await p.$$eval('.strow .stn',a=>a.findIndex(x=>x.value==='現調済'));
  await p.fill(`.strow[data-sti="${iGen}"] .stn`,'立会済');
  // 役目の付いた状態の名前も変える（受注 → 受注確定）
  const iWon=await p.$$eval('.strow .stn',a=>a.findIndex(x=>x.value==='受注'));
  await p.fill(`.strow[data-sti="${iWon}"] .stn`,'受注確定');
  // 使っている状態は消せない
  const iSek=await p.$$eval('.strow .stn',a=>a.findIndex(x=>x.value==='施工中'));
  await p.click(`.strow[data-sti="${iSek}"] [data-stdel]`); await w();
  ok('使っている状態は消せない（案件が1件ある）', (await T('#toast')).includes('施工中')&&(await p.$$('#stRows .strow')).length===11);
  // 使っていない状態は消せる（清掃済）
  const iSei=await p.$$eval('.strow .stn',a=>a.findIndex(x=>x.value==='清掃済'));
  await p.click(`.strow[data-sti="${iSei}"] [data-stdel]`); await w();
  ok('使っていない状態は消せる。保存するまではデータベースは変わらない', (await p.$$('#stRows .strow')).length===10&&(await q("select 1 from settings where key='statuses'")).length===0);
  await p.click('#stSave'); await saved();
  const sv=(await one("select value from settings where key='statuses'")).value.map(x=>x.n);
  ok('保存すると、会社の設定に入る（足した・名前を変えた・消した）', sv.includes('検査待ち')&&sv.includes('立会済')&&sv.includes('受注確定')&&!sv.includes('現調済')&&!sv.includes('清掃済')&&!sv.includes('受注'), sv);
  const cs=await q("select id,st from cases where id in ('CS1','CS2') order by id");
  ok('名前を変えた状態の案件も、一緒に変わる（現調済 → 立会済）', cs.every(x=>x.st==='立会済'), cs);
  // 自動で進む動きは、名前を変えてもそのまま：依頼元の発注書をくっつけると「受注確定」になる
  await p.click('#tabs [data-t="ledger"]'); await w(); await p.click('#impInbox'); await w(); await p.click('#askYes'); await saved();
  ok('発注書をくっつけると、名前を変えたあとの「受注確定」に進む', (await one("select st,sales from cases where id='CS1'")).st==='受注確定');
  ok('一覧の選択肢・絞り込みにも、新しい一覧が出る', (await p.$$eval('#fStatus option',a=>a.map(o=>o.value))).includes('検査待ち')&&(await p.$$eval('tr[data-c="CS3"] .stsel option',a=>a.map(o=>o.textContent))).includes('受注確定'));
  // 完工日を入れると「完工」に、終わった案件として扱われる
  await p.evaluate(()=>{ setField('CS3','done',new Date().toISOString().slice(0,10)); }); await saved();
  ok('完工日を入れると「完工」になり、終わった案件として扱われる', (await one("select st from cases where id='CS3'")).st==='完工'&&await p.evaluate(()=>isDone(DB.cases.find(x=>x.id==='CS3'))));
  // 読み込み直しても、会社の一覧のまま
  await p.reload(); await p.waitForTimeout(2200);
  ok('読み込み直しても、設定した一覧のまま', await p.evaluate(()=>STATUS.includes('検査待ち')&&STATUS.includes('立会済')&&!STATUS.includes('清掃済')&&SK.won==='受注確定'));
  // 順番の歯止め：受注を完工より後ろにはできない
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="ステータス"]'); await w();
  const iW=await p.$$eval('.strow .stn',a=>a.findIndex(x=>x.value==='受注確定')), n=(await p.$$('#stRows .strow')).length;
  for(let k=iW;k<n-1;k++){ await p.click(`.strow[data-sti="${k}"] [data-stmv="1"]`); await p.waitForTimeout(120); }
  await p.click('#stSave'); await w();
  ok('順番の歯止め：「受注」を「完工」より後ろに置くと保存できない', (await T('#toast')).includes('順番は')&&await p.evaluate(()=>SK.won==='受注確定'&&STATUS.indexOf('受注確定')<STATUS.indexOf('完工')));
  // 管理者でない人は変えられない
  await p.evaluate(()=>{ ME.role='staff'; stEd=null; render(); }); await w();
  ok('管理者でない人には、保存のボタンが出ない（見るだけ）', !(await p.$('#stSave'))&&(await T('#main')).includes('変えられるのは管理者だけ'));
  await p.evaluate(()=>{ ME.role='viewer'; tab='ledger'; render(); }); await w();
  ok('見るだけの人は、一覧でステータスを変えられない', !(await p.$('.stsel')));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

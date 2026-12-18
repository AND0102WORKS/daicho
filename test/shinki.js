// 新しい案件の窓：上に「必ず見る所」、下にタブ（日付／現場／そのほか・1列）。施工の開始日を入れられる（./reset.sh のあとに node shinki.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(400), saved=()=>p.waitForTimeout(1800);
  const vis=s=>p.$eval(s,x=>!!x.offsetParent).catch(()=>false);
  const tabs=()=>p.$$eval('#ncTabs button',a=>a.map(x=>x.textContent));
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  await p.click('#addCase'); await w();
  const main=await p.$$eval('.ncmain label.fl',a=>a.map(x=>x.textContent.replace(/\s+/g,'')));
  ok('必ず見る所に 物件名・顧客・案件タイプ・営業担当・施工の開始日・完了希望日', ['物件名・号室＊','顧客＊','案件タイプ＊','施工の開始日','完了希望日（依頼元）'].every(x=>main.indexOf(x)>=0)&&main.some(x=>x.startsWith('営業担当')), main);
  ok('タブは 日付・現場（住所・鍵）・そのほか。最初は日付', (await tabs()).join('|')==='日付|現場（住所・鍵）|そのほか'&&await vis('#ncCancel')&&!(await vis('#ncAddr'))&&!(await vis('#ncSales')));
  const xs=await p.$$eval('[data-ncpane="date"] .ncr2 input[type=date]',a=>a.map(x=>Math.round(x.getBoundingClientRect().left)));
  ok('日付は1列（左右に並べない）', xs.length>=3&&new Set(xs).size===1, xs);
  await p.click('[data-nctab="site"]'); await w();
  ok('現場のタブで住所・鍵・間取り・物件コードが見える', await vis('#ncAddr')&&await vis('#ncKey')&&await vis('#ncMadori')&&await vis('#ncCode')&&!(await vis('#ncCancel')));
  await p.fill('#ncAddr','東京都見本区1-1'); await p.fill('#ncKey','キーボックス 1111'); await w();
  ok('タブに入っている欄の数が出る', (await tabs())[1]==='現場（住所・鍵）2', await tabs());
  await p.click('[data-nctab="date"]'); await p.fill('#ncOut','2026-12-28'); await w();
  ok('日付のタブも数が出る', (await tabs())[0]==='日付1', await tabs());
  // 書類（メールの文）から施工の開始日を読む
  await p.click('#ncPasteOpen'); await p.fill('#ncPasteTx','物件名：見本ハイツ 101\n着工予定日：2027年1月8日\n完了希望日：2027年1月20日'); await p.click('#ncPasteGo'); await p.waitForTimeout(1200);
  const cand=await p.textContent('#ncCand');
  ok('書類の「着工予定日」を施工の開始日の候補に出す', cand.includes('施工の開始日'), cand.slice(0,200));
  await p.click('#ncFill'); await w();
  ok('入れると施工の開始日の欄に入る', (await p.inputValue('#ncStart'))==='2027-01-08'&&(await p.inputValue('#ncWant'))==='2027-01-20');
  await p.selectOption('#ncClient',{index:1}); await p.selectOption('#ncKind',{index:1});
  // 営業担当を必ず入れる設定のときは、空だと作れない
  await p.evaluate(()=>{ DB.reps={req:true}; });
  const hasRep=!!(await p.$('#ncRep'));
  if(hasRep){ await p.selectOption('#ncRep',''); await p.click('#askYes'); await w();
    ok('営業担当を必ず入れる設定のときは、空だと止める', (await p.textContent('#ncErr')).includes('営業担当'));
    await p.selectOption('#ncRep',{index:1}); }
  await p.click('#askYes'); await saved();
  const cs=await one("select id,work_start::text ws,want::text wt,out_date::text od,addr,key_info from cases where prop like '見本ハイツ 101%' order by id desc limit 1");
  ok('作ると施工の開始日が保存される', !!cs&&cs.ws==='2027-01-08'&&cs.wt==='2027-01-20'&&cs.od==='2026-12-28'&&cs.addr==='東京都見本区1-1'&&cs.key_info==='キーボックス 1111', cs);
  await p.evaluate(id=>{ tab='case'; cpCase=id; cpTab='案件情報'; render(); },cs.id); await p.waitForTimeout(800);
  ok('案件ページの案件情報に施工の開始日（直せる）', (await p.inputValue('[data-cf="workStart"]'))==='2027-01-08');
  await p.fill('[data-cf="workStart"]','2027-01-09'); await p.keyboard.press('Tab'); await saved();
  ok('案件ページで直すと保存される', (await one("select work_start::text ws from cases where id=$1",[cs.id])).ws==='2027-01-09');
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ぜんぶ OK':'NG あり'); await c.end(); await b.close(); srv.kill(); process.exit(res.every(Boolean)?0:1);
})();

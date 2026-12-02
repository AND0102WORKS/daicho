// 担当：案件ごとの 営業担当・施工管理／営業担当が空だと先に進めない／月次の「担当ごと」（./reset.sh のあとに node tanto.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  // 利用者：hq（管理者）と、まだログインしていない 見本太郎（スタッフ）。停止の人は選べない
  await q("update profiles set name='hq' where id='00000000-0000-0000-0000-0000000000aa'");
  await q("insert into role_presets(email,name,org,role) values ('taro@example.com','見本太郎','hq','staff'),('yameta@example.com','やめた人','hq','none')");
  // 月次に乗る案件：今月に完工した3件（営業担当：hq が2件、見本太郎が1件）
  await q(`insert into cases(id,client,prop,kind,st,live,sales,add_amt,done,plan,sales_rep,site_mgr) values
    ('CT1','日本財託','担当見本 101','工事一式','完工',true,100000,0,current_date,current_date,'hq','見本太郎'),
    ('CT2','日本財託','担当見本 102','工事一式','完工',true,50000,10000,current_date,current_date,'hq','hq'),
    ('CT3','日本財託','担当見本 103','工事一式','完工',true,80000,0,current_date,current_date,'見本太郎','')`);
  // 評価の材料：CT1＝期日どおり・予算より 5,000 安い／CT2＝1日遅れ・予算を 3,000 超えた／CT3＝完了希望日なし
  await q("update cases set want=current_date+1 where id='CT1'"); await q("update cases set want=current_date-1 where id='CT2'");
  await q("insert into lines(id,case_id,no,name,qty,unit,sell,price,budget,kind) values ('LE1','CT1',1,'クロス貼替',10,'㎡',10000,5500,6000,'内装'),('LE2','CT2',1,'クロス貼替',10,'㎡',6000,3300,3000,'内装')");
  await q("insert into procs(id,case_id,kind,who,start_date,end_date,amt) values ('PT1','CT1','内装','FORCE-ONE',current_date,current_date,60000),('PT2','CT2','内装','FORCE-ONE',current_date,current_date,30000),('PT3','CT3','内装','FORCE-ONE',current_date,current_date,70000)");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1600), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>{ ME.name='hq'; });   // テスト用の利用者には名前が無いので、付けておく
  // 選べる名前は、利用者の名前（停止の人は出ない）
  await p.evaluate(()=>openCasePage('C1302','案件情報')); await saved();
  const opt=await p.$$eval('[data-cf="rep"] option',o=>o.map(x=>x.textContent).join('|'));
  ok('営業担当で選べるのは、利用者の名前（hq・見本太郎）。停止の人は出ない。別の一覧は無い', opt==='（未設定）|hq|見本太郎', opt);
  // 設定 → 利用者：止めるかどうかのスイッチ（最初はオフ）
  await p.evaluate(()=>{ tab='master'; mTab='利用者'; render(); }); await saved();
  ok('設定 → 利用者：別の入力欄は無く、「利用者の名前から選ぶ」と出る。止めるスイッチは最初はオフ', !(await p.$('#repList'))&&(await T('#main')).includes('上の利用者の名前から選ぶ')&&!(await p.isChecked('#repReq')));
  await p.check('#repReq'); await saved();
  ok('「営業担当が空の案件は、先に進めないようにする」を入れると保存される', (await one("select value from settings where key='reps'")).value.req===true);
  // 営業担当が空だと、先に進めない
  await p.evaluate(()=>openCasePage('C1302','案件情報')); await w();
  ok('案件情報に「営業担当」「施工管理」の欄。空のときは「未入力」と出る', !!(await p.$('[data-cf="rep"]'))&&!!(await p.$('[data-cf="mgr"]'))&&(await T('.cpbody')).includes('未入力'));
  const st0=(await one("select st from cases where id='C1302'")).st;
  const other=await p.$eval('[data-cf="st"]',s=>[...s.options].map(o=>o.value).find(v=>v!==s.value));
  await p.selectOption('[data-cf="st"]',other); await saved();
  ok('営業担当が空のままステータスを変えようとすると、止まって「営業担当が入っていません」の窓が出る', (await one("select st from cases where id='C1302'")).st===st0&&(await T('#repAsk')).includes('営業担当が入っていません'));
  await p.selectOption('#repPick','見本太郎'); await p.click('#repOk'); await saved();
  ok('窓で営業担当を選ぶと、案件に入る', (await one("select sales_rep from cases where id='C1302'")).sales_rep==='見本太郎');
  await p.selectOption('[data-cf="st"]',other); await saved();
  ok('営業担当を入れたあとは、ステータスを変えられる', (await one("select st from cases where id='C1302'")).st===other);
  // 発注：営業担当が空だと作れない／作ると、施工管理に発注した人が入る
  await q("insert into cases(id,client,prop,kind,st,live,sales) values ('CT9','日本財託','担当見本 109','工事一式','受注',true,30000)");
  await q("insert into lines(id,case_id,no,name,qty,unit,sell,price,kind) values ('LT9','CT9',1,'クロス貼替',10,'㎡',1500,1000,'内装')");
  await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1300);
  await p.evaluate(()=>{ tab='order'; oFilter='すべて'; oCase='CT9'; oView='make'; oMode='発注'; render(); }); await w();
  await p.check('tr[data-l="LT9"] .lchk'); await w(); await p.click('#mkOrder'); await w();
  ok('営業担当が空だと、発注の窓は開かず、営業担当を聞く窓が出る', !!(await p.$('#repAsk'))&&!(await p.$('#oqWho')));
  await p.selectOption('#repPick','hq'); await p.click('#repOk'); await saved();
  await p.check('tr[data-l="LT9"] .lchk').catch(()=>{}); await w(); await p.click('#mkOrder'); await w(); await p.click('.ask #askYes'); await saved();
  const c9=await one("select sales_rep,site_mgr from cases where id='CT9'");
  ok('発注を作ると、施工管理が空なら、発注した人（hq）が入る', c9.sales_rep==='hq'&&c9.site_mgr==='hq'&&(await q("select 1 from orders where case_id='CT9'")).length===1, c9);
  const sh=await T('.ob');
  ok('台帳の発注書に、営業担当と施工管理の名前が載る', sh.includes('営業担当 hq')&&sh.includes('施工管理 hq'), sh.slice(0,160));
  await p.click('.ask #askNo').catch(()=>{}); await w();
  const o9=await one("select id,token from orders where case_id='CT9'"); await q("update orders set st='送付済' where id=$1",[o9.id]);
  const v=await b.newPage({viewport:{width:900,height:1000}}); v.on('pageerror',e=>errs.push(e.message));
  await v.goto('http://localhost:8787/order.html?t='+o9.token); await v.waitForTimeout(1500);
  const vt=((await v.textContent('#sheet'))||'').replace(/\s+/g,' ');
  ok('業者の発注書にも、営業担当と施工管理の名前が載る', vt.includes('営業担当')&&vt.includes('施工管理')&&(vt.match(/hq/g)||[]).length>=2, vt.slice(0,200));
  await v.screenshot({path:__dirname+'/tanto2.png'}); await v.close();
  // 新しい案件の画面に営業担当
  await p.evaluate(()=>{ tab='ledger'; render(); newCaseForm(); }); await w();
  ok('新しい案件の画面に「営業担当」の欄がある（空でも作れる）', !!(await p.$('#ncRep')));
  await p.click('.ask #askNo'); await w();
  // 月次 → 担当ごと
  await p.evaluate(()=>{ tab='pl'; plView='担当'; repBy='rep'; render(); }); await w();
  const mt=await T('#repMonthT'), yt=await T('#repYearT');
  ok('月次に「担当ごと」。営業担当ごとに、今月の件数・売上・原価・粗利・粗利率が出る', mt.includes('hq')&&mt.includes('160,000')&&mt.includes('90,000')&&mt.includes('70,000')&&mt.includes('43.8%')&&mt.includes('見本太郎')&&mt.includes('80,000'), mt.slice(0,200));
  ok('年度の表：担当ごとに12か月と年度の合計', yt.includes('年度の売上')&&yt.includes('160,000')&&yt.includes('合計'), yt.slice(-120));
  const tt=await T('#repTotalT');
  ok('その下に「年度の合計」：件数・売上・粗利率と、予算との差額・期日・事故と苦情', tt.includes('予算との差額')&&tt.includes('期日を守った割合')&&tt.includes('事故・苦情')&&tt.includes('hq')&&tt.includes('見本太郎'), tt.slice(0,160));
  const hd=await T('#repMonthT thead'), hr=await p.$$eval('#repMonthT tbody tr',a=>a.map(r=>r.textContent.replace(/\s+/g,' ')));
  ok('担当ごとの表に、予算との差額・期日を守った割合・事故と苦情 の列がある', hd.includes('予算との差額')&&hd.includes('期日を守った割合')&&hd.includes('事故・苦情'), hd);
  ok('営業担当 hq：予算との差額 ＋2,000（＋5,000 と −3,000）、期日は2件のうち1件（50%）', hr[0].includes('2,000')&&hr[0].includes('50%')&&hr[0].includes('1/2'), hr[0]);
  // 事故・苦情を記録する
  await p.evaluate(()=>openCasePage('CT2','案件情報')); await w();
  ok('案件情報に「事故・苦情」の欄がある（最初は記録なし）', (await T('#trCard')).includes('記録なし'));
  await p.selectOption('#trK','苦情'); await p.fill('#trT','近隣から騒音の苦情。作業時間を変更して対応'); await p.click('#trAdd'); await saved();
  const tr=(await one("select troubles from cases where id='CT2'")).troubles;
  ok('事故・苦情を記録できる（日付・種類・内容・入れた人）', tr.length===1&&tr[0].k==='苦情'&&tr[0].t.includes('騒音')&&!!tr[0].d&&tr[0].by==='hq', tr);
  await p.evaluate(()=>{ tab='pl'; plView='担当'; repBy='rep'; render(); }); await w();
  ok('記録すると、担当ごとの表の「事故・苦情」に件数が出る', /1\s*$/.test((await p.$$eval('#repMonthT tbody tr',a=>a.map(r=>r.textContent.replace(/\s+/g,' ').trim())))[0]), await T('#repMonthT tbody tr'));
  await p.click('[data-repby="mgr"]'); await w();
  const mg=await T('#repMonthT');
  ok('「施工管理」に切り替えると、施工管理ごとの表になる（未設定も出る）', mg.includes('見本太郎')&&mg.includes('100,000')&&mg.includes('（未設定）'), mg.slice(0,200));
  await p.click('[data-repby="rep"]'); await w(); await p.screenshot({path:__dirname+'/tanto.png',fullPage:true});
  // 自社（社内の仕事）の案件は、担当ごとの件数・売上に数えない
  await q("insert into clients(id,name,full_name) values ('CLOWN','見本の自社','見本の自社')");
  await q("insert into cases(id,client,prop,kind,st,live,sales,done,plan,sales_rep,site_mgr) values ('CT8','見本の自社','社内作業の見本','その他','完工',true,7777,current_date,current_date,'hq','hq')");
  await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1300); await p.evaluate(()=>{ tab='pl'; plView='担当'; repBy='rep'; render(); }); await w();
  ok('印を付ける前は、社内作業の案件も数える', (await T('#main')).includes('社内作業の見本'));
  await p.evaluate(()=>{ tab='client'; klId='CLOWN'; klTab=KLTABS[0]; render(); }); await w();
  await p.evaluate(()=>{ if(!document.querySelector('[data-klf="own"]')){ klTab=KLTABS.find(t=>/基本|情報|設定/.test(t))||KLTABS[1]; render(); } }); await w();
  await p.check('[data-klf="own"]'); await saved();
  ok('顧客のページで「自社」の印を付けられる', (await one("select own from clients where id='CLOWN'")).own===true);
  await p.evaluate(()=>{ tab='pl'; plView='担当'; repBy='rep'; render(); }); await w();
  const mo=await T('#main');
  ok('自社の顧客の案件は、担当ごとの表に出ない（件数・売上に数えない）。数えない件数は上に出る', !mo.includes('社内作業の見本')&&!mo.includes('7,777')&&mo.includes('自社（社内）の案件 1件は数えない'), mo.slice(0,200));
  // 管理者でない人：自分の分だけ
  await p.evaluate(()=>{ ME.role='staff'; ME.name='見本太郎'; render(); }); await w();
  const st=await T('#repMonthT');
  ok('管理者でない人は、自分の分だけが見える（hq の行は出ない）', st.includes('見本太郎')&&st.includes('80,000')&&!st.includes('160,000')&&(await T('#main')).includes('自分の分だけが見える'), st.slice(0,160));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

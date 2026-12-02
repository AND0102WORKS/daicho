// 案件タイプ（どんな仕事か）と、協力業者の「取引の種類」：設定で足す・名前を変える（./reset.sh のあとに node type.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("insert into cases(id,client,prop,kind,st,live,sales) values ('CY1','日本財託','タイプ見本 101','工事一式','受付',true,0),('CY2','日本財託','タイプ見本 102','清掃のみ','受付',true,0),('CY3','日本財託','タイプ見本 103','鍵交換','受付',true,0),('CY4','日本財託','タイプ見本 104','リフォーム','受付',true,0)");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1800), w=()=>p.waitForTimeout(450);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2000);
  // 新しい案件：呼び名は「案件タイプ」。一覧は5つ
  await p.click('#addCase'); await w();
  const o1=await p.$$eval('#ncKind option',a=>a.map(x=>x.value).filter(Boolean));
  ok('新しい案件の窓：「案件タイプ」と出て、一覧は 原状回復工事一式・清掃・修繕・入居中修繕・リフォーム・その他（鍵交換は無い）', (await T('.ask')).includes('案件タイプ ＊')&&o1.join(',')==='原状回復工事一式,清掃・修繕,入居中修繕,リフォーム,その他', o1);
  await p.keyboard.press('Escape'); await p.evaluate(()=>{ const x=document.querySelector('.ask #askNo'); if(x)x.click(); }); await w();
  // 昔の名前の案件：そのまま見える。役目は読み替える
  const r=await p.evaluate(()=>({a:tRole('工事一式'),b:tRole('清掃のみ'),c:tRole('鍵交換'),d:tRole('清掃・修繕'),sel:(()=>{ selCase='CY3'; render(); const s=document.querySelector('select[data-f="kind"]'); return s?s.value:''; })()}));
  ok('昔の名前（工事一式・清掃のみ・鍵交換）の案件は、名前がそのまま出て、中の動きは今のタイプと同じ', r.a==='full'&&r.b==='clean'&&r.c==='clean'&&r.d==='clean'&&r.sel==='鍵交換', r);
  await p.evaluate(()=>{ selCase=null; render(); }); await w();
  // 設定 → 案件タイプ
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="案件タイプ"]'); await w();
  let t=await T('#main');
  ok('設定 → 案件タイプ：5つが並ぶ。台帳が中で使う3つは消せない。昔の名前の案件の件数が出る', (await p.$$('#tRows .strow')).length===5&&(await p.$$('[data-tydel]')).length===2&&t.includes('工事一式 1件')&&t.includes('清掃のみ 1件')&&t.includes('鍵交換 1件'), t.slice(0,120));
  await p.screenshot({path:__dirname+'/type1.png'});
  await p.click('#tyFix'); await saved();
  const k=await q("select id,kind from cases where id in ('CY1','CY2','CY3') order by id");
  ok('「今の名前に付け替える」：工事一式 → 原状回復工事一式、清掃のみ・鍵交換 → 清掃・修繕', k.map(x=>x.kind).join(',')==='原状回復工事一式,清掃・修繕,清掃・修繕', k);
  // 足す・名前を変える・並べ替える
  await p.click('#tyAdd'); await w(); await p.fill('#tRows .strow:last-child .tyn','定期清掃');
  await p.fill('#tRows .strow[data-tyi="3"] .tyn','リノベーション');
  await p.click('#tRows .strow[data-tyi="5"] [data-tymv="-1"]'); await w();
  await p.click('#tySave'); await saved();
  const st=(await one("select value from settings where key='case_types'")).value;
  ok('足す・名前を変える・並べ替えるを保存できる。名前を変えたタイプの案件も一緒に変わる', st.map(x=>x.n).join(',')==='原状回復工事一式,清掃・修繕,入居中修繕,リノベーション,定期清掃,その他'&&st[0].k==='full'&&(await one("select kind from cases where id='CY4'")).kind==='リノベーション', st);
  // 使っているタイプは消せない
  await p.click('#tRows .strow[data-tyi="3"] [data-tydel]'); await w();
  ok('使っているタイプは消せない', (await T('#toast')).includes('消せない')&&(await p.$$('#tRows .strow')).length===6);
  await p.click('#tRows .strow[data-tyi="4"] [data-tydel]'); await w(); await p.click('#tySave'); await saved();
  ok('使っていないタイプは消せる', (await one("select value from settings where key='case_types'")).value.length===5);
  await p.reload(); await p.waitForTimeout(2000); await p.evaluate(()=>{ tab='ledger'; render(); }); await w(); await p.click('#addCase'); await w();
  ok('読み直しても、新しい案件の窓に設定した一覧が出る', (await p.$$eval('#ncKind option',a=>a.map(x=>x.value).filter(Boolean))).join(',')==='原状回復工事一式,清掃・修繕,入居中修繕,リノベーション,その他');
  await p.evaluate(()=>{ const x=document.querySelector('.ask #askNo'); if(x)x.click(); }); await w();
  // 協力業者の「取引の種類」
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="職種"]'); await w();
  ok('設定 → 職種 の下に「取引の種類」：外注・社内・材料・仕入先・経費', (await p.inputValue('#vtList'))==='外注、社内、材料・仕入先、経費');
  await p.fill('#vtList','外注、社内、材料・仕入先、経費、リース'); await p.click('#vtSave'); await saved();
  ok('取引の種類を足して保存できる', (await one("select value from settings where key='vendor_types'")).value.join(',')==='外注,社内,材料・仕入先,経費,リース');
  const vid='V1';
  await p.click('#tabs [data-t="vendor"]'); await w(); await p.click('tr[data-vn="長沼俊介"] td.nm'); await w(); await p.click('[data-vptab="基本情報"]'); await w();
  ok('業者のページ：「取引の種類」で選べる（足した種類も出る）', (await T('#main')).includes('取引の種類')&&(await p.$$eval('[data-vf="type"] option',a=>a.map(o=>o.value))).join(',')==='外注,社内,材料・仕入先,経費,リース');
  await p.selectOption('[data-vf="type"]','材料・仕入先'); await saved();
  ok('取引の種類が保存される', (await one("select type from vendors where id=$1",[vid])).type==='材料・仕入先');
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

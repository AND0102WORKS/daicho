// アフター対応の第2段：ステータスを設定で変える・「待ち」が長いと黄・発注書の見出し「アフター対応依頼」・対応の日数／写真の区分の「社内だけ」（./reset.sh のあとに node after2.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  const VT='tokafter200000000000001', OT1='ordtokafter20000000001', OT2='ordtokafter20000000002';
  await q("update vendors set token=$1, active=true where id='V1'",[VT]);
  await q("update procs set who='長沼俊介', start_date=current_date+2 where id='P1'");
  await q("update cases set sales_rep='hq', site_mgr='hq', st='完工', done=current_date, plan=current_date where id='C1302'");
  // 手直しの連絡が来る前の発注（OA1）と、来たあとの発注（OA2）
  await q("insert into orders(id,no,case_id,who,kind,start_date,st,token,created_at) values ('OA1','AW-H9101','C1302','長沼俊介','清掃',current_date-40,'送付済',$1,now()-interval '40 days'),('OA2','AW-H9102','C1302','長沼俊介','清掃',current_date+2,'送付済',$2,now())",[OT1,OT2]);
  await q("insert into afters(id,case_id,kind,note,recv_date,contact_date,st,st_at,rep,done_date) values ('AFw','C1302','手直し','部材を待っている',current_date-30,current_date-29,'部材の入荷待ち',current_date-20,'hq',null),('AFd','C1302','手直し','済んだ手直し',current_date-10,current_date-10,'報告済み',current_date-6,'hq',current_date-6)");
  // 写真：現地調査（スタッフ）と、その他（スタッフ）と、その他（業者本人）
  await q("insert into photos(case_id,proc_id,who,cat,phase,path) values ('C1302','','スタッフ','現地調査','','staff/C1302/a2.jpg'),('C1302','','スタッフ','その他','','staff/C1302/b2.jpg'),('C1302','P1','長沼俊介','その他','','x/P1/c2.jpg')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1600,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1700), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  // 「待ち」のまま14日以上は黄
  await p.click('#tabs [data-t="after"]'); await w();
  ok('「待ち」のまま14日たつと、黄で「待ちのまま20日。相手に確かめる」。上の「待ち」の数には入ったまま', (await T('tr[data-af="AFw"]')).includes('待ちのまま20日。相手に確かめる')&&!!(await p.$('tr[data-af="AFw"] .afal.warn'))&&(await T('.kpi')).replace(/\s/g,'').includes('待ち（返事・部材・連絡）1件'), (await T('tr[data-af="AFw"]')).slice(0,120));
  await p.selectOption('tr[data-af="AFw"] [data-aff="st"]','保留（連絡が取れない）'); await saved();
  const sa=await one("select st, st_at=current_date t from afters where id='AFw'");
  ok('ステータスを変えると、変えた日が入り、待ちの日数は数え直す', sa.st==='保留（連絡が取れない）'&&sa.t===true&&(await T('tr[data-af="AFw"]')).includes('入居者と連絡が取れたら'), sa);
  // 設定 → ステータス の下
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="ステータス"]'); await w();
  ok('設定 → ステータス の下に「アフター対応のステータス」：12個。台帳が中で使う5つは消せない', (await p.$$('#afRows .strow')).length===12&&(await p.$$('#afRows [data-afdel]')).length===7&&(await p.$$('#afRows .afw:checked')).length===3);
  await p.fill('#afRows .strow[data-afi="0"] .afn','受け付けた'); await p.fill('#afRows .strow[data-afi="10"] .afn','保留');
  await p.click('#afStAdd'); await w(); await p.fill('#afRows .strow:last-child .afn','オーナーの返事待ち'); await p.check('#afRows .strow:last-child .afw');
  await p.click('#afRows .strow[data-afi="7"] [data-afdel]'); await w();   // 対応中（使っていない）を消す
  await p.click('#afStSave'); await saved();
  const sv=(await one("select value from settings where key='after_sts'")).value;
  ok('名前を変える・足す（待ちの印つき）・消すを保存できる。名前を変えた状態のアフター対応も一緒に変わる', sv.length===12&&sv[0].n==='受け付けた'&&sv[0].k==='new'&&sv[11].n==='オーナーの返事待ち'&&sv[11].k==='wait'&&!sv.some(x=>x.n==='対応中')&&(await one("select st from afters where id='AFw'")).st==='保留', sv.map(x=>x.n));
  await p.click('#tabs [data-t="after"]'); await w();
  await p.selectOption('tr[data-af="AFw"] [data-aff="st"]','オーナーの返事待ち'); await saved();
  ok('足した「待ち」のステータスも、待ちとして出る', !!(await p.$('tr[data-af="AFw"] .afal.wait'))&&(await T('tr[data-af="AFw"]')).includes('待っている'));
  await p.click('#afAdd'); await w(); const prop=(await one("select prop from cases where id='C1302'")).prop;
  await p.fill('#afCaseQ',prop+'　〔C1302〕'); await p.fill('#afNote','名前を変えたあとの手直し'); await p.click('.ask #askYes'); await saved();
  const an=await one("select id,st from afters where note like '名前を変えた%'");
  ok('名前を変えたあとも、新しい手直しは最初のステータス（受け付けた）で入り、「連絡した」で次へ進む', an.st==='受け付けた');
  await p.click(`[data-afcontact="${an.id}"]`); await saved();
  ok('「連絡した」→ 1次連絡済み', (await one("select st from afters where id=$1",[an.id])).st==='1次連絡済み');
  // 発注書の見出し
  await p.evaluate(()=>orderSheet('OA2')); await w();
  const h2=await T('#osTitle'); await p.evaluate(()=>{ document.querySelectorAll('.ask').forEach(x=>x.remove()); orderSheet('OA1'); }); await w();
  const h1=await T('#osTitle'); await p.evaluate(()=>document.querySelectorAll('.ask').forEach(x=>x.remove()));
  ok('台帳の発注書：手直しの連絡のあとに作った発注は「アフター対応依頼」、その前の発注は「発 注 書」のまま', h2==='アフター対応依頼'&&h1==='発 注 書', {h1,h2});
  const o=await b.newPage({viewport:{width:900,height:1000}}); o.on('pageerror',e=>errs.push(e.message));
  await o.goto('http://localhost:8787/order.html?t='+OT2); await o.waitForTimeout(1500); const oh2=await o.textContent('h1');
  await o.goto('http://localhost:8787/order.html?t='+OT1); await o.waitForTimeout(1500); const oh1=await o.textContent('h1'); await o.close();
  ok('業者の発注書のページも同じ：「アフター対応依頼」／「発注書」', oh2==='アフター対応依頼'&&oh1==='発注書', {oh1,oh2});
  // 対応にかかった日数
  await p.evaluate(()=>{ tab='pl'; plView='担当'; repBy='rep'; render(); }); await w();
  const tt=await T('#repTotalT');
  ok('月次の「担当ごと」：年度の合計に「アフター対応の日数」（済んだ手直し＝4日で対応・1件）', tt.includes('アフター対応の日数')&&tt.includes('4.0日1件'), tt.slice(0,260));
  // 写真の区分の「社内だけ」
  const ph=async()=>p.evaluate(async t=>{ const r=await sb.functions.invoke('case-photos',{body:{token:t,proc:'P1'}}); return ((r.data||{}).photos||[]).map(x=>x.cat+(x.mine?'*':'')).sort().join(','); },VT);
  const idOf=async pa=>(await one("select id from photos where path=$1",[pa])).id;
  const get=async id=>p.evaluate(async u=>(await fetch(u)).status,`http://localhost:8787/functions/v1/case-photos?t=${VT}&p=P1&i=${id}`);
  ok('はじめは、業者に全部の区分の写真が見える', (await ph())==='その他,その他*,現地調査', await ph());
  await p.evaluate(()=>{ tab='master'; mTab='フォルダ'; render(); }); await w();
  const oi=await p.$$eval('#pRows .pn',a=>a.findIndex(x=>x.value==='その他'));
  await p.selectOption(`#pRows .frow[data-pi="${oi}"] .psel`,'1'); await p.click('#pSave'); await saved();
  ok('設定 → ファイル・写真：写真の区分ごとに「社内だけ」を選んで保存できる', (await one("select value from settings where key='photo_cats'")).value.find(x=>x.n==='その他').hide===true);
  ok('「社内だけ」の区分の写真は、業者に渡らない（本人が入れた写真は見える）', (await ph())==='その他*,現地調査', await ph());
  ok('画像そのものも渡らない（スタッフの「その他」は 404。現地調査と、本人の写真は取れる）', (await get(await idOf('staff/C1302/b2.jpg')))===404&&(await get(await idOf('staff/C1302/a2.jpg')))!==403&&(await one("select 1 ok from photos where path='x/P1/c2.jpg'")).ok===1);
  const v=await b.newPage({viewport:{width:390,height:900}}); v.on('pageerror',e=>errs.push(e.message));
  await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1500);
  const vc=await v.evaluate(()=>PCATS.join(','));
  ok('業者ページ：写真を入れる区分に「その他」が出ない', !vc.split(',').includes('その他')&&vc.includes('現地調査'), vc);
  await v.close();
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

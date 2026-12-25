// 顧客（管理会社）ごとの共通ファイル：顧客のページの「ファイル」のタブ。業者に見えるフォルダのものは、その顧客の全部の案件で業者ページの詳細に出る（./reset.sh のあとに node kfile.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  const VT='tokkfile000000000000001', VO='tokkfile000000000000002';
  await q("update vendors set token=$1, active=true where id='V1'",[VT]);
  const v1=(await one("select name from vendors where id='V1'")).name;
  await q("insert into vendors(id,name,full_name,type,token,active) values ('VK9','関係ない業者','関係ない業者','外注',$1,true)",[VO]);
  const cl=await one("select id,name from clients where name='日本財託'");
  await q("insert into clients(id,name) values ('CLK9','見本べつ管理') on conflict do nothing");
  await q("insert into cases(id,client,client_id,prop,kind,st,live,sales) values ('CK1','日本財託',$1,'見本きょうつう 101','工事一式','受注',true,1000),('CK9','見本べつ管理','CLK9','見本べつ 202','工事一式','受注',true,1000)",[cl.id]);
  await q("insert into procs(id,case_id,kind,who,vendor_id,start_date,end_date) values ('PK1','CK1','内装',$1,'V1',current_date+2,current_date+2),('PK9','CK9','内装','関係ない業者','VK9',current_date+2,current_date+2)",[v1]);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1400,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1800);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  await p.evaluate(id=>{ tab='client'; klId=id; klTab='基本情報'; render(); },cl.id); await w();
  ok('顧客のページに「ファイル」のタブ', !!(await p.$('[data-kltab="ファイル"]')));
  await p.click('[data-kltab="ファイル"]'); await saved();
  ok('フォルダが並ぶ（設定のフォルダ）。図面は業者に見える', !!(await p.$('.kfold[data-kfold="図面"].sh'))&&!!(await p.$('.kfold[data-kfold="その他"]:not(.sh)')));
  const up=async(kind,name,body)=>{ await p.setInputFiles(`.kfin[data-k="${kind}"]`,{name,mimeType:'text/plain',buffer:Buffer.from(body)}); await saved(); };
  await up('図面','施工の決まり.txt','kimari'); await up('その他','社内のメモ.txt','shanai');
  const rows=await q("select id,kind,name,share,path from client_files where client_id=$1 order by created_at",[cl.id]);
  ok('入れたファイルが登録される（図面＝見える・その他＝社内だけ）', rows.length===2&&rows[0].share===true&&rows[1].share===false&&rows[0].path.startsWith(`staff/client/${cl.id}/files/`), rows.map(r=>[r.kind,r.share]));
  ok('一覧に出る', (await p.$$eval('.kfold[data-kfold="図面"] .kfn',a=>a.map(x=>x.value))).includes('施工の決まり.txt'));
  const [pub,sec]=rows;
  // 案件ページのファイルのタブ
  await p.evaluate(()=>{ tab='case'; cpCase='CK1'; cpTab='ファイル'; render(); }); await saved();
  const ct=await p.textContent('#main, body');
  ok('案件のファイルのタブに「日本財託の共通ファイル」として並ぶ', ct.includes('日本財託の共通ファイル')&&ct.includes('施工の決まり.txt')&&ct.includes('社内のメモ.txt'));
  ok('別の顧客の案件には出ない', await p.evaluate(()=>{ tab='case'; cpCase='CK9'; cpTab='ファイル'; render(); return true; })&&(await p.waitForTimeout(1500),!(await p.textContent('body')).includes('施工の決まり.txt')));
  // 業者ページ
  const mine=(await one("select my_client_files($1,'PK1') j",[VT])).j;
  ok('業者：見えるフォルダのものだけ返る（場所は返らない）', mine.length===1&&mine[0].name==='施工の決まり.txt'&&!mine[0].path, mine);
  ok('業者：その顧客の案件に工程が無い業者には返らない', (await one("select my_client_files($1,'PK1') j",[VO])).j.length===0&&(await one("select my_client_files($1,'PK9') j",[VO])).j.length===0);
  const v=await b.newPage({viewport:{width:390,height:900}}); v.on('pageerror',e=>errs.push(e.message));
  await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1800);
  await v.evaluate(()=>{ const b=document.querySelector('[data-info="PK1"]'); if(b)b.click(); }); await v.waitForTimeout(1800);
  const vt=((await v.textContent('#docBody'))||'').replace(/\s+/g,' ');
  ok('業者ページの詳細に「図面（管理会社の共通）」として出る（依頼元の名前は、初めは業者に出さない）。社内だけのものは出ない', vt.includes('図面（管理会社の共通）')&&!vt.includes('日本財託')&&vt.includes('施工の決まり.txt')&&!vt.includes('社内のメモ'), vt.slice(0,300));
  const get=async(t,pr,f)=>v.evaluate(async u=>{ const r=await fetch(u); return {st:r.status,tx:r.ok?await r.text():''}; },`http://localhost:8787/functions/v1/case-photos?t=${t}&p=${pr}&f=${f}`);
  const g1=await get(VT,'PK1',pub.id), g2=await get(VT,'PK1',sec.id), g3=await get(VO,'PK9',pub.id);
  ok('業者：見えるものは開ける。社内だけは開けない。ほかの顧客の現場の業者も開けない', g1.st===200&&g1.tx==='kimari'&&g2.st===404&&g3.st===404, {g1:g1.st,g2:g2.st,g3:g3.st});
  // 移す・外す
  await p.evaluate(id=>{ tab='client'; klId=id; klTab='ファイル'; render(); },cl.id); await saved();
  await p.selectOption(`tr[data-kf="${sec.id}"] .kfk`,'図面'); await saved();
  ok('「図面」に移すと業者に見えるようになる', (await one("select kind,share from client_files where id=$1",[sec.id])).share===true);
  await p.click(`[data-kfdel="${sec.id}"]`); await saved();
  ok('外すと消える', (await q("select 1 from client_files where id=$1",[sec.id])).length===0&&!(await p.$(`tr[data-kf="${sec.id}"]`)));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ぜんぶ OK':'NG あり'); await c.end(); await b.close(); srv.kill(); process.exit(res.every(Boolean)?0:1);
})();

// 案件ページ：ファイルのタブ（図面・現場資料・見積書・依頼元の発注書）。業者に見せる・見せない（./reset.sh のあとに node file.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  const VT='tokfile0000000000000001', VO='tokfile0000000000000002';
  await q("update vendors set token=$1, active=true where id='V1'",[VT]);
  const v1=(await one("select name from vendors where id='V1'")).name;
  await q("insert into vendors(id,name,full_name,type,token,active) values ('VF9','関係ない業者','関係ない業者','外注',$1,true)",[VO]);
  await q("insert into cases(id,client,prop,kind,st,live,sales) values ('CF9','日本財託','べつの案件 1','工事一式','受注',true,1000)");
  await q("update procs set who=$1, start_date=current_date+2 where id='P1'",[v1]);
  await q("insert into procs(id,case_id,kind,who,start_date) values ('PF9','CF9','内装','関係ない業者',current_date+2)");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1400,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1600), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  const up=async(kind,name,body)=>{ await p.setInputFiles(`.cfin[data-k="${kind}"]`,{name,mimeType:name.endsWith('.pdf')?'application/pdf':'text/plain',buffer:Buffer.from(body)}); await saved(); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>openCasePage('C1302','ファイル')); await saved();
  ok('案件ページに「ファイル」のタブがある（写真の右）', (await p.$$eval('.cptabs button',a=>a.map(x=>x.textContent.trim().replace(/\d+$/,'')).join('|'))).includes('写真|ファイル|完了報告・請求'));
  const fo=await p.$$eval('.cfold',a=>a.map(x=>x.dataset.cfold+':'+x.querySelector('.cfv').textContent.trim()).join(' / '));
  ok('フォルダが5つ。図面・現場資料は「業者・職人に見える」、見積書・依頼元の発注書・その他は「社内だけ」', fo==='図面:業者・職人に見える / 現場資料:業者・職人に見える / 見積書:社内だけ（業者には見えない） / 依頼元の発注書:社内だけ（業者には見えない） / その他:社内だけ（業者には見えない）', fo);
  ok('1個ずつの「見せる」のチェックは無い（フォルダで決まる）', !(await p.$('.cfs'))&&!(await p.$('#cfShare')));
  await up('図面','間取り図.pdf','%PDF-1.4 zumen');
  await up('現場資料','設備の説明.txt','shiryo');
  await up('依頼元の発注書','発注書_日本財託.pdf','%PDF-1.4 hacchu 91500');
  await up('その他','社内メモ.txt','memo');
  let rows=await q("select kind,name,share,path,size,who from case_files where case_id='C1302' order by created_at");
  ok('4個入る。業者に見えるのは、図面・現場資料のフォルダだけ', rows.length===4&&rows.map(r=>r.kind+':'+r.share).join(',')==='図面:true,現場資料:true,依頼元の発注書:false,その他:false', rows.map(r=>r.kind+':'+r.share));
  ok('置き場は staff/<案件>/files/。入れた人と大きさが残る', rows.every(r=>r.path.startsWith('staff/C1302/files/')&&+r.size>0&&!!r.who), rows[0]);
  const inF=async k=>p.$$eval(`.cfold[data-cfold="${k}"] .cfn`,a=>a.map(x=>x.value).join('|'));
  ok('ファイルは、入れたフォルダの中に出る', (await inF('図面'))==='間取り図.pdf'&&(await inF('依頼元の発注書'))==='発注書_日本財託.pdf'&&(await inF('その他'))==='社内メモ.txt'&&(await inF('見積書'))==='');
  // データの置き場の側でも、社内だけのフォルダのファイルは見せられない
  const po=(await one("select id from case_files where kind='依頼元の発注書'")).id;
  await p.evaluate(id=>sb.rpc('staff_set_file',{p_id:id,p_kind:'依頼元の発注書',p_name:'発注書_日本財託.pdf',p_share:true}),po); await p.waitForTimeout(600);
  ok('データの置き場：依頼元の発注書を「見せる」で保存しようとしても、社内だけのまま（フォルダで決まる）', (await one("select share from case_files where id=$1",[po])).share===false);
  // ほかのフォルダに移す：見えるかどうかも一緒に変わる
  const zu=(await one("select id from case_files where kind='図面'")).id, memo=(await one("select id from case_files where kind='その他'")).id;
  await p.selectOption(`tr[data-cf="${memo}"] .cfk`,'現場資料'); await saved();   // 見える方へ移すときは、確かめの窓（自動で「はい」）
  let m=await one("select kind,share from case_files where id=$1",[memo]);
  ok('「その他」→「現場資料」に移すと、業者・職人に見えるようになる', m.kind==='現場資料'&&m.share===true, m);
  await p.selectOption(`tr[data-cf="${memo}"] .cfk`,'見積書'); await saved();
  m=await one("select kind,share from case_files where id=$1",[memo]);
  ok('「見積書」に移すと、社内だけに戻る', m.kind==='見積書'&&m.share===false&&(await inF('見積書'))==='社内メモ.txt', m);
  await p.fill(`tr[data-cf="${zu}"] .cfn`,'間取り図（1LDK）.pdf'); await p.keyboard.press('Tab'); await saved();
  ok('名前を直せる', (await one("select name from case_files where id=$1",[zu])).name==='間取り図（1LDK）.pdf');
  await p.screenshot({path:__dirname+'/file.png'});
  // 業者ページ：その案件の工程を持つ業者には、見せるファイルだけが出る
  const v=await b.newPage({viewport:{width:390,height:900},deviceScaleFactor:2}); v.on('pageerror',e=>errs.push(e.message));
  const mine=await one("select my_case_files($1,'P1') j",[VT]);
  ok('業者：見せるファイルだけが返る（図面・現場資料の2個。場所は返らない）', mine.j.length===2&&mine.j.every(f=>!f.path)&&mine.j.map(f=>f.kind).join(',')==='図面,現場資料', mine.j);
  ok('業者：この案件に工程の無い業者には、何も返らない', (await one("select my_case_files($1,'P1') j",[VO])).j.length===0&&(await one("select my_case_files($1,'PF9') j",[VO])).j.length===0);
  await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1500);
  await v.evaluate(()=>{ const b=document.querySelector('[data-info="P1"]'); if(b)b.click(); }); await v.waitForTimeout(1800);
  const vt=((await v.textContent('body'))||'').replace(/\s+/g,' ');
  ok('業者ページ：案件の詳細に、フォルダごと（図面・現場資料）に名前が出る。発注書・社内メモは出ない', vt.includes('図面（1個）')&&vt.includes('現場資料（1個）')&&vt.includes('間取り図（1LDK）.pdf')&&vt.includes('設備の説明.txt')&&!vt.includes('発注書_日本財託')&&!vt.includes('社内メモ'), vt.slice(0,80));
  const get=async(t,pr,f)=>v.evaluate(async u=>{ const r=await fetch(u); return {st:r.status,tx:r.ok?await r.text():''}; },`http://localhost:8787/functions/v1/case-photos?t=${t}&p=${pr}&f=${f}`);
  const g1=await get(VT,'P1',zu), g2=await get(VT,'P1',po), g3=await get(VO,'PF9',zu);
  ok('業者：見せるファイルは開ける。依頼元の発注書は開けない。ほかの業者も開けない', g1.st===200&&g1.tx.includes('zumen')&&g2.st===404&&g3.st===404, {g1:g1.st,g2:g2.st,g3:g3.st});
  await v.screenshot({path:__dirname+'/file2.png',fullPage:true});
  // 外す
  await p.click(`[data-cfdel="${memo}"]`); await saved();
  ok('外すと、一覧から消える', (await q("select 1 from case_files where id=$1",[memo])).length===0&&!(await p.$(`tr[data-cf="${memo}"]`)));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

// 設定 → ファイル・写真：ファイルのフォルダ（業者・職人に見える／社内だけ）と、写真の区分を、足す・消す・名前を変える（./reset.sh のあとに node folder.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  const VT='tokfold0000000000000001';
  await q("update vendors set token=$1, active=true where id='V1'",[VT]);
  const v1=(await one("select name from vendors where id='V1'")).name;
  await q("update procs set who=$1, start_date=current_date+2 where id='P1'",[v1]);
  await q("insert into case_files(case_id,kind,name,path,share) values ('C1302','図面','zu.pdf','staff/C1302/files/zu.pdf',true),('C1302','その他','memo.txt','staff/C1302/files/memo.txt',false),('C1302','現場資料','shi.txt','staff/C1302/files/shi.txt',true)");
  await q("insert into photos(case_id,proc_id,who,cat,phase,path) values ('C1302','','スタッフ','リペア','前','staff/C1302/r1.jpg')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1400,height:1000},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(500), saved=()=>p.waitForTimeout(1600), T=async s=>((await p.textContent(s))||'').replace(/\s+/g,' ');
  const fn=()=>p.$$eval('#fRows .frow',a=>a.map(r=>r.querySelector('.fn').value+(r.querySelector('.fs').value==='1'?'○':'×')).join(','));
  const pn=()=>p.$$eval('#pRows .frow',a=>a.map(r=>r.querySelector('.pn').value+(r.querySelector('.pp').checked?'◎':'')).join(','));
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>{ tab='master'; mTab='フォルダ'; render(); }); await w();
  ok('設定に「ファイル・写真」のタブがある', (await T('#main .bseg')).includes('ファイル・写真'));
  ok('フォルダの最初の一覧：図面・現場資料は見える、ほかは社内だけ', (await fn())==='図面○,現場資料○,見積書×,依頼元の発注書×,その他×', await fn());
  ok('写真の区分の最初の一覧：9つ。前後を分けるのは6つ', (await pn())==='現地調査,清掃◎,クロス貼替◎,リペア◎,水道設備◎,電気設備◎,その他,完了検査,是正◎', await pn());
  // フォルダ：足す・名前を変える・見える／社内だけ を変える・消す
  await p.click('#fAdd'); await w(); await p.fill('#fRows .frow:last-child .fn','契約書');
  await p.fill('#fRows .frow[data-fi="0"] .fn','図面・間取り');                       // 名前を変える
  ok('見える／社内だけ は、2つから選ぶ形（チェックではない）', (await p.$$eval('#fRows .frow[data-fi="4"] .fs option',o=>o.map(x=>x.textContent).join('|')))==='社内だけ（業者には見えない）|業者・職人に見える'&&(await p.inputValue('#fRows .frow[data-fi="4"] .fs'))==='0');
  await p.selectOption('#fRows .frow[data-fi="4"] .fs','1');                            // その他 → 見える
  await p.click('#fRows .frow[data-fi="1"] [data-fdel]'); await w();                    // 現場資料 を消す
  ok('保存を押すまでは、何も変わらない', (await q("select 1 from settings where key='file_folders'")).length===0);
  await p.click('#fSave'); await saved();
  const st=(await one("select value from settings where key='file_folders'")).value;
  ok('保存：フォルダの一覧が残る（図面・間取り／見積書／依頼元の発注書／その他／契約書）', st.map(x=>x.n+(x.share?'○':'×')).join(',')==='図面・間取り○,見積書×,依頼元の発注書×,その他○,契約書×', st);
  const cf=await q("select name,kind,share from case_files order by name");
  ok('名前を変えたフォルダのファイルは一緒に移る。見える／社内だけ も付け直る。消したフォルダのファイルは残り、社内だけになる',
    cf.find(x=>x.name==='zu.pdf').kind==='図面・間取り'&&cf.find(x=>x.name==='zu.pdf').share===true&&cf.find(x=>x.name==='memo.txt').share===true&&cf.find(x=>x.name==='shi.txt').kind==='現場資料'&&cf.find(x=>x.name==='shi.txt').share===false, cf);
  await p.evaluate(()=>openCasePage('C1302','ファイル')); await saved();
  const fo=await p.$$eval('.cfold',a=>a.map(x=>x.dataset.cfold+':'+(x.classList.contains('sh')?'○':'×')).join(','));
  ok('案件ページ：新しいフォルダの並びで出る。消したフォルダのファイルは「フォルダなし」に出る', fo==='図面・間取り:○,見積書:×,依頼元の発注書:×,その他:○,契約書:×,（フォルダなし）:×', fo);
  ok('業者には、見えるフォルダのファイルだけ（図面・間取り と その他）', (await one("select my_case_files($1,'P1') j",[VT])).j.map(f=>f.name).sort().join(',')==='memo.txt,zu.pdf');
  await p.screenshot({path:__dirname+'/folder2.png'});
  // 写真の区分：足す・名前を変える・前後を分ける
  await p.evaluate(()=>{ tab='master'; mTab='フォルダ'; render(); }); await w();
  await p.click('#pAdd'); await w(); await p.fill('#pRows .frow:last-child .pn','残置物'); await p.check('#pRows .frow:last-child .pp');
  await p.fill('#pRows .frow[data-pi="3"] .pn','補修');                                  // リペア → 補修
  ok('決まった9つの区分には「消す」が無い。足した区分にはある', !(await p.$('#pRows .frow[data-pi="0"] [data-pdel]'))&&!!(await p.$('#pRows .frow:last-child [data-pdel]')));
  await p.screenshot({path:__dirname+'/folder.png',fullPage:true});
  await p.click('#pSave'); await saved();
  const pc=(await one("select value from settings where key='photo_cats'")).value;
  ok('保存：写真の区分に「残置物」（前後を分ける）が足され、リペアは「補修」になる', pc.length===10&&pc[9].n==='残置物'&&pc[9].ph===true&&pc[3].n==='補修'&&pc[3].k==='repair', pc.map(x=>x.n));
  ok('名前を変えた区分の写真も、一緒に変わる', (await one("select cat from photos where path='staff/C1302/r1.jpg'")).cat==='補修');
  await p.evaluate(()=>openCasePage('C1302','写真')); await saved();
  const m=await T('#main');
  ok('案件ページの写真：「補修 › 施工前」のフォルダに出る。入れられる区分に「残置物 施工前」がある', m.includes('補修')&&m.includes('施工前')&&!!(await p.$('.phin[data-k="残置物"][data-p="前"]'))&&!(await p.$('.phin[data-k="リペア"]')), m.slice(0,120));
  // 業者ページ：写真を入れるときの区分も、設定のとおり
  const v=await b.newPage({viewport:{width:390,height:900},deviceScaleFactor:2}); v.on('pageerror',e=>errs.push(e.message));
  await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1800);
  const vc=await v.evaluate(()=>({cats:PCATS.join(','),ph:PHASED.join(','),rep:catOfKind('リペア補修'),fix:phLabel(PCK.fix,'前')}));
  ok('業者ページ：区分の一覧が設定のとおり（補修・残置物）。補修の職種は「補修」が最初に選ばれる', vc.cats==='現地調査,清掃,クロス貼替,補修,水道設備,電気設備,その他,完了検査,是正,残置物'&&vc.ph.includes('残置物')&&vc.rep==='補修'&&vc.fix==='是正前', vc);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

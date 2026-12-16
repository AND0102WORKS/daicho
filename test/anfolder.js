// 案件ページ：ファイルのタブで、その案件だけのフォルダを作る・名前と見え方を変える・消す（./reset.sh のあとに node anfolder.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=async(s,a)=>(await c.query(s,a)).rows, one=async(s,a)=>(await q(s,a))[0];
  const VT='tokanf0000000000000001';
  await q("update vendors set token=$1, active=true where id='V1'",[VT]);
  const v1=(await one("select name from vendors where id='V1'")).name;
  await q("update procs set who=$1, start_date=current_date+2 where id='P1'",[v1]);
  await q("insert into cases(id,client,prop,kind,st,live,sales) values ('CA9','日本財託','べつの案件 2','工事一式','受注',true,1000)");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1400,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const saved=()=>p.waitForTimeout(1600);
  const folders=()=>p.$$eval('.cfold',a=>a.map(x=>x.dataset.cfold+(x.querySelector('.cfown')?'*':'')+':'+(x.classList.contains('sh')?'見':'社')).join(' / '));
  const up=async(kind,name,body)=>{ await p.setInputFiles(`.cfin[data-k="${kind}"]`,{name,mimeType:'text/plain',buffer:Buffer.from(body)}); await saved(); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>openCasePage('C1302','ファイル')); await saved();
  ok('いちばん下に「＋ この案件にフォルダを作る」がある', !!(await p.$('.cfnew[data-cfnew="C1302"]')));
  await p.click('[data-cfnew]'); await p.waitForTimeout(300);
  ok('押すと、名前の欄と見え方（最初は社内だけ）が出る', !!(await p.$('#cfNewRow .cfnewn'))&&(await p.$eval('#cfNewRow .cfnews',s=>s.value))==='0');
  await p.fill('#cfNewRow .cfnewn','図面'); await p.click('[data-cfnewgo]'); await saved();
  ok('全部の案件のフォルダと同じ名前は作れない', (await one("select folders from cases where id='C1302'")).folders==null&&!!(await p.$('#cfNewRow')));
  await p.fill('#cfNewRow .cfnewn','管理会社とのやりとり'); await p.keyboard.press('Enter'); await saved();
  let f=(await one("select folders from cases where id='C1302'")).folders;
  ok('名前を入れて Enter（または「作る」）で、案件に保存される', JSON.stringify(f)==='[{"n":"管理会社とのやりとり","share":false}]', f);
  let fo=await folders();
  ok('フォルダの並びのいちばん下に「この案件だけ」の印つきで出る（社内だけ）', fo.endsWith('その他:社 / 管理会社とのやりとり*:社'), fo);
  await p.screenshot({path:__dirname+'/anfolder1.png'});
  await up('管理会社とのやりとり','やりとり.txt','kanri');
  let r=await one("select id,kind,share from case_files where case_id='C1302' and name='やりとり.txt'");
  ok('作ったフォルダにファイルを入れられる。社内だけ', r&&r.kind==='管理会社とのやりとり'&&r.share===false, r);
  ok('業者には返らない', (await one("select my_case_files($1,'P1') j",[VT])).j.length===0);
  await up('その他','memo.txt','memo');
  ok('ほかのフォルダのファイルの「移す…」の行き先にも出る', (await p.$$eval(`.cfold[data-cfold="その他"] .cfk option`,a=>a.map(x=>x.value))).includes('管理会社とのやりとり'));
  // ほかの案件には出ない
  await p.evaluate(()=>openCasePage('CA9','ファイル')); await saved();
  fo=await folders();
  ok('ほかの案件には出ない', !fo.includes('管理会社'), fo);
  await p.evaluate(()=>openCasePage('C1302','ファイル')); await saved();
  // 名前・見え方を変える
  ok('中にファイルがあるうちは「消す」が出ない', (await p.click('[data-cfed="管理会社とのやりとり"]'),await p.waitForTimeout(300),!(await p.$('[data-cfeddel]'))));
  await p.fill('[data-cfedrow] .cfedn','管理会社'); await p.selectOption('[data-cfedrow] .cfeds','1'); await p.click('[data-cfedgo]'); await saved();
  f=(await one("select folders from cases where id='C1302'")).folders; r=await one("select kind,share from case_files where id=$1",[r.id]);
  ok('名前と見え方を変えると、中のファイルも一緒に移り、業者・職人に見えるようになる', JSON.stringify(f)==='[{"n":"管理会社","share":true}]'&&r.kind==='管理会社'&&r.share===true, {f,r});
  const mine=(await one("select my_case_files($1,'P1') j",[VT])).j;
  ok('業者：見えるにしたフォルダのファイルが返る', mine.length===1&&mine[0].kind==='管理会社', mine);
  fo=await folders(); ok('画面も「業者・職人に見える」に変わる', fo.endsWith('管理会社*:見'), fo);
  // 全部の案件のフォルダ（設定）を保存しても、案件のフォルダのファイルはそのまま
  await p.evaluate(()=>sb.rpc('staff_save_folders',{p_list:fList().map(x=>({n:x.n,share:!!x.share})),p_renames:{}})); await p.waitForTimeout(600);
  r=await one("select kind,share from case_files where case_id='C1302' and name='やりとり.txt'");
  ok('設定のフォルダを保存しても、案件のフォルダのファイルは見えるまま', r.kind==='管理会社'&&r.share===true, r);
  // 1個ずつの直しでも、案件のフォルダの見え方を使う
  const fid=(await one("select id from case_files where case_id='C1302' and name='やりとり.txt'")).id;  // memo.txt はその他のまま
  await p.selectOption(`tr[data-cf="${fid}"] .cfk`,'その他'); await saved();
  r=await one("select kind,share from case_files where id=$1",[fid]);
  ok('「その他」に移すと社内だけに戻る', r.kind==='その他'&&r.share===false, r);
  await p.selectOption(`tr[data-cf="${fid}"] .cfk`,'管理会社'); await saved();
  r=await one("select kind,share from case_files where id=$1",[fid]);
  ok('案件のフォルダに戻すと、また見える', r.kind==='管理会社'&&r.share===true, r);
  await p.selectOption(`tr[data-cf="${fid}"] .cfk`,'その他'); await saved();
  // 空になったら消せる
  await p.click('[data-cfed="管理会社"]'); await p.waitForTimeout(300);
  ok('空になると「消す」が出る', !!(await p.$('[data-cfeddel]')));
  await p.click('[data-cfeddel]'); await saved();
  f=(await one("select folders from cases where id='C1302'")).folders; fo=await folders();
  ok('消すと、案件からなくなる', JSON.stringify(f)==='[]'&&!fo.includes('管理会社'), {f,fo});
  // 案件の行を書き直していない（フォルダは専用の保存だけ）
  await p.waitForTimeout(1500);
  ok('フォルダを変えても、案件のほかの項目は変わらない', (await one("select prop from cases where id='C1302'")).prop!=='');
  // 閲覧だけの人は作れない（データの置き場の側）
  await q("update profiles set role='viewer'");
  const rv=await p.evaluate(()=>sb.rpc('staff_save_case_folders',{p_case:'C1302',p_list:[{n:'x',share:true}],p_renames:{}}).then(r=>r.data));
  await q("update profiles set role='hq'");
  ok('閲覧だけの人は保存できない', rv===-1&&JSON.stringify((await one("select folders from cases where id='C1302'")).folders)==='[]', rv);
  ok('ページのエラーなし', errs.length===0, errs);
  await b.close(); srv.kill(); await c.end();
  console.log(res.every(x=>x)?'ALL OK':'SOME NG'); process.exit(res.every(x=>x)?0:1);
})();

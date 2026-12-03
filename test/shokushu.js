// 職種（工程の区分）：設定で足す・名前を変える・色・並べ替える・消す。名前を変えても、検査・清掃などの特別な動きはそのまま（./reset.sh のあとに node shokushu.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='aa11bb22cc33dd44ee55ff66';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  // 長沼：清掃（主）＋AW検査。検査の工程と、自社施工・内装の明細、内装の工程・単価・備考テンプレートを入れておく
  await q("update vendors set token=$1, active=true, def_kind='清掃', kinds='AW検査' where id='V1'",[VT]);
  await q("insert into cases(id,client,prop,kind,st,live,sales,madori) values ('CK1','日本財託','職種見本 101','工事一式','受注',true,100000,'1K')");
  await q("insert into procs(id,case_id,kind,who,start_date,end_date,amt,ask) values ('PK1','CK1','AW検査','長沼俊介',current_date,current_date,0,'打診中'),('PK2','CK1','内装','FORCE-ONE',current_date,current_date,30000,''),('PK3','CK1','清掃','長沼俊介',current_date,current_date,20000,''),('PK4','CK1','AW検査','長沼俊介',current_date,current_date,0,'')");
  await q("insert into lines(id,case_id,no,name,qty,unit,sell,price,kind) values ('LKA','CK1',1,'巾木の補修',2,'か所',3000,0,'自社施工'),('LKB','CK1',2,'クロス貼替',20,'m2',1200,900,'内装')");
  await q("insert into prices(id,name,kind,unit,price) values ('PRK1','クロス貼替 量産','内装','m2',900)");
  await q(`update clients set tpls='[{"id":"T1","title":"内装の注意","body":"養生をする","kind":"内装","always":false}]' where name='日本財託'`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(2200), w=()=>p.waitForTimeout(450);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2000);
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="職種"]'); await w();
  let t=await T('#main');
  ok('設定 → 職種：今の9個が並ぶ。特別な5つ（現地調査・清掃・検査・自社施工・鍵交換）は消すボタンが無い', (await p.$$('.krow')).length===9&&(await p.$$('[data-kdel]')).length===4&&t.includes('検査カレンダーに出る')&&t.includes('工事のあと・検査の前'));
  const idx=async n=>p.$$eval('.krow .kn',(a,n)=>a.findIndex(x=>x.value===n),n);
  // 使っている職種は消せない（内装）／使っていない職種は消せる（電気設備）
  await p.click(`.krow[data-ki="${await idx('内装')}"] [data-kdel]`); await w();
  ok('使っている職種は消せない', (await T('#toast')).includes('内装')&&(await p.$$('.krow')).length===9);
  await p.click(`.krow[data-ki="${await idx('電気設備')}"] [data-kdel]`); await w();
  // 足す・名前を変える（特別な区分も、ふつうの区分も）
  await p.click('#kAdd'); await w(); await p.fill(`.krow[data-ki="${await idx('')}"] .kn`,'防水');
  await p.fill(`.krow[data-ki="${await idx('AW検査')}"] .kn`,'完了検査');
  await p.fill(`.krow[data-ki="${await idx('自社施工')}"] .kn`,'社内作業');
  await p.fill(`.krow[data-ki="${await idx('内装')}"] .kn`,'内装工事');
  await p.fill(`.krow[data-ki="${await idx('清掃')}"] .kn`,'クリーニング');
  ok('保存するまでは、データベースは変わらない', (await q("select 1 from settings where key='kinds'")).length===0&&(await one("select kind from procs where id='PK1'")).kind==='AW検査');
  await p.screenshot({path:__dirname+'/shokushu1.png'});
  await p.click('#kSave'); await saved();
  const sv=(await one("select value from settings where key='kinds'")).value;
  ok('保存すると、会社の設定に入る（足した・名前を変えた・消した。役目は残る）', sv.some(x=>x.n==='防水'&&!x.k)&&sv.some(x=>x.n==='完了検査'&&x.k==='insp')&&sv.some(x=>x.n==='社内作業'&&x.k==='own')&&sv.some(x=>x.n==='内装工事'&&x.k==='naiso')&&sv.some(x=>x.n==='クリーニング'&&x.k==='clean')&&!sv.some(x=>x.n==='電気設備'), sv.map(x=>x.n));
  const pr=await q("select id,kind from procs where id in ('PK1','PK2','PK3') order by id"), ln=await q("select id,kind from lines where id in ('LKA','LKB') order by id");
  ok('名前を変えた区分の工程・明細も、一緒に変わる', pr[0].kind==='完了検査'&&pr[1].kind==='内装工事'&&pr[2].kind==='クリーニング'&&ln[0].kind==='社内作業'&&ln[1].kind==='内装工事', {pr,ln});
  const vd=await one("select def_kind,kinds from vendors where id='V1'"), prc=await one("select kind from prices where id='PRK1'"), tp=(await one("select tpls from clients where name='日本財託'")).tpls;
  ok('業者の職種・単価表・備考テンプレートも、一緒に変わる', vd.def_kind==='クリーニング'&&vd.kinds==='完了検査'&&prc.kind==='内装工事'&&tp[0].kind==='内装工事', {vd,prc,tp});
  // 名前を変えても、特別な動きはそのまま
  const st=await p.evaluate(()=>({insp:isInsp('完了検査'),staff:isStaffJob('社内作業'),seko:isSeko('内装工事')&&isSeko('防水')&&!isSeko('クリーニング'),can:canInspect(vendorOf('長沼俊介')),
    need:needKinds({memo:'クロス貼替 鍵交換',items:'',kind:'工事一式',keyx:''}), guess:guessKind('クロス貼替'), col:kcol('防水')!=='var(--c-other)', opts:PKINDS.slice()}));
  ok('名前を変えても：検査・社内の作業・工事の扱い、検査を頼める人、文章からの推測は、新しい名前で動く', st.insp&&st.staff&&st.seko&&st.can&&st.need.join()===['内装工事','クリーニング','鍵交換','完了検査'].join()&&st.guess==='内装工事'&&st.col&&st.opts.includes('防水')&&!st.opts.includes('電気設備'), st);
  // 協力業者のページ：新しい一覧でチェックが並ぶ
  await p.evaluate(()=>{ tab='vendor'; vpId='V1'; vpTab='基本情報'; render(); }); await w();
  const vk=await p.$$eval('.vkbox [data-vf="kindOn"]',a=>a.map(x=>x.value+(x.checked?'✓':'')));
  ok('協力業者のページ：職種のチェックが新しい一覧になる（足した職種も選べる）', vk.includes('防水')&&vk.includes('クリーニング✓')&&vk.includes('完了検査✓')&&!vk.includes('電気設備'), vk);
  await p.check('.vkbox [data-vf="kindOn"][value="防水"]'); await saved();
  ok('足した職種を、業者に付けられる', (await one("select kinds from vendors where id='V1'")).kinds.split(',').includes('防水'));
  // 工程の区分の選択肢・順番の注意
  await p.evaluate(()=>{ tab='proc'; pCase='CK1'; render(); }); await w();
  ok('工程を組む：区分の選択肢が新しい一覧になる', (await p.$$eval('#main select option',a=>a.map(o=>o.textContent))).includes('防水'));
  // データベース側：業者ページ用の関数が、役目で見る
  await q("insert into lines(id,case_id,no,name,qty,unit,kind) select 'LKI',case_id,90,'完了検査・写真撮影',1,'式',kind from procs where id='PK1'");
  const ins=await q("select * from my_inspections($1,current_date,current_date)",[VT]), ask=await q("select * from my_ask_items($1)",[VT]);
  ok('DB：名前を変えた検査の工程が「検査」として出る。自社施工の明細の行数も数える', ins.length===2&&ins.every(x=>x.self_lines===1)&&ins.map(x=>x.proc_id).sort().join()==='PK1,PK4', ins);
  ok('DB：検査の打診には、職種が検査（名前を変えたあと）の明細が出る。自社施工の明細は出ない', ask.length===1&&ask[0].items.length===1&&ask[0].items[0].name==='完了検査・写真撮影', ask);
  const kr=await one("select kind_role('hq','完了検査') a, kind_role('hq','防水') b, kind_name('hq','own') c, kind_role('hq','検査') d");
  ok('DB：役目の引き当て（名前を変えた検査＝insp・足した職種＝役目なし・自社施工の今の名前・昔の「検査」＝insp）', kr.a==='insp'&&kr.b===''&&kr.c==='社内作業'&&kr.d==='insp', kr);
  // 業者ページ：検査の工程に、検査用の表示（間取り・自社施工）が出る
  const v=await b.newPage({viewport:{width:390,height:844}}); v.on('pageerror',e=>errs.push('me:'+e.message));
  await v.goto('http://localhost:8787/me.html?s=1&t='+VT); await v.waitForTimeout(2200); await v.click('.bnav [data-m="sched"]'); await v.waitForTimeout(900);
  const vt=(await v.textContent('#list')).replace(/\s+/g,' ');
  ok('業者ページ：名前を変えた検査の工程に、検査用の表示（間取り・自社施工の行数）が出る', vt.includes('完了検査')&&vt.includes('間取り')&&vt.includes('自社施工 1行'), vt.slice(0,260));
  // 読み込み直しても、会社の一覧のまま
  await p.reload(); await p.waitForTimeout(2200);
  ok('読み込み直しても、設定した一覧のまま', await p.evaluate(()=>PKINDS.includes('防水')&&KK.insp==='完了検査'&&KK.own==='社内作業'&&KK.clean==='クリーニング'&&!PKINDS.includes('AW検査')));
  // 歯止め：同じ名前・空の名前・管理者でない人
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="職種"]'); await w();
  await p.fill(`.krow[data-ki="${await idx('防水')}"] .kn`,'鍵交換'); await p.click('#kSave'); await w();
  ok('同じ名前の職種は保存できない', (await T('#toast')).includes('同じ名前')&&await p.evaluate(()=>PKINDS.includes('防水')));
  await p.evaluate(()=>{ ME.role='staff'; kEd=null; render(); }); await w();
  ok('管理者でない人には、保存のボタンが出ない（見るだけ）', !(await p.$('#kSave'))&&(await T('#main')).includes('変えられるのは管理者だけ'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

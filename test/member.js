// 案件のメンバー（見るだけ）：発注していない業者を案件のメンバーに足すと、業者ページの「見るだけ」で案件の詳細・写真・「業者に見せる」ファイルが見られる
// 鍵情報と金額は出ない。写真を入れる所・完了報告は出ない（./reset.sh のあとに node member.js）
const {chromium}=require('playwright');const {spawn,execSync}=require('child_process');const {Client}=require('pg');
const fs=require('fs'), path=require('path'), STORE=path.join(require('os').tmpdir(),'fakesb-storage','reports');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const VT='tokmember00000000000002';
  await q("insert into vendors(id,name,full_name,type,def_kind,token,active) values ('V3','東和設備','東和設備','外注','水道設備',$1,true) on conflict (id) do update set token=$1, active=true",[VT]);
  await q("update cases set addr='東京都江東区豊洲1-1-1', key_info='キーボックス 9876', madori='1K' where id='C1302'");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind,memo) values ('LM1','C1302',1,'ルームクリーニング','全室',1,'式',31234,21234,'清掃','') on conflict do nothing");
  const mk=(p,col)=>{ const f=path.join(STORE,p); fs.mkdirSync(path.dirname(f),{recursive:true}); execSync(`python3 -c "from PIL import Image; Image.new('RGB',(320,240),'${col}').save('${f}')"`); };
  mk('staff/C1302/m1.jpg','#8FB3C9'); mk('staff/C1302/files/zu.jpg','#ffffff');
  await q("insert into photos(id,case_id,proc_id,who,cat,phase,path) values ('PHM1','C1302','','スタッフ','現地調査','','staff/C1302/m1.jpg') on conflict do nothing");
  await q("insert into case_files(id,case_id,kind,name,path,share) values ('CFM1','C1302','図面','間取り図.jpg','staff/C1302/files/zu.jpg',true),('CFM2','C1302','その他','社内メモ.pdf','staff/C1302/files/naisho.pdf',false) on conflict do nothing");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const errs=[]; const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const get=u=>fetch('http://localhost:8787/functions/v1/case-photos?'+u).then(r=>r.status);
  // 業者ページ：まだメンバーでない → 「見るだけ」は出ない
  const v=await b.newPage({viewport:{width:390,height:900}}); v.on('pageerror',e=>errs.push(e.message)); v.on('dialog',x=>x.accept());
  await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1500);
  await v.evaluate(()=>{ CTAB='go'; setMode('cases'); }); await v.waitForTimeout(800);
  ok('メンバーでないうちは「見るだけ」のタブが出ない', !(await v.$('[data-ctab="mem"]')));
  ok('メンバーでないうちは写真を受け取れない', (await get(`t=${VT}&p=M:C1302&i=PHM1`))===404);
  // 台帳：案件ページの概要で足す
  const p=await b.newPage({viewport:{width:1360,height:900}}); p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.click('[data-cpage="C1302"]'); await p.waitForTimeout(1200);
  const card=()=>p.$$eval('.card',xs=>{ const x=xs.find(y=>(y.querySelector('h3')||{}).textContent==='この現場を見られる業者'); return x?x.innerText.replace(/\s+/g,' '):''; });
  let t=await card();
  ok('概要に「この現場を見られる業者」・工程のある業者が自動で並ぶ', t.includes('長沼俊介')&&t.includes('工程あり'), t);
  const opts=await p.$$eval('#cmSel option',a=>a.map(x=>x.textContent));
  ok('足す候補に、工程の無い業者が出る（工程のある業者は出ない）', opts.includes('東和設備')&&opts.includes('FORCE-ONE')&&!opts.includes('長沼俊介'), opts);
  await p.selectOption('#cmSel','V3'); await p.click('[data-cmadd]'); await p.waitForTimeout(1200);
  ok('メンバーに足した（DB）', (await q("select count(*)::int n from case_members where case_id='C1302' and vendor_id='V3'"))[0].n===1);
  t=await card(); ok('一覧に「メンバーに足した（見るだけ）」と外すボタン', t.includes('東和設備')&&t.includes('メンバーに足した')&&!!(await p.$('[data-cmdel="V3"]')), t);
  await p.evaluate(()=>{ const x=[...document.querySelectorAll('.card')].find(y=>(y.querySelector('h3')||{}).textContent==='この現場を見られる業者'); x.scrollIntoView({block:'center'}); });
  await p.screenshot({path:__dirname+'/member1.png'});
  // 業者ページ：見るだけ
  await v.reload(); await v.waitForTimeout(1500); await v.evaluate(()=>{ CTAB='mem'; setMode('cases'); }); await v.waitForTimeout(1000);
  ok('業者ページに「見るだけ」のタブと現場', !!(await v.$('[data-ctab="mem"].on'))&&(await v.textContent('#clist')).includes('プレール・ドゥーク豊洲Ⅱ 608'));
  ok('見るだけのカードに、完了報告・写真を入れるボタンが無い', !(await v.$('#clist [data-rep]'))&&!(await v.$('#clist [data-photo]')));
  await v.screenshot({path:__dirname+'/member2.png'});
  await v.click('#clist [data-info="M:C1302"]'); await v.waitForTimeout(1800);
  const d=(await v.textContent('#docBody')).replace(/\s+/g,' ');
  ok('詳細：住所・作業の内容・見るだけの印', d.includes('東京都江東区豊洲1-1-1')&&d.includes('ルームクリーニング')&&d.includes('見るだけ'), d.slice(0,300));
  ok('詳細：鍵情報と金額は出ない', !d.includes('キーボックス')&&!d.includes('9876')&&!d.includes('31,234')&&!d.includes('21,234')&&!d.includes('21234'));
  ok('詳細：「業者に見せる」ファイルだけ出る', d.includes('間取り図.jpg')&&!d.includes('社内メモ'));
  ok('詳細：写真が実際に表示される', (await v.$$('#infoPh img')).length>=1&&await v.$$eval('#infoPh img',a=>a.every(i=>i.complete&&i.naturalWidth>0)));
  await v.screenshot({path:__dirname+'/member3.png'});
  ok('見せるファイルは受け取れる・見せないファイルは受け取れない', (await get(`t=${VT}&p=M:C1302&f=CFM1`))===200&&(await get(`t=${VT}&p=M:C1302&f=CFM2`))===404);
  // 外す
  await p.click('[data-cmdel="V3"]'); await p.waitForTimeout(1200);
  ok('メンバーから外した（DB）', (await q("select count(*)::int n from case_members where case_id='C1302'"))[0].n===0);
  ok('外したあとは写真を受け取れない', (await get(`t=${VT}&p=M:C1302&i=PHM1`))===404);
  await v.reload(); await v.waitForTimeout(1500); await v.evaluate(()=>{ CTAB='mem'; setMode('cases'); }); await v.waitForTimeout(800);
  ok('外すと業者ページの「見るだけ」も消える', !(await v.$('[data-ctab="mem"]')));
  ok('ページのエラーなし', errs.length===0, errs);
  await b.close(); srv.kill(); await c.end();
  console.log(res.every(Boolean)?'ALL OK':'NG あり'); process.exit(res.every(Boolean)?0:1);
})().catch(e=>{ console.error(e); process.exit(1); });

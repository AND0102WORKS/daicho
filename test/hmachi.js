// 業者ページ：承諾したあとの「発注待ち」と、予定のカレンダー（./reset.sh のあとに node hmachi.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='aa11bb22cc33dd44ee55ff66';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  await q("update vendors set token=$1, active=true, type='外注', sched=false where id='V1'",[VT]);
  await q("update procs set who='' where who='長沼俊介'");   // 見本の工程は外して、この試しの分だけにする
  const mk=(id,prop)=>q("insert into cases(id,client,prop,kind,st,live,sales,addr,key_info) values ($1,'日本財託',$2,'原状回復工事一式','受注',true,50000,'東京都見本区1-2-3','キーボックス 1234')",[id,prop]);
  for(const [i,p] of [['M1','見本かくてい 203'],['M2','見本しょうだくまち 101'],['M3','見本だしん 305'],['M5','見本かり 108'],['M6','見本むかし 501'],['M7','見本すぎた 601']]) await mk(i,p);
  const pr=(id,cs,d,len,o,ask,prog)=>q(`insert into procs(id,case_id,kind,who,start_date,end_date,amt,order_id,ask,prog,ask_at) values ($1,$2,'クロス','長沼俊介',current_date+$3::int,current_date+$3::int+$4::int,30000,$5,$6,$7,now())`,[id,cs,d,len,o||'',ask||'',prog||'']);
  const od=(id,cs,st,pid,d)=>q("insert into orders(id,no,case_id,who,kind,st,token,proc_id,start_date) values ($1,$2,$3,'長沼俊介','クロス',$4,$5,$6,current_date+$7::int)",[id,'AW-H09'+id.slice(1),cs,st,'tok'+id+'000000000000000',pid,d]);
  await pr('Q1','M1',0,1,'O1'); await od('O1','M1','承諾','Q1',0);         // 今日から2日間・確定
  await pr('Q2','M2',2,0,'O2'); await od('O2','M2','送付済','Q2',2);       // 発注書の承諾待ち
  await pr('Q3','M3',3,0,'','打診中');                                       // 日程の相談
  await pr('Q5','M5',4,0,'','','仮');                                        // 仮の予定
  await pr('Q6','M6',-30,0,'','受諾');                                       // 発注書の来ないまま、ずっと前に過ぎた
  await pr('Q7','M7',-3,0,'','受諾');                                        // 発注書の来ないまま、3日前に過ぎた
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const v=await b.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});
  const errs=[], alerts=[]; v.on('pageerror',e=>errs.push(e.message)); v.on('dialog',x=>{ alerts.push(x.message()); x.accept(); });
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); if(!cnd)process.exitCode=1; };
  const T=s=>v.textContent(s).then(t=>t.replace(/\s+/g,' ')), w=(n)=>v.waitForTimeout(n||500);
  const day=n=>{ const d=new Date(); d.setDate(d.getDate()+n); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); };
  await v.goto('http://localhost:8787/me.html?t='+VT); await w(2200);
  // 1) 打診を受ける → 発注待ち
  await v.click('.bnav [data-m="cases"]'); await w();
  ok('案件のタブは5つ（返事する・発注待ち・進行中・報告・過去）', (await v.$$eval('#cchips [data-ctab]',a=>a.map(x=>x.dataset.ctab).join(',')))==='ans,pend,go,rep,past');
  await v.click('#clist [data-ans="Q3|1"]'); await w(1500);
  ok('「受けられる」を押すと「発注待ちに入りました」と出る', alerts.some(x=>x.includes('「発注待ち」に入りました')), alerts);
  await v.click('#cchips [data-ctab="pend"]'); await w(); let t=await T('#clist');
  ok('発注待ち：受けた現場が「発注待ち」の印で出る', t.includes('見本だしん 305')&&t.includes('発注書が届くのを待っています')&&t.includes('まだ確定ではありません'), t.slice(0,200));
  ok('発注待ち：作業日を少し過ぎたものは残り、会社に確かめるよう出る', t.includes('見本すぎた 601')&&t.includes('会社に確認してください'));
  ok('発注待ち：作業日を14日より前に過ぎたものは出さない', !t.includes('見本むかし 501'));
  ok('発注待ちのカードに完了報告のボタンは無い', !(await v.$('#clist .k-pend [data-rep]')));
  await v.click('#cchips [data-ctab="go"]'); await w(); t=await T('#clist');
  ok('進行中には、発注書のある現場だけ（発注待ちは混ざらない）', t.includes('見本かくてい 203')&&!t.includes('見本だしん')&&!t.includes('見本すぎた'), t.slice(0,160));
  // 2) 発注書が届く → 返事する に移る
  await q("insert into orders(id,no,case_id,who,kind,st,token,proc_id,start_date) values ('O3','AW-H0933','M3','長沼俊介','クロス','送付済','tokO3000000000000000','Q3',current_date+3)"); await q("update procs set order_id='O3' where id='Q3'");
  await v.click('#reload'); await w(1500); await v.click('#cchips [data-ctab="ans"]'); await w(); t=await T('#clist');
  ok('発注書が届くと「返事する」に移る（承諾待ち）', t.includes('見本だしん 305')&&t.includes('承諾待ち'));
  await v.click('#cchips [data-ctab="pend"]'); await w();
  ok('「発注待ち」からは消える', !(await T('#clist')).includes('見本だしん'));
  // 3) 予定：月のカレンダー
  await v.click('.bnav [data-m="sched"]'); await w(1200);
  ok('予定を開くと、月のカレンダーが出る', !!(await v.$('#list .cal'))&&(await v.$eval('[data-r].on',x=>x.dataset.r))==='cal');
  const cell=async n=>T(`[data-cd="${day(n)}"]`).catch(()=>'');
  const sameMon=n=>day(n).slice(0,7)===day(0).slice(0,7);
  ok('今日の日に、入っている現場の名前の頭が出る（確定）', (await cell(0)).includes('見本かくて')&&!!(await v.$(`[data-cd="${day(0)}"] .ck-f`)), await cell(0));
  if(sameMon(1)) ok('2日間の現場は、2日目にも出る', (await cell(1)).includes('見本かくて'));
  if(sameMon(2)) ok('発注書の承諾待ちは別の印', !!(await v.$(`[data-cd="${day(2)}"] .ck-w`)));
  if(sameMon(3)) ok('承諾待ちになった打診の現場も出る', (await cell(3)).includes('見本だしん'));
  if(sameMon(4)) ok('仮の予定は灰色の印', !!(await v.$(`[data-cd="${day(4)}"] .ck-k`)));
  if(sameMon(-3)) ok('発注待ちは点線の印', !!(await v.$(`[data-cd="${day(-3)}"] .ck-p`)));
  ok('カレンダーの下に、今日の現場が出る', (await T('#list')).includes('今日')&&(await v.$$('#list .job')).length===1&&(await T('#list .job')).includes('見本かくてい 203'));
  // 日を押す
  const other=sameMon(-3)?-3:sameMon(4)?4:null;
  if(other!==null){ await v.click(`[data-cd="${day(other)}"]`); await w(1000);
    t=await T('#list'); ok('日を押すと、その日の現場だけが下に出る', !!(await v.$(`[data-cd="${day(other)}"].sel`))&&(other<0?t.includes('見本すぎた 601'):t.includes('見本かり 108'))&&(await v.$$('#list .job')).length===1, t.slice(-200));
    if(other<0) ok('予定の一覧でも、発注書の無い外注の現場に「完了報告をする」は出ない', !(await v.$('#list .job [data-rep]'))); }
  // 次の月・前の月
  const m0=await T('.cal .ch b'); await v.click('[data-cm="1"]'); await w(1000); const m1=await T('.cal .ch b');
  ok('「›」で次の月に移る', m0!==m1&&!!(await v.$('#list .cal')), [m0,m1]);
  await v.click('[data-cm="-1"]'); await w(1000); ok('「‹」で戻る', (await T('.cal .ch b'))===m0);
  // 今週の一覧
  await v.click('[data-r="week"]'); await w(1000); t=await T('#list');
  ok('「今週の一覧」に切り替えると、今までの日付順の一覧', !(await v.$('#list .cal'))&&t.includes('全')&&t.includes('見本かくてい 203'));
  await v.click('[data-r="cal"]'); await w(1000); ok('「カレンダー」に戻せる', !!(await v.$('#list .cal')));
  await v.screenshot({path:__dirname+'/hmachi-cal.png',fullPage:true});
  // 4) ホーム：発注待ちは「やること」には入れない
  await v.click('.bnav [data-m="home"]'); await w(); t=await T('#homeView');
  ok('ホームの「いま、やること」に発注待ちは入らない', !t.includes('発注書を待っている'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

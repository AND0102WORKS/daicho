// 案件のステータスの印（まとまり3つの点・何段目か）と、だれが・いつ変えたかの履歴（./reset.sh のあとに node rireki.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const HQ='00000000-0000-0000-0000-0000000000aa';
  await q("update profiles set name='北村' where id=$1",[HQ]);
  await q("select set_config('request.jwt.claim.sub',$1,false)",[HQ]);
  await q("insert into cases(id,client,prop,kind,st,live,sales,sales_rep) values ('RK1','日本財託','履歴見本 101','工事一式','受付',true,0,'北村'),('RK2','日本財託','履歴見本 102','工事一式','受注',true,0,'北村'),('RK3','日本財託','履歴見本 103','工事一式','完工',true,0,'北村')");
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  // データベース：最後に変えた人・日時は、データベースが入れる
  let r=await one("select st_at,st_by,st_why from cases where id='RK1'");
  ok('案件を立てると、最後に変えた人・日時が入る', !!r.st_at&&r.st_by==='北村'&&r.st_why==='', r);
  const at0=r.st_at;
  await q("update cases set memo='メモだけ', st_at='2020-01-01', st_by='だれか' where id='RK1'");
  r=await one("select st_at,st_by from cases where id='RK1'");
  ok('ステータス以外を直しても、最後に変えた人・日時は変わらない（画面の古い値でも上書きされない）', +r.st_at===+at0&&r.st_by==='北村', r);
  await q("update cases set st='現調済', st_why='業者に発注した' where id='RK1'");
  await q("update cases set st='見積提出' where id='RK1'");   // 理由を付け直さない（＝手で）
  r=await one("select st,st_why from cases where id='RK1'");
  ok('理由を付け直さずに変えたら「手で」（前の自動の理由は残らない）', r.st==='見積提出'&&r.st_why==='', r);
  let log=(await one("select case_st_log('RK1') l")).l;
  ok('履歴：新しい順に、立てたとき・変えたときだけ（メモの直しは入らない）', log.length===3&&log[0].to==='見積提出'&&log[1].why==='業者に発注した'&&log[2].new===true&&log.every(x=>x.who==='北村'), log.map(x=>[x.from,x.to,x.why]));
  // ほかのチームのスタッフには見えない
  await q("insert into orgs(id,name) values ('fc_a','Aチーム') on conflict do nothing");
  await q("insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000bb','fa@example.com') on conflict do nothing");
  await q("insert into profiles(id,email,name,org,role) values ('00000000-0000-0000-0000-0000000000bb','fa@example.com','FAの人','fc_a','staff') on conflict (id) do update set org='fc_a', role='staff'");
  await q("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000bb',false)");
  log=(await one("select case_st_log('RK1') l")).l;
  ok('ほかのチーム（所属が違う）のスタッフには、履歴を返さない', Array.isArray(log)&&log.length===0);
  await q("select set_config('request.jwt.claim.sub',$1,false)",[HQ]);
  // 画面
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); let dlgMsg=''; p.on('dialog',x=>{ dlgMsg=x.message(); x.accept(); });
  const saved=()=>p.waitForTimeout(1800), w=()=>p.waitForTimeout(450);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2000);
  const badge=id=>p.$eval(`tr[data-c="${id}"] .ns`,x=>({cls:x.className,txt:x.textContent.replace(/\s+/g,' '),on:x.querySelectorAll('.nsbar s.on').length,all:x.querySelectorAll('.nsbar s').length}));
  const b1=await badge('RK1'), b2=await badge('RK2'), b3=await badge('RK3');
  ok('一覧の印：準備＝p1・工事＝p2・終わり＝p3', /\bp1\b/.test(b1.cls)&&/\bp2\b/.test(b2.cls)&&/\bp3\b/.test(b3.cls), [b1.cls,b2.cls,b3.cls]);
  ok('一覧の印：全10段の何段目か（細い線と 3/10）', b1.txt.includes('3/10')&&b1.on===3&&b1.all===10&&b2.txt.includes('4/10')&&b3.on===8, [b1,b2,b3]);
  ok('一覧の印は、高さが低いまま（行が太らない）', await p.$eval('tr[data-c="RK1"] .ns',x=>x.getBoundingClientRect().height<=34));
  ok('一覧の「変えた」の列：日付と人', (await p.textContent('tr[data-c="RK2"] td.stlast')).includes('北村'));
  // 手で変える
  await p.selectOption('tr[data-c="RK2"] .stsel','発注書送付'); await saved();
  r=await one("select st,st_by,st_why from cases where id='RK2'");
  ok('一覧で手で変える：確かめの窓が出て、だれが変えたかが残る', dlgMsg.includes('履歴見本 102')&&r.st==='発注書送付'&&r.st_by==='北村'&&r.st_why==='', r);
  // 自動で変わる（完工日を入れる）
  await p.evaluate(()=>{ setField('RK2','done','2026-12-08'); render(); }); await saved();
  r=await one("select st,st_why from cases where id='RK2'");
  ok('完工日を入れて自動で変わると、理由が残る', r.st==='完工'&&r.st_why==='完工日を入れた', r);
  // 案件ページ：手で戻す → 履歴
  await p.evaluate(()=>{ tab='case'; cpCase='RK2'; cpTab='概要'; render(); }); await w();
  await p.selectOption('.cphead .stsel','発注書送付'); await saved();
  r=await one("select st,st_why from cases where id='RK2'");
  ok('案件ページの上でも変えられる。手で変えたので理由は空', r.st==='発注書送付'&&r.st_why==='', r);
  ok('案件ページの上：最後に変えた人と「履歴を見る」', (await p.textContent('.cphead .stlast')).includes('が変えた')&&!!(await p.$('[data-sthist]')));
  await p.click('[data-sthist]'); await p.waitForTimeout(2500);
  const rows=await p.$$eval('.cphead .sthist tbody tr',a=>a.map(x=>({t:x.textContent.replace(/\s+/g,' '),back:x.classList.contains('back')})));
  ok('履歴：手・自動・前に戻した、が並ぶ', rows.length===4&&rows[0].back&&rows[0].t.includes('前に戻した')&&rows[0].t.includes('手で')&&rows[1].t.includes('自動：完工日を入れた')&&rows[3].t.includes('案件を立てた'), rows);
  ok('概要のタブにも同じ履歴', (await p.$$('#main .card .sthist tbody tr')).length===4);
  await p.click('[data-sthist]'); await w();
  ok('「履歴を閉じる」で閉じる', !(await p.$('.cphead .sthist')));
  // 見るだけの人：変えられない
  await p.evaluate(()=>{ ME.role='viewer'; tab='ledger'; render(); }); await w();
  ok('見るだけの人には、選べない印だけ', !(await p.$('tr[data-c="RK1"] .stsel'))&&!!(await p.$('tr[data-c="RK1"] .ns')));
  ok('画面のエラーなし', errs.length===0, errs);
  await b.close(); srv.kill(); await c.end();
  console.log(res.every(Boolean)?'ALL OK':'SOME NG'); process.exit(res.every(Boolean)?0:1);
})().catch(e=>{ console.error(e); process.exit(1); });

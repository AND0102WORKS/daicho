// 設定 → 利用者：社内の人を台帳に招待する（足したらすぐ招待の窓・文面・メールで送る・招待済み・もう一度送る・ログインの欄に最初から入る）
// ./reset.sh のあとに node shotai.js
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), w=t=>p.waitForTimeout(t||450);
  await q("insert into settings(org,key,value) values ('hq','co','{\"name\":\"見本工務店\"}') on conflict (org,key) do update set value=excluded.value");
  await p.goto('http://localhost:8787/'); await w(1500);
  await p.evaluate(()=>{ window.open=(u)=>{ window.__opened=u; return null; }; });
  await p.click('#tabs [data-t="master"]'); await w(); await p.click('[data-mtab2="利用者"]'); await w(900);
  ok('足す行のボタンは「足して招待する」', (await T('#uAdd')).includes('足して招待する'));
  await p.fill('#uName','見本 花子'); await p.fill('#uEmail','Hanako@Example.com'); await p.selectOption('#uRole','staff'); await p.click('#uAdd'); await w(1700);
  ok('足すと、そのまま招待の窓が開く', !!(await p.$('#uMsg'))&&(await T('.dlg h4')).includes('見本 花子 さんを台帳に招待する'));
  const msg=await p.inputValue('#uMsg');
  ok('文面：会社名・役割・入り方・本人のアドレス付きのリンク', msg.includes('見本工務店の台帳')&&msg.includes('役割：スタッフ')&&msg.includes('「hanako@example.com」が入っている')&&msg.includes('http://localhost:8787/?u=hanako%40example.com'), msg);
  ok('会社名を決め打ちしない（アンドワークスの名前が出ない）', !/アンドワークス/.test(msg));
  await p.screenshot({path:__dirname+'/shotai1.png'});
  await p.click('#askNo'); await w(900);
  let t=await T('tr[data-uem="hanako@example.com"]');
  ok('やめると、まだ「未招待」で「招待する」が出る', t.includes('未招待')&&t.includes('招待する')&&!(await one("select invited_at from role_presets where email='hanako@example.com'")).invited_at, t);
  await p.click('tr[data-uem="hanako@example.com"] [data-uinvite]'); await w();
  await p.fill('#uMsg',(await p.inputValue('#uMsg'))+'\nよろしくお願いします。');
  await p.click('[data-ugo="mail"]'); await w(1500);
  const op=await p.evaluate(()=>window.__opened||'');
  ok('メールで送る：宛先が本人・直した文面が入る', op.startsWith('mailto:hanako%40example.com?')&&decodeURIComponent(op).includes('よろしくお願いします。'), op.slice(0,80));
  const pr=await one("select invited_at from role_presets where email='hanako@example.com'");
  t=await T('tr[data-uem="hanako@example.com"]');
  ok('送ると「招待済み」・送った日・「もう一度送る」', !!pr.invited_at&&t.includes('招待済み')&&t.includes('に送った')&&t.includes('もう一度送る'), t);
  // 入った人・停止の人には招待のボタンが無い
  await q("insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000c1','old@example.com') on conflict do nothing");
  await q("insert into profiles(id,email,name,org,role) values ('00000000-0000-0000-0000-0000000000c1','old@example.com','入っている人','hq','staff') on conflict (id) do nothing");
  await q("insert into role_presets(email,name,org,role) values ('stop@example.com','やめた人','hq','none')");
  await p.click('[data-mtab2="事業者情報"]'); await w(); await p.click('[data-mtab2="利用者"]'); await w(900);
  ok('利用中の人・停止の人には招待のボタンが無い', !(await p.$('tr[data-uem="old@example.com"] [data-uinvite]'))&&!(await p.$('tr[data-uem="stop@example.com"] [data-uinvite]'))&&(await T('tr[data-uem="old@example.com"]')).includes('利用中'));
  ok('招待済みのまま（読み直しても）', (await T('tr[data-uem="hanako@example.com"]')).includes('招待済み'));
  await p.screenshot({path:__dirname+'/shotai2.png'});
  // 停止で足したときは窓を開かない
  await p.fill('#uName','停止で足す'); await p.fill('#uEmail','x2@example.com'); await p.selectOption('#uRole','none'); await p.click('#uAdd'); await w(1700);
  ok('停止の役割で足したときは招待の窓を開かない', !(await p.$('#uMsg')));
  // DB：管理者でない人は招待済みにできない
  const asUser=async(uid,sql)=>{ await q('begin'); await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]); let r; try{ r=await q(sql); }catch(e){ r={err:e.message}; } await q('rollback'); return r; };
  const a1=await asUser('00000000-0000-0000-0000-0000000000c1',"select staff_user_invited('hanako@example.com')");
  ok('DB：管理者でない人は招待済みにできない', !!a1.err, a1);
  // ログインの画面：招待のリンクから来ると、アドレスが最初から入っている
  const p2=await b.newPage({viewport:{width:900,height:700}}); await p2.addInitScript(()=>{ window.__NOSESSION=true; });
  await p2.goto('http://localhost:8787/?u=hanako%40example.com'); await p2.waitForTimeout(1200);
  const v=await p2.inputValue('#lgEmail').catch(()=>'');
  ok('招待のリンクを開くと、ログインの欄に本人のアドレスが入っている', v==='hanako@example.com', v);
  ok('ログインの欄の見本に会社のアドレスを出さない', (await p2.getAttribute('#lgEmail','placeholder'))==='メールアドレス');
  await p2.screenshot({path:__dirname+'/shotai3.png'});
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

// 新しい版のお知らせ：ページのファイルが置き換わったら「新しい版があります［更新する］」と出る（台帳・業者ページ・発注書）（./reset.sh のあとに node newver.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');const fs=require('fs'),path=require('path'),os=require('os');
const VER=path.join(os.tmpdir(),'fakesb-ver');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  await c.query("update vendors set token='aa11bb22cc33dd44ee55ff66', active=true where id='V1'");
  fs.writeFileSync(VER,'1');
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const errs=[]; const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const p=await b.newPage({viewport:{width:1280,height:800},deviceScaleFactor:2}); p.on('pageerror',e=>errs.push(e.message));
  const v=await b.newPage({viewport:{width:390,height:800},deviceScaleFactor:2}); v.on('pageerror',e=>errs.push('me:'+e.message));
  await p.goto('http://localhost:8787/'); await v.goto('http://localhost:8787/me.html?t=aa11bb22cc33dd44ee55ff66'); await p.waitForTimeout(1800);
  ok('同じ版のあいだは、お知らせは出ない', !(await p.$('#newver'))&&!(await v.$('#newver')));
  await p.evaluate(()=>window.__verCheck()); await p.waitForTimeout(400);
  ok('確かめ直しても、同じ版なら出ない', !(await p.$('#newver')));
  fs.writeFileSync(VER,'2');   // 新しい版が出た
  await p.evaluate(()=>window.__verCheck()); await v.evaluate(()=>window.__verCheck()); await p.waitForTimeout(600);
  ok('新しい版が出ると、台帳の上に「新しい版があります」と「更新する」が出る', (await p.textContent('#newver').catch(()=>'')).includes('新しい版があります')&&!!(await p.$('#newver button')));
  ok('業者ページにも出る', (await v.textContent('#newver').catch(()=>'')).includes('新しい版があります'));
  await p.screenshot({path:__dirname+'/newver1.png'});
  await p.click('#newver button'); await p.waitForTimeout(2000);
  ok('「更新する」を押すと読み込み直し、お知らせは消える', !(await p.$('#newver'))&&await p.evaluate(()=>typeof DB==='object'&&DB.cases.length>0));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  try{ fs.unlinkSync(VER); }catch(e){}
  await c.end(); await b.close(); srv.kill();
})();

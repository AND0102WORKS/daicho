// 業者ページの写真：パソコンから写真をつかんで落としても入る（./reset.sh のあとに node otosu.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='aa11bb22cc33dd44ee55ff66';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  await q("update vendors set token=$1, active=true where id='V1'",[VT]);
  await q("update procs set start_date=current_date, end_date=null, amt=20000, prog='' where id='P1'");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const v=await b.newPage({viewport:{width:1200,height:800},deviceScaleFactor:1});
  const errs=[], alerts=[]; v.on('pageerror',e=>errs.push(e.message)); v.on('dialog',d=>{ alerts.push(d.message()); d.accept(); });
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  await v.goto('http://localhost:8787/me.html?t='+VT); await v.waitForTimeout(1500);
  await v.click('[data-m="sched"]'); await v.waitForTimeout(300);
  // 落とす動きをまねる（files＝[名前, 種類] の並び）
  const drag=(type,files,sel)=>v.evaluate(({type,files,sel})=>{
    const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),ch=>ch.charCodeAt(0));
    const dt=new DataTransfer(); files.forEach(([n,t])=>dt.items.add(new File([png],n,{type:t})));
    const ev=new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt}); (document.querySelector(sel)||document.body).dispatchEvent(ev); return ev.defaultPrevented; },{type,files,sel});
  // 窓が開いていないとき
  ok('写真の窓が開いていないときに落としても、何も起きない（ページも消えない）', (await drag('drop',[['x.png','image/png']],'body'))===true&&(await q("select 1 from photos where proc_id='P1'")).length===0);
  await v.click('.job [data-photo]'); await v.waitForTimeout(800);
  ok('パソコンでは「写真をこの窓に落としても入ります」と出る', await v.$eval('.pickd',x=>getComputedStyle(x).display!=='none'&&x.textContent.includes('落としても')));
  await drag('dragenter',[['a.png','image/png']],'#pm .msheet'); await v.waitForTimeout(100);
  ok('写真を窓の上に持ってくると、点線の枠が出る', !!(await v.$('#pm .msheet.dropon')));
  await v.click('[data-pph="後"]');
  await drag('drop',[['a.png','image/png'],['b.jpg','image/jpeg']],'#pm .msheet'); await v.waitForTimeout(2500);
  let ph=await q("select cat,phase from photos where proc_id='P1'");
  ok('落とすと、選んだときと同じように入る（2枚・いまの区分＝清掃・施工後）', ph.length===2&&ph.every(x=>x.cat==='清掃'&&x.phase==='後'), ph);
  ok('枠は消え、自分の写真に2枚出る', !(await v.$('#pm .msheet.dropon'))&&(await v.$$('#pMine .thumbs img')).length===2);
  await drag('drop',[['c.png','image/png'],['memo.pdf','application/pdf']],'#pm .msheet'); await v.waitForTimeout(2000);
  ph=await q("select 1 from photos where proc_id='P1'");
  ok('写真と PDF を一緒に落とすと、写真だけ入る（3枚）', ph.length===3, ph.length);
  await drag('drop',[['memo.pdf','application/pdf']],'#pm .msheet'); await v.waitForTimeout(600);
  ok('写真でないものだけを落とすと、知らせが出て入らない', alerts.some(a=>a.includes('写真'))&&(await q("select 1 from photos where proc_id='P1'")).length===3, alerts);
  await v.screenshot({path:'otosu.png'});
  // 携帯では案内を出さない
  const m=await b.newPage({viewport:{width:390,height:800},hasTouch:true,isMobile:true}); await m.goto('http://localhost:8787/me.html?t='+VT); await m.waitForTimeout(1500);
  await m.click('[data-m="sched"]'); await m.waitForTimeout(300); await m.click('.job [data-photo]'); await m.waitForTimeout(600);
  ok('携帯では、落とす案内は出ない（今までどおり「＋ 写真を選ぶ」だけ）', await m.$eval('.pickd',x=>getComputedStyle(x).display==='none'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

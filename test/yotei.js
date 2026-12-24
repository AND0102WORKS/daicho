// 職人が業者ページから来月の予定（休み）を出す・今月の休みの希望 → 手配ボードで見る・認める（./reset.sh のあとに node yotei.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='aa11bb22cc33dd44ee55ff66', VT2='bb22cc33dd44ee55ff66aa11';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("update vendors set token=$1, active=true, sched=true where id='V1'",[VT]);    // 長沼：予定を管理する
  await q("update vendors set token=$1, active=true, sched=false where id='V2'",[VT2]);  // FORCE-ONE：管理しない
  const d0=await one("select to_char((now() at time zone 'Asia/Tokyo')::date,'YYYY-MM') m0, to_char(date_trunc('month',(now() at time zone 'Asia/Tokyo')::date)+interval '1 month','YYYY-MM') m1, extract(day from (now() at time zone 'Asia/Tokyo')::date)::int d, extract(day from (date_trunc('month',(now() at time zone 'Asia/Tokyo')::date)+interval '1 month'-interval '1 day'))::int last");
  const M0=d0.m0, M1=d0.m1, LAST=d0.last, DAY=d0.d;
  // 今月の最後の日に、長沼の現場を入れておく（休みの希望とぶつかる）
  await q("insert into procs(id,case_id,kind,who,start_date,amt) values ('PY1','C1302','清掃','長沼俊介',$1,10000)",[M0+'-'+String(LAST).padStart(2,'0')]);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const errs=[]; const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const v=await b.newPage({viewport:{width:390,height:844},deviceScaleFactor:2}); v.on('pageerror',e=>errs.push('me:'+e.message));
  const TV=s=>v.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await v.goto('http://localhost:8787/me.html?s=1&t='+VT); await v.waitForTimeout(2000);
  // ホーム：来月の予定を出す
  ok('ホームに「◯月の休みの予定を出す」が出る（15日まで）', (await TV('#planTodo')).includes(+M1.slice(5,7)+'月の休みの予定を出す'), await TV('#planTodo').catch(()=>''));
  await v.click('#planTodo'); await v.waitForTimeout(500);
  ok('押すと「予定」が開き、来月のカレンダーが出る', (await v.$$('#planBox .pd')).length>=28&&(await TV('#planBox .pt .on')).includes('来月')&&(await TV('#pSend')).includes('提出する'));
  await v.click('#planBox [data-pd="5"]'); await v.click('#planBox [data-pd="12"]'); await v.click('#planBox [data-pd="19"]'); await v.click('#planBox [data-pd="19"]');   // 19 は押して、やめる
  await v.fill('#pNote','20日は午後から出られます');
  ok('押した日に「休み」の印が付き、ボタンに日数が出る（ひとことは消えない）', (await v.$$('#planBox .pd.on')).length===2&&(await TV('#pSend')).includes('休み 2日')&&(await v.inputValue('#pNote')).includes('午後から'));
  await v.screenshot({path:__dirname+'/yotei1.png'});
  await v.click('#pSend'); await v.waitForTimeout(1200);
  let r=await one("select days,note,submitted_at,req from days_off where who='長沼俊介' and month=$1",[M1]);
  ok('提出すると、その日が休みになり、提出の日時とひとことが残る', !!r&&JSON.stringify(r.days)==='[5,12]'&&!!r.submitted_at&&r.note.includes('午後から')&&r.req.length===0, r);
  /* 15日までは何度でも出し直せる。16日からは、一度出したあとの変更は「希望」になる（会社が確かめる）。テストを流す日で見え方が変わる */
  if(DAY<=15)ok('「提出しました」と出て、提出済みに変わる。直して出し直せる', (await TV('#planBox')).includes('提出しました')&&(await TV('#planBox')).includes('提出済み')&&(await TV('#pSend')).includes('出し直す'));
  else ok('16日から：「提出しました」と出て、出した休みは決まりになる。そのあとの変更は「希望を出す」', (await TV('#planBox')).includes('提出しました')&&(await v.$$('#planBox .pd.fx')).length===2&&(await TV('#pSend')).includes('希望を出す'));
  await v.click('.bnav [data-m="home"]'); await v.waitForTimeout(500);
  ok('ホームの「予定を出す」は消える', !(await v.$('#planTodo')));
  // 今月：休みの希望（そのまま休みにはならない）
  await v.click('.bnav [data-m="sched"]'); await v.waitForTimeout(400); if(await v.$('#plOpen'))await v.click('#plOpen'); await v.click(`#planBox [data-pm="${M0}"]`); await v.waitForTimeout(300);
  ok('今月は「希望を出す」。過ぎた日は押せない', (await TV('#pSend')).includes('希望を出す')&&(DAY<2||await v.$eval('#planBox [data-pd="1"]',x=>x.disabled)));
  await v.click(`#planBox [data-pd="${LAST}"]`); await v.fill('#pNote','通院のため'); await v.click('#pSend'); await v.waitForTimeout(1200);
  r=await one("select days,req,req_note from days_off where who='長沼俊介' and month=$1",[M0]);
  ok('希望は、休みにはならず「希望」として残る', !!r&&r.days.length===0&&JSON.stringify(r.req)===`[${LAST}]`&&r.req_note==='通院のため'&&(await TV('#planBox')).includes('会社の確認待ち'), r);
  await v.screenshot({path:__dirname+'/yotei2.png'});
  // 「予定を管理する」印の無い業者には出ない・出せない
  const v2=await b.newPage({viewport:{width:390,height:844}}); v2.on('pageerror',e=>errs.push('me2:'+e.message));
  await v2.goto('http://localhost:8787/me.html?s=1&t='+VT2); await v2.waitForTimeout(1800); await v2.click('.bnav [data-m="sched"]'); await v2.waitForTimeout(400); if(await v2.$('#plOpen'))await v2.click('#plOpen');
  const ng=await one("select submit_plan($1,$2,'{3}','x') r",[VT2,M1]), bad=await one("select submit_plan($1,'2030-01','{3}','x') r",[VT,]), nol=await one("select submit_plan('nolink',$1,'{3}','x') r",[M1]);
  ok('印の無い業者には出ない。DB も断る（印なし・月が違う・リンクが違う）', !(await v2.$('#planTodo'))&&!(await v2.$('#planBox .pd'))&&ng.r.ok===false&&bad.r.ok===false&&nol.r.ok===false, {ng:ng.r,bad:bad.r,nol:nol.r});
  // 台帳：手配ボード
  const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2}); p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2000);
  await p.evaluate(m=>{ tab='board'; bMonth=m; render(); },M1); await p.waitForTimeout(500);
  let t=await T('#planStrip');
  ok('手配ボード（来月）：提出の状況と、出した人のひとことが出る', t.includes('の予定の提出')&&t.includes('提出済み 1人／1人')&&t.includes('午後から'), t.slice(0,200));
  ok('提出された休みが、ボードの休みに出る。名前の下に「本人提出」', (await p.$$(`td.off[data-who="長沼俊介"]`)).length===2&&(await T('#main')).includes('本人提出'));
  ok('休みの希望が出る：現場のある日には印', t.includes('休みの希望（1件）')&&t.includes(LAST+'日（現場あり）')&&t.includes('通院のため'), t.slice(-200));
  await p.screenshot({path:__dirname+'/yotei3.png'});
  await p.click('[data-offok]'); await p.waitForTimeout(1500);
  r=await one("select days,req from days_off where who='長沼俊介' and month=$1",[M0]);
  ok('「認める」を押すと、その日が休みになり、希望は消える', JSON.stringify(r.days)===`[${LAST}]`&&r.req.length===0&&(await T('#toast')).includes('認めた')&&!(await T('#main')).includes('休みの希望（'), r);
  // 業者ページ側：休みになっている
  await v.click('#reload').catch(()=>{}); await v.reload(); await v.waitForTimeout(1800); await v.click('.bnav [data-m="sched"]'); await v.waitForTimeout(400); if(await v.$('#plOpen'))await v.click('#plOpen'); await v.click(`#planBox [data-pm="${M0}"]`); await v.waitForTimeout(300);
  ok('業者ページ：認められた日は「休み」と出る', (await TV(`#planBox [data-pd="${LAST}"]`)).includes('休み')&&await v.$eval(`#planBox [data-pd="${LAST}"]`,x=>x.classList.contains('fx')));
  // もう一度 希望を出して、「認めない」
  const d2=LAST-1>=DAY?LAST-1:LAST;
  if(d2!==LAST){ await v.click(`#planBox [data-pd="${d2}"]`); await v.click('#pSend'); await v.waitForTimeout(1200);
    await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1200);
    ok('あとから出た希望も、読み直すと手配ボードに出る', (await T('#planStrip').catch(()=>'')).includes('休みの希望（1件）'));
    await p.click('[data-offng]'); await p.waitForTimeout(1500);
    r=await one("select days,req from days_off where who='長沼俊介' and month=$1",[M0]);
    ok('「認めない」を押すと、休みにならず、希望は消える', JSON.stringify(r.days)===`[${LAST}]`&&r.req.length===0, r); }
  // 台帳で休みを直しても、本人の提出の記録は消えない
  await p.evaluate(m=>{ DB.off['長沼俊介'][m]=[5,12,26]; save(); },M1); await p.waitForTimeout(1900);
  r=await one("select days,submitted_at,note from days_off where who='長沼俊介' and month=$1",[M1]);
  ok('台帳で休みを直しても、本人の提出の日時・ひとことは残る', JSON.stringify(r.days)==='[5,12,26]'&&!!r.submitted_at&&r.note.includes('午後から'), r);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

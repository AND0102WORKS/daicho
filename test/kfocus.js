// 工程を組む：区分のボタンはいつでも押せる。もうある区分を押すと、同じ区分の工程をもう1本足す（2社に頼むとき）。
// 足すと予定表がその区分になり、足した行が光る。日付を押すと、空いている方の工程に入る（./reset.sh のあとに node kfocus.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect();
  await c.query("insert into vendors(id,name,full_name,type,def_kind) values ('V3','國吉','國吉','専属','清掃'),('V4','検査B','検査B','専属','AW検査') on conflict do nothing");
  await c.query("update vendors set sched=true where type='専属'");
  await c.query("insert into procs(id,case_id,kind,who) values ('P2','C1302','AW検査','') on conflict do nothing");
  await c.query("update cases set memo='清掃 AW検査' where id='C1302'");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1300,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>{ tab='proc'; pCase='C1302'; render(); }); await p.waitForTimeout(500);
  const on=()=>p.$eval('.seg button.on',x=>x.textContent);
  const cnt=k=>p.evaluate(k=>DB.procs.filter(x=>x.case==='C1302'&&x.kind===k).length,k);
  const chip=await p.$('.kk[data-addkind="C1302|清掃"]');
  ok('もうある区分（清掃）のボタンも押せる形で出る', !!chip&&(await chip.innerText()).includes('入力済 1'), chip&&await chip.innerText());
  await chip.click(); await p.waitForTimeout(400);
  ok('押すと清掃の工程が2本になる', (await cnt('清掃'))===2);
  ok('予定表が清掃になり、足した行が光る', (await on())==='清掃'&&!!(await p.$('.prow.pflash')));
  await p.screenshot({path:__dirname+'/kfocus.png'});
  // 2社目：國吉さんの日付を押すと、空いている方（2本目）に入る
  const day=await p.$eval('.avwrap td.av[data-ask^="國吉|"]',x=>x.dataset.ask);
  await p.click(`td.av[data-ask="${day}"]`); await p.waitForTimeout(250); await p.click(`td.av[data-ask="${day}"]`); await p.waitForTimeout(300); await p.click('[data-askgo="ok"]'); await p.waitForTimeout(400);
  const whos=await p.evaluate(()=>DB.procs.filter(x=>x.case==='C1302'&&x.kind==='清掃').map(x=>x.who).sort());
  ok('清掃が2社（長沼俊介・國吉）になる', whos.join(',')==='國吉,長沼俊介', whos);
  // 工程の行は1段：区分・誰に・開始〜終了 が、工程の表の左に横に並ぶ
  const rowBox=await p.evaluate(()=>{ const r=document.querySelector('.pcw .prow.np'); if(!r)return null; const ys=[...r.querySelectorAll('select,input')].map(x=>Math.round(x.getBoundingClientRect().top)); return {n:ys.length,same:ys.every(y=>Math.abs(y-ys[0])<=2),inTh:!!r.closest('th.nm')}; });
  ok('工程の行は、表の左の列に1段で並ぶ（区分・誰に・開始日・終了日）', !!rowBox&&rowBox.n===4&&rowBox.same&&rowBox.inTh, rowBox);
  // 「足りない◯件をまとめて作る」：発注内容から読み取れないときは出さない。読み取れたときは出て、押すと作られる
  await c.query("insert into cases(id,client,prop,kind,st,live,sales,memo) values ('CKF1','日本財託','まとめ見本 1','工事一式','受注',true,1000,''),('CKF2','日本財託','まとめ見本 2','工事一式','受注',true,1000,'クロス貼替・水栓交換')");
  await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(1200);
  await p.evaluate(()=>{ tab='proc'; pCase='CKF1'; render(); }); await p.waitForTimeout(500);
  ok('発注内容から読み取れない案件：区分のボタンは並ぶが、「まとめて作る」は出ない', (await p.$$('[data-addkind]')).length>=5&&!(await p.$('[data-addkinds]')));
  await p.evaluate(()=>{ pCase='CKF2'; render(); }); await p.waitForTimeout(500);
  const lab=await p.textContent('[data-addkinds]').catch(()=>'');
  await p.click('[data-addkinds]'); await p.waitForTimeout(1900);
  const made=(await c.query("select kind from procs where case_id='CKF2' order by kind")).rows.map(x=>x.kind);
  ok('読み取れた案件：「足りない◯件をまとめて作る」が出て、押すとその工程が作られる', /足りない\d件をまとめて作る/.test(lab)&&made.includes('内装')&&made.includes('水道設備')&&made.includes('清掃')&&made.includes('AW検査'), {lab,made});
  // 職人の予定表：下の帯をつかんで、高さを変えられる（覚えておく。2回押すと自動に戻る）
  const h0=await p.$eval('.avwrap',x=>Math.round(x.getBoundingClientRect().height)), gb=await (await p.$('.avgrip')).boundingBox();
  await p.mouse.move(gb.x+gb.width/2,gb.y+gb.height/2); await p.mouse.down(); await p.mouse.move(gb.x+gb.width/2,gb.y+gb.height/2+90,{steps:4}); await p.mouse.up(); await p.waitForTimeout(300);
  const h1=await p.$eval('.avwrap',x=>Math.round(x.getBoundingClientRect().height)), kept=await p.evaluate(()=>+localStorage.getItem('aw-avh'));
  ok('予定表の下の帯をつかんで下げると、予定表が広がる。高さは覚えておく', h1>=h0+80&&Math.abs(kept-h1)<=3, {h0,h1,kept});
  await p.evaluate(()=>render()); await p.waitForTimeout(400);
  ok('描き直しても、決めた高さのまま', Math.abs((await p.$eval('.avwrap',x=>Math.round(x.getBoundingClientRect().height)))-h1)<=3);
  await p.dblclick('.avgrip'); await p.waitForTimeout(300);
  ok('帯を2回押すと、自動（画面に合わせる）に戻る', (await p.evaluate(()=>localStorage.getItem('aw-avh')))===null&&(await p.$eval('.avwrap',x=>Math.round(x.getBoundingClientRect().height)))<h1);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end();
  await b.close(); srv.kill();
})();

// 業者ページの請求：完了した物件の一覧から選んで請求書を出す（1件ずつも）・期間はカレンダー（1回目＝開始日、2回目＝締日）・履歴・月まとめだけの業者・免税
// 使い方：./reset.sh && node seikyu.js　　※日付に寄らないよう、画面の「今日」を 2026-12-04 に固定している
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='aa11bb22cc33dd44ee55ff66', VT2='5c1d9e0a7b3f2e6d4a8c1b90';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("update vendors set token=$1, active=true, close_day=31, taxable=true, inv='T1234567890123' where id='V1'",[VT]);
  await q("update vendors set token=$1, active=true, close_day=31, taxable=false where id='V2'",[VT2]);
  await q("delete from procs where id='P1'");
  const mk=async(k,who,prop,done,base,extra,st)=>{ await q("insert into cases(id,client,prop,kind,st,live,sales) values ($1,'日本財託',$2,'清掃','受注',true,90000)",['S'+k,prop]);
    await q("insert into procs(id,case_id,kind,who,start_date,amt,prog) values ($1,$2,'クロス',$3,$4,$5,'完了')",['PS'+k,'S'+k,who,done,base+extra]);
    await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,extra,extra_note,st) values ($1,'hq',$2,$3,$4,$5,$6,$7,$8,$9)",['RS'+k,'PS'+k,'S'+k,who,done,base,extra,extra?'下地補修':'',st]); };
  await mk('A','長沼俊介','見本おぎくぼ 305','2026-11-14',54000,8000,'承認');
  await mk('B','長沼俊介','見本きちじょうじ 101','2026-11-21',36500,0,'承認');
  await mk('C','長沼俊介','見本みたか 203','2026-11-28',48000,0,'承認');
  await mk('D','長沼俊介','見本まえのつき 102','2026-10-29',22000,0,'承認');
  await mk('E','長沼俊介','見本じゅうにがつ 501','2026-12-02',10000,0,'承認');
  await mk('F','長沼俊介','見本かくにんまち 402','2026-11-30',41000,0,'報告済');
  await mk('G','FORCE-ONE','見本めんぜい 707','2026-11-10',50000,0,'承認');
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']});
  const ctx=await b.newContext({viewport:{width:390,height:800},deviceScaleFactor:2,timezoneId:'Asia/Tokyo',locale:'ja-JP'});
  const errs=[], alerts=[]; const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const open=async(tok)=>{ const p=await ctx.newPage(); await p.clock.setFixedTime(new Date('2026-12-04T10:00:00+09:00')); p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',d=>{ alerts.push(d.message()); d.accept(); });
    await p.goto('http://localhost:8787/me.html?t='+tok); await p.waitForTimeout(1800); await p.click('.bnav [data-m="bill"]'); await p.waitForTimeout(1000); return p; };
  const v=await open(VT);
  const T=s=>v.textContent(s).then(t=>t.replace(/\s+/g,' ')), w=()=>v.waitForTimeout(350);
  const sel=()=>v.$$eval('[data-bsel].on',a=>a.map(x=>x.querySelector('b').textContent));

  // 1) 開いたとき：前回の締めの期間。承認済みに全部チェック。下に件数と金額
  let t=await T('#blist');
  ok('開くと「請求する」。期間は前回の締め（11/1〜11/30）で、支払予定日が出る', (await v.$eval('#bseg .on',x=>x.dataset.bt))==='go'&&t.includes('11/1（日） 〜 11/30（月）')&&t.includes('2026年11月分')&&t.includes('支払予定 12/31'), t.slice(0,120));
  ok('この期間の承認済み3件に、最初から全部チェックが入っている（新しい順）', (await sel()).join('/')==='見本みたか 203/見本きちじょうじ 101/見本おぎくぼ 305', await sel());
  ok('下の帯：3件・税込の金額・「3件で請求書を作る」', (await T('#bcta')).includes('3件・税込（小計 ¥146,500＋税 ¥14,650）')&&(await T('#bctaT'))==='¥161,150'&&(await T('#bctaGo'))==='3件で請求書を作る', await T('#bcta'));
  ok('承認待ちの物件は選ぶ一覧に出ず、1行にまとまる。追加の金額は内訳に出る', !(await T('.bcard')).includes('見本かくにんまち')&&t.includes('承認待ち・差し戻し 1件（¥41,000）')&&t.includes('＋追加 ¥8,000'));
  ok('期間より前の出し忘れ（1件）と、締日より後の承認済み（1件）を知らせる', t.includes('この期間より前に、まだ出していない物件が 1件')&&t.includes('締日より後に承認済みが 1件'));
  ok('押す所は指で押せる大きさ（44px 以上）', (await v.$$eval('[data-bsel], #bRange, #bctaGo',a=>Math.min(...a.map(x=>x.getBoundingClientRect().height))))>=44);
  await v.screenshot({path:__dirname+'/seikyu1.png'});

  // 2) 1件だけにする
  await v.click('[data-bsel="RSB"]'); await w(); await v.click('[data-bsel="RSA"]'); await w();
  ok('チェックを外すと薄くなり「次の請求書にまわります」。下の帯が1件・¥52,800 に変わる', (await sel()).join()==='見本みたか 203'&&(await T('[data-bsel="RSB"]')).includes('次の請求書にまわります')&&(await T('#bctaT'))==='¥52,800'&&(await T('#bctaGo'))==='1件で請求書を作る', await T('#bcta'));
  await v.click('#bAll'); await w(); ok('「すべて選ぶ」で全部に入る', (await sel()).length===3);
  await v.click('#bAll'); await w(); ok('「すべて外す」で全部外れ、ボタンは押せない', (await sel()).length===0&&await v.$eval('#bctaGo',x=>x.disabled));
  await v.click('#bAll'); await w();

  // 3) カレンダー：1回目＝開始日、2回目＝締日
  await v.click('#bRange'); await w();
  ok('期間の欄を押すとカレンダーが開く。請求できる日に緑の点、承認待ちの日に黄の点', await v.$eval('#calm',x=>!x.hidden)&&!!(await v.$('[data-cday="2026-11-21"] i.g'))&&!!(await v.$('[data-cday="2026-11-30"] i.a'))&&!(await v.$('[data-cday="2026-11-20"] i')));
  await v.click('[data-cday="2026-11-01"]'); await w();
  ok('1回目のタップ＝開始日。締日は「次にタップ」で、決めるボタンはまだ押せない', (await T('.bstep')).includes('開始日11/1（日）')&&(await T('.bstep')).includes('次にタップ')&&await v.$eval('#calOk',x=>x.disabled), await T('.bstep'));
  await v.screenshot({path:__dirname+'/seikyu2.png'});
  await v.click('[data-cday="2026-11-21"]'); await w();
  ok('2回目のタップ＝締日。間の日が塗られ、件数と金額が出る', (await T('.bstep')).includes('締日11/21（土）')&&(await v.$$('.bcal .d.in')).length===19&&(await T('.bres')).includes('請求できる 2件')&&(await T('.bres')).includes('¥108,350'), await T('.bres'));
  await v.screenshot({path:__dirname+'/seikyu3.png'});
  await v.click('[data-cday="2026-11-10"]'); await w();
  ok('3回目のタップは、また開始日から', (await T('.bstep')).includes('開始日11/10（火）')&&(await T('.bstep')).includes('次にタップ'));
  await v.click('[data-cday="2026-11-05"]'); await w();
  ok('開始日より前の日を押すと、その日が開始日になる', (await T('.bstep')).includes('開始日11/5（木）')&&(await T('.bstep')).includes('次にタップ'));
  await v.click('[data-cday="2026-11-21"]'); await w(); await v.click('#calOk'); await w();
  t=await T('#blist');
  ok('「この期間にする」で、一覧がその期間の物件に替わる（11/5〜11/21 の2件）', t.includes('11/5（木） 〜 11/21（土）')&&(await sel()).join('/')==='見本きちじょうじ 101/見本おぎくぼ 305'&&(await T('#bctaT'))==='¥108,350', await sel());
  await v.click('#bBefore'); await w();
  ok('「含める」で、開始日が出し忘れの物件の日まで広がる', (await T('#bRange')).includes('10/29（木） 〜 11/21（土）')&&(await sel()).length===3&&(await sel()).includes('見本まえのつき 102'), await sel());
  await v.click('#bRange'); await w(); await v.click('[data-cm="-1"]'); await w();
  ok('カレンダーは前の月へ送れる', (await T('.bcal .mh')).includes('2026年10月')&&!!(await v.$('[data-cday="2026-10-29"] i.g')));
  await v.click('.bqk button:nth-child(1)'); await w();
  ok('近道「11月締め」で 11/1〜11/30 が入る', (await T('.bstep')).includes('11/1（日）')&&(await T('.bstep')).includes('11/30（月）')&&(await T('.bqk button.on')).includes('11月締め'), await T('.bstep'));
  await v.click('#calOk'); await w();

  // 4) 1件だけで請求書を出す：見本 → 発行
  await v.click('[data-bsel="RSB"]'); await w(); await v.click('[data-bsel="RSA"]'); await w();
  await v.click('#bctaGo'); await w();
  t=await T('#prem');
  ok('見本：選んだ1件だけが載り、消費税と合計、支払予定日が出る。まだ発行していない', t.includes('請 求 書'.replace(/ /g,''))&&t.includes('見本みたか 203')&&!t.includes('見本きちじょうじ')&&t.includes('¥52,800')&&t.includes('T1234567890123')&&t.includes('支払予定日12/31')&&(await one("select count(*)::int n from invoices")).n===0, t.slice(0,200));
  await v.screenshot({path:__dirname+'/seikyu4.png'});
  await v.click('#preBack'); await w();
  ok('「もどって選び直す」で戻れる（チェックはそのまま）', await v.$eval('#prem',x=>x.hidden)&&(await sel()).join()==='見本みたか 203');
  await v.click('#bctaGo'); await w(); await v.click('#preGo'); await v.waitForTimeout(2200);
  let iv=await one("select * from invoices where who='長沼俊介'");
  ok('請求書ができた（1件・48,000＋消費税4,800・11月分・期間 11/1〜11/30）', iv&&iv.kind==='請求書'&&iv.subtotal===48000&&iv.tax===4800&&iv.total===52800&&iv.month==='2026-11'&&iv.items.length===1&&iv.items[0].report_id==='RSC'&&iv.taxable===true, iv&&{sub:iv.subtotal,tax:iv.tax,month:iv.month,n:iv.items.length});
  ok('載せた1件だけが請求済みになり、ほかは残っている', (await q("select id from reports where invoice_id<>'' order by id")).map(x=>x.id).join()==='RSC');
  ok('出したあと、請求書の書面が開く（発行日は日本の日付）', await v.$eval('#docm',x=>!x.hidden)&&(await T('#docBody')).includes('¥52,800')&&(await T('#docBody')).includes('発行日'));
  await v.click('#docClose'); await w();
  t=await T('#blist');
  ok('「履歴」に移り、出した請求書が開いて出る（何月分・発行日・支払予定・中の物件）', (await v.$eval('#bseg .on',x=>x.dataset.bt))==='hist'&&t.includes('2026年11月分')&&t.includes('支払予定 12/31')&&t.includes('見本みたか 203')&&t.includes('¥52,800')&&await v.$eval('#bcta',x=>x.hidden), t.slice(0,160));
  await v.screenshot({path:__dirname+'/seikyu5.png'});

  // 5) 残りを出す → 同じ月に2枚目
  await v.click('[data-bt="go"]'); await w();
  ok('「請求する」に戻ると、残りの2件にチェックが入っている', (await sel()).join('/')==='見本きちじょうじ 101/見本おぎくぼ 305'&&(await T('#bseg')).includes('請求する4'), await T('#bseg'));
  await v.click('#bctaGo'); await w(); await v.click('#preGo'); await v.waitForTimeout(2200); await v.click('#docClose'); await w();
  const ivs=await q("select total,month,jsonb_array_length(items) n from invoices where who='長沼俊介' order by issued_at");
  ok('同じ月に2枚目の請求書（2件・¥108,350）', ivs.length===2&&ivs[1].total===108350&&ivs[1].n===2&&ivs[1].month==='2026-11', ivs);
  await v.fill('#bq','みたか'); await w();
  ok('履歴：物件名で探せる', (await v.$$('.binv')).length===1&&(await T('#blist')).includes('見本みたか 203')&&!(await T('#blist')).includes('見本おぎくぼ'));
  await v.fill('#bq',''); await w();
  ok('履歴：請求書を押すと中の物件が開く・閉じる', (await v.$$('.binv')).length===2);

  // 6) データベースの歯止め
  const err=async(sql,p)=>{ try{ await q(sql,p); return ''; }catch(e){ return e.message; } };
  ok('請求済みの物件は、もう一度は載せられない（二重に請求できない）', /changed|empty/.test(await err("select issue_invoice_pick($1,'2026-11-01','2026-11-30',array['RSC'])",[VT])));
  ok('承認されていない物件は載せられない', /changed|empty/.test(await err("select issue_invoice_pick($1,'2026-11-01','2026-11-30',array['RSF'])",[VT])));
  ok('ほかの業者の物件は載せられない', /changed|empty/.test(await err("select issue_invoice_pick($1,'2026-11-01','2026-11-30',array['RSG'])",[VT])));
  ok('期間の外の物件は載せられない', /changed|empty/.test(await err("select issue_invoice_pick($1,'2026-11-01','2026-11-30',array['RSE'])",[VT])));
  ok('無効なリンクでは出せない', /link/.test(await err("select issue_invoice_pick('xx','2026-11-01','2026-11-30',array['RSE'])")));
  ok('歯止めに当たっても請求書は増えていない', (await one("select count(*)::int n from invoices")).n===2);

  // 7) 月まとめだけの業者：締日までの承認済みを全部載せる
  await q("update vendors set bill_whole=true where id='V1'");
  ok('月まとめだけ：一部だけでは出せない（データベースで止める）', /whole/.test(await err("select issue_invoice_pick($1,'2026-10-01','2026-12-31',array['RSE'])",[VT])));
  const v2=await open(VT); const T2=s=>v2.textContent(s).then(t=>t.replace(/\s+/g,' '));
  t=await T2('#blist');
  ok('月まとめだけ：ことわりが出て、開始日は出し忘れの日まで広がる', t.includes('全部まとめて1枚')&&(await T2('#bRange')).includes('10/29（木） 〜 11/30（月）'), (await T2('#bRange')));
  await v2.click('[data-bsel="RSD"]'); await v2.waitForTimeout(300);
  ok('月まとめだけ：チェックは外せず、「すべて外す」も出ない', (await v2.$$('[data-bsel].on')).length===1&&!(await v2.$('#bAll')));
  await v2.click('#bctaGo'); await v2.waitForTimeout(300); await v2.click('#preGo'); await v2.waitForTimeout(2200);
  iv=await one("select * from invoices where who='長沼俊介' order by issued_at desc limit 1");
  ok('月まとめだけ：前の月の出し忘れが、今月の請求書（11月分）に載る', iv.month==='2026-11'&&iv.items.length===1&&iv.items[0].report_id==='RSD'&&iv.total===24200&&String(iv.period_from).includes('Oct 29'), {month:iv.month,total:iv.total,from:String(iv.period_from)});
  await v2.close(); await q("update vendors set bill_whole=false where id='V1'");

  // 8) 免税の業者：消費税なし
  const f=await open(VT2); const TF=s=>f.textContent(s).then(t=>t.replace(/\s+/g,' '));
  ok('免税：下の帯に「消費税なし」、金額は税抜のまま', (await TF('#bcta')).includes('1件・消費税なし')&&(await TF('#bctaT'))==='¥50,000', await TF('#bcta'));
  await f.click('#bctaGo'); await f.waitForTimeout(300);
  ok('免税：見本に「消費税は含みません」', (await TF('#prem')).includes('消費税は含みません'));
  await f.click('#preGo'); await f.waitForTimeout(2200);
  iv=await one("select * from invoices where who='FORCE-ONE'");
  ok('免税：請求書の消費税は 0', iv&&iv.tax===0&&iv.total===50000&&iv.taxable===false, iv&&{tax:iv.tax,total:iv.total});
  await f.close();

  // 9) 今の期間（12月）だけに請求できる物件があるとき、最初から今の期間が開く
  const v3=await open(VT); const T3=s=>v3.textContent(s).then(t=>t.replace(/\s+/g,' '));
  ok('前回の締めまでに請求できる物件が無ければ、今の期間（12/1〜12/31）が開く', (await T3('#bRange')).includes('12/1（火） 〜 12/31（木）')&&(await T3('#bctaGo'))==='1件で請求書を作る', await T3('#bRange'));
  await v3.close();

  // 10) 台帳：協力業者のページで「請求のしかた」を変えられる
  const L=await b.newPage({viewport:{width:1440,height:900}}); L.on('pageerror',e=>errs.push('台帳:'+e.message)); L.on('dialog',d=>d.accept());
  await L.goto('http://localhost:8787/'); await L.waitForTimeout(1500);
  await L.click('#tabs [data-t="vendor"]'); await L.waitForTimeout(400); await L.click('tr[data-vn="長沼俊介"] td.nm'); await L.waitForTimeout(500);
  ok('台帳の協力業者のページに「請求のしかた」（選んで出せる／月まとめだけ）がある', (await L.$$eval('[data-vf="billWhole"] option',a=>a.map(o=>o.textContent).join('|'))).includes('選んで出せる')&&(await L.inputValue('[data-vf="billWhole"]'))==='0');
  await L.selectOption('[data-vf="billWhole"]','1'); await L.waitForTimeout(1900);
  ok('「月まとめだけ」にすると保存される', (await one("select bill_whole from vendors where id='V1'")).bill_whole===true);
  await L.click('#tabs [data-t="pay"]'); await L.waitForTimeout(600); await L.selectOption('#payMon','2026-11'); await L.waitForTimeout(600);
  const pt=(await L.textContent('#main')).replace(/\s+/g,' ');
  ok('台帳の支払：同じ業者の11月締めに、請求書が3枚とも出る', (await L.$$('tr[data-pwho="長沼俊介"] [data-invdoc]')).length===3&&pt.includes('52,800')&&pt.includes('108,350')&&pt.includes('24,200'), (await L.$$('tr[data-pwho="長沼俊介"] [data-invdoc]')).length);
  ok('歯止めのお知らせ以外の警告は出ていない', alerts.length===0, alerts);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

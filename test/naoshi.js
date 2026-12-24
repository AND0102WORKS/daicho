// 通しの試し（5件）で見つけた「消える・抜ける」の直し（./reset.sh のあとに node naoshi.js）：
// 番号が重ならない／発注書の備考は「発注」でも保存・業者未定では発注できない・0円は確かめる／完了日を入れると完工の窓／
// 請求書を作ったあとに増えた案件も「未請求」に入り、残りの分だけで2枚目を作れる／支払日の窓・支払済みの取り消し・業者の請求書の取り消し／材料の「注文した」
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');const fs=require('fs');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  const SH=process.env.SHOTS; const shot=async(n,sel)=>{ if(!SH)return; await (sel?p.locator(sel).first():p).screenshot({path:`${SH}/${n}.png`}); };
  await q("update cases set sales_rep='見本 太郎' where id='C1302'");
  await q("insert into cases(id,client,prop,kind,st,live,ord,sales,plan,sales_rep,addr,key_info) values ('C1400','日本財託','見本ハイツ 201','清掃　修繕','受注',true,'未',80000,'2026-12-18','見本 太郎','見本市1-2-3','現地')");
  await q("insert into lines(id,case_id,name,qty,unit,sell,price,kind,who,order_id) values ('L1','C1400','クロス貼替',10,'㎡',1200,900,'内装','','O1'),('L2','C1400','床の補修',1,'式',9000,0,'内装','FORCE-ONE','O2'),('L3','C1400','清掃',1,'式',30000,20000,'清掃','長沼俊介','')");
  await q("insert into orders(id,no,case_id,who,kind,start_date,end_date,st,memo) values ('O1','AW-H0001','C1400','','内装','2026-12-10','2026-12-11','下書き',''),('O2','AW-H0002','C1400','FORCE-ONE','内装','2026-12-12','2026-12-12','下書き','')");
  await q("insert into procs(id,case_id,kind,who,start_date,end_date,amt,order_id) values ('Q1','C1400','内装','','2026-12-10','2026-12-11',9000,'O1'),('Q2','C1400','内装','FORCE-ONE','2026-12-12',null,0,'O2')");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); let dlg=[], yes=true; p.on('dialog',x=>{ dlg.push(x.message()); return yes?x.accept():x.dismiss(); });
  const w=t=>p.waitForTimeout(t||350), saved=()=>w(1700), T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await p.goto('http://localhost:8787/'); await w(1500);

  // ---- 発注：備考・業者未定
  await p.evaluate(()=>orderSheet('O1')); await w();
  ok('業者未定の発注書：発注先に「業者未定」と「業者を選ぶ」が出る', (await T('.ob')).includes('業者未定')&&!!(await p.$('#osWho')));
  await shot('n1-hacchusho-mitei','.ob');
  await p.click('#osMemo'); await p.keyboard.type('鍵は現地のキーボックス。番号は前日に連絡');
  await p.click('#oSent'); await w();
  ok('業者未定のまま「発注」を押すと、業者を選ぶ窓で止まる', !!(await p.$('#owDlg'))&&(await one("select st from orders where id='O1'")).st==='下書き');
  await shot('n2-gyousha-erabu','#owDlg .dlg');
  await p.click('#owYes'); await w(); ok('業者を選ばずに進めない', !!(await p.$('#owDlg')));
  await p.click('#owDlg #askNo'); await saved();
  let r=await one("select st,who,memo from orders where id='O1'"); ok('やめると下書きのまま。打った備考は残っている', r.st==='下書き'&&!r.who&&r.memo.startsWith('鍵は現地'), r);
  await p.evaluate(()=>nextOrderSt('O1')); await w(); await p.selectOption('#owSel','FORCE-ONE'); await p.click('#owYes'); await saved();
  r=await one("select st,who,memo from orders where id='O1'"); const l1=await one("select who from lines where id='L1'"), q1=await one("select who from procs where id='Q1'");
  ok('業者を選ぶと発注される。発注書・明細・工程の業者がそろい、備考も届く', r.st==='送付済'&&r.who==='FORCE-ONE'&&r.memo.startsWith('鍵は現地')&&l1.who==='FORCE-ONE'&&q1.who==='FORCE-ONE', {r,l1,q1});
  // ---- 0円
  await p.evaluate(()=>orderSheet('O2')); await w(); await p.fill('#osMemo','床の色は現地で確認'); await p.click('#oSent'); await w();
  ok('0円の発注書は、確かめの窓が出る', !!(await p.$('#ozDlg'))&&(await T('#ozDlg')).includes('0円')); await shot('n3-zero-yen','#ozDlg .dlg');
  await p.click('#ozDlg #askNo'); await saved(); r=await one("select st,memo from orders where id='O2'"); ok('やめると下書きのまま（備考は残る）', r.st==='下書き'&&r.memo==='床の色は現地で確認', r);
  await p.evaluate(()=>nextOrderSt('O2')); await w(); await p.click('#ozYes'); await saved(); ok('「0円のまま発注する」で発注できる', (await one("select st from orders where id='O2'")).st==='送付済');

  // ---- 完工
  await p.evaluate(()=>{ tab='case'; cpCase='C1400'; cpTab='案件情報'; render(); }); await w();
  ok('案件ページの見出しに「完工にする」がある', (await T('.cphead [data-done="C1400"]'))==='完工にする');
  await p.fill('[data-cf="done"]','2026-12-15'); await p.keyboard.press('Tab'); await w(1100);
  ok('完了日を入れると、その日付で完工の窓が開く（まだ完工にならない）', !!(await p.$('#doneDlg'))&&(await p.inputValue('#dkDone'))==='2026-12-15'&&(await p.inputValue('#dkBill'))==='2026-12'&&(await one("select st from cases where id='C1400'")).st!=='完工');
  await shot('n4-kankou');
  await p.click('#dkNo'); await saved(); r=await one("select st,done from cases where id='C1400'"); ok('やめると完了日は入らない', !r.done&&r.st!=='完工'&&(await p.inputValue('[data-cf="done"]'))==='', r);
  await p.selectOption('.cphead [data-stc]','完工'); await w(); ok('ステータスで「完工」を選んでも、完工の窓が開く', !!(await p.$('#doneDlg')));
  await p.fill('#dkDone','2026-12-15'); await p.click('#dkGo'); await saved();
  r=await one("select st,done::text d,bill::text b from cases where id='C1400'"); ok('窓から完工にすると、完了日と請求月の両方が入る', r.st==='完工'&&r.d==='2026-12-15'&&r.b==='2026-12-01', r);

  // ---- 請求
  await p.evaluate(()=>{ iMonth='2026-12'; bMode='month'; bView='client'; tab='bill'; render(); }); await w();
  await p.click('tr[data-bopen="日本財託"]'); await w(); await p.click('[data-bact="make"]'); await saved(); if(await p.$('#billSt'))await p.click('#billSt #askNo');
  await q("insert into cases(id,client,prop,kind,st,live,sales,done) values ('CZ1','日本財託','見本あとから 305','清掃','完工',true,30000,'2026-12-20'),('CZ2','日本財託','見本あとから 602','修繕','完工',true,61000,'2026-12-22')");
  await p.evaluate(()=>dbResync('test')); await w(1200); await p.click('#bBack'); await w();
  let k=await T('.kpi'), t=await T('#main'); ok('請求書を作ったあとに増えた2件（税抜 91,000）が「未請求」に入る', k.includes('未請求¥100,100')&&k.includes('¥188,100')&&k.includes('3件')&&t.includes('請求書に入っていない案件 2件・¥100,100'), k);
  await shot('n5-seikyu-ichiran');
  await p.selectOption('#bSt','non'); await w(); ok('「未請求」で絞っても、その顧客が出る', !!(await p.$('tr[data-bopen="日本財託"]'))); await p.selectOption('#bSt',''); await w();
  await p.click('[data-brest="日本財託"]'); await w(); t=await T('#main');
  ok('残りの分だけの下書きが開く', t.includes('見本あとから 305')&&t.includes('100,100')&&!(await T('.billdoc')).includes('見本ハイツ')&&t.includes('この分の請求書を作る')); await shot('n6-seikyu-2maime');
  await p.evaluate(()=>{ billAct('make','','日本財託'); billAct('make','','日本財託'); }); await saved(); for(const x of await p.$$('#billSt #askNo'))await x.click().catch(()=>{});
  r=await q("select no,total,jsonb_array_length(items) n from bills where st='請求済' order by no"); ok('2枚目ができる（2回続けて押しても1枚だけ）。1枚目は変わらない', r.length===2&&r[0].total===88000&&r[1].total===100100&&r[1].n===2, r);
  for(const [i,d] of [[0,'2026-12-25'],[1,'2026-12-26']]){ await p.click(`.cpbody [data-bsel]:nth-child(${i+1})`); await w(); await p.click('[data-bact="paid"]'); await w(); await p.fill('#bpDate',d); await p.click('#askYes'); await saved(); }
  r=await one("select amount from receipts where client='日本財託' and month='2026-12'"); ok('2枚とも入金済みにすると、年間の表の入金は合計になる', r&&+r.amount===188100, r);
  await p.click('#bBack'); await w(); k=await T('.kpi'); ok('入金済みに 188,100・未請求は 0', k.includes('未請求¥0')&&k.includes('入金済み¥188,100'), k);

  // ---- 支払
  await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,extra,st,invoice_id) values ('RP1','hq','P1','C1302','長沼俊介','2026-12-05',22000,0,'承認','IV1')");
  await q("insert into invoices(id,org,who,kind,month,period_from,period_to,items,subtotal,tax,total,taxable,st,issued_at) values ('IV1','hq','長沼俊介','請求書','2026-12','2026-12-01','2026-12-31','[{\"report_id\":\"RP1\",\"proc_id\":\"P1\",\"prop\":\"プレール\",\"kind\":\"清掃\",\"done_date\":\"2026-12-05\",\"base\":22000,\"extra\":0}]',22000,2200,24200,true,'発行',now())");
  await p.evaluate(()=>dbResync('test')); await w(1200); await p.evaluate(()=>{ payMon='2026-12'; tab='pay'; render(); }); await w();
  await p.click('tr[data-pwho="長沼俊介"] [data-invpaid]'); await w(); t=await T('#ipDlg');
  ok('「支払済みにする」で、業者・金額・支払った日の窓が出る', t.includes('長沼俊介')&&t.includes('24,200')&&(await one("select st from invoices where id='IV1'")).st==='発行'); await shot('n7-shiharaibi','#ipDlg .dlg');
  await p.fill('#ipDate','2026-12-28'); await p.click('#ipYes'); await saved(); r=await one("select st,paid_date::text d from invoices where id='IV1'"); ok('入れた日付で支払済みになる', r.st==='支払済'&&r.d==='2026-12-28', r);
  await shot('n8-shiharai-ichiran');
  yes=false; await p.click('[data-invunpaid="IV1"]'); await saved(); ok('「取り消す」は確かめてから（やめれば変わらない）', (await one("select st from invoices where id='IV1'")).st==='支払済');
  yes=true; let e1=''; try{ await q("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false)"); await q("select cancel_invoice('IV1')"); }catch(e){ e1=e.message; } ok('支払済みの請求書は、DB の側でも取り消せない', e1.includes('支払済み'), e1);
  await p.click('[data-invunpaid="IV1"]'); await saved(); r=await one("select st,paid_date from invoices where id='IV1'"); ok('支払済みを取り消すと、支払予定に戻る', r.st==='発行'&&!r.paid_date, r);
  await p.click('[data-invdoc="IV1"]'); await w(); ok('請求書の窓に「取り消す」がある', (await T('#invCancel')).includes('この請求書を取り消す')); await shot('n9-seikyusho-torikeshi','.dlg');
  dlg=[]; await p.click('#invCancel'); await saved(); r=await one("select invoice_id,st from reports where id='RP1'");
  ok('取り消すと、請求書に「取り消し」の印が付き（消えない）、完了報告は「承認済み・まだ請求していない」に戻る', (await one("select st from invoices where id='IV1'")).st==='取り消し'&&r.invoice_id===''&&r.st==='承認'&&dlg.some(x=>x.includes('業者には自動では知らせません')), {r,dlg});
  ok('取り消しは、変更の記録にも残る', !!(await one("select 1 x from audit where tbl='invoices' and op='UPDATE' and row_id='IV1'")));
  const tk=(await one("select token from vendors where name='長沼俊介'")).token; r=(await one("select my_billing($1) j",[tk])).j; ok('業者ページ：請求書は「取り消し」になり、もう一度請求できる', r.invoices.length===0&&r.cancelled.length===1&&r.items.some(x=>x.id==='RP1'&&x.st==='承認'), r);
  ok('支払の一覧は「支払明細書がまだ」に戻る', (await T('tr[data-pwho="長沼俊介"]')).includes('支払明細書がまだ'));
  // だれが取り消せるか
  await q("insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000bb','b@example.com') on conflict do nothing"); await q("insert into profiles(id,email,name,org,role) values ('00000000-0000-0000-0000-0000000000bb','b@example.com','B太郎','fc_b','staff') on conflict (id) do update set org='fc_b',role='staff'");
  await q("insert into invoices(id,org,who,kind,month,items,total,st) values ('IV2','hq','長沼俊介','請求書','2026-12','[]',100,'発行')");
  const as=async(uid,role)=>{ await q('begin'); try{ await q("select set_config('request.jwt.claim.sub',$1,true)",[uid]); await q('set local role '+role); await q("select cancel_invoice('IV2')"); await q('rollback'); return ''; }catch(e){ await q('rollback'); return e.message; } };
  ok('チームの人・ログインしていない人は取り消せない', (await as('00000000-0000-0000-0000-0000000000bb','authenticated')).includes('本部の人だけ')&&(await as('','anon')).includes('permission denied'));
  ok('本部の人は取り消せる', (await as('00000000-0000-0000-0000-0000000000aa','authenticated'))==='');

  // ---- 材料の「注文した」
  await q("insert into mats(id,case_id,line_id,name,qty,unit,budget,price) values ('MT1','C1302','','見本の水栓',1,'個',2000,0)"); await p.evaluate(()=>dbResync('test')); await w(1200);
  await p.evaluate(()=>{ tab='order'; oCase='C1302'; oMode='発注'; render(); }); await w();
  const pi='tr[data-m="MT1"] .mi[data-mf="price"]', bt='[data-mbuy="MT1"]';
  await p.fill(pi,'1800'); { const bx=await p.locator(bt).boundingBox(); await p.mouse.move(bx.x+bx.width/2,bx.y+bx.height/2); await p.mouse.down(); await w(120); await p.mouse.up(); } await saved();
  r=await one("select price,bought_date bought from mats where id='MT1'"); ok('単価を入れてすぐ「注文した」を押しても、注文済みのまま（ゆっくり押す）', +r.price===1800&&!!r.bought, r);
  await p.click(bt); await saved(); ok('注文済みの印を押せば、「まだ注文していない」に戻せる', !(await one("select bought_date bought from mats where id='MT1'")).bought);
  await p.fill(pi,'1900'); { const bx=await p.locator(bt).boundingBox(); await p.mouse.click(bx.x+bx.width/2,bx.y+bx.height/2); } await saved();
  r=await one("select price,bought_date bought from mats where id='MT1'"); ok('すばやく押しても、注文済みのまま', +r.price===1900&&!!r.bought, r);
  await p.click(bt); await saved(); await p.click(bt); await saved(); ok('単価を変えずに押せば、ふつうに注文済みになる', !!(await one("select bought_date bought from mats where id='MT1'")).bought);

  // ---- 番号：同じ端末で2つのチームに作る
  const mk=async(org,prop)=>{ await p.evaluate(o=>orgSwitch?orgSwitch(o):0,org).catch(()=>{}); await p.click('#orgBtn'); await w(250); await p.click(`[data-orgsw="${org}"]`); await w(1800);
    return p.evaluate(prop=>{ DB.seq++; DB.pseq++; DB.lseq++; const id=newId('N',DB.seq); DB.cases.unshift({id,client:'',prop,kind:'清掃・修繕',st:'受付',live:true,ord:'未',sales:0}); DB.procs.push({id:newId('Q',DB.pseq),case:id,kind:'清掃',who:'',date:'',amt:0,month:'',prog:''}); DB.lines.push({id:newId('L',DB.lseq),case:id,name:prop,spec:'',qty:1,unit:'式',sell:0,price:0,kind:'',who:'',memo:'',order:''}); save(); return id; },prop); };
  const ia=await mk('fc_a','Aの案件 1'); await saved(); const ib=await mk('fc_b','Bの案件 1'); await saved();
  ok('2つのチームで番号（数字）は同じでも、別の案件になる', ia!==ib&&ia.match(/^N\d+/)[0]===ib.match(/^N\d+/)[0], {ia,ib});
  r=await q("select c.org,c.prop,(select count(*)::int from procs x where x.case_id=c.id) np,(select count(*)::int from lines x where x.case_id=c.id) nl from cases c where c.prop like '%の案件 1' order by c.org"); ok('先に作った案件・工程・明細が、消えずに残る', r.length===2&&r.every(x=>x.np===1&&x.nl===1)&&r[0].prop==='Aの案件 1', r);
  ok('id を作る所は、全部この作り方を通る', !/DB\.(seq|pseq|lseq|prseq)\+DEV/.test(fs.readFileSync(__dirname+'/../src/app3.src.html','utf8')));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?`ALL OK ${res.length}`:'SOME NG');
  await c.end(); await b.close(); srv.kill();
})().catch(e=>{ console.log('NG  途中で止まった '+e.message); process.exit(1); });

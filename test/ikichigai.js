// 業者との行き違いを減らす直し（./reset.sh のあとに node ikichigai.js）：
// 発注・請求書の取り消しは消さずに印で残す（業者ページのお知らせ・「確認しました」・元に戻す）／日程の変更（前→後）／「都合が悪い」の行ける日とひとこと／
// 発注書からの相談／完了報告のあと・業者のコメント／支払明細書のお知らせ／請求書の番号と登録番号の案内／届いていない業者の案内／予定表の月
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  const SH=process.env.SHOTS;
  const F=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`, D=n=>{ const d=new Date(); d.setDate(d.getDate()+n); return F(d); };
  const W='日月火水木金土', md=s=>`${+s.slice(5,7)}/${+s.slice(8,10)}`, mdw=s=>`${md(s)}（${W[new Date(s+'T00:00:00').getDay()]}）`;
  const TK='t-mihon', M=D(0).slice(0,7);
  await q("insert into vendors(id,name,full_name,type,def_kind,kinds,taxable,inv,token,active,close_day) values ('VM','見本内装','見本内装','外注','内装','内装',true,'',$1,true,31)",[TK]).catch(async()=>{ await q("insert into vendors(id,name,full_name,type,def_kind,taxable,inv,token,active,close_day) values ('VM','見本内装','見本内装','外注','内装',true,'',$1,true,31)",[TK]); });
  const cs=async(id,prop)=>q("insert into cases(id,client,prop,kind,st,live,ord,sales,plan,sales_rep,addr,key_info) values ($1,'日本財託',$2,'修繕','受注',true,'未',80000,$3,'見本 太郎','見本市1-2-3','現地')",[id,prop,D(20)]);
  const ln=(id,cid,name,price,o)=>q("insert into lines(id,case_id,name,qty,unit,sell,price,kind,who,order_id) values ($1,$2,$3,1,'式',$4,$5,'内装','見本内装',$6)",[id,cid,name,price+20000,price,o||'']);
  const pr=(id,cid,s,e,amt,o,ask,who)=>q("insert into procs(id,case_id,kind,who,start_date,end_date,amt,order_id,ask,ask_at,auto) values ($1,$2,'内装',$8,$3,$4,$5,$6,$7,now(),false)",[id,cid,s,e,amt,o||'',ask||'',who===undefined?'見本内装':who]);
  const od=(id,no,cid,s,e,st)=>q("insert into orders(id,no,case_id,who,kind,start_date,end_date,st,token) values ($1,$2,$3,'見本内装','内装',$4,$5,$6,$7)",[id,no,cid,s,e,st,'tok-'+id]);
  await cs('C1500','例題マンション 403'); await ln('L1','C1500','クロス貼替',40000,'O1'); await od('O1','AW-H0005','C1500',D(3),null,'承諾'); await pr('Q1','C1500',D(3),null,40000,'O1');
  await cs('C1501','見本タワー 602'); await ln('L2','C1501','床の補修',52000); await pr('Q2','C1501',D(1),null,0,'','受諾');
  await cs('C1502','サンプルハイツ 201'); await ln('L3','C1502','クロス貼替',30000,'O3'); await od('O3','AW-H0006','C1502',D(0),null,'承諾'); await pr('Q3','C1502',D(0),null,30000,'O3');
  await cs('C1503','見本コーポ 105'); await ln('L4','C1503','床の補修',20000,'O4'); await od('O4','AW-H0007','C1503',D(6),D(7),'下書き'); await pr('Q4','C1503',D(6),D(7),20000,'O4');
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2}), v=await b.newPage({viewport:{width:420,height:900},deviceScaleFactor:2});
  const errs=[]; let dlg=[], yes=true; for(const x of [p,v]){ x.on('pageerror',e=>errs.push(e.message)); x.on('dialog',d=>{ dlg.push(d.message()); return yes?d.accept():d.dismiss(); }); }
  const w=(t)=>p.waitForTimeout(t||350), saved=()=>w(1700), T=(s,pg)=>(pg||p).textContent(s).then(t=>t.replace(/\s+/g,' '));
  const shot=async(n,pg,sel)=>{ if(!SH)return; await (sel?pg.locator(sel).first():pg).screenshot({path:`${SH}/${n}.png`}); };
  const vend=async()=>{ await v.goto('http://localhost:8787/me.html?t='+TK); await v.waitForTimeout(1500); };
  await p.goto('http://localhost:8787/'); await w(1500);
  const openCase=(id,t)=>p.evaluate(([id,t])=>{ tab='case'; cpCase=id; cpTab=t; render(); },[id,t]);

  // ---- 発注の取り消し：消さずに残す
  await openCase('C1500','見積・発注'); await w();
  yes=false; await p.click('[data-odel="O1"]'); await w(); ok('取り消す前に確かめる。やめると変わらない', dlg.pop().includes('行かないでください')&&(await one("select st from orders where id='O1'")).st==='承諾'); yes=true;
  await p.click('[data-odel="O1"]'); await saved();
  let r=await one("select st,cancelled_at,cancelled_by,cancel_ack_at,cancel_info from orders where id='O1'");
  ok('取り消しても発注の行は残り、日時と取り消す前の金額・状態が入る', r&&r.st==='取り消し'&&r.cancelled_at&&!r.cancel_ack_at&&r.cancel_info.amt===40000&&r.cancel_info.st==='承諾', r);
  let t=await T('#oList + .tw'); ok('「この案件の発注」に「取り消し」で残り、「業者はまだ見ていません」と出る', t.includes('AW-H0005')&&t.includes('取り消し')&&t.includes('¥40,000')&&t.includes('業者はまだ見ていません'), t);
  t=await T('#oList'); ok('合計には入らない', t.includes('合計 ¥0'), t);
  r=await one("select cost from case_money where id='C1500'"); ok('原価にも入らない', +r.cost===0, r);
  ok('明細は未発注に戻る', (await one("select order_id from lines where id='L1'")).order_id==='');
  await vend(); t=await T('#homeView',v);
  ok('業者のホームに「取り消し」のカードが出る', t.includes('会社が発注を取り消しました')&&t.includes('例題マンション 403')&&t.includes('この現場には行かないでください')&&t.includes('AW-H0005'), t);
  ok('取り消された現場は、「発注待ち」にも予定にも残らない', t.split('例題マンション 403').length===2&&!(await v.evaluate(()=>ALL.some(x=>x.p.proc_id==='Q1')))&&!(await T('#list',v)).includes('例題マンション'), t);
  ok('下のホームの印の数に入る', +(await v.textContent('#nbHome'))>=1);
  await shot('1-torikeshi',v);
  await v.goto('http://localhost:8787/order.html?t=tok-O1'); await v.waitForTimeout(900); t=await T('#sheet',v);
  ok('前のリンクで発注書を開いても「取り消されました」と出て、承諾できない', t.includes('この発注は取り消されました')&&!(await v.$('#accept')), t);
  await vend(); await v.click('[data-ack]'); await v.waitForTimeout(1300); t=await T('#homeView',v);
  ok('「確認しました」を押すとカードが消える', !t.includes('会社が発注を取り消しました')&&!!(await one("select cancel_ack_at a from orders where id='O1'")).a);
  await p.evaluate(()=>dbResync('test')); await w(1200); t=await T('#oList + .tw'); ok('台帳に「業者が確認」と日時が出る', t.includes('業者が確認')&&!t.includes('まだ見ていません'), t);
  await shot('2-torikeshi-daicho',p,'#oList + .tw');
  await p.evaluate(()=>undo()); await saved(); r=await one("select st,cancelled_at,cancel_info from orders where id='O1'"); ok('「元に戻す」で発注が生き返り、取り消しの印が消える', r.st==='承諾'&&!r.cancelled_at&&!r.cancel_info, r);
  ok('明細と工程も発注につながり直す', (await one("select order_id from lines where id='L1'")).order_id==='O1'&&(await one("select order_id,amt from procs where id='Q1'")).amt===40000);
  await p.click('[data-odel="O1"]'); await saved();
  await q("update orders set st='完了' where id='O1'"); ok('取り消した発注は、ほかの動きで「完了」に生き返らない', (await one("select st from orders where id='O1'")).st==='取り消し');
  await p.reload(); await w(1500); r=await p.evaluate(()=>[DB.orders.some(o=>o.id==='O1'),DB.ordX.some(o=>o.id==='O1')]); ok('読み直しても、生きている発注には混ざらない', !r[0]&&r[1], r);
  await p.evaluate(()=>{ dbDirty=true; return dbSaveNow(); }); await w(600); ok('保存し直しても、取り消した行は消えない', !!(await one("select 1 from orders where id='O1'")));

  // ---- 日程の変更（打診し直し）・都合が悪い
  await openCase('C1501','工程'); await w();
  t=await T('.askline.ok'); ok('「受けてもらえた」に日付と曜日が出る', t.includes(mdw(D(1))), t);
  await p.evaluate(([a,b])=>setDate('Q2',a,b),[D(5),D(6)]); await w(); await p.click('[data-rego="ask"]'); await saved();
  r=await one("select ask,ask_prev from procs where id='Q2'"); ok('打診し直すと、前の日程が残る', r.ask==='打診中'&&r.ask_prev.s===D(1)&&r.ask_prev.who==='見本内装', r);
  t=await T('.askline.wait'); ok('「打診中」にも期間と日数が出る', t.includes(`${mdw(D(5))}〜${mdw(D(6))}・2日間`), t);
  await vend(); t=await T('#homeView',v);
  ok('業者には「日程の変更」として、前→後で出る（金額は見せていないので出ない）', t.includes('日程の変更')&&t.includes('前に受けた現場です')&&t.includes(mdw(D(1)))&&t.includes('変更でよい')&&!t.includes('¥52,000'), t);
  await shot('3-nittei-henko',v);
  await v.click('#homeView [data-ans="Q2|0"]'); await v.waitForTimeout(300); ok('「都合が悪い」で窓が開く。まだ返事は送らない', !(await v.$eval('#ngm',e=>e.hidden))&&(await one("select ask from procs where id='Q2'")).ask==='打診中');
  const nd=await v.$$('.ngd'); await nd[0].fill(D(12)); await nd[1].fill(D(13)); await v.fill('#ngNote','その日はほかの現場が入っています。来週なら行けます。'); await shot('4-tsugou-warui',v);
  await v.click('#ngGo'); await v.waitForTimeout(1300);
  r=await one("select ask,who,ask_note,ask_days from procs where id='Q2'"); ok('行ける日とひとことが届く', r.ask==='辞退:見本内装'&&r.who===''&&r.ask_days.length===2&&r.ask_note.includes('来週なら'), r);
  await p.evaluate(()=>dbResync('test')); await w(1200); t=await T('.askline.ng');
  ok('台帳に、行ける日のボタンとひとことが出る', t.includes(`${mdw(D(12))}で打診し直す`)&&t.includes('来週なら行けます')&&t.includes('ほかの業者に打診する'), t); await shot('5-henji-daicho',p,'.askline.ng');
  t=await p.evaluate(()=>caseTodos(DB.cases.find(c=>c.id==='C1501')).map(x=>x.m).join('/')); ok('「次にやること」にも行ける日とひとことが出る', t.includes('行ける日')&&t.includes('来週なら'), t);
  await p.click(`[data-askday="Q2|${D(12)}"]`); await w(); t=await T('.askbox'); ok('行ける日を押すと、その日（同じ日数）の入った打診の窓が開く。まだ送らない', t.includes(`${md(D(12))}〜${md(D(13))}`)&&t.includes('見本内装')&&(await one("select ask from procs where id='Q2'")).ask.startsWith('辞退'), t);
  const m0=await T('.pmon b'); await p.click('[data-askgo="ask"]'); await saved(); const m1=await T('.pmon b');
  r=await one("select ask,who,start_date::text s,ask_note,ask_days,ask_prev from procs where id='Q2'"); ok('打診すると、前の返事のひとことは消える', r.ask==='打診中'&&r.who==='見本内装'&&r.s===D(12)&&!r.ask_note&&!r.ask_days&&!r.ask_prev, r);
  ok('打診しても、予定表の月は飛ばない', m0===m1, [m0,m1]);
  await vend(); t=await T('#homeView',v); ok('新しい打診は「日程の相談」（変更ではない）', t.includes('日程の相談')&&!t.includes('前に受けた現場'), t);
  // 予定表の月：見ている月（2か月先）で打診しても動かない
  await p.click('#pNext'); await w(); await p.click('#pNext'); await w(); const s0=await T('.pmon b'); const far=await p.evaluate(()=>procSeen.m+'-10');
  await p.evaluate(([d])=>{ const q=DB.procs.find(x=>x.id==='Q2'); askSheet('C1501','見本内装',d,d,'内装','Q2'); },[far]); await w(); await p.click('[data-askgo="ask"]'); await saved();
  ok('先の月を見ながら打診しても、見ていた月のまま', (await T('.pmon b'))===s0&&(await one("select start_date::text s from procs where id='Q2'")).s===far, [s0,await T('.pmon b')]);
  await p.click('#pPrev'); await w(); ok('「前の月」は1か月だけ動く', (await T('.pmon b'))!==s0);
  // 金額の前→後：発注書を送ってある工程だけ
  await q("update procs set ask='打診中',who='見本内装',ask_prev=$1,start_date=$2,order_id='O3x',amt=52000 where id='Q2'",[JSON.stringify({who:'見本内装',s:D(1),e:'',amt:45000}),D(5)]); await od('O3x','AW-H0099','C1501',D(5),null,'送付済');
  await vend(); t=await T('#homeView',v); ok('発注書を送ってあれば、金額も前→後で出る', t.includes('¥45,000')&&t.includes('¥52,000'), t); await shot('3b-nittei-kingaku',v);
  await q("update procs set order_id='',ask='',ask_prev=null where id='Q2'"); await q("delete from orders where id='O3x'"); await p.evaluate(()=>dbResync('test')); await w(1200);

  // ---- 発注：届いていない業者・相談
  await openCase('C1503','見積・発注'); await w(); await p.evaluate(()=>nextOrderSt('O4')); await saved();
  t=await T('#tellBox'); ok('通知もメールも無い業者に発注すると、押すまで消えない案内が出る', t.includes('見本内装 さんには、まだ届いていません')&&t.includes('AW-H0007'), t); await w(6500); ok('しばらくしても消えない', !!(await p.$('#tellBox .tellc'))); await shot('6-todoiteinai',p,'#tellBox');
  t=await p.evaluate(()=>{ window.__cp=''; copyText=x=>{ window.__cp=x; }; document.querySelector('#tellBox [data-tc="msg"]').click(); return window.__cp; }); ok('案内の文に、物件とリンクが入る', t.includes('見本コーポ 105')&&t.includes('order.html?t=')&&t.includes('見本内装'), t);
  await p.click('#tellBox [data-tc="x"]'); await w(); ok('「閉じる」で消える', !(await p.$('#tellBox .tellc')));
  await v.goto('http://localhost:8787/order.html?t=tok-O4'); await v.waitForTimeout(900); await shot('7-hacchusho-shita',v);
  await v.click('#talk'); await v.waitForTimeout(200); const td=await v.$$('.tkd'); await td[0].fill(D(9)); await v.fill('#tkNote','床の色を先に決めたいです'); await v.click('#tkGo'); await v.waitForTimeout(1300);
  r=await one("select st,talk from orders where id='O4'"); ok('相談が届く。発注書は返事待ちのまま', r.st==='送付済'&&r.talk.note.includes('床の色')&&r.talk.days[0]===D(9), r);
  t=await T('#sheet',v); ok('発注書に「相談を送りました」と出て、承諾もできる', t.includes('相談を送りました')&&!!(await v.$('#accept')), t.slice(-300));
  await p.evaluate(()=>dbResync('test')); await w(1200); t=await T('.talkrow'); ok('「この案件の発注」に相談が出る', t.includes('見本内装 さんから相談')&&t.includes('床の色')&&t.includes(mdw(D(9))), t); await shot('8-soudan-daicho',p,'#oList + .tw');
  t=await p.evaluate(()=>caseTodos(DB.cases.find(c=>c.id==='C1503')).map(x=>x.m).join('/')+issues().filter(x=>x.k==='発注の相談が届いた').length).catch(e=>String(e)); ok('「次にやること」と「要確認」に出る', t.includes('相談が届いている')&&t.endsWith('1'), t);
  await p.click('[data-talkok="O4"]'); await saved(); ok('「返事をした」で消える（発注書は承諾待ちのまま）', !(await p.$('.talkrow'))&&(await one("select st from orders where id='O4'")).st==='送付済');
  await v.reload(); await v.waitForTimeout(900); ok('業者の発注書からも「相談を送りました」が消える', !(await v.$('#talked'))); await v.click('#accept'); await v.waitForTimeout(900); ok('承諾できる（承諾のあとも「相談する」は残る）', (await one("select st from orders where id='O4'")).st==='承諾'&&!!(await v.$('#talk')));

  // ---- 完了報告・コメント
  await vend(); await v.click('#homeView [data-rep]'); await v.waitForTimeout(400); await v.fill('#rNote','浴室の換気扇から異音がします'); await v.click('#rSend'); await v.waitForTimeout(2500);
  t=await T('#casesView',v); ok('報告を送ると「報告」のタブが開き、「送りました」と出る', t.includes('完了報告を送りました')&&t.includes('サンプルハイツ 201')&&(await T('#cchips .on',v)).includes('報告'), t); await shot('9-houkoku-ato',v);
  await v.click('[data-ctab="go"]'); await v.waitForTimeout(200); ok('ほかのタブを開くと、案内は消える', await v.$eval('#cflash',e=>e.hidden));
  await p.evaluate(()=>dbResync('test')); await w(1200); await openCase('C1502','概要'); await w(); t=await T('.rnote'); ok('案件ページの承認ボタンの下に、業者のコメントが出る', t.includes('業者のコメント')&&t.includes('換気扇'), t); await shot('10-comment',p,'.card:has(.rnote)');
  await p.evaluate(()=>openDoneDlg('C1502')); await w(); t=await T('#doneDlg'); ok('完工の窓にもコメントが出る', t.includes('換気扇')); await shot('11-kankou',p,'#doneDlg .askbox'); await p.click('#dkNo'); await w();

  // ---- 請求書
  await p.evaluate(()=>approveReport(DB.reports.find(r=>r.proc==='Q3').id)); await saved();
  await vend(); await v.click('.bnav [data-m="bill"]'); await v.waitForTimeout(700); if(!(await v.$('#bctaGo:not([disabled])'))||await v.$eval('#bcta',e=>e.hidden)){ await v.evaluate(([a,b])=>{ BF=a; BTo=b; billSelReset(); drawBill(); },[M+'-01',D(0)]); }
  await v.click('#bctaGo'); await v.waitForTimeout(300); t=await T('#prem',v); ok('登録番号が無いときは、出す前に知らせる（このまま出せる）', !(await v.$eval('#preNoInv',e=>e.hidden))&&t.includes('出すと自動で付きます')&&!t.includes('支払の区分'), t); await shot('12-seikyu-tashikame',v);
  await v.click('#preGo'); await v.waitForTimeout(1500); r=await one("select id,no,month,st from invoices where who='見本内装'"); const pre=r.month.slice(2,4)+r.month.slice(5,7);
  ok('請求書の番号が付く', r.no===pre+'-01', r); t=await T('#docBody',v); ok('書面に請求書番号が出る', t.includes('請求書番号 '+r.no), t); await v.click('#docClose');
  await p.evaluate(()=>dbResync('test')); await w(1200); await p.evaluate(([m])=>{ payMon=m; tab='pay'; render(); },[r.month]); await w();
  const iv=r.id; await p.evaluate(id=>cancelInvoice(id),iv); await saved();
  r=await one("select st,cancelled_at,no from invoices where id=$1",[iv]); ok('請求書を取り消しても行は残り、印と日時が付く', r&&r.st==='取り消し'&&!!r.cancelled_at, r);
  ok('載っていた報告は、また請求できる', (await one("select invoice_id from reports where proc_id='Q3'")).invoice_id==='');
  r=await p.evaluate(id=>[DB.invoices.some(x=>x.id===id),DB.invX.some(x=>x.id===id),vPayInvoices().includes('取り消し')],iv); ok('台帳では「取り消し」の行として残る（支払の計算には入らない）', !r[0]&&r[1]&&r[2], r);
  await p.evaluate(id=>showInvoice(id),iv); await w(); t=await T('.ask'); ok('取り消した請求書も開ける（取り消しのボタンは無い）', t.includes('取り消した請求書')&&!(await p.$('#invCancel'))); await p.click('.ask #askNo');
  await q("update invoices set st='支払済' where id=$1",[iv]); ok('取り消した請求書は、支払済みに変わらない', (await one("select st from invoices where id=$1",[iv])).st==='取り消し');
  await vend(); await v.click('.bnav [data-m="bill"]'); await v.waitForTimeout(700); await v.evaluate(([a,b])=>{ BF=a; BTo=b; BT='hist'; billSelReset(); drawBill(); },[M+'-01',D(0)]); t=await T('#blist',v); ok('業者の履歴にも「取り消し」で残る', t.includes('取り消し')&&t.includes(pre+'-01'), t); await shot('13-rireki',v);
  // ---- 支払明細書
  await p.evaluate(m=>{ payMon=m; return makeStatement('見本内装'); },pre?`20${pre.slice(0,2)}-${pre.slice(2)}`:M); await saved();
  r=await one("select no,st,kind,total from invoices where who='見本内装' and st<>'取り消し'"); ok('次の番号は 02（取り消した番号は使い回さない）', r&&r.no===pre+'-02'&&r.kind==='支払明細書', r);
  await vend(); t=await T('#homeView',v); ok('業者のホームに「支払明細書を確認する」が出る', t.includes('支払明細書を確認する')&&t.includes('¥33,000'), t); await shot('14-meisaisho',v);
  await v.click('[data-stmt]'); await v.waitForTimeout(900); ok('押すと明細書が開く', !(await v.$eval('#docm',e=>e.hidden))&&!(await v.$eval('#docOk',e=>e.hidden))); await v.click('#docOk'); await v.waitForTimeout(1500);
  t=await T('#homeView',v); ok('「内容を確認しました」でホームから消える', !t.includes('支払明細書を確認する')&&(await one("select st from invoices where no=$1",[pre+'-02'])).st==='確認済', t);
  // ---- ほかの業者のリンクでは触れない
  await q("insert into vendors(id,name,type,token,active) values ('VX','別の業者','外注','t-other',true)");
  await q("update orders set cancel_ack_at=null where id='O1'");
  r=await one("select ack_cancel('t-other','tok-O1') a, answer_ask_note('t-other','Q2','x','[]') n, my_cancels('t-other') l"); ok('ほかの業者のリンクでは、取り消しの確認も返事もできない', r.a===false&&r.n==='ng'&&r.l.length===0, r);
  ok('画面のエラーなし', !errs.length, errs);
  console.log(res.every(Boolean)?`ALL OK ${res.length}/${res.length}`:`SOME NG ${res.filter(Boolean).length}/${res.length}`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(Boolean)?0:1);
})().catch(e=>{ console.log('NG  途中で止まった',e.message.slice(0,600)); process.exit(1); });

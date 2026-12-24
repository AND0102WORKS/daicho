// 通しの試しの残り（手間・見間違いの直し）（./reset.sh のあとに node tema.js）：
// 案件の番号は会社全体で1つの並び／まとめて発注・「発注 3/4」／この端末の日付・支払予定日が土日のとき／工期の読み取り／
// 請求書を作ったあとのステータスの窓／設定は本部の行に保存／精算のチームのボタン／頼まれた案件は請求に出さない／全チームの月次は二重に数えない
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  const res=[]; const ok=(n,cnd,x)=>{ res.push(!!cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined&&!cnd?'  '+JSON.stringify(x):'')); };
  await q("update cases set sales_rep='見本 太郎',st='受注',ord='未' where id='C1302'"); await q("delete from lines where case_id='C1302'"); await q("delete from procs where case_id='C1302'");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind,budget) values ('LA','C1302',1,'ルームクリーニング','全室',1,'式',30000,20000,'清掃',20000),('LB','C1302',2,'クロス貼替','LDK',42,'㎡',1200,800,'内装',800),('LC','C1302',3,'水栓交換','洗面所',1,'箇所',18000,12000,'水道設備',12000),('LD','C1302',4,'照明器具','玄関',1,'台',9000,0,'電気設備',0)");
  await q("insert into procs(id,case_id,kind,who,start_date,end_date,ask) values ('X1','C1302','内装','FORCE-ONE',current_date+3,current_date+4,'受諾'),('X2','C1302','水道設備','長沼俊介',current_date+5,current_date+5,'受諾'),('X3','C1302','清掃','長沼俊介',current_date+6,current_date+6,'受諾'),('X4','C1302','電気設備','FORCE-ONE',current_date+6,null,'')");
  // 同じ番号の案件が2つ（昔の作りで、チームが違うと起きた）
  await q("insert into cases(id,client,prop,kind,st,live) values ('N7001-aa1','日本財託','見本かさなり 101','清掃','受付',true),('N7001-bb2','日本財託','見本かさなり 102','清掃','受付',true)");
  // チームどうしの発注：本部の案件 C1400 の内装を B に頼んだ。B の台帳に CT9 ができて、完工している
  await q("insert into cases(id,client,prop,kind,st,live,ord,sales,plan,done,sales_rep) values ('C1400','日本財託','見本ハイツ 201','工事一式','完工',true,'済',120000,current_date,current_date,'見本 太郎')");
  await q("insert into orders(id,no,case_id,who,kind,start_date,st,to_org) values ('OT1','AW-H0900','C1400','','内装',current_date-3,'完了','fc_b')");
  await q("insert into procs(id,case_id,kind,who,start_date,amt,order_id,prog) values ('XT','C1400','内装','',current_date-3,50000,'OT1','完了')");
  await q("insert into cases(id,org,client,prop,kind,st,live,ord,sales,plan,done,src,from_order,from_org) values ('CT9','fc_b','本部','見本ハイツ 201','工事一式','完工',true,'未',50000,current_date,current_date,'チームから','OT1','hq')");

  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Tokyo',locale:'ja-JP'});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); const dlg=[]; p.on('dialog',x=>{ dlg.push(x.message()); return x.accept(); });
  const w=t=>p.waitForTimeout(t||350), saved=()=>w(1700), T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  await p.goto('http://localhost:8787/'); await w(2000);

  // ---- 案件の番号：会社全体で1つの並び
  let r=await p.evaluate(()=>caseNoPool.slice());
  ok('開くと、次の番号を1つ先に取っている（今ある一番大きい番号より先）', r.length===1&&r[0]===7002, r);
  const n1=await p.evaluate(()=>caseNoTake()); await w(900); const n2=await p.evaluate(()=>caseNoTake()); await w(900);
  ok('使うたびに次の番号（7002 → 7003）。サーバーが数えている', n1===7002&&n2===7003&&+(await one("select value from counters where org='hq' and name='case'")).value===7004, {n1,n2});
  await q("insert into cases(id,client,prop,kind,st,live) values ('N9000-zz9','日本財託','見本あとから 1','清掃','受付',true)");
  ok('古い画面で大きい番号の案件が立っていても、その先から数える', (await p.evaluate(()=>sb.rpc('next_case_no',{p_n:3}).then(x=>+x.data)))===9003);
  r=await p.evaluate(()=>({ct:caseCode({id:'CT12ab34'}),c:caseCode({id:'C1302'}),n:caseCode({id:'N7002-ab1x'}),dup:matGuess(['AW-7001']).cid||'',uni:matGuess(['AW-1302']).cid||''}));
  ok('案件No：頼まれた案件（CT…）の英数字を番号と読みちがえない', r.ct===''&&r.c==='AW-1302'&&r.n==='AW-7002', r);
  ok('材料の注文の振り分け：同じ番号の案件が2つあるときは決めない（人が選ぶ）。1つなら決まる', r.dup===''&&r.uni==='C1302', r);

  // ---- まとめて発注・発注 3/4
  await p.evaluate(()=>{ openCasePage('C1302','見積・発注'); oMode='発注'; render(); }); await w();
  ok('発注のタブの下に「まとめて発注（4件）」', (await T('[data-bulkord]')).includes('まとめて発注（4件）'));
  await p.click('[data-bulkord]'); await w();
  let t=await T('#bulkOrd');
  ok('窓：業者と日程が決まった工程が並ぶ。0円の行は選べず、わけが出る', (await p.$$('#bulkOrd [data-bo]')).length===4&&(await p.$$('#bulkOrd [data-bo]:disabled')).length===1&&t.includes('金額が 0円')&&t.includes('3件を発注する')&&t.includes('65,600'), t.slice(0,300));
  await p.click('#bulkOrd #askYes'); await w(2600);
  r=await q("select who,kind,st,start_date::text s,end_date::text e,due::text d from orders where case_id='C1302' order by no");
  ok('3枚の発注書が「送付済」でできる（日程は工程から・回答期限は着工の前の日）', r.length===3&&r.every(o=>o.st==='送付済'&&o.s&&o.d<o.s)&&r[0].who==='FORCE-ONE'&&!!r[0].e&&!r[1].e, r);
  ok('金額0円の工程は、発注書ができていない', (await one("select order_id from procs where id='X4'")).order_id==null||(await one("select order_id from procs where id='X4'")).order_id==='');
  r=await p.evaluate(()=>ordBadge(DB.cases.find(x=>x.id==='C1302')));
  ok('案件の印は「発注 3/4」（発注済ではない）', r.includes('発注 3/4'), r);
  await p.evaluate(()=>{ const b=document.getElementById('tellBox'); if(b)b.remove(); });

  // ---- 日付・支払予定日
  r=await p.evaluate(()=>({a:dayOf('2026-12-23T16:30:00Z'),b:dayOf('2026-12-23'),c:dayOf('')}));
  ok('夜中に作ったものの日付は、この端末（日本）の日付で出す', r.a==='2026-12-24'&&r.b==='2026-12-23'&&r.c==='', r);
  r=await p.evaluate(()=>{ const o={}; for(const h of ['','prev','next']){ DB.co=Object.assign({},DB.co||{},{payHol:h}); o[h||'none']=[payShift('2026-12-26'),payShift('2026-12-27'),payShift('2026-12-25')]; } return Object.assign(o,{w:mdW('2026-12-26'),d:mdW('2026-12-25')}); });
  ok('支払予定日が土日のとき：そのまま／前の平日／次の平日（設定で選ぶ）', r.none.join()==='2026-12-26,2026-12-27,2026-12-25'&&r.prev.join()==='2026-12-25,2026-12-25,2026-12-25'&&r.next.join()==='2026-12-28,2026-12-28,2026-12-25', r);
  ok('土日の支払予定日には曜日を出す（平日には出さない）', r.w.includes('（土）')&&!/（/.test(r.d), r);

  // ---- 工期の読み取り
  r=await p.evaluate(()=>[ncSpan('2026/12/10〜2026/12/20'),ncSpan('12月10日～20日'),ncSpan('2026年12月10日')].map(x=>x.map(d=>String(d||'').slice(5)).join('>')));
  ok('工期「12/10〜12/20」を、始まりと終わりの2つの日付として読む', r[0]==='12-10>12-20'&&r[1]==='12-10>12-20'&&r[2]==='12-10>', r);

  // ---- 請求書を作ったあとのステータスの窓
  await p.evaluate(()=>{ const c=DB.cases.find(x=>x.id==='C1400'); billStAsk('R-2612-001',[{case_id:c.id}]); }); await w();
  t=await T('#billSt');
  ok('請求書を作ると「案件のステータスも進めますか」（勝手には進めない）', t.includes('見本ハイツ 201')&&t.includes('いま 完工')&&(await one("select st from cases where id='C1400'")).st==='完工', t);
  const to=await p.inputValue('#bsTo'); await p.click('#billSt #askYes'); await saved();
  ok('「進める」を押すと、選んだステータスになる', (await one("select st from cases where id='C1400'")).st===to&&to!=='完工', to);
  await p.evaluate(()=>{ const c=DB.cases.find(x=>x.id==='C1400'); billStAsk('R-2612-001',[{case_id:c.id}]); }); await w();
  ok('もう進んでいる案件だけなら、窓は出ない', !(await p.$('#billSt')));

  // ---- 要確認：完工していない案件に「原価なし」「請求月なし」を出さない
  r=await p.evaluate(()=>{ tab='check'; render(); return document.querySelector('#main').textContent; });
  ok('要確認：受注したばかりの案件に「原価なし」「請求月なし」を出さない', !r.includes('原価なし')&&!/請求月なし[^▾]*プレール/.test(r.split('▾').slice(1).join('▾')), r.slice(0,200));

  // ---- A チームを見ている管理者が設定を変える → 本部の行に入る（全チーム共通）
  await p.click('#orgBtn'); await w(250); await p.click('[data-orgsw="fc_a"]'); await w(2200);
  await p.evaluate(()=>{ DB.co=Object.assign({},DB.co||{},{payHol:'next'}); save(); }); await saved();
  r=await q("select org,value->>'payHol' h from settings where key='co' order by org");
  ok('チームを見ているときに変えた設定も、本部の行に保存される（チームごとにばらけない）', r.length===1&&r[0].org==='hq'&&r[0].h==='next', r);

  // ---- 精算：画面の中のチームのボタンが効く
  await p.evaluate(()=>{ tab='seisan'; render(); }); await w(900);
  ok('左上が A チームなら、最初は A の精算書', await p.evaluate(()=>seiOrg)==='fc_a');
  await p.click('.bseg [data-seiorg="fc_b"]'); await w(900);
  ok('画面の中の「Bチーム」を押すと、B に切り替わる', await p.evaluate(()=>seiOrg)==='fc_b'&&(await p.$eval('.bseg [data-seiorg="fc_b"]',e=>e.classList.contains('on'))));
  await p.click('.bseg [data-seiorg=""]'); await w(900);
  ok('「全チーム」を押すと、一覧に戻る', await p.evaluate(()=>seiOrg)===''&&(await T('#main')).includes('Cチーム'));

  // ---- 頼まれた案件は請求に出さない
  await p.click('#orgBtn'); await w(250); await p.click('[data-orgsw="fc_b"]'); await w(2200);
  await p.evaluate(()=>{ tab='bill'; bMode='month'; iMonth=THIS_M; render(); }); await w(700);
  t=await T('#main');
  ok('B の請求：ほかのチームから頼まれた案件は「未請求」に出さず、精算に入ると書く', (await p.evaluate(()=>billCases().length))===0&&t.includes('ほかのチームから頼まれた案件 1件（¥50,000）')&&t.includes('精算'), t.slice(0,300));
  ok('下書きにも入らない', (await p.evaluate(()=>billDraft('本部',THIS_M).items.length))===0);

  // ---- 全チームの月次：チームどうしの発注を二重に数えない
  await p.click('#orgBtn'); await w(250); await p.click('[data-orgsw="*"]'); await w(2200);
  await p.evaluate(()=>{ tab='pl'; render(); }); await w(900);
  r=await p.evaluate(()=>{ const now=fmtD(new Date()), cy=+now.slice(0,4), cm=+now.slice(5,7), fy=cm>=PL_FY_START?cy:cy-1, a=`${fy}-${String(PL_FY_START).padStart(2,'0')}`, z=addM(a,11);
    let s=0,k=0,raw=0; DB.cases.forEach(x=>{ const m=ym(planOf(x)); if(!m||m<a||m>z)return; raw+=salesEx(x); if(!x.fromOrder)s+=salesEx(x); k+=costOf(x.id); });
    return {s,k:k-50000,raw,kpi:document.querySelector('#main').textContent.replace(/\s+/g,' ').slice(0,400),note:(document.getElementById('plIn')||{}).textContent||''}; });
  ok('全チーム：売上高は顧客からの分だけ（頼まれた 50,000 を足さない）', r.raw===r.s+50000&&r.kpi.includes(r.s.toLocaleString('ja-JP'))&&!r.kpi.includes(r.raw.toLocaleString('ja-JP')), r);
  ok('全チーム：売上原価からも、頼んだ 50,000 を除く・わけを下に書く', r.kpi.includes(r.k.toLocaleString('ja-JP'))&&r.note.includes('¥50,000')&&r.note.includes('両方から除いている'), r);
  await p.click('#orgBtn'); await w(250); await p.click('[data-orgsw="fc_b"]'); await w(2200);
  await p.evaluate(()=>{ tab='pl'; render(); }); await w(900);
  ok('チームを1つ選ぶと、そのチームの売上（頼まれた 50,000）はそのまま出る', (await T('#main')).includes('50,000')&&!(await p.$('#plIn')));

  ok('画面のエラーなし', errs.length===0, errs);
  console.log(`\n${res.filter(Boolean).length}/${res.length}`+(res.every(Boolean)?'':'  SOME NG'));
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(Boolean)?0:1);
})().catch(e=>{ console.log('NG  途中で止まった '+e.message); process.exit(1); });

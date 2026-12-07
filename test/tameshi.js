// 試しの発注（./reset.sh のあとに node tameshi.js）
//  発注に「試し」の印を付けると、業者ページ（発注・工程・完了報告・請求・発注書のリンク）から外れる。印を外せば戻る。台帳では灰色の「試し」
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='aa11bb22cc33dd44ee55ff66';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("update vendors set token=$1, active=true where id='V1'",[VT]);
  const vn=(await one("select name from vendors where id='V1'")).name;
  await q("update cases set st='受注', addr='東京都江東区豊洲5-1' where id='C1302'");
  await q("update procs set amt=0, who=$1, start_date=current_date-3, end_date=null where id='P1'",[vn]);
  await q("insert into lines(id,case_id,no,name,qty,unit,sell,price,kind) values ('LX','C1302',1,'ルームクリーニング',1,'式',30000,20000,'清掃') on conflict do nothing");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1300,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); let dlg=[]; p.on('dialog',x=>{ dlg.push(x.message()); x.accept(); });
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const saved=()=>p.waitForTimeout(1600);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  const d=await p.evaluate(()=>fmtD(new Date(Date.now()-3*864e5)));
  await p.evaluate(async([d,vn])=>{ await createOrder('C1302',['LX'],{who:vn,kind:'清掃',start:d,end:'',due:'',naiyo:'',memo:'',proc:'P1'},true); save(); },[d,vn]); await saved();
  const o=await one("select id,token from orders where case_id='C1302'");
  await p.evaluate(id=>nextOrderSt(id),o.id); await saved();
  await q("select order_accept($1,'業者')",[o.token]);
  await q("insert into reports(id,org,proc_id,case_id,who,done_date,base,extra,st) values ('RP','hq','P1','C1302',$1,current_date-2,20000,0,'承認')",[vn]);
  await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(800);
  const cnt=async()=>({ord:(await q("select * from my_orders($1)",[VT])).length, job:(await q("select * from my_job_orders($1)",[VT])).length,
    sch:(await q("select * from my_schedule($1,current_date-30,current_date+30) where proc_id='P1'",[VT])).length,
    bill:(await one("select jsonb_array_length(my_billing($1)->'items') n",[VT])).n, view:(await q("select * from order_view($1)",[o.token])).length});
  let x=await cnt();
  ok('印を付ける前：業者ページに発注・工程・請求できる物件・発注書が出る', x.ord===1&&x.job===1&&x.sch===1&&x.bill===1&&x.view===1, x);
  // 台帳：案件の発注の一覧で「試しにする」
  await p.evaluate(()=>{ tab='order'; oCase='C1302'; oView='make'; oMode='発注'; render(); }); await p.waitForTimeout(400);
  dlg=[]; await p.click(`[data-otrial="${o.id}"]`); await saved();
  ok('「試しにする」は確かめてから（消さない・戻せると出る）', dlg.length===1&&dlg[0].includes('戻せます'), dlg);
  ok('DB に試しの印が入る', (await one("select trial from orders where id=$1",[o.id])).trial===true);
  x=await cnt();
  ok('試しにすると、業者ページの発注・工程・請求・発注書のページから外れる', x.ord===0&&x.job===0&&x.sch===0&&x.bill===0&&x.view===0, x);
  ok('試しの発注は業者が承諾できない', (await q("select order_accept($1,'x')",[o.token]))[0].order_accept===null);
  let e=null; try{ await q("select issue_invoice_pick($1,current_date-30,current_date,array['RP'])",[VT]); }catch(er){ e=er.message; }
  ok('試しの発注の完了報告は請求書にできない', !!e&&e.includes('empty'), e);
  ok('台帳では灰色の「試し」で残る', await p.locator('tr.trialrow .trialtag').count()===1);
  ok('試しの発注は「発注」「承諾」などで進められない（ボタンが出ない）', await p.locator(`[data-onext="${o.id}"]`).count()===0);
  ok('明細と原価はそのまま（発注に付いたまま）', (await one("select order_id from lines where id='LX'")).order_id===o.id);
  // 発注の一覧
  await p.evaluate(()=>{ oView='list'; oSt='未完了'; oMonth='すべて'; render(); }); await p.waitForTimeout(300);
  const inList=async()=>p.evaluate(no=>[...document.querySelectorAll('tbody td')].some(td=>td.innerText.trim()===no),(await one("select no from orders where id=$1",[o.id])).no);
  ok('発注の一覧（未完了）に試しは出ない', !(await inList()));
  await p.evaluate(()=>{ oSt='試し'; render(); }); await p.waitForTimeout(300);
  ok('状態で「試しの発注」を選ぶと出る', await inList());
  // 戻す
  await p.evaluate(()=>{ oView='make'; render(); }); await p.waitForTimeout(300);
  dlg=[]; await p.click(`[data-otrial="${o.id}"]`); await saved();
  x=await cnt();
  ok('「試しを外す」で業者ページにまた出る（確かめの窓なし）', dlg.length===0&&x.ord===1&&x.sch===1&&x.bill===1&&x.view===1, x);
  // 発注の無い工程（打診だけ）にも印を付けられる
  await q("insert into procs(id,org,case_id,kind,who,start_date,ask,ask_at) values ('PX','hq','C1302','内装',$1,current_date+5,'打診中',now())",[vn]);
  ok('打診中の工程は業者ページに出る', (await q("select * from my_asks($1) where proc_id='PX'",[VT])).length===1);
  await q("update procs set trial=true where id='PX'");
  ok('工程に試しの印を付けると、打診が業者ページから外れる', (await q("select * from my_asks($1) where proc_id='PX'",[VT])).length===0);
  await q("update procs set ask='受諾' where id='PX'");
  ok('受諾済みの試しの工程も、業者ページの工程に出ない', (await q("select * from my_schedule($1,current_date,current_date+30) where proc_id='PX'",[VT])).length===0);
  await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(800);
  ok('台帳も工程の試しの印を読む', await p.evaluate(()=>trialProc('PX')));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'NG あり');
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(Boolean)?0:1);
})().catch(e=>{ console.error(e); process.exit(1); });

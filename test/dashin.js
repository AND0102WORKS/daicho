// 工程を組む：予定表のマスは2回押す（開始日 → 完了日）→ 確かめの窓（打診する／承諾済み／やめる）。押すまで何も入らない（./reset.sh のあとに node dashin.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("update vendors set token='aa11bb22cc33dd44ee55ff66', active=true where id='V1'");
  await q("insert into vendor_push(org,vendor_id,endpoint,p256dh,auth) values ('hq','V1','https://push.example.com/x','K','A')");
  await q("insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LD1','C1302',1,'ルームクリーニング','全室',1,'式',30000,22000,'清掃'),('LD2','C1302',2,'','',1,'式',0,0,'清掃')");
  const before=await one("select who,start_date::text s,end_date::text e,coalesce(ask,'') ask from procs where id='P1'");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), w=()=>p.waitForTimeout(400);
  const now=()=>one("select who,start_date::text s,end_date::text e,coalesce(ask,'') ask from procs where id='P1'");
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1500);
  await p.evaluate(()=>{ tab='proc'; pCase='C1302'; pHide=true; avOne='清掃'; render(); }); await p.waitForTimeout(800);
  const days=await p.$$eval('.avwrap td.av.free[data-ask^="長沼俊介|"]',a=>a.map(x=>x.dataset.ask));
  const A=days[days.length-6], B=days[days.length-4], sel=d=>`td.av[data-ask="${d}"]`;
  // 1回目：開始日
  await p.click(sel(A)); await w();
  ok('1回目のクリック：開始日に色が付き、案内が出る。窓は出ず、工程にも何も入らない', await p.$eval(sel(A),x=>x.classList.contains('sel1'))&&(await T('.avhelp')).includes('終わりの日を押してください')&&!(await p.$('.ask'))&&JSON.stringify(await now())===JSON.stringify(before));
  await p.screenshot({path:__dirname+'/dashin1.png'});
  await p.keyboard.press('Escape'); await w();
  ok('Esc でやり直せる', !(await p.$('td.av.sel1'))&&!(await T('.avhelp')).includes('終わりの日'));
  // 2回目：完了日 → 確かめの窓
  await p.click(sel(A)); await w(); await p.click(sel(B)); await w();
  let t=await T('.ask');
  const dA=A.split('|')[1], dB=B.split('|')[1], mdj=d=>(+d.slice(5,7))+'/'+(+d.slice(8,10));
  ok('2回目のクリック：確かめの窓に期間が出る。ボタンは「やめる・承諾済み・打診する」の3つ', t.includes(mdj(dA))&&t.includes(mdj(dB))&&t.includes('まだ何も入っていません')&&(await p.$$eval('.ask [data-askgo]',a=>a.map(x=>x.textContent.trim()).join('|')))==='やめる|承諾済み|打診する', t.slice(0,120));
  ok('伝わる内容：名前のある明細だけ（空の行は出ない）。携帯に通知が出ることも分かる', t.includes('全室 ルームクリーニング')&&t.includes('明細 1件')&&!/・\s*1式/.test(t)&&t.includes('携帯に通知が出ます'));
  ok('窓が出ている間も、まだ何も保存されていない', JSON.stringify(await now())===JSON.stringify(before));
  await p.screenshot({path:__dirname+'/dashin2.png'});
  await p.click('.ask [data-askgo="undo"]'); await p.waitForTimeout(1500);
  ok('「やめる」：何も入らない', JSON.stringify(await now())===JSON.stringify(before)&&!(await p.$('.ask')));
  // 打診する
  await p.click(sel(A)); await w(); await p.click(sel(B)); await w(); await p.click('.ask [data-askgo="ask"]'); await p.waitForTimeout(4500);
  let n=await now(); const lg=await q("select proc_id,kind,ok from notify_log");
  ok('「打診する」：工程に開始日〜完了日で入り、打診中になる', n.who==='長沼俊介'&&n.s===dA&&n.e===dB&&n.ask==='打診中', n);
  ok('業者の携帯に通知し、記録が残る', lg.length===1&&lg[0].proc_id==='P1'&&lg[0].ok&&(await T('#toast')).includes('携帯の通知（1台） で打診を知らせた'), {lg,toast:await T('#toast').catch(()=>'')});
  // 1日だけ・承諾済み
  await p.evaluate(()=>{ const x=DB.procs.find(y=>y.id==='P1'); x.ask=''; x.who=''; x.date=''; x.end=''; save(); render(); }); await p.waitForTimeout(1800);
  await p.click(sel(B)); await w(); await p.click(sel(B)); await w();
  ok('同じマスを2回押すと1日だけ', (await T('.ask')).includes(mdj(dB))&&!(await T('.ask')).includes('〜'));
  await p.click('.ask [data-askgo="ok"]'); await p.waitForTimeout(1800); n=await now();
  ok('「承諾済み」：打診は送らず、確定（受諾）の工程として入る', n.who==='長沼俊介'&&n.s===dB&&(n.e===null||n.e===dB)&&n.ask==='受諾'&&(await q("select 1 from notify_log")).length===1, n);
  // 通知が未設定の業者
  await q("delete from vendor_push"); await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(900);
  await p.evaluate(()=>{ const x=DB.procs.find(y=>y.id==='P1'); x.ask=''; x.who=''; x.date=''; x.end=''; save(); render(); }); await p.waitForTimeout(1800);
  await p.click(sel(A)); await w(); await p.click(sel(A)); await w();
  ok('通知が未設定の業者：窓で分かる', (await T('.ask')).includes('携帯の通知が未設定'));
  await p.click('.ask [data-askgo="ask"]'); await p.waitForTimeout(4500);
  ok('押したあと「文面をコピー」で知らせるよう案内する', (await T('#toast')).includes('未設定')&&(await T('#toast button')).includes('文面をコピー'), await T('#toast').catch(()=>''));
  // 区分のタブと違う区分の人を、名前で探して押したとき（清掃のタブのまま、リペアの人）
  const dl=[]; p.on('dialog',x=>dl.push(x.message()));
  await p.evaluate(()=>{ document.querySelectorAll('.ask').forEach(x=>x.remove());
    const v0=DB.vendors.find(v=>v.name==='長沼俊介');
    DB.vendors.push(Object.assign({},v0,{id:'VTR1',name:'リペア太郎',full:'',defKind:'リペア補修',kinds:'',token:''}),Object.assign({},v0,{id:'VTC1',name:'清掃花子',full:'',defKind:'清掃',kinds:'',token:''}));
    DB.procs.filter(x=>x.case==='C1302'&&x.id!=='P1').forEach(x=>{ x.kind='AW検査'; });
    const p1=DB.procs.find(x=>x.id==='P1'); p1.kind='清掃'; p1.who='長沼俊介'; p1.ask='打診中'; p1.order=''; p1.prog='';
    DB.procs.push({id:'PRP1',case:'C1302',kind:'リペア補修',who:'',date:p1.date,amt:0,month:'',prog:''});
    avOne='清掃'; avQ='リペア'; render(); }); await p.waitForTimeout(600);
  const rd=await p.$$eval('.avwrap td.av.free[data-ask^="リペア太郎|"]',a=>a.map(x=>x.dataset.ask)); const RD=rd[rd.length-3];
  await p.click(sel(RD)); await w(); await p.click(sel(RD)); await w();
  const kb=await T('.askbox'), kn=await p.$$eval('.ask [data-askgo="ok"],.ask [data-askgo="ask"]',a=>a.length);
  ok('タブ（清掃）と区分が合わない人：先に区分を選ぶ窓が出る（勝手に決めない）', kb.includes('どの工程を打診しますか')&&kn===0&&kb.includes('清掃')&&kb.includes('リペア補修'), kb.slice(0,120));
  await p.click('.ask [data-askk="リペア補修"]'); await w();
  const at=await T('.askbox');
  await p.click('.ask [data-askgo="ok"]'); await p.waitForTimeout(600);
  const st=await p.evaluate(()=>({p1:DB.procs.find(x=>x.id==='P1').who, ask:DB.procs.find(x=>x.id==='P1').ask, rp:DB.procs.find(x=>x.id==='PRP1').who}));
  ok('清掃のタブのまま、名前で探したリペアの人を押す：リペア補修の工程に入る。清掃の工程（打診中の人）は入れ替わらない', at.includes('リペア補修')&&st.p1==='長沼俊介'&&st.ask==='打診中'&&st.rp==='リペア太郎'&&dl.length===0, {st,at:at.slice(0,60)});
  // 打診中の人がいる工程に、同じ区分の別の人を入れるときは、必ず確かめる
  await p.evaluate(()=>{ avQ='清掃花子'; render(); }); await p.waitForTimeout(600);
  const cd=await p.$$eval('.avwrap td.av.free[data-ask^="清掃花子|"]',a=>a.map(x=>x.dataset.ask)); const CD=cd[cd.length-3];
  await p.click(sel(CD)); await w(); await p.click(sel(CD)); await w();
  ok('打診中の人がいる工程に、別の人を入れようとすると「打診中です。入れ替えますか」と確かめる（黙って入れ替えない）', dl.length===1&&dl[0].includes('長沼俊介')&&dl[0].includes('打診中です')&&dl[0].includes('入れ替えますか'), dl);
  // 内装の人が内装を承諾済みの同じ日に、空いている清掃の工程を打診する（清掃のタブで名前で探して押す）
  await p.evaluate(()=>{ document.querySelectorAll('.ask').forEach(x=>x.remove());
    const v0=DB.vendors.find(v=>v.name==='長沼俊介');
    DB.vendors.push(Object.assign({},v0,{id:'VNA1',name:'内装次郎',full:'',defKind:'内装',kinds:'',token:''}));
    const d=DB.procs.find(x=>x.id==='PRP1').date;
    DB.procs.push({id:'PNA1',case:'C1302',kind:'内装',who:'内装次郎',date:d,amt:0,month:'',prog:'',ask:'受諾'});
    DB.procs.push({id:'PCL2',case:'C1302',kind:'清掃',who:'',date:d,amt:0,month:'',prog:''});
    avOne='清掃'; avQ='内装次郎'; render(); }); await p.waitForTimeout(600);
  const nd=await p.$$eval('.avwrap td.av[data-ask^="内装次郎|"]',a=>a.map(x=>x.dataset.ask));
  const ND='内装次郎|'+(await p.evaluate(()=>DB.procs.find(x=>x.id==='PNA1').date));
  await p.click(sel(ND)); await w(); await p.click(sel(ND)); await w();
  const kb2=await T('.askbox');
  ok('清掃のタブで内装の人を押す：区分を選ぶ窓に「清掃 業者未定」と「内装 承諾済み」が並ぶ', kb2.includes('どの工程を打診しますか')&&/清掃\s*業者未定/.test(kb2)&&/内装\s*承諾済み/.test(kb2), kb2.slice(0,200));
  await p.click('.ask [data-askk="清掃"]'); await w();
  const at2=await T('.askbox');
  await p.click('.ask [data-askgo="ask"]'); await p.waitForTimeout(1500);
  const st2=await p.evaluate(()=>({cl:DB.procs.filter(x=>x.case==='C1302'&&x.kind==='清掃').map(x=>x.id+':'+x.who+':'+(x.ask||'')), na:DB.procs.find(x=>x.id==='PNA1')}));
  ok('清掃を選んで打診する：空いていた清掃の工程に打診中で入る。内装の承諾はそのまま', at2.includes('この内容で工程に入れますか')&&st2.cl.includes('PCL2:内装次郎:打診中')&&st2.na.ask==='受諾'&&st2.na.who==='内装次郎', {st2,nd:nd.length});
  await p.evaluate(()=>{ document.querySelectorAll('.ask').forEach(x=>x.remove()); avQ='';
    // 業者が業者ページで承諾した（共有の保存から届いた）とき
    const p1=DB.procs.find(x=>x.id==='P1'); p1.ask='受諾'; p1.askAt=new Date().toISOString(); render(); }); await p.waitForTimeout(500);
  ok('業者が承諾すると、開いている台帳に「承諾した」と出る', (await T('#toast')).includes('長沼俊介 さんが承諾した'), await T('#toast'));
  // 検査の打診の窓：職種が検査の明細が伝わる。無いときは赤い注意にしない
  const ins=await p.evaluate(()=>{ const pr={case:'C1302',kind:KK.insp}; const a=askItems(pr).length;
    DB.lseq++; DB.lines.push({id:'L'+DB.lseq+'k',case:'C1302',name:'完了検査',spec:'',qty:1,unit:'式',sell:0,price:0,kind:KK.insp,who:'',memo:'',order:''});
    DB.lseq++; DB.lines.push({id:'L'+DB.lseq+'k',case:'C1302',name:'巾木の補修',spec:'',qty:1,unit:'式',sell:0,price:0,kind:KK.own,who:'',memo:'',order:''});
    return {a,b:askItems(pr)}; });
  ok('検査の打診で伝わるのは、職種が検査の明細（自社施工の行は入らない）', ins.a===0&&ins.b.length===1&&ins.b[0].includes('完了検査'), ins);
  await p.evaluate(()=>{ tab='check'; render(); }); await w();
  ok('要確認にも「承諾された・発注書まだ」として残る', (await T('#main')).includes('承諾された・発注書まだ'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

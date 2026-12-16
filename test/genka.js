// 原価に数える時点：下書きの発注書は「予定」（原価に入れない）→ 業者に出したら原価／知らせ（下書きのまま着工日を過ぎた・発注書が無い）／業者から完了報告が来ない発注を社内で確かめて完了にする（./reset.sh のあとに node genka.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  await q(`insert into cases(id,client,prop,kind,st,live,ord,sales,plan) values ('G1','日本財託','見本ハイツ 203','工事一式','受注',true,'未',200000,current_date+5),('G2','日本財託','見本コーポ 9','工事一式','受注',true,'未',100000,current_date+5)`);
  await q(`insert into orders(id,no,case_id,who,kind,st,start_date) values ('GO1','AW-H9801','G1','長沼俊介','清掃','下書き',current_date-2),('GO2','AW-H9802','G2','長沼俊介','清掃','下書き',current_date+3)`);
  await q(`insert into procs(id,case_id,kind,who,start_date,amt,order_id) values ('GP1','G1','清掃','長沼俊介',current_date-2,86000,'GO1'),('GP2','G1','内装','長沼俊介',current_date+1,5000,''),('GP3','G2','清掃','長沼俊介',current_date+3,40000,'GO2')`);
  await q(`insert into lines(id,case_id,no,name,qty,unit,sell,price,kind,order_id) values ('GL1','G1',1,'クロス張替え',43,'㎡',3000,2000,'清掃','GO1'),('GL2','G2',1,'清掃',1,'式',60000,40000,'清掃','GO2')`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1500,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' '));
  const M=async id=>{ const r=(await q('select cost,cost_plan,gross from case_money where id=$1',[id]))[0]; return [+r.cost,+r.cost_plan,+r.gross]; };
  const S=id=>p.evaluate(id=>{ const c=DB.cases.find(x=>x.id===id); return [costOf(id),planCost(id),grossOf(c)]; },id);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1800);
  let m=await M('G1'), s=await S('G1');
  ok('下書きの発注書の分（86,000）は原価に入らず、予定に出る。発注書の無い工程の金額（5,000）は原価に入る', m.join()==='5000,86000,195000', m);
  ok('画面も同じ数字', s.join()===m.join(), s);
  const is=await p.evaluate(()=>issues().filter(x=>x.c==='G1').map(x=>x.k));
  ok('知らせ：下書きのまま着工日を過ぎた発注・発注書の無い発注金額', is.includes('まだ出していない発注')&&is.includes('発注書なし'), is);
  ok('着工日がまだ先の下書きには、知らせを出さない', await p.evaluate(()=>!issues().some(x=>x.c==='G2'&&x.k==='まだ出していない発注')));
  await p.evaluate(()=>{ tab='case'; cpCase='G1'; cpTab='見積・発注'; render(); }); await p.waitForTimeout(500);
  let t=await T('#main');
  ok('発注の表：下書きに「予定（原価に入れていない）」と出る', t.includes('予定（原価に入れていない）'));
  await p.evaluate(()=>{ cpTab='概要'; render(); }); await p.waitForTimeout(300); t=await T('#main');
  ok('概要：発注済み 5,000・下書きの発注書（予定） 86,000', t.includes('下書きの発注書（予定） ¥86,000')||t.includes('下書きの発注書（予定） 86,000'), t.match(/原価（発注済み[^粗]*/)&&t.match(/原価（発注済み[^粗]*/)[0]);
  // 業者に出す → 原価に入る
  await p.evaluate(()=>{ cpTab='見積・発注'; render(); }); await p.waitForTimeout(300);
  await p.click('[data-onext="GO1"]'); await p.waitForTimeout(2000);
  await p.evaluate(()=>document.querySelectorAll('.ask').forEach(x=>x.remove()));
  m=await M('G1'); s=await S('G1');
  ok('「発注」を押す（業者に出す）と、原価に入る（91,000）。予定は0', m.join()==='91000,0,109000'&&s.join()===m.join(), [m,s]);
  // 承諾 → 完了：業者から完了報告が無いので、社内で確かめた窓
  await p.click('[data-onext="GO1"]'); await p.waitForTimeout(600);
  await p.click('[data-onext="GO1"]'); await p.waitForTimeout(400);
  ok('完了にしようとすると「工事が終わったことを確かめましたか」の窓が出る', !!(await p.$('#dbYes'))&&(await T('.ask .dlg')).includes('AW-H9801'));
  await p.fill('#dbExtra','3000'); await p.click('#dbYes'); await p.waitForTimeout(300);
  ok('追加金額があるのに理由が空だと進めない', !!(await p.$('#dbYes'))&&(await q("select st from orders where id='GO1'"))[0].st==='承諾');
  await p.fill('#dbNote','下地の補修'); await p.click('#dbYes'); await p.waitForTimeout(2000);
  const rp=(await q("select st,extra,base,note,done_date from reports where proc_id='GP1'"))[0];
  ok('社内で確かめた完了が、承認済みの完了報告として残る（追加 3,000・確かめた人）', !!rp&&rp.st==='承認'&&+rp.extra===3000&&+rp.base===86000&&/社内で確かめた完了（.+）/.test(rp.note), rp);
  const o1=(await q("select st from orders where id='GO1'"))[0], p1=(await q("select amt,prog from procs where id='GP1'"))[0];
  m=await M('G1'); s=await S('G1');
  ok('発注書は完了・工程の発注金額は 89,000・原価は 94,000（画面も同じ）・ずれの点検は0行', o1.st==='完了'&&+p1.amt===89000&&p1.prog==='完了'&&m[0]===94000&&s[0]===94000&&(await q('select 1 from order_money_check')).length===0, [o1,p1,m,s]);
  await p.evaluate(()=>{ tab='pay'; render(); }); await p.waitForTimeout(500);
  const pay=await p.evaluate(()=>(DB.reports||[]).filter(r=>r.proc==='GP1'&&r.st==='承認').length);
  ok('支払：承認済みの完了報告として数えられる', pay===1&&!errs.length, errs);
  // 完了報告のある発注は、窓を出さずに進む
  // 発注済にする：下書きの発注書も発注済みになり、原価に入る（業者には送らない）
  m=await M('G2');
  ok('G2：下書きのあいだは原価0・予定 40,000', m.join()==='0,40000,100000', m);
  await p.evaluate(()=>{ const bt=document.createElement('button'); bt.dataset.ord='G2'; bt.id='xOrd'; document.body.appendChild(bt); bt.click(); }); await p.waitForTimeout(2000);
  const o2=(await q("select st,sent from orders where id='GO2'"))[0]; m=await M('G2'); s=await S('G2');
  ok('「発注済にする」で、下書きの発注書も送付済になり、原価に入る（40,000）', o2.st==='送付済'&&m.join()==='40000,0,60000'&&s.join()===m.join(), [o2,m,s]);
  ok('画面のエラーなし', !errs.length, errs);
  console.log(`\n${res.filter(x=>x).length}/${res.length} OK`);
  await b.close(); srv.kill(); await c.end(); process.exit(res.every(x=>x)?0:1);
})();

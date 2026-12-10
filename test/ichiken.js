// 届いた発注書を1件だけ選んで取り込む：まだ選んでいないものがあっても、選んだ分だけ案件にし、残りはあとで選べる（./reset.sh のあとに node ichiken.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q(`insert into inbox(key,client,prop,room,net) values
    ('IC1','見本不動産','見本タワーズ','501',339800),
    ('IC2','見本不動産','見本ステーション','1005',104720),
    ('IC3','見本管理','見本台','503',97000)`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1800), w=()=>p.waitForTimeout(400);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  const n0=(await one("select count(*)::int n from cases")).n;
  await p.click('#impInbox'); await w();
  ok('窓に3件。どれも最初は選んでいない', (await p.$$eval('.ibsel',a=>a.map(x=>x.value))).join(',')===',,');
  ok('何も選んでいないときは取り込めない', await p.$eval('#askYes',x=>x.disabled));
  const i=await p.$$eval('.ibx',a=>a.find(x=>x.querySelector('.ibh b').textContent.includes('見本タワーズ')).dataset.i);
  await p.selectOption(`.ibx[data-i="${i}"] .ibsel`,'new'); await w();
  const sm=await T('#ibsum');
  ok('1件だけ「新しい案件として作る」を選ぶと取り込める。残り2件は残すと出る', !(await p.$eval('#askYes',x=>x.disabled))&&sm.includes('新しい案件 1件')&&sm.includes('まだ選んでいないもの 2件')&&sm.includes('残しておきます'), sm);
  await p.click('#askYes'); await saved();
  const n1=(await one("select count(*)::int n from cases")).n;
  ok('案件ができたのは選んだ1件だけ', n1===n0+1&&!!(await one("select id from cases where recv='IC1'"))&&!(await one("select id from cases where recv in ('IC2','IC3')")), {n0,n1});
  const bar=await T('.selbar');
  ok('残りの2件は帯に残る', bar.includes('依頼元の発注書が 2件 届いている'), bar);
  await p.click('#impInbox'); await w();
  const left=await p.$$eval('.ibx .ibh b',a=>a.map(x=>x.textContent));
  ok('もう一度開くと、残りの2件だけ出て選べる', left.length===2&&!left.some(x=>x.includes('見本タワーズ')), left);
  ok('画面の不具合なし', errs.length===0, errs);
  await b.close(); srv.kill(); await c.end();
  console.log(res.every(Boolean)?'ALL OK':'SOME NG'); process.exit(res.every(Boolean)?0:1);
})().catch(e=>{ console.error(e); process.exit(1); });

// 追加の発注書：同じ案件に、依頼元から2枚目の発注書が届いたら、その案件にくっつける（./reset.sh のあとに node tsuika.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  // もう発注書（KT1）が付いている、進行中の案件
  await q("insert into cases(id,client,prop,kind,st,live,sales,recv,case_no) values ('CT1','日本財託','追加見本ハイツ 301','工事一式','受注',true,50000,'KT1','AW-2611-0201')");
  await q(`insert into inbox(key,case_no,client,prop,room,net,items,po_lines) values
    ('KT1','AW-2611-0201','日本財託','追加見本ハイツ','301',50000,'クロス貼替','[{"name":"クロス貼替","qty":1,"unit":"式","price":50000}]'),
    ('KT2','AW-2611-0202','日本財託','追加見本ハイツ','301',8000,'エアコン洗浄','[{"name":"エアコン洗浄","qty":1,"unit":"台","price":8000}]'),
    ('KT3','AW-2611-0203','日本財託','追加見本ハイツ','301',3000,'網戸張替',null)`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(1800), w=()=>p.waitForTimeout(400);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  const n0=(await one("select count(*)::int n from cases")).n;
  ok('もう付いている発注書（KT1）は数えず、あとから届いた2件だけが「届いている」', (await T('.selbar')).includes('依頼元の発注書が 2件 届いている'));
  await p.click('#impInbox'); await w();
  const cards=await p.$$eval('.ibx',a=>a.map(x=>({t:x.querySelector('.ibh').textContent.replace(/\s+/g,' '),v:x.querySelector('.ibsel').value,opts:[...x.querySelectorAll('.ibsel option')].map(o=>o.value)})));
  ok('同じ物件にもう発注書が付いている：「追加の発注書」の候補が出る。最初からは選ばない（人が確かめる）', cards[0].v===''&&cards[0].opts.indexOf('a:CT1')>=0&&cards[0].t.includes('追加の発注書か確かめてください')&&await p.$eval('#askYes',x=>x.disabled), cards[0]);
  await p.selectOption('.ibx[data-i="0"] .ibsel','a:CT1'); await w();
  const wn=await T('.ibx[data-i="0"] .ibw');
  ok('選ぶと、受注額はそのままで追加受注に足すことを知らせる（¥50,000 ＋ 追加 ¥8,000 ＝ ¥58,000）', wn.includes('受注額 ¥50,000 はそのまま')&&wn.includes('¥0 → ¥8,000')&&wn.includes('合計 ¥58,000'), wn);
  await p.selectOption('.ibx[data-i="1"] .ibsel','a:CT1'); await w();
  ok('同じ案件に、追加の発注書を2枚選んでも取り込める', !(await p.$eval('#askYes',x=>x.disabled))&&(await T('#ibsum')).includes('追加の発注書 2件'));
  await p.screenshot({path:__dirname+'/tsuika1.png'});
  await p.click('#askYes'); await saved();
  const c1=await one("select recv,recv_add,sales,add_amt,memo,items from cases where id='CT1'");
  ok('案件は増えず、受注額はそのまま、追加受注に2枚分（¥11,000）が入る', (await one("select count(*)::int n from cases")).n===n0&&c1.recv==='KT1'&&c1.recv_add==='KT2,KT3'&&c1.sales===50000&&c1.add_amt===11000, c1);
  ok('備考と内容に、追加の発注書のことが残る', c1.memo.includes('追加の発注書 AW-2611-0202')&&c1.items.includes('エアコン洗浄')&&c1.items.includes('網戸張替'), c1);
  ok('届いている発注書の帯が消える（もう取り込み済み）', !(await p.$('#impInbox')));
  ok('請求の金額は、受注額＋追加（¥61,000）', await p.evaluate(()=>salesEx(DB.cases.find(x=>x.id==='CT1')))===61000);
  // 依頼元の明細：最初の発注書と追加の発注書の両方
  ok('依頼元の明細は、最初の発注書と追加の発注書を合わせた行数', await p.evaluate(()=>poRowsOf('CT1').length)===2);
  ok('同じ発注書がほかの案件にも付いていたら、要確認に出る（追加の発注書も見る）', await (async()=>{ await q("insert into cases(id,client,prop,kind,st,live,sales,recv) values ('CT9','日本財託','追加だぶり 9','清掃のみ','受注',true,1000,'KT2')"); await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(900);
    const n=await p.evaluate(()=>issues().filter(x=>x.k==='発注書の重複').length); await q("delete from cases where id='CT9'"); await p.evaluate(()=>dbResync('test')); await p.waitForTimeout(900); return n===2; })());
  // 読み込み直しても、追加の発注書は「届いている」に戻らない
  await p.reload(); await p.waitForTimeout(2200);
  ok('読み込み直しても、追加の発注書は取り込み済みのまま', !(await p.$('#impInbox'))&&await p.evaluate(()=>DB.cases.find(x=>x.id==='CT1').recvAdd)==='KT2,KT3');
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

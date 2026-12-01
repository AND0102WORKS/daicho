// 検査（AW検査）の発注書：金額は載せず、その現場の全体の工事が分かる。発注の窓は、区分の合わない工程を選ばない（./reset.sh のあとに node kensa.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("insert into vendors(id,name,full_name,type,def_kind,active,token) values ('VK1','見本検査','見本検査','外注','AW検査',true,'tokkensa0000000000000001'),('VK2','見本電設','見本電設','外注','電気設備',true,'tokdensetsu00000000000001') on conflict do nothing");
  await q("insert into cases(id,client,prop,kind,st,live,sales,addr,key_info) values ('CN1','日本財託','検査見本 206','工事一式','受注',true,100000,'東京都見本区1-2-3','キーボックス 0000')");
  await q(`insert into lines(id,case_id,no,name,spec,qty,unit,sell,price,kind) values ('LN1','CN1',1,'クロス貼替','洋室',20,'m2',1200,900,'内装'),('LN2','CN1',2,'ルームクリーニング','',1,'式',30000,22000,'清掃'),
    ('LN3','CN1',3,'各所排水加圧洗浄','',1,'式',2500,1000,'鍵交換'),('LN4','CN1',4,'消したもの','',0,'式',0,0,'内装')`);
  await q("insert into procs(id,case_id,kind,who,start_date,end_date,amt) values ('PN1','CN1','電気設備','見本電設',current_date+2,current_date+2,0),('PN2','CN1','AW検査','見本検査',current_date+6,current_date+6,0)");
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1500,height:950},deviceScaleFactor:2});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); let dlg=''; p.on('dialog',x=>{ dlg=x.message(); x.accept(); });
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), saved=()=>p.waitForTimeout(2000), w=()=>p.waitForTimeout(450);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2000);
  await p.evaluate(()=>{ tab='order'; oCase='CN1'; oView='make'; oMode='発注'; render(); }); await w();
  // 発注の窓：選んだ行の区分（鍵交換）の工程が無いときは、関係のない工程（電気設備／見本電設）を選ばない
  await p.check('tr[data-l="LN3"] .lchk'); await w(); await p.click('#mkOrder'); await w();
  const pv=await p.inputValue('#oqProc'), kv=await p.inputValue('#oqKind'), opts=await p.$$eval('#oqProc option',a=>a.map(o=>o.textContent));
  ok('発注の窓：区分の合う工程が無いときは「工程を使わない」が選ばれ、区分は行の区分のまま', pv===''&&kv==='鍵交換', {pv,kv});
  ok('発注の窓：検査の工程は、ここには出ない（明細の発注ではないため）', opts.length===2&&opts[1].includes('電気設備')&&!opts.some(o=>o.includes('AW検査')), opts);
  await p.click('.ask #askNo'); await w(); await p.uncheck('tr[data-l="LN3"] .lchk'); await w();
  // 検査の発注書を作る
  const bt=await T('[data-inspord="PN2"]');
  ok('下の帯に「AW検査の発注書を作る（業者・日付）」が出る', bt.includes('AW検査の発注書を作る')&&bt.includes('見本検査'), bt);
  await p.click('[data-inspord="PN2"]'); await saved();
  ok('作る前に確かめる：金額は載らない・全体の工事が載る', dlg.includes('金額は載りません')&&dlg.includes('明細 3行'), dlg);
  const o=await one("select id,no,who,kind,st,token,start_date::text s from orders where case_id='CN1'"), pr=await one("select order_id,amt from procs where id='PN2'");
  ok('発注が下書きでできて、検査の工程に紐づく。明細は1行もこの発注に付けない', !!o&&o.who==='見本検査'&&o.kind==='AW検査'&&o.st==='下書き'&&pr.order_id===o.id&&(await q("select 1 from lines where order_id=$1",[o.id])).length===0, {o,pr});
  const sh=await T('.ob');
  ok('台帳の発注書：金額の列・合計が無く、この現場の全体の工事（数量0の行は除く）が並ぶ', sh.includes('金額は載りません')&&sh.includes('クロス貼替')&&sh.includes('ルームクリーニング')&&sh.includes('各所排水加圧洗浄')&&!sh.includes('消したもの')&&!sh.includes('¥')&&!sh.includes('小計'), sh.slice(0,200));
  await p.screenshot({path:__dirname+'/kensa1.png'});
  ok('作ったあとは、下の帯のボタンが消える（同じ工程に2枚作らない）', await (async()=>{ await p.click('.ask #askNo').catch(()=>{}); await w(); return !(await p.$('[data-inspord]')); })());
  // 業者に知らせる文面にも、金額は入らない
  const msg=await p.evaluate(id=>{ const o=DB.orders.find(x=>x.id===id), c=DB.cases.find(x=>x.id===o.case), v=vendorOf(o.who); return orderMessage(o,c,v).body; },o.id);
  ok('業者に知らせる文面に、金額の行が無い', !msg.includes('金額：')&&msg.includes(o.no), msg.slice(0,160));
  // 発注する → 業者の発注書
  await q("update orders set st='送付済' where id=$1",[o.id]);
  const ov=(await q("select * from order_view($1)",[o.token]))[0];
  ok('DB：検査の発注書は、案件の全部の明細を、単価なしで返す（区分つき）', ov.lines.length===3&&ov.lines.every(l=>l.np===true&&l.price===undefined&&!!l.kind)&&ov.procs.length===2, ov.lines);
  const v=await b.newPage({viewport:{width:900,height:1200},deviceScaleFactor:2}); v.on('pageerror',e=>errs.push('order:'+e.message));
  await v.goto('http://localhost:8787/order.html?t='+o.token); await v.waitForTimeout(1800);
  const vt=(await v.textContent('#sheet')).replace(/\s+/g,' ');
  ok('業者の発注書：金額・単価・合計が出ない。全体の工事と工程表が出る', vt.includes('検査をお願いいたします')&&vt.includes('クロス貼替')&&vt.includes('ルームクリーニング')&&vt.includes('金額は載りません')&&!vt.includes('¥')&&!vt.includes('小計')&&!vt.includes('発注金額')&&vt.includes('工程表')&&vt.includes('電気設備'), vt.slice(0,220));
  await v.screenshot({path:__dirname+'/kensa2.png',fullPage:true});
  // ふつうの発注書は、今までどおり金額が出る
  await p.evaluate(()=>{ render(); }); await w(); await p.check('tr[data-l="LN2"] .lchk'); await w(); await p.click('#mkOrder'); await w(); await p.selectOption('#oqWho','長沼俊介').catch(()=>{}); await p.click('.ask #askYes'); await saved();
  const o2=await one("select id,token from orders where case_id='CN1' and kind='清掃'");
  await q("update orders set st='送付済' where id=$1",[o2.id]);
  await v.goto('http://localhost:8787/order.html?t='+o2.token); await v.waitForTimeout(1500);
  const vt2=(await v.textContent('#sheet')).replace(/\s+/g,' ');
  ok('ふつうの発注書は、今までどおり金額・合計が出る', vt2.includes('発注金額')&&vt2.includes('22,000')&&vt2.includes('合計'), vt2.slice(0,160));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill();
})();

// 依頼元から発注メールが届いている（発注書はまだ）：先方の画面へのボタンと、発注書を落とす場所。読み取ってから、案件にくっつける（./reset.sh のあとに node machi.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q("insert into cases(id,client,prop,kind,st,live,sales,prop_code) values ('MW1','日本財託','見本パークワンズ 1201','原状回復工事一式','受付',true,0,'053151-1201'),('MW2','クレアスレント','見本コンシェリア 507','原状回復工事一式','現調済',true,0,'')");
  await q(`insert into inbox(key,client,prop,room,prop_code,net,plan,items,po_lines,recv_date,url,mail_only) values
    ('NZM-1','日本財託','見本パークワンズ','1201','053151-1201',0,null,'',null,current_date-1,'https://example.cybozu.com/k/168/show#record=1',true),
    ('CRM-1','クレアスレント','見本コンシェリア','507','',0,'2026-12-15','削除 1：ACメンテナンス',null,current_date-4,'https://andpad.jp/account/my/notifications/1',true)`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const T=s=>p.textContent(s).then(t=>t.replace(/\s+/g,' ')), w=()=>p.waitForTimeout(400), saved=()=>p.waitForTimeout(1800);
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  const bar=await T('.selbar');
  ok('帯：発注書が無いときは「依頼元から発注メールが届いている 2件」と、会社ごとの数・日数がたったもの', bar.includes('依頼元から発注メールが届いている 2件')&&bar.includes('日本財託 1')&&bar.includes('クレアスレント 1')&&bar.includes('1件は3日以上たっている'), bar);
  ok('帯のボタンは「発注書を入れる」。メニューの印にも数える', (await T('#impInbox')).includes('発注書を入れる')&&(await T('#tabs [data-t="ledger"] .bdg'))==='2');
  // 発注書が届いている行も1つ足す（ふつうの取り込み）
  await q(`insert into inbox(key,client,prop,room,net,po_lines,recv_date) values ('KN9','日本財託','見本ハイツ','201',45000,'[{"name":"ルームクリーニング","qty":1,"unit":"式","price":45000}]',current_date)`);
  await p.click('#reloadInbox'); await p.waitForTimeout(800);
  const bar2=await T('.selbar');
  ok('帯：発注書が届いているものがあれば、そちらを主にし、横に「発注メールが届いている 2件」', bar2.includes('依頼元の発注書が 1件 届いている')&&bar2.includes('依頼元から発注メールが届いている 2件')&&(await T('#impInbox')).includes('確かめて取り込む'), bar2);
  await p.click('#impInbox'); await w();
  const cards=await p.$$eval('.ibx',a=>a.map(x=>({w:x.classList.contains('ibwait'),t:x.textContent.replace(/\s+/g,' '),sel:x.querySelector('.ibsel').disabled,link:(x.querySelector('.ibget a')||{}).textContent||'',href:(x.querySelector('.ibget a')||{}).href||''})));
  ok('窓：発注書が届いているものが上、メールだけのものが下（点線の枠）', !cards[0].w&&cards[1].w&&cards[2].w, cards.map(x=>x.w));
  ok('メールだけのもの：先方の画面へのボタン（URL から名前を決める）と、落とす場所', cards.some(x=>x.link.includes('kintoneで開く')&&x.href.includes('cybozu.com'))&&cards.some(x=>x.link.includes('ANDPADで開く'))&&cards[1].t.includes('保存した発注書をここに落とす'), cards.map(x=>x.link));
  ok('メールだけのもの：発注書を入れるまで、くっつける先は選べない。4日たったものは黄色', cards[1].sel&&cards[2].sel&&!!(await p.$('.ibwait .vst.inv'))&&(await T('.ibwait .vst.inv')).includes('（4日）'));
  ok('下の数：「発注メールだけ届いている 2件（発注書を入れるまで取り込まない）」', (await T('#ibsum')).includes('発注メールだけ届いている 2件'), await T('#ibsum'));
  // 日本財託の行に発注書（PDF）を入れる
  const fsel=`.ibfile[data-i="${await p.$$eval('.ibx',a=>a.find(x=>x.querySelector('.ibh b').textContent.includes('見本パークワンズ')).dataset.i)}"]`;
  await p.setInputFiles(fsel,__dirname+'/samples/po-sample.pdf'); await p.waitForSelector('.dlg.ested',{timeout:20000}); await w();
  const ed=await T('.dlg.ested');
  ok('読み取りの確認の画面が出る（物件名の見出し・合計・販売の単価として）', ed.includes('見本パークワンズ 1201（日本財託）の発注書')&&ed.includes('225,740')&&ed.includes('依頼元の発注書として入れる')&&!(await p.$('.dlg.ested input[name="pdfas"]')), ed.slice(0,120));
  ok('まだデータベースには何も書かない', (await one("select net,po_lines from inbox where key='NZM-1'")).net===0);
  await p.click('.dlg.ested #askYes'); await w();
  const card=await T(`.ibx[data-i="${await p.$$eval('.ibx',a=>a.find(x=>x.querySelector('.ibh b').textContent.includes('見本パークワンズ')).dataset.i)}"]`);
  ok('読み取ると、ふつうの行になる：物件コードが同じ案件を選んであり、読み取った明細と金額が出る', card.includes('物件コードが同じ案件がある')&&card.includes('明細 6行・¥225,740（税抜）')&&card.includes('入れ直す'), card);
  ok('見つからない発注書は、最初からは「新しい案件」を選ばない（選ぶまで取り込めない）', (await T('#ibsum')).includes('まだ選んでいないものが 1件')&&await p.$eval('#askYes',x=>x.disabled));
  { const i=await p.$$eval('.ibx',a=>a.find(x=>!x.classList.contains('ibwait')&&x.querySelector('.ibsel').value==='').dataset.i); await p.selectOption(`.ibx[data-i="${i}"] .ibsel`,'new'); await w(); }
  ok('下の数：くっつける 1件・新しい案件 1件・メールだけ 1件', (await T('#ibsum')).includes('くっつける 1件・新しい案件 1件')&&(await T('#ibsum')).includes('発注メールだけ届いている 1件'), await T('#ibsum'));
  await p.screenshot({path:__dirname+'/machi.png'});
  await p.click('#askYes'); await saved();
  const ib=await one("select net,tax,gross,jsonb_array_length(po_lines) n,mail_only,coalesce(merged_case,'') m from inbox where key='NZM-1'");
  ok('取り込むと、届いた依頼に金額と明細が書かれる（メールだけの印は残す・ほかの列は触らない）', ib.net===225740&&ib.tax===22574&&ib.gross===248314&&ib.n===6&&ib.mail_only===true&&ib.m==='', ib);
  const cs=await one("select recv,sales,st from cases where id='MW1'");
  ok('案件にくっつき、受注額が入り、状態が「受注」に進む', cs.recv==='NZM-1'&&cs.sales===225740&&cs.st==='受注', cs);
  ok('ふつうの発注書もいっしょにくっつく（新しい案件）', !!(await one("select id from cases where recv='KN9'")));
  const bar3=await T('.selbar');
  ok('残りはメールだけの1件。帯に残る', bar3.includes('依頼元から発注メールが届いている 1件')&&bar3.includes('クレアスレント 1'), bar3);
  // くっつけた案件で、依頼元の明細を取り込める（発注書の明細が台帳の受注受付に入っている）
  await p.evaluate(()=>{ tab='order'; oFilter='すべて'; oCase='MW1'; render(); }); await w();
  ok('くっつけた案件の「見積・発注」で、依頼元の明細（6行）を取り込める', (await T('#impPO')).includes('6行'));
  // 読み直しても、取り込んだものは帯に出ない
  await p.evaluate(()=>reloadInbox()); await p.waitForTimeout(800); await p.evaluate(()=>{ tab='ledger'; render(); }); await w();
  ok('読み直しても、くっつけた依頼は二度出ない', (await T('.selbar')).includes('依頼元から発注メールが届いている 1件'));
  // 入れ直す：読み取ったあとに取り消せる
  await p.click('#impInbox'); await w();
  await p.setInputFiles('.ibfile',__dirname+'/samples/po-sample.xlsx'); await p.waitForSelector('.dlg.ested',{timeout:20000}); await w(); await p.click('.dlg.ested #askYes'); await w();
  ok('Excel の発注書も入る', (await T('.ibx')).includes('明細 6行'));
  await p.click('.ibredo'); await w();
  ok('「入れ直す」で、発注書を落とす場所に戻る', !!(await p.$('.ibwait .ibdrop'))&&(await T('#ibsum')).includes('発注メールだけ届いている 1件'));
  await p.click('#askNo');
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await c.end(); await b.close(); srv.kill(); process.exit(res.every(Boolean)?0:1);
})();

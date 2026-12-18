// 届いた依頼の帯・印を出さない設定（自動の読み込みを止めている間など）：帯と案件台帳の印が消える・データは消さない・「その他」から開ける・全員共通で残る（./reset.sh のあとに node obi.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  const one=async(s,p)=>(await q(s,p))[0];
  await q(`insert into inbox(key,client,prop,room,net) values ('OB1','見本不動産','見本タワーズ','501',339800),('OB2','見本管理','見本台','503',97000)`);
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=()=>p.waitForTimeout(400), saved=()=>p.waitForTimeout(1800);
  const bar=()=>p.$$eval('.selbar',a=>a.map(x=>x.textContent.replace(/\s+/g,' ')).join('|'));
  const badge=()=>p.$eval('#tabs [data-t="ledger"]',x=>{ const i=x.querySelector('.bdg'); return i?i.textContent:''; });
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(2200);
  ok('最初は帯と印が出る', (await bar()).includes('依頼元の発注書が 2件 届いている')&&(await badge())==='2', [await bar(),await badge()]);
  ok('案件を追加は白（帯が主役）', !(await p.$eval('#addCase',x=>x.classList.contains('primary'))));
  await p.click('[data-more="ledMore"]'); await w();
  ok('その他に「届いた依頼の帯を出さない」', (await p.textContent('#inboxOffT')).includes('出さない'));
  await p.click('#inboxOffT'); await saved();
  ok('帯が消える', !(await bar()).includes('届いている'), await bar());
  ok('案件台帳の印が消える', (await badge())==='', await badge());
  ok('案件を追加が濃い緑に戻る', await p.$eval('#addCase',x=>x.classList.contains('primary')));
  const st=await one("select value from settings where key='inbox'");
  ok('設定に保存される（全員共通）', !!st&&st.value&&st.value.off===true, st);
  ok('届いた依頼のデータは消えない', (await one("select count(*)::int n from inbox where key in ('OB1','OB2')")).n===2);
  await p.reload(); await p.waitForTimeout(2200);
  ok('開き直しても出さないまま', !(await bar()).includes('届いている')&&(await badge())==='');
  await p.click('[data-more="ledMore"]'); await w();
  ok('その他に「届いた依頼を見る（2件）」', (await p.textContent('#impInbox')).includes('届いた依頼を見る（2件）'));
  await p.click('#impInbox'); await w();
  ok('押すと確かめの窓が開く（2件）', (await p.$$('.ibx')).length===2);
  await p.click('#askNo').catch(()=>{}); await p.keyboard.press('Escape'); await w();
  await p.evaluate(()=>document.querySelectorAll('.ask').forEach(x=>x.remove())); await w();
  // 新しい案件の窓：同じ物件の「届いた依頼にある」案内も出さない
  await p.click('#addCase'); await w(); await p.fill('#ncProp','見本タワーズ 501'); await p.dispatchEvent('#ncProp','input'); await w();
  ok('新しい案件の窓で「届いた依頼に同じ物件がある」を出さない', !(await p.textContent('.ncdlg')).includes('届いた依頼に同じ物件がある'));
  await p.click('#askNo'); await w();
  await p.click('[data-more="ledMore"]'); await w();
  ok('その他の切り替えは「届いた依頼の帯を出す」', (await p.textContent('#inboxOffT')).includes('出す')&&!(await p.textContent('#inboxOffT')).includes('出さない'));
  await p.click('#inboxOffT'); await saved();
  ok('出すに戻すと帯と印が戻る', (await bar()).includes('依頼元の発注書が 2件 届いている')&&(await badge())==='2');
  // 管理者でない人には切り替えのボタンを出さない
  await p.evaluate(()=>{ ME.role='staff'; render(); }); await w();
  await p.click('[data-more="ledMore"]'); await w();
  ok('スタッフには切り替えのボタンが無い', !(await p.$('#inboxOffT')));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ぜんぶ OK':'NG あり'); await c.end(); await b.close(); srv.kill(); process.exit(res.every(Boolean)?0:1);
})();

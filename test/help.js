// 設定の「操作方法」：目次・章の切り替え・図が全部ある・前へ／次へ（./reset.sh のあとに node help.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const fs=require('fs');const path=require('path');
(async()=>{
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:1440,height:900}});
  const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  const res=[]; const ok=(n,c,x)=>{ res.push(c); console.log((c?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  await p.goto('http://localhost:8787/'); await p.waitForTimeout(1800);
  await p.click('[data-t="master"]'); await p.waitForTimeout(400);
  await p.click('[data-mtab2="操作方法"]'); await p.waitForTimeout(500);
  const toc=await p.$$eval('.hptoc [data-hpch]',a=>a.map(x=>x.dataset.hpch));
  ok('設定に「操作方法」のタブ。目次に章が並ぶ（最初は「台帳の見方」）', toc.length>=10&&await p.$eval('.hptoc button.on',x=>x.dataset.hpch)==='hajime', toc);
  // 全部の章の図が、置き場にある
  const imgs=await p.evaluate(()=>HELP.flatMap(c=>c.steps.map(s=>s[0]).filter(Boolean)));
  const missing=imgs.filter(f=>!fs.existsSync(path.join(__dirname,'..','docs',f)));
  ok('どの章の図も docs/help/ にある', imgs.length>=25&&missing.length===0, missing);
  // 章を押すと切り替わり、図が読める
  await p.click('.hptoc [data-hpch="koutei"]'); await p.waitForTimeout(400);
  await p.evaluate(()=>document.querySelectorAll('.hpbody img').forEach(i=>i.loading='eager')); await p.waitForTimeout(1500);
  const st=await p.$$eval('.hpbody img',a=>a.map(i=>i.complete&&i.naturalWidth>0));
  ok('章を押すと切り替わり、図が読める', (await p.textContent('.hpbody h3'))==='工程を組んで打診する'&&st.length>=4&&st.every(Boolean), st);
  ok('流れの帯で、いまの章に印', (await p.textContent('.hpflow span.on'))==='工程・打診');
  await p.click('.hpnav button:last-child'); await p.waitForTimeout(400);
  ok('「次」で次の章へ', (await p.textContent('.hpbody h3'))==='発注書を送る');
  await p.click('.hptoc [data-hpch="status"]'); await p.waitForTimeout(400);
  const te=await p.$$eval('.hptb tr.te td:first-child',a=>a.map(x=>x.textContent));
  ok('ステータスの章：手で変える5つ', te.join()==='現調済,施工中,清掃済,報告済,請求済', te);
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ALL OK':'SOME NG');
  await b.close(); srv.kill(); process.exit(res.every(Boolean)?0:1);
})();

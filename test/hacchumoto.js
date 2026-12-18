// 発注元：発注書と業者ページに、設定の事業者情報の会社名と「どのチームからの発注か」を出す（チームが2つ以上ある会社だけ）（./reset.sh のあとに node hacchumoto.js）
const {chromium}=require('playwright');const {spawn}=require('child_process');const {Client}=require('pg');
const VT='hm11bb22cc33dd44ee55ff66';
(async()=>{
  const c=new Client({host:'localhost',user:'postgres',password:'pw',database:'aw'}); await c.connect(); const q=(s,p)=>c.query(s,p).then(r=>r.rows);
  await q("update vendors set token=$1, active=true, type='外注', sched=false where id='V1'",[VT]);
  const vid=(await q("select id,name from vendors where id='V1'"))[0];
  await q("update procs set who='' where who=$1",[vid.name]);
  await q("insert into settings(org,key,value) values ('hq','co','{\"name\":\"見本ワークス株式会社\",\"addr\":\"東京都見本区1-1\",\"tel\":\"03-0000-0000\",\"bank\":\"見本銀行 普通 0000000\",\"inv\":\"T0000000000000\"}') on conflict (org,key) do update set value=excluded.value");
  await q("update orgs set rep='見本 太郎' where id='fc_b'");
  const mk=(id,org,prop)=>q("insert into cases(id,org,client,prop,kind,st,live,sales) values ($1,$2,'日本財託',$3,'原状回復工事一式','受注',true,50000)",[id,org,prop]);
  await mk('H1','fc_b','見本びー 101'); await mk('H2','fc_a','見本えー 202');
  const pr=(id,org,cs,o)=>q(`insert into procs(id,org,case_id,kind,who,start_date,end_date,amt,order_id) values ($1,$2,$3,'クロス',$4,current_date+3,current_date+3,30000,$5)`,[id,org,cs,vid.name,o]);
  const od=(id,org,cs,pid,tok)=>q("insert into orders(id,org,no,case_id,who,vendor_id,kind,st,token,proc_id,start_date) values ($1,$2,$3,$4,$5,'V1','クロス','承諾',$6,$7,current_date+3)",[id,org,'AW-H07'+id.slice(1),cs,vid.name,tok,pid]);
  await pr('QH1','fc_b','H1','OH1'); await od('OH1','fc_b','H1','QH1','tokOH1000000000000000');
  await pr('QH2','fc_a','H2','OH2'); await od('OH2','fc_a','H2','QH2','tokOH2000000000000000');
  const srv=spawn('node',['fakesb-server.js'],{stdio:'ignore',cwd:__dirname}); await new Promise(r=>setTimeout(r,800));
  const b=await chromium.launch({args:['--no-proxy-server']}); const v=await b.newPage({viewport:{width:390,height:900}});
  const errs=[]; v.on('pageerror',e=>errs.push(e.message)); v.on('dialog',x=>x.accept());
  const res=[]; const ok=(n,cnd,x)=>{ res.push(cnd); console.log((cnd?'OK  ':'NG  ')+n+(x!==undefined?'  '+JSON.stringify(x):'')); };
  const w=n=>v.waitForTimeout(n||500);
  // 発注書
  await v.goto('http://localhost:8787/order.html?t=tokOH1000000000000000'); await w(1800);
  const fr=(await v.textContent('.from')).replace(/\s+/g,' ');
  ok('発注書の発注元は設定の事業者情報（会社名・住所・電話）', fr.includes('見本ワークス株式会社')&&fr.includes('東京都見本区1-1')&&fr.includes('03-0000-0000')&&!fr.includes('江戸川区'), fr);
  ok('発注書に担当チーム（Bチーム・代表）', fr.includes('担当チーム')&&fr.includes('Bチーム')&&fr.includes('見本 太郎'), fr);
  ok('口座・登録番号は出さない', !(await v.textContent('body')).includes('見本銀行')&&!(await v.textContent('body')).includes('T0000000000000'));
  const raw=(await q("select order_issuer('tokOH1000000000000000') j"))[0].j;
  ok('関数も口座・登録番号を返さない', !('bank' in raw)&&!('inv' in raw), raw);
  await v.goto('http://localhost:8787/order.html?t=tokOH2000000000000000'); await w(1800);
  ok('A チームの発注書は Aチーム', (await v.textContent('.from')).includes('Aチーム'));
  // 業者ページ
  await v.goto('http://localhost:8787/me.html?t='+VT); await w(2200);
  await v.click('[data-m="cases"]'); await w(); await v.click('[data-ctab="go"]'); await w();
  ok('案件のカードに「発注：Bチーム」', (await v.textContent('.job[data-id="QH1"] .otm'))==='発注：Bチーム');
  ok('A の案件のカードは「発注：Aチーム」', (await v.textContent('.job[data-id="QH2"] .otm'))==='発注：Aチーム');
  await v.click('.job[data-id="QH1"] [data-info]'); await w(1200);
  const inf=(await v.textContent('#docBody')).replace(/\s+/g,' ');
  ok('詳細に発注元（会社名＋チーム）', inf.includes('発注元')&&inf.includes('見本ワークス株式会社')&&inf.includes('Bチーム'), inf.slice(0,120));
  await v.click('#docClose'); await w();
  await v.click('[data-m="home"]'); await w(); await v.click('[data-m="orders"]'); await w(1200);
  ok('発注書の一覧にもチーム', (await v.$$eval('.ord .otm',a=>a.map(x=>x.textContent))).sort().join(',')==='発注：Aチーム,発注：Bチーム');
  // チームが1つだけの会社では出さない
  await q("update orgs set active=false where id in ('fc_b','fc_c','fc_d')"); await q("update orders set org='fc_a' where id='OH1'");
  await v.goto('http://localhost:8787/me.html?t='+VT); await w(2200);
  await v.click('[data-m="cases"]'); await w(); await v.click('[data-ctab="go"]'); await w();
  ok('チームが1つだけなら、カードにチームを出さない', !(await v.$('.otm')));
  await v.goto('http://localhost:8787/order.html?t=tokOH1000000000000000'); await w(1800);
  ok('チームが1つだけなら、発注書に担当チームを出さない', !(await v.textContent('.from')).includes('担当チーム'));
  ok('ページのエラーなし', errs.length===0, errs);
  console.log(res.every(Boolean)?'ぜんぶ OK':'NG あり'); await c.end(); await b.close(); srv.kill(); process.exit(res.every(Boolean)?0:1);
})();

// 発注書の読み取りのテスト用の見本（架空の内容）。画面から1ページずつ絵にして作った PDF の「形」だけをまねる。 node mkmitsu.js
//   mitsu-img.pdf … 文字の無い PDF（2ページ）。見出しが2段（数／量・単／位）、名称が2行に折り返して数字が行の真ん中、
//                   1ページ目の下に小計・消費税・合計、2ページ目は見出しが無く、列の幅が1ページ目と違う。数量・単位は細い列に1文字
const {chromium}=require('playwright');
const L1=[['排水管の高圧洗浄',2500,1,'式'],['室内の消臭',4000,1,'式'],['仮設の照明を付ける（ソケット＋電球）',500,1,'式'],['完了写真の撮影',2000,1,'式'],['見本の諸経費',5000,1,'式'],['キッチン下の化粧板を上から貼る',8000,1,'式']];
const L2=[['手元灯をLEDに交換する',10000,1,'式','提案 W370'],['玄関扉の枠の補修',2000,1,'式','傷あり'],['コーキングの打ち替え',1000,6,'m','浴槽まわり'],['見本クロス貼替',1200,12,'㎡','LB0000'],['照明器具の撤去処分',3000,1,'箇所',''],['ボード部分貼り替え',25000,1,'式','照明撤去に伴い']];
const sum=a=>a.reduce((s,x)=>s+x[1]*x[2],0), sub=sum(L1)+sum(L2), tax=Math.round(sub*0.1);
const css=`body{font-family:sans-serif;font-size:13px;margin:0;padding:30px;width:760px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:9px 6px}th{background:#f2f2f2;padding:12px 6px;font-size:14px;line-height:1.6}.r{text-align:right}.c{text-align:center}`;
const row=(x,i,memo)=>`<tr><td class="c">${i}</td><td>${x[0]}</td><td class="r">${x[1]}</td><td class="c">${x[2]}</td><td class="c">${x[3]}</td><td class="r">${x[1]*x[2]}</td><td>${memo||''}</td></tr>`;
const p1=`<html><head><style>${css}</style></head><body><h2 style="text-align:center">御見積書</h2><p>見本管理サービス 御中</p><p>物件名：見本ハイツ 203号室</p>
<table><tr><th style="width:30px">No</th><th style="width:190px">内容</th><th>単価</th><th style="width:26px">数<br>量</th><th style="width:26px">単<br>位</th><th>金額</th><th style="width:220px">備考</th></tr>
${L1.map((x,i)=>row(x,i+1)).join('')}</table>
<table style="width:300px;margin-left:auto;margin-top:0"><tr><th>小計</th><td class="r">${sub}</td></tr><tr><th>消費税</th><td class="r">${tax}</td></tr><tr><th>合計金額</th><td class="r">${sub+tax}</td></tr></table></body></html>`;
const p2=`<html><head><style>${css}</style></head><body><table><colgroup><col style="width:30px"><col style="width:190px"><col><col style="width:22px"><col style="width:30px"><col><col style="width:320px"></colgroup>
${L2.map((x,i)=>row(x,i+7,x[4])).join('')}</table></body></html>`;
(async()=>{ const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:820,height:600},deviceScaleFactor:2});
  const shots=[]; for(const h of [p1,p2]){ await p.setContent(h); shots.push((await p.screenshot({fullPage:true})).toString('base64')); }
  await p.setContent(`<html><body style="margin:0">${shots.map(s=>`<div style="page-break-after:always;padding:8mm"><img src="data:image/png;base64,${s}" style="width:194mm"></div>`).join('')}</body></html>`);
  await p.pdf({path:__dirname+'/samples/mitsu-img.pdf',format:'A4'}); await b.close(); console.log('ok 小計 '+sub); })();

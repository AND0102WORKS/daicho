// 新しい案件の読み取りのテスト用の見本（架空の内容）。業務の画面（レコードの詳細）を印刷した PDF の「形」だけをまねる。 node mkweb.js
//   web-sample.pdf    … 文字の無い PDF（画面を絵として印刷したもの。OCR で読む）。欄の名前が上、値がその真下。右に別の囲み（コメント）
//   web-sample-t.pdf  … 同じ形の、文字入りの PDF
const {chromium}=require('playwright');
const box=(lab,val,w)=>`<div class="f" style="width:${w||150}px"><div class="l">${lab}</div><div class="v">${val||'&nbsp;'}</div></div>`;
const html=`<html><head><style>
body{font-family:sans-serif;font-size:12px;margin:0;padding:24px 28px;width:900px;color:#333}
.top{font-size:15px;color:#666;margin-bottom:10px}.note{color:#c33;font-weight:bold;margin:6px 0 14px}
.wrap{display:flex;gap:22px}.main{flex:1}.side{width:230px;border-left:1px solid #ddd;padding-left:12px;font-size:11px;line-height:1.7}
.row{display:flex;gap:14px;margin-bottom:12px}.f .l{font-size:11px;color:#555;margin-bottom:4px}.f .v{border:1px solid #e3e3e3;padding:6px 7px;min-height:14px}
</style></head><body>
<div class="top">見本アプリ　退去修繕の依頼　―　レコードの詳細</div>
<div class="note">【お知らせ】見本の単価表は4月1日の解約分から変わります。</div>
<div class="wrap"><div class="main">
<div class="row">${box('ステータス','見積待ち',160)}${box('依頼番号','10234',90)}${box('施工店','見本工務店',220)}</div>
<div class="row">${box('物件コード','054321-0405',110)}${box('建物名称','見本テラス東',300)}${box('部屋番号','405',60)}</div>
<div class="row">${box('鍵所在(報告用)','キーボックス　暗証0000',220)}${box('鍵所在(連携用)','405キーボックス',220)}</div>
<div class="row">${box('作業ステータス','見積待ち',150)}${box('引渡立会日','2026-12-14',110)}${box('引渡立会時刻','',90)}${box('解約日','2026-12-12',110)}</div>
<div class="row">${box('発注日','',90)}${box('着工予定日','',90)}${box('完成予定日','',90)}</div>
</div><div class="side"><b>コメント</b><br>見本 担当<br>お世話になっております。<br>下記ご確認ください。<br><br>いいね　返信</div></div>
<div style="margin-top:18px">${box('依頼日','2026-11-02 09:30',150)}</div>
</body></html>`;
(async()=>{ const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:960,height:700},deviceScaleFactor:2}); await p.setContent(html);
  await p.pdf({path:__dirname+'/samples/web-sample-t.pdf',format:'A4'});
  const png=await p.screenshot({fullPage:true});
  /* 絵だけの PDF（文字を持たない） */
  await p.setContent(`<html><body style="margin:0"><img src="data:image/png;base64,${png.toString('base64')}" style="width:190mm;margin:10mm"></body></html>`);
  await p.pdf({path:__dirname+'/samples/web-sample.pdf',format:'A4'}); await b.close(); console.log('ok'); })();

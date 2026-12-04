// 新しい案件の読み取りのテスト用の見本（架空の内容）。立会・工事の依頼書の「形」だけをまねる。 node mkirai.js
//   irai-sample.pdf … 文字入りの PDF（ラベル：値 の並び。号室は別の欄。宛名は「御中」）
//   irai-sample.png … 同じものの写真（OCR）
const {chromium}=require('playwright');
const html=`<html><body style="font-family:sans-serif;font-size:14px;padding:48px;line-height:2.1;width:760px"><h2 style="text-align:center;letter-spacing:.6em">立会・工事依頼書</h2>
<p>サンプル工務店　御中　　　　　　　　　　　　　　　　　　株式会社日本財託管理サービス<br>下記の物件について、退去の立会と原状回復工事をお願いします。　　　2026年12月3日</p>
<table style="border-collapse:collapse;font-size:14px">
<tr><td style="padding:2px 18px 2px 0">物件コード：</td><td>053151-1201</td></tr>
<tr><td style="padding:2px 18px 2px 0">物件名：</td><td>見本パークワンズ　　　　　号室：　1201</td></tr>
<tr><td style="padding:2px 18px 2px 0">所在地：</td><td>東京都江東区見本町３－４－５</td></tr>
<tr><td style="padding:2px 18px 2px 0">間取り：</td><td>1ＬＤＫ</td></tr>
<tr><td style="padding:2px 18px 2px 0">解約日：</td><td>2026年12月20日</td></tr>
<tr><td style="padding:2px 18px 2px 0">立会日時：</td><td>2026年12月21日　10:00</td></tr>
<tr><td style="padding:2px 18px 2px 0">次回入居日：</td><td>2027年1月10日</td></tr>
<tr><td style="padding:2px 18px 2px 0">鍵の保管：</td><td>メールボックス 0000</td></tr></table>
<p>ご不明な点は担当までご連絡ください。</p></body></html>`;
(async()=>{ const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:860,height:900}}); await p.setContent(html);
  await p.pdf({path:__dirname+'/samples/irai-sample.pdf',format:'A4'}); await p.screenshot({path:__dirname+'/samples/irai-sample.png',fullPage:true}); await b.close(); console.log('ok'); })();

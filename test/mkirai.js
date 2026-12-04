// 新しい案件の読み取りのテスト用の見本（架空の内容）。立会・工事の依頼書の「形」だけをまねる。 node mkirai.js
//   irai-sample.pdf … 文字入りの PDF（ラベル：値 の並び。号室は別の欄。宛名は「御中」）
//   irai-sample.png … 同じものの写真（OCR）
//   multi-sample.xlsx … 単価の列がいくつもある発注書の Excel（オーナー向け・入居者負担・管理会社向けの販売単価）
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
{ const X=require('../docs/vendor/xlsx/xlsx.full.min.js');
  const aoa=[['工事発注明細'],['物件名','見本ガーデン 305'],[],
    ['No','部位','工事内容','数量','単位','オーナー単価','オーナー金額','入居者単価','借主負担額','管理会社 販売単価','販売金額','備考'],
    [1,'洋室','クロス張替','24','㎡',1300,31200,1300,0,1100,26400,'量産品'],
    [2,'全体','ルームクリーニング','1','式',38000,38000,0,38000,32000,32000,''],
    [3,'キッチン','水栓パッキン交換','1','式',6000,6000,6000,0,5000,5000,''],
    [4,'玄関','シリンダー交換','1','式',18000,18000,0,18000,15000,15000,'入居者負担'],
    [],['','','合計','','','','93200','','56000','','78400']];
  const wb=X.utils.book_new(); X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet(aoa),'明細'); require('fs').writeFileSync(__dirname+'/samples/multi-sample.xlsx',X.write(wb,{type:'buffer',bookType:'xlsx'})); }
(async()=>{ const b=await chromium.launch({args:['--no-proxy-server']}); const p=await b.newPage({viewport:{width:860,height:900}}); await p.setContent(html);
  await p.pdf({path:__dirname+'/samples/irai-sample.pdf',format:'A4'}); await p.screenshot({path:__dirname+'/samples/irai-sample.png',fullPage:true}); await b.close(); console.log('ok'); })();

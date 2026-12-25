#!/bin/bash
# 全部のテストを、1つずつ reset してから流す。最後に結果の一覧を出す（cd test && ./all.sh）
cd "$(dirname "$0")"
[ -f samples/irai-sample.png ] || node mkirai.js >/dev/null   # 新しい案件の読み取りの見本（png はコミットしない）
[ -f samples/po-sample.png ] || node mkpdf.js samples/po-sample.png >/dev/null   # 発注書の写真の見本（同じく）
for t in run pages report ask fix5 hide est modes drag kfocus site info cpage e2e pdf fix6 pl ids onaji pre vendor bill pay settei kokyaku notify gyousha dashin pin nyuko newver tsuika status yotei shokushu iriguchi matomete kensa tasu tanka yosan file folder anfolder tanto after type after2 sugu zairyo yobidashi otosu seikyu machi ichiken yomitori caseread shashin copy yomikata shodaku tenki hajime rireki shotai hmachi help fc member kane genka naoshi ikichigai kanko shinsei obi kanryo shinki hacchumoto kfile nipage team seisan kouza gantt jouhou vteam tema tfix takai chu1; do
  ./reset.sh >/dev/null 2>&1
  out=$(timeout 200 node $t.js 2>&1); code=$?
  ng=$(echo "$out" | grep -c "^NG")
  if [ $code -ne 0 ] || [ "$ng" != "0" ] || echo "$out" | grep -q "SOME NG"; then echo "NG   $t (exit $code, NG $ng)"; echo "$out" | grep "^NG" | head -5
  else echo "OK   $t"; fi
done

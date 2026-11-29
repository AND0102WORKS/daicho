-- 2026-11-29 追加の発注書：同じ案件に、依頼元から2枚目・3枚目の発注書が届いたとき、その案件にくっつける。追加のみ
--  recv＝最初の発注書（受注額を決める）。recv_add＝追加の発注書の番号（, 区切り）。金額は add_amt（追加受注）に足す
alter table cases add column if not exists recv_add text default '';

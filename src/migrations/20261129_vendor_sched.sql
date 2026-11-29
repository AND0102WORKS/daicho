-- 2026-11-29 「専属」の括りを無くし、「予定を管理する」の印に置き換える。追加のみ（区分 type の列・中身はそのまま残す）
--  sched＝true の人は、手配ボードにいつも出る・休みを入れられる。いま区分が「専属」の人には、最初から印を付ける
alter table vendors add column if not exists sched boolean default false;
update vendors set sched=true where type='専属' and sched is distinct from true;

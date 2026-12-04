-- 届いた依頼：依頼元から発注メールだけ届いた行（発注書はまだ）。足すだけ
alter table inbox add column if not exists mail_only boolean not null default false;

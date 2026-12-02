-- 来月の休みの予定を出していない職人への、自動のお知らせ（毎月10日と14日の朝9時＝UTC 0時）。
-- 本番（Supabase）だけに入れる。手元のテスト用 PostgreSQL には pg_cron が無いので、schema.sql には入れない。
-- 送るのは Edge Function plan-remind。合言葉（CRON_KEY）はデータベースの中で作り、外には出さない。
create extension if not exists pg_cron;
create extension if not exists pg_net;
insert into app_secrets(name, value) values ('CRON_KEY', encode(gen_random_bytes(24), 'hex')) on conflict (name) do nothing;
select cron.schedule('plan-remind', '0 0 10,14 * *',
  $job$ select net.http_post(
    url := 'https://stcvyehefqnrxibanlxg.supabase.co/functions/v1/plan-remind',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select value from public.app_secrets where name='CRON_KEY')),
    body := '{}'::jsonb) $job$);

-- アフター対応：ステータスを変えた日（「待ち」のまま長いものを知らせるため）
alter table afters add column if not exists st_at date;
-- 発注書（業者のページ）：担当の名前と、アフター対応の発注かどうか。
-- アフター対応の発注＝入居中修繕の案件の発注、または、手直しの連絡が来た日よりあとに作った発注（見送りは除く）
create or replace function order_staff(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('rep',coalesce(c.sales_rep,''),'mgr',coalesce(c.site_mgr,''),
    'after',exists(select 1 from afters a where a.case_id=o.case_id
       and coalesce((select x->>'k' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x where s.org=o.org and s.key='after_sts' and x->>'n'=a.st limit 1), case when a.st='見送り' then 'drop' else '' end)<>'drop'
       and (a.kind='入居中修繕' or a.recv_date is null or a.recv_date <= (o.created_at at time zone 'Asia/Tokyo')::date)))
  from orders o join cases c on c.id=o.case_id where o.token=p_token $$;
revoke execute on function order_staff(text) from public;
grant execute on function order_staff(text) to anon, authenticated;

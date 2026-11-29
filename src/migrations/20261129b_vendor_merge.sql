-- 2026-11-29 同じ業者が2つ登録されているとき、1つにまとめる（番号でつなぐ・後半の下ごしらえ）
--  p_from の業者の記録（工程・明細・発注・完了報告・請求書・写真・単価・支払済み・休み・振込先）を p_to に移し、p_from を消す。
--  1回の処理の中で全部やる（途中で止まったら、何も変わらない）。管理者・スタッフだけ。元には戻せない
create or replace function vendor_merge(p_from text, p_to text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f vendors; t vendors; tb text; n int; moved jsonb := '{}'::jsonb;
begin
  if my_role() not in ('hq','staff') then raise exception 'まとめられるのは、管理者とスタッフだけ'; end if;
  select * into f from vendors where id=p_from;
  select * into t from vendors where id=p_to;
  if f.id is null or t.id is null then raise exception 'まとめる業者が見つからない'; end if;
  if f.id=t.id then raise exception '同じ業者どうしは、まとめられない'; end if;
  if f.org<>t.org or (my_role()<>'hq' and f.org<>my_org()) then raise exception 'この業者は、まとめられない'; end if;
  foreach tb in array array['procs','lines','orders','reports','invoices','photos','prices'] loop
    execute format('update %I set who=$1 where org=$2 and (vendor_id=$3 or who=$4)', tb) using t.name, f.org, f.id, f.name;
    get diagnostics n = row_count; moved := moved || jsonb_build_object(tb, n);
  end loop;
  -- 支払済み：同じ月が両方にあれば、足す
  insert into payments(org,who,month,amount) select org, t.name, month, amount from payments where org=f.org and who=f.name
    on conflict (org,who,month) do update set amount=coalesce(payments.amount,0)+coalesce(excluded.amount,0);
  delete from payments where org=f.org and who=f.name;
  -- 休み：同じ月が両方にあれば、合わせる
  insert into days_off(org,who,month,days) select org, t.name, month, days from days_off where org=f.org and who=f.name
    on conflict (org,who,month) do update set days=(select coalesce(array_agg(distinct d order by d),'{}') from unnest(days_off.days||excluded.days) d);
  delete from days_off where org=f.org and who=f.name;
  -- 振込先：残す側に無いときだけ写す
  insert into vendor_bank(vendor_id,org,bank) select t.id, org, bank from vendor_bank where vendor_id=f.id and coalesce(bank,'')<>''
    on conflict (vendor_id) do update set bank=case when coalesce(vendor_bank.bank,'')='' then excluded.bank else vendor_bank.bank end;
  -- 残す側で空いている欄は、消す側の中身で埋める
  update vendors set
    inv=coalesce(nullif(inv,''),f.inv,''), phone=coalesce(nullif(phone,''),f.phone,''), email=coalesce(nullif(email,''),f.email,''),
    contact=coalesce(nullif(contact,''),f.contact,''), addr=coalesce(nullif(addr,''),f.addr,''), kinds=coalesce(nullif(kinds,''),f.kinds,''),
    sched=coalesce(sched,false) or coalesce(f.sched,false)
  where id=t.id;
  delete from vendors where id=f.id;   -- 通知の端末・振込先は、一緒に消える
  return moved || jsonb_build_object('from', f.name, 'to', t.name);
end $$;
revoke execute on function vendor_merge(text,text) from public, anon;
grant execute on function vendor_merge(text,text) to authenticated;

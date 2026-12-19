-- 2026-12-19 業者・顧客を番号でつなぐ 3段目の 3-2：支払済み・休みの予定・入金の記録。関数の置き換えだけ（表・データは変えない）
--  この3つの表は「名前と月」が行の見出し。名前を変える前の画面のままの人が、前の名前で金額（休みの日）を入れたとき、
--  今の名前の行に入るようにする（前の名前の行に金額が取り残されて、支払・入金の画面から見えなくなるのを防ぐ）。
--  金額 0・休みなしの書き込みは直さない：古い版の画面は、名前を変えたあと前の名前の行を 0 で片付けるので、直すと今の行の金額が消える
create or replace function link_vendor_id() returns trigger language plpgsql security definer set search_path = public as $$
declare vid text; vnm text; keep boolean := false;
begin
  if coalesce(new.who,'')='' then new.vendor_id := null; return new; end if;
  select v.id into vid from vendors v where v.name=new.who limit 1;
  if vid is null then   -- 今の名前に無い：前の名前なら、その業者の番号を付けて、名前を今の名前に直す
    if tg_table_name='payments' then keep := coalesce((to_jsonb(new)->>'amount')::numeric,0)=0;
    elsif tg_table_name='days_off' then keep := coalesce(jsonb_array_length(to_jsonb(new)->'days'),0)=0 and coalesce(jsonb_array_length(to_jsonb(new)->'req'),0)=0;
    end if;
    if not keep then
      select v.id, v.name into vid, vnm from vendor_names a join vendors v on v.id=a.vendor_id where a.name=new.who limit 1;
      if vid is not null then new.who := vnm; end if;
    end if;
  end if;
  new.vendor_id := vid;
  return new;
end $$;
create or replace function link_client_id() returns trigger language plpgsql security definer set search_path = public as $$
declare cid text; cnm text;
begin
  if coalesce(new.client,'')='' then new.client_id := null; return new; end if;
  select c.id into cid from clients c where c.name=new.client and c.org=new.org limit 1;
  if cid is null and not (tg_table_name='receipts' and coalesce((to_jsonb(new)->>'amount')::numeric,0)=0) then
    select c.id, c.name into cid, cnm from client_names a join clients c on c.id=a.client_id where a.name=new.client and c.org=new.org limit 1;
    if cid is not null then new.client := cnm; end if;
  end if;
  new.client_id := cid;
  return new;
end $$;
revoke execute on function link_vendor_id(), link_client_id() from public, anon, authenticated;

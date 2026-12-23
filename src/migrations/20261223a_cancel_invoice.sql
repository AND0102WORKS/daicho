-- 2026-12-23 業者の請求書・支払明細書を、会社の側で取り消す（支払済みになる前だけ）。関数と、変更の記録（audit）を付ける仕組みを足すだけ（表は変えない）
-- 載っていた完了報告を「まだ請求していない」に戻してから、請求書の行を消す。消した中身は変更の記録（audit）に残る
create or replace function cancel_invoice(p_id text) returns int
language plpgsql security definer set search_path = public as $$
declare i invoices%rowtype; k int;
begin
  if not coalesce(my_role()='hq' or (my_role()='staff' and my_org()='hq'),false) then raise exception '本部の人だけが取り消せる'; end if;
  select * into i from invoices where id=p_id for update;
  if not found then raise exception 'この請求書は、もう無い'; end if;
  if i.st='支払済' then raise exception '支払済みのものは取り消せない'; end if;
  update reports set invoice_id='' where invoice_id=p_id; get diagnostics k = row_count;
  delete from invoices where id=p_id;
  return k;
end $$;
revoke execute on function cancel_invoice(text) from public, anon;
grant execute on function cancel_invoice(text) to authenticated;
-- 請求書・支払明細書の変更（支払済み・取り消し・削除）を、だれが・いつ、と一緒に記録に残す
drop trigger if exists audit_invoices on invoices;
create trigger audit_invoices after insert or update or delete on invoices for each row execute function audit_row();

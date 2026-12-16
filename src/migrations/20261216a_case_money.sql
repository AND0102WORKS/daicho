-- 2026-12-16 金額の計算をデータベース側の1か所に置く（足すだけ：見るだけの表＝view を2つ）。精算書・集計はここの数字を使う
--  決まりは画面と同じ：売上＝売上＋追加受注（税抜）／原価＝工程の発注金額の合計＋注文済みの材料・経費（数量×単価）／粗利＝売上−原価
--  計上する月：完工の月（完工日、無ければ完了予定日）と、請求の月。security_invoker＝見る人の行ごとの決まり（チーム）がそのまま効く
create or replace view case_money with (security_invoker = true) as
select c.id, c.org, c.client, c.client_id, c.prop, c.st, c.live,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0))::bigint as sales,
  coalesce(p.amt,0)::bigint as cost_order,
  coalesce(m.amt,0)::bigint as cost_mat,
  (coalesce(p.amt,0)+coalesce(m.amt,0))::bigint as cost,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0)-coalesce(p.amt,0)-coalesce(m.amt,0))::bigint as gross,
  c.done, c.plan,
  coalesce(to_char(coalesce(c.done,c.plan),'YYYY-MM'),'') as month_done,
  coalesce(c.bill,'') as month_bill
from cases c
left join lateral (select sum(coalesce(amt,0)) as amt from procs where case_id=c.id) p on true
left join lateral (select sum(floor(coalesce(qty,0)*coalesce(price,0)+0.5)) as amt from mats where case_id=c.id and bought_date is not null) m on true;
grant select on case_money to authenticated;

-- 点検：発注に載っている明細の合計（＋承認済みの完了報告の追加金額）と、工程に入っている発注金額が合っているか。合わない行だけ出る（ふつうは0行）
create or replace view order_money_check with (security_invoker = true) as
select p.id as proc_id, p.org, p.case_id, p.order_id, p.who, coalesce(p.amt,0)::bigint as amt, x.calc::bigint as calc
from procs p
join lateral (select
    (select sum(floor(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0)+0.5)) from lines l where l.order_id=p.order_id)
    + coalesce((select sum(coalesce(r.extra,0)) from reports r where r.proc_id=p.id and r.st='承認'),0) as calc) x on true
where coalesce(p.order_id,'')<>'' and x.calc is not null and x.calc<>coalesce(p.amt,0);
grant select on order_money_check to authenticated;

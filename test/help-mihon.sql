-- 操作方法の図を撮るための見本データ（実在の会社・人・物件は使わない）。./reset.sh のあとに流す
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false);
delete from procs; delete from cases; delete from inbox; delete from vendors; delete from clients; delete from prices;
insert into settings(org,key,value) values ('hq','co','{"name":"見本リフォーム株式会社","addr":"〒100-0000 東京都千代田区見本町1-1","tel":"03-0000-0000"}') on conflict do nothing;
update profiles set name='山田' where id='00000000-0000-0000-0000-0000000000aa';
insert into clients(id,name,full_name) values ('CL1','みほん管理','株式会社みほん管理'),('CL2','サンプル住宅','サンプル住宅株式会社');
insert into vendors(id,name,full_name,type,def_kind,sched,active,close_day,taxable) values
 ('V1','見本クリーン','見本クリーン','外注','清掃',true,true,31,true),
 ('V2','見本内装','株式会社見本内装','外注','内装',true,true,31,true),
 ('V3','見本設備','見本設備工業','外注','設備',true,true,31,true),
 ('V4','佐藤（検査）','佐藤','社内','AW検査',true,true,31,true);
insert into prices(id,name,kind,unit,price) values ('PR1','クロス貼替','内装','㎡',900),('PR2','ルームクリーニング 1K','清掃','式',18000);
insert into cases(id,client,prop,kind,st,live,ord,sales,plan,addr,madori,sales_rep) values
 ('C2001','みほん管理','サンプルハイツ 201','原状回復工事一式','受付',true,'未',0,current_date+20,'東京都見本区1-2-3','1K','山田'),
 ('C2002','みほん管理','みほんコート 305','原状回復工事一式','見積提出',true,'未',0,current_date+14,'東京都見本区4-5-6','1DK','山田'),
 ('C2003','サンプル住宅','見本レジデンス 102','清掃・修繕','受注',true,'未',48000,current_date+10,'東京都見本区7-8-9','1R','山田'),
 ('C2004','サンプル住宅','サンプル荘 2F','原状回復工事一式','施工中',true,'済',156000,current_date+5,'東京都見本区2-2-2','2DK','山田'),
 ('C2005','みほん管理','みほんパレス 507','清掃・修繕','完工',true,'済',62000,current_date-3,'東京都見本区3-3-3','1LDK','山田');
update cases set key_info='キーボックス 玄関横 番号0000' where id='C2001';
update cases set st_by='山田';
update cases set done=current_date-3, bill=to_char(current_date,'YYYY-MM') where id='C2005';

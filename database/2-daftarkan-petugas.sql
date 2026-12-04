-- =====================================================================
-- LANGKAH 2: Daftarkan akun petugas sebagai Admin / Kadus
-- Jalankan SETELAH membuat akun di Authentication -> Users (lihat panduan).
-- Aman dijalankan berulang (misalnya setelah menambah akun baru).
--
-- Aturan nama email akun:
--   Admin  : admin@gowin.desa
--   Kadus  : kadus.<namadusun>@gowin.desa   (huruf kecil), contoh kadus.gamblok@gowin.desa
-- =====================================================================
insert into public.petugas (user_id, email, role, dusun)
select id, email, 'admin', null from auth.users
where email = 'admin@gowin.desa'
on conflict (user_id) do update set role = 'admin', dusun = null;

insert into public.petugas (user_id, email, role, dusun)
select id, email, 'kadus', upper(split_part(split_part(email,'@',1),'.',2))
from auth.users
where email like 'kadus.%@gowin.desa'
  and upper(split_part(split_part(email,'@',1),'.',2)) in
      ('GANDU','CARIKAN','KLURAK','GAMBLOK','KEJAWAN','PANCAS','KEDAWUNG','KALIGALANG','KARANGREJO')
on conflict (user_id) do update set role = 'kadus', dusun = excluded.dusun;

select email, role, dusun from public.petugas order by role, dusun;

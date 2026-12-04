-- =====================================================================
-- LANGKAH 2 (FILE FINAL): jalankan file INI saja.
-- Admin  : sandi baru (kuat)
-- Kadus  : sandi lama yang sudah disiapkan (mudah ditebak; ganti setelah Senin)
-- RAHASIA: file ini berisi sandi. Jalankan di Supabase SQL Editor lalu SIMPAN/HAPUS.
--          JANGAN diunggah ke hosting situs.
-- Aman dijalankan ulang: akun yang sudah ada hanya diperbarui sandinya.
-- Ubah sandi: ganti teks sandi di bawah, lalu Run lagi.
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

do $$
declare
  rec record;
  uid uuid;
begin
  for rec in select * from (values
    ('admin@gowin.desa','admin',NULL,'XRzTe-VsJKK'),
    ('kadus.gandu@gowin.desa','kadus','GANDU','gandu123'),
    ('kadus.carikan@gowin.desa','kadus','CARIKAN','carikan234'),
    ('kadus.klurak@gowin.desa','kadus','KLURAK','klurak345'),
    ('kadus.gamblok@gowin.desa','kadus','GAMBLOK','gamblok456'),
    ('kadus.kejawan@gowin.desa','kadus','KEJAWAN','kejawan567'),
    ('kadus.pancas@gowin.desa','kadus','PANCAS','pancas678'),
    ('kadus.kedawung@gowin.desa','kadus','KEDAWUNG','kedawung789'),
    ('kadus.kaligalang@gowin.desa','kadus','KALIGALANG','kaligalang890'),
    ('kadus.karangrejo@gowin.desa','kadus','KARANGREJO','karangrejo901')
  ) as v(email, peran, dusun, sandi)
  loop
    select id into uid from auth.users where email = rec.email;

    if uid is null then
      uid := gen_random_uuid();
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) values (
        '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', rec.email,
        extensions.crypt(rec.sandi, extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
        '', '', '', ''
      );
      insert into auth.identities (
        id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
      ) values (
        gen_random_uuid(), uid, uid::text,
        jsonb_build_object('sub', uid::text, 'email', rec.email, 'email_verified', true),
        'email', now(), now(), now()
      );
    else
      update auth.users
         set encrypted_password = extensions.crypt(rec.sandi, extensions.gen_salt('bf')),
             email_confirmed_at = coalesce(email_confirmed_at, now()),
             updated_at = now()
       where id = uid;
    end if;

    insert into public.petugas (user_id, email, role, dusun)
    values (uid, rec.email, rec.peran, rec.dusun)
    on conflict (user_id) do update set role = excluded.role, dusun = excluded.dusun;
  end loop;
end $$;

select email, role, dusun from public.petugas order by role, dusun;

-- =====================================================================
-- LANGKAH 3: Tabel pengaturan (tarif iuran sampah, tarif air, dll.)
-- Jalankan di Supabase SQL Editor SETELAH 1-setup-database.sql.
-- Aman dijalankan berulang.
-- =====================================================================
create table if not exists public.pengaturan (
  kunci text primary key,
  nilai text not null,
  updated_at timestamptz default now()
);
alter table public.pengaturan enable row level security;

drop policy if exists pg_select on public.pengaturan;
drop policy if exists pg_insert on public.pengaturan;
drop policy if exists pg_update on public.pengaturan;
drop policy if exists pg_delete on public.pengaturan;

-- semua orang boleh membaca tarif; hanya Admin yang boleh mengubah
create policy pg_select on public.pengaturan for select to anon, authenticated using (true);
create policy pg_insert on public.pengaturan for insert to authenticated
  with check (exists (select 1 from public.petugas p where p.user_id = auth.uid() and p.role = 'admin'));
create policy pg_update on public.pengaturan for update to authenticated
  using (exists (select 1 from public.petugas p where p.user_id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.petugas p where p.user_id = auth.uid() and p.role = 'admin'));
create policy pg_delete on public.pengaturan for delete to authenticated
  using (exists (select 1 from public.petugas p where p.user_id = auth.uid() and p.role = 'admin'));

grant select on public.pengaturan to anon;
grant select, insert, update, delete on public.pengaturan to authenticated;
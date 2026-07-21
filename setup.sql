-- ============================================================
--  Trota · Control de Merma — base de datos
--  Pega y corre COMPLETO en Supabase → SQL Editor → Run.
--  Es seguro correrlo más de una vez.
--
--  La app entra SIN contraseña: se elige el nombre en una hoja
--  de selección (Daniel, Alexander, Angelica, Fernanda — la lista
--  vive en USUARIOS, al inicio de app.js) y cada registro queda
--  firmado con quién lo capturó.
--
--  OJO con el modelo de acceso: sin contraseña, cualquiera que
--  tenga el link de la app puede leer y capturar merma (la anon
--  key es pública por diseño). Aquí no hay dinero — solo el
--  registro de desperdicio. La caja es aparte y sigue protegida
--  con contraseña y su propia lista de usuarios.
-- ============================================================

-- 1) Registros de merma
create table if not exists public.trota_merma (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  turno text not null default '',
  producto text not null,
  cantidad numeric(10,2) not null check (cantidad > 0),
  motivo text not null default '',
  usuario text not null default '',
  creado timestamptz not null default clock_timestamp()
);

-- por si la tabla ya existía de la versión anterior (con contraseña)
alter table public.trota_merma add column if not exists usuario text not null default '';

-- 2) Limpieza de la versión anterior (con lista de usuarios y
--    contraseña); si nunca se corrió, estas líneas no hacen nada.
drop policy if exists "leer merma"   on public.trota_merma;
drop policy if exists "crear merma"  on public.trota_merma;
drop policy if exists "editar merma" on public.trota_merma;
drop policy if exists "borrar merma" on public.trota_merma;
drop table if exists public.trota_merma_usuarios;
drop function if exists public.trota_merma_autorizado();

-- 3) Seguridad (RLS): la merma se lee y captura con la anon key,
--    sin iniciar sesión. RLS queda activado para que estas
--    políticas sean el único camino y la tabla no dependa de
--    configuraciones globales del proyecto.
alter table public.trota_merma enable row level security;

create policy "leer merma" on public.trota_merma
  for select to anon, authenticated using (true);

create policy "crear merma" on public.trota_merma
  for insert to anon, authenticated with check (true);

create policy "editar merma" on public.trota_merma
  for update to anon, authenticated using (true) with check (true);

create policy "borrar merma" on public.trota_merma
  for delete to anon, authenticated using (true);

-- 4) Restaurar respaldo en UNA transacción (todo o nada).
create or replace function public.trota_merma_reemplazar(regs jsonb)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  delete from trota_merma where true;
  insert into trota_merma (fecha, turno, producto, cantidad, motivo, usuario)
  select
    (m ->> 'fecha')::date,
    coalesce(m ->> 'turno', ''),
    m ->> 'producto',
    (m ->> 'cantidad')::numeric,
    coalesce(m ->> 'motivo', ''),
    coalesce(m ->> 'usuario', '')
  from jsonb_array_elements(coalesce(regs, '[]'::jsonb)) as m;
end $$;

grant execute on function public.trota_merma_reemplazar(jsonb) to anon, authenticated;

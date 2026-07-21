-- ============================================================
--  Trota · Control de Merma — base de datos
--  Pega y corre COMPLETO en Supabase → SQL Editor → Run.
--  Es seguro correrlo más de una vez.
--
--  Es la app hermana de Control de Caja, con acceso SEPARADO:
--  la lista trota_merma_usuarios decide quién entra AQUÍ.
--  Estar en la caja no da acceso a la merma, ni al revés.
--  Las cuentas (correo + contraseña) viven en el mismo proyecto
--  de Supabase: si un correo ya tiene cuenta por la caja, al
--  agregarlo aquí solo entra a la lista y conserva su contraseña.
--
--  IMPORTANTE (si no lo hiciste ya para la caja, en el dashboard):
--  Authentication → Sign In / Providers → Email →
--  DESACTIVA "Confirm email" (y deja "Allow new users to
--  sign up" ACTIVADO). La protección real es la lista de abajo:
--  quien no esté ahí no ve nada, aunque cree una cuenta.
-- ============================================================

-- 1) Correos con acceso a la merma (en minúsculas).
--    El usuario inicial es trota@trota.mx (en la app basta
--    escribir "trota"). Los demás se agregan desde la app.
create table if not exists public.trota_merma_usuarios (
  email text primary key,
  constraint email_minusculas check (email = lower(email))
);

insert into public.trota_merma_usuarios (email) values
  ('trota@trota.mx')
on conflict do nothing;

-- 2) Registros de merma
create table if not exists public.trota_merma (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  turno text not null default '',
  producto text not null,
  cantidad numeric(10,2) not null check (cantidad > 0),
  motivo text not null default '',
  creado timestamptz not null default clock_timestamp()
);

-- 3) Seguridad (RLS): solo usuarios autenticados CUYO CORREO esté
--    en trota_merma_usuarios pueden leer o escribir. Aunque alguien
--    cree una cuenta por su lado (o tenga acceso a la caja), sin
--    estar en ESTA lista no ve nada de la merma.
alter table public.trota_merma_usuarios enable row level security;
alter table public.trota_merma          enable row level security;

create or replace function public.trota_merma_autorizado()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trota_merma_usuarios
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- cada quien puede verificar su propio acceso
drop policy if exists "ver mi acceso merma" on public.trota_merma_usuarios;
create policy "ver mi acceso merma" on public.trota_merma_usuarios
  for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

-- los usuarios autorizados administran la lista desde la app
drop policy if exists "leer usuarios merma" on public.trota_merma_usuarios;
create policy "leer usuarios merma" on public.trota_merma_usuarios
  for select to authenticated using (public.trota_merma_autorizado());

drop policy if exists "agregar usuarios merma" on public.trota_merma_usuarios;
create policy "agregar usuarios merma" on public.trota_merma_usuarios
  for insert to authenticated with check (public.trota_merma_autorizado());

drop policy if exists "quitar usuarios merma" on public.trota_merma_usuarios;
create policy "quitar usuarios merma" on public.trota_merma_usuarios
  for delete to authenticated using (public.trota_merma_autorizado());

drop policy if exists "leer merma" on public.trota_merma;
create policy "leer merma" on public.trota_merma
  for select to authenticated using (public.trota_merma_autorizado());

drop policy if exists "crear merma" on public.trota_merma;
create policy "crear merma" on public.trota_merma
  for insert to authenticated with check (public.trota_merma_autorizado());

drop policy if exists "editar merma" on public.trota_merma;
create policy "editar merma" on public.trota_merma
  for update to authenticated using (public.trota_merma_autorizado()) with check (public.trota_merma_autorizado());

drop policy if exists "borrar merma" on public.trota_merma;
create policy "borrar merma" on public.trota_merma
  for delete to authenticated using (public.trota_merma_autorizado());

-- 4) Restaurar respaldo en UNA transacción (todo o nada).
--    security invoker: corre con los permisos del usuario que llama,
--    así que las políticas RLS de arriba siguen aplicando.
create or replace function public.trota_merma_reemplazar(regs jsonb)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  delete from trota_merma where true;
  insert into trota_merma (fecha, turno, producto, cantidad, motivo)
  select
    (m ->> 'fecha')::date,
    coalesce(m ->> 'turno', ''),
    m ->> 'producto',
    (m ->> 'cantidad')::numeric,
    coalesce(m ->> 'motivo', '')
  from jsonb_array_elements(coalesce(regs, '[]'::jsonb)) as m;
end $$;

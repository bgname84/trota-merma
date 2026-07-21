# Trota · Control de Merma

App sencilla para registrar y controlar la merma (desperdicio) de la cafetería **Trota** (trota.mx): qué se tiró, cuánto, en qué turno y por qué — y qué es lo que más se está mermando cada mes. Online con usuario y contraseña; todos los usuarios comparten el mismo registro desde cualquier dispositivo.

Es la app hermana de [Control de Caja](https://github.com/bgname84/trota-caja), pero con **acceso separado**: el equipo puede registrar merma sin ver nada de la caja.

**App:** https://bgname84.github.io/trota-merma/

## Uso diario

- **Entrar** — con tu usuario (p. ej. `trota`) y contraseña. No hace falta escribir el correo completo: `trota` equivale a `trota@trota.mx`. La sesión queda iniciada; **Salir** está arriba a la derecha.
- **+ Registrar merma** — captura en segundos: fecha (hoy), turno (Mañana/Tarde, sugerido según la hora), producto (con autocompletado de lo ya capturado), cantidad (acepta decimales, p. ej. `1.5` litros) y motivo:
  - Caducado, Se echó a perder, Error de preparación, Se quemó, Se cayó / se tiró, Devolución de cliente, Cortesía / degustación, Otro
  - Los turnos y motivos se ajustan en las listas `TURNOS` y `MOTIVOS` al inicio de `app.js`.
- **Lo que más se merma** — tarjetas con el producto más mermado y el motivo más común del mes, y barras por producto y por motivo ("croissant" y "Croissant" cuentan como lo mismo).
- **‹ ›** — navega entre meses. **Tocar un registro** lo edita; la ✕ lo elimina.
- **⬇ Excel (CSV)** — descarga el reporte mensual (por producto + por motivo + registros). **🖨 Imprimir / PDF** — el mismo reporte imprimible.
- **Usuarios** (footer) — agrega o quita usuarios de la merma sin salir de la app. Es una lista **independiente de la caja**: quien esté aquí solo entra a la merma. Si el correo ya tenía cuenta (p. ej. por la caja), solo se le da acceso y conserva su contraseña. Si alguna vez todos quedan fuera, se arregla en el SQL Editor de Supabase (`insert into trota_merma_usuarios (email) values ('usuario@trota.mx');`).
- **Respaldar / Restaurar** (footer) — descarga o recupera un respaldo .json completo (restaurar reemplaza todo, con confirmación, y es todo-o-nada).

## Configuración inicial (una sola vez, en Supabase)

La app usa el proyecto de Supabase ya existente (el mismo de la caja; los datos van en tablas separadas `trota_merma*`).

1. **SQL Editor** → pega el contenido completo de `setup.sql` → **Run**. Eso crea las tablas y deja al usuario `trota` con acceso (usa la misma contraseña que en la caja).
2. Si aún no está hecho: **Authentication → Sign In / Providers → Email** → desactiva **"Confirm email"** (y deja *Allow new users to sign up* activado).

> **Seguridad**: el repo y la "anon key" son públicos por diseño; la protección real son las políticas RLS de `setup.sql`. Solo los correos de la tabla `trota_merma_usuarios` pueden ver o tocar la merma; la lista de la caja (`trota_usuarios`) no da acceso aquí. Aunque ambas apps viven en el mismo dominio, cada una guarda su propia sesión: entrar o salir de una no afecta a la otra.

## Modo local (sin internet / sin contraseña)

Abrir `index.html?local` guarda los datos solo en ese navegador. Al volver a entrar online, la app ofrece subir esos registros.

## Archivos

```
index.html         ← la app (imágenes y tipografía incrustadas)
app.js             ← lógica (local + online + usuarios)
config.js          ← URL y anon key de Supabase
supabase.min.js    ← supabase-js 2.110.2 autohospedado
setup.sql          ← tablas y seguridad (RLS) — correr en Supabase
assets/            ← originales de logo y fotos (trota.mx)
```

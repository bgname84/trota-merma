# Trota · Control de Merma

App sencilla para registrar y controlar la merma (desperdicio) de la cafetería **Trota** (trota.mx): qué se tiró, cuánto, en qué turno, por qué y quién lo registró — y qué es lo que más se está mermando cada mes. Sin contraseñas: se entra eligiendo tu nombre; todo el equipo comparte el mismo registro desde cualquier dispositivo.

Es la app hermana de [Control de Caja](https://github.com/bgname84/trota-caja), pero separada: la caja sigue protegida con contraseña y esta app no da acceso a nada de dinero.

**App:** https://bgname84.github.io/trota-merma/

## Uso diario

- **Entrar** — al abrir aparece la hoja de selección: toca tu nombre (Daniel, Alexander, Angelica o Fernanda) y listo. El botón de arriba a la derecha (`Daniel · cambiar`) regresa a la hoja para cambiar de persona.
- **+ Registrar merma** — captura en segundos: fecha (hoy), turno (Mañana/Tarde, sugerido según la hora), producto (con autocompletado de lo ya capturado), cantidad (acepta decimales, p. ej. `1.5` litros) y motivo:
  - Caducado, Se echó a perder, Error de preparación, Se quemó, Se cayó / se tiró, Devolución de cliente, Cortesía / degustación, Otro
  - Cada registro queda firmado con quién lo capturó (se ve en la lista, el CSV y el reporte).
  - Los nombres, turnos y motivos se ajustan en las listas `USUARIOS`, `TURNOS` y `MOTIVOS` al inicio de `app.js`.
- **Lo que más se merma** — tarjetas con el producto más mermado y el motivo más común del mes, y barras por producto y por motivo ("croissant" y "Croissant" cuentan como lo mismo).
- **‹ ›** — navega entre meses. **Tocar un registro** lo edita (sin cambiar quién lo firmó); la ✕ lo elimina.
- **⬇ Excel (CSV)** — descarga el reporte mensual (por producto + por motivo + registros con quién capturó). **🖨 Imprimir / PDF** — el mismo reporte imprimible.
- **Respaldar / Restaurar** (footer) — descarga o recupera un respaldo .json completo (restaurar reemplaza todo, con confirmación, y es todo-o-nada).

## Configuración inicial (una sola vez, en Supabase)

La app usa el proyecto de Supabase ya existente (el mismo de la caja; los datos van en la tabla `trota_merma`).

**SQL Editor** → pega el contenido completo de `setup.sql` → **Run**. Es seguro re-correrlo; también limpia los restos de la versión anterior con contraseña, si los hubiera.

> **Modelo de acceso**: esta app entra sin contraseña, así que cualquiera que tenga el link puede leer y capturar merma (la "anon key" del repo es pública por diseño). Aquí no hay dinero — solo el registro de desperdicio; la selección de nombre sirve para saber quién capturó cada cosa, no como seguridad. La caja es una app aparte, con contraseña y lista de usuarios propia.

## Modo local (sin internet)

Abrir `index.html?local` guarda los datos solo en ese navegador. Al volver a entrar online, la app ofrece subir esos registros.

## Archivos

```
index.html         ← la app (imágenes y tipografía incrustadas)
app.js             ← lógica (local + online); listas USUARIOS/TURNOS/MOTIVOS al inicio
config.js          ← URL y anon key de Supabase
supabase.min.js    ← supabase-js 2.110.2 autohospedado
setup.sql          ← tabla y políticas (RLS) — correr en Supabase
assets/            ← originales de logo y fotos (trota.mx)
```

# Trota · Control de Merma

App sencilla para registrar y controlar la merma (desperdicio) de la cafetería **Trota** (trota.mx): qué se tiró, cuánto, en qué turno, por qué y quién lo registró — y qué es lo que más se está mermando cada mes. Sin contraseñas: se entra eligiendo tu nombre; todo el equipo comparte el mismo registro desde cualquier dispositivo.

Es la app hermana de [Control de Caja](https://github.com/bgname84/trota-caja), pero separada: la caja sigue protegida con contraseña y esta app no da acceso a nada de dinero.

**App:** https://bgname84.github.io/trota-merma/

## Uso diario

- **Entrar** — al abrir aparece la hoja de selección: toca tu nombre (Daniel, Alexander, Angelica o Fernanda) y listo. El botón de arriba a la derecha (`Daniel · cambiar`) regresa a la hoja para cambiar de persona.
- **Prueba · capacitación** (hasta abajo de la hoja) — modo de entrenamiento: se puede registrar, editar y exportar igual que en la app real, pero los registros de práctica se guardan solo en ese dispositivo y **no tocan el registro real del equipo**. Un banner amarillo lo recuerda e incluye «Borrar registros de práctica».
- **+ Registrar merma** — captura en segundos: fecha (hoy), turno (Mañana/Tarde, sugerido según la hora), producto (con autocompletado de lo ya capturado), cantidad (acepta decimales, p. ej. `1.5` litros) y motivo:
  - Caducado, Se echó a perder, Error de preparación, Se quemó, Se cayó / se tiró, Devolución de cliente, Cortesía / degustación, Otro
  - Cada registro queda firmado con quién lo capturó (se ve en la lista, el CSV y el reporte).
  - Los nombres, turnos y motivos se ajustan en las listas `USUARIOS`, `TURNOS` y `MOTIVOS` al inicio de `app.js`.
- **Lo que más se merma** — tarjetas con el producto más mermado y el motivo más común del mes, y barras por producto y por motivo ("croissant" y "Croissant" cuentan como lo mismo).
- **Análisis de la merma** — tendencia de los últimos 6 meses, y desglose del mes por turno, por día de la semana y por quién registra.
- **‹ ›** — navega entre meses. **Tocar un registro** lo edita (sin cambiar quién lo firmó); la ✕ lo elimina.
- **⬇ Excel** — descarga un `.xlsx` de verdad con formato (generado por `xlsx.js`, sin librerías externas): hoja **Registros** (la lista del mes con quién capturó) y hoja **Resumen** (por producto, por motivo y por persona), con encabezados con color y cantidades como números que Excel puede sumar. **🖨 Imprimir / PDF** — el reporte imprimible.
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
app.js             ← lógica (local + online + práctica); listas USUARIOS/TURNOS/MOTIVOS al inicio
xlsx.js            ← generador de .xlsx sin librerías (zip + XML)
config.js          ← URL y anon key de Supabase
supabase.min.js    ← supabase-js 2.110.2 autohospedado
setup.sql          ← tabla y políticas (RLS) — correr en Supabase
assets/            ← originales de logo y fotos (trota.mx)
```

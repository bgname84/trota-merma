/* Generador mínimo de archivos .xlsx SIN librerías: arma un zip
   "almacenado" (sin compresión) con los XML que Excel entiende.
   Expone window.TrotaXLSX. Alcanza para exportar con buen formato:
   título, encabezados con color, bordes, anchos de columna y
   cantidades como números de verdad (se pueden sumar en Excel).

   Uso:
     var blob = TrotaXLSX.crear([
       { nombre: 'Hoja1', anchos: [12, 30], filas: [
         [ { v: 'Título', estilo: TrotaXLSX.E.TITULO } ],
         [],
         [ { v: 'Texto', estilo: TrotaXLSX.E.CELDA }, { v: 1.5, tipo: 'n', estilo: TrotaXLSX.E.CELDA } ]
       ]}
     ]);

   Estilos disponibles (índices de styles.xml):
     NORMAL 0 · TITULO 1 (negritas 14) · ENCABEZADO 2 (blanco sobre rojo,
     con borde) · CELDA 3 (con borde) · SUB 4 (negritas 11)
*/
(function(){
  'use strict';

  var E = { NORMAL: 0, TITULO: 1, ENCABEZADO: 2, CELDA: 3, SUB: 4 };

  // ---------- zip sin compresión ----------
  var CRC_TABLA = (function(){
    var t = [], c, n, k;
    for(n = 0; n < 256; n++){
      c = n;
      for(k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes){
    var c = 0xFFFFFFFF;
    for(var i = 0; i < bytes.length; i++) c = CRC_TABLA[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function u16(n){ return [n & 255, (n >>> 8) & 255]; }
  function u32(n){ return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }

  function zip(archivos){ // [{ruta, texto}] → Blob
    var enc = new TextEncoder();
    var partes = [], central = [], offset = 0;
    archivos.forEach(function(a){
      var nombre = enc.encode(a.ruta);
      var datos = enc.encode(a.texto);
      var crc = crc32(datos);
      var local = [].concat(
        u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(datos.length), u32(datos.length), u16(nombre.length), u16(0)
      );
      partes.push(new Uint8Array(local), nombre, datos);
      central.push({ nombre: nombre, crc: crc, tam: datos.length, offset: offset });
      offset += local.length + nombre.length + datos.length;
    });
    var dirInicio = offset, dirTam = 0;
    central.forEach(function(c){
      var reg = [].concat(
        u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(c.crc), u32(c.tam), u32(c.tam), u16(c.nombre.length), u16(0), u16(0), u16(0), u16(0),
        u32(0), u32(c.offset)
      );
      partes.push(new Uint8Array(reg), c.nombre);
      dirTam += reg.length + c.nombre.length;
    });
    partes.push(new Uint8Array([].concat(
      u32(0x06054b50), u16(0), u16(0), u16(archivos.length), u16(archivos.length),
      u32(dirTam), u32(dirInicio), u16(0)
    )));
    return new Blob(partes, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  // ---------- XML de la hoja ----------
  function escXML(s){
    return String(s == null ? '' : s).replace(/[&<>"]/g, function(ch){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch];
    });
  }

  function colLetra(i){ // 0 → A, 26 → AA…
    var s = '';
    i++;
    while(i > 0){
      var r = (i - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      i = Math.floor((i - 1) / 26);
    }
    return s;
  }

  function hojaXML(hoja){
    var xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
    if(hoja.anchos && hoja.anchos.length){
      xml += '<cols>';
      hoja.anchos.forEach(function(w, i){
        xml += '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
      });
      xml += '</cols>';
    }
    xml += '<sheetData>';
    (hoja.filas || []).forEach(function(fila, rIdx){
      xml += '<row r="' + (rIdx + 1) + '">';
      (fila || []).forEach(function(c, cIdx){
        if(c == null) return;
        var ref = colLetra(cIdx) + (rIdx + 1);
        var estilo = c.estilo ? ' s="' + c.estilo + '"' : '';
        if(c.tipo === 'n'){
          xml += '<c r="' + ref + '"' + estilo + '><v>' + c.v + '</v></c>';
        }else{
          xml += '<c r="' + ref + '"' + estilo + ' t="inlineStr"><is><t xml:space="preserve">' + escXML(c.v) + '</t></is></c>';
        }
      });
      xml += '</row>';
    });
    xml += '</sheetData></worksheet>';
    return xml;
  }

  var ESTILOS =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<fonts count="4">'
    + '<font><sz val="11"/><name val="Calibri"/></font>'
    + '<font><b/><sz val="14"/><name val="Calibri"/></font>'
    + '<font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>'
    + '<font><b/><sz val="11"/><name val="Calibri"/></font>'
    + '</fonts>'
    + '<fills count="3">'
    + '<fill><patternFill patternType="none"/></fill>'
    + '<fill><patternFill patternType="gray125"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFCA2F2F"/><bgColor indexed="64"/></patternFill></fill>'
    + '</fills>'
    + '<borders count="2">'
    + '<border><left/><right/><top/><bottom/><diagonal/></border>'
    + '<border><left style="thin"><color rgb="FFCCCCCC"/></left><right style="thin"><color rgb="FFCCCCCC"/></right>'
    + '<top style="thin"><color rgb="FFCCCCCC"/></top><bottom style="thin"><color rgb="FFCCCCCC"/></bottom><diagonal/></border>'
    + '</borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="5">'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
    + '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>'
    + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
    + '</cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    + '</styleSheet>';

  function crear(hojas){
    var tipos = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
    hojas.forEach(function(_, i){
      tipos += '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
    });
    tipos += '</Types>';

    var relsRaiz = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>';

    var libro = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>';
    hojas.forEach(function(h, i){
      libro += '<sheet name="' + escXML(h.nombre || ('Hoja' + (i + 1))) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
    });
    libro += '</sheets></workbook>';

    var relsLibro = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
    hojas.forEach(function(_, i){
      relsLibro += '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
    });
    relsLibro += '<Relationship Id="rId' + (hojas.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + '</Relationships>';

    var archivos = [
      { ruta: '[Content_Types].xml', texto: tipos },
      { ruta: '_rels/.rels', texto: relsRaiz },
      { ruta: 'xl/workbook.xml', texto: libro },
      { ruta: 'xl/_rels/workbook.xml.rels', texto: relsLibro },
      { ruta: 'xl/styles.xml', texto: ESTILOS }
    ];
    hojas.forEach(function(h, i){
      archivos.push({ ruta: 'xl/worksheets/sheet' + (i + 1) + '.xml', texto: hojaXML(h) });
    });
    return zip(archivos);
  }

  window.TrotaXLSX = { crear: crear, E: E };
})();

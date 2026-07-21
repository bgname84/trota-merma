(function(){
  'use strict';

  var CLAVE = 'trota-merma-v1';
  var TURNOS = ['Mañana','Tarde'];
  var MOTIVOS = ['Caducado','Se echó a perder','Error de preparación','Se quemó','Se cayó / se tiró','Devolución de cliente','Cortesía / degustación','Otro'];
  var MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  var MESES_CORTO = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];

  // ---------- Modo: online (Supabase, con contraseña) o local (este navegador) ----------
  // Abrir con  index.html?local  fuerza el modo local aunque haya configuración.
  var CFG = window.TROTA_CONFIG || {};
  var modoOnline = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY) && !/[?&]local\b/.test(location.search);
  var sb = null;      // cliente supabase
  var sesion = null;  // sesión activa

  // Sesión guardada bajo una llave propia: la app de Caja vive en el mismo
  // dominio (bgname84.github.io) y con la llave por defecto compartirían
  // sesión; cada app debe iniciar y cerrar la suya sin tocar a la otra.
  var LLAVE_SESION = 'sb-trota-merma-auth';

  // los usuarios cortos (sin @) se convierten en usuario@trota.mx
  var DOMINIO_USUARIOS = 'trota.mx';
  function normalizarUsuario(v){
    v = String(v == null ? '' : v).trim().toLowerCase();
    if(v && v.indexOf('@') === -1) v += '@' + DOMINIO_USUARIOS;
    return v;
  }
  function nombreCorto(email){
    return email.slice(-(DOMINIO_USUARIOS.length + 1)) === '@' + DOMINIO_USUARIOS
      ? email.slice(0, email.length - DOMINIO_USUARIOS.length - 1)
      : email;
  }

  // ---------- Estado ----------
  var datos = { merma: [] };
  var hoy = fechaLocalISO(new Date());
  var vista = { y: +hoy.slice(0,4), m: +hoy.slice(5,7) }; // mes visible
  var editandoId = null;

  var $ = function(id){ return document.getElementById(id); };

  // ---------- Validación y saneo ----------
  function esRegValido(m){
    return m && typeof m === 'object'
      && /^\d{4}-\d{2}-\d{2}$/.test(m.fecha || '')
      && typeof m.producto === 'string' && m.producto.trim() !== ''
      && typeof m.cantidad === 'number' && isFinite(m.cantidad) && m.cantidad > 0;
  }

  // Repara ids faltantes/duplicados y turnos/motivos fuera de catálogo (respaldos editados a mano)
  function sanear(lista){
    var vistos = {};
    return lista.filter(esRegValido).map(function(m){
      var mm = {
        id: m.id, fecha: m.fecha,
        turno: String(m.turno == null ? '' : m.turno),
        producto: String(m.producto).trim().slice(0,60),
        cantidad: redondear(m.cantidad),
        motivo: String(m.motivo == null ? '' : m.motivo)
      };
      if(typeof mm.id !== 'string' || !mm.id || vistos[mm.id]) mm.id = nuevoId();
      vistos[mm.id] = 1;
      if(TURNOS.indexOf(mm.turno) === -1) mm.turno = TURNOS[0];
      if(MOTIVOS.indexOf(mm.motivo) === -1) mm.motivo = 'Otro';
      return mm;
    });
  }

  function nuevoId(){
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : 'id-' + Date.now() + '-' + Math.floor(Math.random()*1e9);
  }

  // ---------- Almacenamiento local ----------
  function cargarLocal(){
    var crudo = null;
    try{
      crudo = localStorage.getItem(CLAVE);
      if(crudo){
        var d = JSON.parse(crudo);
        if(d && typeof d === 'object' && Array.isArray(d.merma)){
          return { merma: sanear(d.merma) };
        }
      }
    }catch(e){
      // conservar copia de los datos corruptos antes de arrancar limpio
      try{ if(crudo) localStorage.setItem(CLAVE + '-corrupto', crudo); }catch(_e){}
      alert('Los datos guardados en este navegador estaban dañados y no se pudieron leer.\nSe guardó una copia interna; si tienes un respaldo (.json), restáuralo con «Restaurar respaldo».');
    }
    return { merma: [] };
  }

  function guardarLocal(){
    try{
      localStorage.setItem(CLAVE, JSON.stringify(datos));
    }catch(e){
      alert('No se pudo guardar en este navegador. Exporta un respaldo para no perder los datos.');
    }
  }

  // ---------- Almacenamiento online (Supabase) ----------
  function errorLegible(err){
    var m = (err && (err.message || err.error_description)) || '';
    if(/relation .* does not exist|Could not find the table|Could not find the function|PGRST205|PGRST202/i.test(m)){
      return 'La base de datos no está configurada todavía: corre setup.sql (completo y actualizado) en el SQL Editor de Supabase.';
    }
    if(/JWT|token|expired|401|refresh/i.test(m)) return 'Tu sesión caducó. Recarga la página y vuelve a entrar.';
    if(/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión. Revisa tu internet e intenta de nuevo.';
    return m || 'Error desconocido.';
  }

  // cuántas operaciones de escritura están en vuelo (para que refrescar() no se cruce)
  var opsEnVuelo = 0;
  function conOp(promesa){
    opsEnVuelo++;
    return promesa.then(
      function(v){ opsEnVuelo--; return v; },
      function(e){ opsEnVuelo--; throw e; }
    );
  }

  function cargarRemoto(){
    return sb.from('trota_merma').select('id,fecha,turno,producto,cantidad,motivo')
      .order('fecha',{ascending:true}).order('creado',{ascending:true}).order('id',{ascending:true})
      .then(function(res){
        if(res.error) throw res.error;
        datos = {
          merma: sanear((res.data || []).map(function(r){
            return { id: r.id, fecha: r.fecha, turno: r.turno || '', producto: r.producto, cantidad: Number(r.cantidad), motivo: r.motivo || '' };
          }))
        };
      });
  }

  // ---------- Operaciones (funcionan en ambos modos; devuelven Promise<bool>) ----------
  function opAgregar(reg){
    if(!modoOnline){
      reg.id = nuevoId();
      datos.merma.push(reg);
      guardarLocal();
      return Promise.resolve(true);
    }
    // id generado en el cliente: si la red falla DESPUÉS de guardar y el
    // usuario reintenta, el duplicado choca (23505) y se trata como éxito
    var fila = { fecha: reg.fecha, turno: reg.turno, producto: reg.producto, cantidad: reg.cantidad, motivo: reg.motivo };
    if(window.crypto && crypto.randomUUID) fila.id = reg.id || (reg.id = crypto.randomUUID());
    return conOp(sb.from('trota_merma')
      .insert(fila)
      .select().single()
      .then(function(res){
        if(res.error){
          if(res.error.code === '23505') return true; // ya estaba guardado de un intento anterior
          throw res.error;
        }
        reg.id = res.data.id;
        return true;
      })
      .then(function(ok){
        if(ok && !datos.merma.some(function(x){ return x.id === reg.id; })) datos.merma.push(reg);
        return ok;
      })
      .catch(function(err){ alert('No se pudo guardar la merma.\n' + errorLegible(err)); return false; }));
  }

  function opActualizar(id, cambios){
    var aplicar = function(){
      var reg = datos.merma.find(function(x){ return x.id === id; });
      if(reg){ reg.fecha = cambios.fecha; reg.turno = cambios.turno; reg.producto = cambios.producto; reg.cantidad = cambios.cantidad; reg.motivo = cambios.motivo; }
    };
    if(!modoOnline){ aplicar(); guardarLocal(); return Promise.resolve(true); }
    return conOp(sb.from('trota_merma')
      .update({ fecha: cambios.fecha, turno: cambios.turno, producto: cambios.producto, cantidad: cambios.cantidad, motivo: cambios.motivo })
      .eq('id', id)
      .select()
      .then(function(res){
        if(res.error) throw res.error;
        if(!res.data || !res.data.length){
          // otro compañero lo borró: avisar y resincronizar
          alert('Este registro ya no existe (lo eliminaron desde otro dispositivo).');
          return cargarRemoto().then(function(){ cerrarForm(); pintar(); return false; });
        }
        aplicar();
        return true;
      })
      .catch(function(err){ alert('No se pudo guardar el cambio.\n' + errorLegible(err)); return false; }));
  }

  function opBorrar(id){
    var aplicar = function(){ datos.merma = datos.merma.filter(function(x){ return x.id !== id; }); };
    if(!modoOnline){ aplicar(); guardarLocal(); return Promise.resolve(true); }
    return conOp(sb.from('trota_merma').delete().eq('id', id)
      .then(function(res){
        if(res.error) throw res.error;
        aplicar();
        return true;
      })
      .catch(function(err){ alert('No se pudo eliminar.\n' + errorLegible(err)); return false; }));
  }

  // Reemplaza TODO (restaurar respaldo) — en una sola transacción del
  // lado del servidor (función trota_merma_reemplazar de setup.sql): o
  // entra todo el respaldo o no cambia nada.
  function opReemplazarTodo(nuevos){
    if(!modoOnline){
      datos = nuevos; guardarLocal();
      return Promise.resolve(true);
    }
    return conOp(sb.rpc('trota_merma_reemplazar', {
      regs: nuevos.merma.map(function(m){
        return { fecha: m.fecha, turno: m.turno, producto: m.producto, cantidad: m.cantidad, motivo: m.motivo };
      })
    })
      .then(function(res){
        if(res.error) throw res.error;
        return cargarRemoto().then(function(){ return true; });
      })
      .catch(function(err){ alert('No se pudo restaurar el respaldo. No se cambió nada; intenta de nuevo.\n' + errorLegible(err)); return false; }));
  }

  // ---------- Fechas (strings YYYY-MM-DD; sin objetos Date para evitar líos de zona horaria) ----------
  function fechaLocalISO(d){
    return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  }
  function claveMes(y,m){ return y + '-' + String(m).padStart(2,'0'); }
  function tituloMes(y,m){ return MESES[m-1] + ' ' + y; }
  function fechaCorta(iso){
    var p = iso.split('-');
    return { dia: p[2], mes: MESES_CORTO[+p[1]-1] };
  }

  // ---------- Cálculos ----------
  function redondear(n){ return Math.round(n * 100) / 100 + 0; } // "+ 0" normaliza el -0
  // cantidades: enteras sin decimales, fracciones con dos (p. ej. 0.5)
  function fmtCant(n){ return n % 1 === 0 ? String(n) : n.toFixed(2); }

  function resumenMes(y,m){
    var k = claveMes(y,m);
    var regs = datos.merma
      .filter(function(r){ return r.fecha.slice(0,7) === k; })
      .sort(function(a,b){ return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0; });
    // agrupar por producto sin distinguir mayúsculas ("croissant" y "Croissant" son lo mismo)
    var porProducto = {}, porMotivo = {};
    regs.forEach(function(r){
      var kp = r.producto.toLowerCase();
      if(!porProducto[kp]) porProducto[kp] = { nombre: r.producto, cantidad: 0, veces: 0 };
      porProducto[kp].nombre = r.producto;
      porProducto[kp].cantidad = redondear(porProducto[kp].cantidad + r.cantidad);
      porProducto[kp].veces++;
      if(!porMotivo[r.motivo]) porMotivo[r.motivo] = { nombre: r.motivo, cantidad: 0, veces: 0 };
      porMotivo[r.motivo].cantidad = redondear(porMotivo[r.motivo].cantidad + r.cantidad);
      porMotivo[r.motivo].veces++;
    });
    function aLista(obj, medida){
      return Object.keys(obj).map(function(x){ return obj[x]; })
        .sort(function(a,b){ return b[medida] - a[medida]; });
    }
    return { regs: regs, productos: aLista(porProducto,'cantidad'), motivos: aLista(porMotivo,'veces') };
  }

  // ---------- Render ----------
  function pintarBarras(cont, lista, medida){
    cont.innerHTML = '';
    var top = lista.slice(0, 8);
    var max = top.length ? top[0][medida] : 1; // la lista ya viene ordenada por la medida
    top.forEach(function(item){
      var fila = document.createElement('div');
      fila.className = 'barra-fila';
      var info = document.createElement('div');
      info.className = 'barra-info';
      var nombre = document.createElement('span');
      nombre.className = 'barra-nombre';
      nombre.textContent = item.nombre;
      nombre.title = item.nombre;
      var dato = document.createElement('span');
      dato.className = 'barra-dato';
      dato.textContent = fmtCant(item.cantidad) + ' · ' + item.veces + (item.veces === 1 ? ' vez' : ' veces');
      info.appendChild(nombre);
      info.appendChild(dato);
      var pista = document.createElement('div');
      pista.className = 'barra-pista';
      var relleno = document.createElement('div');
      relleno.className = 'barra-relleno';
      relleno.style.width = Math.max(4, item[medida] / max * 100) + '%';
      pista.appendChild(relleno);
      fila.appendChild(info);
      fila.appendChild(pista);
      cont.appendChild(fila);
    });
    if(lista.length > top.length){
      var mas = document.createElement('div');
      mas.className = 'barra-mas';
      mas.textContent = '… y ' + (lista.length - top.length) + ' más (el detalle completo va en el CSV).';
      cont.appendChild(mas);
    }
  }

  // sugerencias del campo Producto: lo ya capturado, lo más frecuente primero
  function llenarProductos(){
    var frec = {};
    datos.merma.forEach(function(r){
      var k = r.producto.toLowerCase();
      if(!frec[k]) frec[k] = { nombre: r.producto, veces: 0 };
      frec[k].nombre = r.producto;
      frec[k].veces++;
    });
    var dl = $('dlProductos');
    dl.innerHTML = '';
    Object.keys(frec).map(function(k){ return frec[k]; })
      .sort(function(a,b){ return b.veces - a.veces; })
      .forEach(function(p){
        var o = document.createElement('option');
        o.value = p.nombre;
        dl.appendChild(o);
      });
  }

  function pintar(){
    var r = resumenMes(vista.y, vista.m);
    $('mesTitulo').textContent = tituloMes(vista.y, vista.m);

    $('mermaRegs').textContent = String(r.regs.length);
    var topProd = $('mermaTopProd');
    topProd.textContent = r.productos.length ? r.productos[0].nombre : '—';
    if(r.productos.length){
      var subP = document.createElement('span');
      subP.className = 'val-sub';
      subP.textContent = fmtCant(r.productos[0].cantidad) + ' en el mes';
      topProd.appendChild(subP);
    }
    var topMot = $('mermaTopMot');
    topMot.textContent = r.motivos.length ? r.motivos[0].nombre : '—';
    if(r.motivos.length){
      var subM = document.createElement('span');
      subM.className = 'val-sub';
      subM.textContent = r.motivos[0].veces + (r.motivos[0].veces === 1 ? ' registro' : ' registros');
      topMot.appendChild(subM);
    }

    $('mermaTop').hidden = !r.regs.length;
    if(r.regs.length){
      $('mermaTopMes').textContent = tituloMes(vista.y, vista.m);
      pintarBarras($('topProductos'), r.productos, 'cantidad');
      pintarBarras($('topMotivos'), r.motivos, 'veces');
    }

    llenarProductos();

    var cont = $('listaMerma');
    cont.innerHTML = '';
    if(!r.regs.length){
      var v = document.createElement('div');
      v.className = 'vacio';
      v.textContent = 'Sin merma registrada en ' + tituloMes(vista.y, vista.m) + '. Cuando algo se tire o se eche a perder, regístralo arriba.';
      cont.appendChild(v);
      return;
    }
    // en pantalla lo más reciente va arriba (el CSV y el reporte impreso siguen en orden cronológico)
    r.regs.slice().reverse().forEach(function(reg){
      var fila = document.createElement('div');
      fila.className = 'mov egreso';
      fila.setAttribute('role','button');
      fila.tabIndex = 0;
      fila.title = 'Editar registro';

      var f = fechaCorta(reg.fecha);
      var fecha = document.createElement('div');
      fecha.className = 'fecha';
      var diaB = document.createElement('b'); diaB.textContent = f.dia;
      fecha.appendChild(diaB);
      fecha.appendChild(document.createTextNode(f.mes));

      var det = document.createElement('div');
      det.className = 'detalle';
      var cat = document.createElement('span');
      cat.className = 'cat'; cat.textContent = reg.motivo;
      det.appendChild(cat);
      var turno = document.createElement('span');
      turno.className = 'turno'; turno.textContent = reg.turno;
      det.appendChild(turno);
      var prod = document.createElement('div');
      prod.className = 'concepto'; prod.textContent = reg.producto;
      det.appendChild(prod);

      var cant = document.createElement('div');
      cant.className = 'monto';
      cant.textContent = '−' + fmtCant(reg.cantidad);

      var editIco = document.createElement('span');
      editIco.className = 'editicono';
      editIco.setAttribute('aria-hidden','true');
      editIco.textContent = '✎';

      var borrar = document.createElement('button');
      borrar.className = 'borrar';
      borrar.setAttribute('aria-label','Eliminar registro de merma');
      borrar.textContent = '✕';
      borrar.addEventListener('click', function(ev){
        ev.stopPropagation();
        var desc = reg.producto + ' — ' + fmtCant(reg.cantidad) + ' (' + reg.motivo + ')';
        if(confirm('¿Eliminar este registro de merma?\n' + desc)){
          opBorrar(reg.id).then(function(ok){
            if(!ok) return;
            if(editandoId === reg.id) cerrarForm();
            pintar();
          });
        }
      });

      fila.appendChild(fecha);
      fila.appendChild(det);
      fila.appendChild(cant);
      fila.appendChild(editIco);
      fila.appendChild(borrar);
      fila.addEventListener('click', function(){ abrirForm(reg); });
      fila.addEventListener('keydown', function(ev){
        if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); abrirForm(reg); }
      });
      cont.appendChild(fila);
    });
  }

  // ---------- Formulario ----------
  function llenarTurnos(){
    var sel = $('inpMermaTurno');
    sel.innerHTML = '';
    TURNOS.forEach(function(t){
      var o = document.createElement('option');
      o.value = t; o.textContent = t;
      sel.appendChild(o);
    });
  }

  function llenarMotivos(seleccion){
    var sel = $('inpMermaMotivo');
    sel.innerHTML = '';
    if(!seleccion){
      var ph = document.createElement('option');
      ph.value = ''; ph.textContent = 'Elige motivo…';
      ph.disabled = true; ph.selected = true;
      sel.appendChild(ph);
    }
    MOTIVOS.forEach(function(m){
      var o = document.createElement('option');
      o.value = m; o.textContent = m;
      sel.appendChild(o);
    });
    if(seleccion && MOTIVOS.indexOf(seleccion) !== -1) sel.value = seleccion;
  }

  function abrirForm(reg){
    editandoId = reg ? reg.id : null;
    $('mermaFormTitulo').textContent = reg ? 'Editar merma' : 'Registrar merma';
    $('btnGuardarMerma').textContent = reg ? 'Guardar cambios' : 'Guardar';
    llenarMotivos(reg && reg.motivo);
    $('inpMermaFecha').value = reg ? reg.fecha : fechaSugerida();
    // turno sugerido según la hora (antes de las 2 pm = primer turno)
    $('inpMermaTurno').value = reg ? reg.turno : TURNOS[new Date().getHours() < 14 ? 0 : TURNOS.length - 1];
    $('inpMermaProducto').value = reg ? reg.producto : '';
    $('inpMermaCantidad').value = reg ? reg.cantidad : '';
    $('formPanelMerma').classList.add('abierto');
    $('formPanelMerma').classList.toggle('editando', !!reg);
    // al editar no robamos el foco (en el celular saltaría el teclado)
    if(!reg) $('inpMermaProducto').focus();
  }

  // si estás viendo el mes actual sugiere hoy; si no, el día 1 del mes visible
  function fechaSugerida(){
    var hoyISO = fechaLocalISO(new Date());
    if(hoyISO.slice(0,7) === claveMes(vista.y, vista.m)) return hoyISO;
    return claveMes(vista.y, vista.m) + '-01';
  }

  function cerrarForm(){
    editandoId = null;
    $('formPanelMerma').classList.remove('abierto','editando');
    $('formMerma').reset();
  }

  $('btnNuevaMerma').addEventListener('click', function(){ abrirForm(); });
  $('btnCancelarMerma').addEventListener('click', cerrarForm);

  $('formMerma').addEventListener('submit', function(ev){
    ev.preventDefault();
    var fecha = $('inpMermaFecha').value;
    var turno = $('inpMermaTurno').value;
    var producto = $('inpMermaProducto').value.trim();
    var cantidad = redondear(parseFloat($('inpMermaCantidad').value));
    var motivo = $('inpMermaMotivo').value;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(fecha)){ alert('Elige una fecha válida.'); return; }
    if(TURNOS.indexOf(turno) === -1){ alert('Elige el turno.'); return; }
    if(!producto){ alert('Escribe qué producto se mermó.'); return; }
    if(!(cantidad > 0)){ alert('La cantidad debe ser mayor a cero.'); return; }
    if(MOTIVOS.indexOf(motivo) === -1){ alert('Elige el motivo.'); return; }

    var listo;
    if(editandoId){
      listo = opActualizar(editandoId, { fecha: fecha, turno: turno, producto: producto, cantidad: cantidad, motivo: motivo });
    }else{
      listo = opAgregar({ fecha: fecha, turno: turno, producto: producto, cantidad: cantidad, motivo: motivo });
    }
    var btn = $('btnGuardarMerma');
    btn.disabled = true;
    listo.then(function(ok){
      btn.disabled = false;
      if(!ok) return; // el error ya se mostró; no cerramos el formulario para no perder lo tecleado
      // si el registro quedó en otro mes, brinca a ese mes para que se vea
      vista = { y: +fecha.slice(0,4), m: +fecha.slice(5,7) };
      cerrarForm();
      pintar();
    });
  });

  // ---------- Navegación de mes ----------
  $('mesAnt').addEventListener('click', function(){
    vista.m--; if(vista.m < 1){ vista.m = 12; vista.y--; }
    cerrarForm(); pintar();
  });
  $('mesSig').addEventListener('click', function(){
    vista.m++; if(vista.m > 12){ vista.m = 1; vista.y++; }
    cerrarForm(); pintar();
  });

  // ---------- Reporte CSV ----------
  function csvCampo(v){
    v = String(v == null ? '' : v);
    if(/^[=+\-@]/.test(v)) v = "'" + v; // que Excel no lo interprete como fórmula
    if(/[",\n\r]/.test(v)) v = '"' + v.replace(/"/g,'""') + '"';
    return v;
  }

  function generarCSV(){
    var r = resumenMes(vista.y, vista.m);
    var t = tituloMes(vista.y, vista.m);
    var L = [];
    L.push(['TROTA · Run & café — Reporte mensual de merma', t]);
    L.push(['Generado', fechaLocalISO(new Date())]);
    L.push([]);
    L.push(['POR PRODUCTO']);
    L.push(['Producto','Cantidad','Registros']);
    r.productos.forEach(function(p){ L.push([p.nombre, fmtCant(p.cantidad), p.veces]); });
    L.push([]);
    L.push(['POR MOTIVO']);
    L.push(['Motivo','Cantidad','Registros']);
    r.motivos.forEach(function(m){ L.push([m.nombre, fmtCant(m.cantidad), m.veces]); });
    L.push([]);
    L.push(['REGISTROS']);
    L.push(['Fecha','Turno','Producto','Cantidad','Motivo']);
    r.regs.forEach(function(reg){
      L.push([reg.fecha, reg.turno, reg.producto, fmtCant(reg.cantidad), reg.motivo]);
    });
    return L.map(function(fila){ return fila.map(csvCampo).join(','); }).join('\r\n');
  }

  function descargar(nombre, contenido, tipoMime){
    var blob = new Blob([contenido], {type: tipoMime});
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  $('btnMermaCSV').addEventListener('click', function(){
    var csv = '﻿' + generarCSV(); // BOM para que Excel lea acentos
    descargar('Trota-Merma-' + claveMes(vista.y, vista.m) + '.csv', csv, 'text/csv;charset=utf-8');
  });

  // ---------- Reporte imprimible ----------
  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];
    });
  }

  function generarReporteHTML(){
    var r = resumenMes(vista.y, vista.m);
    var t = tituloMes(vista.y, vista.m);
    var logo = document.querySelector('header img.logo').src;
    var h = '';
    h += '<div class="rep-head">';
    h += '<div><h1>Reporte mensual de merma — ' + esc(t) + '</h1>';
    h += '<div class="sub">Trota · Run &amp; café · Mérida 81, Roma Norte, CDMX · Generado el ' + esc(fechaLocalISO(new Date())) + '</div></div>';
    h += '<div class="rep-marca"><img src="' + logo + '" alt="Trota"></div>';
    h += '</div>';

    h += '<h2>Por producto</h2>';
    if(r.productos.length){
      h += '<table><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Registros</th></tr></thead><tbody>';
      r.productos.forEach(function(p){
        h += '<tr><td>' + esc(p.nombre) + '</td><td class="num">' + fmtCant(p.cantidad) + '</td><td class="num">' + p.veces + '</td></tr>';
      });
      h += '</tbody></table>';
    }else{
      h += '<p class="sub">Sin merma registrada este mes.</p>';
    }

    if(r.motivos.length){
      h += '<h2>Por motivo</h2>';
      h += '<table><thead><tr><th>Motivo</th><th class="num">Cantidad</th><th class="num">Registros</th></tr></thead><tbody>';
      r.motivos.forEach(function(m){
        h += '<tr><td>' + esc(m.nombre) + '</td><td class="num">' + fmtCant(m.cantidad) + '</td><td class="num">' + m.veces + '</td></tr>';
      });
      h += '</tbody></table>';
    }

    h += '<h2>Registros (' + r.regs.length + ')</h2>';
    if(r.regs.length){
      h += '<table><thead><tr><th>Fecha</th><th>Turno</th><th>Producto</th><th class="num">Cantidad</th><th>Motivo</th></tr></thead><tbody>';
      r.regs.forEach(function(reg){
        h += '<tr><td>' + esc(reg.fecha) + '</td><td>' + esc(reg.turno) + '</td><td>' + esc(reg.producto) + '</td>';
        h += '<td class="num">' + fmtCant(reg.cantidad) + '</td><td>' + esc(reg.motivo) + '</td></tr>';
      });
      h += '</tbody></table>';
    }
    return h;
  }

  // el reporte se regenera SIEMPRE al imprimir (también con Cmd+P o Compartir→Imprimir)
  window.addEventListener('beforeprint', function(){ $('reporte').innerHTML = generarReporteHTML(); });
  window.addEventListener('afterprint', function(){ $('reporte').innerHTML = ''; });
  $('btnMermaImprimir').addEventListener('click', function(){
    $('reporte').innerHTML = generarReporteHTML(); // respaldo para navegadores sin beforeprint
    window.print();
  });

  // ---------- Respaldo / restauración ----------
  $('btnRespaldo').addEventListener('click', function(){
    descargar('Trota-Merma-respaldo-' + fechaLocalISO(new Date()) + '.json', JSON.stringify(datos, null, 2), 'application/json');
  });

  $('btnRestaurar').addEventListener('click', function(){ $('inpRestaurar').click(); });
  $('inpRestaurar').addEventListener('change', function(){
    var f = this.files && this.files[0];
    this.value = '';
    if(!f) return;
    var lector = new FileReader();
    lector.onerror = function(){ alert('No se pudo leer el archivo. Inténtalo de nuevo.'); };
    lector.onload = function(){
      try{
        var d = JSON.parse(lector.result);
        if(!d || !Array.isArray(d.merma)) throw new Error('formato');
        var validos = sanear(d.merma);
        var aviso = '¿Restaurar este respaldo? Se reemplazarán TODOS los registros actuales'
          + (modoOnline ? ' (de todos los meses y para todos los usuarios)' : '')
          + ' con ' + validos.length + ' registros de merma.';
        if(d.merma.length !== validos.length){
          aviso += '\nOjo: ' + (d.merma.length - validos.length) + ' registros del archivo estaban incompletos y se omitirán.';
        }
        if(!confirm(aviso)) return;
        opReemplazarTodo({ merma: validos }).then(function(ok){
          if(!ok) return;
          cerrarForm(); pintar();
        });
      }catch(e){
        alert('El archivo no es un respaldo válido de Trota Merma.');
      }
    };
    lector.readAsText(f);
  });

  // ---------- Refresco (otra pestaña / otro dispositivo / volver a la app) ----------
  var refrescando = false;
  function refrescar(){
    if(refrescando || opsEnVuelo > 0) return;
    if($('formPanelMerma').classList.contains('abierto')) return; // no pisar lo que se está capturando
    if(modoOnline){
      if(!sesion || !sb) return;
      refrescando = true;
      cargarRemoto().then(pintar).catch(function(){}).then(function(){ refrescando = false; });
    }else{
      datos = cargarLocal();
      pintar();
    }
  }
  document.addEventListener('visibilitychange', function(){ if(!document.hidden) refrescar(); });
  window.addEventListener('pageshow', function(e){ if(e.persisted) refrescar(); });
  window.addEventListener('storage', function(e){ if(!modoOnline && e.key === CLAVE) refrescar(); });

  // ---------- Login (solo modo online) ----------
  function mostrarLogin(mensaje){
    $('login').hidden = false;
    $('loginError').textContent = mensaje || '';
    $('loginCargando').hidden = true;
    $('formLogin').hidden = false;
  }
  function loginCargando(texto){
    $('login').hidden = false;
    $('formLogin').hidden = true;
    $('loginError').textContent = '';
    $('loginCargando').textContent = texto;
    $('loginCargando').hidden = false;
  }
  function ocultarLogin(){
    $('login').hidden = true;
  }

  function alEntrar(s){
    sesion = s;
    loginCargando('Cargando la merma…');
    // 1) ¿este correo está autorizado para la merma?
    sb.from('trota_merma_usuarios').select('email').eq('email', s.user.email).maybeSingle()
      .then(function(res){
        if(res.error) throw res.error;
        if(!res.data){
          // solo se cierra la sesión de ESTA app (scope local): si la
          // cuenta sí tiene acceso a la caja, esa sesión no se toca
          sb.auth.signOut({ scope: 'local' });
          sesion = null;
          mostrarLogin('Tu cuenta (' + s.user.email + ') no tiene acceso al registro de merma. Pide que te agreguen desde «Usuarios».');
          return null;
        }
        // 2) cargar datos
        return cargarRemoto().then(function(){
          ocultarLogin();
          $('btnSalir').hidden = false;
          $('btnUsuarios').hidden = false;
          $('sepUsuarios').hidden = false;
          revisarImportacionLocal();
          pintar();
        });
      })
      .catch(function(err){
        sesion = null;
        mostrarLogin(errorLegible(err));
      });
  }

  $('formLogin').addEventListener('submit', function(ev){
    ev.preventDefault();
    var email = normalizarUsuario($('loginEmail').value);
    var pass = $('loginPass').value;
    if(!email){ mostrarLogin('Escribe tu usuario.'); return; }
    loginCargando('Entrando…');
    sb.auth.signInWithPassword({ email: email, password: pass })
      .then(function(res){
        if(res.error){
          var m = /Invalid login credentials/i.test(res.error.message || '')
            ? 'Correo o contraseña incorrectos.'
            : errorLegible(res.error);
          mostrarLogin(m);
          return;
        }
        alEntrar(res.data.session);
      })
      .catch(function(err){ mostrarLogin(errorLegible(err)); });
  });

  $('btnSalir').addEventListener('click', function(){
    if(!confirm('¿Cerrar sesión?')) return;
    var fin = function(){ location.reload(); };
    // scope local: cerrar aquí no debe tumbar la sesión de la app de Caja
    if(sb) sb.auth.signOut({ scope: 'local' }).then(fin).catch(fin); else fin();
  });

  // ---------- Importar datos capturados antes en este navegador ----------
  function revisarImportacionLocal(){
    try{
      if(localStorage.getItem(CLAVE + '-migrado')) return;
      var crudo = localStorage.getItem(CLAVE);
      if(!crudo) return;
      var d = JSON.parse(crudo);
      var locales = sanear((d && d.merma) || []);
      if(!locales.length) return;
      $('importTexto').textContent = 'Hay ' + locales.length + ' registros de merma guardados en este navegador (del modo sin contraseña). ¿Los subimos a la merma online?';
      $('importBanner').hidden = false;
      $('btnImportarSi').onclick = function(){
        $('btnImportarSi').disabled = true;
        conOp(sb.from('trota_merma').insert(locales.map(function(m){
          return { fecha: m.fecha, turno: m.turno, producto: m.producto, cantidad: m.cantidad, motivo: m.motivo };
        })))
        .then(function(res){
          if(res.error) throw res.error;
          // importado con éxito: los datos ya viven online, fuera la copia local
          // (si vuelven a capturar algo con ?local, el aviso reaparecerá)
          try{ localStorage.removeItem(CLAVE); }catch(_e){}
          $('importBanner').hidden = true;
        })
        .then(function(){
          return cargarRemoto().then(pintar).catch(function(){
            alert('Importados correctamente. No se pudo refrescar la vista: recarga la página para verlos.');
          });
        })
        .catch(function(err){
          $('btnImportarSi').disabled = false;
          alert('No se pudieron importar.\n' + errorLegible(err));
        });
      };
      $('btnImportarNo').onclick = function(){
        localStorage.setItem(CLAVE + '-migrado', '1');
        $('importBanner').hidden = true;
      };
    }catch(e){ /* datos locales ilegibles: no estorbar */ }
  }

  // ---------- Usuarios (solo modo online) ----------
  // Alta: se crea la cuenta (signUp con un cliente aparte para no tocar la
  // sesión actual) y se agrega el correo a trota_merma_usuarios (la lista
  // que da acceso a ESTA app; la de la caja es independiente). Si el correo
  // ya tenía cuenta (p. ej. por la app de Caja), solo se agrega a la lista
  // y conserva su contraseña. Baja: se quita de la lista.
  var dlgUsuarios = $('dlgUsuarios');

  function pintarUsuarios(lista){
    var cont = $('listaUsuarios');
    cont.innerHTML = '';
    lista.forEach(function(u){
      var fila = document.createElement('div');
      fila.className = 'usuario-fila';
      var nombre = document.createElement('span');
      nombre.textContent = nombreCorto(u.email);
      nombre.title = u.email;
      fila.appendChild(nombre);
      if(sesion && u.email === normalizarUsuario(sesion.user.email)){
        var tu = document.createElement('span');
        tu.className = 'usuario-tu';
        tu.textContent = 'tú';
        fila.appendChild(tu);
      }else{
        var quitar = document.createElement('button');
        quitar.className = 'usuario-quitar';
        quitar.setAttribute('aria-label','Quitar acceso a ' + u.email);
        quitar.textContent = '✕';
        quitar.addEventListener('click', function(){
          if(!confirm('¿Quitar el acceso de ' + nombreCorto(u.email) + '? Ya no podrá entrar al registro de merma.')) return;
          conOp(sb.from('trota_merma_usuarios').delete().eq('email', u.email)
            .then(function(res){
              if(res.error) throw res.error;
              return abrirUsuarios();
            })
            .catch(function(err){ $('usuariosError').textContent = 'No se pudo quitar. ' + errorLegible(err); }));
        });
        fila.appendChild(quitar);
      }
      cont.appendChild(fila);
    });
  }

  function abrirUsuarios(){
    $('usuariosError').textContent = '';
    return sb.from('trota_merma_usuarios').select('email').order('email',{ascending:true})
      .then(function(res){
        if(res.error) throw res.error;
        pintarUsuarios(res.data || []);
        if(!dlgUsuarios.open && dlgUsuarios.showModal) dlgUsuarios.showModal();
      })
      .catch(function(err){ alert('No se pudo consultar la lista de usuarios.\n' + errorLegible(err)); });
  }

  $('btnUsuarios').addEventListener('click', function(){ abrirUsuarios(); });
  $('btnUsuariosCerrar').addEventListener('click', function(){
    $('inpNuevoUsuario').value = ''; $('inpNuevaClave').value = '';
    if(dlgUsuarios.close) dlgUsuarios.close();
  });

  $('btnAgregarUsuario').addEventListener('click', function(){
    var email = normalizarUsuario($('inpNuevoUsuario').value);
    var clave = $('inpNuevaClave').value;
    var err = $('usuariosError');
    err.textContent = '';
    if(!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){ err.textContent = 'Escribe un usuario (p. ej. "marta") o un correo válido.'; return; }
    if(clave.length < 8){ err.textContent = 'La contraseña debe tener al menos 8 caracteres.'; return; }
    var btn = $('btnAgregarUsuario');
    btn.disabled = true;
    // cliente aparte: signUp iniciaría sesión como el usuario nuevo y nos sacaría
    var sbAlta = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    var avisoConfirmacion = false, avisoYaExistia = false;
    conOp(sbAlta.auth.signUp({ email: email, password: clave })
      .then(function(res){
        if(res.error){
          if(/already registered/i.test(res.error.message || '')){ avisoYaExistia = true; return null; } // la cuenta ya existía: solo dar acceso
          if(/Signups not allowed/i.test(res.error.message || '')) throw new Error('El registro está desactivado en Supabase. Actívalo en Authentication → Sign In / Providers → Email → "Allow new users to sign up".');
          throw res.error;
        }
        if(res.data && res.data.user && !res.data.session) avisoConfirmacion = true;
        return null;
      })
      .then(function(){
        return sb.from('trota_merma_usuarios').insert({ email: email });
      })
      .then(function(res){
        if(res.error && res.error.code !== '23505') throw res.error; // 23505: ya estaba en la lista
        $('inpNuevoUsuario').value = ''; $('inpNuevaClave').value = '';
        if(avisoConfirmacion){
          alert('Usuario agregado, pero Supabase le envió un correo de confirmación y no podrá entrar hasta confirmarlo.\nPara que esto no haga falta: Authentication → Sign In / Providers → Email → desactiva "Confirm email".');
        }else if(avisoYaExistia){
          alert('Esa cuenta ya existía (p. ej. de la app de Caja), así que solo se le dio acceso a la merma. Conserva su contraseña anterior (la que escribiste aquí no se usó).');
        }
        return abrirUsuarios();
      })
      .catch(function(err2){ err.textContent = 'No se pudo agregar. ' + errorLegible(err2); })
      .then(function(){ btn.disabled = false; }));
  });

  // ---------- Arranque ----------
  llenarTurnos();
  llenarMotivos();
  // el logo del login reusa el data-URI del header (para no duplicarlo)
  var loginLogo = document.querySelector('#login .login-logo');
  if(loginLogo) loginLogo.src = document.querySelector('header img.logo').src;

  if(!('TROTA_CONFIG' in window)){
    // config.js no cargó (esto no pasa por "modo local": ahí config existe con URL vacía)
    mostrarLogin('No se pudo cargar la configuración. Revisa tu internet y recarga la página.');
    $('formLogin').hidden = true;
  }else if(modoOnline){
    if(!window.supabase){
      mostrarLogin('No se pudo cargar la conexión. Revisa tu internet y recarga la página.');
      $('formLogin').hidden = true;
    }else{
      sb = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { storageKey: LLAVE_SESION } });
      // sesión cerrada o caducada mientras la app está abierta → volver al login
      sb.auth.onAuthStateChange(function(evento){
        if(evento === 'SIGNED_OUT' && sesion){
          sesion = null;
          $('btnSalir').hidden = true;
          $('btnUsuarios').hidden = true;
          $('sepUsuarios').hidden = true;
          mostrarLogin('Tu sesión terminó. Vuelve a entrar.');
        }
      });
      loginCargando('Un momento…');
      sb.auth.getSession()
        .then(function(res){
          var s = res.data && res.data.session;
          if(s) alEntrar(s); else mostrarLogin();
        })
        .catch(function(){ mostrarLogin(); });
    }
  }else{
    datos = cargarLocal();
    document.body.classList.add('modo-local');
    pintar();
  }
})();

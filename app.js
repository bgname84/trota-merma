(function(){
  'use strict';

  var CLAVE = 'trota-merma-v1';
  var CLAVE_PRUEBA = 'trota-merma-prueba-v1'; // registros de práctica (modo capacitación)
  var USUARIOS = ['Daniel','Alexander','Angelica','Fernanda'];
  var USUARIO_PRUEBA = 'Prueba';
  var TURNOS = ['Mañana','Tarde'];
  var MOTIVOS = ['Caducado','Se echó a perder','Error de preparación','Se quemó','Se cayó / se tiró','Devolución de cliente','Cortesía / degustación','Otro'];
  var MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  var MESES_CORTO = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  var DIAS = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];

  // ---------- Modo: online (Supabase, sin contraseña) o local (este navegador) ----------
  // Abrir con  index.html?local  fuerza el modo local aunque haya configuración.
  var CFG = window.TROTA_CONFIG || {};
  var modoOnline = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY) && !/[?&]local\b/.test(location.search);
  var sb = null; // cliente supabase

  // ---------- Estado ----------
  var datos = { merma: [] };
  var hoy = fechaLocalISO(new Date());
  var vista = { y: +hoy.slice(0,4), m: +hoy.slice(5,7) }; // mes visible
  var editandoId = null;
  var usuarioActual = ''; // quién captura (elegido en la hoja de selección)
  // Modo capacitación: se entra como "Prueba"; los registros van a un
  // espacio aparte SOLO de este dispositivo y no tocan el registro real.
  var modoPrueba = false;

  var $ = function(id){ return document.getElementById(id); };

  function claveActiva(){ return modoPrueba ? CLAVE_PRUEBA : CLAVE; }

  // ---------- Validación y saneo ----------
  function esRegValido(m){
    return m && typeof m === 'object'
      && /^\d{4}-\d{2}-\d{2}$/.test(m.fecha || '')
      && typeof m.producto === 'string' && m.producto.trim() !== ''
      && typeof m.cantidad === 'number' && isFinite(m.cantidad) && m.cantidad > 0;
  }

  // Repara ids faltantes/duplicados y turnos/motivos fuera de catálogo (respaldos editados a mano).
  // El usuario se conserva tal cual (puede ser alguien que ya no esté en la lista).
  function sanear(lista){
    var vistos = {};
    return lista.filter(esRegValido).map(function(m){
      var mm = {
        id: m.id, fecha: m.fecha,
        turno: String(m.turno == null ? '' : m.turno),
        producto: String(m.producto).trim().slice(0,60),
        cantidad: redondear(m.cantidad),
        motivo: String(m.motivo == null ? '' : m.motivo),
        usuario: String(m.usuario == null ? '' : m.usuario).trim().slice(0,40)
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

  // ---------- Almacenamiento local (datos reales sin internet, o práctica) ----------
  function cargarLocal(){
    var crudo = null;
    try{
      crudo = localStorage.getItem(claveActiva());
      if(crudo){
        var d = JSON.parse(crudo);
        if(d && typeof d === 'object' && Array.isArray(d.merma)){
          return { merma: sanear(d.merma) };
        }
      }
    }catch(e){
      // conservar copia de los datos corruptos antes de arrancar limpio
      try{ if(crudo) localStorage.setItem(claveActiva() + '-corrupto', crudo); }catch(_e){}
      alert('Los datos guardados en este navegador estaban dañados y no se pudieron leer.\nSe guardó una copia interna; si tienes un respaldo (.json), restáuralo con «Restaurar respaldo».');
    }
    return { merma: [] };
  }

  function guardarLocal(){
    try{
      localStorage.setItem(claveActiva(), JSON.stringify(datos));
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
    return sb.from('trota_merma').select('id,fecha,turno,producto,cantidad,motivo,usuario')
      .order('fecha',{ascending:true}).order('creado',{ascending:true}).order('id',{ascending:true})
      .then(function(res){
        if(res.error) throw res.error;
        datos = {
          merma: sanear((res.data || []).map(function(r){
            return { id: r.id, fecha: r.fecha, turno: r.turno || '', producto: r.producto, cantidad: Number(r.cantidad), motivo: r.motivo || '', usuario: r.usuario || '' };
          }))
        };
      });
  }

  // ---------- Operaciones (devuelven Promise<bool>) ----------
  // En modo práctica u offline se guarda en este navegador; online, en Supabase.
  function esLocal(){ return !modoOnline || modoPrueba; }

  function opAgregar(reg){
    if(esLocal()){
      reg.id = nuevoId();
      datos.merma.push(reg);
      guardarLocal();
      return Promise.resolve(true);
    }
    // id generado en el cliente: si la red falla DESPUÉS de guardar y el
    // usuario reintenta, el duplicado choca (23505) y se trata como éxito
    var fila = { fecha: reg.fecha, turno: reg.turno, producto: reg.producto, cantidad: reg.cantidad, motivo: reg.motivo, usuario: reg.usuario };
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

  // al editar NO se cambia el usuario: el registro queda firmado por quien lo capturó
  function opActualizar(id, cambios){
    var aplicar = function(){
      var reg = datos.merma.find(function(x){ return x.id === id; });
      if(reg){ reg.fecha = cambios.fecha; reg.turno = cambios.turno; reg.producto = cambios.producto; reg.cantidad = cambios.cantidad; reg.motivo = cambios.motivo; }
    };
    if(esLocal()){ aplicar(); guardarLocal(); return Promise.resolve(true); }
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
    if(esLocal()){ aplicar(); guardarLocal(); return Promise.resolve(true); }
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
    if(esLocal()){
      datos = nuevos; guardarLocal();
      return Promise.resolve(true);
    }
    return conOp(sb.rpc('trota_merma_reemplazar', {
      regs: nuevos.merma.map(function(m){
        return { fecha: m.fecha, turno: m.turno, producto: m.producto, cantidad: m.cantidad, motivo: m.motivo, usuario: m.usuario };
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

  // agrupa registros por una etiqueta (producto, motivo, turno, usuario, día…)
  function agrupar(regs, clave){
    var acc = {};
    regs.forEach(function(r){
      var k = clave(r) || '—';
      if(!acc[k]) acc[k] = { nombre: k, cantidad: 0, veces: 0 };
      acc[k].cantidad = redondear(acc[k].cantidad + r.cantidad);
      acc[k].veces++;
    });
    return Object.keys(acc).map(function(k){ return acc[k]; });
  }

  function resumenMes(y,m){
    var k = claveMes(y,m);
    var regs = datos.merma
      .filter(function(r){ return r.fecha.slice(0,7) === k; })
      .sort(function(a,b){ return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0; });
    // agrupar por producto sin distinguir mayúsculas ("croissant" y "Croissant" son lo mismo)
    var porProducto = {};
    regs.forEach(function(r){
      var kp = r.producto.toLowerCase();
      if(!porProducto[kp]) porProducto[kp] = { nombre: r.producto, cantidad: 0, veces: 0 };
      porProducto[kp].nombre = r.producto;
      porProducto[kp].cantidad = redondear(porProducto[kp].cantidad + r.cantidad);
      porProducto[kp].veces++;
    });
    var productos = Object.keys(porProducto).map(function(x){ return porProducto[x]; })
      .sort(function(a,b){ return b.cantidad - a.cantidad; });
    var motivos = agrupar(regs, function(r){ return r.motivo; })
      .sort(function(a,b){ return b.veces - a.veces; });
    return { regs: regs, productos: productos, motivos: motivos };
  }

  // ---------- Render ----------
  function pintarBarras(cont, lista, medida){
    cont.innerHTML = '';
    var top = lista.slice(0, 8);
    var max = 0;
    top.forEach(function(it){ if(it[medida] > max) max = it[medida]; });
    if(!max) max = 1;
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
      dato.textContent = item.veces
        ? fmtCant(item.cantidad) + ' · ' + item.veces + (item.veces === 1 ? ' vez' : ' veces')
        : '0';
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
      mas.textContent = '… y ' + (lista.length - top.length) + ' más (el detalle completo va en el Excel).';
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

  // ---------- Análisis de la merma ----------
  function pintarAnalisis(){
    // tendencia: los 6 meses que terminan en el mes visible
    var meses = [];
    for(var i = 5; i >= 0; i--){
      var mm = vista.m - i, yy = vista.y;
      while(mm < 1){ mm += 12; yy--; }
      meses.push({ y: yy, m: mm });
    }
    var tendencia = meses.map(function(x){
      var k = claveMes(x.y, x.m), cant = 0, veces = 0;
      datos.merma.forEach(function(r){
        if(r.fecha.slice(0,7) === k){ cant = redondear(cant + r.cantidad); veces++; }
      });
      return { nombre: MESES_CORTO[x.m-1] + ' ' + String(x.y).slice(2), cantidad: cant, veces: veces };
    });

    var r = resumenMes(vista.y, vista.m);
    var hay = r.regs.length > 0 || tendencia.some(function(t){ return t.veces > 0; });
    $('analisis').hidden = !hay;
    if(!hay) return;

    var porTurno = agrupar(r.regs, function(x){ return x.turno; });
    var turnos = TURNOS.map(function(t){
      return porTurno.find(function(p){ return p.nombre === t; }) || { nombre: t, cantidad: 0, veces: 0 };
    });

    var porDia = agrupar(r.regs, function(x){
      var p = x.fecha.split('-');
      return DIAS[new Date(+p[0], +p[1]-1, +p[2]).getDay()];
    });
    var dias = [1,2,3,4,5,6,0].map(function(d){
      return porDia.find(function(p){ return p.nombre === DIAS[d]; });
    }).filter(Boolean);

    var usuarios = agrupar(r.regs, function(x){ return x.usuario; })
      .sort(function(a,b){ return b.cantidad - a.cantidad; });

    Array.prototype.forEach.call(document.querySelectorAll('#analisis .an-mes'), function(el){
      el.textContent = MESES[vista.m-1];
    });
    pintarBarras($('anTendencia'), tendencia, 'cantidad');
    pintarBarras($('anTurnos'), turnos, 'cantidad');
    pintarBarras($('anDias'), dias, 'cantidad');
    pintarBarras($('anUsuarios'), usuarios, 'cantidad');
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

    pintarAnalisis();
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
    // en pantalla lo más reciente va arriba (el Excel y el reporte impreso siguen en orden cronológico)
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
      turno.className = 'turno';
      turno.textContent = reg.turno + (reg.usuario ? ' · ' + reg.usuario : '');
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
      listo = opAgregar({ fecha: fecha, turno: turno, producto: producto, cantidad: cantidad, motivo: motivo, usuario: usuarioActual });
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

  // ---------- Exportar a Excel (.xlsx con formato) ----------
  function descargarBlob(nombre, blob){
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function descargar(nombre, contenido, tipoMime){
    descargarBlob(nombre, new Blob([contenido], {type: tipoMime}));
  }

  function fechaBonita(iso){
    var p = iso.split('-');
    return p[2] + '/' + p[1] + '/' + p[0];
  }

  function exportarExcel(){
    if(!window.TrotaXLSX){ alert('No se pudo cargar el exportador de Excel. Recarga la página.'); return; }
    var E = TrotaXLSX.E;
    var r = resumenMes(vista.y, vista.m);
    var t = tituloMes(vista.y, vista.m);
    var practica = modoPrueba ? ' (PRÁCTICA)' : '';
    function tx(v, s){ return { v: v, estilo: s }; }
    function num(v, s){ return { v: v, tipo: 'n', estilo: s }; }

    var registros = [];
    registros.push([tx('Trota · Run & café — Merma de ' + t + practica, E.TITULO)]);
    registros.push([tx('Generado el ' + fechaLocalISO(new Date()), E.NORMAL)]);
    registros.push([]);
    registros.push([tx('Fecha',E.ENCABEZADO), tx('Turno',E.ENCABEZADO), tx('Producto',E.ENCABEZADO), tx('Cantidad',E.ENCABEZADO), tx('Motivo',E.ENCABEZADO), tx('Registró',E.ENCABEZADO)]);
    if(r.regs.length){
      r.regs.forEach(function(reg){
        registros.push([
          tx(fechaBonita(reg.fecha), E.CELDA), tx(reg.turno, E.CELDA), tx(reg.producto, E.CELDA),
          num(reg.cantidad, E.CELDA), tx(reg.motivo, E.CELDA), tx(reg.usuario || '', E.CELDA)
        ]);
      });
    }else{
      registros.push([tx('Sin registros este mes', E.NORMAL)]);
    }

    var usuarios = agrupar(r.regs, function(x){ return x.usuario; })
      .sort(function(a,b){ return b.cantidad - a.cantidad; });
    var resumen = [];
    resumen.push([tx('Resumen de merma — ' + t + practica, E.TITULO)]);
    resumen.push([]);
    resumen.push([tx('Por producto', E.SUB)]);
    resumen.push([tx('Producto',E.ENCABEZADO), tx('Cantidad',E.ENCABEZADO), tx('Registros',E.ENCABEZADO)]);
    r.productos.forEach(function(p){ resumen.push([tx(p.nombre,E.CELDA), num(p.cantidad,E.CELDA), num(p.veces,E.CELDA)]); });
    resumen.push([]);
    resumen.push([tx('Por motivo', E.SUB)]);
    resumen.push([tx('Motivo',E.ENCABEZADO), tx('Cantidad',E.ENCABEZADO), tx('Registros',E.ENCABEZADO)]);
    r.motivos.forEach(function(m){ resumen.push([tx(m.nombre,E.CELDA), num(m.cantidad,E.CELDA), num(m.veces,E.CELDA)]); });
    resumen.push([]);
    resumen.push([tx('Por quién registra', E.SUB)]);
    resumen.push([tx('Persona',E.ENCABEZADO), tx('Cantidad',E.ENCABEZADO), tx('Registros',E.ENCABEZADO)]);
    usuarios.forEach(function(u){ resumen.push([tx(u.nombre,E.CELDA), num(u.cantidad,E.CELDA), num(u.veces,E.CELDA)]); });

    var blob = TrotaXLSX.crear([
      { nombre: 'Registros', anchos: [12, 10, 28, 10, 22, 14], filas: registros },
      { nombre: 'Resumen',   anchos: [28, 12, 12],            filas: resumen }
    ]);
    var nombre = 'Trota-Merma-' + (modoPrueba ? 'PRACTICA-' : '') + claveMes(vista.y, vista.m) + '.xlsx';
    descargarBlob(nombre, blob);
  }

  $('btnExcel').addEventListener('click', exportarExcel);

  // ---------- Reporte imprimible ----------
  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];
    });
  }

  function generarReporteHTML(){
    var r = resumenMes(vista.y, vista.m);
    var t = tituloMes(vista.y, vista.m) + (modoPrueba ? ' (práctica)' : '');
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
      h += '<table><thead><tr><th>Fecha</th><th>Turno</th><th>Producto</th><th class="num">Cantidad</th><th>Motivo</th><th>Registró</th></tr></thead><tbody>';
      r.regs.forEach(function(reg){
        h += '<tr><td>' + esc(reg.fecha) + '</td><td>' + esc(reg.turno) + '</td><td>' + esc(reg.producto) + '</td>';
        h += '<td class="num">' + fmtCant(reg.cantidad) + '</td><td>' + esc(reg.motivo) + '</td><td>' + esc(reg.usuario || '') + '</td></tr>';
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
    var nombre = 'Trota-Merma-' + (modoPrueba ? 'PRACTICA-' : '') + 'respaldo-' + fechaLocalISO(new Date()) + '.json';
    descargar(nombre, JSON.stringify(datos, null, 2), 'application/json');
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
        var aviso = modoPrueba
          ? '¿Restaurar este respaldo en el espacio de PRÁCTICA de este dispositivo? Se reemplazarán los registros de práctica con ' + validos.length + ' registros.'
          : '¿Restaurar este respaldo? Se reemplazarán TODOS los registros actuales'
            + (modoOnline ? ' (de todos los meses y para todo el equipo)' : '')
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
    if(!$('login').hidden) return; // aún no eligen usuario
    if($('formPanelMerma').classList.contains('abierto')) return; // no pisar lo que se está capturando
    if(esLocal()){
      datos = cargarLocal();
      pintar();
    }else{
      if(!sb) return;
      refrescando = true;
      cargarRemoto().then(pintar).catch(function(){}).then(function(){ refrescando = false; });
    }
  }
  document.addEventListener('visibilitychange', function(){ if(!document.hidden) refrescar(); });
  window.addEventListener('pageshow', function(e){ if(e.persisted) refrescar(); });
  window.addEventListener('storage', function(e){ if(esLocal() && e.key === claveActiva()) refrescar(); });

  // ---------- Hoja de selección (¿quién registra?) ----------
  function mostrarSeleccion(mensaje){
    $('login').hidden = false;
    $('loginError').textContent = mensaje || '';
    $('loginCargando').hidden = true;
    $('listaSeleccion').hidden = false;
  }
  function seleccionCargando(texto){
    $('login').hidden = false;
    $('listaSeleccion').hidden = true;
    $('loginError').textContent = '';
    $('loginCargando').textContent = texto;
    $('loginCargando').hidden = false;
  }

  function llenarSeleccion(){
    var cont = $('listaSeleccion');
    cont.innerHTML = '';
    USUARIOS.forEach(function(nombre){
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = nombre;
      b.addEventListener('click', function(){ entrar(nombre); });
      cont.appendChild(b);
    });
    // el usuario de práctica va hasta abajo, ocupando todo el ancho
    var bp = document.createElement('button');
    bp.type = 'button';
    bp.className = 'prueba';
    bp.textContent = USUARIO_PRUEBA + ' · capacitación';
    bp.addEventListener('click', function(){ entrar(USUARIO_PRUEBA); });
    cont.appendChild(bp);
  }

  function entrar(nombre){
    usuarioActual = nombre;
    modoPrueba = (nombre === USUARIO_PRUEBA);
    document.body.classList.toggle('modo-prueba', modoPrueba);
    $('bannerPrueba').hidden = !modoPrueba;
    cerrarForm();
    var listo;
    if(esLocal()){
      datos = cargarLocal();
      listo = Promise.resolve();
    }else{
      seleccionCargando('Cargando la merma…');
      listo = cargarRemoto();
    }
    listo.then(function(){
      $('login').hidden = true;
      var btn = $('btnCambiar');
      btn.hidden = false;
      btn.textContent = usuarioActual + ' · cambiar';
      if(modoOnline && !modoPrueba) revisarImportacionLocal();
      else $('importBanner').hidden = true;
      pintar();
    }).catch(function(err){
      usuarioActual = '';
      modoPrueba = false;
      document.body.classList.remove('modo-prueba');
      $('bannerPrueba').hidden = true;
      mostrarSeleccion(errorLegible(err));
    });
  }

  $('btnCambiar').addEventListener('click', function(){
    mostrarSeleccion();
  });

  // borrar el espacio de práctica (solo modo capacitación)
  $('btnBorrarPractica').addEventListener('click', function(){
    if(!modoPrueba) return;
    if(!confirm('¿Borrar todos los registros de práctica de este dispositivo?')) return;
    try{ localStorage.removeItem(CLAVE_PRUEBA); }catch(_e){}
    datos = { merma: [] };
    cerrarForm();
    pintar();
  });

  // ---------- Importar datos capturados antes en este navegador ----------
  // Solo datos reales del modo ?local; los de práctica jamás se suben.
  function revisarImportacionLocal(){
    try{
      if(localStorage.getItem(CLAVE + '-migrado')) return;
      var crudo = localStorage.getItem(CLAVE);
      if(!crudo) return;
      var d = JSON.parse(crudo);
      var locales = sanear((d && d.merma) || []);
      if(!locales.length) return;
      $('importTexto').textContent = 'Hay ' + locales.length + ' registros de merma guardados en este navegador (del modo local). ¿Los subimos a la merma online?';
      $('importBanner').hidden = false;
      $('btnImportarSi').onclick = function(){
        $('btnImportarSi').disabled = true;
        conOp(sb.from('trota_merma').insert(locales.map(function(m){
          return { fecha: m.fecha, turno: m.turno, producto: m.producto, cantidad: m.cantidad, motivo: m.motivo, usuario: m.usuario };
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

  // ---------- Arranque ----------
  llenarTurnos();
  llenarMotivos();
  llenarSeleccion();
  // el logo del login reusa el data-URI del header (para no duplicarlo)
  var loginLogo = document.querySelector('#login .login-logo');
  if(loginLogo) loginLogo.src = document.querySelector('header img.logo').src;

  if(!('TROTA_CONFIG' in window)){
    // config.js no cargó (esto no pasa por "modo local": ahí config existe con URL vacía)
    mostrarSeleccion('No se pudo cargar la configuración. Revisa tu internet y recarga la página.');
    $('listaSeleccion').hidden = true;
  }else if(modoOnline && !window.supabase){
    mostrarSeleccion('No se pudo cargar la conexión. Revisa tu internet y recarga la página.');
    $('listaSeleccion').hidden = true;
  }else{
    if(modoOnline){
      sb = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
    }else{
      document.body.classList.add('modo-local');
    }
    mostrarSeleccion();
  }
})();

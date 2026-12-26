/**
 * GoInventory · app.js
 * Controla las pantallas y conecta los botones con las reglas (conteo.js),
 * el guardado local (almacen.js) y el servidor (servidor.js).
 *
 * Flujo: Sucursal → Inventarios → Conteo → Caja → Listo
 * En el conteo, cada producto se verifica primero (escaneando su código o
 * marcándolo "sin código") y después se cuenta.
 * Al abrir la app:
 *   - si hay un inventario en curso en el teléfono, se retoma
 *     (pidiendo PIN si pasaron más de 10 minutos);
 *   - si caducó (se cargó otro día), se descarta y se avisa;
 *   - si no, se muestra la lista de inventarios de la sucursal.
 */
(() => {
  'use strict';

  const MINUTOS_PARA_BLOQUEO = 10;
  const $ = (id) => document.getElementById(id);

  /** Estado de la pantalla (lo que no necesita sobrevivir a un cierre de la app). */
  const ui = {
    pantalla: null,
    sucursal: null,         // respuesta de "conectar"
    elegido: null,          // idSesion elegido en la lista
    modo: 'EMPLEADO',       // EMPLEADO | INVITADO
    filtroBuscar: 'FALTAN',
    modoEscaner: 'IR',      // IR (ir a un producto) | VERIFICAR (el producto en pantalla) | N (código de un [N])
    codigoPendiente: '',    // último código escaneado que necesita una decisión
    tipoReporte: 'PROBLEMA',
    capturaReporte: '',
    causaTemporal: {}       // idFila → OTRO_NOMBRE mientras se escribe con qué nombre está
  };

  /** Inventario en curso (copia en memoria de lo guardado en el teléfono). */
  let inv = null;
  let relojSync = null;

  /* ======================================================================
     Utilidades de pantalla
     ====================================================================== */

  function mostrar(id) {
    document.querySelectorAll('.pantalla').forEach((p) => p.classList.toggle('oculto', p.id !== id));
    ui.pantalla = id;
    ocultarAviso();
    window.scrollTo(0, 0);
  }

  let relojAviso = null;
  function aviso(mensaje, tipo, segundos) {
    const el = $('aviso');
    el.textContent = mensaje;
    el.className = 'aviso aviso-' + (tipo || 'error');
    clearTimeout(relojAviso);
    if (segundos) relojAviso = setTimeout(ocultarAviso, segundos * 1000);
    window.scrollTo(0, 0);
  }

  function ocultarAviso() {
    $('aviso').classList.add('oculto');
  }

  /** Desactiva un botón mientras trabaja; devuelve la función para restaurarlo. */
  function ocupado(boton, texto) {
    const original = boton.textContent;
    boton.disabled = true;
    boton.textContent = texto;
    return () => {
      boton.disabled = false;
      boton.textContent = original;
    };
  }

  /** Número legible ("—" si no hay dato). */
  const num = (n) => (n === null || n === undefined ? '—' : String(Conteo.redondear(n)));
  const conSigno = (n) => (n > 0 ? '+' : '') + num(n);

  /** Escapa texto antes de insertarlo como HTML. */
  function escapar(t) {
    return String(t === null || t === undefined ? '' : t)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** true si ya pasó la hora de vencimiento (24 h después de cargarse, o 48 h en auditoría). */
  const caducado = (i) => Date.now() >= i.vence;
  const esAud = () => inv && Conteo.esAuditoria(inv);

  function textoCaducado(i) {
    return Conteo.esAuditoria(i)
      ? 'La auditoría de ' + i.tipo + ' venció. Los jefes recibirán el reporte incompleto.'
      : 'El inventario de ' + i.tipo + ' venció (24 horas). Los jefes recibirán el reporte incompleto.';
  }

  /** Muestra un error dentro de una ventana (el aviso general queda tapado por la ventana). */
  function errorVentana(id, mensaje) {
    const el = $(id);
    el.textContent = mensaje || '';
    el.classList.toggle('oculto', !mensaje);
  }

  const abrirVentana = (id) => $(id).classList.remove('oculto');
  const cerrarVentana = (id) => $(id).classList.add('oculto');

  const TEXTO_CAUSA = {
    SIN_EXISTENCIA: 'No hay existencia ahora',
    OTRO_NOMBRE: 'Está con otro nombre',
    D: 'Descontinuado [D]'
  };

  function leerNumero(valor) {
    const n = parseFloat(String(valor).replace(',', '.'));
    return String(valor).trim() === '' || isNaN(n) || n < 0 ? null : n;
  }

  function barraSuperior(titulo, sub) {
    $('barraTitulo').textContent = titulo;
    $('barraSub').textContent = sub;
  }

  /* ======================================================================
     Conexión y sincronización
     ====================================================================== */

  function actualizarConexion() {
    const enLinea = navigator.onLine;
    const mant = enLinea && Servidor.enMantenimiento();
    const ind = $('indicadorConexion');
    ind.textContent = !enLinea ? 'Sin conexión' : mant ? 'Mantenimiento' : 'En línea';
    ind.classList.toggle('sin-red', !enLinea);
    ind.classList.toggle('mantenimiento', mant);
    if (ui.pantalla === 'pantallaCaja') actualizarBotonCerrar();
    actualizarPendientesSync();
  }

  /** El servidor entró o salió del modo mantenimiento. */
  function cambioMantenimiento(activo) {
    actualizarConexion();
    if (activo) {
      aviso('La app está en mantenimiento por una actualización. Si estás contando, sigue: ' +
        'lo que cuentes se guarda en tu teléfono y se sube solo al terminar.', 'aviso');
    } else {
      aviso('Terminó el mantenimiento. La app ya funciona normal.', 'exito', 5);
      sincronizarAhora();
      Reportes.enviarPendientes();
    }
  }

  function actualizarPendientesSync() {
    if (!inv) return;
    const n = Object.keys(inv.pendientes).length;
    $('textoPendientesSync').textContent = n === 0 ? '✓ Todo subido'
      : n + ' por subir' + (Servidor.enMantenimiento() ? ' (al terminar el mantenimiento)' : '');
  }

  /** Guarda el inventario en el teléfono y programa la subida al servidor. */
  function guardar() {
    try {
      Almacen.guardarInventario(inv);
      Almacen.marcarActividad();
    } catch (e) {
      aviso('El teléfono no tiene espacio para guardar. Libera espacio y vuelve a intentarlo.');
    }
    actualizarPendientesSync();
    clearTimeout(relojSync);
    relojSync = setTimeout(sincronizarAhora, 1500);
  }

  async function sincronizarAhora() {
    if (!inv) return;
    if (caducado(inv)) {
      inventarioTerminado(textoCaducado(inv));
      return;
    }
    const r = await Servidor.sincronizar();
    if (r.estado === 'ok') inv = Almacen.inventario();
    if (r.estado === 'error' && r.final) inventarioTerminado(r.error.message);
    actualizarPendientesSync();
  }

  /** El inventario ya no se puede usar en este teléfono (caducó, se cerró, etc.). */
  function inventarioTerminado(mensaje) {
    Almacen.borrarInventario();
    inv = null;
    iniciarSinInventario(mensaje);
  }

  /* ======================================================================
     1. Sucursal
     ====================================================================== */

  async function conectar(codigo, silencioso) {
    const restaurar = ocupado($('botonConectar'), 'Conectando…');
    try {
      ui.sucursal = await Servidor.llamar('conectar', { codigo });
      Almacen.guardarCodigoSucursal(codigo);
      ui.elegido = null;
      mostrarInventarios();
      Reportes.enviarPendientes();
    } catch (e) {
      if (e.codigo === 'CODIGO_INVALIDO') {
        Almacen.olvidarSucursal();
        mostrarSucursal();
        aviso(e.message);
      } else if (silencioso) {
        mostrarSucursal();
        $('campoCodigo').value = codigo;
        aviso(e.message + ' Toca "Conectar" cuando tengas internet.');
      } else {
        aviso(e.message);
      }
    } finally {
      restaurar();
    }
  }

  function mostrarSucursal() {
    barraSuperior('GoInventory', 'Inventarios de tienda');
    mostrar('pantallaSucursal');
  }

  /* ======================================================================
     2. Inventarios y quién cuenta
     ====================================================================== */

  /** Inventario de la lista que ya se contó completo pero nadie ha cerrado. */
  const sinEnviar = (i) => i.estado === 'EN_CURSO' && i.contados > 0 && i.porContar === 0;

  /** true si en este teléfono ya no falta ningún producto por contar. */
  function conteoTerminado() {
    if (!inv) return false;
    const r = Conteo.resumen(inv);
    return r.total > 0 && r.contados + r.conCausa >= r.total;
  }

  function mostrarInventarios() {
    const s = ui.sucursal;
    barraSuperior(s.sucursal, 'Elige un inventario');
    $('tituloSucursal').textContent = s.sucursal;

    const lista = $('listaInventarios');
    if (s.inventarios.length === 0) {
      lista.innerHTML = '<p class="tenue" style="margin-top:12px">No hay inventarios cargados hoy. ' +
        'Cuando la tienda suba el Excel a Drive, toca <b>Actualizar lista</b>.</p>';
    } else {
      lista.innerHTML = s.inventarios.map((i) =>
        '<button class="item-inventario' + (i.empleado ? ' bloqueado' : '') +
        (i.idSesion === ui.elegido ? ' elegido' : '') + '" data-id="' + escapar(i.idSesion) + '">' +
        '<strong>' + escapar(i.tipo) + '</strong>' +
        (i.modo === 'AUDITORIA' ? '<span class="etiqueta etiqueta-auditoria">AUDITORÍA</span><br>' : '') +
        (i.ciclico === 'OBLIGATORIO' ? '<span class="etiqueta-ciclico">🔄 Cíclico · obligatorio</span><br>' : '') +
        (i.ciclico === 'OPCIONAL' ? '<span class="etiqueta-ciclico">🔄 Cíclico · opcional</span><br>' : '') +
        '📦 ' + i.totalProductos + ' productos · ⏰ vence ' + escapar(i.vence) + '<br>' +
        (i.empleado
          ? '<span class="etiqueta etiqueta-saltado">Lo cuenta: ' + escapar(i.empleado) + '</span>'
          : '<span class="etiqueta etiqueta-ok">Disponible</span>') +
        (sinEnviar(i)
          ? '<br><span class="etiqueta etiqueta-diferencia">⚠ Ya está contado, pero NO se ha enviado</span>'
          : (i.contados > 0 ? '<br><span class="tenue chico">Lleva ' + i.contados + ' de ' + (i.contados + i.porContar) + ' contados</span>' : '')) +
        '</button>').join('');
      const pendientes = s.inventarios.filter(sinEnviar);
      if (pendientes.length > 0) {
        aviso((pendientes.length === 1 ? 'El inventario de ' + pendientes[0].tipo + ' ya está contado'
          : pendientes.length + ' inventarios ya están contados') +
          ' pero NO se ha enviado. Quien lo contó debe entrar y tocar 📤 Enviar reporte.', 'aviso', 12);
      }
    }

    $('campoEmpleado').innerHTML = s.empleados.length === 0
      ? '<option value="">No hay empleados para esta sucursal</option>'
      : s.empleados.map((n) => '<option>' + escapar(n) + '</option>').join('');
    $('bloqueQuien').classList.toggle('oculto', !ui.elegido);
    mostrar('pantallaInventarios');
  }

  function elegirInventario(id) {
    ui.elegido = id;
    document.querySelectorAll('.item-inventario').forEach((b) => b.classList.toggle('elegido', b.dataset.id === id));
    $('bloqueQuien').classList.remove('oculto');
    $('bloqueQuien').scrollIntoView({ behavior: 'smooth' });
  }

  function cambiarModo(modo) {
    ui.modo = modo;
    document.querySelectorAll('#bloqueQuien .selector-op').forEach((b) => b.classList.toggle('activo', b.dataset.modo === modo));
    $('formEmpleado').classList.toggle('oculto', modo !== 'EMPLEADO');
    $('formInvitado').classList.toggle('oculto', modo !== 'INVITADO');
  }

  /**
   * @param {boolean} [camara]  respuesta a "¿Puedes usar la cámara?". Sin ella,
   *   primero se revisan los datos y se hace la pregunta.
   */
  async function entrar(camara) {
    const datos = { codigo: Almacen.codigoSucursal(), idSesion: ui.elegido, modo: ui.modo };
    if (ui.modo === 'EMPLEADO') {
      datos.empleado = $('campoEmpleado').value;
      datos.pin = $('campoPin').value.trim();
      if (!datos.empleado || !datos.pin) return aviso('Elige tu nombre y escribe tu PIN.');
    } else {
      datos.nombre = $('campoNombre').value.trim();
      datos.telefono = $('campoTelefono').value.trim();
      if (datos.nombre.split(/\s+/).length < 3) return aviso('Escribe tu nombre completo: nombre y los dos apellidos.');
      if (datos.telefono.replace(/\D/g, '').length < 10) return aviso('Escribe tu teléfono completo (10 dígitos).');
    }

    if (camara !== true && camara !== false) {
      abrirVentana('ventanaCamara');
      return;
    }
    cerrarVentana('ventanaCamara');
    datos.camara = camara;

    const restaurar = ocupado($('botonEntrar'), 'Descargando inventario…');
    try {
      const r = await Servidor.llamar('entrar', datos, 60);
      inv = Conteo.preparar(r.inventario);
      inv.sinCamara = !camara;
      inv.pantalla = 'conteo';
      guardar();
      $('campoPin').value = '';
      mostrarConteo();
      if (inv.apruebaMult && inv.multPendientes > 0) {
        aviso('Hay ' + inv.multPendientes + (inv.multPendientes === 1 ? ' multiplicador' : ' multiplicadores') +
          ' por aprobar. Toca ⋮ → Multiplicadores por aprobar.', 'aviso', 8);
      } else {
        aviso('Inventario descargado. Ya puedes contar aunque no tengas internet.', 'exito', 4);
      }
    } catch (e) {
      aviso(e.message);
    } finally {
      restaurar();
    }
  }

  /* ======================================================================
     3. Bloqueo al volver después de un rato
     ====================================================================== */

  function necesitaBloqueo() {
    return inv && inv.verificador && Date.now() - Almacen.ultimaActividad() > MINUTOS_PARA_BLOQUEO * 60000;
  }

  function mostrarBloqueo() {
    barraSuperior(inv.tipo, inv.sucursal);
    $('textoBloqueo').textContent = inv.verificador.tipo === 'PIN'
      ? inv.empleado + ', escribe tu PIN para continuar.'
      : 'Escribe los últimos 4 dígitos del teléfono que registraste.';
    $('campoDesbloqueo').value = '';
    mostrar('pantallaBloqueo');
    $('campoDesbloqueo').focus();
  }

  async function sha256(texto) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
    return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function desbloquear() {
    const valor = $('campoDesbloqueo').value.trim();
    if (!valor) return;
    if ((await sha256(inv.verificador.sal + valor)) !== inv.verificador.hash) {
      $('campoDesbloqueo').value = '';
      aviso(inv.verificador.tipo === 'PIN' ? 'PIN incorrecto.' : 'Esos dígitos no coinciden.');
      return;
    }
    Almacen.marcarActividad();
    retomar();
  }

  /** Vuelve a la pantalla donde se quedó el inventario en curso. */
  function retomar() {
    if (inv.pantalla === 'caja') mostrarCaja();
    else if (inv.pantalla === 'ceros') mostrarCeros();
    else mostrarConteo();
    sincronizarAhora();
  }

  /* ======================================================================
     4. Conteo
     ====================================================================== */

  function itemActual() {
    return inv.items[inv.indice];
  }

  function mostrarConteo() {
    inv.pantalla = 'conteo';
    try { Almacen.guardarInventario(inv); } catch (e) { /* sin espacio: se avisa al guardar */ }
    barraSuperior(inv.tipo + ' · ' + inv.sucursal, (esAud() ? 'AUDITORÍA · ' : '') + inv.empleado);
    $('botonAgregarN').classList.toggle('oculto', !esAud());
    mostrar('pantallaConteo');
    pintarConteo();
  }

  function pintarConteo() {
    const it = itemActual();
    const r = Conteo.resumen(inv);
    $('avisoSinEnviar').classList.toggle('oculto', !conteoTerminado());
    // "Terminar y enviar" solo aparece cuando ya no queda ningún producto pendiente.
    const recorrido = Conteo.todoRecorrido(inv);
    $('botonIrCaja').classList.toggle('oculto', !recorrido);
    // Auditoría: ya se contó todo lo que tiene existencia y faltan los de existencia 0.
    const faltanCeros = !recorrido && Conteo.soloQuedanCeros(inv) ? Conteo.cerosPendientes(inv) : 0;
    $('botonIrCeros').classList.toggle('oculto', !faltanCeros);
    if (faltanCeros) $('botonIrCeros').textContent = '📋 Revisar los de existencia 0 (' + faltanCeros + ')';
    const pendientes = r.faltan - r.conCausa - inv.items.filter((x) => !x.nuevo && x.estado === Conteo.ESTADO.SALTADO &&
      !Conteo.CAUSAS.includes(x.marca)).length;
    $('textoFaltanTerminar').textContent = recorrido ? ''
      : (pendientes === 1 ? 'Falta 1 producto' : 'Faltan ' + pendientes + ' productos') + ' para poder terminar.';
    $('textoProgreso').textContent = r.contados + ' de ' + r.total + ' contados' +
      (r.conCausa ? ' · ' + r.conCausa + ' no encontrados' : '') + (r.noListados ? ' · ' + r.noListados + ' [N]' : '');
    $('barraProgreso').style.width = (r.total ? ((r.contados + r.conCausa) / r.total) * 100 : 0) + '%';
    $('textoPosicion').textContent = 'Producto ' + (inv.indice + 1) + ' de ' + inv.items.length;
    actualizarPendientesSync();

    const etiquetas = {
      PENDIENTE: ['PENDIENTE', 'etiqueta-pendiente'],
      OK: ['CUADRA ✓', 'etiqueta-ok'],
      DIFERENCIA: ['DIFERENCIA', 'etiqueta-diferencia'],
      SALTADO: ['SALTADO', 'etiqueta-saltado']
    };
    const anulado = it.marca === Conteo.MARCA.N_ANULADO;
    let [textoEtiqueta, claseEtiqueta] = etiquetas[it.estado];
    if (it.nuevo) [textoEtiqueta, claseEtiqueta] = anulado ? ['QUITADO', 'etiqueta-saltado'] : ['NO LISTADO [N]', 'etiqueta-auditoria'];
    $('etiquetaEstado').textContent = textoEtiqueta + (it.veces > 0 ? ' · recontado ' + it.veces + 'x' : '');
    $('etiquetaEstado').className = 'etiqueta ' + claseEtiqueta;
    $('textoProducto').textContent = it.producto;
    $('textoCodigo').textContent = it.codigo ? 'Código: ' + it.codigo : 'Sin código registrado';

    // Verificación del código
    const ver = $('textoVerificacion');
    const textosVer = {
      ESCANEADO: ['✓ Código verificado', 'ok'],
      SIN_CODIGO: 'Sin código de barras',
      CORREGIDO: ['Código corregido [C]: ' + it.codigoNuevo, 'corregido'],
      MANUAL: ['✓ Últimos 4 dígitos verificados', 'manual'],
      SIN_CAMARA: ['Sin verificar (sin cámara)', 'sincamara']
    };
    const v = it.nuevo ? null : textosVer[it.verificacion];
    ver.classList.toggle('oculto', !v);
    if (v) {
      const [t, c] = Array.isArray(v) ? v : [v, 'sin'];
      ver.textContent = t;
      ver.className = 'verificacion ' + c;
    }
    const conCausa = Conteo.CAUSAS.includes(it.marca) && (it.estado === Conteo.ESTADO.PENDIENTE || it.estado === Conteo.ESTADO.SALTADO);
    $('textoCausa').classList.toggle('oculto', !conCausa);
    if (conCausa) {
      $('textoCausa').textContent = 'No encontrado: ' + TEXTO_CAUSA[it.marca] + (it.detalleMarca ? ' (' + it.detalleMarca + ')' : '') +
        '. Si sí lo encuentras, escanéalo y cuéntalo.';
    }
    const listo = Conteo.verificado(it) && !anulado;
    $('verifCamara').classList.toggle('oculto', !!inv.sinCamara);
    $('verifManual').classList.toggle('oculto', !inv.sinCamara);
    if (!listo) {
      $('campoUltimos4').value = '';
      errorVentana('errorUltimos4', '');
    }
    $('bloqueVerificar').classList.toggle('oculto', listo || anulado);
    $('bloqueContar').classList.toggle('oculto', !listo);
    $('botonAnularN').classList.toggle('oculto', !it.nuevo || anulado);

    pintarEmpaques(it);
    $('puntoMenu').classList.toggle('oculto', !(inv.apruebaMult && inv.multPendientes > 0));

    $('campoConteo').value = it.conteoFinal === null ? '' : it.conteoFinal;

    // Piezas dañadas (dentro del conteo).
    const conDanados = (it.danados || 0) > 0;
    $('bloqueDanados').classList.toggle('oculto', !conDanados);
    $('botonMostrarDanados').classList.toggle('oculto', conDanados);
    $('campoDanados').value = conDanados ? it.danados : '';
    $('campoMotivoDanados').value = it.motivoDanados || '';

    // La existencia del sistema solo se muestra después del primer conteo (conteo a ciegas).
    const conDif = it.estado === Conteo.ESTADO.DIFERENCIA;
    $('alertaDiferencia').classList.toggle('oculto', !conDif);
    $('botonGuardar').textContent = conDif ? '↻ Guardar reconteo' : 'Guardar y siguiente';
    $('botonGuardar').className = 'boton ' + (conDif ? 'boton-suave' : 'boton-primario');
    $('botonSaltar').classList.toggle('oculto', it.estado !== Conteo.ESTADO.PENDIENTE || it.nuevo);
    if (conDif) pintarDiferencia(it);
    $('botonAnterior').disabled = inv.indice === 0;
    $('botonSiguiente').disabled = inv.indice === inv.items.length - 1;
    const anterior = inv.items[inv.indice - 1];
    const siguiente = inv.items[inv.indice + 1];
    $('nombreAnterior').textContent = anterior ? anterior.producto : '';
    $('nombreSiguiente').textContent = siguiente ? siguiente.producto : '';
    pintarFicha(it, listo && !anulado);
  }

  /* ---------- 2.6: ficha del producto (auditoría) ---------- */

  const fichaActiva = () => esAud() && inv.fichas && inv.fichas.catalogo;

  function asegurarFicha(it) {
    if (it.ficha) return it.ficha;
    const delServidor = inv.fichas.items && inv.fichas.items[it.idFila] && inv.fichas.items[it.idFila].ficha;
    if (delServidor) {
      const f = delServidor;
      it.ficha = { marca: f.marca, tipo: f.tipo, variante: f.variante, tamano: f.tamano, unidad: f.unidad, incluirTipo: !!f.incluirTipo };
    } else {
      it.ficha = Ficha.prellenar(it.producto, inv.fichas.catalogo);
      // 2.6: si la clasificación propone un tipo que existe en el catálogo, se usa ese.
      const prop = inv.fichas.items && inv.fichas.items[it.idFila] && inv.fichas.items[it.idFila].propuesta;
      if (prop && prop.tipo && (inv.fichas.catalogo.tipos || []).some((t) => t.tipo === prop.tipo)) it.ficha.tipo = prop.tipo;
    }
    return it.ficha;
  }

  function opcion(valor, texto) {
    const o = document.createElement('option');
    o.value = valor;
    o.textContent = texto === undefined ? valor : texto;
    return o;
  }

  function llenarSelectMarcas(valor) {
    const sel = $('campoMarca');
    sel.innerHTML = '';
    sel.appendChild(opcion('', '— Elige la marca —'));
    sel.appendChild(opcion(Ficha.NO_APLICA, 'No aplica (no tiene marca)'));
    sel.appendChild(opcion(Ficha.OTRO));
    inv.fichas.catalogo.marcas.filter((m) => m !== Ficha.NO_APLICA && m !== Ficha.OTRO).forEach((m) => sel.appendChild(opcion(m)));
    sel.value = valor || '';
  }

  function llenarSelectTipos(valor) {
    const sel = $('campoTipo');
    sel.innerHTML = '';
    sel.appendChild(opcion('', '— Elige el tipo —'));
    sel.appendChild(opcion(Ficha.NO_APLICA));
    const cat = inv.fichas.catalogo;
    cat.categorias.forEach((c) => {
      const tipos = cat.tipos.filter((t) => t.categoria === c.codigo).map((t) => t.tipo).sort((a, b) => a.localeCompare(b, 'es'));
      if (!tipos.length) return;
      const g = document.createElement('optgroup');
      g.label = c.codigo + ' ' + c.nombre;
      tipos.forEach((t) => g.appendChild(opcion(t)));
      sel.appendChild(g);
    });
    sel.value = valor || '';
  }

  function pintarFicha(it, visible) {
    const mostrarla = !!(visible && fichaActiva());
    $('bloqueFicha').classList.toggle('oculto', !mostrarla);
    if (!mostrarla) return;
    const f = asegurarFicha(it);
    llenarSelectMarcas(f.marca);
    llenarSelectTipos(f.tipo);
    const unidad = $('campoUnidad');
    if (!unidad.options.length) {
      unidad.appendChild(opcion('', 'Unidad'));
      Ficha.UNIDADES.forEach((u) => unidad.appendChild(opcion(u)));
      unidad.appendChild(opcion(Ficha.NO_APLICA));
    }
    const sinTamano = f.tamano === Ficha.NO_APLICA;
    unidad.value = sinTamano ? Ficha.NO_APLICA : (f.unidad || '');
    $('campoTamano').value = sinTamano ? '' : (f.tamano || '');
    $('campoTamano').disabled = sinTamano;
    $('campoVariante').value = f.variante || '';
    $('campoIncluirTipo').checked = !!f.incluirTipo;
    const permiso = !!inv.apruebaMult;
    if (f.marcaSugerida && permiso) $('campoNuevaMarca').value = f.marcaSugerida;
    pintarMarcaSugerida(f);
    $('botonNuevaMarca').classList.toggle('oculto', !permiso);
    $('botonNuevoTipo').classList.toggle('oculto', !permiso);
    if (!permiso) {
      $('filaNuevaMarca').classList.add('oculto');
      $('filaNuevoTipo').classList.add('oculto');
    }
    pintarVistaFicha(f);
  }

  /** "En el nombre dice «Lala»": mientras no haya marca (o, con permiso, mientras quede para revisar). */
  function pintarMarcaSugerida(f) {
    const permiso = !!inv.apruebaMult;
    const ver = !!f.marcaSugerida && (!f.marca || (permiso && f.marca === Ficha.OTRO));
    $('textoMarcaSugerida').classList.toggle('oculto', !ver);
    if (ver) {
      $('textoMarcaSugerida').textContent = 'En el nombre dice «' + f.marcaSugerida + '». ' + (permiso
        ? 'Si es la marca y no está en la lista, toca ＋ Nueva.' : 'Si no está en la lista, elige "Otro / Revisar".');
    }
  }

  function pintarVistaFicha(f) {
    const marcaUtil = f.marca && f.marca !== Ficha.NO_APLICA && f.marca !== Ficha.OTRO;
    const tipoUtil = f.tipo && f.tipo !== Ficha.NO_APLICA && f.tipo !== Ficha.OTRO;
    $('filaIncluirTipo').classList.toggle('oculto', !(marcaUtil && tipoUtil));
    const nombre = Ficha.nombre(f);
    $('textoNombreFicha').textContent = nombre || '—';
    const c = f.tipo ? Ficha.categoriaDe(f.tipo, inv.fichas.catalogo, inv.tipo) : null;
    $('textoCategoriaFicha').textContent = c ? 'Categoría: ' + c.codigo + ' ' + c.nombre : '';
    const revisar = f.marca === Ficha.OTRO || f.tipo === Ficha.OTRO;
    if (revisar) $('textoCategoriaFicha').textContent += (c ? ' · ' : '') + 'quedará para revisar';
  }

  /** Lee los campos de la ficha al producto actual. */
  function leerFicha() {
    const it = itemActual();
    if (!fichaActiva() || !it.ficha) return;
    const f = it.ficha;
    f.marca = $('campoMarca').value;
    pintarMarcaSugerida(f);
    f.tipo = $('campoTipo').value;
    f.variante = $('campoVariante').value.trim();
    if ($('campoUnidad').value === Ficha.NO_APLICA) {
      f.tamano = Ficha.NO_APLICA;
      f.unidad = '';
    } else {
      f.tamano = Ficha.numeroTamano($('campoTamano').value);
      f.unidad = $('campoUnidad').value;
    }
    f.incluirTipo = $('campoIncluirTipo').checked;
    $('campoTamano').disabled = f.tamano === Ficha.NO_APLICA;
    pintarVistaFicha(f);
    // Si ya se había guardado, el cambio se vuelve a mandar al servidor.
    if (it.fichaGuardada && !Ficha.falta(f)) Conteo.marcarCambio(inv, it);
    guardar();
  }

  function agregarMarcaNueva() {
    const m = Ficha.agregarMarca(inv.fichas.catalogo, $('campoNuevaMarca').value);
    if (!m) return aviso('Escribe la marca nueva.');
    $('campoNuevaMarca').value = '';
    $('filaNuevaMarca').classList.add('oculto');
    llenarSelectMarcas(m);
    leerFicha();
  }

  function agregarTipoNuevo() {
    if (!$('campoCategoriaTipo').value) return aviso('Elige la categoría del tipo nuevo.');
    const t = Ficha.agregarTipo(inv.fichas.catalogo, $('campoNuevoTipo').value, $('campoCategoriaTipo').value);
    if (!t) return aviso('Escribe el tipo nuevo.');
    $('campoNuevoTipo').value = '';
    $('filaNuevoTipo').classList.add('oculto');
    llenarSelectTipos(t);
    leerFicha();
  }

  function abrirNuevoTipo() {
    const sel = $('campoCategoriaTipo');
    sel.innerHTML = '';
    sel.appendChild(opcion('', '¿De qué categoría?'));
    inv.fichas.catalogo.categorias.forEach((c) => sel.appendChild(opcion(c.codigo, c.codigo + ' ' + c.nombre)));
    $('filaNuevoTipo').classList.toggle('oculto');
    $('campoNuevoTipo').focus();
  }

  /** Antes de guardar el conteo: la ficha debe estar completa. */
  function fichaLista() {
    const it = itemActual();
    if (!fichaActiva() || it.marca === Conteo.MARCA.N_ANULADO) return true;
    asegurarFicha(it);
    leerFicha();
    const falta = Ficha.falta(it.ficha);
    if (falta) {
      aviso('Ficha del producto: ' + falta);
      $('bloqueFicha').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return false;
    }
    it.fichaGuardada = true;
    return true;
  }

  /** Tarjeta "No cuadra": números, código de barras para BengalPOS y lo que marca ahora. */
  function pintarDiferencia(it) {
    $('textoEsperado').textContent = num(it.existencia);
    $('textoContaste').textContent = num(it.conteoFinal);
    $('textoDiferencia').textContent = conSigno(it.conteoFinal - it.existencia);
    dibujarBarras($('barrasMomento'), it);
    $('textoBarrasMomento').textContent = codigoPos(it) || '';
    $('campoSisMomento').value = it.sisFinal === null ? '' : it.sisFinal;
    $('campoNotaMomento').value = it.nota || '';
    $('bloqueNotaMomento').classList.toggle('oculto', !(it.sisFinal !== null && it.sisFinal > it.existencia) && !it.nota);
    errorVentana('errorSisMomento', '');
    $('resultadoMomento').innerHTML = it.sisFinal === null ? '' : textoResultado(it);
  }

  /** Código que se escanea en BengalPOS (el corregido si lo hay). */
  const codigoPos = (it) => String(it.codigoNuevo || it.codigo || '').trim();

  /** Dibuja el código de barras del producto para escanearlo con el lector de la caja. */
  function dibujarBarras(svg, it) {
    const codigo = codigoPos(it);
    svg.innerHTML = '';
    svg.classList.toggle('oculto', !codigo);
    if (!codigo || typeof JsBarcode === 'undefined') return;
    const opciones = { displayValue: false, height: 70, width: 2, margin: 6 };
    const formatos = /^\d{13}$/.test(codigo) ? ['EAN13', 'CODE128'] : /^\d{8}$/.test(codigo) ? ['EAN8', 'CODE128']
      : /^\d{12}$/.test(codigo) ? ['UPC', 'CODE128'] : ['CODE128'];
    for (const formato of formatos) {
      try {
        JsBarcode(svg, codigo, Object.assign({ format: formato }, opciones));
        return;
      } catch (e) {
        // Dígito verificador inválido para ese formato: se intenta con el siguiente.
      }
    }
    svg.classList.add('oculto');
  }

  /** "Cuadra ✓ / Faltan 3 / Sobran 2" con lo que marca el sistema. */
  function textoResultado(it) {
    const c = Conteo.calcular(it);
    const color = c.diferencia === 0 ? 'var(--exito)' : c.diferencia < 0 ? 'var(--error)' : 'var(--info)';
    const texto = c.diferencia === 0 ? 'Cuadra ✓' : c.diferencia < 0 ? 'Faltan ' + num(-c.diferencia) : 'Sobran ' + num(c.diferencia);
    const movimiento = c.vendidos === 0 ? '' : (c.vendidos > 0 ? '🛒 Se vendieron ' + num(c.vendidos) : '📦 Entraron ' + num(-c.vendidos)) + ' · ';
    return movimiento + '<span style="color:' + color + '">' + texto + '</span>';
  }

  /** "Guardar y siguiente" de la tarjeta No cuadra: guarda lo que marca BengalPOS ahora. */
  function guardarSisMomento() {
    const it = itemActual();
    const n = cantidadEscrita();
    if (n === null) return;
    if (!guardarDanadosActual(n)) return;
    const sis = $('campoSisMomento').value;
    if (sis.trim() === '') return errorVentana('errorSisMomento', 'Escribe cuánto marca BengalPOS.');
    // Si cambió la cantidad contada sin tocar "Guardar reconteo", se toma la nueva.
    if (it.conteoFinal === null || Math.abs(n - it.conteoFinal) > 0.0001) {
      Conteo.confirmarDiferencia(inv, it, n);
      if (it.estado !== Conteo.ESTADO.DIFERENCIA) {
        guardar();
        return avanzar();
      }
    } else if (!it.confirmado) {
      Conteo.confirmarDiferencia(inv, it, n);
    }
    it.confirmado = true;
    const r = Conteo.guardarCaja(inv, it, sis, $('campoNotaMomento').value, 'MOMENTO');
    if (!r.ok) {
      $('bloqueNotaMomento').classList.remove('oculto');
      return errorVentana('errorSisMomento', r.mensaje);
    }
    guardar();
    const c = Conteo.calcular(it);
    aviso(c.diferencia === 0 ? 'Cuadra con lo vendido ✓' : 'Guardado.', 'exito', 2);
    avanzar();
  }

  /** "Revisar al final": se acepta la cantidad y se revisa en BengalPOS al terminar. */
  function revisarAlFinal() {
    const n = cantidadEscrita();
    if (n === null) return;
    if (!guardarDanadosActual(n)) return;
    if (!Conteo.confirmarDiferencia(inv, itemActual(), n)) return;
    itemActual().confirmado = true;
    guardar();
    avanzar();
  }

  /** Guarda las piezas dañadas escritas en la tarjeta. false si hay un error. */
  function guardarDanadosActual(conteo) {
    const it = itemActual();
    if (it.nuevo && it.marca === Conteo.MARCA.N_ANULADO) return true;
    const r = Conteo.guardarDanados(inv, it, $('campoDanados').value, $('campoMotivoDanados').value, conteo);
    if (!r.ok) {
      $('bloqueDanados').classList.remove('oculto');
      aviso(r.mensaje);
      return false;
    }
    return true;
  }

  /** Multiplicadores (empaques) de un producto. */
  const multsDe = (it) => it.multiplicadores || (it.multiplicador ? [it.multiplicador] : []);

  /** Un campo por empaque (ej. "Caja de 24") más los sueltos; la app suma el total. */
  function pintarEmpaques(it) {
    const lista = multsDe(it);
    $('bloqueEmpaque').classList.toggle('oculto', lista.length === 0);
    $('camposEmpaque').innerHTML = lista.map((m, i) =>
      '<div class="fila-empaque"><label for="' + (i === 0 ? 'campoEmpaques' : 'campoEmpaques' + (i + 1)) + '">' +
      escapar(m.empaque) + ' de ' + num(m.unidades) + (m.pendiente ? ' <span class="tenue chico">(por aprobar)</span>' : '') +
      '</label><input id="' + (i === 0 ? 'campoEmpaques' : 'campoEmpaques' + (i + 1)) + '" data-empaque="' + i +
      '" type="number" inputmode="decimal" step="any" min="0" placeholder="0"></div>').join('');
    $('campoSueltos').value = '';
  }

  function irA(indice) {
    inv.indice = indice;
    guardar();
    ocultarAviso();
    pintarConteo();
  }

  /** Pasa al siguiente producto sin contar o avisa si ya no quedan. */
  function avanzar() {
    const i = Conteo.siguientePorContar(inv, inv.indice);
    // Ya no queda nada por contar (ni saltados): se pasa directo a la revisión final para enviar.
    if (i < 0) {
      if (Conteo.todoRecorrido(inv)) {
        mostrarCaja();
        aviso('¡Contaste todo! Ahora revisa y envía.', 'exito', 4);
      } else if (Conteo.soloQuedanCeros(inv) && Conteo.cerosPendientes(inv) > 0) {
        mostrarCeros();
        aviso('Listo lo que tiene existencia. Ahora revisa los de existencia 0.', 'exito', 5);
      } else {
        pintarConteo();
      }
      return;
    }
    irA(i);
    enfocarConteo();
  }

  /** Pone el cursor en la cantidad solo si el producto ya está verificado. */
  function enfocarConteo() {
    if (inv && Conteo.verificado(itemActual())) $('campoConteo').focus();
  }

  function cantidadEscrita() {
    const n = leerNumero($('campoConteo').value);
    if (n === null) aviso('Escribe una cantidad válida (0 o más).');
    return n;
  }

  function guardarConteo() {
    const n = cantidadEscrita();
    if (n === null) return;
    if (!Conteo.verificado(itemActual())) return aviso('Primero escanea el producto (o marca que no tiene código).');
    if (!fichaLista()) return;
    if (!guardarDanadosActual(n)) return;
    const res = Conteo.guardarConteo(inv, itemActual(), n);
    if (res.bloqueado) return aviso('Primero escanea el producto (o marca que no tiene código).');
    if (!res.coincide) itemActual().confirmado = false;
    guardar();
    if (itemActual().nuevo) {
      aviso('Cantidad guardada.', 'exito', 2);
      pintarConteo();
    } else if (res.coincide) {
      avanzar();
    } else {
      if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
      pintarConteo();
      $('alertaDiferencia').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function saltar() {
    Conteo.saltar(inv, itemActual());
    guardar();
    avanzar();
  }

  function calcularEmpaque() {
    const it = itemActual();
    const lista = multsDe(it);
    if (lista.length === 0) return;
    let total = leerNumero($('campoSueltos').value) || 0;
    lista.forEach((m, i) => {
      const campo = document.querySelector('[data-empaque="' + i + '"]');
      total += (campo ? leerNumero(campo.value) || 0 : 0) * m.unidades;
    });
    $('campoConteo').value = Conteo.redondear(total);
  }

  function irACaja() {
    if (!Conteo.todoRecorrido(inv)) return aviso('Todavía hay productos pendientes. Cuéntalos o toca "Saltar".');
    mostrarCaja();
  }

  async function salirDelInventario() {
    if (!inv) return;
    if (Conteo.todoRecorrido(inv)) {
      aviso('Ya contaste todo: no puedes salir sin enviar. Toca ✅ Terminar y enviar (o 🗑 Cancelar inventario).', 'aviso', 8);
      return;
    }
    if (!confirm('⚠ SALIR NO ENVÍA EL REPORTE.\n\n' +
      'Solo pausa el inventario. Si no lo terminas, en 24 horas llega a los jefes como INCOMPLETO.\n\n' +
      '¿Salir de todos modos?')) return;
    if (!inv) return;
    const restaurar = ocupado($('botonSalir'), 'Saliendo…');
    try {
      if (Conteo.hayPendientes(inv)) {
        if (!navigator.onLine) return aviso('Tienes conteos sin subir. Conéctate a internet antes de salir para no perderlos.');
        await sincronizarAhora();
        if (!inv) return;
        if (Conteo.hayPendientes(inv)) return aviso('No se pudieron subir todos los conteos. Intenta de nuevo en un momento.');
      }
      Almacen.borrarInventario();
      inv = null;
      iniciarSinInventario();
    } finally {
      restaurar();
    }
  }

  /* ======================================================================
     Menú ⋮: multiplicadores del producto en curso y pendientes por aprobar
     ====================================================================== */

  function abrirMenu() {
    if (!inv) return;
    const pend = $('botonMenuPendientes');
    pend.classList.toggle('oculto', !inv.apruebaMult);
    pend.textContent = '✅ Multiplicadores por aprobar' + (inv.multPendientes ? ' (' + inv.multPendientes + ')' : '');
    abrirVentana('ventanaMenu');
  }

  function abrirMult() {
    cerrarVentana('ventanaMenu');
    const it = itemActual();
    if (!(it.codigoNuevo || it.codigo)) return aviso('Este producto no tiene código: no se le puede poner multiplicador.');
    $('productoMult').textContent = it.producto + ' · ' + (it.codigoNuevo || it.codigo);
    pintarListaMult();
    formMult(null);
    abrirVentana('ventanaMult');
  }

  function pintarListaMult() {
    const lista = multsDe(itemActual());
    $('listaMult').innerHTML = lista.length === 0
      ? '<p class="tenue">Este producto no tiene multiplicadores.</p>'
      : lista.map((m) => '<div class="item-mult"><span><b>' + escapar(m.empaque) + '</b> de ' + num(m.unidades) +
        (m.pendiente ? ' <span class="etiqueta etiqueta-pendiente">por aprobar</span>' : '') + '</span>' +
        (m.id ? '<button class="boton-chico" data-cambiar="' + escapar(m.id) + '">Cambiar</button>' : '') + '</div>').join('');
  }

  /** Prepara el formulario para agregar uno nuevo (null) o cambiar uno existente. */
  function formMult(m) {
    ui.multCambio = m;
    $('tituloFormMult').textContent = m ? '✏️ Cambiar ' + m.empaque + ' de ' + num(m.unidades) : '＋ Agregar';
    $('campoMultEmpaque').value = m ? m.empaque : '';
    $('campoMultUnidades').value = m ? m.unidades : '';
    $('botonGuardarMult').textContent = m ? 'Guardar cambio' : 'Agregar';
    $('botonCancelarCambioMult').classList.toggle('oculto', !m);
    $('textoModoMult').textContent = inv.apruebaMult
      ? 'Se guarda fijo al momento para las 3 sucursales.'
      : 'Te sirve desde ya en este conteo. Queda por aprobar por un encargado.';
    errorVentana('errorMult', '');
  }

  /** Aplica la lista nueva de multiplicadores a todos los productos con ese código. */
  function aplicarMults(codigo, lista) {
    inv.items.forEach((x) => {
      if ((x.codigoNuevo || x.codigo) === codigo || x.codigo === codigo) {
        x.multiplicadores = lista;
        x.multiplicador = lista[0] || null;
      }
    });
    try { Almacen.guardarInventario(inv); } catch (e) { /* sin espacio */ }
  }

  async function guardarMult() {
    const empaque = $('campoMultEmpaque').value.trim();
    const unidades = leerNumero($('campoMultUnidades').value);
    if (!empaque) return errorVentana('errorMult', 'Escribe el empaque (ej. Caja).');
    if (unidades === null || unidades <= 1) return errorVentana('errorMult', 'Escribe cuántas piezas trae (más de 1).');
    if (!navigator.onLine) return errorVentana('errorMult', 'Necesitas internet para guardar el multiplicador.');
    if (Servidor.enMantenimiento()) return errorVentana('errorMult', 'La app está en mantenimiento. Intenta al terminar.');
    const restaurar = ocupado($('botonGuardarMult'), 'Guardando…');
    try {
      const r = await Servidor.llamar('multiplicador', {
        token: inv.token, idFila: itemActual().idFila, empaque, unidades,
        reemplaza: ui.multCambio ? ui.multCambio.id : ''
      }, 60);
      aplicarMults(r.codigo, r.multiplicadores);
      pintarListaMult();
      formMult(null);
      pintarEmpaques(itemActual());
      cerrarVentana('ventanaMult');
      aviso(r.fijo ? 'Multiplicador guardado ✓' : 'Listo. Ya lo puedes usar; queda por aprobar.', 'exito', 4);
    } catch (e) {
      if (Servidor.ERRORES_FINALES.includes(e.codigo)) {
        cerrarVentana('ventanaMult');
        inventarioTerminado(e.message);
      } else {
        errorVentana('errorMult', e.message);
      }
    } finally {
      restaurar();
    }
  }

  async function abrirPendientes() {
    cerrarVentana('ventanaMenu');
    if (!navigator.onLine) return aviso('Necesitas internet para ver los multiplicadores por aprobar.');
    $('listaPendientes').innerHTML = '<p class="tenue">Cargando…</p>';
    errorVentana('errorPendientes', '');
    abrirVentana('ventanaPendientes');
    try {
      const r = await Servidor.llamar('multPendientes', { token: inv.token }, 60);
      pintarPendientes(r.pendientes);
    } catch (e) {
      $('listaPendientes').innerHTML = '';
      errorVentana('errorPendientes', e.message);
    }
  }

  function pintarPendientes(lista) {
    inv.multPendientes = lista.length;
    $('puntoMenu').classList.toggle('oculto', !(inv.apruebaMult && inv.multPendientes > 0));
    $('listaPendientes').innerHTML = lista.length === 0
      ? '<p class="tenue">✓ No hay nada por aprobar.</p>'
      : lista.map((p) => '<div class="item-pendiente"><b>' + escapar(p.producto) + '</b>' +
        '<div class="tenue chico">' + escapar(p.codigo) + '</div>' +
        '<div style="margin-top:6px;font-size:16px">' + (p.antes ? '<s>' + escapar(p.antes) + '</s> → ' : '＋ ') +
        '<b>' + escapar(p.empaque) + ' de ' + num(p.unidades) + '</b></div>' +
        '<div class="tenue chico">' + escapar(p.por) + ' · ' + escapar(p.sucursal) + ' · ' + escapar(p.fecha) + '</div>' +
        '<div class="dos-columnas"><button class="boton boton-exito" data-resolver="' + escapar(p.id) + '" data-aprobar="1">✓ Aprobar</button>' +
        '<button class="boton boton-suave" data-resolver="' + escapar(p.id) + '" data-aprobar="0">✕ Rechazar</button></div></div>').join('');
  }

  async function resolverPendiente(id, aprobar, boton) {
    if (!aprobar && !confirm('¿Rechazar este multiplicador?')) return;
    const restaurar = ocupado(boton, aprobar ? 'Aprobando…' : 'Rechazando…');
    try {
      const r = await Servidor.llamar('resolverMult', { token: inv.token, id, aprobar }, 60);
      if (r.codigo) {
        aplicarMults(r.codigo, r.multiplicadores);
        pintarEmpaques(itemActual());
      }
      pintarPendientes(r.pendientes);
    } catch (e) {
      errorVentana('errorPendientes', e.message);
      restaurar();
    }
  }

  /* ======================================================================
     Cambiar PIN (pantalla de inicio)
     ====================================================================== */

  function abrirPin() {
    const empleados = (ui.sucursal && ui.sucursal.empleados) || [];
    if (empleados.length === 0) return aviso('No hay empleados registrados en esta sucursal.');
    $('campoPinEmpleado').innerHTML = empleados.map((n) => '<option>' + escapar(n) + '</option>').join('');
    if (ui.elegido && $('campoEmpleado').value) $('campoPinEmpleado').value = $('campoEmpleado').value;
    ['campoPinActual', 'campoPinNuevo', 'campoPinNuevo2'].forEach((id) => { $(id).value = ''; });
    errorVentana('errorPin', '');
    abrirVentana('ventanaPin');
  }

  async function guardarPin() {
    const empleado = $('campoPinEmpleado').value;
    const actual = $('campoPinActual').value.trim();
    const nuevo = $('campoPinNuevo').value.trim();
    const nuevo2 = $('campoPinNuevo2').value.trim();
    if (!actual) return errorVentana('errorPin', 'Escribe tu PIN actual.');
    if (!/^\d{4}$/.test(nuevo)) return errorVentana('errorPin', 'El PIN nuevo debe tener 4 números.');
    if (nuevo !== nuevo2) return errorVentana('errorPin', 'Los dos PIN nuevos no son iguales.');
    if (nuevo === '0000' || nuevo === '1234') return errorVentana('errorPin', 'Ese PIN es muy fácil de adivinar. Elige otro.');
    if (nuevo === actual) return errorVentana('errorPin', 'El PIN nuevo debe ser distinto al actual.');
    if (!navigator.onLine) return errorVentana('errorPin', 'Necesitas internet para cambiar el PIN.');
    const restaurar = ocupado($('botonGuardarPin'), 'Cambiando…');
    try {
      await Servidor.llamar('cambiarPin', { codigo: Almacen.codigoSucursal(), empleado, actual, nuevo }, 60);
      cerrarVentana('ventanaPin');
      aviso('PIN cambiado ✓ Usa el nuevo desde ahora.', 'exito', 6);
    } catch (e) {
      errorVentana('errorPin', e.message);
    } finally {
      restaurar();
    }
  }

  /* ======================================================================
     Cancelar inventario
     ====================================================================== */

  function abrirCancelar() {
    if (!inv) return;
    $('campoMotivoCancelar').value = '';
    errorVentana('errorCancelar', '');
    abrirVentana('ventanaCancelar');
  }

  async function cancelarInventario() {
    if (!inv) return;
    const motivo = $('campoMotivoCancelar').value.trim();
    if (motivo.length < 5) return errorVentana('errorCancelar', 'Escribe por qué lo cancelas.');
    if (!navigator.onLine) return errorVentana('errorCancelar', 'Necesitas internet para cancelar.');
    if (Servidor.enMantenimiento()) return errorVentana('errorCancelar', 'La app está en mantenimiento. Intenta al terminar.');
    const restaurar = ocupado($('botonConfirmarCancelar'), 'Cancelando…');
    try {
      await Servidor.llamar('cancelar', { token: inv.token, motivo }, 60);
      cerrarVentana('ventanaCancelar');
      Almacen.borrarInventario();
      inv = null;
      iniciarSinInventario();
      aviso('Inventario cancelado. Se avisó a los jefes.', 'exito', 6);
    } catch (e) {
      if (Servidor.ERRORES_FINALES.includes(e.codigo)) {
        cerrarVentana('ventanaCancelar');
        inventarioTerminado(e.message);
      } else {
        errorVentana('errorCancelar', e.message);
      }
    } finally {
      restaurar();
    }
  }

  /* ======================================================================
     Reportar producto dañado (sin inventario)
     ====================================================================== */

  function abrirDanado() {
    ['campoCodigoDanado', 'campoProductoDanado', 'campoCantidadDanado', 'campoDetalleDanado', 'campoSinFoto'].forEach((id) => { $(id).value = ''; });
    $('campoMotivoDanado').value = '';
    $('campoFotoDanado').value = '';
    ui.fotoDanado = '';
    ui.sinFotoDanado = false;
    $('vistaFotoDanado').classList.add('oculto');
    $('etiquetaFotoDanado').textContent = '📷 Tomar foto';
    $('bloqueSinFoto').classList.add('oculto');
    $('botonSinFotoDanado').classList.remove('oculto');
    $('bloqueNombreDanado').classList.toggle('oculto', !!inv);
    if (!inv) $('campoPersonaDanado').value = localStorage.getItem('goinv.ultimoNombre') || '';
    errorVentana('errorDanado', '');
    abrirVentana('ventanaDanado');
  }

  /** Con el código escrito o escaneado, busca el nombre del producto. */
  function buscarNombreDanado() {
    const codigo = $('campoCodigoDanado').value.trim();
    if (!codigo || $('campoProductoDanado').value.trim()) return;
    let nombre = '';
    if (inv) {
      const i = Conteo.buscarPorCodigo(inv, codigo);
      if (i >= 0) nombre = inv.items[i].producto;
      else {
        const d = Conteo.duenoDeCodigo(inv, codigo, null);
        if (d) nombre = d.producto;
      }
    }
    if (nombre) $('campoProductoDanado').value = nombre;
  }

  /** Reduce la foto (máx. 1024 px) para que pese poco y se envíe rápido. */
  function leerFoto(archivo) {
    return new Promise((resolver) => {
      const lector = new FileReader();
      lector.onload = () => {
        const img = new Image();
        img.onload = () => {
          const escala = Math.min(1, 1024 / Math.max(img.width, img.height));
          const lienzo = document.createElement('canvas');
          lienzo.width = Math.round(img.width * escala);
          lienzo.height = Math.round(img.height * escala);
          lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
          resolver(lienzo.toDataURL('image/jpeg', 0.6));
        };
        img.onerror = () => resolver('');
        img.src = lector.result;
      };
      lector.onerror = () => resolver('');
      lector.readAsDataURL(archivo);
    });
  }

  async function fotoDanadoElegida() {
    const archivo = $('campoFotoDanado').files[0];
    if (!archivo) return;
    ui.fotoDanado = await leerFoto(archivo);
    if (!ui.fotoDanado) return errorVentana('errorDanado', 'No se pudo leer la foto. Intenta de nuevo.');
    $('vistaFotoDanado').src = ui.fotoDanado;
    $('vistaFotoDanado').classList.remove('oculto');
    $('etiquetaFotoDanado').textContent = '📷 Tomar otra foto';
    ui.sinFotoDanado = false;
    $('bloqueSinFoto').classList.add('oculto');
    errorVentana('errorDanado', '');
  }

  function sinFotoDanado() {
    ui.sinFotoDanado = true;
    $('bloqueSinFoto').classList.remove('oculto');
    $('botonSinFotoDanado').classList.add('oculto');
    $('campoSinFoto').focus();
  }

  async function enviarDanado() {
    const persona = inv ? inv.empleado : $('campoPersonaDanado').value.trim();
    const codigo = $('campoCodigoDanado').value.trim();
    const producto = $('campoProductoDanado').value.trim();
    const cantidad = leerNumero($('campoCantidadDanado').value);
    const motivo = $('campoMotivoDanado').value;
    const detalle = $('campoDetalleDanado').value.trim();
    const sinFoto = $('campoSinFoto').value.trim();
    let error = '';
    if (!inv && persona.length < 3) error = 'Escribe tu nombre.';
    else if (!codigo && !producto) error = 'Escanea el código o escribe el producto.';
    else if (cantidad === null || cantidad <= 0) error = 'Escribe cuántas piezas están dañadas.';
    else if (!motivo) error = 'Elige qué pasó.';
    else if (motivo === 'Otro' && !detalle) error = 'Escribe qué pasó en "Detalle".';
    else if (!ui.fotoDanado && !ui.sinFotoDanado) error = 'Toma una foto del producto (o toca "No puedo tomar foto").';
    else if (!ui.fotoDanado && sinFoto.length < 3) error = 'Escribe por qué no hay foto.';
    if (error) return errorVentana('errorDanado', error);
    if (!inv) localStorage.setItem('goinv.ultimoNombre', persona);
    cerrarVentana('ventanaDanado');
    const r = await Reportes.agregarDanado({
      persona,
      codigoProducto: codigo,
      producto,
      cantidad,
      motivo: motivo + (detalle ? ': ' + detalle : ''),
      foto: ui.fotoDanado,
      sinFoto: ui.fotoDanado ? '' : sinFoto,
      inventario: inv ? inv.tipo + ' (' + inv.idSesion + ')' : ''
    });
    if (r.quedan === 0) aviso('Producto dañado reportado ✓', 'exito', 4);
    else if (r.error) aviso('No se pudo enviar: ' + r.error.mensaje + ' Se reintentará solo.', 'error', 10);
    else aviso('Guardado. Se enviará solo cuando haya internet.', 'exito', 5);
  }

  /* ======================================================================
     Ventana Buscar
     ====================================================================== */

  function abrirBuscar() {
    $('campoBuscar').value = '';
    cambiarFiltro('FALTAN');
    $('ventanaBuscar').classList.remove('oculto');
  }

  function cambiarFiltro(filtro) {
    ui.filtroBuscar = filtro;
    document.querySelectorAll('#ventanaBuscar .selector-op').forEach((b) => b.classList.toggle('activo', b.dataset.filtro === filtro));
    pintarBusqueda();
  }

  function pintarBusqueda() {
    const resultados = Conteo.filtrar(inv, $('campoBuscar').value, ui.filtroBuscar);
    const clases = { PENDIENTE: 'etiqueta-pendiente', OK: 'etiqueta-ok', DIFERENCIA: 'etiqueta-diferencia', SALTADO: 'etiqueta-saltado' };
    $('resultadosBuscar').innerHTML = resultados.length === 0
      ? '<p class="tenue">No hay productos que coincidan.</p>'
      : resultados.slice(0, 60).map(({ it, i }) =>
        '<button class="resultado" data-indice="' + i + '"><b>' + escapar(it.producto) + '</b><br>' +
        '<span class="tenue chico">' + escapar(it.codigo || 'Sin código') + '</span> ' +
        '<span class="etiqueta ' + clases[it.estado] + '">' + it.estado + '</span></button>').join('') +
        (resultados.length > 60 ? '<p class="tenue chico">Escribe más letras para ver el resto…</p>' : '');
  }

  /* ======================================================================
     Ventana Escáner (ir a un producto, verificar el de la pantalla o leer el código de un [N])
     ====================================================================== */

  function abrirEscaner(modo) {
    ui.modoEscaner = modo || 'IR';
    const titulos = {
      IR: 'Ir a un producto',
      VERIFICAR: 'Verificar: ' + (inv ? itemActual().producto : ''),
      N: 'Código del producto no listado',
      DANADO: 'Código del producto dañado'
    };
    $('tituloEscaner').textContent = titulos[ui.modoEscaner];
    $('campoCodigoManual').value = '';
    $('botonFlash').classList.add('oculto');
    $('botonFlash').textContent = '🔦 Encender flash';
    const sinCamara = inv && inv.sinCamara && ui.modoEscaner !== 'DANADO';
    $('visorCamara').classList.toggle('oculto', !!sinCamara);
    $('textoEscaner').textContent = sinCamara
      ? 'Este inventario se cuenta sin cámara: escribe el código completo.'
      : 'Apunta la cámara trasera al código de barras.';
    abrirVentana('ventanaEscaner');
    if (sinCamara) {
      $('campoCodigoManual').focus();
      return;
    }
    Escaner.iniciar('visorCamara', (codigo) => {
      cerrarEscaner();
      codigoLeido(codigo);
    }, (mensaje) => {
      $('textoEscaner').textContent = mensaje;
    }, (hayFlash) => {
      $('botonFlash').classList.toggle('oculto', !hayFlash);
    });
  }

  async function cambiarFlash() {
    const encendido = await Escaner.cambiarFlash();
    $('botonFlash').textContent = encendido ? '🔦 Apagar flash' : '🔦 Encender flash';
  }

  /** Sin cámara: verificar tecleando los últimos 4 dígitos. */
  function verificarUltimos4() {
    const r = Conteo.verificarUltimos4(inv, itemActual(), $('campoUltimos4').value);
    if (!r.ok) return errorVentana('errorUltimos4', r.mensaje);
    guardar();
    pintarConteo();
    aviso('Código correcto ✓ Ya puedes contar.', 'exito', 3);
    enfocarConteo();
  }

  /** Sin cámara: contar sin verificar el código. */
  function saltarVerificacion() {
    Conteo.saltarVerificacion(inv, itemActual());
    guardar();
    pintarConteo();
    enfocarConteo();
  }

  /** A medio conteo: la cámara no funciona o no se puede usar. */
  function dejarDeUsarCamara() {
    if (!confirm('¿Seguir este inventario sin cámara? Verificarás tecleando los últimos 4 dígitos del código, ' +
      'y en el reporte quedará que se contó sin cámara.')) return;
    inv.sinCamara = true;
    guardar();
    pintarConteo();
    sincronizarAhora();
  }

  function cerrarEscaner() {
    Escaner.detener();
    cerrarVentana('ventanaEscaner');
  }

  function codigoLeido(codigo) {
    if (ui.modoEscaner === 'VERIFICAR') verificarCodigo(codigo);
    else if (ui.modoEscaner === 'N') $('campoNCodigo').value = codigo;
    else if (ui.modoEscaner === 'DANADO') {
      $('campoCodigoDanado').value = codigo;
      buscarNombreDanado();
    }
    else irACodigo(codigo);
  }

  /** "Ir a producto": salta al producto del código. Escanearlo ya cuenta como verificado. */
  function irACodigo(codigo) {
    const i = Conteo.buscarPorCodigo(inv, codigo);
    if (i >= 0) {
      Conteo.marcarVerificado(inv, inv.items[i]);
      irA(i);
      enfocarConteo();
      return;
    }
    const dueno = Conteo.duenoDeCodigo(inv, codigo, null);
    if (dueno) return aviso('El código ' + codigo + ' es de "' + dueno.producto + '" (' + dueno.departamento + '), no de este inventario.');
    if (esAud()) {
      abrirAgregarN(codigo);
      return;
    }
    aviso('El código ' + codigo + ' no está en este inventario.');
  }

  /** Compara el código escaneado con el producto de la pantalla. */
  function verificarCodigo(codigo) {
    const it = itemActual();
    const res = Conteo.compararCodigo(inv, it, codigo);
    ui.codigoPendiente = String(codigo).trim();
    if (res.resultado === 'COINCIDE') {
      Conteo.marcarVerificado(inv, it);
      guardar();
      pintarConteo();
      aviso('Código correcto ✓ Ya puedes contar.', 'exito', 3);
      enfocarConteo();
    } else if (res.resultado === 'OTRO') {
      Conteo.registrarCodigoDeOtro(inv, it, codigo, res.producto);
      guardar();
      $('otroCodigo').textContent = ui.codigoPendiente;
      $('otroProducto').textContent = res.producto;
      $('otroDepartamento').textContent = 'Departamento: ' + res.departamento;
      $('otroEsperado').textContent = it.producto;
      abrirVentana('ventanaOtro');
    } else if (res.resultado === 'NO_COINCIDE') {
      if (esAud()) {
        $('ncEscaneado').textContent = ui.codigoPendiente;
        $('ncProducto').textContent = it.producto;
        $('ncRegistrado').textContent = it.codigo || 'ningún código';
        abrirVentana('ventanaNoCoincide');
      } else {
        $('nlCodigo').textContent = ui.codigoPendiente;
        $('nlProducto').textContent = it.producto;
        $('nlProducto2').textContent = it.producto;
        $('campoNlNombre').value = '';
        errorVentana('nlError', '');
        $('nlPaso1').classList.remove('oculto');
        $('nlPaso2').classList.add('oculto');
        abrirVentana('ventanaNoListado');
        $('campoNlNombre').focus();
      }
    }
  }

  function marcarSinCodigo() {
    Conteo.marcarSinCodigo(inv, itemActual());
    guardar();
    pintarConteo();
    enfocarConteo();
  }

  /* ---- Diario: reportar producto no listado ---- */
  function enviarNoListado() {
    const r = Conteo.reportarNoListado(inv, itemActual(), ui.codigoPendiente, $('campoNlNombre').value);
    if (!r.ok) return errorVentana('nlError', r.mensaje);
    guardar();
    $('nlPaso1').classList.add('oculto');
    $('nlPaso2').classList.remove('oculto');
  }

  /* ---- Auditoría: código que no coincide ---- */
  function corregirCodigo() {
    Conteo.corregirCodigo(inv, itemActual(), ui.codigoPendiente);
    guardar();
    cerrarVentana('ventanaNoCoincide');
    pintarConteo();
    aviso('Código corregido [C]. Ya puedes contar.', 'exito', 3);
    enfocarConteo();
  }

  /* ---- Auditoría: producto no listado [N] ---- */
  function abrirAgregarN(codigo) {
    $('campoNNombre').value = '';
    $('campoNCodigo').value = codigo || '';
    $('campoNCantidad').value = '';
    errorVentana('nError', '');
    abrirVentana('ventanaAgregarN');
    $('campoNNombre').focus();
  }

  function guardarNoListado() {
    const r = Conteo.agregarNoListado(inv, {
      producto: $('campoNNombre').value, codigo: $('campoNCodigo').value, cantidad: $('campoNCantidad').value
    });
    if (!r.ok) return errorVentana('nError', r.mensaje);
    guardar();
    cerrarVentana('ventanaAgregarN');
    pintarConteo();
    aviso('Producto no listado agregado [N]. Lo encuentras en Buscar → Todos.', 'exito', 4);
  }

  function anularNoListado() {
    if (!confirm('¿Quitar "' + itemActual().producto + '"? Úsalo solo si lo agregaste por error.')) return;
    Conteo.anularNoListado(inv, itemActual());
    guardar();
    pintarConteo();
  }

  /* ---------- 2.6: auditoría, productos con existencia 0 ---------- */

  function mostrarCeros() {
    inv.pantalla = 'ceros';
    guardar();
    barraSuperior('Existencia 0', inv.tipo + ' · ' + inv.sucursal);
    mostrar('pantallaCeros');
    pintarCeros();
  }

  function pintarCeros() {
    const items = Conteo.itemsCero(inv);
    const faltan = Conteo.cerosPendientes(inv);
    $('textoCerosFaltan').innerHTML = faltan
      ? '<b>' + faltan + '</b> de ' + items.length + ' por revisar.'
      : '✓ Todos revisados.';
    $('botonCerosListo').classList.toggle('oculto', faltan > 0);
    $('listaCeros').innerHTML = items.length === 0
      ? '<div class="alerta aviso-exito">✓ No quedan productos de existencia 0 sin contar.</div>'
      : items.map((it) => {
        const id = escapar(it.idFila);
        const marcado = Conteo.CAUSAS.includes(it.marca);
        return '<div class="item-cero' + (marcado ? ' listo' : '') + '">' +
          '<strong>' + escapar(it.producto) + '</strong>' +
          '<div class="tenue chico">Código: ' + escapar(it.codigo || '—') + '</div>' +
          (marcado
            ? '<div class="marcado"><span>' + escapar(TEXTO_CAUSA[it.marca]) + '</span>' +
              '<button class="boton-enlace" data-cero="cambiar" data-id="' + id + '">Cambiar</button></div>'
            : '<div class="botones-cero">' +
              '<button class="si" data-cero="contar" data-id="' + id + '">✓ Sí está</button>' +
              '<button data-cero="SIN_EXISTENCIA" data-id="' + id + '">No hay</button></div>');
      }).join('');
  }

  function clicCeros(e) {
    const b = e.target.closest('[data-cero]');
    if (!b) return;
    const it = inv.items.find((x) => x.idFila === b.dataset.id);
    if (!it) return;
    const accion = b.dataset.cero;
    if (accion === 'contar') {
      if (it.marca) Conteo.asignarCausa(inv, it, '', '');
      guardar();
      irA(inv.items.indexOf(it));
      mostrarConteo();
      return;
    }
    const r = Conteo.asignarCausa(inv, it, accion === 'cambiar' ? '' : accion, '');
    if (!r.ok) return aviso(r.mensaje);
    guardar();
    pintarCeros();
  }

  /* ======================================================================
     5. Revisión en caja y cierre
     ====================================================================== */

  function mostrarCaja() {
    inv.pantalla = 'caja';
    guardar();
    barraSuperior('Revisar y enviar', inv.tipo + ' · ' + inv.sucursal);
    $('textoHoraCarga').textContent = inv.horaCarga;
    mostrar('pantallaCaja');
    pintarCaja();
    pintarNoEncontrados();
  }

  /* ---- Auditoría: causa de los productos no encontrados ---- */
  function pintarNoEncontrados() {
    const items = Conteo.itemsNoEncontrados(inv);
    $('bloqueNoEncontrados').classList.toggle('oculto', items.length === 0);
    const nuevos = Conteo.itemsNoListados(inv);
    $('listaNoEncontrados').innerHTML = items.map((it) => {
      const id = escapar(it.idFila);
      const causa = ui.causaTemporal[it.idFila] || it.marca;
      const opcion = (valor) => '<label class="opcion-causa"><input type="radio" name="causa-' + id + '" data-ne="causa" data-id="' + id +
        '" value="' + valor + '"' + (causa === valor ? ' checked' : '') + '> ' + TEXTO_CAUSA[valor] + '</label>';
      let otro = '';
      if (causa === 'OTRO_NOMBRE') {
        const elegido = it.detalleMarca;
        const esDeLista = nuevos.some((n) => n.producto === elegido);
        otro = '<label>¿Con qué nombre está?</label>' +
          (nuevos.length
            ? '<select data-ne="otro" data-id="' + id + '"><option value="">Elige…</option>' +
              nuevos.map((n) => '<option' + (n.producto === elegido ? ' selected' : '') + '>' + escapar(n.producto) + '</option>').join('') +
              '<option value="__texto"' + (elegido && !esDeLista ? ' selected' : '') + '>Otro (escribir)</option></select>'
            : '') +
          '<input type="text" maxlength="200" data-ne="texto" data-id="' + id + '" placeholder="Nombre con el que está"' +
          (nuevos.length && (esDeLista || !elegido) ? ' class="oculto"' : '') +
          ' value="' + (esDeLista ? '' : escapar(elegido)) + '">';
      }
      return '<div class="item-noenc' + (Conteo.CAUSAS.includes(it.marca) ? ' listo' : '') + '" id="ne-' + id + '">' +
        '<strong>' + escapar(it.producto) + '</strong>' +
        '<div class="tenue chico">Código: ' + escapar(it.codigo || '—') + ' · El sistema decía: <b>' + num(it.existencia) + '</b></div>' +
        '<div class="opciones-causa">' + opcion('SIN_EXISTENCIA') + opcion('OTRO_NOMBRE') + opcion('D') + '</div>' + otro + '</div>';
    }).join('');
    actualizarBotonCerrar();
  }

  function cambioNoEncontrado(e) {
    const el = e.target;
    const idFila = el.dataset.id;
    const it = inv.items.find((x) => x.idFila === idFila);
    if (!it) return;
    if (el.dataset.ne === 'causa') {
      if (el.value === 'OTRO_NOMBRE') {
        ui.causaTemporal[idFila] = 'OTRO_NOMBRE';
        if (it.marca !== 'OTRO_NOMBRE') Conteo.asignarCausa(inv, it, '', '');
      } else {
        delete ui.causaTemporal[idFila];
        Conteo.asignarCausa(inv, it, el.value, '');
      }
    } else if (el.dataset.ne === 'otro') {
      if (el.value === '__texto' || el.value === '') {
        Conteo.asignarCausa(inv, it, '', '');
        ui.causaTemporal[idFila] = 'OTRO_NOMBRE';
        pintarNoEncontrados();
        const campo = document.querySelector('[data-ne="texto"][data-id="' + idFila + '"]');
        if (campo && el.value === '__texto') {
          campo.classList.remove('oculto');
          campo.focus();
        }
        guardar();
        return;
      }
      Conteo.asignarCausa(inv, it, 'OTRO_NOMBRE', el.value);
    } else if (el.dataset.ne === 'texto') {
      const r = Conteo.asignarCausa(inv, it, el.value.trim() ? 'OTRO_NOMBRE' : '', el.value);
      if (!r.ok) return;
    }
    guardar();
    pintarNoEncontrados();
  }

  function pintarCaja() {
    const items = Conteo.itemsCaja(inv);
    $('listaCaja').innerHTML = items.length === 0
      ? '<div class="alerta aviso-exito">✓ Todo cuadró. Ya puedes enviar.</div>'
      : items.map((it) => {
        const id = escapar(it.idFila);
        return '<div class="item-caja" id="caja-' + id + '">' +
          '<strong>' + escapar(it.producto) + '</strong>' +
          '<div class="codigo-pos"><svg data-barras="' + id + '"></svg><div class="tenue chico">' + escapar(codigoPos(it) || 'Sin código') + '</div></div>' +
          '<div class="tenue chico" style="margin:4px 0 10px">Contaste <b>' + num(it.conteoFinal) + '</b> · Sistema al cargar <b>' +
          num(it.existencia) + '</b>' + (it.revision === 'MOMENTO' ? ' · <b>ya revisado ✓</b>' : '') + '</div>' +
          '<label>¿Cuánto marca BengalPOS ahora?</label>' +
          '<input type="number" inputmode="decimal" step="any" min="0" data-caja="sis" data-id="' + id + '" value="' +
          (it.sisFinal === null ? '' : it.sisFinal) + '">' +
          '<label>Nota (si marca más que antes)</label>' +
          '<input type="text" maxlength="200" data-caja="nota" data-id="' + id + '" value="' + escapar(it.nota) +
          '" placeholder="Ej. entró mercancía">' +
          '<div class="resultado-caja" id="res-' + id + '"></div></div>';
      }).join('');
    items.forEach((it) => {
      const svg = document.querySelector('[data-barras="' + CSS.escape(it.idFila) + '"]');
      if (svg) dibujarBarras(svg, it);
      pintarResultadoCaja(it);
    });
    actualizarBotonCerrar();
  }

  function pintarResultadoCaja(it, mensajeError) {
    const caja = $('caja-' + it.idFila);
    const res = $('res-' + it.idFila);
    if (!caja) return;
    const listo = it.sisFinal !== null && !mensajeError;
    caja.classList.toggle('listo', listo);
    if (mensajeError) {
      res.innerHTML = '<span style="color:var(--error)">' + escapar(mensajeError) + '</span>';
    } else if (listo) {
      res.innerHTML = textoResultado(it);
    } else {
      res.textContent = '';
    }
  }

  /** Guarda la revisión de un producto cuando el usuario termina de escribir. */
  function guardarCaja(idFila) {
    const it = inv.items.find((x) => x.idFila === idFila);
    const sis = document.querySelector('[data-caja="sis"][data-id="' + idFila + '"]').value;
    const nota = document.querySelector('[data-caja="nota"][data-id="' + idFila + '"]').value;
    if (sis.trim() === '') return;
    const r = Conteo.guardarCaja(inv, it, sis, nota, it.revision === 'MOMENTO' && it.sisFinal !== null ? 'MOMENTO' : 'FINAL');
    if (r.ok) guardar();
    pintarResultadoCaja(it, r.ok ? null : r.mensaje);
    actualizarBotonCerrar();
  }

  function actualizarBotonCerrar() {
    const faltanCaja = Conteo.itemsCaja(inv).filter((it) => it.sisFinal === null).length;
    const faltanCausa = Conteo.itemsNoEncontrados(inv).filter((it) => !Conteo.CAUSAS.includes(it.marca)).length;
    let requisito = '';
    if (!navigator.onLine) requisito = 'Necesitas internet para cerrar el inventario.';
    else if (Servidor.enMantenimiento()) requisito = 'La app está en mantenimiento. Podrás cerrar cuando termine.';
    else if (faltanCaja > 0) requisito = 'Falta revisar en BengalPOS ' + faltanCaja + (faltanCaja === 1 ? ' producto.' : ' productos.');
    else if (faltanCausa > 0) requisito = 'Falta indicar por qué no se encontraron ' + faltanCausa + (faltanCausa === 1 ? ' producto.' : ' productos.');
    $('textoRequisitoCierre').textContent = requisito;
    $('botonCerrar').disabled = !navigator.onLine || Servidor.enMantenimiento();
  }

  async function cerrarInventario() {
    if (!Conteo.cajaCompleta(inv)) {
      const pendiente = Conteo.itemsCaja(inv).find((it) => it.sisFinal === null || (it.sisFinal > it.existencia && !it.nota));
      if (pendiente) $('caja-' + pendiente.idFila).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return aviso('Escribe cuánto marca BengalPOS en cada producto de la lista.');
    }
    if (!Conteo.listoParaCerrar(inv)) {
      const sinCausa = Conteo.itemsNoEncontrados(inv).find((it) => !Conteo.CAUSAS.includes(it.marca));
      if (sinCausa) $('ne-' + sinCausa.idFila).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return aviso('Indica por qué no se encontró cada producto de la lista "Productos no encontrados".');
    }
    if (!navigator.onLine) return aviso('Necesitas internet para cerrar el inventario.');

    const r = Conteo.resumen(inv);
    const sinContar = esAud() ? 0 : r.faltan;
    const pregunta = (sinContar > 0 ? '⚠ ' + sinContar + ' productos saltados quedarán SIN CONTAR en el reporte.\n\n' : '') +
      '¿Enviar el reporte a los jefes? Ya no podrás cambiarlo.';
    if (!confirm(pregunta)) return;

    const restaurar = ocupado($('botonCerrar'), 'Enviando…');
    const enviado = Conteo.paquete(inv);
    try {
      const res = await Servidor.llamar('cerrar', { token: inv.token, lineas: enviado.lineas, eventos: enviado.eventos, fichas: enviado.fichas,
        sinCamara: !!inv.sinCamara }, 120);
      Almacen.borrarInventario();
      inv = null;
      $('textoResultadoCierre').innerHTML = '📄 <b>' + escapar(res.nombrePdf) + '</b><br><br>📧 ' + escapar(res.correo);
      barraSuperior('GoInventory', 'Inventario cerrado');
      mostrar('pantallaListo');
    } catch (e) {
      if (Servidor.ERRORES_FINALES.includes(e.codigo)) inventarioTerminado(e.message);
      else aviso(e.message);
    } finally {
      restaurar();
    }
  }

  /* ======================================================================
     Ayuda
     ====================================================================== */

  function abrirAyuda() {
    const a = AYUDA[ui.pantalla] || AYUDA.pantallaSucursal;
    $('tituloAyuda').textContent = a.titulo;
    $('contenidoAyuda').innerHTML = a.html + '<p class="chico tenue" style="margin-top:14px">¿Algo falló? Toca <b>!</b> arriba.</p>';
    $('textoVersion').textContent = 'GoInventory ' + VERSION_APP;
    $('ventanaAyuda').classList.remove('oculto');
  }

  /* ======================================================================
     Reportar problema, mejora o comentario
     ====================================================================== */

  async function abrirReporte() {
    // La imagen se toma ANTES de abrir la ventana, para que muestre la pantalla donde estaba.
    const boton = $('botonReportar');
    boton.disabled = true;
    ui.capturaReporte = await Reportes.capturar();
    boton.disabled = false;
    $('campoReporte').value = '';
    errorVentana('repError', '');
    cambiarTipoReporte('PROBLEMA');
    $('casillaCaptura').checked = !!ui.capturaReporte;
    $('casillaCaptura').disabled = !ui.capturaReporte;
    $('vistaCaptura').classList.toggle('oculto', !ui.capturaReporte);
    if (ui.capturaReporte) $('vistaCaptura').src = ui.capturaReporte;
    const n = Reportes.pendientes();
    const fallo = Reportes.ultimoFallo();
    $('textoReportesPendientes').textContent = (n > 0 ? n + ' reporte(s) esperando para enviarse.' : '') +
      (fallo ? ' Último error del servidor: ' + fallo.mensaje : '');
    abrirVentana('ventanaReporte');
  }

  function cambiarTipoReporte(tipo) {
    ui.tipoReporte = tipo;
    document.querySelectorAll('#ventanaReporte .selector-op').forEach((b) => b.classList.toggle('activo', b.dataset.tiporep === tipo));
  }

  async function enviarReporte() {
    const mensaje = $('campoReporte').value.trim();
    if (mensaje.length < 5) return errorVentana('repError', 'Escribe qué pasó o qué te gustaría mejorar.');
    cerrarVentana('ventanaReporte');
    const r = await Reportes.agregar({
      tipo: ui.tipoReporte,
      mensaje: mensaje,
      captura: $('casillaCaptura').checked ? ui.capturaReporte : ''
    });
    if (r.quedan === 0) aviso('Reporte enviado. ¡Gracias!', 'exito', 4);
    else if (r.error) aviso('No se pudo enviar el reporte: ' + r.error.mensaje + ' Se guardó en el teléfono y se reintentará solo.', 'error', 10);
    else aviso('Reporte guardado. Se enviará solo cuando haya internet.', 'exito', 4);
  }

  /** Lo que acompaña a cada reporte para saber dónde estaba la persona. */
  function contextoReporte() {
    return {
      persona: inv ? inv.empleado : '',
      inventario: inv ? inv.tipo + ' · ' + inv.sucursal + ' (' + inv.idSesion + ')' : (ui.sucursal ? ui.sucursal.sucursal : ''),
      pantalla: ui.pantalla || ''
    };
  }

  /* ======================================================================
     Arranque
     ====================================================================== */

  /** Muestra la sucursal o su lista de inventarios; luego, si se indica, un aviso. */
  async function iniciarSinInventario(mensaje) {
    const codigo = Almacen.codigoSucursal();
    // Se sale de la pantalla de conteo DE INMEDIATO: mientras se conecta, sus
    // botones ya no deben poder tocarse (el inventario ya no está).
    mostrarSucursal();
    if (codigo) {
      $('campoCodigo').value = codigo;
      await conectar(codigo, true);
    }
    if (mensaje) aviso(mensaje);
  }

  function enlazarEventos() {
    $('botonAyuda').onclick = abrirAyuda;
    $('botonReportar').onclick = abrirReporte;
    document.querySelectorAll('#ventanaReporte .selector-op').forEach((b) => { b.onclick = () => cambiarTipoReporte(b.dataset.tiporep); });
    $('botonEnviarReporte').onclick = enviarReporte;
    document.querySelectorAll('[data-cerrar]').forEach((b) => {
      b.onclick = () => $(b.dataset.cerrar).classList.add('oculto');
    });

    // Sucursal
    $('botonConectar').onclick = () => {
      const codigo = $('campoCodigo').value.trim().toUpperCase();
      if (!codigo) return aviso('Escribe el código de sucursal.');
      conectar(codigo, false);
    };
    $('campoCodigo').onkeydown = (e) => { if (e.key === 'Enter') $('botonConectar').click(); };

    // Inventarios
    $('botonCambiarSucursal').onclick = () => {
      Almacen.olvidarSucursal();
      $('campoCodigo').value = '';
      mostrarSucursal();
    };
    $('botonActualizar').onclick = () => conectar(Almacen.codigoSucursal(), false);
    $('listaInventarios').onclick = (e) => {
      const b = e.target.closest('.item-inventario');
      if (b) elegirInventario(b.dataset.id);
    };
    document.querySelectorAll('#bloqueQuien .selector-op').forEach((b) => { b.onclick = () => cambiarModo(b.dataset.modo); });
    $('botonEntrar').onclick = () => entrar();
    $('botonConCamara').onclick = () => entrar(true);
    $('botonSinCamaraInicio').onclick = () => entrar(false);

    // Bloqueo
    $('botonDesbloquear').onclick = desbloquear;
    $('campoDesbloqueo').onkeydown = (e) => { if (e.key === 'Enter') desbloquear(); };

    // Conteo
    $('botonGuardar').onclick = guardarConteo;
    ['campoMarca', 'campoTipo', 'campoUnidad', 'campoIncluirTipo'].forEach((id) => { $(id).onchange = leerFicha; });
    ['campoVariante', 'campoTamano'].forEach((id) => { $(id).oninput = leerFicha; });
    $('botonVarianteNA').onclick = () => { $('campoVariante').value = Ficha.NO_APLICA; leerFicha(); };
    $('botonNuevaMarca').onclick = () => { $('filaNuevaMarca').classList.toggle('oculto'); $('campoNuevaMarca').focus(); };
    $('botonAgregarMarca').onclick = agregarMarcaNueva;
    $('botonNuevoTipo').onclick = abrirNuevoTipo;
    $('botonAgregarTipo').onclick = agregarTipoNuevo;
    $('campoConteo').onkeydown = (e) => { if (e.key === 'Enter') guardarConteo(); };
    $('botonSisMomento').onclick = guardarSisMomento;
    $('botonRevisarFinal').onclick = revisarAlFinal;
    $('campoSisMomento').onkeydown = (e) => { if (e.key === 'Enter') guardarSisMomento(); };
    $('campoSisMomento').oninput = () => {
      const v = leerNumero($('campoSisMomento').value);
      const it = itemActual();
      errorVentana('errorSisMomento', '');
      if (v !== null && v > it.existencia) $('bloqueNotaMomento').classList.remove('oculto');
    };
    $('botonMostrarDanados').onclick = () => {
      $('bloqueDanados').classList.remove('oculto');
      $('botonMostrarDanados').classList.add('oculto');
      $('campoDanados').focus();
    };
    $('botonCancelarInv').onclick = abrirCancelar;
    $('botonCancelarInv2').onclick = abrirCancelar;
    $('botonConfirmarCancelar').onclick = cancelarInventario;
    $('botonDanado').onclick = abrirDanado;
    $('botonEscanearDanado').onclick = () => abrirEscaner('DANADO');
    $('campoCodigoDanado').onchange = buscarNombreDanado;
    $('campoFotoDanado').onchange = fotoDanadoElegida;
    $('botonSinFotoDanado').onclick = sinFotoDanado;
    $('botonEnviarDanado').onclick = enviarDanado;
    $('botonSaltar').onclick = saltar;
    $('botonAnterior').onclick = () => irA(Math.max(0, inv.indice - 1));
    $('botonSiguiente').onclick = () => irA(Math.min(inv.items.length - 1, inv.indice + 1));
    $('camposEmpaque').oninput = calcularEmpaque;
    $('campoSueltos').oninput = calcularEmpaque;
    $('botonMenu').onclick = abrirMenu;
    $('botonMenuMult').onclick = abrirMult;
    $('botonMenuPendientes').onclick = abrirPendientes;
    $('botonGuardarMult').onclick = guardarMult;
    $('botonCancelarCambioMult').onclick = () => formMult(null);
    $('listaMult').onclick = (e) => {
      const b = e.target.closest('[data-cambiar]');
      if (b) formMult(multsDe(itemActual()).find((m) => m.id === b.dataset.cambiar) || null);
    };
    $('listaPendientes').onclick = (e) => {
      const b = e.target.closest('[data-resolver]');
      if (b) resolverPendiente(b.dataset.resolver, b.dataset.aprobar === '1', b);
    };
    $('botonCambiarPin').onclick = abrirPin;
    $('botonGuardarPin').onclick = guardarPin;
    $('botonIrCaja').onclick = irACaja;
    $('botonIrCeros').onclick = mostrarCeros;
    $('listaCeros').addEventListener('click', clicCeros);
    $('botonCerosVolver').onclick = mostrarConteo;
    $('botonCerosListo').onclick = () => {
      if (Conteo.todoRecorrido(inv)) mostrarCaja(); else avanzar();
    };
    $('botonSalir').onclick = salirDelInventario;

    // Buscar
    $('botonBuscar').onclick = abrirBuscar;
    $('campoBuscar').oninput = pintarBusqueda;
    document.querySelectorAll('#ventanaBuscar .selector-op').forEach((b) => { b.onclick = () => cambiarFiltro(b.dataset.filtro); });
    $('resultadosBuscar').onclick = (e) => {
      const b = e.target.closest('.resultado');
      if (!b) return;
      $('ventanaBuscar').classList.add('oculto');
      irA(Number(b.dataset.indice));
    };

    // Escáner
    $('botonEscanear').onclick = () => abrirEscaner('IR');
    $('botonCerrarEscaner').onclick = cerrarEscaner;
    $('botonCodigoManual').onclick = () => {
      const c = $('campoCodigoManual').value.trim();
      if (!c) return;
      cerrarEscaner();
      codigoLeido(c);
    };
    $('campoCodigoManual').onkeydown = (e) => { if (e.key === 'Enter') $('botonCodigoManual').click(); };

    // Verificación del código
    $('botonVerificar').onclick = () => abrirEscaner('VERIFICAR');
    $('botonSinCodigo').onclick = () => {
      if (confirm('¿Confirmas que "' + itemActual().producto + '" no tiene código de barras?')) marcarSinCodigo();
    };
    $('botonSinCodigo2').onclick = $('botonSinCodigo').onclick;
    $('botonSinCamara').onclick = dejarDeUsarCamara;
    $('botonVerificar4').onclick = verificarUltimos4;
    $('campoUltimos4').onkeydown = (e) => { if (e.key === 'Enter') verificarUltimos4(); };
    $('botonSaltarVerif').onclick = saltarVerificacion;
    $('botonFlash').onclick = cambiarFlash;
    $('botonNlCancelar').onclick = () => cerrarVentana('ventanaNoListado');
    $('botonOtroReescanear').onclick = () => { cerrarVentana('ventanaOtro'); abrirEscaner('VERIFICAR'); };
    $('botonNcCorregir').onclick = corregirCodigo;
    $('botonNcEsOtro').onclick = () => { cerrarVentana('ventanaNoCoincide'); abrirAgregarN(ui.codigoPendiente); };
    $('botonNcReescanear').onclick = () => { cerrarVentana('ventanaNoCoincide'); abrirEscaner('VERIFICAR'); };
    $('botonNlEnviar').onclick = enviarNoListado;
    $('campoNlNombre').onkeydown = (e) => { if (e.key === 'Enter') enviarNoListado(); };
    $('botonNlReescanear').onclick = () => { cerrarVentana('ventanaNoListado'); abrirEscaner('VERIFICAR'); };
    $('botonNlSinCodigo').onclick = () => { cerrarVentana('ventanaNoListado'); marcarSinCodigo(); };

    // Productos no listados [N] (auditoría)
    $('botonAgregarN').onclick = () => abrirAgregarN('');
    $('botonNEscanear').onclick = () => abrirEscaner('N');
    $('botonNGuardar').onclick = guardarNoListado;
    $('botonAnularN').onclick = anularNoListado;
    $('listaNoEncontrados').addEventListener('change', cambioNoEncontrado);

    // Caja (los campos se crean dinámicamente; se escucha en el contenedor)
    $('listaCaja').addEventListener('change', (e) => {
      if (e.target.dataset.caja) guardarCaja(e.target.dataset.id);
    });
    $('botonCerrar').onclick = cerrarInventario;
    $('botonVolverConteo').onclick = mostrarConteo;
    $('botonInicio').onclick = () => iniciarSinInventario();

    // Conexión
    window.addEventListener('online', () => { actualizarConexion(); sincronizarAhora(); Reportes.enviarPendientes(); });
    window.addEventListener('offline', actualizarConexion);
    setInterval(() => {
      sincronizarAhora();
      Reportes.enviarPendientes();
      // En mantenimiento se pregunta cada 30 s si ya terminó (aunque no haya nada que subir).
      if (navigator.onLine && Servidor.enMantenimiento()) Servidor.llamar('ping', {}, 20).catch(() => {});
    }, 30000);

    // Al salir de la app se anota la hora; al volver se decide si pedir PIN.
    document.addEventListener('visibilitychange', () => {
      if (!inv) return;
      if (document.visibilityState === 'hidden') {
        Almacen.marcarActividad();
      } else if (necesitaBloqueo() && ui.pantalla !== 'pantallaBloqueo') {
        cerrarEscaner();
        mostrarBloqueo();
      }
    });
  }

  /**
   * Un inventario que se empezó con la versión 2.0 (antes de actualizar)
   * no trae los campos nuevos: se completan para que siga funcionando.
   */
  function prepararGuardado(i) {
    i.modo = i.modo || 'DIARIO';
    i.sinCamara = !!i.sinCamara;
    i.catalogo = i.catalogo || {};
    i.items.forEach((it) => {
      if (it.verificacion === undefined) it.verificacion = '';
      if (it.codigoNuevo === undefined) it.codigoNuevo = '';
      if (it.marca === undefined) it.marca = '';
      if (it.detalleMarca === undefined) it.detalleMarca = '';
      it.nuevo = !!it.nuevo;
    });
  }

  function iniciar() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    Reportes.configurar(contextoReporte);
    Servidor.alCambiarMantenimiento(cambioMantenimiento);
    enlazarEventos();
    actualizarConexion();

    inv = Almacen.inventario();
    if (inv) prepararGuardado(inv);
    if (!inv) return iniciarSinInventario();
    if (caducado(inv)) {
      return inventarioTerminado(textoCaducado(inv));
    }
    if (conteoTerminado()) {
      setTimeout(() => aviso('Ya contaste todo, pero el inventario de ' + inv.tipo + ' NO se ha enviado. ' +
        'Toca ✅ Terminar y enviar → 📤 Enviar reporte.', 'aviso', 12), 300);
    }
    if (necesitaBloqueo()) return mostrarBloqueo();
    retomar();
  }

  iniciar();
})();

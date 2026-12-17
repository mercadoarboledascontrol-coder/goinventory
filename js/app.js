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

  /** true si ya pasó la hora de vencimiento (medianoche, o 48 h en auditoría). */
  const caducado = (i) => Date.now() >= i.vence;
  const esAud = () => inv && Conteo.esAuditoria(inv);

  function textoCaducado(i) {
    return Conteo.esAuditoria(i)
      ? 'La auditoría de ' + i.tipo + ' venció. Los jefes recibirán el reporte incompleto.'
      : 'El inventario de ' + i.tipo + ' caducó a la medianoche. Los jefes recibirán el reporte incompleto.';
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
        (i.modo === 'AUDITORIA'
          ? '<span class="etiqueta etiqueta-auditoria">AUDITORÍA · vence ' + escapar(i.vence) + '</span><br>' : '') +
        i.totalProductos + ' productos · cargado ' + escapar(i.cargado) + '<br>' +
        (i.empleado
          ? '<span class="etiqueta etiqueta-saltado">Lo cuenta: ' + escapar(i.empleado) + '</span>'
          : '<span class="etiqueta etiqueta-ok">Disponible</span>') +
        '</button>').join('');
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
      aviso('Inventario descargado. Ya puedes contar aunque no tengas internet.', 'exito', 4);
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
    if (inv.pantalla === 'caja') mostrarCaja(); else mostrarConteo();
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
    barraSuperior(inv.tipo + ' · ' + inv.sucursal, (esAud() ? 'AUDITORÍA · ' : '') + inv.empleado);
    $('botonAgregarN').classList.toggle('oculto', !esAud());
    mostrar('pantallaConteo');
    pintarConteo();
  }

  function pintarConteo() {
    const it = itemActual();
    const r = Conteo.resumen(inv);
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

    $('bloqueEmpaque').classList.toggle('oculto', !it.multiplicador);
    $('campoEmpaques').value = '';
    $('campoSueltos').value = '';
    if (it.multiplicador) {
      $('etiquetaEmpaque').textContent = it.multiplicador.empaque + ' de ' + it.multiplicador.unidades + ' + sueltos';
    }

    $('campoConteo').value = it.conteoFinal === null ? '' : it.conteoFinal;

    // La existencia del sistema solo se muestra después del primer conteo (conteo a ciegas).
    const conDif = it.estado === Conteo.ESTADO.DIFERENCIA;
    $('alertaDiferencia').classList.toggle('oculto', !conDif);
    $('botonConfirmar').classList.toggle('oculto', !conDif);
    $('botonGuardar').textContent = conDif ? 'Guardar reconteo' : 'Guardar y siguiente';
    $('botonSaltar').classList.toggle('oculto', it.estado !== Conteo.ESTADO.PENDIENTE || it.nuevo);
    if (conDif) {
      $('textoEsperado').textContent = num(it.existencia);
      $('textoDiferencia').textContent = conSigno(it.conteoFinal - it.existencia);
    }
    $('botonAnterior').disabled = inv.indice === 0;
    $('botonSiguiente').disabled = inv.indice === inv.items.length - 1;
    const anterior = inv.items[inv.indice - 1];
    const siguiente = inv.items[inv.indice + 1];
    $('nombreAnterior').textContent = anterior ? anterior.producto : '';
    $('nombreSiguiente').textContent = siguiente ? siguiente.producto : '';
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
    if (i < 0) {
      pintarConteo();
      aviso('¡Contaste todos los productos! Toca "Terminar conteo y revisar en caja".', 'exito');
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
    const res = Conteo.guardarConteo(inv, itemActual(), n);
    if (res.bloqueado) return aviso('Primero escanea el producto (o marca que no tiene código).');
    guardar();
    if (itemActual().nuevo) {
      aviso('Cantidad guardada.', 'exito', 2);
      pintarConteo();
    } else if (res.coincide) {
      avanzar();
    } else {
      if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
      pintarConteo();
      $('alertaDiferencia').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function confirmarDiferencia() {
    const n = cantidadEscrita();
    if (n === null) return;
    if (!Conteo.confirmarDiferencia(inv, itemActual(), n)) return;
    guardar();
    avanzar();
  }

  function saltar() {
    Conteo.saltar(inv, itemActual());
    guardar();
    avanzar();
  }

  function calcularEmpaque() {
    const it = itemActual();
    if (!it.multiplicador) return;
    const empaques = leerNumero($('campoEmpaques').value) || 0;
    const sueltos = leerNumero($('campoSueltos').value) || 0;
    $('campoConteo').value = Conteo.redondear(empaques * it.multiplicador.unidades + sueltos);
  }

  function irACaja() {
    const r = Conteo.resumen(inv);
    const sinCausa = r.faltan - r.conCausa;
    const pregunta = esAud()
      ? 'Te faltan ' + sinCausa + ' productos sin contar. En la siguiente pantalla tendrás que indicar por qué no se encontraron. ¿Continuar? Podrás regresar.'
      : 'Te faltan ' + r.faltan + ' productos sin contar. ¿Ir a la revisión en caja de todos modos? Podrás regresar.';
    if ((esAud() ? sinCausa : r.faltan) > 0 && !confirm(pregunta)) return;
    mostrarCaja();
  }

  async function salirDelInventario() {
    if (!confirm('Saldrás de este inventario en este teléfono. Podrás retomarlo después entrando otra vez con tus datos. ¿Salir?')) return;
    if (Conteo.hayPendientes(inv)) {
      if (!navigator.onLine) return aviso('Tienes conteos sin subir. Conéctate a internet antes de salir para no perderlos.');
      await sincronizarAhora();
      if (inv && Conteo.hayPendientes(inv)) return aviso('No se pudieron subir todos los conteos. Intenta de nuevo en un momento.');
    }
    Almacen.borrarInventario();
    inv = null;
    iniciarSinInventario();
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
      N: 'Código del producto no listado'
    };
    $('tituloEscaner').textContent = titulos[ui.modoEscaner];
    $('campoCodigoManual').value = '';
    $('botonFlash').classList.add('oculto');
    $('botonFlash').textContent = '🔦 Encender flash';
    const sinCamara = inv && inv.sinCamara;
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

  /* ======================================================================
     5. Revisión en caja y cierre
     ====================================================================== */

  function mostrarCaja() {
    inv.pantalla = 'caja';
    guardar();
    barraSuperior('Revisión en caja', inv.tipo + ' · ' + inv.sucursal);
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
      ? '<div class="alerta aviso-exito">Ningún producto tuvo diferencia. Ya puedes cerrar el inventario.</div>'
      : items.map((it) => {
        const id = escapar(it.idFila);
        return '<div class="item-caja" id="caja-' + id + '">' +
          '<strong>' + escapar(it.producto) + '</strong>' +
          '<div class="tenue chico" style="margin:4px 0 10px">Código: ' + escapar(it.codigo || '—') +
          ' · Contaste: <b>' + num(it.conteoFinal) + '</b> · Al cargar el sistema decía: <b>' + num(it.existencia) + '</b></div>' +
          '<label>¿Cuántos marca ahora el sistema?</label>' +
          '<input type="number" inputmode="decimal" step="any" min="0" data-caja="sis" data-id="' + id + '" value="' +
          (it.sisFinal === null ? '' : it.sisFinal) + '">' +
          '<label>Nota (obligatoria si marca más que al cargar)</label>' +
          '<input type="text" maxlength="200" data-caja="nota" data-id="' + id + '" value="' + escapar(it.nota) +
          '" placeholder="Ej. entró mercancía">' +
          '<div class="resultado-caja" id="res-' + id + '"></div></div>';
      }).join('');
    items.forEach((it) => pintarResultadoCaja(it));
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
      const c = Conteo.calcular(it);
      const color = c.diferencia === 0 ? 'var(--exito)' : c.diferencia < 0 ? 'var(--error)' : 'var(--info)';
      const texto = c.diferencia === 0 ? 'Cuadra ✓' : c.diferencia < 0 ? 'Faltan ' + num(-c.diferencia) : 'Sobran ' + num(c.diferencia);
      const movimiento = c.vendidos >= 0 ? 'Se vendieron ' + num(c.vendidos) : 'Entraron ' + num(-c.vendidos);
      res.innerHTML = movimiento + ' · Resultado: <span style="color:' + color + '">' + texto + '</span>';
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
    const r = Conteo.guardarCaja(inv, it, sis, nota);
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
    else if (faltanCaja > 0) requisito = 'Falta revisar en caja ' + faltanCaja + (faltanCaja === 1 ? ' producto.' : ' productos.');
    else if (faltanCausa > 0) requisito = 'Falta indicar por qué no se encontraron ' + faltanCausa + (faltanCausa === 1 ? ' producto.' : ' productos.');
    $('textoRequisitoCierre').textContent = requisito;
    $('botonCerrar').disabled = !navigator.onLine || Servidor.enMantenimiento();
  }

  async function cerrarInventario() {
    if (!Conteo.cajaCompleta(inv)) {
      const pendiente = Conteo.itemsCaja(inv).find((it) => it.sisFinal === null || (it.sisFinal > it.existencia && !it.nota));
      if (pendiente) $('caja-' + pendiente.idFila).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return aviso('Completa la revisión en caja de todos los productos de la lista.');
    }
    if (!Conteo.listoParaCerrar(inv)) {
      const sinCausa = Conteo.itemsNoEncontrados(inv).find((it) => !Conteo.CAUSAS.includes(it.marca));
      if (sinCausa) $('ne-' + sinCausa.idFila).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return aviso('Indica por qué no se encontró cada producto de la lista "Productos no encontrados".');
    }
    if (!navigator.onLine) return aviso('Necesitas internet para cerrar el inventario.');

    const r = Conteo.resumen(inv);
    const pregunta = esAud()
      ? '¿Cerrar este departamento de la auditoría? Se generará el PDF y una hoja para que los jefes corrijan, ' +
        'se guardarán en la carpeta de auditoría y se enviarán a los jefes. Ya no podrás modificarlo.'
      : (r.faltan > 0 ? 'Quedan ' + r.faltan + ' productos SIN CONTAR y aparecerán así en el reporte.\n\n' : '') +
        '¿Cerrar el inventario? Se generará el PDF, se guardará en Drive y se enviará a los jefes. Ya no podrás modificarlo.';
    if (!confirm(pregunta)) return;

    const restaurar = ocupado($('botonCerrar'), 'Generando reporte…');
    const enviado = Conteo.paquete(inv);
    try {
      const res = await Servidor.llamar('cerrar', { token: inv.token, lineas: enviado.lineas, eventos: enviado.eventos, sinCamara: !!inv.sinCamara }, 120);
      Almacen.borrarInventario();
      inv = null;
      $('textoResultadoCierre').innerHTML = 'El reporte <b>' + escapar(res.nombrePdf) + '</b> se guardó en Drive.<br><br>' + escapar(res.correo);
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
    $('contenidoAyuda').innerHTML = a.html + '<hr><p class="chico"><b>¿Algo falló o tienes una idea?</b> ' +
      'Toca el botón <b>!</b> de arriba para reportarlo. Se manda con una imagen de la pantalla.</p>';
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
    if (codigo) await conectar(codigo, true); else mostrarSucursal();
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
    $('campoConteo').onkeydown = (e) => { if (e.key === 'Enter') guardarConteo(); };
    $('botonConfirmar').onclick = confirmarDiferencia;
    $('botonSaltar').onclick = saltar;
    $('botonAnterior').onclick = () => irA(Math.max(0, inv.indice - 1));
    $('botonSiguiente').onclick = () => irA(Math.min(inv.items.length - 1, inv.indice + 1));
    $('campoEmpaques').oninput = calcularEmpaque;
    $('campoSueltos').oninput = calcularEmpaque;
    $('botonIrCaja').onclick = irACaja;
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
    if (necesitaBloqueo()) return mostrarBloqueo();
    retomar();
  }

  iniciar();
})();

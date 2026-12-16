/**
 * GoInventory · app.js
 * Controla las pantallas y conecta los botones con las reglas (conteo.js),
 * el guardado local (almacen.js) y el servidor (servidor.js).
 *
 * Flujo: Sucursal → Inventarios → Conteo → Caja → Listo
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
    filtroBuscar: 'FALTAN'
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

  /** true si ya pasó la medianoche del día en que se cargó el inventario. */
  const caducado = (i) => Date.now() >= i.vence;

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
    const ind = $('indicadorConexion');
    ind.textContent = enLinea ? 'En línea' : 'Sin conexión';
    ind.classList.toggle('sin-red', !enLinea);
    if (ui.pantalla === 'pantallaCaja') actualizarBotonCerrar();
  }

  function actualizarPendientesSync() {
    if (!inv) return;
    const n = Object.keys(inv.pendientes).length;
    $('textoPendientesSync').textContent = n === 0 ? '✓ Todo subido' : n + ' por subir';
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
      inventarioTerminado('El inventario de ' + inv.tipo + ' caducó a la medianoche. Los jefes recibirán el reporte incompleto.');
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

  async function entrar() {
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

    const restaurar = ocupado($('botonEntrar'), 'Descargando inventario…');
    try {
      const r = await Servidor.llamar('entrar', datos, 60);
      inv = Conteo.preparar(r.inventario);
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
    barraSuperior(inv.tipo + ' · ' + inv.sucursal, inv.empleado);
    mostrar('pantallaConteo');
    pintarConteo();
  }

  function pintarConteo() {
    const it = itemActual();
    const r = Conteo.resumen(inv);
    $('textoProgreso').textContent = r.contados + ' de ' + r.total + ' contados';
    $('barraProgreso').style.width = (r.total ? (r.contados / r.total) * 100 : 0) + '%';
    $('textoPosicion').textContent = 'Producto ' + (inv.indice + 1) + ' de ' + r.total;
    actualizarPendientesSync();

    const etiquetas = {
      PENDIENTE: ['PENDIENTE', 'etiqueta-pendiente'],
      OK: ['CUADRA ✓', 'etiqueta-ok'],
      DIFERENCIA: ['DIFERENCIA', 'etiqueta-diferencia'],
      SALTADO: ['SALTADO', 'etiqueta-saltado']
    };
    const [textoEtiqueta, claseEtiqueta] = etiquetas[it.estado];
    $('etiquetaEstado').textContent = textoEtiqueta + (it.veces > 0 ? ' · recontado ' + it.veces + 'x' : '');
    $('etiquetaEstado').className = 'etiqueta ' + claseEtiqueta;
    $('textoProducto').textContent = it.producto;
    $('textoCodigo').textContent = it.codigo ? 'Código: ' + it.codigo : 'Sin código';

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
    $('botonSaltar').classList.toggle('oculto', it.estado !== Conteo.ESTADO.PENDIENTE);
    if (conDif) {
      $('textoEsperado').textContent = num(it.existencia);
      $('textoDiferencia').textContent = conSigno(it.conteoFinal - it.existencia);
    }
    $('botonAnterior').disabled = inv.indice === 0;
    $('botonSiguiente').disabled = inv.indice === inv.items.length - 1;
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
    $('campoConteo').focus();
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
    guardar();
    if (res.coincide) {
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
    Conteo.confirmarDiferencia(inv, itemActual(), n);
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
    if (r.faltan > 0 && !confirm('Te faltan ' + r.faltan + ' productos sin contar. ¿Ir a la revisión en caja de todos modos? Podrás regresar.')) return;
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
     Ventana Escáner
     ====================================================================== */

  function abrirEscaner() {
    $('campoCodigoManual').value = '';
    $('textoEscaner').textContent = 'Apunta la cámara trasera al código de barras.';
    $('ventanaEscaner').classList.remove('oculto');
    Escaner.iniciar('visorCamara', (codigo) => {
      cerrarEscaner();
      irACodigo(codigo);
    }, (mensaje) => {
      $('textoEscaner').textContent = mensaje;
    });
  }

  function cerrarEscaner() {
    Escaner.detener();
    $('ventanaEscaner').classList.add('oculto');
  }

  function irACodigo(codigo) {
    const i = Conteo.buscarPorCodigo(inv, codigo);
    if (i < 0) {
      aviso('El código ' + codigo + ' no está en este inventario.');
      return;
    }
    irA(i);
    $('campoConteo').focus();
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
    let requisito = '';
    if (!navigator.onLine) requisito = 'Necesitas internet para cerrar el inventario.';
    else if (faltanCaja > 0) requisito = 'Falta revisar en caja ' + faltanCaja + (faltanCaja === 1 ? ' producto.' : ' productos.');
    $('textoRequisitoCierre').textContent = requisito;
    $('botonCerrar').disabled = !navigator.onLine;
  }

  async function cerrarInventario() {
    if (!Conteo.cajaCompleta(inv)) {
      const pendiente = Conteo.itemsCaja(inv).find((it) => it.sisFinal === null || (it.sisFinal > it.existencia && !it.nota));
      if (pendiente) $('caja-' + pendiente.idFila).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return aviso('Completa la revisión en caja de todos los productos de la lista.');
    }
    if (!navigator.onLine) return aviso('Necesitas internet para cerrar el inventario.');

    const r = Conteo.resumen(inv);
    const pregunta = (r.faltan > 0 ? 'Quedan ' + r.faltan + ' productos SIN CONTAR y aparecerán así en el reporte.\n\n' : '') +
      '¿Cerrar el inventario? Se generará el PDF, se guardará en Drive y se enviará a los jefes. Ya no podrás modificarlo.';
    if (!confirm(pregunta)) return;

    const restaurar = ocupado($('botonCerrar'), 'Generando reporte…');
    const enviado = Conteo.paquete(inv);
    try {
      const res = await Servidor.llamar('cerrar', { token: inv.token, lineas: enviado.lineas, eventos: enviado.eventos }, 120);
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
    $('contenidoAyuda').innerHTML = a.html;
    $('textoVersion').textContent = 'GoInventory ' + VERSION_APP;
    $('ventanaAyuda').classList.remove('oculto');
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
    $('botonEntrar').onclick = entrar;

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
    $('botonEscanear').onclick = abrirEscaner;
    $('botonCerrarEscaner').onclick = cerrarEscaner;
    $('botonCodigoManual').onclick = () => {
      const c = $('campoCodigoManual').value.trim();
      if (!c) return;
      cerrarEscaner();
      irACodigo(c);
    };

    // Caja (los campos se crean dinámicamente; se escucha en el contenedor)
    $('listaCaja').addEventListener('change', (e) => {
      if (e.target.dataset.caja) guardarCaja(e.target.dataset.id);
    });
    $('botonCerrar').onclick = cerrarInventario;
    $('botonVolverConteo').onclick = mostrarConteo;
    $('botonInicio').onclick = () => iniciarSinInventario();

    // Conexión
    window.addEventListener('online', () => { actualizarConexion(); sincronizarAhora(); });
    window.addEventListener('offline', actualizarConexion);
    setInterval(sincronizarAhora, 30000);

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

  function iniciar() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    enlazarEventos();
    actualizarConexion();

    inv = Almacen.inventario();
    if (!inv) return iniciarSinInventario();
    if (caducado(inv)) {
      return inventarioTerminado('El inventario de ' + inv.tipo + ' caducó a la medianoche. Los jefes recibirán el reporte incompleto.');
    }
    if (necesitaBloqueo()) return mostrarBloqueo();
    retomar();
  }

  iniciar();
})();

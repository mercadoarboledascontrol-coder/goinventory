/**
 * ============================================================================
 *  GoInventory · Inventario.gs
 *  Recibe del teléfono los conteos, revisiones en caja, verificaciones de
 *  código y marcas de auditoría hechos sin conexión, y los guarda en
 *  2_Detalle y 3_Bitacora. Es seguro recibir lo mismo
 *  dos veces: los productos se sobrescriben y los eventos repetidos se
 *  ignoran por su ID.
 * ============================================================================
 */

/**
 * API "sincronizar".
 * @param {{token:string, lineas:Object[], eventos:Object[]}} datos
 */
function apiSincronizar(datos) {
  return conBloqueo_(() => {
    const sesion = sesionDesdeToken_(datos.token);
    return guardarAvance_(sesion, datos.lineas || [], datos.eventos || []);
  });
}

/**
 * Escribe el avance de un inventario. Debe llamarse dentro de conBloqueo_.
 * Solo reescribe las filas que cambiaron. En auditoría también crea las
 * filas de los productos no listados [N] que se agregaron en el teléfono.
 * @return {{lineas:number, eventos:number}} Cuántos registros se guardaron.
 */
function guardarAvance_(sesion, lineas, eventos) {
  const idSesion = texto_(sesion.datos[COL_SES.ID]);
  const esAud = esAuditoria_(sesion.datos);
  const hojaDet = hoja_(HOJAS.DETALLE);
  const numCol = ENCABEZADOS.DETALLE.length;
  const filas = leerFilas_(hojaDet, numCol);

  const indices = {};
  let ordenMax = 0;
  filas.forEach((r, i) => {
    if (texto_(r[COL_DET.SESION]) !== idSesion) return;
    indices[texto_(r[COL_DET.ID])] = i;
    ordenMax = Math.max(ordenMax, Number(r[COL_DET.ORDEN]) || 0);
  });

  const modificadas = [];
  const nuevas = [];
  lineas.forEach((l) => {
    const id = texto_(l.idFila);
    let i = indices[id];
    if (i === undefined) {
      // Producto no listado que se agregó en el teléfono (solo auditoría).
      if (!esAud || !l.nuevo || id.indexOf(idSesion + '-N') !== 0) return;
      const fila = filaNoListado_(id, idSesion, l.nuevo, ++ordenMax);
      filas.push(fila);
      i = filas.length - 1;
      indices[id] = i;
      nuevas.push(fila);
    } else {
      modificadas.push(i);
    }
    aplicarLinea_(filas[i], l, esAud);
  });

  if (modificadas.length > 0) escribirFilas_(hojaDet, filas, modificadas, numCol, COLUMNAS_CODIGO_DET);
  if (nuevas.length > 0) anexarFilas_(hojaDet, nuevas, COLUMNAS_CODIGO_DET);

  const nuevosEventos = registrarEventos_(sesion.datos, filas, indices, eventos);
  return { lineas: modificadas.length + nuevas.length, eventos: nuevosEventos };
}

/** Fila nueva de 2_Detalle para un producto no listado [N]. */
function filaNoListado_(idFila, idSesion, nuevo, orden) {
  const fila = new Array(ENCABEZADOS.DETALLE.length).fill('');
  fila[COL_DET.ID] = idFila;
  fila[COL_DET.SESION] = idSesion;
  fila[COL_DET.PRODUCTO] = texto_(nuevo.producto).slice(0, 150) || 'Producto sin nombre';
  fila[COL_DET.CODIGO] = codigo_(nuevo.codigo).slice(0, 60);
  fila[COL_DET.EXISTENCIA] = 0;
  fila[COL_DET.VECES] = 0;
  fila[COL_DET.ESTADO] = ESTADO_LINEA.PENDIENTE;
  fila[COL_DET.ORDEN] = orden;
  fila[COL_DET.MARCA] = MARCA.N;
  return fila;
}

/**
 * Copia en la fila de 2_Detalle el estado que manda el teléfono. Las cuentas
 * (vendidos y diferencia real) se recalculan aquí para que siempre cuadren.
 */
function aplicarLinea_(fila, l, esAud) {
  const existencia = numero_(fila[COL_DET.EXISTENCIA]) || 0;
  const positivo = (v) => {
    const n = numero_(v);
    return n === null || n < 0 ? null : redondear_(n);
  };
  const conteoIni = positivo(l.conteoInicial);
  const conteoFin = positivo(l.conteoFinal);
  const sisFinal = positivo(l.sisFinal);
  const estado = Object.keys(ESTADO_LINEA).includes(l.estado) ? l.estado : ESTADO_LINEA.PENDIENTE;
  const calc = calcularLinea_(existencia, conteoFin, sisFinal);

  fila[COL_DET.CONTEO_INI] = conteoIni === null ? '' : conteoIni;
  fila[COL_DET.CONTEO_FIN] = conteoFin === null ? '' : conteoFin;
  fila[COL_DET.SIS_FINAL] = sisFinal === null ? '' : sisFinal;
  fila[COL_DET.VENDIDOS] = sisFinal === null ? '' : calc.vendidos;
  fila[COL_DET.DIF_REAL] = calc.diferencia === null ? '' : calc.diferencia;
  fila[COL_DET.VECES] = Math.max(0, Math.floor(Number(l.veces) || 0));
  fila[COL_DET.NOTA] = texto_(l.nota).slice(0, 300);
  fila[COL_DET.ESTADO] = estado;
  fila[COL_DET.HORA] = l.hora ? new Date(l.hora) : '';

  // Verificación del código (todos los inventarios).
  if (l.verificacion !== undefined) {
    const ver = texto_(l.verificacion);
    fila[COL_DET.VERIFICACION] = Object.keys(VERIFICACION).includes(ver) ? ver : '';
    fila[COL_DET.COD_NUEVO] = ver === VERIFICACION.CORREGIDO && esAud ? codigo_(l.codigoNuevo).slice(0, 60) : '';
  }

  // Marcas de auditoría. Un producto no listado solo puede quedar como N o N_ANULADO,
  // y uno del catálogo nunca puede volverse N.
  if (esAud && l.marca !== undefined) {
    const actual = texto_(fila[COL_DET.MARCA]);
    const esNuevo = actual === MARCA.N || actual === MARCA.N_ANULADO;
    let marca = texto_(l.marca);
    if (!Object.keys(MARCA).includes(marca)) marca = '';
    if (esNuevo && marca !== MARCA.N_ANULADO) marca = MARCA.N;
    if (!esNuevo && (marca === MARCA.N || marca === MARCA.N_ANULADO)) marca = '';
    fila[COL_DET.MARCA] = marca;
    fila[COL_DET.DET_MARCA] = marca === MARCA.OTRO_NOMBRE ? texto_(l.detalleMarca).slice(0, 200) : '';
  }
}

/**
 * Cuentas de un producto (la misma fórmula que usa la app):
 *  - vendidos   = existencia inicial − lo que marca el sistema al revisar en caja
 *  - diferencia = lo contado − lo que debería haber (sistema al revisar, o inicial)
 */
function calcularLinea_(existencia, conteoFinal, sisFinal) {
  const referencia = sisFinal === null ? existencia : sisFinal;
  return {
    referencia: referencia,
    vendidos: sisFinal === null ? 0 : redondear_(existencia - sisFinal),
    diferencia: conteoFinal === null ? null : redondear_(conteoFinal - referencia)
  };
}

/** Agrega a 3_Bitacora los eventos que aún no estén registrados. */
function registrarEventos_(filaSesion, filasDetalle, indices, eventos) {
  if (eventos.length === 0) return 0;
  const idSesion = texto_(filaSesion[COL_SES.ID]);
  const hojaBit = hoja_(HOJAS.BITACORA);
  const existentes = {};
  leerFilas_(hojaBit, ENCABEZADOS.BITACORA.length).forEach((b) => {
    if (texto_(b[COL_BIT.SESION]) === idSesion) existentes[texto_(b[COL_BIT.ID_EVENTO])] = true;
  });

  const tipos = Object.keys(EVENTOS);
  const nuevas = [];
  eventos.forEach((ev) => {
    const id = texto_(ev.id);
    const i = indices[texto_(ev.idFila)];
    if (!id || existentes[id] || i === undefined || !tipos.includes(ev.tipo)) return;
    existentes[id] = true;
    const prod = filasDetalle[i];
    nuevas.push([
      ev.ts ? new Date(ev.ts) : new Date(),
      idSesion,
      texto_(filaSesion[COL_SES.SUCURSAL]),
      texto_(filaSesion[COL_SES.EMPLEADO]),
      codigo_(prod[COL_DET.CODIGO]),
      texto_(prod[COL_DET.PRODUCTO]),
      ev.tipo,
      ev.anterior === null || ev.anterior === undefined ? '' : ev.anterior,
      ev.nuevo === null || ev.nuevo === undefined ? '' : ev.nuevo,
      texto_(ev.detalle).slice(0, 300),
      id
    ]);
  });
  // Valor anterior/nuevo como texto: en los eventos de códigos guardan un código de barras.
  anexarFilas_(hojaBit, nuevas, [COL_BIT.CODIGO, COL_BIT.ANTERIOR, COL_BIT.NUEVO]);

  // Los productos no listados del inventario diario también van al informe de reportes.
  const noListados = nuevas.filter((n) => n[COL_BIT.EVENTO] === EVENTOS.NO_LISTADO);
  if (noListados.length > 0) reportarNoListados_(filaSesion, noListados);
  return nuevas.length;
}

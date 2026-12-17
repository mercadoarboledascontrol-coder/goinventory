/**
 * ============================================================================
 *  GoInventory · Reporte.gs
 *  Arma el PDF de cierre en lenguaje simple:
 *    1. Datos del inventario y resumen en números.
 *    2. Productos con diferencia (lo más importante para los jefes).
 *    3. Verificación de códigos: corregidos, sin código, códigos de otro
 *       producto y productos no listados.
 *    4. Auditoría: productos no encontrados y su causa.
 *    5. Lista completa de productos.
 *    6. Historial de cambios explicado con palabras.
 * ============================================================================
 */

/**
 * Reúne toda la información del inventario para el reporte.
 * @param {Array} ses        Fila de 1_Sesiones.
 * @param {Date}  fechaCierre
 * @param {'COMPLETO'|'INCOMPLETO'} tipoCierre
 */
function armarReporte_(ses, fechaCierre, tipoCierre) {
  const idSesion = texto_(ses[COL_SES.ID]);
  const responsable = texto_(ses[COL_SES.EMPLEADO]) || 'Nadie empezó a contarlo';

  const lineas = leerFilas_(hoja_(HOJAS.DETALLE), ENCABEZADOS.DETALLE.length)
    .filter((r) => texto_(r[COL_DET.SESION]) === idSesion)
    .sort((a, b) => Number(a[COL_DET.ORDEN]) - Number(b[COL_DET.ORDEN]))
    .map((r) => {
      const existencia = numero_(r[COL_DET.EXISTENCIA]) || 0;
      const contado = numero_(r[COL_DET.CONTEO_FIN]);
      const sisFinal = numero_(r[COL_DET.SIS_FINAL]);
      const calc = calcularLinea_(existencia, contado, sisFinal);
      const marca = texto_(r[COL_DET.MARCA]);
      return {
        idFila: texto_(r[COL_DET.ID]),
        producto: texto_(r[COL_DET.PRODUCTO]),
        codigo: codigo_(r[COL_DET.CODIGO]),
        existencia: existencia,
        contado: contado,
        sisFinal: sisFinal,
        referencia: calc.referencia,
        vendidos: calc.vendidos,
        diferencia: calc.diferencia,
        nota: texto_(r[COL_DET.NOTA]),
        codigoNuevo: codigo_(r[COL_DET.COD_NUEVO]),
        verificacion: texto_(r[COL_DET.VERIFICACION]),
        marca: marca,
        detalleMarca: texto_(r[COL_DET.DET_MARCA]),
        nuevo: marca === MARCA.N || marca === MARCA.N_ANULADO
      };
    });

  const esAud = esAuditoria_(ses);
  const catalogo = lineas.filter((l) => !l.nuevo);
  const noEncontrado = (l) => l.contado === null && [MARCA.D, MARCA.SIN_EXISTENCIA, MARCA.OTRO_NOMBRE].includes(l.marca);
  const conDif = catalogo.filter((l) => l.diferencia !== null && l.diferencia !== 0);
  const bitacora = leerFilas_(hoja_(HOJAS.BITACORA), ENCABEZADOS.BITACORA.length)
    .filter((b) => texto_(b[COL_BIT.SESION]) === idSesion)
    .sort((a, b) => new Date(a[COL_BIT.FECHA]) - new Date(b[COL_BIT.FECHA]));
  const historial = bitacora
    .map((b) => ({ hora: formatoFecha_(b[COL_BIT.FECHA], esAud ? 'dd/MM HH:mm' : 'HH:mm'), texto: fraseEvento_(b) }));
  const eventosDe = (tipo) => bitacora.filter((b) => texto_(b[COL_BIT.EVENTO]) === tipo).map((b) => ({
    producto: texto_(b[COL_BIT.PRODUCTO]),
    codigo: codigo_(b[COL_BIT.CODIGO]),
    escaneado: texto_(b[COL_BIT.NUEVO]),
    detalle: texto_(b[COL_BIT.DETALLE])
  }));

  return {
    auditoria: esAud,
    idSesion: idSesion,
    incompleto: tipoCierre === 'INCOMPLETO',
    sucursal: texto_(ses[COL_SES.SUCURSAL]),
    tipo: texto_(ses[COL_SES.TIPO]) || 'Inventario',
    responsable: responsable,
    responsableCorto: responsable.replace(/^Invitado - /, 'Invitado ').replace(/\s*\(\d+\)$/, ''),
    fechaCarga: formatoFecha_(ses[COL_SES.CARGA], 'dd/MM/yyyy HH:mm'),
    inicioConteo: formatoFecha_(ses[COL_SES.INICIO_CONTEO], 'dd/MM/yyyy HH:mm') || 'No se empezó',
    fechaCierre: formatoFecha_(fechaCierre, 'dd/MM/yyyy HH:mm'),
    lineas: catalogo,
    diferencias: conDif,
    corregidos: catalogo.filter((l) => l.verificacion === VERIFICACION.CORREGIDO),
    sinCodigo: catalogo.filter((l) => l.verificacion === VERIFICACION.SIN_CODIGO),
    noEncontrados: catalogo.filter(noEncontrado),
    noListados: lineas.filter((l) => l.marca === MARCA.N),
    codigosDeOtro: eventosDe(EVENTOS.CODIGO_DE_OTRO),
    noListadosReportados: eventosDe(EVENTOS.NO_LISTADO),
    historial: historial,
    totales: {
      productos: catalogo.length,
      cuadran: catalogo.filter((l) => l.diferencia === 0).length,
      conDiferencia: conDif.length,
      sinContar: catalogo.filter((l) => l.diferencia === null && !noEncontrado(l)).length,
      noEncontrados: catalogo.filter(noEncontrado).length,
      corregidos: catalogo.filter((l) => l.verificacion === VERIFICACION.CORREGIDO).length,
      noListados: lineas.filter((l) => l.marca === MARCA.N).length,
      faltan: redondear_(conDif.filter((l) => l.diferencia < 0).reduce((s, l) => s - l.diferencia, 0)),
      sobran: redondear_(conDif.filter((l) => l.diferencia > 0).reduce((s, l) => s + l.diferencia, 0))
    }
  };
}

/** Traduce un evento de la bitácora a una frase que cualquiera entienda. */
function fraseEvento_(b) {
  const quien = texto_(b[COL_BIT.EMPLEADO]).replace(/^Invitado - /, '').replace(/\s*\(\d+\)$/, '');
  const prod = texto_(b[COL_BIT.PRODUCTO]);
  const antes = texto_(b[COL_BIT.ANTERIOR]);
  const ahora = texto_(b[COL_BIT.NUEVO]);
  const detalle = texto_(b[COL_BIT.DETALLE]);
  switch (texto_(b[COL_BIT.EVENTO])) {
    case EVENTOS.CONTEO_CON_DIFERENCIA:
      return quien + ' contó ' + ahora + ' de ' + prod + ', pero el sistema decía ' + antes + '.';
    case EVENTOS.RECONTEO:
      return quien + ' volvió a contar ' + prod + ': cambió de ' + antes + ' a ' + ahora + '.';
    case EVENTOS.CONFIRMA_DIFERENCIA:
      return quien + ' confirmó que hay ' + ahora + ' de ' + prod + ' (el sistema decía ' + antes + ').';
    case EVENTOS.REVISION_CAJA:
      return quien + ' revisó ' + prod + ' en caja: el sistema ahora marca ' + ahora +
        ' (al cargar marcaba ' + antes + ')' + (detalle ? '. Nota: ' + detalle : '') + '.';
    case EVENTOS.SIN_CODIGO:
      return quien + ' indicó que ' + prod + ' no tiene código de barras.';
    case EVENTOS.CODIGO_CORREGIDO:
      return quien + ' corrigió el código de ' + prod + ': el bueno es ' + ahora +
        ' (estaba registrado ' + (antes || 'sin código') + ').';
    case EVENTOS.CODIGO_DE_OTRO:
      return quien + ' escaneó el código ' + ahora + ' al verificar ' + prod + ', pero ese código es de ' + detalle + '.';
    case EVENTOS.NO_LISTADO:
      return quien + ' reportó un producto no listado: "' + detalle + '" con código ' + ahora +
        ' (lo escaneó al verificar ' + prod + ').';
    case EVENTOS.PRODUCTO_NUEVO:
      return quien + ' agregó el producto no listado ' + prod + (ahora ? ' (código ' + ahora + ')' : ' (sin código)') + '.';
    case EVENTOS.PRODUCTO_ANULADO:
      return quien + ' quitó el producto no listado ' + prod + ' porque se agregó por error.';
    case EVENTOS.NO_ENCONTRADO:
      return quien + ' no encontró ' + prod + ': ' + (CAUSAS_TEXTO[ahora] || ahora) + (detalle ? ' (' + detalle + ')' : '') + '.';
    default:
      return quien + ' · ' + prod + ' · ' + detalle;
  }
}

/** Texto de cada causa de "no encontrado" en auditoría. */
const CAUSAS_TEXTO = {
  SIN_EXISTENCIA: 'no hay existencia en este momento',
  OTRO_NOMBRE: 'está en la tienda con otro nombre',
  D: 'descontinuado [D]'
};

/** Número legible: sin decimales si es entero; "—" si no hay dato. */
function num_(n) {
  if (n === null || n === undefined || n === '') return '—';
  return String(redondear_(Number(n)));
}

/** Escapa texto para insertarlo en HTML sin romper el reporte. */
function esc_(v) {
  return texto_(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** "Invitado - Ana López Pérez (6641234567)" → "Ana López Pérez (invitado) · Tel. 6641234567". */
function responsableLegible_(nombre) {
  const m = texto_(nombre).match(/^Invitado - (.+) \((\d+)\)$/);
  return m ? m[1] + ' (invitado) · Tel. ' + m[2] : texto_(nombre);
}

/** Texto y color del resultado de un producto. */
function resultado_(l) {
  if (l.contado === null && l.marca === MARCA.D) return { texto: 'Descontinuado [D]', color: '#7c2d12' };
  if (l.contado === null && l.marca === MARCA.SIN_EXISTENCIA) return { texto: 'Sin existencia', color: '#b45309' };
  if (l.contado === null && l.marca === MARCA.OTRO_NOMBRE) return { texto: 'Con otro nombre', color: '#7c3aed' };
  if (l.diferencia === null) return { texto: 'Sin contar', color: '#64748b' };
  if (l.diferencia === 0) return { texto: 'Cuadra', color: '#15803d' };
  if (l.diferencia < 0) return { texto: 'Faltan ' + num_(-l.diferencia), color: '#b91c1c' };
  return { texto: 'Sobran ' + num_(l.diferencia), color: '#1d4ed8' };
}

/** Construye el HTML que Google convierte en PDF. */
function htmlReporte_(r) {
  const t = r.totales;
  const caja = (valor, etiqueta, color) =>
    '<td class="caja"><div class="num" style="color:' + color + '">' + valor + '</div><div>' + etiqueta + '</div></td>';

  const filasDif = r.diferencias.map((l) => {
    const res = resultado_(l);
    const sistema = l.sisFinal === null
      ? num_(l.referencia)
      : num_(l.referencia) + '<div class="sub">Al cargar: ' + num_(l.existencia) + ' · ' +
        (l.vendidos >= 0 ? 'se vendieron ' + num_(l.vendidos) : 'entraron ' + num_(-l.vendidos)) + ' mientras se contaba</div>';
    return '<tr><td><b>' + esc_(l.producto) + '</b><div class="sub">' + esc_(l.codigo || 'Sin código') + '</div></td>' +
      '<td class="der">' + sistema + '</td><td class="der">' + num_(l.contado) + '</td>' +
      '<td class="der" style="color:' + res.color + '"><b>' + res.texto + '</b></td>' +
      '<td>' + (esc_(l.nota) || '<span class="sub">—</span>') + '</td></tr>';
  }).join('');

  const filasTodo = r.lineas.map((l) => {
    const res = resultado_(l);
    const cod = l.verificacion === VERIFICACION.CORREGIDO
      ? '<s>' + esc_(l.codigo || 'sin código') + '</s><div><b>' + esc_(l.codigoNuevo) + '</b> [C]</div>'
      : esc_(l.codigo) + (l.verificacion === VERIFICACION.SIN_CODIGO ? '<div class="sub">No tiene código</div>' : '');
    return '<tr><td>' + esc_(l.producto) + '</td><td>' + cod + '</td>' +
      '<td class="der">' + num_(l.referencia) + '</td><td class="der">' + num_(l.contado) + '</td>' +
      '<td style="color:' + res.color + '"><b>' + res.texto + '</b></td></tr>';
  }).join('');

  const tabla = (encabezados, filas) => '<table class="tabla"><tr>' +
    encabezados.map((e) => '<th>' + e + '</th>').join('') + '</tr>' +
    filas.map((f) => '<tr>' + f.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</table>';
  const subtitulo = (texto) => '<h3 style="font-size:12px;margin:12px 0 4px">' + texto + '</h3>';

  const partesCodigos = [];
  if (r.corregidos.length) partesCodigos.push(subtitulo('Códigos corregidos [C] (' + r.corregidos.length + ')') +
    tabla(['Producto', 'Código registrado', 'Código correcto'],
      r.corregidos.map((l) => [esc_(l.producto), esc_(l.codigo || 'Sin código'), '<b>' + esc_(l.codigoNuevo) + '</b>'])));
  if (r.sinCodigo.length) partesCodigos.push(subtitulo('Productos sin código de barras (' + r.sinCodigo.length + ')') +
    tabla(['Producto', 'Código registrado'], r.sinCodigo.map((l) => [esc_(l.producto), esc_(l.codigo || '—')])));
  if (r.codigosDeOtro.length) partesCodigos.push(subtitulo('Códigos que pertenecen a otro producto (' + r.codigosDeOtro.length + ')') +
    '<p class="sub">Al verificar el producto se escaneó un código que el sistema tiene registrado en otro producto. Puede ser un duplicado o una confusión.</p>' +
    tabla(['Producto que se verificaba', 'Código escaneado', 'Pertenece a'],
      r.codigosDeOtro.map((e) => [esc_(e.producto), esc_(e.escaneado), esc_(e.detalle)])));
  if (r.noListadosReportados.length) partesCodigos.push(subtitulo('Productos no listados reportados (' + r.noListadosReportados.length + ')') +
    tabla(['Producto (escrito por el empleado)', 'Código escaneado', 'Se escaneó al verificar'],
      r.noListadosReportados.map((e) => [esc_(e.detalle), esc_(e.escaneado), esc_(e.producto)])));
  if (r.auditoria && r.noListados.length) partesCodigos.push(subtitulo('Productos no listados agregados [N] (' + r.noListados.length + ')') +
    tabla(['Producto', 'Código', 'Cantidad'],
      r.noListados.map((l) => [esc_(l.producto), esc_(l.codigo || 'Sin código'), num_(l.contado)])));
  const seccionCodigos = partesCodigos.length
    ? partesCodigos.join('')
    : '<div class="ok">Todos los productos se verificaron con su código sin problemas.</div>';

  const seccionNoEncontrados = !r.auditoria ? '' :
    '<h2>3. Productos no encontrados</h2>' +
    (r.noEncontrados.length === 0
      ? '<div class="ok">Todos los productos se encontraron y contaron.</div>'
      : '<p class="sub">Productos que no se escanearon. El encargado indicó la causa de cada uno.</p>' +
        tabla(['Producto', 'Código', 'Sistema', 'Causa'], r.noEncontrados.map((l) => [esc_(l.producto),
          esc_(l.codigo || '—'), num_(l.existencia),
          '<b>' + esc_(CAUSAS_TEXTO[l.marca] || l.marca) + '</b>' + (l.detalleMarca ? '<div class="sub">' + esc_(l.detalleMarca) + '</div>' : '')])));
  const n = r.auditoria ? 4 : 3;

  const filasHist = r.historial.map((h) =>
    '<tr><td class="hora">' + esc_(h.hora) + '</td><td>' + esc_(h.texto) + '</td></tr>').join('');

  return '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>' +
    'body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#0f172a;margin:20px}' +
    'h1{font-size:20px;margin:0 0 4px;color:#1e3a8a}' +
    'h2{font-size:14px;margin:18px 0 6px;color:#1e293b;border-bottom:2px solid #cbd5e1;padding-bottom:3px}' +
    '.estado{display:inline-block;padding:4px 10px;border-radius:12px;font-weight:bold;color:#fff;font-size:12px}' +
    '.aviso{background:#fee2e2;border:1px solid #fca5a5;color:#991b1b;padding:8px;border-radius:6px;margin:8px 0;font-size:12px}' +
    '.datos td{padding:2px 12px 2px 0;font-size:12px}' +
    'table{width:100%;border-collapse:collapse}' +
    '.resumen td.caja{border:1px solid #e2e8f0;text-align:center;padding:8px;width:16%}' +
    '.num{font-size:20px;font-weight:bold}' +
    '.tabla th{background:#1e3a8a;color:#fff;text-align:left;padding:5px;font-size:10.5px}' +
    '.tabla td{border-bottom:1px solid #e2e8f0;padding:5px;vertical-align:top}' +
    '.der,.tabla .der{text-align:right}.sub{color:#64748b;font-size:9.5px}.hora{width:40px;color:#475569}' +
    '.ok{background:#dcfce7;color:#166534;padding:10px;border-radius:6px;font-weight:bold}' +
    '.salto{page-break-before:always}' +
    '</style></head><body>' +

    '<h1>' + (r.auditoria ? 'Reporte de AUDITORÍA' : 'Reporte de inventario') + '</h1>' +
    '<span class="estado" style="background:' + (r.incompleto ? '#b91c1c' : '#15803d') + '">' +
    (r.incompleto ? 'INCOMPLETO / CADUCADO' : 'COMPLETO') + '</span>' +
    (r.incompleto ? '<div class="aviso">Este inventario no se cerró ' +
      (r.auditoria ? 'antes de que vencieran las ' + AJUSTES.HORAS_AUDITORIA + ' horas de la auditoría' : 'antes de la medianoche') +
      '. Solo muestra lo que se alcanzó a contar.</div>' : '') +

    '<table class="datos" style="margin-top:8px"><tr>' +
    '<td><b>Sucursal:</b> ' + esc_(r.sucursal) + '</td><td><b>Departamento:</b> ' + esc_(r.tipo) + '</td></tr>' +
    '<tr><td colspan="2"><b>Responsable:</b> ' + esc_(responsableLegible_(r.responsable)) + '</td></tr>' +
    '<tr><td><b>Cargado:</b> ' + esc_(r.fechaCarga) + '</td><td><b>Empezó a contar:</b> ' + esc_(r.inicioConteo) + '</td></tr>' +
    '<tr><td colspan="2"><b>Cerrado:</b> ' + esc_(r.fechaCierre) + '</td></tr></table>' +

    '<h2>Resumen</h2><table class="resumen"><tr>' +
    caja(t.productos, 'Productos', '#0f172a') +
    caja(t.cuadran, 'Cuadraron', '#15803d') +
    caja(t.conDiferencia, 'Con diferencia', '#b91c1c') +
    caja(t.sinContar, 'Sin contar', '#64748b') +
    caja(num_(t.faltan), 'Unidades que faltan', '#b91c1c') +
    caja(num_(t.sobran), 'Unidades que sobran', '#1d4ed8') +
    '</tr>' + (r.auditoria
      ? '<tr>' + caja(t.corregidos, 'Códigos corregidos', '#0f172a') + caja(t.noListados, 'No listados [N]', '#0f172a') +
        caja(t.noEncontrados, 'No encontrados', '#b45309') + '<td></td><td></td><td></td></tr>'
      : '') + '</table>' +

    '<h2>1. Productos con diferencia</h2>' +
    (r.diferencias.length === 0
      ? '<div class="ok">Ningún producto contado tuvo diferencia.</div>'
      : '<p class="sub">"Sistema" es lo que debería haber. Si se revisó en caja, ya descuenta lo vendido mientras se contaba.</p>' +
        '<table class="tabla"><tr><th>Producto</th><th class="der">Sistema</th><th class="der">Contado</th>' +
        '<th class="der">Resultado</th><th>Nota</th></tr>' + filasDif + '</table>') +

    '<h2>2. Verificación de códigos</h2>' + seccionCodigos +
    seccionNoEncontrados +

    '<h2 class="salto">' + n + '. Lista completa (' + t.productos + ' productos)</h2>' +
    '<table class="tabla"><tr><th>Producto</th><th>Código</th><th class="der">Sistema</th>' +
    '<th class="der">Contado</th><th>Resultado</th></tr>' + filasTodo + '</table>' +

    '<h2>' + (n + 1) + '. Historial de cambios</h2>' +
    (r.historial.length === 0
      ? '<p>No hubo reconteos ni cambios: todo se contó a la primera.</p>'
      : '<table class="tabla">' + filasHist + '</table>') +

    '<p class="sub" style="margin-top:16px">Generado por GoInventory ' + VERSION_SERVIDOR + '.</p>' +
    '</body></html>';
}

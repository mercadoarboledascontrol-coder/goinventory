/**
 * ============================================================================
 *  GoInventory · Reportes.gs
 *  Informe aparte de reportes que llegan desde la app (pestaña 5_Reportes):
 *    - PROBLEMA / MEJORA / COMENTARIO: los escribe el empleado con el botón
 *      "Reportar" de la app.
 *    - ERROR: la app lo manda sola cuando ocurre un fallo inesperado, con una
 *      imagen de la pantalla y los datos técnicos.
 *    - NO_LISTADO: en un inventario diario, un código que no coincide con
 *      ningún producto (también aparece en el PDF del inventario).
 *  Cada reporte se guarda en la hoja y se avisa por correo SOLO a la cuenta
 *  dueña del script (la del administrador). Las capturas van a Drive, a la
 *  carpeta Reportes_App/Capturas, y se borran solas a los 30 días.
 * ============================================================================
 */

/**
 * API "reportar". No necesita inventario abierto: basta el código de la
 * sucursal guardado en el teléfono. Es seguro recibir el mismo reporte
 * dos veces (se ignora por su ID).
 * @param {{codigo:string, id:string, tipo:string, mensaje:string, persona?:string,
 *          inventario?:string, pantalla?:string, tecnico?:Object, captura?:string, version?:string}} datos
 */
function apiReportar(datos) {
  const suc = sucursalPorCodigo_(datos.codigo);
  if (!suc) throw errorApp_('CODIGO_INVALIDO', 'El código de sucursal no es válido.');
  const tipo = TIPO_REPORTE.includes(texto_(datos.tipo)) && datos.tipo !== 'NO_LISTADO' ? texto_(datos.tipo) : 'COMENTARIO';
  const id = texto_(datos.id).slice(0, 80);
  if (!id) throw errorApp_('DATOS', 'Falta el identificador del reporte.');
  if (tipo !== 'ERROR' && !texto_(datos.mensaje)) throw errorApp_('DATOS', 'Escribe qué pasó o qué te gustaría mejorar.');

  // La captura se guarda fuera del bloqueo: subir una imagen puede tardar.
  const yaExiste = () => leerFilas_(hoja_(HOJAS.REPORTES), ENCABEZADOS.REPORTES.length)
    .some((r) => texto_(r[COL_REP.ID]) === id);
  if (conBloqueo_(yaExiste)) return { guardado: true, repetido: true };
  const urlCaptura = guardarCaptura_(datos.captura, suc.nombre, tipo, id);

  const reporte = {
    tipo: tipo,
    sucursal: suc.nombre,
    persona: texto_(datos.persona).slice(0, 120),
    inventario: texto_(datos.inventario).slice(0, 120),
    pantalla: texto_(datos.pantalla).slice(0, 60),
    mensaje: texto_(datos.mensaje).slice(0, 2000),
    tecnico: datos.tecnico ? JSON.stringify(datos.tecnico).slice(0, 5000) : '',
    captura: urlCaptura,
    version: texto_(datos.version).slice(0, 20),
    id: id,
    fecha: datos.ts ? new Date(datos.ts) : new Date()
  };

  const guardado = conBloqueo_(() => {
    if (yaExiste()) return false;
    anexarFilas_(hoja_(HOJAS.REPORTES), [filaReporte_(reporte)]);
    return true;
  });
  // Un mismo error que se repite (por ejemplo en varios teléfonos) solo se avisa
  // por correo una vez por hora; en la hoja sí se guardan todos.
  if (guardado && !(tipo === 'ERROR' && errorRepetido_(reporte.mensaje))) avisarReportes_([reporte]);
  return { guardado: true };
}

/** true si ya se avisó de un error con el mismo mensaje en la última hora. */
function errorRepetido_(mensaje) {
  const cache = CacheService.getScriptCache();
  const clave = 'err_' + sha256Hex_(texto_(mensaje).slice(0, 300)).slice(0, 24);
  if (cache.get(clave)) return true;
  cache.put(clave, '1', 3600);
  return false;
}

function filaReporte_(r) {
  return [r.fecha, r.tipo, r.sucursal, r.persona, r.inventario, r.pantalla, r.mensaje,
    r.tecnico, r.captura, r.version, r.id];
}

/**
 * Guarda la captura (data URL PNG o JPEG en base64) en Drive.
 * @return {string} URL del archivo, o un texto explicando por qué no se guardó.
 */
function guardarCaptura_(dataUrl, sucursal, tipo, id) {
  const t = texto_(dataUrl);
  if (!t) return '';
  const m = t.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return '(captura no válida)';
  if (m[2].length * 0.75 > AJUSTES.MAX_CAPTURA_KB * 1024) return '(captura demasiado grande)';
  try {
    const bytes = Utilities.base64Decode(m[2]);
    const nombre = limpiarNombreArchivo_(formatoFecha_(new Date(), 'yyyy-MM-dd_HH-mm-ss') + ' ' + tipo + ' ' +
      sucursal + ' ' + id.slice(0, 8)) + (m[1] === 'png' ? '.png' : '.jpg');
    const blob = Utilities.newBlob(bytes, 'image/' + m[1], nombre);
    const archivo = carpetaCapturas_().createFile(blob);
    archivo.setDescription(AJUSTES.MARCA_ARCHIVOS + ' · CAPTURA');
    return archivo.getUrl();
  } catch (e) {
    console.error('No se pudo guardar la captura: ' + e.message);
    return '(no se pudo guardar la captura: ' + e.message + ')';
  }
}

/** Carpeta Reportes_App/Capturas junto a la hoja maestra. */
function carpetaCapturas_() {
  return subcarpeta_(subcarpeta_(carpetaRaiz_(), AJUSTES.CARPETA_REPORTES_APP), AJUSTES.CARPETA_CAPTURAS);
}

/**
 * Pasa al informe de reportes los productos no listados que se reportaron
 * en un inventario diario (vienen como eventos NO_LISTADO de la bitácora).
 * Debe llamarse dentro de conBloqueo_.
 */
function reportarNoListados_(filaSesion, filasBitacora) {
  const reportes = filasBitacora.map((b) => ({
    tipo: 'NO_LISTADO',
    sucursal: texto_(filaSesion[COL_SES.SUCURSAL]),
    persona: texto_(filaSesion[COL_SES.EMPLEADO]),
    inventario: texto_(filaSesion[COL_SES.TIPO]) + ' (' + texto_(filaSesion[COL_SES.ID]) + ')',
    pantalla: 'Conteo',
    mensaje: 'Producto: ' + texto_(b[COL_BIT.DETALLE]) + ' · Código escaneado: ' + texto_(b[COL_BIT.NUEVO]) +
      ' · Se escaneó al verificar "' + texto_(b[COL_BIT.PRODUCTO]) + '" (código registrado: ' +
      (texto_(b[COL_BIT.CODIGO]) || 'sin código') + ')',
    tecnico: '',
    captura: '',
    version: '',
    id: 'NL-' + texto_(b[COL_BIT.ID_EVENTO]),
    fecha: b[COL_BIT.FECHA]
  }));
  anexarFilas_(hoja_(HOJAS.REPORTES), reportes.map(filaReporte_));
  avisarReportes_(reportes);
}

/** Manda un solo correo al administrador con uno o varios reportes. */
function avisarReportes_(reportes) {
  const nombres = { PROBLEMA: 'Problema', MEJORA: 'Mejora', COMENTARIO: 'Comentario', ERROR: 'Error de la app', NO_LISTADO: 'Producto no listado' };
  const primero = reportes[0];
  const asunto = (reportes.length === 1 ? nombres[primero.tipo] : reportes.length + ' reportes') + ' · ' + primero.sucursal +
    (primero.mensaje ? ' · ' + primero.mensaje.slice(0, 50) : '');
  const cuerpo = reportes.map((r) => [
    'Tipo: ' + nombres[r.tipo],
    'Sucursal: ' + r.sucursal,
    r.persona ? 'Persona: ' + r.persona : '',
    r.inventario ? 'Inventario: ' + r.inventario : '',
    r.pantalla ? 'Pantalla: ' + r.pantalla : '',
    'Fecha: ' + formatoFecha_(r.fecha, 'dd/MM/yyyy HH:mm'),
    '',
    r.mensaje || '(sin mensaje)',
    r.captura ? '\nCaptura: ' + r.captura : '',
    r.tecnico ? '\nDetalle técnico:\n' + r.tecnico : ''
  ].filter((x) => x !== '').join('\n')).join('\n\n----------------------------------------\n\n');
  avisarAdministrador_(asunto, cuerpo + '\n\nTodos los reportes están en la pestaña ' + HOJAS.REPORTES + ' de la hoja maestra.');
}

/** Manda a la papelera las capturas de reportes más viejas que el plazo. */
function borrarCapturasViejas_() {
  const it0 = carpetaRaiz_().getFoldersByName(AJUSTES.CARPETA_REPORTES_APP);
  if (!it0.hasNext()) return;
  const it1 = it0.next().getFoldersByName(AJUSTES.CARPETA_CAPTURAS);
  if (!it1.hasNext()) return;
  const limite = Date.now() - AJUSTES.DIAS_CAPTURAS * 24 * 3600000;
  const archivos = it1.next().getFiles();
  while (archivos.hasNext()) {
    const f = archivos.next();
    if (texto_(f.getDescription()) === AJUSTES.MARCA_ARCHIVOS + ' · CAPTURA' && f.getDateCreated().getTime() < limite) {
      f.setTrashed(true);
    }
  }
}

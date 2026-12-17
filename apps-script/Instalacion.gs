/**
 * ============================================================================
 *  GoInventory · Instalacion.gs
 *  Menú "GoInventory" en la hoja maestra y la instalación inicial.
 *
 *  Primera vez: abre la hoja maestra → menú GoInventory → "Instalar o
 *  reparar". Se puede repetir cuantas veces quieras sin dañar nada.
 *  Al actualizar de versión también se ejecuta "Instalar o reparar": agrega
 *  las columnas y pestañas nuevas sin tocar los datos existentes.
 * ============================================================================
 */

/** Agrega el menú GoInventory al abrir la hoja maestra. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('GoInventory')
    .addItem('Instalar o reparar', 'menuInstalar')
    .addItem('Importar Excel ahora', 'menuImportar')
    .addItem('Ejecutar mantenimiento ahora', 'menuMantenimiento')
    .addItem('Enviarme un correo de prueba', 'menuCorreoPrueba')
    .addSeparator()
    .addSubMenu(SpreadsheetApp.getUi().createMenu('Auditoría')
      .addItem('Generar matriz maestra', 'menuMatrizAuditoria')
      .addItem('Limpiar datos de auditoría terminada', 'menuLimpiarAuditoria'))
    .addToUi();
}

function menuMatrizAuditoria() {
  const r = conBloqueo_(generarMatrizAuditoria_, 30000);
  avisoUi_('Matriz maestra', r.resumen + '\n\nEnlace: ' + r.url);
}

function menuLimpiarAuditoria() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.alert('Limpiar auditoría',
    'Se borrarán de la hoja maestra las filas de TODOS los inventarios de auditoría (ya deben estar cerrados).\n\n' +
    'Los PDF, las hojas editables y la matriz se quedan en Drive. Genera la matriz ANTES de limpiar.\n\n¿Continuar?',
    ui.ButtonSet.YES_NO);
  if (resp !== ui.Button.YES) return;
  const n = conBloqueo_(limpiarAuditoria_, 60000);
  avisoUi_('Limpiar auditoría', n === 0 ? 'No había datos de auditoría.' : 'Se borraron ' + n + ' inventarios de auditoría de la hoja maestra.');
}

function menuInstalar() {
  avisoUi_('Instalación', instalar());
}

function menuImportar() {
  const n = conBloqueo_(importarTodas_, 20000);
  avisoUi_('Importación', n === 0 ? 'No había Excel nuevos.' : 'Se crearon ' + n + ' inventarios nuevos.');
}

function menuMantenimiento() {
  tareaNocturna();
  avisoUi_('Mantenimiento', 'Listo. Si hubo algún problema te llegará un correo con el detalle.');
}

function menuCorreoPrueba() {
  MailApp.sendEmail(correoAdministrador_(), '[GoInventory] Correo de prueba',
    'Si lees esto, el envío de correos funciona.\nCorreos disponibles hoy: ' + MailApp.getRemainingDailyQuota());
  avisoUi_('Correo de prueba', 'Se envió a ' + correoAdministrador_() + '.');
}

/** Muestra un mensaje en la hoja; si se ejecuta desde el editor, lo escribe en el registro. */
function avisoUi_(titulo, mensaje) {
  try {
    SpreadsheetApp.getUi().alert(titulo, mensaje, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) {
    console.log(titulo + ': ' + mensaje);
  }
}

/**
 * Prepara todo lo necesario. Es seguro ejecutarla varias veces:
 *  1. Crea las pestañas que falten y pone los encabezados oficiales.
 *  2. Marca como texto las columnas de códigos (para no perder ceros).
 *  3. Crea la clave secreta de sesiones.
 *  4. Revisa las carpetas de cada sucursal.
 *  5. Programa las tareas automáticas (reemplaza las anteriores).
 * @return {string} Resumen de lo realizado.
 */
function instalar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const resumen = [];

  Object.keys(HOJAS).forEach((clave) => {
    let hoja = ss.getSheetByName(HOJAS[clave]);
    if (!hoja) {
      hoja = ss.insertSheet(HOJAS[clave]);
      resumen.push('Se creó la pestaña ' + HOJAS[clave] + '.');
    }
    const enc = ENCABEZADOS[clave];
    hoja.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight('bold');
    hoja.setFrozenRows(1);
  });
  ss.getSheetByName(HOJAS.DETALLE).getRange('D:D').setNumberFormat('@');
  ss.getSheetByName(HOJAS.DETALLE).getRange('P:P').setNumberFormat('@');
  ss.getSheetByName(HOJAS.BITACORA).getRange('E:E').setNumberFormat('@');
  ss.getSheetByName(HOJAS.BITACORA).getRange('H:H').setNumberFormat('@');
  ss.getSheetByName(HOJAS.BITACORA).getRange('I:I').setNumberFormat('@');
  ss.getSheetByName(HOJAS.MULTIPLICADORES).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(HOJAS.CONFIG).getRange('B:B').setNumberFormat('@');
  resumen.push('Encabezados y formatos revisados.');

  secretoTokens_();

  const sucursales = leerSucursales_();
  conBloqueo_(revisarCarpetas_, 30000);
  resumen.push('Carpetas revisadas para ' + sucursales.length + ' sucursales (incluye las de auditoría, dentro de la carpeta "' +
    AJUSTES.CARPETA_AUDITORIA + '").');

  ScriptApp.getProjectTriggers()
    .filter((t) => ['tareaImportacion', 'tareaNocturna'].includes(t.getHandlerFunction()))
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('tareaImportacion').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('tareaNocturna').timeBased().atHour(0).everyDays(1).create();
  resumen.push('Tareas automáticas programadas: importación cada 10 minutos y mantenimiento a medianoche.');

  if (!AJUSTES.CORREO_CUENTA_TIENDAS) {
    resumen.push('AVISO: CORREO_CUENTA_TIENDAS está vacío en Config.gs; las carpetas nuevas no se compartirán solas.');
  }
  resumen.push('Zona horaria del proyecto: ' + Session.getScriptTimeZone() + '.');
  return resumen.join('\n');
}

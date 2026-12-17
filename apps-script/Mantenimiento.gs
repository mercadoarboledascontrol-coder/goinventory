/**
 * ============================================================================
 *  GoInventory · Mantenimiento.gs
 *  Tareas automáticas (las programa instalar()):
 *   - Cada 10 minutos: importar Excel nuevos de todas las sucursales.
 *   - Cada noche (entre 00:00 y 01:00):
 *       1. Cerrar como INCOMPLETO los inventarios que caducaron
 *          (diarios a medianoche; auditoría a las 48 horas).
 *       2. Reintentar la limpieza de inventarios ya cerrados.
 *       3. Mandar a la papelera los PDF viejos (14 días completos, 7 incompletos).
 *       4. Respaldar la hoja maestra (se conservan los últimos 7 respaldos).
 *       5. Revisar que existan las carpetas de cada sucursal.
 *       6. Mandar a la papelera las capturas de reportes de más de 30 días.
 * ============================================================================
 */

/** Activador cada 10 minutos. */
function tareaImportacion() {
  try {
    conBloqueo_(importarTodas_, 5000);
  } catch (e) {
    // Si la hoja está ocupada se omite esta vuelta; la siguiente lo hará.
    if (e.codigo !== 'OCUPADO') throw e;
  }
}

/** Activador nocturno. Cada paso es independiente: si uno falla, los demás siguen. */
function tareaNocturna() {
  const errores = [];
  const paso = (nombre, fn) => {
    try {
      fn();
    } catch (e) {
      errores.push(nombre + ': ' + e.message);
    }
  };

  paso('Caducar inventarios', () => conBloqueo_(caducarVencidos_, 60000));
  paso('Limpiar cerrados', () => conBloqueo_(limpiarCerrados_, 60000));
  paso('Borrar PDF viejos', borrarPdfsViejos_);
  paso('Respaldar hoja', respaldarHoja_);
  paso('Revisar carpetas', () => conBloqueo_(revisarCarpetas_, 60000));
  paso('Borrar capturas viejas', borrarCapturasViejas_);

  if (errores.length > 0) {
    avisarAdministrador_('Problemas en el mantenimiento nocturno', errores.join('\n'));
  }
}

/** Cierra como INCOMPLETO todo inventario abierto que ya venció. */
function caducarVencidos_() {
  const vencidos = leerFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length)
    .filter((f) => texto_(f[COL_SES.ESTADO]) !== ESTADO_SESION.CERRADO && sesionVencida_(f))
    .map((f) => texto_(f[COL_SES.ID]));

  const fallos = [];
  vencidos.forEach((id) => {
    try {
      cerrarSesion_(id, 'INCOMPLETO');
    } catch (e) {
      fallos.push(id + ': ' + e.message);
    }
  });
  if (fallos.length > 0) throw new Error('No se pudieron caducar: ' + fallos.join(' | '));
  return vencidos.length;
}

/**
 * Borra filas de inventarios diarios que ya tienen PDF pero cuya limpieza
 * falló en el momento del cierre. Los de auditoría NO se tocan: se borran
 * a mano desde el menú cuando la auditoría termina.
 */
function limpiarCerrados_() {
  leerFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length)
    .filter((f) => !esAuditoria_(f) && texto_(f[COL_SES.ESTADO]) === ESTADO_SESION.CERRADO && texto_(f[COL_SES.URL]))
    .forEach((f) => borrarFilasSesion_(texto_(f[COL_SES.ID])));
}

/**
 * Manda a la papelera los PDF de la app más viejos que el plazo.
 * Solo toca archivos con la marca GoInventory en su descripción.
 * Drive los elimina definitivamente de la papelera a los 30 días.
 */
function borrarPdfsViejos_() {
  const ahora = Date.now();
  const dia = 24 * 60 * 60 * 1000;
  const limpiar = (carpeta, dias) => {
    const it = carpeta.getFiles();
    while (it.hasNext()) {
      const f = it.next();
      const esDeLaApp = texto_(f.getDescription()).indexOf(AJUSTES.MARCA_ARCHIVOS) === 0;
      if (esDeLaApp && f.getMimeType() === MimeType.PDF && ahora - f.getDateCreated().getTime() > dias * dia) {
        f.setTrashed(true);
      }
    }
  };

  leerSucursales_().forEach((suc) => {
    if (!suc.idPdf) return;
    let carpeta;
    try {
      carpeta = DriveApp.getFolderById(suc.idPdf);
    } catch (e) {
      return; // revisarCarpetas_ se encarga de recrearla.
    }
    limpiar(carpeta, AJUSTES.DIAS_PDF_COMPLETOS);
    const inc = carpeta.getFoldersByName(AJUSTES.CARPETA_INCOMPLETOS);
    if (inc.hasNext()) limpiar(inc.next(), AJUSTES.DIAS_PDF_INCOMPLETOS);
  });
}

/** Copia la hoja maestra a la carpeta Respaldos y deja solo los más recientes. */
function respaldarHoja_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const carpeta = subcarpeta_(carpetaRaiz_(), AJUSTES.CARPETA_RESPALDOS);
  const copia = DriveApp.getFileById(ss.getId())
    .makeCopy('Respaldo ' + ss.getName() + ' ' + formatoFecha_(new Date(), 'yyyy-MM-dd'), carpeta);
  copia.setDescription(AJUSTES.MARCA_ARCHIVOS + ' · RESPALDO');

  const respaldos = [];
  const it = carpeta.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (texto_(f.getDescription()) === AJUSTES.MARCA_ARCHIVOS + ' · RESPALDO') respaldos.push(f);
  }
  respaldos
    .sort((a, b) => b.getDateCreated() - a.getDateCreated())
    .slice(AJUSTES.RESPALDOS_A_CONSERVAR)
    .forEach((f) => f.setTrashed(true));
}

/** Verifica (y recrea si hace falta) las carpetas de cada sucursal, también las de auditoría. */
function revisarCarpetas_() {
  leerSucursales_().forEach((suc) => {
    Object.keys(tiposCarpeta_()).forEach((tipo) => carpetaSucursal_(suc, tipo));
  });
}

/**
 * ============================================================================
 *  GoInventory · Cierre.gs
 *  Cierra un inventario: genera el PDF, lo guarda en Drive, lo manda a los
 *  jefes y, solo después de confirmar que el PDF quedó guardado, borra sus
 *  filas de la hoja para mantenerla ligera.
 *
 *  Se usa en dos casos:
 *   - COMPLETO:   el empleado toca "Cerrar inventario" en la app.
 *   - INCOMPLETO: el inventario caducó (medianoche, o 48 h en auditoría) sin cerrarse.
 *
 *  AUDITORÍA: además del PDF se crea una hoja de Google editable (enlace en
 *  el correo) y se adjunta una copia .xlsx. Todo va a la carpeta de reportes
 *  de auditoría de la sucursal y las filas NO se borran: la matriz maestra
 *  las necesita.
 * ============================================================================
 */

/**
 * API "cerrar": guarda el último avance que traiga el teléfono y cierra.
 * @param {{token:string, lineas:Object[], eventos:Object[]}} datos
 */
function apiCerrar(datos) {
  return conBloqueo_(() => {
    const sesion = sesionDesdeToken_(datos.token);
    guardarAvance_(sesion, datos.lineas || [], datos.eventos || []);
    return cerrarSesion_(texto_(sesion.datos[COL_SES.ID]), 'COMPLETO');
  }, 30000);
}

/**
 * Genera el reporte y cierra el inventario. Debe llamarse dentro de conBloqueo_.
 * @param {string} idSesion
 * @param {'COMPLETO'|'INCOMPLETO'} tipoCierre
 * @return {{nombrePdf:string, urlPdf:string, correo:string}}
 */
function cerrarSesion_(idSesion, tipoCierre) {
  const hojaSes = hoja_(HOJAS.SESIONES);
  const sesiones = leerFilas_(hojaSes, ENCABEZADOS.SESIONES.length);
  const i = sesiones.findIndex((f) => texto_(f[COL_SES.ID]) === idSesion);
  if (i < 0) throw errorApp_('NO_EXISTE', 'Inventario no encontrado.');
  const ses = sesiones[i];
  const suc = sucursalPorNombre_(ses[COL_SES.SUCURSAL]);
  if (!suc) throw new Error('La sucursal "' + ses[COL_SES.SUCURSAL] + '" ya no está en 0_Config.');

  const esAud = esAuditoria_(ses);
  const ahora = new Date();
  const reporte = armarReporte_(ses, ahora, tipoCierre);
  const nombreBase = limpiarNombreArchivo_(
    (tipoCierre === 'INCOMPLETO' ? 'INCOMPLETO - ' : '') + (esAud ? 'AUDITORIA - ' : '') +
      reporte.tipo + ' - ' + reporte.responsableCorto + ' - ' + claveDia_(ahora) + ' - ' + reporte.sucursal
  );

  // 1) Crear el PDF y comprobar que de verdad quedó guardado en Drive.
  const pdf = Utilities.newBlob(htmlReporte_(reporte), 'text/html', nombreBase + '.html')
    .getAs(MimeType.PDF)
    .setName(nombreBase + '.pdf');
  let carpeta = carpetaSucursal_(suc, esAud ? 'AUD_PDF' : 'PDF');
  if (tipoCierre === 'INCOMPLETO') carpeta = subcarpeta_(carpeta, AJUSTES.CARPETA_INCOMPLETOS);
  const archivo = carpeta.createFile(pdf);
  archivo.setDescription(AJUSTES.MARCA_ARCHIVOS + ' · ' + tipoCierre + ' · ' + idSesion);
  if (DriveApp.getFileById(archivo.getId()).getSize() <= 0) {
    throw new Error('El PDF se creó vacío. El inventario no se cerró; vuelve a intentarlo.');
  }

  // 1b) Auditoría: hoja editable y copia .xlsx. Si fallan, el cierre sigue.
  const extra = { hoja: null, xlsx: null, problema: '' };
  if (esAud) {
    try {
      extra.hoja = crearHojaEditable_(reporte, carpeta, nombreBase);
      extra.xlsx = exportarXlsx_(extra.hoja.id, nombreBase);
      if (!extra.xlsx) extra.problema = 'No se pudo generar la copia .xlsx; usa el enlace a la hoja editable.';
    } catch (e) {
      console.error('Hoja editable de ' + idSesion + ': ' + e.message);
      extra.problema = 'No se pudo crear la hoja editable (' + e.message + '). La matriz usará los datos de la hoja maestra.';
    }
  }

  // 2) Marcar el inventario como cerrado (con enlace al PDF y a la hoja editable).
  hojaSes.getRange(i + 2, COL_SES.CIERRE + 1, 1, 4)
    .setValues([[ahora, ESTADO_SESION.CERRADO, reporte.totales.productos, archivo.getUrl()]]);
  if (extra.hoja) hojaSes.getRange(i + 2, COL_SES.URL_HOJA + 1).setValue(extra.hoja.url);

  // 3) Enviar correo a los jefes. Si falla, el PDF igual queda en Drive.
  const correo = enviarReporte_(suc, reporte, nombreBase, pdf, archivo.getUrl(), extra);

  // 4) Borrar sus filas (solo inventarios diarios). Si algo falla aquí, la
  //    limpieza nocturna lo reintenta.
  if (!esAud) {
    try {
      borrarFilasSesion_(idSesion);
    } catch (e) {
      console.error('No se pudieron borrar las filas de ' + idSesion + ': ' + e.message);
    }
  }

  return { nombrePdf: nombreBase + '.pdf', urlPdf: archivo.getUrl(), correo: correo };
}

/** Envía el PDF a los correos de jefes de la sucursal. Devuelve un texto de estado. */
function enviarReporte_(suc, reporte, nombreBase, pdf, url, extra) {
  if (suc.correos.length === 0) return 'No hay correos de jefes configurados para ' + suc.nombre + '.';
  const t = reporte.totales;
  const aud = reporte.auditoria;
  const cuerpo = [
    reporte.incompleto
      ? 'Este inventario ' + (aud ? 'de AUDITORÍA ' : '') + 'VENCIÓ sin cerrarse. Se adjunta lo que se alcanzó a contar.'
      : (aud ? 'Se cerró un departamento de la AUDITORÍA.' : 'Se cerró un inventario.'),
    '',
    'Sucursal: ' + reporte.sucursal,
    'Departamento: ' + reporte.tipo,
    'Responsable: ' + reporte.responsable,
    'Cargado: ' + reporte.fechaCarga + '   ·   Cerrado: ' + reporte.fechaCierre,
    '',
    'Productos: ' + t.productos,
    'Cuadraron: ' + t.cuadran,
    'Con diferencia: ' + t.conDiferencia,
    'Sin contar: ' + t.sinContar,
    aud ? 'No encontrados: ' + t.noEncontrados + ' · Códigos corregidos: ' + t.corregidos + ' · No listados: ' + t.noListados : '',
    '',
    'PDF en Drive: ' + url,
    extra && extra.hoja ? '\nHOJA PARA CORREGIR (la matriz maestra lee de aquí): ' + extra.hoja.url +
      '\nEl .xlsx adjunto es solo una copia de respaldo: lo que cambies en él no llega a la matriz.' : '',
    extra && extra.problema ? '\nAviso: ' + extra.problema : ''
  ].filter((x) => x !== '').join('\n');
  try {
    MailApp.sendEmail({
      to: suc.correos.join(','),
      subject: (reporte.incompleto ? '[INCOMPLETO] ' : '') + (aud ? 'Auditoría: ' : 'Inventario: ') + nombreBase,
      body: cuerpo,
      attachments: extra && extra.xlsx ? [pdf, extra.xlsx] : [pdf]
    });
    return 'Enviado a ' + suc.correos.join(', ');
  } catch (e) {
    console.error('Correo no enviado: ' + e.message);
    return 'No se pudo enviar el correo (' + e.message + '). El PDF sí quedó en Drive.';
  }
}

/** Borra las filas de un inventario en 1_Sesiones, 2_Detalle y 3_Bitacora. */
function borrarFilasSesion_(idSesion) {
  quitarFilas_(hoja_(HOJAS.DETALLE), ENCABEZADOS.DETALLE.length,
    (r) => texto_(r[COL_DET.SESION]) === idSesion, COLUMNAS_CODIGO_DET);
  quitarFilas_(hoja_(HOJAS.BITACORA), ENCABEZADOS.BITACORA.length,
    (r) => texto_(r[COL_BIT.SESION]) === idSesion, [COL_BIT.CODIGO, COL_BIT.ANTERIOR, COL_BIT.NUEVO]);
  quitarFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length,
    (r) => texto_(r[COL_SES.ID]) === idSesion);
}

/** Quita caracteres que Drive o los correos no aceptan en nombres de archivo. */
function limpiarNombreArchivo_(nombre) {
  return texto_(nombre).replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ');
}

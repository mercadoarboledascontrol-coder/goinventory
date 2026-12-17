/**
 * ============================================================================
 *  GoInventory · Catalogo.gs
 *  Lectura de 0_Config (sucursales y empleados) y manejo de carpetas de
 *  Drive. Si una carpeta configurada desaparece, se crea otra en su lugar
 *  y se actualiza 0_Config: la app nunca se queda sin dónde trabajar.
 * ============================================================================
 */

/**
 * Lista de sucursales configuradas en 0_Config (columnas G:K).
 * @return {Array<{fila:number,nombre:string,codigo:string,idEntrada:string,idPdf:string,correos:string[]}>}
 */
function leerSucursales_() {
  return leerFilas_(hoja_(HOJAS.CONFIG), ENCABEZADOS.CONFIG.length)
    .map((f, i) => ({
      fila: i + 2,
      nombre: texto_(f[COL_SUC.NOMBRE]),
      codigo: normalizar_(f[COL_SUC.CODIGO]).toUpperCase().replace(/\s+/g, ''),
      idEntrada: extraerIdDrive_(f[COL_SUC.ENTRADA]),
      idPdf: extraerIdDrive_(f[COL_SUC.PDF]),
      idAudEntrada: extraerIdDrive_(f[COL_SUC.AUD_ENTRADA]),
      idAudPdf: extraerIdDrive_(f[COL_SUC.AUD_PDF]),
      correos: texto_(f[COL_SUC.CORREOS])
        .split(/[,;\s]+/)
        .map((c) => c.trim())
        .filter((c) => c.includes('@'))
    }))
    .filter((s) => s.nombre);
}

/** Busca una sucursal por su código de acceso (sin importar mayúsculas o espacios). */
function sucursalPorCodigo_(codigo) {
  const buscado = normalizar_(codigo).toUpperCase().replace(/\s+/g, '');
  if (!buscado) return null;
  return leerSucursales_().find((s) => s.codigo === buscado) || null;
}

/** Busca una sucursal por nombre. */
function sucursalPorNombre_(nombre) {
  const buscado = normalizar_(nombre);
  return leerSucursales_().find((s) => normalizar_(s.nombre) === buscado) || null;
}

/**
 * Lista de empleados de 0_Config (columnas A:D).
 * La columna "Sucursales" acepta varias separadas por coma; vacía = todas.
 */
function leerEmpleados_() {
  return leerFilas_(hoja_(HOJAS.CONFIG), ENCABEZADOS.CONFIG.length)
    .map((f) => ({
      nombre: texto_(f[COL_EMP.NOMBRE]),
      pin: texto_(f[COL_EMP.PIN]),
      sucursales: texto_(f[COL_EMP.SUCURSALES]).split(',').map(normalizar_).filter(Boolean),
      activo: normalizar_(f[COL_EMP.ACTIVO]) === 'si'
    }))
    .filter((e) => e.nombre);
}

/** Empleados activos que pueden contar en la sucursal indicada. */
function empleadosDeSucursal_(nombreSucursal) {
  const suc = normalizar_(nombreSucursal);
  return leerEmpleados_().filter(
    (e) => e.activo && (e.sucursales.length === 0 || e.sucursales.includes(suc))
  );
}

/** Carpeta donde vive la hoja maestra; ahí se crean carpetas de reemplazo. */
function carpetaRaiz_() {
  const archivo = DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId());
  const padres = archivo.getParents();
  return padres.hasNext() ? padres.next() : DriveApp.getRootFolder();
}

/** Devuelve la subcarpeta con ese nombre o la crea si no existe. */
function subcarpeta_(padre, nombre) {
  const it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

/**
 * Datos de cada tipo de carpeta de sucursal: dónde se guarda su ID en
 * 0_Config, cómo se llama si hay que crearla y si se comparte con la
 * cuenta de las tiendas (las de entrada, para que puedan subir Excel).
 * Es una función (no una constante) porque Apps Script puede cargar los
 * archivos en cualquier orden y COL_SUC vive en Config.gs.
 */
function tiposCarpeta_() {
  return {
  ENTRADA: { prop: 'idEntrada', columna: COL_SUC.ENTRADA, prefijo: 'Entrada_', compartir: true,
    descripcion: 'entrada de Excel', auditoria: false },
  PDF: { prop: 'idPdf', columna: COL_SUC.PDF, prefijo: 'Reportes_', compartir: false,
    descripcion: 'reportes PDF', auditoria: false },
  AUD_ENTRADA: { prop: 'idAudEntrada', columna: COL_SUC.AUD_ENTRADA, prefijo: 'Entrada_Auditoria_', compartir: true,
    descripcion: 'entrada de Excel de AUDITORÍA', auditoria: true },
  AUD_PDF: { prop: 'idAudPdf', columna: COL_SUC.AUD_PDF, prefijo: 'Reportes_Auditoria_', compartir: false,
    descripcion: 'reportes de AUDITORÍA', auditoria: true }
  };
}

/** Carpeta "Auditoria" junto a la hoja maestra (se crea si no existe). */
function carpetaAuditoria_() {
  return subcarpeta_(carpetaRaiz_(), AJUSTES.CARPETA_AUDITORIA);
}

/**
 * Abre una carpeta de la sucursal. Si fue enviada a la papelera la
 * restaura; si ya no existe crea una nueva, guarda su ID en 0_Config y
 * avisa a la cuenta de los jefes.
 * @param {Object} suc  Sucursal de leerSucursales_().
 * @param {'ENTRADA'|'PDF'|'AUD_ENTRADA'|'AUD_PDF'} tipo
 * @return {GoogleAppsScript.Drive.Folder}
 */
function carpetaSucursal_(suc, tipo) {
  const t = tiposCarpeta_()[tipo];
  const id = suc[t.prop];

  if (id) {
    try {
      const carpeta = DriveApp.getFolderById(id);
      if (carpeta.isTrashed()) carpeta.setTrashed(false);
      return carpeta;
    } catch (e) {
      // La carpeta no existe o no hay permiso: se crea una nueva abajo.
    }
  }

  const padre = t.auditoria ? carpetaAuditoria_() : carpetaRaiz_();
  const nueva = padre.createFolder(t.prefijo + suc.nombre.replace(/\s+/g, '_'));
  hoja_(HOJAS.CONFIG).getRange(suc.fila, t.columna + 1).setValue(nueva.getId());
  suc[t.prop] = nueva.getId();

  let compartida = '';
  if (t.compartir && AJUSTES.CORREO_CUENTA_TIENDAS) {
    try {
      nueva.addEditor(AJUSTES.CORREO_CUENTA_TIENDAS);
      compartida = '\nSe compartió con ' + AJUSTES.CORREO_CUENTA_TIENDAS + ' para que puedan subir Excel.';
    } catch (e) {
      compartida = '\nNo se pudo compartir con la cuenta de tiendas: ' + e.message;
    }
  }

  // Si la carpeta nunca existió (por ejemplo, al instalar la versión 2.1)
  // no hace falta avisar: instalar() ya lo dice en su resumen.
  if (id) {
    avisarAdministrador_(
      'Se creó una carpeta nueva para ' + suc.nombre,
      'La carpeta de ' + t.descripcion + ' de la sucursal ' + suc.nombre + ' no se encontró (pudo haberse borrado).\n' +
        'Se creó una nueva: ' + nueva.getUrl() + compartida + '\n' +
        'El ID ya quedó actualizado en la pestaña 0_Config.'
    );
  }
  return nueva;
}

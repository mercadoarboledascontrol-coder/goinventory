/**
 * ============================================================================
 *  GoInventory · Auditoria.gs
 *  Todo lo propio de la auditoría multi-sucursal:
 *
 *  1. Al cerrar cada departamento de auditoría se crea una HOJA EDITABLE de
 *     Google con el resultado (en la carpeta de reportes de auditoría de la
 *     sucursal) y se manda también como .xlsx adjunto en el correo.
 *     Los jefes corrigen en la hoja de Google; la matriz lee de ahí.
 *
 *  2. Menú GoInventory → Auditoría → "Generar matriz maestra": junta las 3
 *     sucursales en un archivo nuevo dentro de la carpeta Auditoria, con
 *     las pestañas Matriz, Codigos_Corregidos, No_Listados, Bajas_D,
 *     Posibles_Duplicados y Para_POS.
 *
 *  3. Menú GoInventory → Auditoría → "Limpiar datos de auditoría": borra de
 *     la hoja maestra las filas de una auditoría terminada (las hojas
 *     editables, los PDF y la matriz se quedan en Drive).
 * ============================================================================
 */

/** Columnas de la hoja editable de cada departamento (fila 1 = encabezados). */
const HOJA_EDITABLE = {
  ENCABEZADOS: ['ID_Fila', 'Producto', 'Codigo_Sistema', 'Codigo_Nuevo', 'Verificacion', 'Existencia_Sistema',
    'Conteo', 'Sistema_En_Caja', 'Diferencia', 'Marca', 'Detalle_Marca', 'Nota'],
  COL: { ID: 0, PRODUCTO: 1, CODIGO: 2, COD_NUEVO: 3, VERIFICACION: 4, EXISTENCIA: 5, CONTEO: 6,
    SIS_FINAL: 7, DIFERENCIA: 8, MARCA: 9, DET_MARCA: 10, NOTA: 11 },
  NOMBRE_DATOS: 'Resultado',
  NOMBRE_LEEME: 'Leeme'
};

/* ===========================================================================
 *  1. Hoja editable y .xlsx de un departamento
 * ========================================================================= */

/**
 * Crea la hoja de Google editable con el resultado de un departamento.
 * @param {Object} reporte  Resultado de armarReporte_().
 * @param {GoogleAppsScript.Drive.Folder} carpeta
 * @param {string} nombre
 * @return {{id:string, url:string}}
 */
function crearHojaEditable_(reporte, carpeta, nombre) {
  const C = HOJA_EDITABLE.COL;
  const libro = SpreadsheetApp.create(nombre);
  const datos = libro.getSheets()[0];
  datos.setName(HOJA_EDITABLE.NOMBRE_DATOS);

  const todas = reporte.lineas.concat(reporte.noListados);
  const filas = todas.map((l) => {
    const f = new Array(HOJA_EDITABLE.ENCABEZADOS.length).fill('');
    f[C.ID] = l.idFila;
    f[C.PRODUCTO] = l.producto;
    f[C.CODIGO] = l.codigo;
    f[C.COD_NUEVO] = l.codigoNuevo;
    f[C.VERIFICACION] = l.verificacion;
    f[C.EXISTENCIA] = l.nuevo ? '' : l.existencia;
    f[C.CONTEO] = l.contado === null ? '' : l.contado;
    f[C.SIS_FINAL] = l.sisFinal === null ? '' : l.sisFinal;
    f[C.DIFERENCIA] = l.nuevo || l.diferencia === null ? '' : l.diferencia;
    f[C.MARCA] = l.marca;
    f[C.DET_MARCA] = l.detalleMarca;
    f[C.NOTA] = l.nota;
    return f;
  });

  datos.getRange(1, 1, 1, HOJA_EDITABLE.ENCABEZADOS.length).setValues([HOJA_EDITABLE.ENCABEZADOS]).setFontWeight('bold');
  datos.setFrozenRows(1);
  if (filas.length > 0) {
    const rango = datos.getRange(2, 1, filas.length, HOJA_EDITABLE.ENCABEZADOS.length);
    marcarTexto_(rango, filas.length, [C.CODIGO, C.COD_NUEVO]);
    rango.setValues(filas);
    const regla = SpreadsheetApp.newDataValidation()
      .requireValueInList([MARCA.D, MARCA.SIN_EXISTENCIA, MARCA.OTRO_NOMBRE, MARCA.N, MARCA.N_ANULADO], true)
      .setAllowInvalid(false)
      .build();
    datos.getRange(2, C.MARCA + 1, filas.length, 1).setDataValidation(regla);
  }
  try {
    datos.hideColumns(C.ID + 1);
  } catch (e) {
    // No es grave si no se puede ocultar.
  }

  const leeme = libro.insertSheet(HOJA_EDITABLE.NOMBRE_LEEME);
  const instrucciones = [
    ['Auditoría · ' + reporte.sucursal + ' · ' + reporte.tipo],
    ['Responsable: ' + reporte.responsable + ' · Cerrado: ' + reporte.fechaCierre],
    [''],
    ['Cómo corregir'],
    ['Corrige directamente en la pestaña "' + HOJA_EDITABLE.NOMBRE_DATOS + '". La matriz maestra lee esta hoja, así que lo que cambies aquí cuenta.'],
    ['Puedes cambiar: Conteo, Codigo_Nuevo, Marca y Detalle_Marca. No borres ni muevas filas; la columna oculta ID_Fila las identifica.'],
    ['El archivo .xlsx que llegó por correo es solo una copia de respaldo: lo que cambies ahí NO llega a la matriz.'],
    [''],
    ['Marcas'],
    ['(vacío) = producto contado normalmente.'],
    [MARCA.D + ' = descontinuado: se dará de baja.'],
    [MARCA.SIN_EXISTENCIA + ' = no había en ese momento (cuenta como 0).'],
    [MARCA.OTRO_NOMBRE + ' = está en la tienda con otro nombre (Detalle_Marca dice cuál).'],
    [MARCA.N + ' = producto no listado que se agregó en el conteo.'],
    [MARCA.N_ANULADO + ' = producto no listado que se agregó por error (no cuenta).'],
    [''],
    ['Verificacion'],
    [VERIFICACION.ESCANEADO + ' = el código se confirmó con la cámara.'],
    [VERIFICACION.SIN_CODIGO + ' = el producto no tiene código de barras.'],
    [VERIFICACION.CORREGIDO + ' = el código registrado estaba mal; el bueno está en Codigo_Nuevo [C].']
  ];
  leeme.getRange(1, 1, instrucciones.length, 1).setValues(instrucciones);

  const archivo = DriveApp.getFileById(libro.getId());
  archivo.moveTo(carpeta);
  archivo.setDescription(AJUSTES.MARCA_ARCHIVOS + ' · AUDITORIA · ' + reporte.idSesion);
  return { id: libro.getId(), url: libro.getUrl() };
}

/**
 * Exporta una hoja de Google como .xlsx para adjuntarla al correo.
 * @return {GoogleAppsScript.Base.Blob|null}  null si no se pudo (el correo sale sin el adjunto).
 */
function exportarXlsx_(idHoja, nombre) {
  try {
    SpreadsheetApp.flush();
    const r = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + idHoja + '/export?format=xlsx', {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    if (r.getResponseCode() !== 200) throw new Error('respuesta ' + r.getResponseCode());
    return r.getBlob().setName(nombre + '.xlsx');
  } catch (e) {
    console.error('No se pudo exportar el .xlsx: ' + e.message);
    return null;
  }
}

/* ===========================================================================
 *  2. Matriz maestra
 * ========================================================================= */

/**
 * Lee el resultado de un departamento de auditoría. Si existe su hoja
 * editable, se toman de ahí las correcciones de los jefes (Conteo,
 * Codigo_Nuevo, Marca, Detalle_Marca); si no, de 2_Detalle.
 */
function leerDepartamentoAuditoria_(ses, filasDetalle) {
  const idSesion = texto_(ses[COL_SES.ID]);
  const lineas = {};
  filasDetalle.filter((r) => texto_(r[COL_DET.SESION]) === idSesion).forEach((r) => {
    lineas[texto_(r[COL_DET.ID])] = {
      idFila: texto_(r[COL_DET.ID]),
      producto: texto_(r[COL_DET.PRODUCTO]),
      codigo: codigo_(r[COL_DET.CODIGO]),
      codigoNuevo: codigo_(r[COL_DET.COD_NUEVO]),
      verificacion: texto_(r[COL_DET.VERIFICACION]),
      existencia: numero_(r[COL_DET.EXISTENCIA]) || 0,
      conteo: numero_(r[COL_DET.CONTEO_FIN]),
      marca: texto_(r[COL_DET.MARCA]),
      detalleMarca: texto_(r[COL_DET.DET_MARCA])
    };
  });

  let fuente = 'hoja maestra';
  const url = texto_(ses[COL_SES.URL_HOJA]);
  const idHoja = (url.match(/\/d\/([a-zA-Z0-9_-]+)/) || [])[1];
  if (idHoja) {
    try {
      const hoja = SpreadsheetApp.openById(idHoja).getSheetByName(HOJA_EDITABLE.NOMBRE_DATOS);
      const C = HOJA_EDITABLE.COL;
      leerFilas_(hoja, HOJA_EDITABLE.ENCABEZADOS.length).forEach((f) => {
        const l = lineas[texto_(f[C.ID])];
        if (!l) return;
        l.conteo = numero_(f[C.CONTEO]);
        l.codigoNuevo = codigo_(f[C.COD_NUEVO]);
        l.marca = texto_(f[C.MARCA]);
        l.detalleMarca = texto_(f[C.DET_MARCA]);
        if (l.codigoNuevo && l.codigoNuevo !== l.codigo) l.verificacion = VERIFICACION.CORREGIDO;
        if (!l.codigoNuevo && l.verificacion === VERIFICACION.CORREGIDO) l.verificacion = VERIFICACION.ESCANEADO;
      });
      fuente = 'hoja editable';
    } catch (e) {
      fuente = 'hoja maestra (no se pudo abrir la hoja editable: ' + e.message + ')';
    }
  }
  return { lineas: Object.keys(lineas).map((k) => lineas[k]), fuente: fuente };
}

/**
 * Lo que vale como "contado" en la matriz:
 *  - número contado (lo que corrigieron los jefes, si lo hicieron);
 *  - 0 si la causa fue sin existencia, descontinuado u otro nombre
 *    (en el caso de otro nombre, lo contado está en el producto [N]);
 *  - null si nunca se contó ni tiene causa (quedó incompleto).
 */
function contadoMatriz_(l) {
  if (l.conteo !== null) return l.conteo;
  if ([MARCA.SIN_EXISTENCIA, MARCA.D, MARCA.OTRO_NOMBRE].includes(l.marca)) return 0;
  return null;
}

/**
 * Construye la matriz maestra con todas las sucursales que tengan
 * inventarios de auditoría en la hoja maestra.
 * @return {{url:string, resumen:string}}
 */
function generarMatrizAuditoria_() {
  const sesiones = leerFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length).filter(esAuditoria_);
  if (sesiones.length === 0) throw new Error('No hay inventarios de auditoría en la hoja maestra.');
  const detalle = leerFilas_(hoja_(HOJAS.DETALLE), ENCABEZADOS.DETALLE.length);
  const bitacora = leerFilas_(hoja_(HOJAS.BITACORA), ENCABEZADOS.BITACORA.length);

  const sucursales = [];
  const avisos = [];
  const productos = {};          // clave → fila de la matriz
  const noListados = [];
  const corregidos = [];
  const idsAud = {};

  sesiones.forEach((ses) => {
    const suc = texto_(ses[COL_SES.SUCURSAL]);
    const depto = texto_(ses[COL_SES.TIPO]);
    idsAud[texto_(ses[COL_SES.ID])] = suc;
    if (!sucursales.includes(suc)) sucursales.push(suc);
    if (texto_(ses[COL_SES.ESTADO]) !== ESTADO_SESION.CERRADO) {
      avisos.push(suc + ' · ' + depto + ': todavía NO está cerrado (se usa lo que lleva contado).');
    }
    const dep = leerDepartamentoAuditoria_(ses, detalle);
    if (dep.fuente.indexOf('(') >= 0) avisos.push(suc + ' · ' + depto + ': ' + dep.fuente);

    dep.lineas.forEach((l) => {
      if (l.marca === MARCA.N_ANULADO) return;
      if (l.marca === MARCA.N) {
        noListados.push([suc, depto, l.producto, l.codigo, l.conteo === null ? '' : l.conteo]);
        return;
      }
      const clave = l.codigo ? 'C:' + l.codigo.replace(/^0+/, '') : 'P:' + normalizar_(l.producto);
      const p = productos[clave] || (productos[clave] = {
        departamento: depto, producto: l.producto, codigo: l.codigo, nuevos: [], porSucursal: {}
      });
      p.porSucursal[suc] = { existencia: l.existencia, contado: contadoMatriz_(l), marca: l.marca, detalle: l.detalleMarca };
      if (l.verificacion === VERIFICACION.CORREGIDO && l.codigoNuevo) {
        if (!p.nuevos.includes(l.codigoNuevo)) p.nuevos.push(l.codigoNuevo);
        corregidos.push([suc, depto, l.producto, l.codigo, l.codigoNuevo]);
      }
    });
  });

  // ---------- Pestaña Matriz ----------
  const encMatriz = ['Departamento', 'Producto', 'Codigo_Sistema', 'Codigo_Corregido'];
  sucursales.forEach((s) => encMatriz.push('Sistema_' + s, 'Contado_' + s, 'Marca_' + s));
  encMatriz.push('Total_Sistema', 'Total_Contado', 'Diferencia', 'Accion_Sugerida');

  const claves = Object.keys(productos).sort((a, b) => {
    const pa = productos[a];
    const pb = productos[b];
    return pa.departamento.localeCompare(pb.departamento, 'es') || pa.producto.localeCompare(pb.producto, 'es', { sensitivity: 'base' });
  });

  const filasMatriz = [];
  const filasPos = [];
  const filasBajas = [];
  claves.forEach((k) => {
    const p = productos[k];
    const fila = [p.departamento, p.producto, p.codigo, p.nuevos.join(' / ')];
    let totalSis = 0;
    let totalCont = 0;
    let incompleto = false;
    const marcasD = [];
    const fPos = [];
    sucursales.forEach((s) => {
      const d = p.porSucursal[s];
      if (!d) {
        fila.push('', '', 'NO VINO EN SU EXCEL');
        fPos.push('');
        return;
      }
      totalSis += d.existencia;
      if (d.contado === null) incompleto = true; else totalCont += d.contado;
      if (d.marca === MARCA.D) marcasD.push(s);
      fila.push(d.existencia, d.contado === null ? '' : d.contado,
        d.marca + (d.marca === MARCA.OTRO_NOMBRE && d.detalle ? ': ' + d.detalle : ''));
      fPos.push(d.contado === null ? '' : d.contado);
    });
    const presentes = sucursales.filter((s) => p.porSucursal[s]).length;
    const dif = redondear_(totalCont - totalSis);
    const acciones = [];
    if (marcasD.length > 0 && marcasD.length === presentes) acciones.push('Dar de baja (descontinuado en todas)');
    else if (marcasD.length > 0) acciones.push('Revisar: descontinuado solo en ' + marcasD.join(', '));
    if (p.nuevos.length > 1) acciones.push('Revisar: se reportaron códigos distintos');
    else if (p.nuevos.length === 1) acciones.push('Actualizar código');
    if (incompleto) acciones.push('Falta contar en alguna sucursal');
    else if (dif !== 0) acciones.push('Ajustar existencia');

    fila.push(redondear_(totalSis), incompleto ? '' : redondear_(totalCont), incompleto ? '' : dif, acciones.join(' · ') || 'Sin cambios');
    filasMatriz.push(fila);

    const codigoFinal = p.nuevos.length === 1 ? p.nuevos[0] : p.codigo;
    if (marcasD.length > 0 && marcasD.length === presentes) filasBajas.push([p.departamento, p.producto, p.codigo]);
    else filasPos.push([codigoFinal, p.producto, p.departamento].concat(fPos));
  });

  // ---------- Posibles duplicados ----------
  const duplicados = [];
  const porNombre = {};
  claves.forEach((k) => {
    const p = productos[k];
    const n = normalizar_(p.producto);
    (porNombre[n] = porNombre[n] || []).push(p);
  });
  Object.keys(porNombre).forEach((n) => {
    const grupo = porNombre[n];
    if (grupo.length > 1) {
      duplicados.push(['Mismo nombre, códigos distintos', grupo[0].producto,
        grupo.map((p) => p.codigo || 'sin código').join(' / '), grupo.map((p) => p.departamento).join(' / ')]);
    }
  });
  const porCodigoNuevo = {};
  claves.forEach((k) => {
    const p = productos[k];
    p.nuevos.forEach((c) => {
      const limpio = c.replace(/^0+/, '');
      (porCodigoNuevo[limpio] = porCodigoNuevo[limpio] || []).push(p);
    });
    if (p.codigo) {
      const limpio = p.codigo.replace(/^0+/, '');
      (porCodigoNuevo[limpio] = porCodigoNuevo[limpio] || []).push(p);
    }
  });
  Object.keys(porCodigoNuevo).forEach((c) => {
    const grupo = porCodigoNuevo[c].filter((p, i, a) => a.indexOf(p) === i);
    if (grupo.length > 1) {
      duplicados.push(['Mismo código en varios productos', grupo.map((p) => p.producto).join(' / '), c,
        grupo.map((p) => p.departamento).join(' / ')]);
    }
  });
  bitacora.filter((b) => idsAud[texto_(b[COL_BIT.SESION])] && texto_(b[COL_BIT.EVENTO]) === EVENTOS.CODIGO_DE_OTRO)
    .forEach((b) => duplicados.push(['Código escaneado de otro producto (' + texto_(b[COL_BIT.SUCURSAL]) + ')',
      texto_(b[COL_BIT.PRODUCTO]) + ' / ' + texto_(b[COL_BIT.DETALLE]), texto_(b[COL_BIT.NUEVO]), '']));

  // ---------- Archivo ----------
  const nombre = 'Matriz Auditoria ' + formatoFecha_(new Date(), 'yyyy-MM-dd HH-mm');
  const libro = SpreadsheetApp.create(nombre);
  const escribir = (hoja, encabezados, filas, columnasTexto) => {
    hoja.getRange(1, 1, 1, encabezados.length).setValues([encabezados]).setFontWeight('bold');
    hoja.setFrozenRows(1);
    if (filas.length === 0) return;
    const rango = hoja.getRange(2, 1, filas.length, encabezados.length);
    marcarTexto_(rango, filas.length, columnasTexto);
    rango.setValues(filas);
  };
  const h1 = libro.getSheets()[0];
  h1.setName('Matriz');
  escribir(h1, encMatriz, filasMatriz, [2, 3]);
  escribir(libro.insertSheet('Codigos_Corregidos'), ['Sucursal', 'Departamento', 'Producto', 'Codigo_Anterior', 'Codigo_Correcto'], corregidos, [3, 4]);
  escribir(libro.insertSheet('No_Listados'), ['Sucursal', 'Departamento', 'Producto', 'Codigo', 'Cantidad'], noListados, [3]);
  escribir(libro.insertSheet('Bajas_D'), ['Departamento', 'Producto', 'Codigo'], filasBajas, [2]);
  escribir(libro.insertSheet('Posibles_Duplicados'), ['Motivo', 'Productos', 'Codigo(s)', 'Departamento(s)'], duplicados, [2]);
  escribir(libro.insertSheet('Para_POS'), ['Codigo', 'Producto', 'Departamento'].concat(sucursales.map((s) => 'Existencia_' + s)), filasPos, [0]);
  const notas = [['Matriz generada el ' + formatoFecha_(new Date(), 'dd/MM/yyyy HH:mm')], [''],
    ['Para_POS es un formato general (código final, producto y existencia contada por sucursal).'],
    ['Antes de importarla al punto de venta, ajusta columnas y nombres a la plantilla de importación del POS.'],
    ['Los productos no listados [N] están en su propia pestaña: hay que darlos de alta en el POS antes de cargar su existencia.'],
    [''], ['Avisos:']].concat(avisos.length ? avisos.map((a) => [a]) : [['Ninguno: todos los departamentos están cerrados.']]);
  libro.insertSheet('Leeme').getRange(1, 1, notas.length, 1).setValues(notas);

  const archivo = DriveApp.getFileById(libro.getId());
  archivo.moveTo(carpetaAuditoria_());
  archivo.setDescription(AJUSTES.MARCA_ARCHIVOS + ' · MATRIZ AUDITORIA');

  const resumen = [
    'Se creó "' + nombre + '" en la carpeta ' + AJUSTES.CARPETA_AUDITORIA + '.',
    'Sucursales: ' + sucursales.join(', ') + ' · Departamentos: ' + sesiones.length,
    'Productos: ' + filasMatriz.length + ' · Códigos corregidos: ' + corregidos.length +
      ' · No listados: ' + noListados.length + ' · Bajas: ' + filasBajas.length +
      ' · Posibles duplicados: ' + duplicados.length,
    avisos.length ? '\nAvisos:\n' + avisos.join('\n') : ''
  ].join('\n');
  return { url: libro.getUrl(), resumen: resumen };
}

/* ===========================================================================
 *  3. Limpiar datos de una auditoría terminada
 * ========================================================================= */

/**
 * Borra de la hoja maestra las filas de auditoría. Solo se permite si todos
 * los inventarios de auditoría ya están cerrados. Debe llamarse dentro de conBloqueo_.
 * @return {number} Inventarios de auditoría borrados.
 */
function limpiarAuditoria_() {
  const sesiones = leerFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length).filter(esAuditoria_);
  if (sesiones.length === 0) return 0;
  const abiertos = sesiones.filter((f) => texto_(f[COL_SES.ESTADO]) !== ESTADO_SESION.CERRADO);
  if (abiertos.length > 0) {
    throw new Error('Todavía hay ' + abiertos.length + ' inventarios de auditoría sin cerrar: ' +
      abiertos.map((f) => texto_(f[COL_SES.SUCURSAL]) + ' · ' + texto_(f[COL_SES.TIPO])).join(', '));
  }
  sesiones.forEach((f) => borrarFilasSesion_(texto_(f[COL_SES.ID])));
  return sesiones.length;
}

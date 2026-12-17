/**
 * ============================================================================
 *  GoInventory · Importacion.gs
 *  Convierte los Excel que suben las tiendas en inventarios listos para
 *  contar. Funciona igual que antes:
 *    1. La PC de la tienda sube el Excel a la carpeta de entrada.
 *    2. Se leen los productos con existencia mayor a 0.
 *    3. Se crea un inventario por cada departamento del Excel.
 *    4. El Excel se renombra con fecha y se mueve a "Procesados".
 *  Se ejecuta al abrir la app (solo esa sucursal) y cada 10 minutos.
 *
 *  AUDITORÍA: cada sucursal tiene además una carpeta de entrada solo para
 *  auditoría. Los Excel de ahí se importan igual, pero:
 *    - entran TODOS los productos (también con existencia 0 o negativa),
 *    - el inventario dura 48 horas en lugar de caducar a medianoche,
 *    - no se acepta un segundo Excel si la sucursal ya tiene una auditoría abierta.
 * ============================================================================
 */

/** Encabezados que se reconocen en el Excel (sin acentos, en minúsculas). */
const COLUMNAS_EXCEL = {
  DEPARTAMENTO: ['departamento', 'depto', 'seccion', 'categoria', 'linea'],
  PRODUCTO: ['producto', 'articulo', 'descripcion', 'nombre'],
  CODIGO: ['codigo', 'cod', 'sku', 'barcode', 'codigo de barras'],
  EXISTENCIA: ['existencia', 'existencias', 'stock', 'cantidad']
};

/** Importa los Excel pendientes de todas las sucursales. */
function importarTodas_() {
  let total = 0;
  leerSucursales_().forEach((suc) => {
    try {
      total += importarSucursal_(suc);
    } catch (e) {
      console.error('Importación de ' + suc.nombre + ': ' + e.message);
    }
  });
  return total;
}

/**
 * Importa los Excel de las carpetas de entrada (diaria y de auditoría) de
 * una sucursal. Debe llamarse dentro de conBloqueo_.
 * @return {number} Inventarios nuevos creados.
 */
function importarSucursal_(suc) {
  return importarCarpeta_(suc, MODO.DIARIO) + importarCarpeta_(suc, MODO.AUDITORIA);
}

/** Importa los Excel de una de las dos carpetas de entrada de la sucursal. */
function importarCarpeta_(suc, modo) {
  const esAud = modo === MODO.AUDITORIA;
  const entrada = carpetaSucursal_(suc, esAud ? 'AUD_ENTRADA' : 'ENTRADA');
  let creados = 0;
  const archivos = entrada.getFiles();

  while (archivos.hasNext()) {
    const archivo = archivos.next();
    if (!esExcel_(archivo)) continue;

    const nombreOriginal = archivo.getName();
    const sello = formatoFecha_(new Date(), 'yyyy-MM-dd_HH-mm');
    try {
      if (esAud && hayAuditoriaAbierta_(suc.nombre)) {
        throw new Error('La sucursal ya tiene una auditoría abierta. Ciérrala (o espera a que venza) ' +
          'antes de cargar otra; así no se duplican los productos.');
      }
      const productos = leerExcel_(archivo, esAud);
      if (esAud && productos.length === 0) throw new Error('El Excel no trae productos que se puedan importar.');
      creados += crearInventarios_(suc.nombre, productos, modo);
      archivo.setName(sello + '_' + nombreOriginal);
      archivo.moveTo(subcarpeta_(entrada, AJUSTES.CARPETA_PROCESADOS));
    } catch (e) {
      // Un Excel dañado se aparta para que no se reintente cada 10 minutos.
      archivo.setName(sello + '_ERROR_' + nombreOriginal);
      archivo.moveTo(subcarpeta_(entrada, AJUSTES.CARPETA_CON_ERROR));
      avisarAdministrador_(
        'No se pudo importar un Excel' + (esAud ? ' de AUDITORÍA' : '') + ' de ' + suc.nombre,
        'Archivo: ' + nombreOriginal + '\nMotivo: ' + e.message + '\n\n' +
          'Se movió a la subcarpeta "' + AJUSTES.CARPETA_CON_ERROR + '". ' +
          'Revisa el archivo y vuelve a subirlo a la carpeta de entrada.'
      );
    }
  }
  return creados;
}

/** true si la sucursal tiene algún inventario de auditoría sin cerrar. */
function hayAuditoriaAbierta_(nombreSucursal) {
  return leerFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length).some((f) =>
    esAuditoria_(f) && texto_(f[COL_SES.ESTADO]) !== ESTADO_SESION.CERRADO &&
    normalizar_(f[COL_SES.SUCURSAL]) === normalizar_(nombreSucursal));
}

/** true si el archivo es .xlsx o .xls. */
function esExcel_(archivo) {
  const nombre = archivo.getName().toLowerCase();
  const tipo = archivo.getMimeType();
  return nombre.endsWith('.xlsx') || nombre.endsWith('.xls') ||
    tipo === MimeType.MICROSOFT_EXCEL || tipo === MimeType.MICROSOFT_EXCEL_LEGACY;
}

/**
 * Lee el Excel convirtiéndolo a una hoja de Google temporal (que se borra
 * al terminar). Devuelve solo productos con nombre y existencia mayor a 0.
 * Requiere el servicio avanzado "Drive API" activado.
 */
function leerExcel_(archivo, todos) {
  const temporal = Drive.Files.create(
    { name: 'TEMP_IMPORT_' + Date.now(), mimeType: MimeType.GOOGLE_SHEETS },
    archivo.getBlob()
  );
  try {
    const valores = SpreadsheetApp.openById(temporal.id).getSheets()[0].getDataRange().getValues();
    return extraerProductos_(valores, todos);
  } finally {
    Drive.Files.remove(temporal.id);
  }
}

/**
 * Convierte la tabla del Excel (primera fila = encabezados) en productos.
 * Si no reconoce un encabezado usa la posición clásica:
 * A=Departamento, B=Producto, C=Código, D=Existencia.
 * @param {boolean} todos  true (auditoría): incluir también existencia 0, negativa o vacía.
 */
function extraerProductos_(valores, todos) {
  if (valores.length < 2) return [];
  const encabezados = valores[0].map(normalizar_);
  const columna = (candidatos, porDefecto) => {
    const i = encabezados.findIndex((h) => candidatos.includes(h));
    return i >= 0 ? i : porDefecto;
  };
  const cDepto = columna(COLUMNAS_EXCEL.DEPARTAMENTO, 0);
  const cProd = columna(COLUMNAS_EXCEL.PRODUCTO, 1);
  const cCod = columna(COLUMNAS_EXCEL.CODIGO, 2);
  const cExist = columna(COLUMNAS_EXCEL.EXISTENCIA, 3);

  const productos = [];
  for (let i = 1; i < valores.length; i++) {
    const fila = valores[i];
    const producto = texto_(fila[cProd]);
    const existencia = numero_(fila[cExist]);
    if (!producto) continue;
    if (!todos && (existencia === null || existencia <= 0)) continue;
    productos.push({
      departamento: texto_(fila[cDepto]) || 'General',
      producto: producto,
      codigo: codigo_(fila[cCod]),
      existencia: existencia === null ? 0 : redondear_(existencia)
    });
  }
  return productos;
}

/**
 * Crea un inventario por departamento en 1_Sesiones y sus productos
 * (ordenados alfabéticamente) en 2_Detalle.
 * @param {string} modo  MODO.DIARIO o MODO.AUDITORIA
 * @return {number} Cuántos inventarios se crearon.
 */
function crearInventarios_(nombreSucursal, productos, modo) {
  const esAud = modo === MODO.AUDITORIA;
  const porDepto = {};
  productos.forEach((p) => {
    (porDepto[p.departamento] = porDepto[p.departamento] || []).push(p);
  });

  const ahora = new Date();
  const vence = esAud ? new Date(ahora.getTime() + AJUSTES.HORAS_AUDITORIA * 3600000) : '';
  const filasSesion = [];
  const filasDetalle = [];

  Object.keys(porDepto).forEach((depto, n) => {
    const items = porDepto[depto].sort((a, b) =>
      a.producto.localeCompare(b.producto, 'es', { sensitivity: 'base' })
    );
    const idSesion = (esAud ? 'AUD-' : 'SES-') + formatoFecha_(ahora, 'yyyyMMdd-HHmmss') + '-' +
      String(n + 1).padStart(2, '0') + '-' + Math.floor(100 + Math.random() * 900);

    filasSesion.push([idSesion, nombreSucursal, depto, '', 'NO', ahora, '',
      ESTADO_SESION.PENDIENTE, items.length, '', '', esAud ? MODO.AUDITORIA : MODO.DIARIO, vence, '']);

    items.forEach((p, i) => {
      filasDetalle.push([
        idSesion + '-F' + String(i + 1).padStart(4, '0'), idSesion, p.producto, p.codigo,
        p.existencia, '', '', '', '', '', 0, '', ESTADO_LINEA.PENDIENTE, '', i + 1, '', '', '', ''
      ]);
    });
  });

  anexarFilas_(hoja_(HOJAS.SESIONES), filasSesion);
  anexarFilas_(hoja_(HOJAS.DETALLE), filasDetalle, COLUMNAS_CODIGO_DET);
  return filasSesion.length;
}

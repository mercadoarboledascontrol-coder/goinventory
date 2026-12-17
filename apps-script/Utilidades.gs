/**
 * ============================================================================
 *  GoInventory · Utilidades.gs
 *  Funciones pequeñas que usan todos los demás archivos: leer y escribir
 *  hojas, convertir números y fechas, normalizar texto, bloqueos y errores.
 * ============================================================================
 */

/**
 * Crea un error "esperado" que la app le muestra al usuario tal cual.
 * @param {string} codigo  Código corto que la app usa para decidir qué hacer.
 * @param {string} mensaje Texto en lenguaje simple para el usuario.
 */
function errorApp_(codigo, mensaje) {
  const err = new Error(mensaje);
  err.codigo = codigo;
  return err;
}

/**
 * Ejecuta fn() con el bloqueo del script para que dos teléfonos no escriban
 * en la hoja al mismo tiempo. Si la hoja está ocupada demasiado tiempo,
 * avisa con el código OCUPADO para que la app reintente sola.
 */
function conBloqueo_(fn, milisegundos) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(milisegundos || 20000)) {
    throw errorApp_('OCUPADO', 'El servidor está ocupado. Se reintentará en unos segundos.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Devuelve la pestaña indicada o lanza un error claro si no existe. */
function hoja_(nombre) {
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nombre);
  if (!hoja) throw new Error('Falta la pestaña "' + nombre + '" en la hoja maestra.');
  return hoja;
}

/** Lee todas las filas de datos (sin encabezado) con el número de columnas dado. */
function leerFilas_(hoja, numColumnas) {
  const ultima = hoja.getLastRow();
  if (ultima < 2) return [];
  return hoja.getRange(2, 1, ultima - 1, numColumnas).getValues();
}

/** Agrega filas al final de la hoja en una sola escritura. */
function anexarFilas_(hoja, filas, columnaTexto) {
  if (filas.length === 0) return;
  const inicio = hoja.getLastRow() + 1;
  const rango = hoja.getRange(inicio, 1, filas.length, filas[0].length);
  // Las columnas de códigos se marcan como texto ANTES de escribir para que
  // no se pierdan los ceros a la izquierda (ej. 0075010).
  marcarTexto_(rango, filas.length, columnaTexto);
  rango.setValues(filas);
}

/** Pone formato de texto a una o varias columnas (índices base 0) de un rango. */
function marcarTexto_(rango, numFilas, columnas) {
  if (columnas === undefined || columnas === null) return;
  [].concat(columnas).forEach((c) => rango.offset(0, c, numFilas, 1).setNumberFormat('@'));
}

/**
 * Escribe solo las filas indicadas (índices de "filas", base 0) agrupándolas
 * en bloques continuos. Así no se reescribe media hoja por un solo cambio.
 */
function escribirFilas_(hoja, filas, indices, numColumnas, columnaTexto) {
  const orden = Array.from(new Set(indices)).sort((a, b) => a - b);
  let i = 0;
  while (i < orden.length) {
    let j = i;
    while (j + 1 < orden.length && orden[j + 1] === orden[j] + 1) j++;
    const bloque = filas.slice(orden[i], orden[j] + 1);
    const rango = hoja.getRange(orden[i] + 2, 1, bloque.length, numColumnas);
    marcarTexto_(rango, bloque.length, columnaTexto);
    rango.setValues(bloque);
    i = j + 1;
  }
}

/**
 * Quita de una hoja todas las filas que cumplan la condición, reescribiendo
 * el bloque restante en una sola operación (mucho más rápido que borrar
 * fila por fila).
 * @return {number} Cuántas filas se quitaron.
 */
function quitarFilas_(hoja, numColumnas, debeQuitarse, columnaTexto) {
  const filas = leerFilas_(hoja, numColumnas);
  const quedan = filas.filter((f) => !debeQuitarse(f));
  const quitadas = filas.length - quedan.length;
  if (quitadas === 0) return 0;
  hoja.getRange(2, 1, filas.length, numColumnas).clearContent();
  anexarFilas_(hoja, quedan, columnaTexto);
  return quitadas;
}

/** Convierte un valor de celda a texto sin espacios sobrantes. */
function texto_(valor) {
  return String(valor === null || valor === undefined ? '' : valor).trim();
}

/** Código de producto como texto, sin el apóstrofo que a veces trae Sheets. */
function codigo_(valor) {
  return texto_(valor).replace(/^'/, '');
}

/**
 * Convierte a número aceptando coma decimal ("1,5"). Devuelve null si la
 * celda está vacía o no es un número.
 */
function numero_(valor) {
  if (valor === '' || valor === null || valor === undefined) return null;
  const n = typeof valor === 'number' ? valor : parseFloat(String(valor).replace(',', '.'));
  return isNaN(n) ? null : n;
}

/** Redondea a 3 decimales (para kilos) evitando errores como 0.1 + 0.2. */
function redondear_(n) {
  return Math.round(n * 1000) / 1000;
}

/** Minúsculas, sin acentos ni símbolos, espacios simples. Para comparar nombres. */
function normalizar_(valor) {
  return texto_(valor)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pone en mayúscula la primera letra de cada palabra. */
function capitalizar_(valor) {
  return texto_(valor)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

/** Formatea una fecha en la zona horaria del proyecto. */
function formatoFecha_(fecha, patron) {
  if (!fecha) return '';
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  if (isNaN(d.getTime())) return '';
  return Utilities.formatDate(d, Session.getScriptTimeZone(), patron);
}

/** Fecha como "aaaa-mm-dd" en la zona del proyecto; sirve para comparar días. */
function claveDia_(fecha) {
  return formatoFecha_(fecha, 'yyyy-MM-dd');
}

/**
 * Milisegundos que faltan para la medianoche (zona del proyecto).
 * El teléfono lo usa para saber cuándo caduca el inventario sin depender
 * de que su propio reloj tenga bien la fecha.
 */
function msHastaMedianoche_() {
  const [h, m, s] = formatoFecha_(new Date(), 'HH:mm:ss').split(':').map(Number);
  return (24 * 3600 - (h * 3600 + m * 60 + s)) * 1000;
}

/** Saca el ID de un enlace de carpeta de Drive o devuelve el texto tal cual. */
function extraerIdDrive_(valor) {
  const t = texto_(valor);
  const m = t.match(/folders\/([a-zA-Z0-9_-]+)/) || t.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : t;
}

/** SHA-256 en hexadecimal (se usa para verificar el PIN dentro del teléfono). */
function sha256Hex_(texto) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8)
    .map((b) => ('0' + (b & 0xff).toString(16)).slice(-2))
    .join('');
}

/** Correo de la cuenta dueña del script (la de los jefes); recibe avisos del sistema. */
function correoAdministrador_() {
  return Session.getEffectiveUser().getEmail();
}

/** Manda un aviso de sistema a la cuenta dueña. Nunca rompe el proceso si falla. */
function avisarAdministrador_(asunto, cuerpo) {
  try {
    MailApp.sendEmail(correoAdministrador_(), '[GoInventory] ' + asunto, cuerpo);
  } catch (e) {
    console.error('No se pudo enviar aviso al administrador: ' + e.message);
  }
}

/* ---------------------------------------------------------------------------
 *  Modo y vigencia de un inventario
 * ------------------------------------------------------------------------- */

/** Modo de una fila de 1_Sesiones. Las filas creadas antes de la versión 2.1 son diarias. */
function modoSesion_(filaSesion) {
  return texto_(filaSesion[COL_SES.MODO]) === MODO.AUDITORIA ? MODO.AUDITORIA : MODO.DIARIO;
}

function esAuditoria_(filaSesion) {
  return modoSesion_(filaSesion) === MODO.AUDITORIA;
}

/**
 * Momento en que deja de poder modificarse un inventario:
 *  - diario: la medianoche del día en que se cargó;
 *  - auditoría: la fecha guardada en la columna Vence (carga + 48 h).
 * @return {Date}
 */
function venceSesion_(filaSesion) {
  if (esAuditoria_(filaSesion)) {
    const v = filaSesion[COL_SES.VENCE];
    const d = v instanceof Date ? v : new Date(v);
    if (!isNaN(d.getTime())) return d;
    return new Date(new Date(filaSesion[COL_SES.CARGA]).getTime() + AJUSTES.HORAS_AUDITORIA * 3600000);
  }
  const carga = new Date(filaSesion[COL_SES.CARGA]);
  const [h, m, s] = formatoFecha_(carga, 'HH:mm:ss').split(':').map(Number);
  return new Date(carga.getTime() + (24 * 3600 - (h * 3600 + m * 60 + s)) * 1000 - carga.getMilliseconds());
}

/** true si el inventario ya pasó su hora de vencimiento. */
function sesionVencida_(filaSesion) {
  if (esAuditoria_(filaSesion)) return new Date().getTime() >= venceSesion_(filaSesion).getTime();
  return claveDia_(filaSesion[COL_SES.CARGA]) !== claveDia_(new Date());
}

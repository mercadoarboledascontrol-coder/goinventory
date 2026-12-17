/**
 * ============================================================================
 *  GoInventory · Api.gs
 *  Puerta de entrada para la app del teléfono. La app manda peticiones
 *  POST con este formato:
 *      { "accion": "conectar" | "entrar" | "sincronizar" | "cerrar" | "reportar",
 *        "datos":  { ... } }
 *  y recibe siempre:
 *      { "ok": true,  "datos": { ... } }                      si todo salió bien
 *      { "ok": false, "codigo": "...", "mensaje": "..." }     si hubo un problema
 *
 *  Publicación: Implementar → Nueva implementación → Aplicación web,
 *  "Ejecutar como: Yo" y "Quién tiene acceso: Cualquier usuario".
 * ============================================================================
 */

/** Acciones que la app puede pedir y la función que atiende cada una. */
function rutas_() {
  return {
    conectar: apiConectar,
    entrar: apiEntrar,
    sincronizar: apiSincronizar,
    cerrar: apiCerrar,
    reportar: apiReportar
  };
}

/** Atiende las peticiones de la app. */
function doPost(e) {
  let respuesta;
  try {
    const peticion = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const accion = rutas_()[peticion.accion];
    if (!accion) throw errorApp_('ACCION_INVALIDA', 'Acción no reconocida.');
    respuesta = { ok: true, datos: accion(peticion.datos || {}) };
  } catch (err) {
    if (!err.codigo) console.error(err.stack || err);
    respuesta = {
      ok: false,
      codigo: err.codigo || 'ERROR_SERVIDOR',
      mensaje: err.codigo ? err.message : 'Error en el servidor: ' + err.message
    };
  }
  return ContentService.createTextOutput(JSON.stringify(respuesta)).setMimeType(ContentService.MimeType.JSON);
}

/** Permite comprobar desde el navegador que el servidor está publicado. */
function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, app: 'GoInventory', version: VERSION_SERVIDOR }))
    .setMimeType(ContentService.MimeType.JSON);
}

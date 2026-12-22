/**
 * GoInventory · servidor.js
 * Comunicación con Apps Script.
 *  - llamar(): manda una petición y devuelve la respuesta o un error con código.
 *  - sincronizar(): sube los conteos pendientes del inventario en curso.
 *    Nunca se ejecutan dos sincronizaciones al mismo tiempo.
 *  - Modo mantenimiento: si el servidor contesta MANTENIMIENTO, avisa a la
 *    app (enMantenimiento) hasta que una petición vuelva a funcionar.
 */
const Servidor = (() => {
  /** Errores que significan que este inventario ya no se puede usar en el teléfono. */
  const ERRORES_FINALES = ['CADUCADO', 'CERRADO', 'NO_EXISTE', 'SESION_INVALIDA', 'CANCELADO'];
  let sincronizando = null;
  let mantenimiento = false;
  let alCambiar = () => {};

  function marcarMantenimiento(activo) {
    if (mantenimiento === activo) return;
    mantenimiento = activo;
    alCambiar(activo);
  }

  function error(codigo, mensaje) {
    const e = new Error(mensaje);
    e.codigo = codigo;
    return e;
  }

  /**
   * Llama a una acción del servidor.
   * Se manda como text/plain para que el navegador no haga una consulta
   * previa (CORS) que Apps Script no sabe contestar.
   */
  async function llamar(accion, datos, segundosLimite) {
    if (!API_URL || API_URL.indexOf('PEGA_AQUI') === 0) {
      throw error('SIN_CONFIG', 'Falta poner la dirección del servidor en js/config.js.');
    }
    if (!navigator.onLine) throw error('SIN_RED', 'No hay conexión a internet.');

    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), (segundosLimite || 45) * 1000);
    let respuesta;
    try {
      respuesta = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ accion, datos }),
        signal: control.signal
      });
    } catch (e) {
      throw error('SIN_RED', 'No se pudo conectar con el servidor. Revisa tu internet.');
    } finally {
      clearTimeout(reloj);
    }

    let json;
    try {
      json = await respuesta.json();
    } catch (e) {
      throw error('SIN_RED', 'El servidor no respondió bien. Intenta de nuevo en un momento.');
    }
    if (!json.ok) {
      if (json.codigo === 'MANTENIMIENTO') marcarMantenimiento(true);
      throw error(json.codigo || 'ERROR', json.mensaje || 'Error desconocido.');
    }
    marcarMantenimiento(false);
    return json.datos;
  }

  /**
   * Sube los cambios pendientes del inventario guardado en el teléfono.
   * @return {Promise<{estado:'nada'|'ok'|'error', error?:Error, final?:boolean}>}
   */
  function sincronizar() {
    if (sincronizando) return sincronizando;
    const inv = Almacen.inventario();
    if (!inv || !Conteo.hayPendientes(inv) || !navigator.onLine) return Promise.resolve({ estado: 'nada' });

    sincronizando = (async () => {
      const enviado = Conteo.paquete(inv);
      try {
        await llamar('sincronizar', { token: inv.token, lineas: enviado.lineas, eventos: enviado.eventos, fichas: enviado.fichas,
          sinCamara: !!inv.sinCamara });
        // Se vuelve a leer: pudo haber más conteos mientras se subía.
        const actual = Almacen.inventario();
        if (actual && actual.idSesion === inv.idSesion) {
          Conteo.confirmarEnviado(actual, enviado);
          Almacen.guardarInventario(actual);
        }
        return { estado: 'ok' };
      } catch (e) {
        return { estado: 'error', error: e, final: ERRORES_FINALES.includes(e.codigo) };
      } finally {
        sincronizando = null;
      }
    })();
    return sincronizando;
  }

  return {
    llamar, sincronizar, ERRORES_FINALES,
    enMantenimiento: () => mantenimiento,
    alCambiarMantenimiento: (fn) => { alCambiar = fn; }
  };
})();

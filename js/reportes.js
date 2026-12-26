/**
 * GoInventory · reportes.js
 * Reportes que se mandan al administrador (pestaña 5_Reportes de la hoja):
 *   - PROBLEMA / MEJORA / COMENTARIO: los escribe el empleado con el botón "!".
 *   - ERROR: se generan solos cuando ocurre un fallo inesperado en la app,
 *     con una imagen de la pantalla y los datos técnicos.
 *
 * Los reportes se guardan primero en el teléfono y se envían cuando hay
 * internet, así no se pierden si se hacen sin conexión.
 *
 * Sobre la imagen: el navegador no permite que una página tome una captura
 * real de la pantalla sin pedir permiso. Por eso se "redibuja" la pantalla
 * de la app con la librería html2canvas (lib/). Se ve casi igual, pero la
 * vista de la cámara sale en negro.
 */
const Reportes = (() => {
  const CLAVE = 'goinv.reportes';
  const MAX_EN_COLA = 15;
  const MAX_ERRORES_POR_SESION = 5;

  let obtenerContexto = () => ({});
  let enviando = false;
  let erroresEnviados = 0;
  let ultimoError = { mensaje: '', ts: 0 };
  let capturando = false;
  let ultimoFallo = null;   // {codigo, mensaje} del último envío que el servidor rechazó

  const idUnico = () =>
    (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

  function leerCola() {
    try {
      return JSON.parse(localStorage.getItem(CLAVE) || '[]');
    } catch (e) {
      return [];
    }
  }

  /** Guarda la cola. Si el teléfono no tiene espacio, quita primero las imágenes y luego los más viejos. */
  function guardarCola(cola) {
    let lista = cola.slice(-MAX_EN_COLA);
    for (let intento = 0; intento < 20; intento++) {
      try {
        localStorage.setItem(CLAVE, JSON.stringify(lista));
        return;
      } catch (e) {
        const conImagen = lista.find((r) => r.captura);
        const conFoto = lista.find((r) => r.foto);
        if (conImagen) conImagen.captura = '';
        else if (conFoto) {
          conFoto.foto = '';
          if (!conFoto.textoEnviado) conFoto.sinFoto = '(la foto no cupo en el teléfono)';
        }
        else if (lista.length > 0) lista = lista.slice(1);
        else return;
      }
    }
  }

  /** Datos del teléfono que ayudan a encontrar la causa de un error. */
  function datosTecnicos(extra) {
    return Object.assign({
      navegador: navigator.userAgent,
      pantalla: window.innerWidth + 'x' + window.innerHeight,
      enLinea: navigator.onLine,
      versionApp: typeof VERSION_APP !== 'undefined' ? VERSION_APP : '',
      hora: new Date().toISOString()
    }, extra || {});
  }

  /**
   * Redibuja lo que se ve en la pantalla como imagen JPEG.
   * @return {Promise<string>} data URL o '' si no se pudo.
   */
  async function capturar() {
    if (capturando) return '';
    capturando = true;
    try {
      await cargarLibreria('html2canvas.min.js');
      const escala = Math.min(1, 360 / Math.max(1, window.innerWidth));
      const trabajo = html2canvas(document.body, {
        scale: escala,
        logging: false,
        backgroundColor: getComputedStyle(document.body).backgroundColor,
        x: window.scrollX,
        y: window.scrollY,
        width: window.innerWidth,
        height: window.innerHeight,
        windowWidth: document.documentElement.clientWidth,
        windowHeight: window.innerHeight
      });
      const limite = new Promise((resolver) => setTimeout(() => resolver(null), 5000));
      const lienzo = await Promise.race([trabajo, limite]);
      return lienzo ? lienzo.toDataURL('image/jpeg', 0.55) : '';
    } catch (e) {
      return '';
    } finally {
      capturando = false;
    }
  }

  /**
   * Guarda un reporte en el teléfono e intenta enviarlo.
   * @param {{tipo:string, mensaje:string, captura?:string, tecnico?:Object}} reporte
   */
  function agregar(reporte) {
    const ctx = obtenerContexto() || {};
    const cola = leerCola();
    cola.push({
      id: idUnico(),
      ts: Date.now(),
      tipo: reporte.tipo,
      mensaje: String(reporte.mensaje || '').slice(0, 2000),
      captura: reporte.captura || '',
      tecnico: reporte.tecnico || datosTecnicos(),
      persona: ctx.persona || '',
      inventario: ctx.inventario || '',
      pantalla: ctx.pantalla || '',
      version: typeof VERSION_APP !== 'undefined' ? VERSION_APP : ''
    });
    guardarCola(cola);
    return enviarPendientes();
  }

  /**
   * Guarda un reporte de producto dañado e intenta enviarlo (texto primero, luego la foto).
   * @param {{persona:string, codigoProducto:string, producto:string, cantidad:number, motivo:string,
   *   foto:string, sinFoto:string, inventario:string}} d
   */
  function agregarDanado(d) {
    const cola = leerCola();
    cola.push(Object.assign({ clase: 'DANADO', id: idUnico(), ts: Date.now() }, d));
    guardarCola(cola);
    return enviarPendientes();
  }

  /** Cambia un reporte de la cola (por ejemplo, para marcar que ya se mandó el texto). */
  function actualizarEnCola(id, cambios) {
    guardarCola(leerCola().map((x) => (x.id === id ? Object.assign(x, cambios) : x)));
  }

  /**
   * Envía los reportes guardados. Nunca se ejecutan dos envíos al mismo tiempo.
   * Cada reporte va en dos pasos: primero el texto (pesa poco y es lo importante)
   * y después la imagen. Si la imagen falla, el reporte ya quedó en el servidor.
   */
  async function enviarPendientes() {
    const resultado = () => ({ enviados, quedan: leerCola().length, error: ultimoFallo });
    let enviados = 0;
    if (enviando || !navigator.onLine) return resultado();
    const codigo = Almacen.codigoSucursal();
    if (!codigo) return resultado();
    enviando = true;
    try {
      for (;;) {
        const cola = leerCola();
        if (cola.length === 0) break;
        const r = cola[0];
        try {
          if (r.clase === 'DANADO') {
            if (!r.textoEnviado) {
              const datos = Object.assign({ codigo }, r, { foto: undefined, conFoto: !!r.foto });
              await Servidor.llamar('reportarDanado', datos, 60);
              actualizarEnCola(r.id, { textoEnviado: true, conFoto: !!r.foto });
            }
            if (r.foto || r.conFoto) {
              try {
                await Servidor.llamar('adjuntarFotoDanado', { codigo, id: r.id, foto: r.foto || '' }, 90);
              } catch (e) {
                if (e.codigo === 'SIN_RED') throw e;
              }
            }
          } else if (!r.textoEnviado) {
            const datos = Object.assign({ codigo }, r, { captura: undefined, conCaptura: !!r.captura });
            await Servidor.llamar('reportar', datos, 60);
            actualizarEnCola(r.id, { textoEnviado: true });
          }
          if (r.clase !== 'DANADO' && r.captura) {
            try {
              await Servidor.llamar('adjuntarCaptura', { codigo, id: r.id, captura: r.captura }, 90);
            } catch (e) {
              // Sin red: se reintenta después. Otro error: el reporte se queda sin imagen.
              if (e.codigo === 'SIN_RED') throw e;
            }
          }
          ultimoFallo = null;
        } catch (e) {
          if (e.codigo !== 'SIN_RED') ultimoFallo = { codigo: e.codigo, mensaje: e.message };
          // Si el servidor lo rechaza por sus datos, reintentar no sirve: se descarta.
          if (!['CODIGO_INVALIDO', 'DATOS'].includes(e.codigo)) break;
        }
        guardarCola(leerCola().filter((x) => x.id !== r.id));
        enviados++;
      }
    } finally {
      enviando = false;
    }
    return resultado();
  }

  /** Reporte automático de un error inesperado (con imagen de la pantalla). */
  async function reportarError(error, origen) {
    const mensaje = String((error && (error.message || error.reason || error)) || 'Error desconocido').slice(0, 500);
    // Errores que no son de la app o que no sirven para nada.
    if (!mensaje || mensaje === 'Script error.' || mensaje.includes('ResizeObserver')) return;
    // Aviso normal del navegador al cerrar la cámara mientras arrancaba: no es una falla.
    if (mensaje.includes('play() request was interrupted')) return;
    if (mensaje === ultimoError.mensaje && Date.now() - ultimoError.ts < 30000) return;
    if (erroresEnviados >= MAX_ERRORES_POR_SESION) return;
    ultimoError = { mensaje, ts: Date.now() };
    erroresEnviados++;
    try {
      const captura = await capturar();
      agregar({
        tipo: 'ERROR',
        mensaje: mensaje,
        captura: captura,
        tecnico: datosTecnicos({
          origen: origen,
          pila: error && error.stack ? String(error.stack).slice(0, 1500) : '',
          archivo: error && error.filename ? error.filename + ':' + error.lineno + ':' + error.colno : ''
        })
      });
    } catch (e) {
      // Reportar un error nunca debe causar otro.
    }
  }

  /**
   * Conecta los reportes con la app.
   * @param {() => {persona:string, inventario:string, pantalla:string}} contexto
   */
  function configurar(contexto) {
    obtenerContexto = contexto;
    window.addEventListener('error', (e) => {
      const err = e.error || { message: e.message, filename: e.filename, lineno: e.lineno, colno: e.colno };
      if (e.error && !err.filename) err.filename = e.filename;
      reportarError(err, 'error');
    });
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason;
      // Los errores "esperados" (sin red, PIN incorrecto…) traen código y ya se le muestran al usuario.
      if (r && r.codigo) return;
      reportarError(r instanceof Error ? r : { message: String(r) }, 'promesa');
    });
  }

  return {
    configurar, capturar, agregar, agregarDanado, enviarPendientes, reportarError,
    pendientes: () => leerCola().length,
    ultimoFallo: () => ultimoFallo
  };
})();

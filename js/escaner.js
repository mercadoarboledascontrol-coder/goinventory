/**
 * GoInventory · escaner.js
 * Lector de códigos de barras con la cámara trasera del teléfono.
 * Usa la librería html5-qrcode (incluida en lib/, funciona sin conexión).
 * En Chrome para Android aprovecha el detector nativo del teléfono, que es
 * más rápido; si no existe, decodifica con la propia librería.
 *
 * Solo lee códigos de barras de productos: los códigos QR se ignoran.
 * Si el teléfono lo permite, ofrece encender el flash (linterna).
 */
const Escaner = (() => {
  let lector = null;
  let turno = 0;   // cambia al cerrar: así una cámara que apenas está abriendo no se queda prendida
  let esperandoLectura = false;
  let linterna = null;
  let linternaEncendida = false;

  /** true si lo leído es un código QR (o algo que no parece código de producto). */
  function esQR(texto, resultado) {
    const formato = resultado && resultado.result && resultado.result.format && resultado.result.format.formatName;
    if (formato && String(formato).toUpperCase().indexOf('QR') >= 0) return true;
    return /:\/\/|\s/.test(texto) || texto.length > 40;
  }

  /** Mensaje entendible según el error de la cámara. */
  function mensajeError(e) {
    const nombre = (e && (e.name || e)) + '';
    if (nombre.includes('NotAllowed') || nombre.includes('Permission')) {
      return 'No hay permiso para usar la cámara. Toca el candado junto a la dirección y permite la cámara.';
    }
    if (nombre.includes('NotFound') || nombre.includes('Overconstrained')) {
      return 'No se encontró una cámara en este teléfono.';
    }
    if (nombre.includes('NotReadable')) {
      return 'Otra app está usando la cámara. Ciérrala e intenta de nuevo.';
    }
    return 'No se pudo abrir la cámara. Puedes escribir el código a mano.';
  }

  /**
   * Enciende la cámara dentro del elemento indicado.
   * @param {string} idVisor  id del div donde se muestra la cámara.
   * @param {(codigo:string)=>void} alLeer  se llama una sola vez con el código leído.
   * @param {(mensaje:string)=>void} alFallar
   * @param {(hayFlash:boolean)=>void} [alEncender]  se llama cuando la cámara ya está encendida.
   */
  async function iniciar(idVisor, alLeer, alFallar, alEncender) {
    await detener();
    const miTurno = turno;
    try {
      await cargarLibreria('html5-qrcode.min.js');
    } catch (e) {
      alFallar('No se pudo cargar el lector de códigos. Escribe el código a mano.');
      return;
    }
    if (miTurno !== turno) return;
    const F = Html5QrcodeSupportedFormats;
    const mio = lector = new Html5Qrcode(idVisor, {
      verbose: false,
      formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF],
      experimentalFeatures: { useBarCodeDetectorIfSupported: true }
    });
    esperandoLectura = true;
    try {
      await mio.start(
        { facingMode: 'environment' },
        {
          fps: 12,
          // Recuadro ancho y bajo: la forma de un código de barras.
          qrbox: (ancho, alto) => ({
            width: Math.max(120, Math.floor(ancho * 0.85)),
            height: Math.max(60, Math.floor(Math.min(alto, ancho) * 0.45))
          })
        },
        (texto, resultado) => {
          if (!esperandoLectura) return;
          if (esQR(String(texto).trim(), resultado)) return;
          esperandoLectura = false;
          if (navigator.vibrate) navigator.vibrate(120);
          detener().then(() => alLeer(String(texto).trim()));
        },
        () => { /* Cuadro sin código: normal mientras se apunta. */ }
      );
      if (miTurno !== turno) {
        await mio.stop().catch(() => {});
        return;
      }
      linterna = buscarLinterna();
      if (alEncender) alEncender(!!linterna);
    } catch (e) {
      if (miTurno !== turno) return;
      esperandoLectura = false;
      lector = null;
      alFallar(mensajeError(e));
    }
  }

  /** Control del flash de la cámara encendida, o null si el teléfono no lo permite. */
  function buscarLinterna() {
    try {
      const t = lector.getRunningTrackCameraCapabilities().torchFeature();
      return t && t.isSupported() ? t : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * Enciende o apaga el flash.
   * @return {Promise<boolean>} true si quedó encendido.
   */
  async function cambiarFlash() {
    if (!linterna) return false;
    try {
      await linterna.apply(!linternaEncendida);
      linternaEncendida = !linternaEncendida;
    } catch (e) {
      // Algunos teléfonos dicen tener flash pero no dejan usarlo.
    }
    return linternaEncendida;
  }

  /** Apaga la cámara (siempre se puede llamar, aunque ya esté apagada). */
  async function detener() {
    turno++;
    esperandoLectura = false;
    const flash = linterna;
    const estabaEncendido = linternaEncendida;
    linterna = null;
    linternaEncendida = false;
    if (!lector) return;
    const actual = lector;
    lector = null;
    // Algunos teléfonos dejan el flash prendido aunque se apague la cámara: primero se apaga a mano.
    if (flash && estabaEncendido) {
      try { await flash.apply(false); } catch (e) { /* ya estaba apagado */ }
    }
    // Se guardan las pistas de video para cortarlas aunque la librería falle al detenerse.
    let pistas = [];
    try {
      document.querySelectorAll('video').forEach((v) => {
        if (v.srcObject && v.srcObject.getTracks) pistas = pistas.concat(v.srcObject.getTracks());
      });
    } catch (e) { /* sin video */ }
    try {
      if (actual.isScanning) await actual.stop();
      actual.clear();
    } catch (e) {
      // La cámara ya estaba apagada.
    }
    pistas.forEach((t) => {
      try {
        if (t.readyState === 'live') t.stop();
      } catch (e) { /* ya detenida */ }
    });
  }

  /** true si el flash está encendido ahora. */
  const flashEncendido = () => linternaEncendida;

  return { iniciar, detener, cambiarFlash, flashEncendido };
})();

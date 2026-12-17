/**
 * GoInventory · escaner.js
 * Lector de códigos de barras con la cámara trasera del teléfono.
 * Usa la librería html5-qrcode (incluida en lib/, funciona sin conexión).
 * En Chrome para Android aprovecha el detector nativo del teléfono, que es
 * más rápido; si no existe, decodifica con la propia librería.
 */
const Escaner = (() => {
  let lector = null;
  let esperandoLectura = false;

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
   */
  async function iniciar(idVisor, alLeer, alFallar) {
    await detener();
    if (typeof Html5Qrcode === 'undefined') {
      alFallar('No se pudo cargar el lector de códigos. Escribe el código a mano.');
      return;
    }
    const F = Html5QrcodeSupportedFormats;
    lector = new Html5Qrcode(idVisor, {
      verbose: false,
      formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.QR_CODE],
      experimentalFeatures: { useBarCodeDetectorIfSupported: true }
    });
    esperandoLectura = true;
    try {
      await lector.start(
        { facingMode: 'environment' },
        {
          fps: 12,
          // Recuadro ancho y bajo: la forma de un código de barras.
          qrbox: (ancho, alto) => ({
            width: Math.max(120, Math.floor(ancho * 0.85)),
            height: Math.max(60, Math.floor(Math.min(alto, ancho) * 0.45))
          })
        },
        (texto) => {
          if (!esperandoLectura) return;
          esperandoLectura = false;
          if (navigator.vibrate) navigator.vibrate(120);
          detener().then(() => alLeer(String(texto).trim()));
        },
        () => { /* Cuadro sin código: normal mientras se apunta. */ }
      );
    } catch (e) {
      esperandoLectura = false;
      lector = null;
      alFallar(mensajeError(e));
    }
  }

  /** Apaga la cámara (siempre se puede llamar, aunque ya esté apagada). */
  async function detener() {
    esperandoLectura = false;
    if (!lector) return;
    const actual = lector;
    lector = null;
    try {
      if (actual.isScanning) await actual.stop();
      actual.clear();
    } catch (e) {
      // La cámara ya estaba apagada.
    }
  }

  return { iniciar, detener };
})();

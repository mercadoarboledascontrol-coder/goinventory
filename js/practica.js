/**
 * GoInventory · practica.js
 * Recorrido con 3 productos de mentira. Usa las mismas pantallas del conteo; app.js no guarda ni envía nada.
 */
const PRACTICA = (() => {
  const producto = (idFila, nombre, codigo, existencia) => ({
    idFila, producto: nombre, codigo, existencia, conteoInicial: null, conteoFinal: null, sisFinal: null, veces: 0, nota: '', estado: 'PENDIENTE'
  });

  const inventario = () => ({
    practica: true, idSesion: 'PRACTICA', tipo: 'Práctica', sucursal: 'Práctica', empleado: 'Práctica', venceEnMs: 24 * 3600000,
    items: [
      producto('p1', 'Refresco de práctica 600 ml', '7501234567890', 5),
      producto('p2', 'Galletas de práctica 200 g', '7501234567906', 4),
      producto('p3', 'Jabón de práctica', '7501234567913', 2)
    ]
  });

  /** Qué hacer ahora, con palabras simples. */
  function pista(paso, it, sinCamara) {
    if (paso === 'VERIFICAR') {
      if (it.idFila === 'p3') return 'Imagina que este jabón no trae código. Toca 🆘 Tengo un problema y luego "No trae código".';
      return sinCamara ? 'Imagina que en el producto dice ' + it.codigo + '. Escribe los últimos 5 números.'
        : 'Aquí escanearías el producto. Toca 📷 Escanear.';
    }
    if (paso === 'CONTAR') {
      return it.idFila === 'p2' ? 'Escribe 3 y guarda. Vas a ver qué pasa cuando no cuadra.' : 'Imagina que hay ' + it.existencia + '. Escribe ' + it.existencia + ' y guarda.';
    }
    if (paso === 'RECONTAR') return 'No cuadra: se cuenta otra vez. Si sale lo mismo, toca Continuar.';
    if (paso === 'POS') return 'Aquí escanearías el código en BengalPOS. Imagina que marca ' + it.conteoFinal + ': escribe ' + it.conteoFinal + ' y guarda.';
    return 'Este ya quedó. Toca Seguir contando.';
  }

  return { inventario, pista };
})();

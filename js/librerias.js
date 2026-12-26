/**
 * GoInventory · librerias.js
 * Carga las librerías grandes (lib/) solo cuando se usan, para que la app abra
 * más rápido. El service worker ya las tiene guardadas: funcionan sin conexión.
 */
const cargarLibreria = (() => {
  const cargas = {};
  return (archivo) => {
    cargas[archivo] = cargas[archivo] || new Promise((listo, fallo) => {
      const s = document.createElement('script');
      s.src = 'lib/' + archivo;
      s.onload = () => listo();
      s.onerror = () => {
        delete cargas[archivo]; // así se puede volver a intentar
        s.remove();
        fallo(new Error('No se pudo cargar ' + archivo));
      };
      document.head.appendChild(s);
    });
    return cargas[archivo];
  };
})();

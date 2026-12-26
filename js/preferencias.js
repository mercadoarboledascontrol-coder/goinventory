/**
 * GoInventory · preferencias.js
 * Lo que cada quien elige en su teléfono: voz, modo claro u oscuro, color y si ya vio el recorrido.
 * Se carga antes que los estilos para que la pantalla no parpadee al abrir.
 */
const Preferencias = (() => {
  const CLAVE = 'goinv.preferencias';
  const BARRA = { azul: '#1e3a8a', morado: '#4c1d95', 'azul-oscuro': '#14224a', 'morado-oscuro': '#24104a' };
  let datos = {};
  try { datos = JSON.parse(localStorage.getItem(CLAVE)) || {}; } catch (e) { /* se usan las de fábrica */ }

  function aplicar() {
    const color = datos.color === 'morado' ? 'morado' : 'azul';
    const oscuro = datos.modo === 'oscuro';
    document.documentElement.dataset.color = color;
    document.documentElement.dataset.modo = oscuro ? 'oscuro' : 'claro';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = BARRA[color + (oscuro ? '-oscuro' : '')];
  }

  aplicar();
  return {
    ver: (nombre) => datos[nombre],
    guardar(nombre, valor) {
      datos[nombre] = valor;
      try { localStorage.setItem(CLAVE, JSON.stringify(datos)); } catch (e) { /* sin espacio: dura hasta cerrar la app */ }
      aplicar();
    }
  };
})();

/**
 * GoInventory · almacen.js
 * Guarda en el teléfono (localStorage) todo lo necesario para trabajar sin
 * conexión y retomar si la app se cierra:
 *   - el código de la sucursal conectada,
 *   - el inventario en curso con todos sus conteos,
 *   - la hora de la última actividad (para pedir PIN tras 10 minutos).
 */
const Almacen = (() => {
  const CLAVES = {
    CODIGO: 'goinv.codigoSucursal',
    INVENTARIO: 'goinv.inventario',
    ACTIVIDAD: 'goinv.ultimaActividad'
  };

  function leer(clave) {
    try {
      const valor = localStorage.getItem(clave);
      return valor ? JSON.parse(valor) : null;
    } catch (e) {
      return null;
    }
  }

  function escribir(clave, valor) {
    localStorage.setItem(clave, JSON.stringify(valor));
  }

  return {
    codigoSucursal: () => leer(CLAVES.CODIGO),
    guardarCodigoSucursal: (codigo) => escribir(CLAVES.CODIGO, codigo),
    olvidarSucursal: () => localStorage.removeItem(CLAVES.CODIGO),

    inventario: () => leer(CLAVES.INVENTARIO),
    /** Lanza error si el teléfono no tiene espacio; app.js lo muestra al usuario. */
    guardarInventario: (inv) => escribir(CLAVES.INVENTARIO, inv),
    borrarInventario: () => localStorage.removeItem(CLAVES.INVENTARIO),

    ultimaActividad: () => leer(CLAVES.ACTIVIDAD) || 0,
    marcarActividad: () => escribir(CLAVES.ACTIVIDAD, Date.now())
  };
})();

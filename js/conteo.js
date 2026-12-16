/**
 * GoInventory · conteo.js
 * Reglas del inventario, sin nada de pantalla (se puede probar por separado).
 *
 * Cada cambio en un producto:
 *   1. actualiza el producto en el inventario guardado en el teléfono,
 *   2. lo marca como "pendiente de subir" (con un número de revisión),
 *   3. si corresponde, agrega un evento para el historial del PDF.
 * servidor.js sube los pendientes cuando hay conexión.
 */
const Conteo = (() => {
  const ESTADO = { PENDIENTE: 'PENDIENTE', OK: 'OK', DIFERENCIA: 'DIFERENCIA', SALTADO: 'SALTADO' };
  const TOLERANCIA = 0.0001;

  const redondear = (n) => Math.round(n * 1000) / 1000;
  const iguales = (a, b) => Math.abs(a - b) < TOLERANCIA;
  const idUnico = () =>
    (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

  /** Prepara un inventario recién descargado para guardarlo en el teléfono. */
  function preparar(inventario) {
    // Hora (según el reloj del teléfono) en que caduca: medianoche del servidor.
    inventario.vence = Date.now() + inventario.venceEnMs;
    inventario.items.forEach((it) => { it.rev = 0; });
    inventario.pendientes = {};
    inventario.eventos = [];
    const primero = inventario.items.findIndex((it) => it.estado === ESTADO.PENDIENTE);
    inventario.indice = primero >= 0 ? primero : 0;
    return inventario;
  }

  /** Marca un producto como modificado y, si se indica, agrega un evento al historial. */
  function marcarCambio(inv, item, evento) {
    item.rev = (item.rev || 0) + 1;
    item.hora = Date.now();
    inv.pendientes[item.idFila] = item.rev;
    if (evento) inv.eventos.push(Object.assign({ id: idUnico(), ts: Date.now(), idFila: item.idFila }, evento));
  }

  /**
   * Cuentas de un producto (misma fórmula que el servidor):
   *  vendidos   = existencia al cargar − lo que marca el sistema en caja
   *  diferencia = contado − lo que debería haber
   */
  function calcular(item) {
    const referencia = item.sisFinal === null ? item.existencia : item.sisFinal;
    return {
      referencia,
      vendidos: item.sisFinal === null ? 0 : redondear(item.existencia - item.sisFinal),
      diferencia: item.conteoFinal === null ? null : redondear(item.conteoFinal - referencia)
    };
  }

  /** Si el producto queda cuadrado, ya no necesita revisión en caja. */
  function limpiarCajaSiCuadra(item) {
    if (item.estado === ESTADO.OK) {
      item.sisFinal = null;
      item.nota = '';
    }
  }

  /**
   * Guarda un conteo (primer conteo a ciegas o reconteo).
   * @return {{coincide:boolean, diferencia:number}}
   */
  function guardarConteo(inv, item, cantidad) {
    const c = redondear(cantidad);
    const coincide = iguales(c, item.existencia);
    let evento = null;

    if (item.conteoInicial === null) {
      item.conteoInicial = c;
      if (!coincide) evento = { tipo: 'CONTEO_CON_DIFERENCIA', anterior: item.existencia, nuevo: c };
    } else {
      const anterior = item.conteoFinal === null ? item.conteoInicial : item.conteoFinal;
      if (!iguales(c, anterior)) {
        item.veces += 1;
        evento = { tipo: 'RECONTEO', anterior, nuevo: c };
      }
    }
    item.conteoFinal = c;
    item.estado = coincide ? ESTADO.OK : ESTADO.DIFERENCIA;
    limpiarCajaSiCuadra(item);
    marcarCambio(inv, item, evento);
    return { coincide, diferencia: redondear(c - item.existencia) };
  }

  /** El empleado confirma que la cantidad que contó es la real, aunque no cuadre. */
  function confirmarDiferencia(inv, item, cantidad) {
    const c = redondear(cantidad);
    if (item.conteoInicial === null) {
      item.conteoInicial = c;
    } else if (item.conteoFinal !== null && !iguales(c, item.conteoFinal)) {
      item.veces += 1;
    }
    item.conteoFinal = c;
    item.estado = iguales(c, item.existencia) ? ESTADO.OK : ESTADO.DIFERENCIA;
    limpiarCajaSiCuadra(item);
    marcarCambio(inv, item, { tipo: 'CONFIRMA_DIFERENCIA', anterior: item.existencia, nuevo: c });
  }

  /** Deja un producto para después. Solo aplica a los que no se han contado. */
  function saltar(inv, item) {
    if (item.estado !== ESTADO.PENDIENTE) return;
    item.estado = ESTADO.SALTADO;
    marcarCambio(inv, item, null);
  }

  /**
   * Guarda lo que marca el sistema en caja para un producto con diferencia.
   * @return {{ok:boolean, mensaje?:string, calculo?:Object}}
   */
  function guardarCaja(inv, item, valorSistema, nota) {
    const sis = parseFloat(String(valorSistema).replace(',', '.'));
    if (String(valorSistema).trim() === '' || isNaN(sis) || sis < 0) {
      return { ok: false, mensaje: 'Escribe cuántos marca el sistema (un número igual o mayor a 0).' };
    }
    const notaLimpia = String(nota || '').trim();
    if (sis > item.existencia + TOLERANCIA && !notaLimpia) {
      return {
        ok: false,
        mensaje: 'El sistema marca más (' + sis + ') que al cargar el inventario (' + item.existencia +
          '). Escribe una nota explicando por qué (ej. entró mercancía).'
      };
    }
    const s = redondear(sis);
    const cambio = item.sisFinal === null || !iguales(s, item.sisFinal) || notaLimpia !== item.nota;
    if (cambio) {
      item.sisFinal = s;
      item.nota = notaLimpia;
      marcarCambio(inv, item, { tipo: 'REVISION_CAJA', anterior: item.existencia, nuevo: s, detalle: notaLimpia });
    }
    return { ok: true, calculo: calcular(item) };
  }

  /** Números para la barra de progreso. */
  function resumen(inv) {
    const r = { total: inv.items.length, contados: 0, diferencias: 0, faltan: 0 };
    inv.items.forEach((it) => {
      if (it.estado === ESTADO.OK || it.estado === ESTADO.DIFERENCIA) r.contados++;
      else r.faltan++;
      if (it.estado === ESTADO.DIFERENCIA) r.diferencias++;
    });
    return r;
  }

  /** Índice del siguiente producto sin contar (pendiente o saltado), dando la vuelta. */
  function siguientePorContar(inv, desde) {
    const n = inv.items.length;
    for (let paso = 1; paso <= n; paso++) {
      const i = (desde + paso) % n;
      const est = inv.items[i].estado;
      if (est === ESTADO.PENDIENTE || est === ESTADO.SALTADO) return i;
    }
    return -1;
  }

  /** Busca un producto por código. Ignora ceros a la izquierda (el escáner a veces los agrega). */
  function buscarPorCodigo(inv, codigo) {
    const limpio = (c) => String(c || '').trim().replace(/^0+/, '');
    const buscado = limpio(codigo);
    if (!buscado) return -1;
    return inv.items.findIndex((it) => limpio(it.codigo) === buscado);
  }

  /** Filtra productos por texto y por estado para la ventana "Buscar". */
  function filtrar(inv, texto, filtro) {
    const q = String(texto || '').toLowerCase().trim();
    return inv.items
      .map((it, i) => ({ it, i }))
      .filter(({ it }) => {
        if (filtro === 'FALTAN' && it.estado !== ESTADO.PENDIENTE && it.estado !== ESTADO.SALTADO) return false;
        if (filtro === 'DIFERENCIA' && it.estado !== ESTADO.DIFERENCIA) return false;
        return !q || it.producto.toLowerCase().includes(q) || String(it.codigo).toLowerCase().includes(q);
      });
  }

  /** Productos que deben revisarse en caja: los que quedaron con diferencia. */
  function itemsCaja(inv) {
    return inv.items.filter((it) => it.estado === ESTADO.DIFERENCIA);
  }

  /** true si todos los productos con diferencia ya tienen su revisión en caja. */
  function cajaCompleta(inv) {
    return itemsCaja(inv).every((it) =>
      it.sisFinal !== null && (it.sisFinal <= it.existencia + TOLERANCIA || it.nota)
    );
  }

  function hayPendientes(inv) {
    return Object.keys(inv.pendientes).length > 0 || inv.eventos.length > 0;
  }

  /** Arma lo que se sube al servidor: productos modificados y eventos nuevos. */
  function paquete(inv) {
    const porId = {};
    inv.items.forEach((it) => { porId[it.idFila] = it; });
    return {
      lineas: Object.keys(inv.pendientes).filter((id) => porId[id]).map((id) => {
        const it = porId[id];
        return {
          idFila: it.idFila, conteoInicial: it.conteoInicial, conteoFinal: it.conteoFinal,
          sisFinal: it.sisFinal, veces: it.veces, nota: it.nota, estado: it.estado, hora: it.hora, rev: it.rev
        };
      }),
      eventos: inv.eventos.slice()
    };
  }

  /**
   * Quita de pendientes lo que el servidor ya guardó. Si un producto se
   * volvió a modificar mientras se subía (revisión distinta), sigue pendiente.
   */
  function confirmarEnviado(inv, enviado) {
    enviado.lineas.forEach((l) => {
      if (inv.pendientes[l.idFila] === l.rev) delete inv.pendientes[l.idFila];
    });
    const subidos = new Set(enviado.eventos.map((e) => e.id));
    inv.eventos = inv.eventos.filter((e) => !subidos.has(e.id));
  }

  return {
    ESTADO, redondear, preparar, calcular, guardarConteo, confirmarDiferencia, saltar, guardarCaja,
    resumen, siguientePorContar, buscarPorCodigo, filtrar, itemsCaja, cajaCompleta,
    hayPendientes, paquete, confirmarEnviado
  };
})();

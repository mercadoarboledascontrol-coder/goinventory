/**
 * GoInventory · conteo.js
 * Reglas del inventario, sin nada de pantalla (se puede probar por separado).
 *
 * Cada cambio en un producto:
 *   1. actualiza el producto en el inventario guardado en el teléfono,
 *   2. lo marca como "pendiente de subir" (con un número de revisión),
 *   3. si corresponde, agrega un evento para el historial del PDF.
 * servidor.js sube los pendientes cuando hay conexión.
 *
 * Versión 2.1:
 *  - Antes de contar un producto hay que verificar su código (escaneándolo)
 *    o indicar que no tiene código.
 *  - Inventarios de AUDITORÍA: código corregido [C], productos no listados [N]
 *    y causa de los productos que no se encontraron (sin existencia, otro
 *    nombre o descontinuado [D]).
 */
const Conteo = (() => {
  const ESTADO = { PENDIENTE: 'PENDIENTE', OK: 'OK', DIFERENCIA: 'DIFERENCIA', SALTADO: 'SALTADO' };
  const VERIF = { ESCANEADO: 'ESCANEADO', SIN_CODIGO: 'SIN_CODIGO', CORREGIDO: 'CORREGIDO', MANUAL: 'MANUAL', SIN_CAMARA: 'SIN_CAMARA' };
  const MARCA = { N: 'N', N_ANULADO: 'N_ANULADO', D: 'D', SIN_EXISTENCIA: 'SIN_EXISTENCIA', OTRO_NOMBRE: 'OTRO_NOMBRE' };
  const CAUSAS = [MARCA.SIN_EXISTENCIA, MARCA.OTRO_NOMBRE, MARCA.D];
  /** Para saber si un número cambió (reconteo). */
  const TOLERANCIA = 0.0001;
  /** Productos a granel: una diferencia menor a 0.1 (de más o de menos) cuenta como que cuadra. */
  const MARGEN = 0.1;

  const redondear = (n) => Math.round(n * 1000) / 1000;
  const iguales = (a, b) => Math.abs(a - b) < TOLERANCIA;
  const cuadra = (a, b) => Math.abs(redondear(a - b)) < MARGEN;
  const idUnico = () =>
    (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

  /** Código sin espacios ni ceros a la izquierda (el escáner a veces los agrega o los quita). */
  const limpio = (c) => String(c || '').trim().replace(/^0+/, '');

  /** Prepara un inventario recién descargado para guardarlo en el teléfono. */
  function preparar(inventario) {
    // Hora (según el reloj del teléfono) en que vence: 24 h después de importarse, o 48 h si es auditoría.
    inventario.vence = Date.now() + inventario.venceEnMs;
    inventario.modo = inventario.modo || 'DIARIO';
    inventario.catalogo = inventario.catalogo || {};
    inventario.items.forEach((it) => {
      it.rev = 0;
      it.verificacion = it.verificacion || '';
      it.codigoNuevo = it.codigoNuevo || '';
      it.marca = it.marca || '';
      it.detalleMarca = it.detalleMarca || '';
      it.nuevo = !!it.nuevo;
      it.multiplicadores = it.multiplicadores || (it.multiplicador ? [it.multiplicador] : []);
      it.revision = it.revision || '';
      it.danados = it.danados || 0;
      it.motivoDanados = it.motivoDanados || '';
    });
    inventario.pendientes = {};
    inventario.eventos = [];
    const primero = inventario.items.findIndex((it) => !it.nuevo && it.estado === ESTADO.PENDIENTE);
    inventario.indice = primero >= 0 ? primero : 0;
    return inventario;
  }

  const esAuditoria = (inv) => inv.modo === 'AUDITORIA';

  /** true si el producto ya se puede contar (código verificado, sin código, o es un [N]). */
  const verificado = (item) => !!item.verificacion || item.nuevo;

  const anulado = (item) => item.marca === MARCA.N_ANULADO;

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
    let diferencia = item.conteoFinal === null ? null : redondear(item.conteoFinal - referencia);
    if (diferencia !== null && Math.abs(diferencia) < MARGEN) diferencia = 0;
    return {
      referencia,
      vendidos: item.sisFinal === null ? 0 : redondear(item.existencia - item.sisFinal),
      diferencia
    };
  }

  /** Si el producto queda cuadrado, ya no necesita revisión en caja. */
  function limpiarCajaSiCuadra(item) {
    if (item.estado === ESTADO.OK) {
      item.sisFinal = null;
      item.nota = '';
      item.revision = '';
    }
  }

  /* ------------------------------------------------------------------
     Verificación de códigos
     ------------------------------------------------------------------ */

  /** Busca un código en los demás productos de este inventario y en el catálogo de la sucursal. */
  function duenoDeCodigo(inv, codigo, excepto) {
    const c = limpio(codigo);
    if (!c) return null;
    const otro = inv.items.find((x) => x !== excepto && !anulado(x) &&
      (limpio(x.codigo) === c || (x.codigoNuevo && limpio(x.codigoNuevo) === c)));
    if (otro) return { producto: otro.producto, departamento: inv.tipo, indice: inv.items.indexOf(otro) };
    const cat = inv.catalogo && inv.catalogo[c];
    return cat ? { producto: cat.p, departamento: cat.d, indice: -1 } : null;
  }

  /**
   * Compara el código escaneado con el del producto.
   * @return {{resultado:'COINCIDE'|'OTRO'|'NO_COINCIDE'|'VACIO', producto?:string, departamento?:string}}
   */
  function compararCodigo(inv, item, codigo) {
    const c = limpio(codigo);
    if (!c) return { resultado: 'VACIO' };
    if (c === limpio(item.codigo) || (item.codigoNuevo && c === limpio(item.codigoNuevo))) return { resultado: 'COINCIDE' };
    const dueno = duenoDeCodigo(inv, codigo, item);
    if (dueno) return { resultado: 'OTRO', producto: dueno.producto, departamento: dueno.departamento };
    return { resultado: 'NO_COINCIDE' };
  }

  /** El código escaneado coincide: el producto ya se puede contar. */
  function marcarVerificado(inv, item) {
    if (item.verificacion) return;
    item.verificacion = VERIF.ESCANEADO;
    marcarCambio(inv, item, null);
  }

  /** El producto no tiene código de barras: se puede contar igual. */
  function marcarSinCodigo(inv, item) {
    item.verificacion = VERIF.SIN_CODIGO;
    item.codigoNuevo = '';
    marcarCambio(inv, item, { tipo: 'SIN_CODIGO' });
  }

  /** Auditoría: el código registrado está mal y el escaneado es el correcto [C]. */
  function corregirCodigo(inv, item, codigo) {
    const c = String(codigo || '').trim();
    if (!esAuditoria(inv) || !c) return false;
    item.verificacion = VERIF.CORREGIDO;
    item.codigoNuevo = c;
    marcarCambio(inv, item, { tipo: 'CODIGO_CORREGIDO', anterior: item.codigo || '', nuevo: c });
    return true;
  }

  /**
   * Sin cámara: el empleado teclea los últimos 4 dígitos del código del producto.
   * @return {{ok:boolean, mensaje?:string}}
   */
  function verificarUltimos4(inv, item, texto) {
    const tecleado = String(texto || '').replace(/\D/g, '');
    const codigos = [item.codigo, item.codigoNuevo].map((c) => String(c || '').replace(/\D/g, '')).filter(Boolean);
    if (codigos.length === 0) {
      return { ok: false, mensaje: 'Este producto no tiene código registrado. Usa "Este producto no tiene código" o cuenta sin verificar.' };
    }
    const necesarios = Math.min(4, Math.min(...codigos.map((c) => c.length)));
    if (tecleado.length < necesarios) return { ok: false, mensaje: 'Escribe los últimos 4 dígitos del código.' };
    const final = tecleado.slice(-necesarios);
    if (!codigos.some((c) => c.slice(-necesarios) === final)) {
      return { ok: false, mensaje: 'No coinciden. Revisa que tengas en la mano "' + item.producto + '".' };
    }
    item.verificacion = VERIF.MANUAL;
    marcarCambio(inv, item, null);
    return { ok: true };
  }

  /** Sin cámara: se cuenta sin verificar el código (queda anotado en el reporte). */
  function saltarVerificacion(inv, item) {
    item.verificacion = VERIF.SIN_CAMARA;
    item.codigoNuevo = '';
    marcarCambio(inv, item, null);
  }

  /** Queda en el historial que se escaneó el código de otro producto. */
  function registrarCodigoDeOtro(inv, item, codigo, otroProducto) {
    marcarCambio(inv, item, { tipo: 'CODIGO_DE_OTRO', anterior: item.codigo || '', nuevo: String(codigo).trim(), detalle: otroProducto });
  }

  /**
   * Inventario diario: un código que no es de este producto ni de ningún otro.
   * Se reporta con el nombre que escribe el empleado; el producto sigue sin verificar.
   */
  function reportarNoListado(inv, item, codigo, nombre) {
    const n = String(nombre || '').trim();
    if (n.length < 3) return { ok: false, mensaje: 'Escribe el nombre del producto que tienes en la mano.' };
    marcarCambio(inv, item, { tipo: 'NO_LISTADO', anterior: item.codigo || '', nuevo: String(codigo).trim(), detalle: n.slice(0, 150) });
    return { ok: true };
  }

  /**
   * Auditoría: agrega un producto que está en la tienda pero no en la lista [N].
   * @return {{ok:boolean, mensaje?:string, indice?:number}}
   */
  function agregarNoListado(inv, datos) {
    if (!esAuditoria(inv)) return { ok: false, mensaje: 'Solo se pueden agregar productos en la auditoría.' };
    const producto = String(datos.producto || '').trim();
    const codigo = String(datos.codigo || '').trim();
    const cant = parseFloat(String(datos.cantidad).replace(',', '.'));
    if (producto.length < 3) return { ok: false, mensaje: 'Escribe el nombre del producto.' };
    if (String(datos.cantidad).trim() === '' || isNaN(cant) || cant < 0) return { ok: false, mensaje: 'Escribe cuántos hay (0 o más).' };
    if (codigo) {
      const dueno = duenoDeCodigo(inv, codigo, null);
      if (dueno) return { ok: false, mensaje: 'Ese código ya es de "' + dueno.producto + '" (' + dueno.departamento + '). No es un producto no listado.' };
    }
    const c = redondear(cant);
    const item = {
      idFila: inv.idSesion + '-N' + idUnico().replace(/[^a-zA-Z0-9]/g, '').slice(0, 12),
      producto: producto.slice(0, 150), codigo: codigo, existencia: 0,
      conteoInicial: c, conteoFinal: c, sisFinal: null, veces: 0, nota: '', estado: ESTADO.OK,
      verificacion: codigo ? VERIF.ESCANEADO : VERIF.SIN_CODIGO, codigoNuevo: '',
      marca: MARCA.N, detalleMarca: '', nuevo: true, multiplicador: null, rev: 0,
      orden: inv.items.length + 1
    };
    inv.items.push(item);
    marcarCambio(inv, item, { tipo: 'PRODUCTO_NUEVO', nuevo: codigo });
    return { ok: true, indice: inv.items.length - 1 };
  }

  /** Auditoría: quita un producto no listado que se agregó por error. */
  function anularNoListado(inv, item) {
    if (!item.nuevo || anulado(item)) return;
    item.marca = MARCA.N_ANULADO;
    marcarCambio(inv, item, { tipo: 'PRODUCTO_ANULADO' });
  }

  /**
   * Auditoría: causa de un producto que no se encontró.
   * @param {string} causa  SIN_EXISTENCIA | OTRO_NOMBRE | D  ('' para quitarla)
   * @param {string} detalle  Con qué nombre está (obligatorio si la causa es OTRO_NOMBRE)
   */
  function asignarCausa(inv, item, causa, detalle) {
    if (!esAuditoria(inv) || item.nuevo) return { ok: false, mensaje: 'No aplica a este producto.' };
    if (item.estado !== ESTADO.PENDIENTE && item.estado !== ESTADO.SALTADO) return { ok: false, mensaje: 'Este producto ya se contó.' };
    if (causa && !CAUSAS.includes(causa)) return { ok: false, mensaje: 'Causa no válida.' };
    const d = String(detalle || '').trim();
    if (causa === MARCA.OTRO_NOMBRE && !d) return { ok: false, mensaje: 'Indica con qué nombre está en la tienda.' };
    const nuevoDetalle = causa === MARCA.OTRO_NOMBRE ? d.slice(0, 200) : '';
    if (item.marca === causa && item.detalleMarca === nuevoDetalle) return { ok: true };
    item.marca = causa || '';
    item.detalleMarca = nuevoDetalle;
    marcarCambio(inv, item, causa ? { tipo: 'NO_ENCONTRADO', nuevo: causa, detalle: nuevoDetalle } : null);
    return { ok: true };
  }

  /* ------------------------------------------------------------------
     Conteo
     ------------------------------------------------------------------ */

  /** Si un producto con causa de "no encontrado" se cuenta, la causa ya no aplica. */
  function quitarCausaSiSeCuenta(item) {
    if (CAUSAS.includes(item.marca)) {
      item.marca = '';
      item.detalleMarca = '';
    }
  }

  /**
   * Guarda un conteo (primer conteo a ciegas o reconteo).
   * @return {{coincide:boolean, diferencia:number, bloqueado?:boolean}}
   */
  function guardarConteo(inv, item, cantidad) {
    if (!verificado(item)) return { bloqueado: true, coincide: false, diferencia: 0 };
    const c = redondear(cantidad);
    if (item.nuevo) {
      // Producto no listado: no hay existencia del sistema con qué comparar.
      const anterior = item.conteoFinal;
      if (anterior !== null && !iguales(c, anterior)) {
        item.veces += 1;
        item.conteoFinal = c;
        marcarCambio(inv, item, { tipo: 'RECONTEO', anterior, nuevo: c });
      } else if (anterior === null) {
        item.conteoInicial = c;
        item.conteoFinal = c;
        marcarCambio(inv, item, null);
      }
      return { coincide: true, diferencia: 0 };
    }
    quitarCausaSiSeCuenta(item);
    const coincide = cuadra(c, item.existencia);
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
    if (!verificado(item) || item.nuevo) return false;
    quitarCausaSiSeCuenta(item);
    const c = redondear(cantidad);
    if (item.conteoInicial === null) {
      item.conteoInicial = c;
    } else if (item.conteoFinal !== null && !iguales(c, item.conteoFinal)) {
      item.veces += 1;
    }
    item.conteoFinal = c;
    item.estado = cuadra(c, item.existencia) ? ESTADO.OK : ESTADO.DIFERENCIA;
    limpiarCajaSiCuadra(item);
    marcarCambio(inv, item, { tipo: 'CONFIRMA_DIFERENCIA', anterior: item.existencia, nuevo: c });
    return true;
  }

  /** Deja un producto para después. Solo aplica a los que no se han contado. */
  function saltar(inv, item) {
    if (item.estado !== ESTADO.PENDIENTE || item.nuevo) return;
    item.estado = ESTADO.SALTADO;
    marcarCambio(inv, item, null);
  }

  /**
   * Guarda lo que marca el sistema en caja para un producto con diferencia.
   * @return {{ok:boolean, mensaje?:string, calculo?:Object}}
   */
  function guardarCaja(inv, item, valorSistema, nota, cuando) {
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
    const revision = cuando === 'MOMENTO' ? 'MOMENTO' : 'FINAL';
    const cambio = item.sisFinal === null || !iguales(s, item.sisFinal) || notaLimpia !== item.nota;
    if (cambio) {
      item.sisFinal = s;
      item.nota = notaLimpia;
      item.revision = revision;
      marcarCambio(inv, item, { tipo: 'REVISION_CAJA', anterior: item.existencia, nuevo: s, detalle: notaLimpia });
    }
    return { ok: true, calculo: calcular(item) };
  }

  /**
   * Piezas dañadas dentro del conteo (ej. contaste 10 y 2 están dañadas).
   * @return {{ok:boolean, mensaje?:string}}
   */
  function guardarDanados(inv, item, cantidad, motivo, conteo) {
    const n = cantidad === null || cantidad === undefined || String(cantidad).trim() === ''
      ? 0 : parseFloat(String(cantidad).replace(',', '.'));
    if (isNaN(n) || n < 0) return { ok: false, mensaje: 'Las piezas dañadas deben ser un número (0 o más).' };
    const d = redondear(n);
    const total = conteo === undefined ? item.conteoFinal : conteo;
    if (d > 0 && total !== null && d > total + TOLERANCIA) {
      return { ok: false, mensaje: 'Las dañadas (' + d + ') no pueden ser más que lo que contaste (' + total + '). Inclúyelas en el total.' };
    }
    const m = d > 0 ? String(motivo || '').trim().slice(0, 200) : '';
    if (d > 0 && !m) return { ok: false, mensaje: 'Escribe qué les pasó a las piezas dañadas.' };
    if (!iguales(d, item.danados || 0) || m !== (item.motivoDanados || '')) {
      item.danados = d;
      item.motivoDanados = m;
      marcarCambio(inv, item, null);
    }
    return { ok: true };
  }

  /** true si ya no queda ningún producto PENDIENTE (todos contados, saltados o con causa). */
  function todoRecorrido(inv) {
    return delCatalogo(inv).every((it) => it.estado !== ESTADO.PENDIENTE || CAUSAS.includes(it.marca));
  }

  /** Productos del catálogo (sin los no listados [N] que se agregaron). */
  const delCatalogo = (inv) => inv.items.filter((it) => !it.nuevo);

  /** Números para la barra de progreso. */
  function resumen(inv) {
    const lista = delCatalogo(inv);
    const r = { total: lista.length, contados: 0, diferencias: 0, faltan: 0, conCausa: 0,
      noListados: inv.items.filter((it) => it.nuevo && !anulado(it)).length };
    lista.forEach((it) => {
      if (CAUSAS.includes(it.marca) && (it.estado === ESTADO.PENDIENTE || it.estado === ESTADO.SALTADO)) r.conCausa++;
      if (it.estado === ESTADO.OK || it.estado === ESTADO.DIFERENCIA) r.contados++;
      else r.faltan++;
      if (it.estado === ESTADO.DIFERENCIA) r.diferencias++;
    });
    return r;
  }

  /** Índice del siguiente producto sin contar (pendiente o saltado), dando la vuelta. */
  /**
   * Auditoría (2.6): producto con existencia 0 (o menos) en el sistema. Van al final y se
   * revisan en su propia lista ("Sí está → contar", "No hay existencia" o "Descontinuado").
   */
  function esCero(inv, it) {
    return esAuditoria(inv) && !it.nuevo && !(Number(it.existencia) > 0);
  }

  /** Productos de existencia 0 que no se han contado (con o sin causa marcada). */
  function itemsCero(inv) {
    return inv.items.filter((it) => esCero(inv, it) && (it.estado === ESTADO.PENDIENTE || it.estado === ESTADO.SALTADO));
  }

  /** De esos, los que todavía no tienen causa. */
  function cerosPendientes(inv) {
    return itemsCero(inv).filter((it) => !CAUSAS.includes(it.marca)).length;
  }

  /**
   * true si ya no queda ningún producto CON existencia sin pasar (los saltados no cuentan:
   * se resuelven al final). Puede haber de existencia 0.
   */
  function soloQuedanCeros(inv) {
    return !inv.items.some((it) => !it.nuevo && !esCero(inv, it) && !CAUSAS.includes(it.marca) && it.estado === ESTADO.PENDIENTE);
  }

  function siguientePorContar(inv, desde) {
    const n = inv.items.length;
    for (let paso = 1; paso <= n; paso++) {
      const i = (desde + paso) % n;
      const it = inv.items[i];
      if (it.nuevo || CAUSAS.includes(it.marca) || esCero(inv, it)) continue;
      if (it.estado === ESTADO.PENDIENTE || it.estado === ESTADO.SALTADO) return i;
    }
    return -1;
  }

  /** Busca un producto por código (también el corregido). Ignora ceros a la izquierda. */
  function buscarPorCodigo(inv, codigo) {
    const buscado = limpio(codigo);
    if (!buscado) return -1;
    return inv.items.findIndex((it) => !anulado(it) &&
      (limpio(it.codigo) === buscado || (it.codigoNuevo && limpio(it.codigoNuevo) === buscado)));
  }

  /** Filtra productos por texto y por estado para la ventana "Buscar". */
  function filtrar(inv, texto, filtro) {
    const q = String(texto || '').toLowerCase().trim();
    return inv.items
      .map((it, i) => ({ it, i }))
      .filter(({ it }) => {
        if (anulado(it)) return false;
        if (filtro === 'FALTAN' && (it.nuevo || (it.estado !== ESTADO.PENDIENTE && it.estado !== ESTADO.SALTADO))) return false;
        if (filtro === 'DIFERENCIA' && it.estado !== ESTADO.DIFERENCIA) return false;
        return !q || it.producto.toLowerCase().includes(q) || String(it.codigo).toLowerCase().includes(q) ||
          String(it.codigoNuevo || '').toLowerCase().includes(q);
      });
  }

  /** Productos que deben revisarse en caja: los que quedaron con diferencia. */
  function itemsCaja(inv) {
    return inv.items.filter((it) => !it.nuevo && it.estado === ESTADO.DIFERENCIA);
  }

  /** Auditoría: productos del catálogo que no se contaron (necesitan una causa para cerrar). */
  function itemsNoEncontrados(inv) {
    if (!esAuditoria(inv)) return [];
    return delCatalogo(inv).filter((it) => it.estado === ESTADO.PENDIENTE || it.estado === ESTADO.SALTADO);
  }

  /** Auditoría: productos no listados [N] vigentes (para elegir "está con otro nombre"). */
  function itemsNoListados(inv) {
    return inv.items.filter((it) => it.nuevo && !anulado(it));
  }

  /** true si se puede cerrar: caja completa y, en auditoría, todos los no encontrados con causa. */
  function listoParaCerrar(inv) {
    return cajaCompleta(inv) && itemsNoEncontrados(inv).every((it) => CAUSAS.includes(it.marca));
  }

  /** true si todos los productos con diferencia ya tienen su revisión en caja. */
  function cajaCompleta(inv) {
    return itemsCaja(inv).every((it) =>
      it.sisFinal !== null && (it.sisFinal <= it.existencia + TOLERANCIA || it.nota)
    );
  }

  function hayPendientes(inv) {
    if (!inv) return false;
    return Object.keys(inv.pendientes).length > 0 || inv.eventos.length > 0;
  }

  /** Arma lo que se sube al servidor: productos modificados y eventos nuevos. */
  function paquete(inv) {
    const porId = {};
    inv.items.forEach((it) => { porId[it.idFila] = it; });
    return {
      lineas: Object.keys(inv.pendientes).filter((id) => porId[id]).map((id) => {
        const it = porId[id];
        const l = {
          idFila: it.idFila, conteoInicial: it.conteoInicial, conteoFinal: it.conteoFinal,
          sisFinal: it.sisFinal, veces: it.veces, nota: it.nota, estado: it.estado, hora: it.hora, rev: it.rev,
          verificacion: it.verificacion || '', codigoNuevo: it.codigoNuevo || '',
          marca: it.marca || '', detalleMarca: it.detalleMarca || '',
          revision: it.revision || '', danados: it.danados || 0, motivoDanados: it.motivoDanados || ''
        };
        if (it.nuevo) l.nuevo = { producto: it.producto, codigo: it.codigo };
        return l;
      }),
      eventos: inv.eventos.slice(),
      // 2.6: ficha (marca, tipo, variante, tamaño) de los productos que se mandan, solo en auditoría.
      fichas: inv.fichas && typeof Ficha !== 'undefined'
        ? Object.keys(inv.pendientes).filter((id) => porId[id] && porId[id].ficha && porId[id].fichaGuardada &&
          porId[id].marca !== MARCA.N_ANULADO).map((id) => Ficha.paraServidor(porId[id], inv.fichas.catalogo))
        : []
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
    ESTADO, VERIF, MARCA, CAUSAS, MARGEN, redondear, cuadra, guardarDanados, todoRecorrido, preparar, calcular, guardarConteo, confirmarDiferencia, saltar, guardarCaja,
    resumen, siguientePorContar, buscarPorCodigo, filtrar, itemsCaja, cajaCompleta,
    hayPendientes, paquete, confirmarEnviado, marcarCambio,
    esAuditoria, verificado, compararCodigo, duenoDeCodigo, marcarVerificado, marcarSinCodigo, corregirCodigo,
    registrarCodigoDeOtro, reportarNoListado, agregarNoListado, anularNoListado, asignarCausa,
    verificarUltimos4, saltarVerificacion,
    itemsNoEncontrados, itemsNoListados, listoParaCerrar,
    esCero, itemsCero, cerosPendientes, soloQuedanCeros
  };
})();

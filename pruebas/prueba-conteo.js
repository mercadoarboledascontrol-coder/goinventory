/**
 * Pruebas de las reglas de conteo (pwa/js/conteo.js) sin navegador.
 * Ejecutar: node pruebas/prueba-conteo.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { self: { crypto: require('crypto') }, crypto: require('crypto'), Date, Math, JSON, Object, String, Set, parseFloat, isNaN };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../pwa/js/conteo.js'), 'utf8') + ';this.Conteo = Conteo;', ctx);
const C = ctx.Conteo;
const plano = (o) => JSON.parse(JSON.stringify(o));

const item = (id, existencia) => ({ idFila: id, producto: id, codigo: '00' + id, existencia, conteoInicial: null, conteoFinal: null, sisFinal: null, veces: 0, nota: '', estado: 'PENDIENTE' });
const inv = C.preparar({ venceEnMs: 1000, items: [item('1', 10), item('2', 5), item('3', 2.5)] });

// Sin verificar el código no se puede contar
let r = C.guardarConteo(inv, inv.items[0], 10);
assert.ok(r.bloqueado && inv.items[0].estado === 'PENDIENTE', 'contar sin verificar está bloqueado');
assert.strictEqual(C.compararCodigo(inv, inv.items[0], '001').resultado, 'COINCIDE', 'ignora ceros a la izquierda');
assert.strictEqual(C.compararCodigo(inv, inv.items[0], '002').resultado, 'OTRO');
assert.strictEqual(C.compararCodigo(inv, inv.items[0], '002').producto, '2');
assert.strictEqual(C.compararCodigo(inv, inv.items[0], '999').resultado, 'NO_COINCIDE');
inv.items.forEach((it) => C.marcarVerificado(inv, it));
assert.strictEqual(inv.eventos.length, 0, 'verificar no ensucia el historial');

r = C.guardarConteo(inv, inv.items[0], 10);
assert.ok(r.coincide && inv.items[0].estado === 'OK' && inv.eventos.length === 0);
r = C.guardarConteo(inv, inv.items[1], 3);
assert.ok(!r.coincide && r.diferencia === -2 && inv.eventos[0].tipo === 'CONTEO_CON_DIFERENCIA');
C.guardarConteo(inv, inv.items[1], 3);
assert.strictEqual(inv.items[1].veces, 0, 'repetir el mismo número no cuenta como reconteo');
C.guardarConteo(inv, inv.items[1], 4);
assert.strictEqual(inv.items[1].veces, 1);
assert.ok(!C.guardarCaja(inv, inv.items[1], '', '').ok);
assert.ok(!C.guardarCaja(inv, inv.items[1], '7', '').ok, 'nota obligatoria si el sistema subió');
assert.deepStrictEqual(plano(C.guardarCaja(inv, inv.items[1], '4', '').calculo), { referencia: 4, vendidos: 1, diferencia: 0 });
C.guardarConteo(inv, inv.items[1], 5);
assert.strictEqual(inv.items[1].estado, 'OK');
assert.strictEqual(inv.items[1].sisFinal, null, 'al cuadrar se limpia la revisión en caja');
C.saltar(inv, inv.items[2]);
assert.strictEqual(C.siguientePorContar(inv, 0), 2);
assert.strictEqual(C.buscarPorCodigo(inv, '0003'), 2);
assert.strictEqual(C.buscarPorCodigo(inv, ''), -1);

// Sincronización: lo modificado durante la subida queda pendiente
const enviado = C.paquete(inv);
C.guardarConteo(inv, inv.items[2], 2.5);
C.confirmarEnviado(inv, enviado);
assert.deepStrictEqual(plano(Object.keys(inv.pendientes)), ['3']);
assert.strictEqual(inv.eventos.length, 0);
assert.ok(C.cajaCompleta(inv));
assert.deepStrictEqual(plano(C.resumen(inv)), { total: 3, contados: 3, diferencias: 0, faltan: 0, conCausa: 0, noListados: 0 });
assert.strictEqual(C.paquete(inv).lineas[0].verificacion, 'ESCANEADO');

// ---------- Inventario diario: no listado, sin código, código de otro ----------
const d = C.preparar({ venceEnMs: 1000, tipo: 'Refrescos', idSesion: 'SES-1', items: [item('5', 3), item('6', 1)],
  catalogo: { '777': { p: 'Ruffles', d: 'Botanas' } } });
const otro = C.compararCodigo(d, d.items[0], '0777');
assert.deepStrictEqual(plano(otro), { resultado: 'OTRO', producto: 'Ruffles', departamento: 'Botanas' }, 'busca en otros departamentos');
C.registrarCodigoDeOtro(d, d.items[0], '777', 'Ruffles');
assert.ok(!C.verificado(d.items[0]), 'escanear el código de otro no verifica');
assert.ok(!C.reportarNoListado(d, d.items[0], '12345', ' ').ok, 'el nombre es obligatorio');
assert.ok(C.reportarNoListado(d, d.items[0], '12345', 'Pepsi Black').ok);
assert.ok(!C.verificado(d.items[0]), 'reportar no listado no verifica');
assert.ok(!C.corregirCodigo(d, d.items[0], '12345'), 'corregir código solo en auditoría');
assert.ok(!C.agregarNoListado(d, { producto: 'X', codigo: '1', cantidad: 1 }).ok, '[N] solo en auditoría');
C.marcarSinCodigo(d, d.items[0]);
assert.ok(C.verificado(d.items[0]));
assert.deepStrictEqual(plano(d.eventos.map((e) => e.tipo)), ['CODIGO_DE_OTRO', 'NO_LISTADO', 'SIN_CODIGO']);
assert.strictEqual(d.eventos[1].detalle, 'Pepsi Black');
assert.deepStrictEqual(plano(C.itemsNoEncontrados(d)), [], 'no encontrados solo en auditoría');
assert.ok(C.listoParaCerrar(d));

// ---------- Auditoría ----------
const a = C.preparar({ venceEnMs: 1000, modo: 'AUDITORIA', tipo: 'Refrescos', idSesion: 'AUD-1',
  items: [item('7', 4), item('8', 2), item('9', 0), item('10', 6)], catalogo: {} });
a.items.forEach((it) => { it.codigo = it.codigo; });
assert.ok(C.corregirCodigo(a, a.items[0], '4440007'));
assert.strictEqual(a.items[0].verificacion, 'CORREGIDO');
assert.strictEqual(C.buscarPorCodigo(a, '4440007'), 0, 'el código corregido también se encuentra');
assert.strictEqual(C.compararCodigo(a, a.items[1], '4440007').resultado, 'OTRO');
C.guardarConteo(a, a.items[0], 4);
// [N] con código que ya existe se rechaza; sin nombre o sin cantidad también
assert.ok(!C.agregarNoListado(a, { producto: 'Algo', codigo: '008', cantidad: 1 }).ok);
assert.ok(!C.agregarNoListado(a, { producto: '', codigo: '', cantidad: 1 }).ok);
assert.ok(!C.agregarNoListado(a, { producto: 'Algo nuevo', codigo: '', cantidad: '' }).ok);
const n = C.agregarNoListado(a, { producto: 'Squirt Toronja', codigo: '0005555', cantidad: '3' });
assert.ok(n.ok);
const itN = a.items[n.indice];
assert.ok(itN.idFila.startsWith('AUD-1-N') && itN.nuevo && itN.marca === 'N' && itN.conteoFinal === 3);
assert.strictEqual(C.resumen(a).total, 4, 'los [N] no cuentan en el avance');
assert.strictEqual(C.resumen(a).noListados, 1);
assert.deepStrictEqual(plano(C.itemsCaja(a).map((x) => x.idFila)), [], 'los [N] no van a revisión en caja');
assert.deepStrictEqual(plano(C.guardarConteo(a, itN, 5)), { coincide: true, diferencia: 0 });
assert.strictEqual(itN.veces, 1);
// No encontrados: causa obligatoria para cerrar
assert.strictEqual(C.itemsNoEncontrados(a).length, 3);
assert.ok(!C.listoParaCerrar(a));
assert.ok(!C.asignarCausa(a, a.items[1], 'OTRO_NOMBRE', '').ok, 'otro nombre pide detalle');
assert.ok(C.asignarCausa(a, a.items[1], 'OTRO_NOMBRE', 'Squirt Toronja').ok);
assert.ok(C.asignarCausa(a, a.items[2], 'D').ok);
assert.ok(!C.asignarCausa(a, a.items[0], 'D').ok, 'un producto contado no lleva causa');
assert.ok(!C.asignarCausa(a, itN, 'D').ok);
assert.strictEqual(C.siguientePorContar(a, 0), 3, 'salta los que ya tienen causa');
C.saltar(a, a.items[3]);
assert.ok(C.asignarCausa(a, a.items[3], 'SIN_EXISTENCIA').ok);
assert.ok(C.listoParaCerrar(a));
assert.strictEqual(C.resumen(a).conCausa, 3);
// Si después sí se encuentra y se cuenta, la causa se quita
C.marcarVerificado(a, a.items[3]);
C.guardarConteo(a, a.items[3], 6);
assert.strictEqual(a.items[3].marca, '');
// Anular un [N] agregado por error
C.anularNoListado(a, itN);
assert.strictEqual(itN.marca, 'N_ANULADO');
assert.strictEqual(C.buscarPorCodigo(a, '5555'), -1);
assert.strictEqual(C.resumen(a).noListados, 0);
const paq = C.paquete(a);
const lN = paq.lineas.find((l) => l.idFila === itN.idFila);
assert.deepStrictEqual(plano(lN.nuevo), { producto: 'Squirt Toronja', codigo: '0005555' });
assert.strictEqual(lN.marca, 'N_ANULADO');
assert.strictEqual(paq.lineas.find((l) => l.idFila === '8').detalleMarca, 'Squirt Toronja');
assert.ok(paq.eventos.some((e) => e.tipo === 'NO_ENCONTRADO' && e.nuevo === 'D'));
console.log('Reglas de conteo: 75 comprobaciones correctas');

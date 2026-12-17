/**
 * Pruebas del servidor (Apps Script) con el simulador.
 * Ejecutar: node pruebas/prueba-servidor.js
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { crearSimulador } = require('./simulador');

let pasos = 0;
function paso(nombre, fn) {
  try {
    fn();
    pasos++;
    console.log('  ✓ ' + nombre);
  } catch (e) {
    console.log('  ✗ ' + nombre + '\n    ' + (e.stack || e));
    process.exitCode = 1;
  }
}
const ok = (r) => { assert.strictEqual(r.ok, true, JSON.stringify(r)); return r.datos; };
const falla = (r, codigo) => { assert.strictEqual(r.ok, false, 'Se esperaba error ' + codigo); assert.strictEqual(r.codigo, codigo, r.mensaje); return r; };

const S = crearSimulador();
const { sucs, libro } = S.preparar();
const filasDe = (n) => S.hoja(n).datos.slice(1).filter((f) => f && f.some((v) => v !== '' && v !== undefined));

const EXCEL = [
  ['Departamento', 'Descripción', 'Código', 'Existencia'],
  ['Refrescos', 'Coca Cola 600', '7501055300075', 30],
  ['Refrescos', 'agua natural 1L', '0007501', '12'],
  ['Refrescos', 'Sprite 600', '7501055301', 0],
  ['Refrescos', 'Fanta 600', '7501055302', '2,5'],
  ['Botanas', 'Ruffles', '75010001', 8],
  ['Botanas', '', '75010002', 8],
  ['', 'Chicle', '75010003', 4]
];

console.log('Servidor GoInventory');

paso('instalar() programa tareas y pone encabezados', () => {
  const r = S.contexto.instalar();
  assert.ok(r.includes('Tareas automáticas'));
  assert.strictEqual(S.estado.triggers.length, 2);
  S.contexto.instalar();
  assert.strictEqual(S.estado.triggers.length, 2, 'no debe duplicar activadores');
  assert.strictEqual(S.hoja('1_Sesiones').datos[0][10], 'Inicio_Conteo');
  assert.strictEqual(S.hoja('3_Bitacora').datos[0][10], 'ID_Evento');
});

let ses = {};
paso('conectar importa el Excel, crea un inventario por departamento y mueve el archivo', () => {
  const xls = S.subirExcel(sucs[0].entrada, 'inventario.xlsx', EXCEL);
  const d = ok(S.api('conectar', { codigo: ' merca02 ' }));
  assert.strictEqual(d.sucursal, 'Vistas');
  assert.deepStrictEqual(d.inventarios.map((i) => i.tipo).sort(), ['Botanas', 'General', 'Refrescos']);
  const ref = d.inventarios.find((i) => i.tipo === 'Refrescos');
  assert.strictEqual(ref.totalProductos, 3, 'Sprite con 0 no se importa');
  assert.ok(xls.nombre.includes('_inventario.xlsx'));
  assert.strictEqual(S.estado.drive.get([...xls.padres][0]).nombre, 'Procesados');
  assert.strictEqual(S.estado.libros.size, 1, 'la hoja temporal se borró');
  ses = Object.fromEntries(d.inventarios.map((i) => [i.tipo, i.idSesion]));
  const det = filasDe('2_Detalle').filter((f) => f[1] === ses.Refrescos);
  assert.deepStrictEqual(det.map((f) => f[2]), ['agua natural 1L', 'Coca Cola 600', 'Fanta 600'], 'orden alfabético');
  assert.strictEqual(det[0][3], '0007501', 'conserva ceros a la izquierda');
  assert.strictEqual(det[2][4], 2.5, 'acepta coma decimal');
});

paso('empleados por sucursal: varias sucursales por coma, inactivos fuera', () => {
  const v = ok(S.api('conectar', { codigo: 'MERCA02' }));
  assert.deepStrictEqual(v.empleados, ['Angel G', 'Fidel S', 'Rosa M']);
  const a = ok(S.api('conectar', { codigo: 'MERCA01' }));
  assert.deepStrictEqual(a.empleados, ['Fidel S']);
  falla(S.api('conectar', { codigo: 'NOEXISTE' }), 'CODIGO_INVALIDO');
});

paso('un Excel dañado se aparta a "Con error" y se avisa', () => {
  const x = S.subirExcel(sucs[1].entrada, 'malo.xlsx', null);
  S.estado.correos.length = 0;
  ok(S.api('conectar', { codigo: 'MERCA01' }));
  assert.strictEqual(S.estado.drive.get([...x.padres][0]).nombre, 'Con error');
  assert.ok(S.estado.correos.some((c) => c.subject.includes('No se pudo importar')));
});

paso('PIN incorrecto, bloqueo tras 5 intentos y empleado sin PIN', () => {
  const base = { codigo: 'MERCA02', idSesion: ses.Botanas, modo: 'EMPLEADO', empleado: 'Fidel S' };
  for (let i = 0; i < 5; i++) falla(S.api('entrar', Object.assign({ pin: '0000' }, base)), 'PIN');
  falla(S.api('entrar', Object.assign({ pin: '1532' }, base)), 'BLOQUEADO');
  falla(S.api('entrar', { codigo: 'MERCA02', idSesion: ses.Botanas, modo: 'EMPLEADO', empleado: 'Rosa M', pin: '' }), 'EMPLEADO');
  falla(S.api('entrar', { codigo: 'MERCA02', idSesion: ses.Botanas, modo: 'EMPLEADO', empleado: 'Pedro B', pin: '1111' }), 'EMPLEADO');
});

let inv;
paso('entrar entrega productos, token y verificador; no expone PINs', () => {
  const r = S.api('entrar', { codigo: 'MERCA02', idSesion: ses.Refrescos, modo: 'EMPLEADO', empleado: 'Angel G', pin: '3671' });
  inv = ok(r).inventario;
  assert.strictEqual(inv.items.length, 3);
  assert.strictEqual(inv.items[1].multiplicador.unidades, 24);
  const h = crypto.createHash('sha256').update(inv.verificador.sal + '3671').digest('hex');
  assert.strictEqual(inv.verificador.hash, h);
  assert.ok(!JSON.stringify(ok(S.api('conectar', { codigo: 'MERCA02' }))).includes('3671'));
  const fila = filasDe('1_Sesiones').find((f) => f[0] === ses.Refrescos);
  assert.strictEqual(fila[3], 'Angel G');
  assert.strictEqual(fila[7], 'EN_CURSO');
  assert.ok(fila[10] instanceof Date);
});

paso('un inventario asignado no lo puede tomar otra persona', () => {
  falla(S.api('entrar', { codigo: 'MERCA02', idSesion: ses.Refrescos, modo: 'INVITADO', nombre: 'Ana López Pérez', telefono: '6641234567' }), 'ASIGNADO');
  ok(S.api('entrar', { codigo: 'MERCA02', idSesion: ses.Refrescos, modo: 'EMPLEADO', empleado: 'Angel G', pin: '3671' }));
});

let invInv;
paso('validación de invitados', () => {
  const b = { codigo: 'MERCA02', idSesion: ses.Botanas, modo: 'INVITADO' };
  falla(S.api('entrar', Object.assign({ nombre: 'Ana López', telefono: '6641234567' }, b)), 'INVITADO');
  falla(S.api('entrar', Object.assign({ nombre: 'Prueba Test Uno', telefono: '6641234567' }, b)), 'INVITADO');
  falla(S.api('entrar', Object.assign({ nombre: 'Ana López Pérez', telefono: '664123456' }, b)), 'INVITADO');
  falla(S.api('entrar', Object.assign({ nombre: 'Ana López Pérez', telefono: '1111111111' }, b)), 'INVITADO');
  falla(S.api('entrar', Object.assign({ nombre: 'Angel G Ramírez', telefono: '6641234567' }, b)), 'INVITADO');
  invInv = ok(S.api('entrar', Object.assign({ nombre: 'ana maría lópez pérez', telefono: '+52 664 123 4567' }, b))).inventario;
  assert.strictEqual(invInv.empleado, 'Invitado - Ana María López Pérez (6641234567)');
  const h = crypto.createHash('sha256').update(invInv.verificador.sal + '4567').digest('hex');
  assert.strictEqual(invInv.verificador.hash, h);
});

paso('sincronizar guarda conteos y caja; repetir no duplica eventos', () => {
  const [agua, coca, fanta] = inv.items;
  const lineas = [
    { idFila: agua.idFila, conteoInicial: 12, conteoFinal: 12, sisFinal: null, veces: 0, nota: '', estado: 'OK', hora: Date.now() },
    { idFila: coca.idFila, conteoInicial: 25, conteoFinal: 28, sisFinal: 27, veces: 1, nota: '', estado: 'DIFERENCIA', hora: Date.now() },
    { idFila: fanta.idFila, conteoInicial: 1, conteoFinal: 1, sisFinal: 3, veces: 0, nota: 'Llegó proveedor', estado: 'DIFERENCIA', hora: Date.now() }
  ];
  const eventos = [
    { id: 'e1', ts: Date.now(), idFila: coca.idFila, tipo: 'CONTEO_CON_DIFERENCIA', anterior: 30, nuevo: 25 },
    { id: 'e2', ts: Date.now() + 1, idFila: coca.idFila, tipo: 'RECONTEO', anterior: 25, nuevo: 28 },
    { id: 'e3', ts: Date.now() + 2, idFila: coca.idFila, tipo: 'REVISION_CAJA', anterior: 30, nuevo: 27, detalle: '' },
    { id: 'e4', ts: Date.now() + 3, idFila: fanta.idFila, tipo: 'REVISION_CAJA', anterior: 2.5, nuevo: 3, detalle: 'Llegó proveedor' },
    { id: 'e5', ts: Date.now(), idFila: 'otra', tipo: 'RECONTEO' },
    { id: 'e6', ts: Date.now(), idFila: coca.idFila, tipo: 'INVENTADO' }
  ];
  const r = ok(S.api('sincronizar', { token: inv.token, lineas, eventos }));
  assert.deepStrictEqual(r, { lineas: 3, eventos: 4 });
  const r2 = ok(S.api('sincronizar', { token: inv.token, lineas, eventos }));
  assert.strictEqual(r2.eventos, 0);
  assert.strictEqual(filasDe('3_Bitacora').length, 4);
  const det = filasDe('2_Detalle').filter((f) => f[1] === ses.Refrescos);
  const fCoca = det.find((f) => f[2] === 'Coca Cola 600');
  assert.deepStrictEqual([fCoca[6], fCoca[7], fCoca[8], fCoca[9], fCoca[10]], [28, 27, 3, 1, 1]);
  const fFanta = det.find((f) => f[2] === 'Fanta 600');
  assert.deepStrictEqual([fFanta[8], fFanta[9], fFanta[11]], [-0.5, -2, 'Llegó proveedor']);
  // Volver a entrar (otro teléfono) recupera el avance
  const otra = ok(S.api('entrar', { codigo: 'MERCA02', idSesion: ses.Refrescos, modo: 'EMPLEADO', empleado: 'Angel G', pin: '3671' })).inventario;
  assert.strictEqual(otra.items[1].conteoFinal, 28);
  assert.strictEqual(otra.items[1].sisFinal, 27);
});

paso('token alterado o de otro inventario se rechaza', () => {
  falla(S.api('sincronizar', { token: inv.token.replace(/.$/, 'x'), lineas: [] }), 'SESION_INVALIDA');
  falla(S.api('sincronizar', { token: 'basura', lineas: [] }), 'SESION_INVALIDA');
  falla(S.api('accionRara', {}), 'ACCION_INVALIDA');
});

let pdfCompleto;
paso('cerrar: PDF en Drive, correo a jefes, filas borradas', () => {
  S.estado.correos.length = 0;
  const r = ok(S.api('cerrar', { token: inv.token, lineas: [], eventos: [] }));
  assert.ok(/^Refrescos - Angel G - \d{4}-\d\d-\d\d - Vistas\.pdf$/.test(r.nombrePdf), r.nombrePdf);
  assert.strictEqual(r.correo, 'Enviado a jefe1@ejemplo.com, jefe2@ejemplo.com');
  pdfCompleto = [...S.estado.drive.values()].find((e) => e.nombre === r.nombrePdf);
  assert.strictEqual([...pdfCompleto.padres][0], sucs[0].pdf.id);
  assert.ok(pdfCompleto.descripcion.startsWith('GoInventory · COMPLETO'));
  const correo = S.estado.correos[0];
  assert.strictEqual(correo.to, 'jefe1@ejemplo.com,jefe2@ejemplo.com');
  assert.strictEqual(correo.attachments.length, 1);
  assert.ok(correo.body.includes('Con diferencia: 2'));
  assert.ok(!filasDe('1_Sesiones').some((f) => f[0] === ses.Refrescos));
  assert.ok(!filasDe('2_Detalle').some((f) => f[1] === ses.Refrescos));
  assert.ok(!filasDe('3_Bitacora').some((f) => f[1] === ses.Refrescos));
  assert.ok(filasDe('2_Detalle').some((f) => f[1] === ses.Botanas), 'no borra otros inventarios');
  const html = pdfCompleto.blob.htmlOrigen;
  ['Productos con diferencia', 'Lista completa', 'Historial de cambios', 'volvió a contar Coca Cola 600: cambió de 25 a 28',
    'Nota: Llegó proveedor', 'Faltan 2', 'Sobran 1', 'COMPLETO'].forEach((t) => assert.ok(html.includes(t), 'falta en PDF: ' + t));
  fs.writeFileSync(path.join(__dirname, 'salida-reporte-completo.html'), html);
  falla(S.api('sincronizar', { token: inv.token, lineas: [] }), 'NO_EXISTE');
});

paso('si falla el correo, el PDF igual se guarda y se cierra', () => {
  const g = ok(S.api('entrar', { codigo: 'MERCA02', idSesion: ses.General, modo: 'EMPLEADO', empleado: 'Angel G', pin: '3671' })).inventario;
  S.estado.fallarCorreo = true;
  const r = ok(S.api('cerrar', { token: g.token, lineas: [{ idFila: g.items[0].idFila, conteoInicial: 4, conteoFinal: 4, sisFinal: null, veces: 0, nota: '', estado: 'OK' }], eventos: [] }));
  S.estado.fallarCorreo = false;
  assert.ok(r.correo.startsWith('No se pudo enviar'));
  assert.ok(!filasDe('1_Sesiones').some((f) => f[0] === ses.General));
});

paso('a medianoche caduca: PDF INCOMPLETO en carpeta aparte, correo y limpieza', () => {
  ok(S.api('sincronizar', { token: invInv.token, lineas: [{ idFila: invInv.items[0].idFila, conteoInicial: 7, conteoFinal: 7, sisFinal: null, veces: 0, nota: '', estado: 'DIFERENCIA' }], eventos: [] }));
  // También uno que nadie empezó
  S.subirExcel(sucs[2].entrada, 'llanuras.xlsx', [['Departamento', 'Producto', 'Codigo', 'Existencia'], ['Lácteos', 'Leche', '1', 5]]);
  S.contexto.tareaImportacion();
  assert.ok(filasDe('1_Sesiones').some((f) => f[1] === 'Llanuras'));
  S.estado.correos.length = 0;
  S.avanzarHoras(24);
  falla(S.api('sincronizar', { token: invInv.token, lineas: [] }), 'CADUCADO');
  assert.strictEqual(ok(S.api('conectar', { codigo: 'MERCA02' })).inventarios.length, 0, 'no muestra caducados');
  S.contexto.tareaNocturna();
  assert.strictEqual(filasDe('1_Sesiones').length, 0);
  assert.strictEqual(filasDe('2_Detalle').length, 0);
  const inc = [...S.estado.drive.values()].filter((e) => e.nombre.startsWith('INCOMPLETO - '));
  assert.strictEqual(inc.length, 2);
  const carpetaInc = S.estado.drive.get([...inc.find((e) => e.nombre.includes('Botanas')).padres][0]);
  assert.strictEqual(carpetaInc.nombre, 'Incompletos');
  assert.strictEqual([...carpetaInc.padres][0], sucs[0].pdf.id);
  assert.ok(inc[0].nombre.includes('Invitado Ana María López Pérez') || inc[1].nombre.includes('Invitado Ana María López Pérez'));
  const html = inc.find((e) => e.nombre.includes('Botanas')).blob.htmlOrigen;
  assert.ok(html.includes('INCOMPLETO / CADUCADO') && html.includes('6641234567') && html.includes('Sin contar'));
  fs.writeFileSync(path.join(__dirname, 'salida-reporte-incompleto.html'), html);
  assert.ok(S.estado.correos.some((c) => c.subject && c.subject.startsWith('[INCOMPLETO]')));
  assert.ok(!S.estado.correos.some((c) => c.subject && c.subject.includes('Problemas')), JSON.stringify(S.estado.correos.map((c) => c.body)));
});

paso('carpetas borradas se recrean y se actualiza 0_Config', () => {
  S.estado.drive.delete(sucs[1].entrada.id);
  sucs[2].pdf.setTrashed(true);
  S.estado.correos.length = 0;
  S.contexto.tareaNocturna();
  const nuevoId = S.hoja('0_Config').datos[2][8];
  assert.notStrictEqual(nuevoId, sucs[1].entrada.id);
  assert.strictEqual(S.estado.drive.get(nuevoId).nombre, 'Entrada_Arboledas');
  assert.strictEqual(sucs[2].pdf.isTrashed(), false, 'carpeta en papelera se restaura');
  assert.ok(S.estado.correos.some((c) => c.subject.includes('Se creó una carpeta nueva para Arboledas')));
});

paso('PDF viejos a la papelera (14 días completos, 7 incompletos); ajenos intactos', () => {
  const ajeno = new S.Archivo('mio.pdf', sucs[0].pdf, 'application/pdf', new S.Blob('x', 'application/pdf', 'mio.pdf'));
  S.avanzarHoras(24 * 7 + 1);
  S.contexto.tareaNocturna();
  const inc = [...S.estado.drive.values()].filter((e) => e.nombre && e.nombre.startsWith('INCOMPLETO - '));
  assert.ok(inc.every((e) => e.papelera), 'incompletos a los 7 días');
  assert.strictEqual(pdfCompleto.papelera, false, 'completo sigue a los 8 días');
  S.avanzarHoras(24 * 7);
  S.contexto.tareaNocturna();
  assert.strictEqual(pdfCompleto.papelera, true, 'completo a los 14 días');
  assert.strictEqual(ajeno.papelera, false);
});

paso('respaldos: se conservan solo los 7 más recientes', () => {
  for (let i = 0; i < 5; i++) { S.avanzarHoras(24); S.contexto.tareaNocturna(); }
  const vivos = [...S.estado.drive.values()].filter((e) => e.descripcion === 'GoInventory · RESPALDO' && !e.papelera);
  assert.strictEqual(vivos.length, 7);
});

console.log('\n' + pasos + ' pruebas del servidor correctas' + (process.exitCode ? ' (HAY FALLAS)' : ''));

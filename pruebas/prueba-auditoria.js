/**
 * Pruebas de la versión 2.1 en el servidor: verificación de códigos,
 * productos no listados, modo auditoría, hoja editable, matriz maestra
 * y reportes de la app.
 * Ejecutar: node pruebas/prueba-auditoria.js
 */
'use strict';
const assert = require('assert');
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
const { sucs } = S.preparar();
const C = S.contexto;
const filasDe = (n) => S.hoja(n).datos.slice(1).filter((f) => f && f.some((v) => v !== '' && v !== undefined));
const archivos = () => [...S.estado.drive.values()];
const carpetaDe = (e) => S.estado.drive.get([...e.padres][0]);
const linea = (it, extra) => Object.assign({
  idFila: it.idFila, conteoInicial: null, conteoFinal: null, sisFinal: null, veces: 0, nota: '',
  estado: 'PENDIENTE', hora: Date.now(), verificacion: '', codigoNuevo: '', marca: '', detalleMarca: ''
}, extra);
const entrar = (codigo, idSesion, empleado, pin) =>
  ok(S.api('entrar', { codigo, idSesion, modo: 'EMPLEADO', empleado, pin })).inventario;

console.log('Servidor GoInventory 2.1 (auditoría, códigos y reportes)');

paso('instalar crea 5_Reportes, columnas nuevas y carpetas de auditoría sin avisos por correo', () => {
  S.estado.correos.length = 0;
  C.instalar();
  assert.ok(S.hoja('5_Reportes'), 'falta 5_Reportes');
  assert.strictEqual(S.hoja('2_Detalle').datos[0][18], 'Detalle_Marca');
  assert.strictEqual(S.hoja('1_Sesiones').datos[0][13], 'URL_Hoja_Editable');
  const cfg = S.hoja('0_Config').datos;
  [1, 2, 3].forEach((f) => {
    const ent = S.estado.drive.get(cfg[f][11]);
    const rep = S.estado.drive.get(cfg[f][12]);
    assert.ok(ent.nombre.startsWith('Entrada_Auditoria_') && rep.nombre.startsWith('Reportes_Auditoria_'));
    assert.strictEqual(carpetaDe(ent).nombre, 'Auditoria');
  });
  assert.strictEqual(S.estado.correos.length, 0, 'carpetas nuevas por primera vez no mandan correo');
  sucs.forEach((s, i) => {
    s.audEntrada = S.estado.drive.get(cfg[i + 1][11]);
    s.audPdf = S.estado.drive.get(cfg[i + 1][12]);
  });
});

/* ------------------------------------------------------------------ */
/*  Inventario diario con verificación de códigos                       */
/* ------------------------------------------------------------------ */
let diario;
paso('diario: verificación, sin código, código de otro y no listado (va al PDF y a 5_Reportes)', () => {
  S.subirExcel(sucs[0].entrada, 'hoy.xlsx', [
    ['Departamento', 'Producto', 'Codigo', 'Existencia'],
    ['Refrescos', 'Coca Cola 600', '7501055300075', 30],
    ['Refrescos', 'Pepsi 600', '7501031311309', 10],
    ['Botanas', 'Ruffles', '75010001', 8]
  ]);
  const lista = ok(S.api('conectar', { codigo: 'MERCA02' })).inventarios;
  assert.ok(lista.every((i) => i.modo === 'DIARIO'));
  const idRef = lista.find((i) => i.tipo === 'Refrescos').idSesion;
  diario = entrar('MERCA02', idRef, 'Angel G', '3671');
  assert.strictEqual(diario.modo, 'DIARIO');
  assert.ok(diario.catalogo['75010001'] && diario.catalogo['75010001'].d === 'Botanas', 'catálogo de otros departamentos');
  assert.ok(!diario.catalogo['7501055300075'], 'no incluye los de su propio inventario');
  const [coca, pepsi] = diario.items;
  S.estado.correos.length = 0;
  ok(S.api('sincronizar', {
    token: diario.token,
    lineas: [
      linea(coca, { conteoInicial: 30, conteoFinal: 30, estado: 'OK', verificacion: 'ESCANEADO' }),
      linea(pepsi, { conteoInicial: 10, conteoFinal: 10, estado: 'OK', verificacion: 'SIN_CODIGO', marca: 'D', codigoNuevo: '999' })
    ],
    eventos: [
      { id: 'd1', ts: Date.now(), idFila: pepsi.idFila, tipo: 'CODIGO_DE_OTRO', anterior: '', nuevo: '75010001', detalle: 'Ruffles' },
      { id: 'd2', ts: Date.now() + 1, idFila: pepsi.idFila, tipo: 'NO_LISTADO', anterior: '', nuevo: '0000123', detalle: 'Pepsi Black 600' },
      { id: 'd3', ts: Date.now() + 2, idFila: pepsi.idFila, tipo: 'SIN_CODIGO' }
    ]
  }));
  const fPepsi = filasDe('2_Detalle').find((f) => f[0] === pepsi.idFila);
  assert.strictEqual(fPepsi[16], 'SIN_CODIGO');
  assert.strictEqual(fPepsi[17], '', 'en diario no se guardan marcas de auditoría');
  assert.strictEqual(fPepsi[15], '', 'en diario no se guarda código nuevo');
  const rep = filasDe('5_Reportes');
  assert.strictEqual(rep.length, 1);
  assert.strictEqual(rep[0][1], 'NO_LISTADO');
  assert.ok(rep[0][6].includes('Pepsi Black 600') && rep[0][6].includes('0000123'), rep[0][6]);
  assert.strictEqual(S.estado.correos.length, 1);
  assert.strictEqual(S.estado.correos[0].to, 'jefes@ejemplo.com', 'el reporte va solo al administrador');
  // Repetir no duplica el reporte
  ok(S.api('sincronizar', { token: diario.token, lineas: [], eventos: [{ id: 'd2', ts: Date.now(), idFila: pepsi.idFila, tipo: 'NO_LISTADO', nuevo: '0000123', detalle: 'Pepsi Black 600' }] }));
  assert.strictEqual(filasDe('5_Reportes').length, 1);
  assert.strictEqual(filasDe('3_Bitacora').find((b) => b[10] === 'd2')[8], '0000123', 'código con ceros en bitácora');
});

paso('diario: el PDF trae la sección de verificación de códigos y se borra al cerrar', () => {
  const r = ok(S.api('cerrar', { token: diario.token, lineas: [], eventos: [] }));
  const pdf = archivos().find((e) => e.nombre === r.nombrePdf);
  assert.strictEqual(carpetaDe(pdf).id, sucs[0].pdf.id, 'los diarios siguen en su carpeta de siempre');
  const html = pdf.blob.htmlOrigen;
  ['Verificación de códigos', 'Productos sin código de barras', 'Códigos que pertenecen a otro producto',
    'Productos no listados reportados', 'Pepsi Black 600', '0000123', 'indicó que Pepsi 600 no tiene código']
    .forEach((t) => assert.ok(html.includes(t), 'falta en PDF: ' + t));
  assert.ok(!html.includes('Productos no encontrados'), 'la sección de no encontrados es solo de auditoría');
  fs.writeFileSync(path.join(__dirname, 'salida-reporte-diario-21.html'), html);
  assert.ok(!filasDe('2_Detalle').some((f) => f[1] === diario.idSesion));
});

/* ------------------------------------------------------------------ */
/*  Auditoría                                                           */
/* ------------------------------------------------------------------ */
const EXCEL_AUD = [
  ['Departamento', 'Producto', 'Codigo', 'Existencia'],
  ['Refrescos', 'Coca Cola 600', '7501055300075', 30],
  ['Refrescos', 'Sprite 600', '7501055301', 0],
  ['Refrescos', 'Fanta 600', '7501055302', -3],
  ['Refrescos', 'Squirt 600', '7501055303', ''],
  ['Refrescos', 'Manzanita 600', '0007504', 4],
  ['Botanas', 'Ruffles', '75010001', 8],
  ['Botanas', 'Doritos', '75010002', 5]
];
let aud = {};
paso('auditoría: importa TODOS los productos (0, negativos y vacíos), modo AUDITORIA y vence en 48 h', () => {
  const xls = S.subirExcel(sucs[0].audEntrada, 'auditoria vistas.xlsx', EXCEL_AUD);
  const lista = ok(S.api('conectar', { codigo: 'MERCA02' })).inventarios.filter((i) => i.modo === 'AUDITORIA');
  assert.deepStrictEqual(lista.map((i) => i.tipo).sort(), ['Botanas', 'Refrescos']);
  assert.strictEqual(lista.find((i) => i.tipo === 'Refrescos').totalProductos, 5);
  assert.strictEqual(carpetaDe(xls).nombre, 'Procesados');
  aud = Object.fromEntries(lista.map((i) => [i.tipo, i.idSesion]));
  assert.ok(aud.Refrescos.startsWith('AUD-'));
  const ses = filasDe('1_Sesiones').find((f) => f[0] === aud.Refrescos);
  assert.strictEqual(ses[11], 'AUDITORIA');
  const horas = (new Date(ses[12]) - new Date(ses[5])) / 3600000;
  assert.strictEqual(horas, 48);
  const det = filasDe('2_Detalle').filter((f) => f[1] === aud.Refrescos);
  assert.deepStrictEqual(det.map((f) => f[4]), [30, -3, 4, 0, 0], 'existencias: ' + det.map((f) => f[2] + '=' + f[4]));
});

paso('auditoría: un segundo Excel con la auditoría abierta se aparta con aviso', () => {
  S.estado.correos.length = 0;
  const x = S.subirExcel(sucs[0].audEntrada, 'otra vez.xlsx', EXCEL_AUD);
  ok(S.api('conectar', { codigo: 'MERCA02' }));
  assert.strictEqual(carpetaDe(x).nombre, 'Con error');
  assert.ok(S.estado.correos.some((c) => c.subject.includes('AUDITORÍA') && c.body.includes('ya tiene una auditoría abierta')));
  assert.strictEqual(filasDe('1_Sesiones').filter((f) => f[11] === 'AUDITORIA').length, 2);
});

let invAud;
paso('auditoría: entrar da 48 h y catálogo; sincroniza [C], [N], causas y no duplica', () => {
  invAud = entrar('MERCA02', aud.Refrescos, 'Angel G', '3671');
  assert.strictEqual(invAud.modo, 'AUDITORIA');
  assert.ok(invAud.venceEnMs > 47.9 * 3600000 && invAud.venceEnMs <= 48 * 3600000, String(invAud.venceEnMs));
  assert.ok(invAud.catalogo['75010002'], 'trae los códigos de Botanas');
  const it = Object.fromEntries(invAud.items.map((x) => [x.producto, x]));
  const idN = invAud.idSesion + '-Nabc123';
  const lineas = [
    linea(it['Coca Cola 600'], { conteoInicial: 30, conteoFinal: 30, estado: 'OK', verificacion: 'ESCANEADO' }),
    linea(it['Manzanita 600'], { conteoInicial: 4, conteoFinal: 4, estado: 'OK', verificacion: 'CORREGIDO', codigoNuevo: '0007509' }),
    linea(it['Sprite 600'], { marca: 'D' }),
    linea(it['Fanta 600'], { marca: 'SIN_EXISTENCIA' }),
    linea(it['Squirt 600'], { marca: 'OTRO_NOMBRE', detalleMarca: 'Squirt Toronja 600' }),
    { idFila: idN, nuevo: { producto: 'Squirt Toronja 600', codigo: '0007777' }, conteoInicial: 6, conteoFinal: 6,
      sisFinal: null, veces: 0, nota: '', estado: 'OK', hora: Date.now(), verificacion: 'ESCANEADO', marca: 'N' },
    { idFila: 'OTRA-SESION-N1', nuevo: { producto: 'Intruso', codigo: '1' }, conteoFinal: 1, estado: 'OK', marca: 'N' }
  ];
  const eventos = [
    { id: 'a1', ts: Date.now(), idFila: it['Manzanita 600'].idFila, tipo: 'CODIGO_CORREGIDO', anterior: '0007504', nuevo: '0007509' },
    { id: 'a2', ts: Date.now() + 1, idFila: idN, tipo: 'PRODUCTO_NUEVO', nuevo: '0007777' },
    { id: 'a3', ts: Date.now() + 2, idFila: it['Squirt 600'].idFila, tipo: 'NO_ENCONTRADO', nuevo: 'OTRO_NOMBRE', detalle: 'Squirt Toronja 600' },
    { id: 'a4', ts: Date.now() + 3, idFila: it['Coca Cola 600'].idFila, tipo: 'CODIGO_DE_OTRO', nuevo: '75010002', detalle: 'Doritos' }
  ];
  const r = ok(S.api('sincronizar', { token: invAud.token, lineas, eventos }));
  assert.deepStrictEqual(r, { lineas: 6, eventos: 4 });
  ok(S.api('sincronizar', { token: invAud.token, lineas, eventos }));
  const det = filasDe('2_Detalle').filter((f) => f[1] === aud.Refrescos);
  assert.strictEqual(det.length, 6, 'el producto [N] se crea una sola vez y el intruso se ignora');
  const n = det.find((f) => f[0] === idN);
  assert.deepStrictEqual([n[2], n[3], n[4], n[6], n[17]], ['Squirt Toronja 600', '0007777', 0, 6, 'N']);
  const man = det.find((f) => f[2] === 'Manzanita 600');
  assert.deepStrictEqual([man[15], man[16]], ['0007509', 'CORREGIDO']);
  assert.strictEqual(det.find((f) => f[2] === 'Squirt 600')[18], 'Squirt Toronja 600');
  // Un producto del catálogo no puede volverse [N] ni un [N] dejar de serlo
  ok(S.api('sincronizar', { token: invAud.token, lineas: [linea(it['Coca Cola 600'], { conteoFinal: 30, estado: 'OK', verificacion: 'ESCANEADO', marca: 'N' }),
    { idFila: idN, conteoFinal: 6, estado: 'OK', verificacion: 'ESCANEADO', marca: 'D' }], eventos: [] }));
  const det2 = filasDe('2_Detalle').filter((f) => f[1] === aud.Refrescos);
  assert.strictEqual(det2.find((f) => f[2] === 'Coca Cola 600')[17], '');
  assert.strictEqual(det2.find((f) => f[0] === idN)[17], 'N');
  // Al volver a entrar (otro teléfono) se recupera todo
  const otra = entrar('MERCA02', aud.Refrescos, 'Angel G', '3671');
  const nOtra = otra.items.find((x) => x.idFila === idN);
  assert.ok(nOtra && nOtra.nuevo && nOtra.marca === 'N' && nOtra.conteoFinal === 6);
  assert.strictEqual(otra.items.find((x) => x.producto === 'Manzanita 600').codigoNuevo, '0007509');
});

paso('auditoría: al día siguiente sigue abierta (los diarios caducan a medianoche)', () => {
  S.subirExcel(sucs[0].entrada, 'diario2.xlsx', [['Departamento', 'Producto', 'Codigo', 'Existencia'], ['Lácteos', 'Leche', '1', 5]]);
  ok(S.api('conectar', { codigo: 'MERCA02' }));
  S.avanzarHoras(25);
  C.tareaNocturna();
  const lista = ok(S.api('conectar', { codigo: 'MERCA02' })).inventarios;
  assert.deepStrictEqual(lista.map((i) => i.tipo).sort(), ['Botanas', 'Refrescos']);
  assert.ok(lista.every((i) => i.modo === 'AUDITORIA'));
  ok(S.api('sincronizar', { token: invAud.token, lineas: [], eventos: [] }));
  assert.ok(!filasDe('1_Sesiones').some((f) => f[2] === 'Lácteos'), 'el diario sí se cerró como incompleto');
});

let pdfAud;
paso('auditoría: cerrar crea PDF, hoja editable y .xlsx en la carpeta de auditoría; NO borra filas', () => {
  S.estado.correos.length = 0;
  const r = ok(S.api('cerrar', { token: invAud.token, lineas: [], eventos: [] }));
  assert.ok(r.nombrePdf.startsWith('AUDITORIA - Refrescos - Angel G'), r.nombrePdf);
  pdfAud = archivos().find((e) => e.nombre === r.nombrePdf);
  assert.strictEqual(carpetaDe(pdfAud).id, sucs[0].audPdf.id);
  const ses = filasDe('1_Sesiones').find((f) => f[0] === aud.Refrescos);
  assert.strictEqual(ses[7], 'CERRADO');
  assert.ok(String(ses[13]).includes('docs.google.com/spreadsheets'), 'URL de la hoja editable');
  assert.strictEqual(filasDe('2_Detalle').filter((f) => f[1] === aud.Refrescos).length, 6, 'las filas se conservan');
  const hojaArch = archivos().find((e) => e.libro && e.descripcion.includes(aud.Refrescos));
  assert.strictEqual(carpetaDe(hojaArch).id, sucs[0].audPdf.id);
  const datos = hojaArch.libro.getSheetByName('Resultado');
  assert.strictEqual(datos.datos.length, 7, 'encabezado + 5 productos + 1 no listado');
  assert.strictEqual(JSON.stringify(datos.validaciones[0].regla.lista), JSON.stringify(['D', 'SIN_EXISTENCIA', 'OTRO_NOMBRE', 'N', 'N_ANULADO']));
  assert.ok(hojaArch.libro.getSheetByName('Leeme'));
  assert.strictEqual(datos.datos.find((f) => f[1] === 'Manzanita 600')[2], '0007504', 'códigos como texto');
  const correo = S.estado.correos.find((c) => c.subject && c.subject.startsWith('Auditoría: '));
  assert.ok(correo, 'correo de auditoría');
  assert.strictEqual(correo.attachments.length, 2);
  assert.ok(correo.attachments[1].getName().endsWith('.xlsx'));
  assert.ok(correo.body.includes('HOJA PARA CORREGIR') && correo.body.includes(ses[13]));
  const html = pdfAud.blob.htmlOrigen;
  ['Reporte de AUDITORÍA', 'Códigos corregidos [C]', '0007509', 'Productos no listados agregados [N]', 'Squirt Toronja 600',
    'Productos no encontrados', 'descontinuado [D]', 'no hay existencia en este momento', 'está en la tienda con otro nombre',
    'Doritos', 'agregó el producto no listado']
    .forEach((t) => assert.ok(html.includes(t), 'falta en PDF: ' + t));
  fs.writeFileSync(path.join(__dirname, 'salida-reporte-auditoria.html'), html);
  C.tareaNocturna();
  assert.strictEqual(filasDe('2_Detalle').filter((f) => f[1] === aud.Refrescos).length, 6, 'la limpieza nocturna no toca auditoría');
});

paso('auditoría: si falla el .xlsx, cierra igual y avisa en el correo', () => {
  const b = entrar('MERCA02', aud.Botanas, 'Fidel S', '1532');
  S.estado.fallarFetch = true;
  S.estado.correos.length = 0;
  ok(S.api('cerrar', { token: b.token, lineas: b.items.map((x) => linea(x, { conteoInicial: 8, conteoFinal: 8, estado: x.existencia === 8 ? 'OK' : 'DIFERENCIA', verificacion: 'ESCANEADO' })), eventos: [] }));
  S.estado.fallarFetch = false;
  const correo = S.estado.correos.find((c) => c.subject && c.subject.startsWith('Auditoría: '));
  assert.strictEqual(correo.attachments.length, 1);
  assert.ok(correo.body.includes('No se pudo generar la copia .xlsx'));
});

paso('matriz maestra: junta sucursales, lee correcciones de la hoja editable y arma Para_POS', () => {
  // Segunda sucursal (Arboledas) con su auditoría
  S.subirExcel(sucs[1].audEntrada, 'aud arb.xlsx', [
    ['Departamento', 'Producto', 'Codigo', 'Existencia'],
    ['Refrescos', 'Coca Cola 600', '7501055300075', 12],
    ['Refrescos', 'Sprite 600', '7501055301', 2],
    ['Refrescos', 'Coca Cola 600 ml', '7501099999999', 1]
  ]);
  const l = ok(S.api('conectar', { codigo: 'MERCA01' })).inventarios.filter((i) => i.modo === 'AUDITORIA');
  const a = entrar('MERCA01', l[0].idSesion, 'Fidel S', '1532');
  const it = Object.fromEntries(a.items.map((x) => [x.producto, x]));
  ok(S.api('cerrar', { token: a.token, lineas: [
    linea(it['Coca Cola 600'], { conteoInicial: 10, conteoFinal: 10, estado: 'DIFERENCIA', verificacion: 'ESCANEADO', sisFinal: 12 }),
    linea(it['Sprite 600'], { marca: 'D' }),
    linea(it['Coca Cola 600 ml'], { conteoInicial: 1, conteoFinal: 1, estado: 'OK', verificacion: 'CORREGIDO', codigoNuevo: '7501055300075' })
  ], eventos: [] }));

  // Un jefe corrige en la hoja editable de Vistas: Fanta sí tenía 2 piezas
  const hojaVis = archivos().find((e) => e.libro && e.descripcion.includes(aud.Refrescos)).libro.getSheetByName('Resultado');
  const filaFanta = hojaVis.datos.find((f) => f[1] === 'Fanta 600');
  filaFanta[6] = 2;
  filaFanta[9] = '';

  const r = C.generarMatrizAuditoria_();
  assert.ok(r.resumen.includes('Vistas') && r.resumen.includes('Arboledas'), r.resumen);
  const matriz = archivos().find((e) => e.libro && e.descripcion === 'GoInventory · MATRIZ AUDITORIA');
  assert.strictEqual(carpetaDe(matriz).nombre, 'Auditoria');
  const L = matriz.libro;
  const enc = L.getSheetByName('Matriz').datos[0];
  const filas = L.getSheetByName('Matriz').datos.slice(1);
  const col = (n) => enc.indexOf(n);
  const fila = (p) => filas.find((f) => f[1] === p);
  assert.ok(col('Contado_Vistas') > 0 && col('Contado_Arboledas') > 0, enc.join(','));
  assert.strictEqual(fila('Fanta 600')[col('Contado_Vistas')], 2, 'lee la corrección del jefe');
  assert.strictEqual(fila('Coca Cola 600')[col('Total_Contado')], 40);
  assert.strictEqual(fila('Coca Cola 600')[col('Diferencia')], -2);
  assert.ok(fila('Sprite 600')[col('Accion_Sugerida')].includes('Dar de baja'), fila('Sprite 600').join('|'));
  assert.ok(fila('Manzanita 600')[col('Accion_Sugerida')].includes('Actualizar código'));
  assert.strictEqual(fila('Manzanita 600')[col('Codigo_Corregido')], '0007509');
  assert.strictEqual(fila('Ruffles')[col('Marca_Arboledas')], 'NO VINO EN SU EXCEL');
  assert.deepStrictEqual(L.getSheetByName('No_Listados').datos.slice(1).map((f) => f[2]), ['Squirt Toronja 600']);
  assert.deepStrictEqual(L.getSheetByName('Bajas_D').datos.slice(1).map((f) => f[1]), ['Sprite 600']);
  const pos = L.getSheetByName('Para_POS').datos;
  assert.ok(!pos.some((f) => f[1] === 'Sprite 600'), 'las bajas no van a Para_POS');
  assert.strictEqual(pos.find((f) => f[1] === 'Manzanita 600')[0], '0007509', 'Para_POS usa el código corregido');
  const dup = L.getSheetByName('Posibles_Duplicados').datos.slice(1);
  assert.ok(dup.some((d) => d[0] === 'Mismo código en varios productos' && d[1].includes('Coca Cola 600 ml')), JSON.stringify(dup));
  assert.ok(dup.some((d) => d[0].startsWith('Código escaneado de otro producto')));
});

paso('limpiar auditoría: no deja si hay abiertas; con todo cerrado borra solo las filas de auditoría', () => {
  S.subirExcel(sucs[2].audEntrada, 'aud llan.xlsx', [['Departamento', 'Producto', 'Codigo', 'Existencia'], ['Lácteos', 'Leche', '1', 5]]);
  C.tareaImportacion();
  assert.throws(() => C.limpiarAuditoria_(), /sin cerrar/);
  // Vence a las 48 h: la tarea nocturna lo cierra como INCOMPLETO en la carpeta de auditoría
  S.avanzarHoras(49);
  S.estado.correos.length = 0;
  C.tareaNocturna();
  const inc = archivos().find((e) => e.nombre && e.nombre.startsWith('INCOMPLETO - AUDITORIA - Lácteos'));
  assert.ok(inc, 'PDF incompleto de auditoría');
  assert.strictEqual(carpetaDe(inc).nombre, 'Incompletos');
  assert.strictEqual(carpetaDe(carpetaDe(inc)).id, sucs[2].audPdf.id);
  assert.ok(inc.blob.htmlOrigen.includes('48 horas'));
  const n = C.limpiarAuditoria_();
  assert.strictEqual(n, 4);
  assert.strictEqual(filasDe('1_Sesiones').filter((f) => f[11] === 'AUDITORIA').length, 0);
  assert.strictEqual(filasDe('2_Detalle').length, 0);
  assert.ok(pdfAud && !pdfAud.papelera, 'los PDF de auditoría se quedan');
});

/* ------------------------------------------------------------------ */
/*  Reportes desde la app                                               */
/* ------------------------------------------------------------------ */
paso('reportar: valida sucursal y mensaje, guarda captura en Drive y no duplica', () => {
  falla(S.api('reportar', { codigo: 'NADA', id: 'r1', tipo: 'PROBLEMA', mensaje: 'x' }), 'CODIGO_INVALIDO');
  falla(S.api('reportar', { codigo: 'MERCA02', id: 'r1', tipo: 'PROBLEMA', mensaje: '' }), 'DATOS');
  S.estado.correos.length = 0;
  const png = 'data:image/png;base64,' + Buffer.from('imagen-de-prueba').toString('base64');
  const r = ok(S.api('reportar', { codigo: 'MERCA02', id: 'r1', tipo: 'PROBLEMA', mensaje: 'La cámara tarda', persona: 'Angel G',
    pantalla: 'pantallaConteo', captura: png, tecnico: { navegador: 'Chrome' }, version: '2.1.0' }));
  assert.strictEqual(r.guardado, true);
  assert.strictEqual(ok(S.api('reportar', { codigo: 'MERCA02', id: 'r1', tipo: 'PROBLEMA', mensaje: 'La cámara tarda' })).repetido, true);
  const rep = filasDe('5_Reportes').filter((f) => f[10] === 'r1');
  assert.strictEqual(rep.length, 1);
  const captura = archivos().find((e) => e.descripcion === 'GoInventory · CAPTURA');
  assert.ok(captura && rep[0][8] === captura.getUrl());
  assert.strictEqual(carpetaDe(captura).nombre, 'Capturas');
  assert.strictEqual(carpetaDe(carpetaDe(captura)).nombre, 'Reportes_App');
  assert.strictEqual(S.estado.correos.length, 1);
  assert.strictEqual(S.estado.correos[0].to, 'jefes@ejemplo.com');
  assert.ok(S.estado.correos[0].body.includes('La cámara tarda') && S.estado.correos[0].body.includes(captura.getUrl()));
  // Captura inválida no rompe el reporte
  ok(S.api('reportar', { codigo: 'MERCA02', id: 'r2', tipo: 'MEJORA', mensaje: 'Botón más grande', captura: 'data:text/html;base64,AAAA' }));
  assert.strictEqual(filasDe('5_Reportes').find((f) => f[10] === 'r2')[8], '(captura no válida)');
  // Tipo NO_LISTADO no se acepta desde fuera (solo lo genera el conteo)
  ok(S.api('reportar', { codigo: 'MERCA02', id: 'r3', tipo: 'NO_LISTADO', mensaje: 'x' }));
  assert.strictEqual(filasDe('5_Reportes').find((f) => f[10] === 'r3')[1], 'COMENTARIO');
});

paso('reportar ERROR: se guardan todos pero el mismo error solo se avisa una vez por hora', () => {
  S.estado.correos.length = 0;
  ['e1', 'e2', 'e3'].forEach((id) => ok(S.api('reportar', { codigo: 'MERCA01', id, tipo: 'ERROR', mensaje: 'TypeError: x is undefined' })));
  ok(S.api('reportar', { codigo: 'MERCA01', id: 'e4', tipo: 'ERROR', mensaje: 'Otro error distinto' }));
  assert.strictEqual(filasDe('5_Reportes').filter((f) => f[1] === 'ERROR').length, 4);
  assert.strictEqual(S.estado.correos.length, 2);
});

paso('capturas de más de 30 días van a la papelera', () => {
  const captura = archivos().find((e) => e.descripcion === 'GoInventory · CAPTURA');
  S.avanzarHoras(24 * 31);
  C.tareaNocturna();
  assert.strictEqual(captura.papelera, true);
});

console.log('\n' + pasos + ' pruebas de auditoría, códigos y reportes correctas' + (process.exitCode ? ' (HAY FALLAS)' : ''));

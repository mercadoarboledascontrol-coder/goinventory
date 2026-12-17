/**
 * Servidor local para probar la app completa en un navegador:
 *  - http://localhost:8090  → la app (carpeta pwa/)
 *  - http://localhost:8091  → el servidor Apps Script simulado
 *      POST /api      → doPost
 *      POST /control  → acciones de prueba (subir Excel, adelantar reloj, ver hojas)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { crearSimulador } = require('./simulador');

const S = crearSimulador();
const { sucs } = S.preparar();
S.contexto.instalar();

const PWA = path.join(__dirname, '..', 'pwa');
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

http.createServer((req, res) => {
  let ruta = decodeURIComponent(req.url.split('?')[0]);
  if (ruta === '/') ruta = '/index.html';
  const archivo = path.join(PWA, ruta);
  if (!archivo.startsWith(PWA) || !fs.existsSync(archivo)) { res.writeHead(404); return res.end(); }
  let cuerpo = fs.readFileSync(archivo);
  if (ruta === '/js/config.js') cuerpo = cuerpo.toString().replace('PEGA_AQUI_LA_URL_DE_APPS_SCRIPT', 'http://localhost:8091/api');
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream' });
  res.end(cuerpo);
}).listen(8090);

const filasDe = (n) => S.hoja(n).datos.slice(1).filter((f) => f && f.some((v) => v !== '' && v !== undefined));

http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let datos = '';
  req.on('data', (c) => { datos += c; });
  req.on('end', () => {
    let salida;
    if (req.url === '/api') {
      if (S.estado.apiCaida) { req.socket.destroy(); return; }
      salida = S.contexto.doPost({ postData: { contents: datos } }).getContent();
    } else if (req.url === '/control') {
      const p = JSON.parse(datos || '{}');
      if (p.accion === 'subir') {
        const carpeta = p.auditoria ? S.estado.drive.get(S.hoja('0_Config').datos[p.sucursal + 1][11]) : sucs[p.sucursal].entrada;
        S.subirExcel(carpeta, p.nombre, p.filas);
      }
      if (p.accion === 'horas') S.avanzarHoras(p.horas);
      if (p.accion === 'nocturna') S.contexto.tareaNocturna();
      if (p.accion === 'caida') S.estado.apiCaida = p.valor;
      salida = JSON.stringify({
        sesiones: filasDe('1_Sesiones'), detalle: filasDe('2_Detalle'), bitacora: filasDe('3_Bitacora'),
        reportes: filasDe('5_Reportes'),
        capturas: [...S.estado.drive.values()].filter((e) => e.descripcion === 'GoInventory · CAPTURA').map((e) => e.nombre),
        hojasEditables: [...S.estado.drive.values()].filter((e) => e.libro && String(e.descripcion).includes('AUDITORIA')).length,
        correos: S.estado.correos.map((c) => ({ to: c.to, subject: c.subject, adjuntos: (c.attachments || []).length })),
        pdfs: [...S.estado.drive.values()].filter((e) => e.mime === 'application/pdf').map((e) => ({ nombre: e.nombre, html: e.blob.htmlOrigen }))
      }, (k, v) => (v instanceof Date ? v.toISOString() : v));
    }
    res.writeHead(200, cors);
    res.end(salida || '{}');
  });
}).listen(8091);

console.log('Listo: app en http://localhost:8090, API en http://localhost:8091');

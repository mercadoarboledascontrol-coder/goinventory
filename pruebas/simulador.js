/**
 * Simulador mínimo de Google Apps Script para probar el servidor en Node.
 * Emula SpreadsheetApp, DriveApp, Drive (avanzado), Utilities, MailApp, etc.
 * con datos en memoria y un reloj que se puede adelantar.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ZONA = 'America/Tijuana';

function crearSimulador() {
  const estado = { desfaseMs: 0, correos: [], triggers: [], logs: [], libros: new Map(), drive: new Map(), fetches: [] };
  let contador = 0;
  const nuevoId = (p) => p + '_' + (++contador).toString(36) + crypto.randomBytes(3).toString('hex');

  // ---------- Reloj controlable ----------
  const DateReal = Date;
  class FakeDate extends DateReal {
    constructor(...a) {
      if (a.length === 0) super(DateReal.now() + estado.desfaseMs);
      else super(...a);
    }
    static now() { return DateReal.now() + estado.desfaseMs; }
  }

  // ---------- Hojas ----------
  const vacio = (v) => v === '' || v === null || v === undefined;
  class Rango {
    constructor(hoja, f, c, nf, nc) { Object.assign(this, { hoja, f, c, nf, nc }); }
    getValues() {
      const out = [];
      for (let i = 0; i < this.nf; i++) {
        const fila = this.hoja.datos[this.f - 1 + i] || [];
        const r = [];
        for (let j = 0; j < this.nc; j++) {
          const v = fila[this.c - 1 + j];
          r.push(vacio(v) ? '' : v);
        }
        out.push(r);
      }
      return out;
    }
    setValues(v) {
      if (v.length !== this.nf || v[0].length !== this.nc) throw new Error('Tamaño de setValues no coincide: ' + v.length + 'x' + v[0].length + ' vs ' + this.nf + 'x' + this.nc);
      for (let i = 0; i < this.nf; i++) {
        const fi = this.f - 1 + i;
        this.hoja.datos[fi] = this.hoja.datos[fi] || [];
        for (let j = 0; j < this.nc; j++) {
          let val = v[i][j];
          // Emula formato texto: si la columna es '@', se guarda como texto
          if (this.hoja.texto.has(this.c + j) && !vacio(val)) val = String(val);
          // Emula a Sheets convirtiendo números escritos como texto (sin formato '@')
          else if (typeof val === 'string' && /^-?\d+(\.\d+)?$/.test(val)) val = Number(val);
          this.hoja.datos[fi][this.c - 1 + j] = val instanceof Date ? new DateReal(val.getTime()) : val;
        }
      }
      return this;
    }
    setValue(v) { return this.setValues([[v]]); }
    setNumberFormat(f) {
      if (f === '@') for (let j = 0; j < this.nc; j++) this.hoja.texto.add(this.c + j);
      return this;
    }
    setFontWeight() { return this; }
    setDataValidation(r) { this.hoja.validaciones.push({ fila: this.f, col: this.c, nf: this.nf, regla: r }); return this; }
    clearContent() {
      for (let i = 0; i < this.nf; i++) {
        const fila = this.hoja.datos[this.f - 1 + i];
        if (fila) for (let j = 0; j < this.nc; j++) fila[this.c - 1 + j] = '';
      }
      return this;
    }
    offset(df, dc, nf, nc) { return new Rango(this.hoja, this.f + df, this.c + dc, nf || this.nf, nc || this.nc); }
  }
  class Hoja {
    constructor(nombre, datos) { this.nombre = nombre; this.datos = datos || []; this.texto = new Set(); this.validaciones = []; this.ocultas = []; }
    getName() { return this.nombre; }
    setName(n) { this.nombre = n; return this; }
    hideColumns(c) { this.ocultas.push(c); return this; }
    getLastRow() {
      for (let i = this.datos.length - 1; i >= 0; i--) if ((this.datos[i] || []).some((v) => !vacio(v))) return i + 1;
      return 0;
    }
    getLastColumn() { return Math.max(0, ...this.datos.map((f) => (f || []).length)); }
    getRange(a, b, c, d) {
      if (typeof a === 'string') {
        const col = a.charCodeAt(0) - 64;
        return new Rango(this, 1, col, 1, 1);
      }
      return new Rango(this, a, b, c || 1, d || 1);
    }
    getDataRange() { return new Rango(this, 1, 1, this.getLastRow(), this.getLastColumn()); }
    setFrozenRows() { return this; }
    appendRow(r) { this.datos[this.getLastRow()] = r.slice(); }
  }
  class Libro {
    constructor(nombre) { this.id = nuevoId('libro'); this.nombre = nombre; this.hojas = []; estado.libros.set(this.id, this); }
    getId() { return this.id; }
    getName() { return this.nombre; }
    getSheetByName(n) { return this.hojas.find((h) => h.nombre === n) || null; }
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
    getSheets() { return this.hojas; }
    insertSheet(n) { const h = new Hoja(n); this.hojas.push(h); return h; }
  }

  // ---------- Drive ----------
  class Iterador {
    constructor(arr) { this.arr = arr; this.i = 0; }
    hasNext() { return this.i < this.arr.length; }
    next() { return this.arr[this.i++]; }
  }
  class Elemento {
    constructor(tipo, nombre, padre) {
      Object.assign(this, { tipo, nombre, id: nuevoId(tipo), padres: new Set(padre ? [padre.id] : []),
        papelera: false, descripcion: '', creado: new FakeDate(), editores: [] });
      estado.drive.set(this.id, this);
    }
    getId() { return this.id; }
    getName() { return this.nombre; }
    setName(n) { this.nombre = n; return this; }
    getUrl() { return 'https://drive.google.com/' + this.tipo + '/' + this.id; }
    isTrashed() { return this.papelera; }
    setTrashed(v) { this.papelera = v; return this; }
    setDescription(d) { this.descripcion = d; return this; }
    getDescription() { return this.descripcion; }
    getDateCreated() { return this.creado; }
    getParents() { return new Iterador([...this.padres].map((id) => estado.drive.get(id)).filter(Boolean)); }
    addEditor(c) { this.editores.push(c); return this; }
  }
  class Carpeta extends Elemento {
    constructor(nombre, padre) { super('folder', nombre, padre); }
    hijos() { return [...estado.drive.values()].filter((e) => e.padres.has(this.id) && !e.papelera); }
    getFiles() { return new Iterador(this.hijos().filter((e) => e.tipo === 'file')); }
    getFoldersByName(n) { return new Iterador(this.hijos().filter((e) => e.tipo === 'folder' && e.nombre === n)); }
    createFolder(n) { return new Carpeta(n, this); }
    createFile(blob) { const a = new Archivo(blob.getName(), this, blob.getContentType(), blob); return a; }
  }
  class Archivo extends Elemento {
    constructor(nombre, padre, mime, blob) { super('file', nombre, padre); this.mime = mime; this.blob = blob; }
    getMimeType() { return this.mime; }
    getBlob() { return this.blob; }
    getSize() { return this.blob ? this.blob.datos.length : 0; }
    moveTo(c) { this.padres = new Set([c.id]); return this; }
    makeCopy(nombre, carpeta) { const a = new Archivo(nombre, carpeta, this.mime, this.blob); return a; }
  }
  class Blob {
    constructor(datos, tipo, nombre) { this.datos = datos; this.tipo = tipo; this.nombre = nombre; }
    getName() { return this.nombre; }
    setName(n) { this.nombre = n; return this; }
    getContentType() { return this.tipo; }
    getDataAsString() { return typeof this.datos === 'string' ? this.datos : Buffer.from(this.datos.map((b) => b & 0xff)).toString('utf8'); }
    getAs(tipo) { const b = new Blob(this.datos, tipo, this.nombre); b.htmlOrigen = this.datos; return b; }
  }

  const raiz = new Carpeta('Mi unidad', null);

  // ---------- Bytes estilo Java ----------
  const firmados = (buf) => Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
  const aBuffer = (x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x.map((b) => b & 0xff)));

  function formatDate(d, zona, patron) {
    const p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach((x) => { p[x.type] = x.value; });
    return patron.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day)
      .replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
  }

  const MimeType = {
    MICROSOFT_EXCEL: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    MICROSOFT_EXCEL_LEGACY: 'application/vnd.ms-excel',
    GOOGLE_SHEETS: 'application/vnd.google-apps.spreadsheet',
    PDF: 'application/pdf'
  };

  let libroActivo = null;
  const cache = new Map();
  const props = new Map();

  const contexto = {
    console: { log: (...a) => estado.logs.push(a.join(' ')), error: (...a) => estado.logs.push('ERROR ' + a.join(' ')) },
    Date: FakeDate,
    Math, JSON, Object, Array, String, Number, Boolean, Set, Map, Error, RegExp, parseFloat, parseInt, isNaN, Promise,
    MimeType,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => libroActivo,
      openById: (id) => { const l = estado.libros.get(id); if (!l) throw new Error('No existe libro ' + id); return l; },
      getUi: () => { throw new Error('Sin interfaz'); },
      flush: () => {},
      create: (nombre) => {
        const l = new Libro(nombre);
        l.hojas.push(new Hoja('Hoja 1'));
        const a = new Archivo(nombre, raiz, MimeType.GOOGLE_SHEETS, new Blob('x', MimeType.GOOGLE_SHEETS, nombre));
        estado.drive.delete(a.id);
        a.id = l.id;
        a.libro = l;
        estado.drive.set(l.id, a);
        return l;
      },
      newDataValidation: () => {
        const r = { lista: null };
        const c = { requireValueInList: (l) => { r.lista = l; return c; }, setAllowInvalid: () => c, build: () => r };
        return c;
      }
    },
    UrlFetchApp: {
      fetch: (url, op) => {
        if (estado.fallarFetch) throw new Error('Sin permiso de conexión externa');
        estado.fetches.push({ url, op });
        return { getResponseCode: () => 200, getBlob: () => new Blob('xlsx-bytes', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'export.xlsx') };
      }
    },
    DriveApp: {
      getFolderById: (id) => { const e = estado.drive.get(id); if (!e || e.tipo !== 'folder') throw new Error('No se encontró la carpeta ' + id); return e; },
      getFileById: (id) => { const e = estado.drive.get(id); if (!e || e.tipo !== 'file') throw new Error('No se encontró el archivo ' + id); return e; },
      getRootFolder: () => raiz
    },
    Drive: {
      Files: {
        create: (recurso, blob) => {
          if (!blob.filas) throw new Error('Archivo dañado: no se pudo convertir');
          const l = new Libro(recurso.name);
          l.hojas.push(new Hoja('Hoja1', blob.filas.map((f) => f.slice())));
          return { id: l.id };
        },
        remove: (id) => { estado.libros.delete(id); }
      }
    },
    Utilities: {
      formatDate,
      getUuid: () => crypto.randomUUID(),
      newBlob: (datos, tipo, nombre) => new Blob(datos, tipo, nombre),
      computeDigest: (alg, texto) => firmados(crypto.createHash('sha256').update(aBuffer(texto)).digest()),
      computeHmacSha256Signature: (texto, clave) => firmados(crypto.createHmac('sha256', aBuffer(clave)).update(aBuffer(texto)).digest()),
      base64EncodeWebSafe: (x) => aBuffer(x).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64Decode: (s) => firmados(Buffer.from(s, 'base64')),
      base64DecodeWebSafe: (s) => firmados(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' }
    },
    Session: { getScriptTimeZone: () => ZONA, getEffectiveUser: () => ({ getEmail: () => 'jefes@ejemplo.com' }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (props.has(k) ? props.get(k) : null), setProperty: (k, v) => props.set(k, v) }) },
    MailApp: {
      sendEmail: (...a) => { if (estado.fallarCorreo) throw new Error('Cuota agotada'); estado.correos.push(a.length === 1 ? a[0] : { to: a[0], subject: a[1], body: a[2] }); },
      getRemainingDailyQuota: () => 100
    },
    ContentService: {
      createTextOutput: (s) => ({ contenido: s, setMimeType() { return this; }, getContent() { return this.contenido; } }),
      MimeType: { JSON: 'json' }
    },
    ScriptApp: {
      getOAuthToken: () => 'token-prueba',
      getProjectTriggers: () => estado.triggers.slice(),
      deleteTrigger: (t) => { estado.triggers = estado.triggers.filter((x) => x !== t); },
      newTrigger: (fn) => {
        const t = { fn, getHandlerFunction: () => fn };
        const cadena = { timeBased: () => cadena, everyMinutes: (n) => { t.cada = n; return cadena; },
          atHour: (h) => { t.hora = h; return cadena; }, everyDays: () => cadena, create: () => { estado.triggers.push(t); return t; } };
        return cadena;
      }
    }
  };
  vm.createContext(contexto);

  const dir = path.join(__dirname, '..', 'apps-script');
  const codigo = fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort()
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  vm.runInContext(codigo, contexto, { filename: 'apps-script.js' });

  return {
    estado, contexto, raiz, Carpeta, Archivo, Blob, Libro, Hoja, FakeDate,
    /** Crea una hoja maestra como la del usuario y carpetas de 3 sucursales. */
    preparar() {
      const app = raiz.createFolder('APP_M');
      const base = app.createFolder('00_Base_de_Datos');
      const pdfs = app.createFolder('02_Reportes_PDF');
      libroActivo = new Libro('Control_Inventarios_Maestro');
      new Archivo('Control_Inventarios_Maestro', base, MimeType.GOOGLE_SHEETS, new Blob('x', 'sheet', 'm')).id = libroActivo.id;
      estado.drive.set(libroActivo.id, [...estado.drive.values()].pop());
      const sucs = ['Vistas', 'Arboledas', 'Llanuras'].map((n, i) => ({
        nombre: n, codigo: 'MERCA0' + [2, 1, 3][i],
        entrada: app.createFolder('Entrada_' + n), pdf: pdfs.createFolder('Sucursal_' + n)
      }));
      const cfg = [['Empleado', 'PIN', 'Sucursal', 'Activo', 'Notas', '', 'Sucursal', 'Codigo_Acceso', 'ID_Carpeta_Entrada', 'ID_Carpeta_PDF', 'Correos_Jefes'],
        ['Angel G', '3671', 'Vistas', 'Si', '', '', sucs[0].nombre, sucs[0].codigo, sucs[0].entrada.id, 'https://drive.google.com/drive/folders/' + sucs[0].pdf.id, 'jefe1@ejemplo.com, jefe2@ejemplo.com'],
        ['Fidel S', '1532', 'Vistas, Arboledas', 'Si', '', '', sucs[1].nombre, sucs[1].codigo, sucs[1].entrada.id, sucs[1].pdf.id, 'jefe1@ejemplo.com'],
        ['Rosa M', '', 'Vistas', 'Si', '', '', sucs[2].nombre, sucs[2].codigo, sucs[2].entrada.id, sucs[2].pdf.id, ''],
        ['Pedro B', '1111', '', 'No']];
      libroActivo.hojas.push(new Hoja('0_Config', cfg));
      ['1_Sesiones', '2_Detalle', '3_Bitacora', '4_Multiplicadores'].forEach((n) => libroActivo.hojas.push(new Hoja(n, [['x']])));
      libroActivo.getSheetByName('4_Multiplicadores').datos.push(['7501055300075', 'Coca Cola 600', 'Caja', 24]);
      return { app, base, pdfs, sucs, libro: libroActivo };
    },
    /** Sube un "Excel" a una carpeta. */
    subirExcel(carpeta, nombre, filas) {
      const b = new Blob('excel', MimeType.MICROSOFT_EXCEL, nombre);
      if (filas) b.filas = filas;
      return new Archivo(nombre, carpeta, MimeType.MICROSOFT_EXCEL, b);
    },
    api(accion, datos) {
      return JSON.parse(contexto.doPost({ postData: { contents: JSON.stringify({ accion, datos }) } }).getContent());
    },
    hoja: (n) => libroActivo.getSheetByName(n),
    avanzarHoras(h) { estado.desfaseMs += h * 3600000; }
  };
}

module.exports = { crearSimulador };

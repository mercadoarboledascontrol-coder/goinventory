/**
 * ficha.js — Ficha del producto en la auditoría (versión 2.6).
 *
 * Marca + Tipo + Variante + Tamaño. Con eso se arma el nombre nuevo
 * ("Lala Yogur Bebible Fresa 600 ml") y el tipo define la categoría.
 * Las mismas reglas que el servidor (Fichas.gs → armarNombreFicha_).
 */
const Ficha = (() => {
  const NO_APLICA = 'No aplica';
  const OTRO = 'Otro / Revisar';
  const UNIDADES = ['ml', 'L', 'g', 'kg', 'pz'];

  // Cómo suele venir escrita la unidad en los nombres de BengalPOS.
  const SINONIMOS_UNIDAD = {
    ml: 'ml', mls: 'ml', cc: 'ml',
    l: 'L', lt: 'L', lts: 'L', litro: 'L', litros: 'L',
    g: 'g', gr: 'g', grs: 'g', gramos: 'g', gms: 'g',
    kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg',
    pz: 'pz', pza: 'pz', pzs: 'pz', pzas: 'pz', pieza: 'pz', piezas: 'pz'
  };
  const REGEX_TAMANO = /(\d+(?:[.,]\d+)?)\s*(mls?|cc|lts?|litros?|l|grs?|gramos|gms|g|kgs?|kilos?|pzas?|pzs?|piezas?|pz)(?![a-záéíóúñ])/i;

  const quitarAcentos = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const normal = (t) => quitarAcentos(t).toLowerCase().replace(/\s+/g, ' ').trim();

  function capitalizar(texto) {
    return String(texto || '').trim().replace(/\s+/g, ' ').split(' ').map((p) => p.split('-').map((s) => {
      if (!s) return s;
      if (s === s.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(s) && s.length <= 3) return s;
      return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
    }).join('-')).join(' ');
  }

  const util = (v) => !!v && v !== NO_APLICA && v !== OTRO;

  /** Nombre nuevo, igual que en el servidor. */
  function nombre(f) {
    if (!f) return '';
    const partes = [];
    if (util(f.marca)) {
      partes.push(f.marca);
      if (f.incluirTipo && util(f.tipo)) partes.push(f.tipo);
    } else if (util(f.tipo)) {
      partes.push(f.tipo);
    }
    if (util(f.variante)) partes.push(capitalizar(f.variante));
    if (util(f.tamano) && f.unidad) partes.push(f.tamano + ' ' + f.unidad);
    return partes.join(' ').replace(/\s+/g, ' ').trim();
  }

  function numeroTamano(v) {
    const n = Number(String(v === undefined || v === null ? '' : v).replace(',', '.'));
    if (!isFinite(n) || n <= 0) return '';
    return String(Math.round(n * 1000) / 1000);
  }

  /** Qué le falta a la ficha ('' si está completa). */
  function falta(f) {
    if (!f) return 'Llena la ficha del producto.';
    if (!f.marca) return 'Elige la marca (o "No aplica").';
    if (!f.tipo) return 'Elige el tipo de producto (o "No aplica").';
    if (!String(f.variante || '').trim()) return 'Escribe la variante (o toca "No aplica").';
    if (f.tamano !== NO_APLICA && (!numeroTamano(f.tamano) || !UNIDADES.includes(f.unidad))) {
      return 'Escribe el tamaño y su unidad (o elige "No aplica").';
    }
    return '';
  }

  /** Busca en el nombre la frase más larga de la lista (palabras completas). */
  function buscarEnNombre(nombreProd, lista) {
    const texto = ' ' + normal(nombreProd).replace(/[^a-z0-9ñ]+/g, ' ') + ' ';
    let mejor = null;
    lista.forEach((x) => {
      if (!util(x)) return;
      const n = normal(x).replace(/[^a-z0-9ñ]+/g, ' ').trim();
      if (!n) return;
      if (texto.includes(' ' + n + ' ') && (!mejor || n.length > normal(mejor).length)) mejor = x;
      // También en singular/plural sencillo: "Galletas" ↔ "Galleta".
      else if (!mejor && n.length > 3) {
        const alt = n.endsWith('s') ? n.slice(0, -1) : n + 's';
        if (texto.includes(' ' + alt + ' ')) mejor = x;
      }
    });
    return mejor;
  }

  /** Quita una frase (sin importar acentos ni mayúsculas) de un texto. */
  function quitarFrase(texto, frase) {
    return partirEnFrase(texto, frase).sin;
  }

  /** {antes, sin}: palabras antes de la frase y el texto sin la frase. */
  function partirEnFrase(texto, frase) {
    if (!frase) return { antes: '', sin: texto };
    const palabras = normal(frase).split(' ');
    const original = texto.split(/\s+/).filter(Boolean);
    const norm = original.map((p) => normal(p).replace(/[^a-z0-9ñ]+/g, ''));
    for (let i = 0; i + palabras.length <= norm.length; i++) {
      const ok = palabras.every((p, j) => {
        const w = norm[i + j];
        return w === p || w === p + 's' || w + 's' === p;
      });
      if (ok) return { antes: original.slice(0, i).join(' '), sin: original.slice(0, i).concat(original.slice(i + palabras.length)).join(' ') };
    }
    return { antes: '', sin: texto };
  }

  /**
   * Propuesta a partir del nombre actual: tamaño y unidad, marca y tipo si
   * están en las listas, y lo que sobra como variante. El trabajador revisa.
   */
  function prellenar(nombreProd, catalogo) {
    const f = { marca: '', tipo: '', variante: '', tamano: '', unidad: '', incluirTipo: false };
    let resto = String(nombreProd || '').replace(/\s+/g, ' ').trim();
    const m = resto.match(REGEX_TAMANO);
    if (m) {
      f.tamano = numeroTamano(m[1]);
      f.unidad = SINONIMOS_UNIDAD[m[2].toLowerCase()] || '';
      if (!f.tamano || !f.unidad) { f.tamano = ''; f.unidad = ''; }
      resto = (resto.slice(0, m.index) + ' ' + resto.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
    }
    const cat = catalogo || {};
    const marca = buscarEnNombre(resto, cat.marcas || []);
    if (marca) {
      f.marca = marca;
      resto = quitarFrase(resto, marca);
    }
    const tipo = buscarEnNombre(resto, (cat.tipos || []).map((t) => t.tipo));
    if (tipo) {
      f.tipo = tipo;
      const partes = partirEnFrase(resto, tipo);
      resto = partes.sin;
      // Sin marca conocida, lo que va antes del tipo suele ser la marca ("LALA Yogur…"):
      // no se pone en la variante y se sugiere como marca.
      if (!marca && partes.antes) {
        f.marcaSugerida = capitalizar(partes.antes);
        resto = quitarFrase(resto, partes.antes);
      }
      // Con marca, el tipo va en el nombre si estaba en el nombre original.
      f.incluirTipo = !!marca;
    }
    f.variante = capitalizar(resto.replace(/[^\wáéíóúñü.\-/ ]+/gi, ' ').replace(/\s+/g, ' ').trim());
    return f;
  }

  /**
   * Categoría {codigo, nombre} de un tipo. Si el inventario es de un departamento de control
   * diario (mostrador / alto robo), el producto se queda en esa categoría.
   */
  function categoriaDe(tipo, catalogo, departamento) {
    const cat = catalogo || {};
    const control = departamento && (cat.categorias || []).find((c) => c.diario && normal(c.nombre) === normal(departamento));
    if (control) return { codigo: control.codigo, nombre: control.nombre };
    let codigo = '';
    if (tipo === NO_APLICA) codigo = '12';
    else {
      const t = (cat.tipos || []).find((x) => normal(x.tipo) === normal(tipo));
      if (t) codigo = t.categoria;
    }
    const c = (cat.categorias || []).find((x) => x.codigo === codigo);
    return c ? { codigo: c.codigo, nombre: c.nombre } : null;
  }

  /** Agrega una marca nueva a la lista local (quien tiene permiso). Devuelve el nombre como quedó. */
  function agregarMarca(catalogo, texto) {
    const m = capitalizar(texto).slice(0, 60);
    if (!m) return '';
    const ya = catalogo.marcas.find((x) => normal(x) === normal(m));
    if (ya) return ya;
    catalogo.marcas.push(m);
    catalogo.marcas.sort((a, b) => a.localeCompare(b, 'es'));
    return m;
  }

  /** Agrega un tipo nuevo con su categoría a la lista local. */
  function agregarTipo(catalogo, texto, codigoCategoria) {
    const t = capitalizar(texto).slice(0, 60);
    if (!t || !codigoCategoria) return '';
    const ya = catalogo.tipos.find((x) => normal(x.tipo) === normal(t));
    if (ya) return ya.tipo;
    catalogo.tipos.push({ tipo: t, categoria: codigoCategoria, nuevo: true });
    return t;
  }

  /** Lo que se manda al servidor por cada producto con ficha. */
  function paraServidor(it, catalogo) {
    const f = it.ficha;
    const t = (catalogo.tipos || []).find((x) => x.nuevo && normal(x.tipo) === normal(f.tipo));
    return {
      codigo: it.codigo || '', producto: it.producto,
      marca: f.marca, tipo: f.tipo, variante: f.variante, tamano: f.tamano, unidad: f.unidad,
      incluirTipo: !!f.incluirTipo, nuevoTipoCategoria: t ? t.categoria : '',
      // 2.7 (catálogo): zonas de esta tienda, Diario y si necesita código interno.
      ...(Array.isArray(f.zonas) ? { zonas: f.zonas.slice(), diario: f.diario || 'Ninguno', interno: !!f.interno } : {})
    };
  }

  return { NO_APLICA, OTRO, UNIDADES, nombre, falta, prellenar, categoriaDe, agregarMarca, agregarTipo, paraServidor, capitalizar, numeroTamano };
})();

if (typeof module !== 'undefined') module.exports = Ficha;

/**
 * GoInventory · lector.js  (3.3)
 * Escáner de códigos aparte (Bluetooth o cable). Para el teléfono es un teclado: "escribe" el código muy rápido
 * y casi siempre termina con Enter. Aquí se reconoce, para que nunca quede escrito como cantidad.
 * Con un escáner conectado muchos teléfonos esconden su teclado: por eso hay uno propio para los números.
 */
const Lector = (() => {
  const PAUSA = 80;     // ms entre teclas: nadie escribe así de rápido
  const MINIMO = 4;     // teclas seguidas para tomarlo como código fuera de su cuadro
  const NUMERICO = 'input[type="number"], input[inputmode="numeric"], input[inputmode="decimal"]';
  const $ = (id) => document.getElementById(id);
  let app = null;
  let rafaga = null;    // { texto, ultimo, campo, antes }
  let reloj = 0;
  let fin = -1000;      // hora de la última lectura
  let campo = null;     // cuadro que usa el teclado de la app
  let tocado = false;
  let apretado = false; // dedo o ratón abajo

  /* ---------- Lectura ---------- */

  const frenar = (e) => { e.preventDefault(); e.stopPropagation(); };

  /** El cuadro "Escanea el producto": se espera a que termine por si el escáner no manda Enter. */
  function esperar() {
    clearTimeout(reloj);
    reloj = setTimeout(leerCuadro, 500);
  }

  function leerCuadro() {
    clearTimeout(reloj);
    const codigo = $('campoLector').value.trim();
    $('campoLector').value = '';
    if (codigo) app.leido(codigo);
  }

  function terminarRafaga() {
    const r = rafaga;
    rafaga = null;
    fin = r.ultimo;
    // El código no se queda escrito donde estaba el cursor.
    if (r.campo) {
      r.campo.value = r.antes;
      r.campo.dispatchEvent(new Event('input', { bubbles: true }));
    }
    app.leido(r.texto);
  }

  function tecla(e) {
    if (!app.activo()) return;
    const cierra = e.key === 'Enter' || e.key === 'Tab';
    if (cierra && e.timeStamp - fin < 300) return frenar(e); // hay escáneres que mandan dos Enter
    if (e.target === $('campoLector')) {
      if (cierra) {
        frenar(e);
        fin = e.timeStamp;
        leerCuadro();
      }
      return;
    }
    const seguida = rafaga && e.timeStamp - rafaga.ultimo <= PAUSA;
    clearTimeout(reloj);
    if (cierra) {
      if (seguida && rafaga.texto.length >= MINIMO) {
        frenar(e);
        rafaga.ultimo = e.timeStamp;
        terminarRafaga();
      }
      rafaga = null;
      return;
    }
    // Al cambiar de producto el cursor puede seguir un instante en un cuadro que ya no se ve.
    const escribe = e.target.matches('input, textarea, select') && e.target.offsetParent !== null;
    if (!escribe && app.esperando()) {
      $('campoLector').focus({ preventScroll: true });
      if (e.key.length === 1) {
        frenar(e);
        $('campoLector').value += e.key;
        esperar();
      }
      return;
    }
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (seguida) rafaga.texto += e.key;
    else rafaga = { texto: e.key, campo: escribe ? e.target : null, antes: e.target.value };
    rafaga.ultimo = e.timeStamp;
    if (rafaga.texto.length >= MINIMO) reloj = setTimeout(terminarRafaga, PAUSA * 2);
  }

  /* ---------- Teclado de números ---------- */

  function ocultar() {
    campo = null;
    $('teclado').classList.add('oculto');
    document.body.classList.remove('con-teclado');
  }

  /** Si el cuadro ya no se ve (cambió el paso o la pantalla), el teclado se quita.
   *  Nunca a medio toque: la pantalla se movería y el botón tocado no respondería. */
  function revisar() {
    if (!apretado && campo && (campo.offsetParent === null || document.activeElement !== campo)) ocultar();
  }

  function alEntrar(e) {
    const el = e.target;
    if (!el.matches('input') || !(el.dataset.teclas || el.matches(NUMERICO))) return setTimeout(revisar);
    if (!app.teclado()) {
      if (el.dataset.teclas) { // se volvió a la cámara: regresa el teclado del teléfono
        [el.type, el.inputMode] = el.dataset.teclas.split('|');
        delete el.dataset.teclas;
      }
      return ocultar();
    }
    if (!el.dataset.teclas) {
      el.dataset.teclas = el.type + '|' + el.inputMode;
      if (el.type === 'number') el.type = 'text'; // "number" no deja editar en el lugar del cursor
      el.inputMode = 'none';
    }
    campo = el;
    tocado = false;
    $('teclado').classList.remove('oculto');
    document.body.classList.add('con-teclado');
    el.scrollIntoView({ block: 'center' });
  }

  function alSalir(e) {
    // Lo que escribe la app no dispara "change" solo; la revisión final guarda con él.
    if (e.target === campo && tocado) {
      tocado = false;
      campo.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setTimeout(revisar);
  }

  function pulsar(e) {
    const b = e.target.closest('[data-tecla]');
    if (!b || !campo) return;
    const t = b.dataset.tecla;
    if (t === 'ocultar') return campo.blur();
    if (t === 'listo') {
      const el = campo;
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      if (!el.onkeydown) el.blur();
      return setTimeout(revisar);
    }
    const [de, a] = [campo.selectionStart, campo.selectionEnd];
    if (t === 'borrar') campo.setRangeText('', de === a ? Math.max(0, de - 1) : de, a, 'end');
    else if (t === '.' && campo.value.includes('.')) return;
    else if (de === a && campo.maxLength > 0 && campo.value.length >= campo.maxLength) return;
    else campo.setRangeText(t, de, a, 'end');
    tocado = true;
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /**
   * @param {{activo:function():boolean, esperando:function():boolean, teclado:function():boolean, leido:function(string)}} opciones
   *   activo: se está contando con escáner · esperando: la pantalla pide escanear · teclado: usar el de la app
   */
  function iniciar(opciones) {
    app = opciones;
    document.addEventListener('keydown', tecla, true);
    $('campoLector').addEventListener('input', esperar);
    document.addEventListener('focusin', alEntrar);
    document.addEventListener('focusout', alSalir);
    document.addEventListener('pointerdown', () => { apretado = true; }, true);
    ['pointerup', 'pointercancel'].forEach((t) => document.addEventListener(t, () => { apretado = false; setTimeout(revisar); }, true));
    ['click', 'keyup'].forEach((t) => document.addEventListener(t, () => setTimeout(revisar)));
    ['pointerdown', 'mousedown'].forEach((t) => $('teclado').addEventListener(t, (e) => e.preventDefault())); // no quita el cursor
    $('teclado').addEventListener('click', pulsar);
  }

  /** Deja el cursor en el cuadro de escanear (no abre ningún teclado). */
  function enfocar() {
    setTimeout(() => { if (app.esperando()) $('campoLector').focus({ preventScroll: true }); });
  }

  return { iniciar, enfocar, revisar };
})();

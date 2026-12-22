/**
 * GoInventory · ayuda.js
 * Textos del botón "?" de la barra superior. Hay uno por pantalla.
 * Son pasos cortos con un ícono cada uno: poco texto, fácil de seguir.
 * Para cambiar una explicación, edita solo este archivo.
 */
const AYUDA = (() => {
  /** Arma una lista de pasos: [ícono, texto]. */
  const pasos = (lista) => '<div class="pasos-ayuda">' +
    lista.map(([icono, texto]) => '<div class="paso-ayuda"><span class="paso-icono">' + icono + '</span><span>' + texto + '</span></div>').join('') +
    '</div>';
  const nota = (texto) => '<p class="nota-ayuda">' + texto + '</p>';

  return {
    pantallaSucursal: {
      titulo: 'Conectar sucursal',
      html: pasos([
        ['🔑', 'Pide el <b>código</b> a tu jefe.'],
        ['⌨️', 'Escríbelo y toca <b>Conectar</b>.'],
        ['✅', 'Solo se hace una vez.']
      ])
    },
    pantallaInventarios: {
      titulo: 'Empezar',
      html: pasos([
        ['👆', 'Toca un inventario.'],
        ['🔢', 'Elige tu nombre y escribe tu <b>PIN</b>.'],
        ['▶️', 'Toca <b>Empezar a contar</b>.'],
        ['🩹', '¿Producto roto? <b>Reportar producto dañado</b>.'],
        ['🔑', '¿Cambiar tu PIN? <b>Cambiar mi PIN</b>.']
      ]) + nota('⏰ Cada inventario dura 24 horas (auditoría: 48).<br>' +
        '🔄 <b>Cíclico</b>: una categoría extra del día. Si dice <b>opcional</b>, cuéntala si te da tiempo.')
    },
    pantallaBloqueo: {
      titulo: 'Continuar',
      html: pasos([
        ['🔢', 'Escribe tu <b>PIN</b>.'],
        ['📱', 'Invitado: últimos 4 dígitos de tu teléfono.']
      ]) + nota('Tus conteos siguen guardados.')
    },
    pantallaConteo: {
      titulo: 'Cómo contar',
      html: pasos([
        ['📷', '<b>Escanea</b> el producto.'],
        ['🔢', 'Escribe <b>cuántos hay</b>.'],
        ['💾', 'Toca <b>Guardar y siguiente</b>.'],
        ['⚠️', 'Si <b>no cuadra</b>: cuenta otra vez.<br>Luego escanea el código de la pantalla en <b>BengalPOS</b> y escribe cuánto marca.'],
        ['🩹', '¿Piezas rotas? <b>＋ Hay piezas dañadas</b> (van incluidas en el total).'],
        ['🏷️', 'Auditoría: revisa la <b>ficha</b> (marca, tipo, variante, tamaño). Si algo no tiene, elige <b>No aplica</b>; si no está en la lista, <b>Otro / Revisar</b>.'],
        ['⋮', 'Menú: agrega o cambia el <b>multiplicador</b> (caja, paquete…).'],
        ['📋', 'Auditoría: los de <b>existencia 0</b> van al final, en una lista: <b>Sí está</b>, <b>No hay</b> o <b>Descontinuado</b>.'],
        ['✅', 'Al final aparece <b>Terminar y enviar</b>.']
      ]) + nota('Sin código: <b>No tiene código</b>. ' +
        'Para después: <b>Saltar</b>. Poca luz: <b>🔦 flash</b>.')
    },
    pantallaCeros: {
      titulo: 'Existencia 0',
      html: pasos([
        ['🔍', 'Busca cada producto en la tienda.'],
        ['✓', '¿Está? Toca <b>Sí está</b> y cuéntalo.'],
        ['🚫', '¿No está? <b>No hay</b>.'],
        ['🗑', '¿Ya no se vende? <b>Descontinuado</b>.']
      ]) + nota('Los jefes ven esta lista aparte en el reporte.')
    },
    pantallaCaja: {
      titulo: 'Revisar y enviar',
      html: pasos([
        ['📊', 'Escanea cada código en <b>BengalPOS</b>.'],
        ['🔢', 'Escribe cuánto marca <b>ahora</b>.'],
        ['📤', 'Toca <b>Enviar reporte</b>.'],
        ['✅', 'Se envió cuando ves <b>Inventario cerrado</b>.']
      ]) + nota('Si marca más que antes, escribe por qué (ej. entró mercancía).<br>' +
        'Auditoría: elige por qué no se encontró cada producto.')
    },
    reportar: {
      titulo: 'Reportar',
      html: pasos([['❗', 'Toca <b>!</b> arriba para avisar de un problema o una idea.']])
    },
    pantallaListo: {
      titulo: 'Listo',
      html: pasos([['✅', 'El reporte ya llegó a los jefes.']])
    }
  };
})();

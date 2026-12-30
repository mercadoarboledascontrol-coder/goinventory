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
        ['📷', '<b>Escanea</b> el producto que dice la pantalla.'],
        ['🔢', 'Escribe <b>cuántos hay</b> y guarda.'],
        ['⚠️', '¿No cuadra? <b>Cuenta otra vez</b>. Si sigue igual, escanea el código de la pantalla en <b>BengalPOS</b> y escribe cuánto marca.'],
        ['🔄', '<b>Posible intercambio</b>: junta los dos productos y revisa el código de cada pieza.'],
        ['🆘', '¿Algo no sale? <b>Tengo un problema</b>: no lo encuentro, no trae código, la cámara no sirve o me equivoqué.'],
        ['🏷️', 'Auditoría: revisa la <b>ficha</b>. Si algo no tiene, <b>No aplica</b>; si no está en la lista, <b>Otro / Revisar</b>.'],
        ['🔍', '<b>Buscar</b> un producto. <b>⋮</b>: multiplicadores, voz y colores, salir.'],
        ['✅', 'Al final aparece <b>Terminar y enviar</b>.']
      ]) + nota('¿Cámara, escáner o ninguno? Se cambia en <b>⋮</b>. Sin ninguno se escriben los últimos 5 números del código.')
    },
    pantallaCeros: {
      titulo: 'Existencia 0',
      html: pasos([
        ['🔍', 'Busca cada producto en la tienda.'],
        ['✓', '¿Está? Toca <b>Sí está</b> y cuéntalo.'],
        ['🚫', '¿No está? <b>No hay</b>.']
      ]) + nota('Los jefes ven esta lista aparte en el reporte.')
    },
    pantallaCaja: {
      titulo: 'Revisar y enviar',
      html: pasos([
        ['🔢', '<b>Cuenta otra vez</b> y escribe cuántos hay ahora.'],
        ['📊', 'En ese momento escanea el código en <b>BengalPOS</b> y escribe cuánto marca.'],
        ['📤', 'Toca <b>Enviar reporte</b>.'],
        ['✅', 'Se envió cuando ves <b>Inventario cerrado</b>.']
      ]) + nota('Si marca más que antes, escribe por qué (ej. entró mercancía).<br>' +
        'Auditoría: elige por qué no se encontró cada producto.')
    },
    pantallaCajaCatalogo: {
      titulo: 'Revisar y enviar',
      html: pasos([
        ['🔍', 'Revisa que no falte nada.'],
        ['🚫', 'Elige por qué no se encontró cada producto.'],
        ['📤', 'Toca <b>Enviar reporte</b>.'],
        ['✅', 'Se envió cuando ves <b>Inventario cerrado</b>.']
      ])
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

/**
 * GoInventory · ayuda.js
 * Textos del botón "?" de la barra superior. Hay uno por pantalla.
 * Para cambiar una explicación, edita solo este archivo.
 */
const AYUDA = {
  pantallaSucursal: {
    titulo: 'Conectar sucursal',
    html: `
      <ol>
        <li>Pide a tu jefe el <b>código de sucursal</b> (por ejemplo MERCA02).</li>
        <li>Escríbelo y toca <b>Conectar</b>. Necesitas internet.</li>
        <li>El teléfono lo recuerda; no tendrás que escribirlo otra vez.</li>
      </ol>
      <p>Si el código no funciona, revisa que esté bien escrito o pregunta a tu jefe.</p>`
  },
  pantallaInventarios: {
    titulo: 'Elegir inventario',
    html: `
      <ol>
        <li>Toca el inventario que vas a contar. Si no aparece, toca <b>Actualizar lista</b>
          (la tienda debe haber subido el Excel a Drive).</li>
        <li>Elige <b>Empleado</b> y escribe tu PIN, o <b>Invitado</b> si no estás registrado
          (nombre completo y teléfono).</li>
        <li>Toca <b>Empezar a contar</b>. El inventario se descarga al teléfono y desde ahí
          puedes contar <b>sin internet</b>.</li>
      </ol>
      <p>Un inventario marcado como “Lo cuenta: …” ya es de otra persona y solo ella puede continuarlo.</p>
      <p>Los inventarios caducan a la medianoche del día en que se cargaron.</p>`
  },
  pantallaBloqueo: {
    titulo: 'Continuar inventario',
    html: `
      <p>Por seguridad, si la app estuvo cerrada más de 10 minutos te pide confirmar que eres tú.</p>
      <ul>
        <li><b>Empleado:</b> escribe tu PIN.</li>
        <li><b>Invitado:</b> escribe los últimos 4 dígitos del teléfono que registraste.</li>
      </ul>
      <p>Tus conteos no se perdieron: están guardados en el teléfono.</p>`
  },
  pantallaConteo: {
    titulo: 'Cómo contar',
    html: `
      <ol>
        <li>Cuenta el producto que aparece en la tarjeta y escribe cuántos hay. Toca <b>Guardar y siguiente</b>.</li>
        <li>Si no coincide con el sistema, te avisa la diferencia: <b>vuelve a contar</b> y guarda el nuevo número,
          o toca <b>Confirmar</b> si ya estás seguro.</li>
        <li><b>Escanear</b> abre la cámara: apunta al código de barras y la app salta a ese producto.</li>
        <li><b>Buscar</b> encuentra productos por nombre o código y muestra los que faltan.</li>
        <li><b>Saltar por ahora</b> deja el producto para después; volverá a aparecer.</li>
        <li>Si el producto tiene empaque (caja, paquete), escribe empaques y sueltos y la app suma el total.</li>
      </ol>
      <p>Todo se guarda al instante en el teléfono y se sube solo cuando hay internet.
        Arriba ves cuántos cambios faltan por subir.</p>
      <p>Cuando termines, toca <b>Terminar conteo y revisar en caja</b>.</p>`
  },
  pantallaCaja: {
    titulo: 'Revisión en caja',
    html: `
      <ol>
        <li>Aquí solo aparecen los productos con diferencia.</li>
        <li>En la caja (punto de venta), busca cada uno y escribe cuántos marca <b>ahora</b> el sistema.</li>
        <li>La app calcula lo que se vendió mientras contabas y la <b>diferencia real</b>.</li>
        <li>Si el sistema marca <b>más</b> que al cargar el inventario, escribe una nota (por ejemplo: “entró mercancía”).</li>
        <li>Toca <b>Cerrar inventario</b>. Necesitas internet: se genera el PDF, se guarda en Drive y se manda a los jefes.</li>
      </ol>`
  },
  pantallaListo: {
    titulo: 'Inventario cerrado',
    html: `<p>El reporte ya está en Drive y se envió a los jefes. Toca <b>Volver al inicio</b> para contar otro inventario.</p>`
  }
};

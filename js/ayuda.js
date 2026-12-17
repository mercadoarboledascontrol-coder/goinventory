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
      <p>Un inventario marcado como “Lo cuenta: …” ya es de otra persona y solo ella puede continuarlo.
        Si son varios contando, cada quien toma un departamento distinto.</p>
      <p>Los inventarios caducan a la medianoche del día en que se cargaron. Los marcados como
        <b>AUDITORÍA</b> duran 48 horas.</p>`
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
        <li><b>Primero escanea el producto</b> con <b>Escanear producto</b> para confirmar su código.
          Si no tiene código de barras, toca <b>Este producto no tiene código</b>.</li>
        <li>Si el código es de <b>otro producto</b>, la app te dice de cuál: revisa que tengas el producto correcto y escanea de nuevo.</li>
        <li>Si el código no es de ningún producto:
          <ul>
            <li><b>Inventario normal:</b> escribe el nombre del producto que tienes en la mano para reportarlo;
              luego escanea de nuevo o márcalo sin código.</li>
            <li><b>Auditoría:</b> elige si es el código correcto de ese producto <b>[C]</b> o si es otro producto que no está en la lista <b>[N]</b>.</li>
          </ul>
        </li>
        <li><b>Sin cámara:</b> teclea los últimos 4 dígitos del código, o toca <b>Contar sin verificar el código</b>.
          Si la cámara deja de funcionar a medio conteo, toca <b>No puedo usar la cámara</b>.</li>
        <li>Con poca luz, toca <b>🔦 Encender flash</b> en la ventana de la cámara (si tu teléfono lo permite).</li>
        <li>Ya verificado, cuenta y escribe cuántos hay. Toca <b>Guardar y siguiente</b>.</li>
        <li>Si no coincide con el sistema, te avisa la diferencia: <b>vuelve a contar</b> y guarda el nuevo número,
          o toca <b>Confirmar</b> si ya estás seguro.</li>
        <li><b>Ir a producto</b> abre la cámara: la app salta al producto de ese código (y ya queda verificado).</li>
        <li><b>Producto no listado [N]</b> (solo auditoría): agrega un producto que está en la tienda pero no en la lista.</li>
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
        <li><b>Auditoría:</b> abajo aparecen los productos que no se escanearon. Elige por qué en cada uno:
          no hay existencia ahora, está con otro nombre o está descontinuado <b>[D]</b>.</li>
        <li>Toca <b>Cerrar inventario</b>. Necesitas internet: se genera el PDF, se guarda en Drive y se manda a los jefes.</li>
      </ol>`
  },
  reportar: {
    titulo: 'Reportar',
    html: `<p>Con el botón <b>!</b> de arriba puedes reportar un problema, sugerir una mejora o dejar un comentario.
      Se manda al administrador con una imagen de la pantalla. Si no hay internet, se envía solo después.</p>`
  },
  pantallaListo: {
    titulo: 'Inventario cerrado',
    html: `<p>El reporte ya está en Drive y se envió a los jefes. Toca <b>Volver al inicio</b> para contar otro inventario.</p>`
  }
};

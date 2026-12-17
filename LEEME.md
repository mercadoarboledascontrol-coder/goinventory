# GoInventory 2.1

App de inventarios para tienda. El conteo funciona **sin conexión** en el teléfono, y Google Apps Script hace de servidor gratuito usando Sheets, Drive y Gmail.

La instalación paso a paso y el uso diario vienen en los manuales:

- **Manual de jefes y administración**: instalación, configuración y solución de problemas.
- **Manual de empleados**: cómo contar.

## Estructura

```
apps-script/          Código del servidor (va en el proyecto de Apps Script de la hoja maestra)
  Config.gs           Ajustes y mapa de columnas  ← aquí se pone CORREO_CUENTA_TIENDAS
  Api.gs              Puerta de entrada (doPost) para la app
  Acceso.gs           Conectar sucursal, validar empleado/invitado, tokens
  Inventario.gs       Recibir conteos (sincronización)
  Cierre.gs           Cerrar: PDF → Drive → correo → borrar filas
  Reporte.gs          Diseño del PDF
  Importacion.gs      Excel de Drive → inventarios
  Mantenimiento.gs    Tareas automáticas (cada 10 min y a medianoche)
  Auditoria.gs        Auditoría: hoja editable, .xlsx, matriz maestra y limpieza
  Reportes.gs         Reportes de la app (pestaña 5_Reportes, solo al administrador)
  Catalogo.gs         Lectura de 0_Config y carpetas (se recrean si se borran)
  Instalacion.gs      Menú "GoInventory" e instalar()
  Utilidades.gs       Funciones comunes
  appsscript.json     Manifiesto (zona horaria, Drive API v3, aplicación web)

pwa/                  App del teléfono (se publica en GitHub Pages)
  index.html          Todas las pantallas
  css/estilos.css
  js/config.js        ← aquí va la URL del servidor (API_URL)
  js/app.js           Pantallas y botones
  js/conteo.js        Reglas del conteo (sin pantalla)
  js/almacen.js       Guardado en el teléfono
  js/servidor.js      Comunicación con Apps Script
  js/reportes.js      Botón "!" y reporte automático de errores con imagen
  js/escaner.js       Cámara como lector de códigos
  js/ayuda.js         Textos del botón "?"
  sw.js               Permite abrir la app sin internet ← cambiar VERSION al actualizar
  lib/html5-qrcode.min.js   Lector de códigos (licencia Apache 2.0)
  lib/html2canvas.min.js    Imagen de la pantalla para los reportes (licencia MIT)

pruebas/              Pruebas automáticas (no se suben a ningún lado)
```

## Pruebas

Requieren Node.js. La prueba de la app también necesita Python, Playwright y Chrome.

```bash
node pruebas/prueba-servidor.js      # servidor con Apps Script simulado
node pruebas/prueba-auditoria.js     # auditoría, verificación de códigos y reportes
node pruebas/prueba-conteo.js        # reglas del conteo
node pruebas/servidor-local.js &     # app + servidor simulado en localhost:8090
python3 pruebas/prueba-app.py        # recorrido completo en el navegador
python3 pruebas/prueba-app-auditoria.py   # auditoría y reportes en el navegador
```

## Cambios en la versión 2.1

Para actualizar desde la 2.0, sigue **ACTUALIZACION-2.1.md**.

- **Escanear primero y después contar** en todos los inventarios. Si el producto no tiene código, se marca "sin código".
- **Código de otro producto:** la app avisa de cuál es, aunque sea de otro departamento, y deja escanear de nuevo.
- **Código que no es de ningún producto (inventario diario):** se pide el nombre del producto y se reporta como no listado, en el PDF y en 5_Reportes. Luego se escanea de nuevo o se marca sin código.
- **Modo auditoría**, con una carpeta de entrada aparte por sucursal:
  - entran todos los productos y el inventario dura 48 h;
  - se registran código corregido [C], productos no listados [N] y la causa de los no encontrados (sin existencia, otro nombre o descontinuado [D]);
  - al cerrar se genera el PDF, una hoja de Google editable y una copia .xlsx, y se arma una matriz maestra de las 3 sucursales.
- **Botón "!"** para reportar problemas, mejoras o comentarios con imagen de la pantalla, y **reporte automático de errores**. Llegan solo al administrador.

## Cambios respecto a la versión 1

- La app funciona sin conexión, se instala en Android y retoma el inventario si se cierra.
- Los PIN ya no viajan al teléfono. Hay bloqueo tras 5 intentos fallidos.
- La revisión en caja ahora sí se guarda en la hoja. Antes se perdía y el PDF salía mal.
- Si falla la red, el producto ya no queda marcado como "cuadra" sin haberse contado.
- Se arreglaron las funciones de sincronización mal nombradas y se quitaron los botones de cámara duplicados.
- Un empleado puede trabajar en varias sucursales y los invitados se validan con nombre completo y teléfono.
- Los inventarios caducan a medianoche y generan un PDF "INCOMPLETO" que se guarda en una carpeta aparte.
- El PDF es más claro: resumen, diferencias, lista completa e historial en palabras.
- Las filas se borran al cerrar. Los PDF viejos se mandan solos a la papelera y la hoja se respalda cada noche.
- Si alguien borra una carpeta, se recrea sola y se actualiza 0_Config.

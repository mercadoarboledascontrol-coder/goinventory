# Actualizar GoInventory de 2.0 a 2.1

Tiempo aproximado: 20 minutos. Solo se reemplazan y agregan archivos; los datos de la hoja maestra no se pierden.

## Antes de empezar

1. **Hazlo cuando no haya inventarios abiertos**, por ejemplo en la noche, después de que se cierren o caduquen los del día. Si alguien está contando con la versión 2.0, al actualizar se le pedirá escanear de nuevo los productos que ya verificó.
2. **Saca un respaldo**: abre la hoja maestra → Archivo → Hacer una copia.

## 1. Servidor (Apps Script)

Abre la hoja maestra → Extensiones → Apps Script.

**Reemplaza** el contenido completo de estos archivos con los del .zip (carpeta `apps-script`):

`Acceso.gs`, `Api.gs`, `Catalogo.gs`, `Cierre.gs`, `Config.gs`, `Importacion.gs`, `Instalacion.gs`, `Inventario.gs`, `Mantenimiento.gs`, `Reporte.gs`, `Utilidades.gs`

> ⚠️ **Config.gs:** antes de reemplazarlo, copia el valor que tienes en `CORREO_CUENTA_TIENDAS` y vuelve a ponerlo en el archivo nuevo.

**Agrega** dos archivos nuevos (botón ＋ → Secuencia de comandos, con el nombre exacto y sin el ".gs"):

- `Auditoria`
- `Reportes`

`appsscript.json` no cambia.

Guarda todo (Ctrl + S).

## 2. Instalar o reparar

1. Vuelve a la hoja maestra y **recárgala** (F5) para que aparezca el menú nuevo.
2. Menú **GoInventory → Instalar o reparar**.
3. Google pedirá **autorizar permisos nuevos**. El nuevo es "conectarse a un servicio externo", que sirve para generar la copia .xlsx de la auditoría. Acepta.

Esto agrega solo:

- La pestaña **5_Reportes**.
- Columnas nuevas al final de 0_Config, 1_Sesiones y 2_Detalle. Las que ya tenías no se mueven.
- La carpeta **Auditoria**, con una carpeta de entrada y una de reportes por sucursal. Sus ID quedan en las columnas L y M de 0_Config.

Si la cuenta de tiendas no tiene acceso a las carpetas `Entrada_Auditoria_…`, compártelas con ella como editor.

## 3. Publicar la nueva versión del servidor

Apps Script → **Implementar → Gestionar implementaciones** → lápiz ✏️ → Versión: **Nueva versión** → **Implementar**.

La URL sigue siendo la misma; no hay que tocar `config.js`.

## 4. App del teléfono (GitHub Pages)

En el repositorio, **reemplaza**:

`index.html`, `sw.js`, `css/estilos.css`, `js/app.js`, `js/conteo.js`, `js/ayuda.js`

> Los archivos `js/almacen.js`, `js/servidor.js`, `js/escaner.js`, `manifest.webmanifest`, los íconos y `lib/html5-qrcode.min.js` no cambiaron.

**Agrega**:

`js/reportes.js`, `lib/html2canvas.min.js`, `lib/html2canvas-LICENSE.txt`

**`js/config.js`: NO lo reemplaces** (tiene tu URL). Solo cambia esta línea:

```js
const VERSION_APP = '2.1.0';
```

## 5. Comprobar

1. En un teléfono, abre la app con internet. Si sigue viéndose igual, ciérrala por completo y ábrela otra vez.
2. Toca **?**: abajo debe decir **GoInventory 2.1.0**. Arriba debe aparecer el botón **!**.
3. Entra a un inventario: el producto debe pedir **"Escanear producto"** antes de contar.

---

## Cómo usar la auditoría

1. Exporta del POS un Excel **por sucursal**, con las columnas Departamento, Producto, Código y Existencia.
2. Súbelo a `Auditoria/Entrada_Auditoria_<Sucursal>`. Se importa al abrir la app o en menos de 10 minutos.
   - Entran **todos** los productos, también los que tienen existencia 0 o negativa.
   - Se crea un inventario por departamento, marcado como **AUDITORÍA**. Dura **48 horas** desde que se carga.
   - Si la sucursal ya tiene una auditoría abierta, un segundo Excel se aparta a "Con error" y te llega un aviso.
3. Cada persona toma un departamento distinto en su teléfono.
4. Al cerrar cada departamento, los jefes reciben:
   - el PDF;
   - un enlace a una **hoja de Google para corregir** (la matriz lee de ahí);
   - una copia **.xlsx** solo de respaldo.

   Todo queda en `Auditoria/Reportes_Auditoria_<Sucursal>`.
5. Cuando las 3 sucursales terminen y los jefes hayan corregido lo necesario:
   **GoInventory → Auditoría → Generar matriz maestra**.
   Se crea un archivo en la carpeta Auditoria con estas pestañas:
   - **Matriz:** existencia y conteo por sucursal, con una acción sugerida.
   - **Codigos_Corregidos**, **No_Listados**, **Bajas_D** y **Posibles_Duplicados**.
   - **Para_POS:** formato general. Ajústalo a la plantilla de importación de tu POS antes de cargarlo.
6. Al final: **GoInventory → Auditoría → Limpiar datos de auditoría terminada**. Borra las filas de la hoja maestra; los PDF, hojas y matriz se quedan en Drive.

## Reportes de la app

- Botón **!** en la app: problema, mejora o comentario, con imagen de la pantalla.
- Errores inesperados: se reportan solos, con imagen y datos técnicos.
  - La imagen es la pantalla "redibujada": la vista de la cámara sale en negro.
- Productos no listados de los inventarios diarios: aparecen en el PDF y también aquí.

Todo se guarda en la pestaña **5_Reportes** y te llega por correo **solo a ti** (la cuenta dueña del script). Un mismo error repetido solo se avisa una vez por hora. Las imágenes se guardan en `Reportes_App/Capturas` y se borran solas a los 30 días.

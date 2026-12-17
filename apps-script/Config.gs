/**
 * ============================================================================
 *  GoInventory · Config.gs
 *  Ajustes generales del servidor y mapa de columnas de cada hoja.
 *
 *  Lo único que normalmente se cambia aquí es CORREO_CUENTA_TIENDAS.
 *  Todo lo demás (sucursales, empleados, PINs, correos de jefes) se
 *  administra desde la pestaña 0_Config de la hoja maestra.
 * ============================================================================
 */

/** Versión del servidor. La app la muestra en "Acerca de". */
const VERSION_SERVIDOR = '2.1.0';

const AJUSTES = {
  /**
   * Correo de la cuenta de Google que usan las PCs de las tiendas.
   * Si una carpeta de entrada se borra, el script crea una nueva y la
   * comparte automáticamente con este correo para que puedan subir Excel.
   * Déjalo vacío ('') si no quieres que se comparta en automático.
   */
  CORREO_CUENTA_TIENDAS: 'mercadoarboledascontrol@gmail.com',

  /** Días que se conservan los PDF antes de mandarlos a la papelera. */
  DIAS_PDF_COMPLETOS: 14,
  DIAS_PDF_INCOMPLETOS: 7,

  /** Cuántas copias de respaldo diarias de la hoja maestra se conservan. */
  RESPALDOS_A_CONSERVAR: 7,

  /** Intentos de PIN fallidos permitidos antes de bloquear al empleado. */
  INTENTOS_PIN: 5,
  MINUTOS_BLOQUEO_PIN: 10,

  /** Nombres de subcarpetas que crea el script. */
  CARPETA_PROCESADOS: 'Procesados',
  CARPETA_CON_ERROR: 'Con error',
  CARPETA_INCOMPLETOS: 'Incompletos',
  CARPETA_RESPALDOS: 'Respaldos',
  CARPETA_AUDITORIA: 'Auditoria',
  CARPETA_REPORTES_APP: 'Reportes_App',
  CARPETA_CAPTURAS: 'Capturas',

  /** Horas que dura abierto un inventario de auditoría desde que se carga. */
  HORAS_AUDITORIA: 48,

  /** Días que se conservan las capturas de pantalla de los reportes de error. */
  DIAS_CAPTURAS: 30,

  /** Tamaño máximo aceptado para una captura de pantalla (en KB). */
  MAX_CAPTURA_KB: 1500,

  /**
   * Marca que se pone en la descripción de los PDF y respaldos creados
   * por la app. La limpieza automática SOLO borra archivos con esta marca,
   * así nunca toca archivos ajenos.
   */
  MARCA_ARCHIVOS: 'GoInventory'
};

/** Nombres de las pestañas de la hoja maestra. */
const HOJAS = {
  CONFIG: '0_Config',
  SESIONES: '1_Sesiones',
  DETALLE: '2_Detalle',
  BITACORA: '3_Bitacora',
  MULTIPLICADORES: '4_Multiplicadores',
  REPORTES: '5_Reportes'
};

/**
 * Encabezados oficiales de cada pestaña. instalar() los escribe en la fila 1.
 * El orden de las columnas debe coincidir con los índices COL_* de abajo.
 */
const ENCABEZADOS = {
  CONFIG: ['Empleado', 'PIN', 'Sucursales', 'Activo', 'Notas', '',
    'Sucursal', 'Codigo_Acceso', 'ID_Carpeta_Entrada', 'ID_Carpeta_PDF', 'Correos_Jefes',
    'ID_Carpeta_Entrada_Auditoria', 'ID_Carpeta_Reportes_Auditoria'],
  SESIONES: ['ID_Sesion', 'Sucursal', 'Tipo_Inventario', 'Empleado', 'Es_Invitado',
    'Fecha_Carga', 'Fecha_Cierre', 'Estado', 'Total_Productos', 'URL_PDF', 'Inicio_Conteo',
    'Modo', 'Vence', 'URL_Hoja_Editable'],
  DETALLE: ['ID_Fila', 'ID_Sesion', 'Producto', 'Codigo', 'Existencia_Inicial',
    'Conteo_Inicial', 'Conteo_Final', 'Cantidad_Final_Sistema', 'Vendidos_Lapso',
    'Diferencia_Real', 'Veces_Modificado', 'Nota_Candado', 'Estado_Linea',
    'Hora_Ultimo_Conteo', 'Orden_Alfabetico', 'Codigo_Nuevo', 'Verificacion', 'Marca', 'Detalle_Marca'],
  BITACORA: ['Fecha_Hora', 'ID_Sesion', 'Sucursal', 'Empleado', 'Codigo', 'Producto',
    'Evento', 'Valor_Anterior', 'Valor_Nuevo', 'Detalle', 'ID_Evento'],
  MULTIPLICADORES: ['Codigo', 'Producto', 'Nombre_Empaque', 'Unidades_Por_Empaque'],
  REPORTES: ['Fecha_Hora', 'Tipo', 'Sucursal', 'Persona', 'Inventario', 'Pantalla', 'Mensaje',
    'Detalle_Tecnico', 'URL_Captura', 'Version_App', 'ID_Reporte']
};

/** Columnas de 0_Config (base 0). Empleados en A:E, sucursales en G:M. */
const COL_EMP = { NOMBRE: 0, PIN: 1, SUCURSALES: 2, ACTIVO: 3 };
const COL_SUC = { NOMBRE: 6, CODIGO: 7, ENTRADA: 8, PDF: 9, CORREOS: 10, AUD_ENTRADA: 11, AUD_PDF: 12 };

/** Columnas de 1_Sesiones (base 0). */
const COL_SES = {
  ID: 0, SUCURSAL: 1, TIPO: 2, EMPLEADO: 3, INVITADO: 4, CARGA: 5,
  CIERRE: 6, ESTADO: 7, TOTAL: 8, URL: 9, INICIO_CONTEO: 10, MODO: 11, VENCE: 12, URL_HOJA: 13
};

/** Columnas de 2_Detalle (base 0). */
const COL_DET = {
  ID: 0, SESION: 1, PRODUCTO: 2, CODIGO: 3, EXISTENCIA: 4, CONTEO_INI: 5,
  CONTEO_FIN: 6, SIS_FINAL: 7, VENDIDOS: 8, DIF_REAL: 9, VECES: 10, NOTA: 11,
  ESTADO: 12, HORA: 13, ORDEN: 14, COD_NUEVO: 15, VERIFICACION: 16, MARCA: 17, DET_MARCA: 18
};

/** Columnas de 3_Bitacora (base 0). */
const COL_BIT = {
  FECHA: 0, SESION: 1, SUCURSAL: 2, EMPLEADO: 3, CODIGO: 4, PRODUCTO: 5,
  EVENTO: 6, ANTERIOR: 7, NUEVO: 8, DETALLE: 9, ID_EVENTO: 10
};

/** Columnas de 5_Reportes (base 0). */
const COL_REP = {
  FECHA: 0, TIPO: 1, SUCURSAL: 2, PERSONA: 3, INVENTARIO: 4, PANTALLA: 5, MENSAJE: 6,
  TECNICO: 7, CAPTURA: 8, VERSION: 9, ID: 10
};

/** Columnas de 2_Detalle que guardan códigos y deben ser texto (para no perder ceros). */
const COLUMNAS_CODIGO_DET = [COL_DET.CODIGO, COL_DET.COD_NUEVO];

/** Modo de un inventario: el diario de siempre o el de la auditoría. */
const MODO = { DIARIO: 'DIARIO', AUDITORIA: 'AUDITORIA' };

/** Cómo se verificó el código de un producto antes de contarlo. */
const VERIFICACION = { ESCANEADO: 'ESCANEADO', SIN_CODIGO: 'SIN_CODIGO', CORREGIDO: 'CORREGIDO' };

/**
 * Marcas de auditoría (columna Marca de 2_Detalle):
 *  N              producto no listado que se agregó durante el conteo
 *  N_ANULADO      producto no listado que se agregó por error
 *  D              descontinuado
 *  SIN_EXISTENCIA no había en ese momento
 *  OTRO_NOMBRE    está en la tienda con otro nombre (Detalle_Marca dice cuál)
 * Un producto con código corregido se reconoce por Verificacion = CORREGIDO.
 */
const MARCA = { N: 'N', N_ANULADO: 'N_ANULADO', D: 'D', SIN_EXISTENCIA: 'SIN_EXISTENCIA', OTRO_NOMBRE: 'OTRO_NOMBRE' };

/** Tipos de reporte que llegan desde la app. */
const TIPO_REPORTE = ['PROBLEMA', 'MEJORA', 'COMENTARIO', 'ERROR', 'NO_LISTADO'];

/** Estados posibles de un inventario (columna Estado de 1_Sesiones). */
const ESTADO_SESION = { PENDIENTE: 'PENDIENTE', EN_CURSO: 'EN_CURSO', CERRADO: 'CERRADO' };

/** Estados posibles de un producto (columna Estado_Linea de 2_Detalle). */
const ESTADO_LINEA = { PENDIENTE: 'PENDIENTE', OK: 'OK', DIFERENCIA: 'DIFERENCIA', SALTADO: 'SALTADO' };

/** Eventos que se registran en 3_Bitacora y se explican en el PDF. */
const EVENTOS = {
  CONTEO_CON_DIFERENCIA: 'CONTEO_CON_DIFERENCIA',
  RECONTEO: 'RECONTEO',
  CONFIRMA_DIFERENCIA: 'CONFIRMA_DIFERENCIA',
  REVISION_CAJA: 'REVISION_CAJA',
  SIN_CODIGO: 'SIN_CODIGO',
  CODIGO_CORREGIDO: 'CODIGO_CORREGIDO',
  CODIGO_DE_OTRO: 'CODIGO_DE_OTRO',
  NO_LISTADO: 'NO_LISTADO',
  PRODUCTO_NUEVO: 'PRODUCTO_NUEVO',
  PRODUCTO_ANULADO: 'PRODUCTO_ANULADO',
  NO_ENCONTRADO: 'NO_ENCONTRADO'
};

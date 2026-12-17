/**
 * ============================================================================
 *  GoInventory · Acceso.gs
 *  Conectar sucursal, validar empleado o invitado y entregar el inventario
 *  al teléfono. Los PIN nunca salen del servidor: el teléfono solo recibe
 *  un "verificador" cifrado para pedir el PIN de nuevo sin conexión.
 * ============================================================================
 */

/** Palabras que no se aceptan como nombre de invitado. */
const NOMBRES_GENERICOS = ['invitado', 'nuevo', 'nueva', 'prueba', 'test', 'empleado',
  'cajero', 'cajera', 'admin', 'administrador', 'usuario', 'demo', 'turno', 'xxx', 'asdf'];

/**
 * API "conectar": valida el código de sucursal, importa sus Excel nuevos y
 * devuelve los inventarios disponibles y los empleados que pueden contar.
 * @param {{codigo:string}} datos
 */
function apiConectar(datos) {
  return conBloqueo_(() => {
    const suc = sucursalPorCodigo_(datos.codigo);
    if (!suc) throw errorApp_('CODIGO_INVALIDO', 'El código de sucursal no es válido.');

    try {
      importarSucursal_(suc);
    } catch (e) {
      // Si falla la importación igual se muestran los inventarios existentes.
      console.error('Importación al conectar: ' + e.message);
    }

    const inventarios = leerFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length)
      .filter((f) => normalizar_(f[COL_SES.SUCURSAL]) === normalizar_(suc.nombre) &&
        texto_(f[COL_SES.ESTADO]) !== ESTADO_SESION.CERRADO && !sesionVencida_(f))
      .map((f) => ({
        idSesion: texto_(f[COL_SES.ID]),
        tipo: texto_(f[COL_SES.TIPO]),
        cargado: formatoFecha_(f[COL_SES.CARGA], esAuditoria_(f) ? 'dd/MM HH:mm' : 'HH:mm'),
        totalProductos: Number(f[COL_SES.TOTAL]) || 0,
        estado: texto_(f[COL_SES.ESTADO]),
        empleado: texto_(f[COL_SES.EMPLEADO]),
        modo: modoSesion_(f),
        vence: formatoFecha_(venceSesion_(f), 'dd/MM HH:mm')
      }))
      .reverse(); // Lo más reciente primero.

    return {
      sucursal: suc.nombre,
      empleados: empleadosDeSucursal_(suc.nombre).map((e) => e.nombre),
      inventarios: inventarios
    };
  });
}

/**
 * API "entrar": valida a quien va a contar, le asigna el inventario y le
 * entrega todos los productos para trabajar sin conexión.
 * @param {{codigo:string, idSesion:string, modo:'EMPLEADO'|'INVITADO',
 *          empleado?:string, pin?:string, nombre?:string, telefono?:string}} datos
 */
function apiEntrar(datos) {
  return conBloqueo_(() => {
    const suc = sucursalPorCodigo_(datos.codigo);
    if (!suc) throw errorApp_('CODIGO_INVALIDO', 'El código de sucursal no es válido.');

    const persona = datos.modo === 'INVITADO'
      ? validarInvitado_(datos.nombre, datos.telefono)
      : validarEmpleado_(suc, datos.empleado, datos.pin);

    const hojaSes = hoja_(HOJAS.SESIONES);
    const sesiones = leerFilas_(hojaSes, ENCABEZADOS.SESIONES.length);
    const i = sesiones.findIndex((f) => texto_(f[COL_SES.ID]) === texto_(datos.idSesion));
    if (i < 0) throw errorApp_('NO_EXISTE', 'Ese inventario ya no existe. Toca "Actualizar".');
    const ses = sesiones[i];

    if (normalizar_(ses[COL_SES.SUCURSAL]) !== normalizar_(suc.nombre)) {
      throw errorApp_('NO_EXISTE', 'Ese inventario no pertenece a esta sucursal.');
    }
    validarVigencia_(ses);

    const asignado = texto_(ses[COL_SES.EMPLEADO]);
    if (asignado && asignado !== persona.nombre) {
      throw errorApp_('ASIGNADO', 'Este inventario ya lo está contando ' + asignado + '.');
    }

    const ahora = new Date();
    const fila = i + 2;
    hojaSes.getRange(fila, COL_SES.EMPLEADO + 1, 1, 2).setValues([[persona.nombre, persona.esInvitado ? 'SI' : 'NO']]);
    hojaSes.getRange(fila, COL_SES.ESTADO + 1).setValue(ESTADO_SESION.EN_CURSO);
    if (!ses[COL_SES.INICIO_CONTEO]) hojaSes.getRange(fila, COL_SES.INICIO_CONTEO + 1).setValue(ahora);

    const sal = Utilities.getUuid();
    return {
      inventario: {
        idSesion: texto_(ses[COL_SES.ID]),
        sucursal: suc.nombre,
        codigoSucursal: suc.codigo,
        tipo: texto_(ses[COL_SES.TIPO]),
        empleado: persona.nombre,
        esInvitado: persona.esInvitado,
        modo: modoSesion_(ses),
        venceEnMs: Math.max(0, venceSesion_(ses).getTime() - ahora.getTime()),
        venceTexto: formatoFecha_(venceSesion_(ses), 'dd/MM/yyyy HH:mm'),
        horaCarga: formatoFecha_(ses[COL_SES.CARGA], esAuditoria_(ses) ? 'dd/MM HH:mm' : 'HH:mm'),
        token: crearToken_(texto_(ses[COL_SES.ID]), persona.nombre, ses[COL_SES.CARGA]),
        verificador: { sal: sal, hash: sha256Hex_(sal + persona.secreto), tipo: persona.esInvitado ? 'TELEFONO' : 'PIN' },
        items: leerItemsSesion_(texto_(ses[COL_SES.ID])),
        catalogo: catalogoSucursal_(suc.nombre, texto_(ses[COL_SES.ID]))
      }
    };
  });
}

/** Valida empleado registrado + PIN, con bloqueo tras varios intentos fallidos. */
function validarEmpleado_(suc, nombre, pin) {
  const emp = empleadosDeSucursal_(suc.nombre).find((e) => e.nombre === texto_(nombre));
  if (!emp) throw errorApp_('EMPLEADO', 'Empleado no encontrado, inactivo o sin acceso a esta sucursal.');
  if (!emp.pin) throw errorApp_('EMPLEADO', 'Este empleado no tiene PIN. Pide a un jefe que lo agregue en 0_Config.');

  const cache = CacheService.getScriptCache();
  const clave = 'pin_' + normalizar_(emp.nombre).replace(/\s/g, '_');
  const fallos = Number(cache.get(clave) || 0);
  if (fallos >= AJUSTES.INTENTOS_PIN) {
    throw errorApp_('BLOQUEADO', 'Demasiados intentos. Espera ' + AJUSTES.MINUTOS_BLOQUEO_PIN + ' minutos.');
  }
  if (emp.pin !== texto_(pin)) {
    cache.put(clave, String(fallos + 1), AJUSTES.MINUTOS_BLOQUEO_PIN * 60);
    const quedan = AJUSTES.INTENTOS_PIN - fallos - 1;
    throw errorApp_('PIN', 'PIN incorrecto. ' + (quedan > 0 ? 'Te quedan ' + quedan + ' intentos.' : 'Acceso bloqueado temporalmente.'));
  }
  cache.remove(clave);
  return { nombre: emp.nombre, esInvitado: false, secreto: emp.pin };
}

/**
 * Valida un invitado: nombre completo (nombre y dos apellidos) y teléfono
 * de 10 dígitos. No se permiten nombres genéricos ni de empleados registrados.
 */
function validarInvitado_(nombreCompleto, telefono) {
  const palabras = normalizar_(nombreCompleto).split(' ').filter(Boolean);
  if (palabras.length < 3 || palabras.some((p) => p.length < 2)) {
    throw errorApp_('INVITADO', 'Escribe tu nombre completo: nombre y los dos apellidos.');
  }
  if (palabras.some((p) => NOMBRES_GENERICOS.includes(p))) {
    throw errorApp_('INVITADO', 'Escribe tu nombre real, no un nombre genérico.');
  }

  let tel = texto_(telefono).replace(/\D/g, '');
  if (tel.length === 12 && tel.startsWith('52')) tel = tel.slice(2);
  if (tel.length !== 10 || /^(\d)\1{9}$/.test(tel)) {
    throw errorApp_('INVITADO', 'Escribe tu número de teléfono completo (10 dígitos).');
  }

  const completo = palabras.join(' ');
  const choca = leerEmpleados_().some((e) => {
    const reg = normalizar_(e.nombre);
    return reg === completo || completo.includes(reg) || reg.includes(completo);
  });
  if (choca) {
    throw errorApp_('INVITADO', 'Ese nombre pertenece a un empleado registrado. Entra como empleado con tu PIN.');
  }

  return {
    nombre: 'Invitado - ' + capitalizar_(nombreCompleto) + ' (' + tel + ')',
    esInvitado: true,
    secreto: tel.slice(-4)
  };
}

/** Lanza un error si el inventario está cerrado o ya venció. */
function validarVigencia_(filaSesion) {
  if (texto_(filaSesion[COL_SES.ESTADO]) === ESTADO_SESION.CERRADO) {
    throw errorApp_('CERRADO', 'Este inventario ya fue cerrado.');
  }
  if (sesionVencida_(filaSesion)) {
    throw errorApp_('CADUCADO', esAuditoria_(filaSesion)
      ? 'Esta auditoría venció (' + AJUSTES.HORAS_AUDITORIA + ' horas) y ya no se puede modificar.'
      : 'Este inventario caducó a la medianoche y ya no se puede modificar.');
  }
}

/** Productos de un inventario con todo su avance, en orden alfabético. */
function leerItemsSesion_(idSesion) {
  const mult = leerMultiplicadores_();
  return leerFilas_(hoja_(HOJAS.DETALLE), ENCABEZADOS.DETALLE.length)
    .filter((r) => texto_(r[COL_DET.SESION]) === idSesion)
    .map((r) => {
      const cod = codigo_(r[COL_DET.CODIGO]);
      return {
        idFila: texto_(r[COL_DET.ID]),
        producto: texto_(r[COL_DET.PRODUCTO]),
        codigo: cod,
        existencia: numero_(r[COL_DET.EXISTENCIA]) || 0,
        conteoInicial: numero_(r[COL_DET.CONTEO_INI]),
        conteoFinal: numero_(r[COL_DET.CONTEO_FIN]),
        sisFinal: numero_(r[COL_DET.SIS_FINAL]),
        veces: Number(r[COL_DET.VECES]) || 0,
        nota: texto_(r[COL_DET.NOTA]),
        estado: texto_(r[COL_DET.ESTADO]) || ESTADO_LINEA.PENDIENTE,
        orden: Number(r[COL_DET.ORDEN]) || 0,
        multiplicador: mult[cod] || null,
        codigoNuevo: codigo_(r[COL_DET.COD_NUEVO]),
        verificacion: texto_(r[COL_DET.VERIFICACION]),
        marca: texto_(r[COL_DET.MARCA]),
        detalleMarca: texto_(r[COL_DET.DET_MARCA]),
        nuevo: texto_(r[COL_DET.MARCA]) === MARCA.N || texto_(r[COL_DET.MARCA]) === MARCA.N_ANULADO
      };
    })
    .sort((a, b) => a.orden - b.orden);
}

/**
 * Códigos de los demás inventarios de la sucursal que están en la hoja
 * (los otros departamentos). Sirve para que el teléfono avise, sin
 * conexión, que un código escaneado pertenece a otro producto.
 * @return {Object<string,{p:string,d:string}>}  código (sin ceros a la izquierda) → producto y departamento
 */
function catalogoSucursal_(nombreSucursal, idSesionPropia) {
  const deptos = {};
  leerFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length).forEach((f) => {
    if (normalizar_(f[COL_SES.SUCURSAL]) === normalizar_(nombreSucursal) && texto_(f[COL_SES.ID]) !== idSesionPropia) {
      deptos[texto_(f[COL_SES.ID])] = texto_(f[COL_SES.TIPO]);
    }
  });
  const mapa = {};
  leerFilas_(hoja_(HOJAS.DETALLE), ENCABEZADOS.DETALLE.length).forEach((r) => {
    const depto = deptos[texto_(r[COL_DET.SESION])];
    if (depto === undefined) return;
    const marca = texto_(r[COL_DET.MARCA]);
    if (marca === MARCA.N_ANULADO) return;
    [codigo_(r[COL_DET.CODIGO]), codigo_(r[COL_DET.COD_NUEVO])].forEach((c) => {
      const limpio = c.replace(/^0+/, '');
      if (limpio && !mapa[limpio]) mapa[limpio] = { p: texto_(r[COL_DET.PRODUCTO]), d: depto };
    });
  });
  return mapa;
}

/** Mapa código → {empaque, unidades} desde 4_Multiplicadores. */
function leerMultiplicadores_() {
  const mapa = {};
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOJAS.MULTIPLICADORES);
  if (!hoja) return mapa;
  leerFilas_(hoja, ENCABEZADOS.MULTIPLICADORES.length).forEach((f) => {
    const cod = codigo_(f[0]);
    const unidades = numero_(f[3]);
    if (cod && unidades > 0) mapa[cod] = { empaque: texto_(f[2]) || 'Empaque', unidades: unidades };
  });
  return mapa;
}

/* ---------------------------------------------------------------------------
 *  Token de sesión
 *  Es una "credencial" firmada que el teléfono manda en cada sincronización.
 *  Vence a la medianoche del día en que se cargó el inventario.
 * ------------------------------------------------------------------------- */

/** Clave secreta para firmar tokens; se genera sola la primera vez. */
function secretoTokens_() {
  const props = PropertiesService.getScriptProperties();
  let secreto = props.getProperty('SECRETO_TOKENS');
  if (!secreto) {
    secreto = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SECRETO_TOKENS', secreto);
  }
  return secreto;
}

function firmar_(texto) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texto, secretoTokens_()));
}

function crearToken_(idSesion, empleado, fechaCarga) {
  const datos = Utilities.base64EncodeWebSafe(
    JSON.stringify({ s: idSesion, e: empleado, d: claveDia_(fechaCarga) }), Utilities.Charset.UTF_8
  );
  return datos + '.' + firmar_(datos);
}

/**
 * Verifica el token y devuelve la sesión con su número de fila.
 * Rechaza tokens alterados, inventarios cerrados, caducados o reasignados.
 */
function sesionDesdeToken_(token) {
  const partes = texto_(token).split('.');
  if (partes.length !== 2 || firmar_(partes[0]) !== partes[1]) {
    throw errorApp_('SESION_INVALIDA', 'Tu sesión no es válida. Vuelve a entrar al inventario.');
  }
  const datos = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(partes[0])).getDataAsString());

  const sesiones = leerFilas_(hoja_(HOJAS.SESIONES), ENCABEZADOS.SESIONES.length);
  const i = sesiones.findIndex((f) => texto_(f[COL_SES.ID]) === datos.s);
  if (i < 0) {
    throw errorApp_('NO_EXISTE', 'Este inventario ya no existe (caducó o fue cerrado).');
  }
  validarVigencia_(sesiones[i]);
  if (texto_(sesiones[i][COL_SES.EMPLEADO]) !== datos.e) {
    throw errorApp_('SESION_INVALIDA', 'Este inventario está asignado a otra persona.');
  }
  return { fila: i + 2, datos: sesiones[i] };
}

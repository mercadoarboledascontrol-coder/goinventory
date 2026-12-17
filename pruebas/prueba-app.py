"""
Prueba de punta a punta de la app en Chrome (simulando un teléfono).
Requiere: node pruebas/servidor-local.js corriendo.
Ejecutar: python3 pruebas/prueba-app.py
"""
import json, time, urllib.request, sys
from playwright.sync_api import sync_playwright, expect

API = 'http://localhost:8091/control'
APP = 'http://localhost:8090/'
errores = []
pasos = 0


def control(**datos):
    req = urllib.request.Request(API, data=json.dumps(datos).encode(), method='POST')
    return json.loads(urllib.request.urlopen(req).read())


def paso(nombre):
    global pasos
    pasos += 1
    print('  ✓ ' + nombre)


EXCEL = [['Departamento', 'Producto', 'Codigo', 'Existencia'],
         ['Refrescos', 'Coca Cola 600', '7501055300075', 30],
         ['Refrescos', 'agua natural 1L', '0007501', 12],
         ['Refrescos', 'Fanta 600', '7501055302', 2.5]]

pag = None
with sync_playwright() as p:
    nav = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=[
        '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'])
    ctx = nav.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True,
                          permissions=['camera'], service_workers='allow')
    def nueva_pagina():
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errores.append('pageerror: ' + str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errores.append('console: ' + m.text))
        pg.on('dialog', lambda d: d.accept())
        return pg

    def simular_ausencia(minutos):
        # Cierra la app, finge que pasó el tiempo y la vuelve a abrir.
        global pag
        pag.close()
        pag = nueva_pagina()
        pag.goto(APP + 'manifest.webmanifest')
        pag.evaluate("m => localStorage.setItem('goinv.ultimaActividad', JSON.stringify(Date.now() - m*60000))", minutos)
        pag.goto(APP)

    pag = nueva_pagina()
    T = lambda id: pag.locator('#' + id)

    def verificar(codigo):
        # Escanear producto -> escribir el código a mano en la ventana del escáner
        T('botonVerificar').click()
        expect(T('ventanaEscaner')).to_be_visible()
        T('campoCodigoManual').fill(codigo)
        T('botonCodigoManual').click()
        expect(T('ventanaEscaner')).to_be_hidden()
    print('App GoInventory (navegador)')

    # 1. Conectar sucursal
    pag.goto(APP)
    expect(T('pantallaSucursal')).to_be_visible()
    T('campoCodigo').fill('merca99')
    T('botonConectar').click()
    expect(T('aviso')).to_contain_text('no es válido')
    T('campoCodigo').fill('merca02')
    T('botonConectar').click()
    expect(T('listaInventarios')).to_contain_text('No hay inventarios cargados hoy')
    paso('conectar sucursal (código inválido y válido)')

    # 2. Subir Excel y actualizar
    control(accion='subir', sucursal=0, nombre='refrescos.xlsx', filas=EXCEL)
    T('botonActualizar').click()
    expect(T('listaInventarios')).to_contain_text('Refrescos')
    expect(T('listaInventarios')).to_contain_text('3 productos')
    T('listaInventarios').locator('.item-inventario').first.click()
    expect(T('bloqueQuien')).to_be_visible()
    T('campoEmpleado').select_option('Angel G')
    T('campoPin').fill('9999')
    T('botonEntrar').click()
    expect(T('aviso')).to_contain_text('PIN incorrecto')
    T('campoPin').fill('3671')
    T('botonEntrar').click()
    expect(T('pantallaConteo')).to_be_visible()
    expect(T('textoProducto')).to_have_text('agua natural 1L')
    expect(T('alertaDiferencia')).to_be_hidden()
    paso('importar al actualizar, PIN incorrecto y entrar al conteo')

    # 3a. Antes de contar hay que verificar el código
    expect(T('bloqueVerificar')).to_be_visible()
    expect(T('bloqueContar')).to_be_hidden()
    verificar('7501055300075')   # es de Coca Cola: código de otro producto
    expect(T('ventanaOtro')).to_be_visible()
    expect(T('otroProducto')).to_have_text('Coca Cola 600')
    T('botonOtroReescanear').click()
    expect(T('ventanaEscaner')).to_be_visible()
    expect(T('tituloEscaner')).to_contain_text('agua natural 1L')
    T('campoCodigoManual').fill('7501')
    T('botonCodigoManual').click()
    expect(T('aviso')).to_contain_text('Código correcto')
    expect(T('bloqueContar')).to_be_visible()
    expect(T('textoVerificacion')).to_have_text('✓ Código verificado')
    paso('verificar código: código de otro producto, escanear de nuevo y verificado (ceros a la izquierda)')

    # 3. Contar: coincide, empaques, diferencia, reconteo, confirmar
    T('campoConteo').fill('12')
    T('botonGuardar').click()
    expect(T('textoProducto')).to_have_text('Coca Cola 600')
    expect(T('bloqueContar')).to_be_hidden()
    verificar('7501055300075')
    expect(T('bloqueEmpaque')).to_be_visible()
    T('campoEmpaques').fill('1')
    T('campoSueltos').fill('2')
    expect(T('campoConteo')).to_have_value('26')
    T('botonGuardar').click()
    expect(T('alertaDiferencia')).to_be_visible()
    expect(T('textoEsperado')).to_have_text('30')
    expect(T('textoDiferencia')).to_have_text('-4')
    T('campoConteo').fill('28')
    T('botonGuardar').click()
    expect(T('textoDiferencia')).to_have_text('-2')
    expect(T('etiquetaEstado')).to_contain_text('recontado 1x')
    T('botonConfirmar').click()
    expect(T('textoProducto')).to_have_text('Fanta 600')
    paso('conteo a ciegas, empaques, reconteo y confirmar diferencia')

    # 4. Sin conexión: saltar y contar
    ctx.set_offline(True)
    expect(T('indicadorConexion')).to_have_text('Sin conexión')
    T('botonSaltar').click()
    expect(T('etiquetaEstado')).to_contain_text('SALTADO')
    # Diario: código que no es de ningún producto -> reporte de no listado obligatorio
    verificar('5550001')
    expect(T('ventanaNoListado')).to_be_visible()
    T('botonNlEnviar').click()
    expect(T('nlError')).to_contain_text('nombre del producto')
    T('campoNlNombre').fill('Fanta Uva 600')
    T('botonNlEnviar').click()
    expect(T('nlPaso2')).to_be_visible()
    T('botonNlSinCodigo').click()
    expect(T('ventanaNoListado')).to_be_hidden()
    expect(T('textoVerificacion')).to_have_text('Sin código de barras')
    T('campoConteo').fill('1')
    T('botonGuardar').click()
    T('botonConfirmar').click()
    expect(T('aviso')).to_contain_text('Contaste todos')
    expect(T('textoProgreso')).to_have_text('3 de 3 contados')
    expect(T('textoPendientesSync')).to_contain_text('por subir')
    paso('trabajar sin conexión (saltar, contar, confirmar)')

    # 5. Cerrar y reabrir la app sin conexión: retoma donde estaba
    pag.reload()
    expect(T('pantallaConteo')).to_be_visible()
    expect(T('textoProgreso')).to_have_text('3 de 3 contados')
    expect(T('textoProducto')).to_have_text('Fanta 600')
    paso('reabrir sin conexión retoma el inventario (app guardada en el teléfono)')

    # 6. Más de 10 minutos fuera: pide PIN
    simular_ausencia(11)
    expect(T('pantallaBloqueo')).to_be_visible()
    T('campoDesbloqueo').fill('1234')
    T('botonDesbloquear').click()
    expect(T('aviso')).to_contain_text('PIN incorrecto')
    T('campoDesbloqueo').fill('3671')
    T('botonDesbloquear').click()
    expect(T('pantallaConteo')).to_be_visible()
    paso('bloqueo con PIN tras 10 minutos (sin conexión)')

    # 7. Escáner y búsqueda
    T('botonEscanear').click()
    expect(T('ventanaEscaner')).to_be_visible()
    pag.wait_for_timeout(2500)
    camara_ok = pag.locator('#visorCamara video').count() > 0
    T('campoCodigoManual').fill('07501055300075')
    T('botonCodigoManual').click()
    expect(T('ventanaEscaner')).to_be_hidden()
    expect(T('textoProducto')).to_have_text('Coca Cola 600')
    T('botonEscanear').click()
    T('campoCodigoManual').fill('999')
    T('botonCodigoManual').click()
    expect(T('aviso')).to_contain_text('no está en este inventario')
    T('botonBuscar').click()
    pag.locator('#ventanaBuscar [data-filtro="DIFERENCIA"]').click()
    expect(T('resultadosBuscar').locator('.resultado')).to_have_count(2)
    T('campoBuscar').fill('agua')
    pag.locator('#ventanaBuscar [data-filtro="TODOS"]').click()
    T('resultadosBuscar').locator('.resultado').first.click()
    expect(T('textoProducto')).to_have_text('agua natural 1L')
    paso('escáner (cámara %s), código manual con ceros y búsqueda' % ('encendida' if camara_ok else 'NO encendió'))
    if not camara_ok:
        errores.append('La cámara simulada no se mostró en el visor')

    # 8. Volver la conexión: se sube todo
    ctx.set_offline(False)
    pag.evaluate("window.dispatchEvent(new Event('online'))")
    expect(T('textoPendientesSync')).to_have_text('✓ Todo subido', timeout=15000)
    est = control()
    coca = [f for f in est['detalle'] if f[2] == 'Coca Cola 600'][0]
    assert coca[5] == 26 and coca[6] == 28 and coca[10] == 1 and coca[12] == 'DIFERENCIA', coca
    assert coca[16] == 'ESCANEADO', coca
    eventos = sorted(b[6] for b in est['bitacora'])
    assert eventos == ['CODIGO_DE_OTRO', 'CONFIRMA_DIFERENCIA', 'CONFIRMA_DIFERENCIA', 'CONTEO_CON_DIFERENCIA', 'CONTEO_CON_DIFERENCIA',
                       'NO_LISTADO', 'RECONTEO', 'SIN_CODIGO'], eventos
    assert any(r[1] == 'NO_LISTADO' and 'Fanta Uva 600' in r[6] and '5550001' in r[6] for r in est['reportes']), est['reportes']
    paso('al recuperar conexión sube conteos, verificaciones e historial sin duplicar; el no listado llega a 5_Reportes')

    # 9. Revisión en caja y cierre
    T('botonIrCaja').click()
    expect(T('pantallaCaja')).to_be_visible()
    expect(T('listaCaja').locator('.item-caja')).to_have_count(2)
    expect(T('listaCaja').locator('.resultado-caja').nth(1)).to_have_text('')
    T('botonCerrar').click()
    expect(T('aviso')).to_contain_text('Completa la revisión')
    sis = T('listaCaja').locator('[data-caja="sis"]')
    nota = T('listaCaja').locator('[data-caja="nota"]')
    sis.nth(0).fill('27'); sis.nth(0).blur()
    expect(T('listaCaja')).to_contain_text('Se vendieron 3 · Resultado: Sobran 1')
    sis.nth(1).fill('3'); sis.nth(1).blur()
    expect(T('listaCaja')).to_contain_text('Escribe una nota')
    nota.nth(1).fill('Entró mercancía'); nota.nth(1).blur()
    expect(T('listaCaja')).to_contain_text('Entraron 0.5 · Resultado: Faltan 2')
    ctx.set_offline(True)
    pag.evaluate("window.dispatchEvent(new Event('offline'))")
    expect(T('botonCerrar')).to_be_disabled()
    expect(T('textoRequisitoCierre')).to_contain_text('Necesitas internet')
    ctx.set_offline(False)
    pag.evaluate("window.dispatchEvent(new Event('online'))")
    expect(T('botonCerrar')).to_be_enabled()
    T('botonCerrar').click()
    expect(T('pantallaListo')).to_be_visible(timeout=15000)
    expect(T('textoResultadoCierre')).to_contain_text('Refrescos - Angel G')
    expect(T('textoResultadoCierre')).to_contain_text('Enviado a jefe1@ejemplo.com')
    est = control()
    assert not any(f[1] == 'Vistas' for f in est['sesiones']), est['sesiones']
    pdf = [x for x in est['pdfs'] if x['nombre'].startswith('Refrescos')][0]
    assert 'Entró mercancía' in pdf['html'] and 'Sobran 1' in pdf['html'] and 'Faltan 2' in pdf['html']
    assert 'Fanta Uva 600' in pdf['html'] and 'Productos no listados reportados' in pdf['html']
    assert pag.evaluate("localStorage.getItem('goinv.inventario')") is None
    paso('revisión en caja (nota obligatoria), cierre con PDF y correo; teléfono limpio')

    # 10. Invitado + caducidad
    T('botonInicio').click()
    control(accion='subir', sucursal=0, nombre='botanas.xlsx', filas=[['Departamento', 'Producto', 'Codigo', 'Existencia'],
                                                                     ['Botanas', 'Ruffles', '111', 5], ['Botanas', 'Doritos', '222', 3]])
    T('botonActualizar').click()
    expect(T('listaInventarios')).to_contain_text('Botanas')
    T('listaInventarios').locator('.item-inventario').first.click()
    pag.locator('#bloqueQuien [data-modo="INVITADO"]').click()
    T('campoNombre').fill('Ana López')
    T('campoTelefono').fill('6641234567')
    T('botonEntrar').click()
    expect(T('aviso')).to_contain_text('nombre completo')
    T('campoNombre').fill('Ana López Pérez')
    T('botonEntrar').click()
    expect(T('pantallaConteo')).to_be_visible()
    expect(T('barraSub')).to_contain_text('Invitado - Ana López Pérez (6641234567)')
    # Otro teléfono no puede tomarlo
    otro = nav.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True)
    pag2 = otro.new_page()
    pag2.goto(APP)
    pag2.locator('#campoCodigo').fill('MERCA02')
    pag2.locator('#botonConectar').click()
    expect(pag2.locator('#listaInventarios')).to_contain_text('Lo cuenta: Invitado - Ana López Pérez')
    pag2.locator('.item-inventario').first.click()
    pag2.locator('#campoPin').fill('3671')
    pag2.locator('#botonEntrar').click()
    expect(pag2.locator('#aviso')).to_contain_text('ya lo está contando')
    otro.close()
    # Bloqueo de invitado pide los últimos 4 dígitos
    simular_ausencia(11)
    expect(T('textoBloqueo')).to_contain_text('últimos 4 dígitos')
    T('campoDesbloqueo').fill('4567')
    T('botonDesbloquear').click()
    expect(T('pantallaConteo')).to_be_visible()
    paso('invitado: validación, asignación exclusiva y desbloqueo con teléfono')

    verificar('222')
    T('campoConteo').fill('4')
    T('botonGuardar').click()
    control(accion='horas', horas=24)
    pag.wait_for_timeout(2500)
    expect(T('aviso')).to_contain_text('caducó', timeout=10000)
    expect(T('pantallaInventarios')).to_be_visible()
    assert pag.evaluate("localStorage.getItem('goinv.inventario')") is None
    control(accion='nocturna')
    est = control()
    assert any(x['nombre'].startswith('INCOMPLETO - Botanas - Invitado Ana López Pérez') for x in est['pdfs']), [x['nombre'] for x in est['pdfs']]
    paso('caducidad: el teléfono descarta el inventario y se genera el PDF incompleto')

    # 11. Ayuda en cada pantalla
    T('botonAyuda').click()
    expect(T('tituloAyuda')).to_have_text('Elegir inventario')
    expect(T('textoVersion')).to_contain_text('GoInventory 2.1.0')
    pag.locator('[data-cerrar="ventanaAyuda"]').click()
    paso('botón de ayuda')

    sw = pag.evaluate("navigator.serviceWorker.getRegistrations().then(r => r.length)")
    assert sw == 1, 'service worker no registrado'
    paso('service worker registrado (app instalable y sin conexión)')

    pag.screenshot(path='/tmp/final.png')
    nav.close()

if errores:
    print('\nERRORES EN CONSOLA:\n  ' + '\n  '.join(errores))
    sys.exit(1)
print('\n%d pruebas de la app correctas' % pasos)

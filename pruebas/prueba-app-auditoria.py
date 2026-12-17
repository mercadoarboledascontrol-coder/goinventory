"""
Prueba en el navegador de lo nuevo en la versión 2.1: auditoría ([C], [N],
causas de no encontrados, cierre con hoja editable) y reportes (botón "!"
y reporte automático de errores con imagen de la pantalla).
Requiere: node pruebas/servidor-local.js corriendo.
Ejecutar: python3 pruebas/prueba-app-auditoria.py
"""
import json, sys, urllib.request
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


EXCEL_AUD = [['Departamento', 'Producto', 'Codigo', 'Existencia'],
             ['Refrescos', 'Coca Cola 600', '7501055300075', 12],
             ['Refrescos', 'Sprite 600', '7501055301', 0],
             ['Refrescos', 'Manzanita 600', '0007504', 4],
             ['Refrescos', 'Squirt 600', '7501055303', 2],
             ['Botanas', 'Ruffles', '75010001', 3]]

with sync_playwright() as p:
    nav = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=[
        '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'])
    ctx = nav.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True,
                          permissions=['camera'], service_workers='allow')
    pag = ctx.new_page()
    esperados = ['Fallo de prueba XYZ']
    pag.on('pageerror', lambda e: any(x in str(e) for x in esperados) or errores.append('pageerror: ' + str(e)))
    pag.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errores.append('console: ' + m.text))
    pag.on('dialog', lambda d: d.accept())
    T = lambda id: pag.locator('#' + id)

    def verificar(codigo):
        T('botonVerificar').click()
        expect(T('ventanaEscaner')).to_be_visible()
        T('campoCodigoManual').fill(codigo)
        T('botonCodigoManual').click()
        expect(T('ventanaEscaner')).to_be_hidden()

    print('App GoInventory 2.1 · auditoría y reportes (navegador)')

    # 1. Cargar auditoría y entrar
    pag.goto(APP)
    T('campoCodigo').fill('MERCA01')
    T('botonConectar').click()
    expect(T('pantallaInventarios')).to_be_visible()
    control(accion='subir', sucursal=1, nombre='auditoria.xlsx', filas=EXCEL_AUD, auditoria=True)
    T('botonActualizar').click()
    item = T('listaInventarios').locator('.item-inventario', has_text='Refrescos')
    expect(item).to_contain_text('AUDITORÍA · vence')
    expect(item).to_contain_text('4 productos')
    item.click()
    T('campoPin').fill('1532')
    T('botonEntrar').click()
    expect(T('pantallaConteo')).to_be_visible()
    expect(T('barraSub')).to_contain_text('AUDITORÍA')
    expect(T('botonAgregarN')).to_be_visible()
    expect(T('textoProducto')).to_have_text('Coca Cola 600')
    paso('la auditoría aparece marcada con su vencimiento y se entra en modo auditoría')

    # 2. Código de un producto de otro departamento
    verificar('75010001')
    expect(T('ventanaOtro')).to_be_visible()
    expect(T('otroProducto')).to_have_text('Ruffles')
    expect(T('otroDepartamento')).to_contain_text('Botanas')
    T('botonOtroReescanear').click()
    T('campoCodigoManual').fill('7501055300075')
    T('botonCodigoManual').click()
    T('campoConteo').fill('12')
    T('botonGuardar').click()
    expect(T('textoProducto')).to_have_text('Manzanita 600')
    paso('avisa que el código es de un producto de otro departamento (sin conexión al servidor)')

    # 3. Código corregido [C]
    verificar('0007509')
    expect(T('ventanaNoCoincide')).to_be_visible()
    expect(T('ncRegistrado')).to_have_text('0007504')
    T('botonNcCorregir').click()
    expect(T('textoVerificacion')).to_have_text('Código corregido [C]: 0007509')
    T('campoConteo').fill('4')
    T('botonGuardar').click()
    expect(T('textoProducto')).to_have_text('Sprite 600')
    T('botonSaltar').click()
    expect(T('textoProducto')).to_have_text('Squirt 600')
    paso('código que no coincide: se corrige [C] y se cuenta')

    # 4. Producto no listado [N] desde "no coincide"
    verificar('0007777')
    T('botonNcEsOtro').click()
    expect(T('ventanaAgregarN')).to_be_visible()
    expect(T('campoNCodigo')).to_have_value('0007777')
    T('botonNGuardar').click()
    expect(T('nError')).to_contain_text('nombre')
    T('campoNNombre').fill('Squirt Toronja 600')
    T('campoNCantidad').fill('6')
    T('botonNGuardar').click()
    expect(T('ventanaAgregarN')).to_be_hidden()
    expect(T('textoProducto')).to_have_text('Squirt 600')
    expect(T('bloqueVerificar')).to_be_visible()
    expect(T('textoProgreso')).to_contain_text('1 [N]')
    # Un [N] con código que ya existe se rechaza
    T('botonAgregarN').click()
    T('campoNNombre').fill('Coca repetida')
    T('campoNCodigo').fill('7501055300075')
    T('campoNCantidad').fill('1')
    T('botonNGuardar').click()
    expect(T('nError')).to_contain_text('Coca Cola 600')
    pag.locator('[data-cerrar="ventanaAgregarN"]').click()
    T('botonSaltar').click()
    # Ir a producto con el código del [N]
    T('botonEscanear').click()
    T('campoCodigoManual').fill('7777')
    T('botonCodigoManual').click()
    expect(T('etiquetaEstado')).to_contain_text('NO LISTADO [N]')
    expect(T('campoConteo')).to_have_value('6')
    paso('producto no listado [N]: nombre obligatorio, código repetido rechazado y se encuentra al escanearlo')

    # 5. Revisión: causas de no encontrados
    T('botonIrCaja').click()
    expect(T('pantallaCaja')).to_be_visible()
    expect(T('bloqueNoEncontrados')).to_be_visible()
    expect(T('listaNoEncontrados').locator('.item-noenc')).to_have_count(2)
    expect(T('textoRequisitoCierre')).to_contain_text('Falta indicar por qué')
    T('botonCerrar').click()
    expect(T('aviso')).to_contain_text('Indica por qué')
    sprite = T('listaNoEncontrados').locator('.item-noenc', has_text='Sprite 600')
    sprite.locator('input[value="D"]').check()
    squirt = T('listaNoEncontrados').locator('.item-noenc', has_text='Squirt 600')
    squirt.locator('input[value="OTRO_NOMBRE"]').check()
    squirt = T('listaNoEncontrados').locator('.item-noenc', has_text='Squirt 600')
    squirt.locator('select').select_option('Squirt Toronja 600')
    expect(T('listaNoEncontrados').locator('.item-noenc.listo')).to_have_count(2)
    expect(T('textoRequisitoCierre')).to_have_text('')
    paso('no encontrados: causa obligatoria (descontinuado [D] y con otro nombre ligado al [N])')

    # 6. Cerrar
    T('botonCerrar').click()
    expect(T('pantallaListo')).to_be_visible(timeout=20000)
    expect(T('textoResultadoCierre')).to_contain_text('AUDITORIA - Refrescos')
    est = control()
    det = [f for f in est['detalle'] if f[2] in ('Squirt Toronja 600', 'Sprite 600', 'Squirt 600', 'Manzanita 600')]
    marca = {f[2]: (f[17], f[18], f[15]) for f in det}
    assert marca['Sprite 600'][0] == 'D', marca
    assert marca['Squirt 600'][:2] == ('OTRO_NOMBRE', 'Squirt Toronja 600'), marca
    assert marca['Squirt Toronja 600'][0] == 'N', marca
    assert marca['Manzanita 600'][2] == '0007509', marca
    assert est['hojasEditables'] >= 1
    correo = [c for c in est['correos'] if c['subject'] and c['subject'].startswith('Auditoría: AUDITORIA - Refrescos')][0]
    assert correo['adjuntos'] == 2, correo
    paso('cierre de auditoría: datos en la hoja maestra, hoja editable y correo con PDF + .xlsx')

    # 7. Botón "!" con imagen de la pantalla
    T('botonReportar').click()
    expect(T('ventanaReporte')).to_be_visible(timeout=10000)
    expect(T('vistaCaptura')).to_be_visible()
    assert pag.evaluate("document.getElementById('vistaCaptura').src.startsWith('data:image/jpeg')")
    T('botonEnviarReporte').click()
    expect(T('repError')).to_be_visible()
    pag.locator('#ventanaReporte [data-tiporep="MEJORA"]').click()
    T('campoReporte').fill('Sería útil ver el total de [N] en el inicio')
    T('botonEnviarReporte').click()
    expect(T('aviso')).to_contain_text('Reporte enviado', timeout=10000)
    est = control()
    rep = [r for r in est['reportes'] if r[1] == 'MEJORA'][0]
    assert 'total de [N]' in rep[6] and rep[8].startswith('https://drive.google.com/'), rep
    paso('botón "!": reporte de mejora con imagen de la pantalla guardada en Drive')

    # 8. Reporte sin conexión: se guarda y se manda al volver
    ctx.set_offline(True)
    pag.evaluate("window.dispatchEvent(new Event('offline'))")
    T('botonReportar').click()
    expect(T('ventanaReporte')).to_be_visible(timeout=10000)
    T('campoReporte').fill('La cámara se tardó en abrir sin internet')
    T('botonEnviarReporte').click()
    expect(T('aviso')).to_contain_text('Se enviará solo cuando haya internet')
    assert pag.evaluate("JSON.parse(localStorage.getItem('goinv.reportes')).length") == 1
    ctx.set_offline(False)
    pag.evaluate("window.dispatchEvent(new Event('online'))")
    pag.wait_for_function("JSON.parse(localStorage.getItem('goinv.reportes') || '[]').length === 0", timeout=15000)
    est = control()
    assert any('se tardó en abrir' in r[6] for r in est['reportes'])
    paso('reporte sin conexión: se guarda en el teléfono y se envía al volver internet')

    # 9. Error inesperado: reporte automático con imagen
    pag.evaluate("setTimeout(() => { throw new Error('Fallo de prueba XYZ'); }, 0)")
    pag.wait_for_function("JSON.parse(localStorage.getItem('goinv.reportes') || '[]').length === 0", timeout=15000)
    pag.wait_for_timeout(1500)
    est = control()
    err = [r for r in est['reportes'] if r[1] == 'ERROR' and 'Fallo de prueba XYZ' in r[6]]
    assert len(err) == 1, est['reportes']
    assert err[0][8].startswith('https://drive.google.com/'), err[0]
    assert 'pila' in err[0][7] and 'Mozilla' in err[0][7], err[0][7][:200]
    assert err[0][5] == 'pantallaListo', err[0]
    # El mismo error repetido enseguida no se vuelve a mandar
    pag.evaluate("setTimeout(() => { throw new Error('Fallo de prueba XYZ'); }, 0)")
    pag.wait_for_timeout(2500)
    est = control()
    assert len([r for r in est['reportes'] if 'Fallo de prueba XYZ' in r[6]]) == 1
    paso('error inesperado: reporte automático con imagen y datos técnicos, sin repetirse')

    pag.screenshot(path='/tmp/auditoria-final.png')
    nav.close()

if errores:
    print('\nERRORES EN CONSOLA:\n  ' + '\n  '.join(errores))
    sys.exit(1)
print('\n%d pruebas de auditoría y reportes en la app correctas' % pasos)

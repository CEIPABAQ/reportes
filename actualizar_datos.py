"""
Actualiza datos.js con una o varias exportaciones de Aircall.

Uso:
    pip install pandas openpyxl
    python actualizar_datos.py exportacion_grande.xlsx dia_24.xlsx dia_25.xlsx ...

Une los archivos nuevos al historial acumulado (historial_llamadas.csv.gz, local y fuera
de GitHub), quita las llamadas repetidas (mismo "call id") y genera datos.js en la misma
carpeta. Luego sube datos.js a GitHub.
Cada día basta con pasar el Excel nuevo: lo anterior ya está en el historial. Si el historial
se pierde, vuelve a pasar todos los Excel de una vez y se reconstruye.

Después cruza las llamadas salientes con el CRM y genera crm.js (pestaña CRM). Para eso usa
la skill crm-ceipa de este computador; si el CRM no responde, datos.js se actualiza igual y
crm.js queda como estaba. Con --sin-crm se salta el cruce.

Reglas: conectada = answered Yes; efectiva = conectada con cualquier etiqueta que diga
"Contactado" (incluye "no puede hablar" y "familiar"), sin importar la duración.
Llamadas de campaña (etiqueta "Outbound Campaign") que la asesora no tipificó: son conectadas solo si
Aircall las marca como contestadas (answered Yes), y efectivas si además duraron más de CAMPANA_SEG
segundos en conversación (sin el timbre). Las no contestadas quedan como no conectadas.
Si la asesora sí puso una tipificación (Cuelga, Sin contestar, Contactado...), manda esa.
Cada llamada guarda su campaña (columna "outbound campaign") para la pestaña Campañas.
Posgrados: Lina Beleno y Ana Isabel Zambrano Avendano; el resto, Pregrados.
No se incluye a quien esté en EXCLUIR (por ejemplo, coordinadoras).
"""
import json, sys, os
import pandas as pd
import crm_sync
from crm_sync import cifrar  # mismo cifrado para Aircall y el CRM: solo dígitos con indicativo

POSGRADOS = {'Lina Beleno', 'Ana Isabel Zambrano Avendano'}
# Activadoras: van en su propia pestaña y no se cuentan en las demás. Se reconocen por apellido y las
# primeras letras del nombre, sin tildes, así "Katherin Garay" o "María Pacheco Pérez" también entran.
ACTIVADORAS = ['Maria Pacheco', 'Alison Villalba', 'Katherine Garay']


def _sin_tildes(s):
    import unicodedata
    return ''.join(c for c in unicodedata.normalize('NFD', str(s).lower()) if unicodedata.category(c) != 'Mn')


def es_activadora(nombre):
    palabras = _sin_tildes(nombre).split()
    for a in ACTIVADORAS:
        t = _sin_tildes(a).split()
        if t[-1] in palabras and any(p[:4] == t[0][:4] for p in palabras):
            return True
    return False


def equipo_de(nombre):
    return 'Activadoras' if es_activadora(nombre) else ('Posgrados' if nombre in POSGRADOS else 'Pregrados')
EXCLUIR = {'Bleidys Torres', 'Karina Hernandez'}  # no entran en los reportes
# Nombres mal escritos en Aircall: se corrigen al leer, antes de asignar equipo y cruzar con el CRM
CORREGIR_NOMBRES = {'Alison Villlalba': 'Alison Villalba', 'katherin Garay': 'Katherine Garay',
                    'katherine Garay': 'Katherine Garay'}


CARPETA = os.path.dirname(os.path.abspath(__file__))
# Historial acumulado de todas las llamadas cargadas. Es local: está en .gitignore y no se sube.
# Guarda solo las columnas que usa el panel y el número del cliente cifrado (sha256).
HISTORIAL = os.path.join(CARPETA, 'historial_llamadas.csv.gz')
COLUMNAS = ['call id (internal)', 'call start time', 'answered', 'tags', 'direction', 'user', 'customer number', 'duration (in call)', 'outbound campaign']
CAMPANA = 'Outbound Campaign'
CAMPANA_SEG = 10  # una llamada de campaña sin tipificar es efectiva si dura MÁS de estos segundos en conversación


NUMEROS_REALES = {}  # cifrado -> número real, solo de los Excel de esta corrida (para la lista local de no encontrados)


def leer_excel(path):
    df = pd.read_excel(path, dtype={'customer number': str}).reindex(columns=COLUMNAS).copy()
    for n in df['customer number'].dropna().unique():
        NUMEROS_REALES[cifrar(n)] = n
    df['customer number'] = df['customer number'].map(cifrar)
    df['call id (internal)'] = df['call id (internal)'].astype(str)
    df['call start time'] = pd.to_datetime(df['call start time']).dt.strftime('%Y-%m-%d %H:%M:%S')
    return df


def leer(paths):
    partes = []
    if os.path.exists(HISTORIAL):
        partes.append(pd.read_csv(HISTORIAL, dtype=str, keep_default_na=False).replace({'': None}))
    partes += [leer_excel(p) for p in paths]
    df = pd.concat(partes, ignore_index=True)
    antes = len(df)
    df = df.drop_duplicates(subset='call id (internal)', keep='last').reset_index(drop=True)
    repetidas = antes - len(df)
    df.to_csv(HISTORIAL, index=False, compression='gzip')
    excluidas = int(df.user.isin(EXCLUIR).sum())
    df = df[~df.user.isin(EXCLUIR)].copy()
    df['user'] = df.user.replace(CORREGIR_NOMBRES)
    return df, repetidas, excluidas


def construir(df):
    df['t'] = pd.to_datetime(df['call start time'])
    df = df.sort_values(['t', 'call id (internal)']).reset_index(drop=True)
    df['y'] = df.answered.eq('Yes')
    tg = df.tags.fillna('')
    eff = df.y & tg.str.contains('Contactado')
    # Campaña sin tipificar: solo trae "Outbound Campaign" (y quizá "Local Presence"); se decide por la duración
    sin_tip = tg.map(lambda t: not [x for x in (s.strip() for s in t.split(',')) if x and x not in (CAMPANA, 'Local Presence')])
    dur = pd.to_numeric(df.get('duration (in call)'), errors='coerce').fillna(0) if 'duration (in call)' in df else 0
    camp_st = tg.str.contains(CAMPANA) & sin_tip  # campaña sin tipificar: se decide por la duración
    eff = eff | (df.y & camp_st & (dur > CAMPANA_SEG))
    df['c'] = 'no'; df.loc[df.y, 'c'] = 'auto'; df.loc[eff, 'c'] = 'efec'
    def tip(t):
        # La etiqueta de campaña no es una tipificación: manda la que haya puesto la asesora, aunque venga después
        todas = [x.strip() for x in str(t).split(',') if x.strip() and x.strip() != 'Local Presence']
        p = [x for x in todas if x != CAMPANA]
        return p[0] if p else (CAMPANA if todas else 'Solo Local Presence')
    df['tip'] = tg.map(tip)
    # Campaña de Aircall (columna "outbound campaign"): nombre sin espacios repetidos; -1 = sin campaña
    camp = df['outbound campaign'].fillna('').astype(str).str.split().str.join(' ') if 'outbound campaign' in df else pd.Series('', index=df.index)
    con = camp[camp != '']
    campanas = con.groupby(con).apply(lambda s: df.t[s.index].min()).sort_values().index.tolist() if len(con) else []
    df['ca'] = camp.map({c: k for k, c in enumerate(campanas)}).fillna(-1).astype(int)
    df['ds'] = (dur * df.y).astype(int) if not isinstance(dur, int) else 0  # segundos en conversación
    o = df.direction.eq('outbound')
    df['i'] = 0; df['p'] = 0
    oo = df[o].copy()
    oo['i'] = oo.groupby('customer number').cumcount() + 1
    prev = oo.groupby('customer number')['y'].cumsum() - oo['y'].astype(int)
    oo['p'] = (oo.y & (prev == 0)).astype(int)
    df.loc[o, 'i'] = oo['i'].clip(upper=5); df.loc[o, 'p'] = oo['p']
    df['f'] = df.t.dt.strftime('%Y-%m-%d'); df['h'] = df.t.dt.hour
    df['d'] = df.direction.map({'outbound': 's', 'inbound': 'e'})
    asesoras = sorted(df.user.unique()); tips = df.tip.value_counts().index.tolist()
    df['ai'] = df.user.map({a: k for k, a in enumerate(asesoras)}); df['ti'] = df.tip.map({t: k for k, t in enumerate(tips)})
    g = df.groupby(['f', 'h', 'ai', 'd', 'c', 'ti', 'i', 'p', 'ca']).agg(n=('t', 'size'), ds=('ds', 'sum')).reset_index()
    datos = {'columnas': ['fecha', 'hora', 'asesora', 'direccion', 'clase', 'tipificacion', 'intento', 'primer_contacto', 'llamadas', 'campana', 'segundos'],
             'asesoras': [{'nombre': a, 'equipo': equipo_de(a)} for a in asesoras],
             'tipificaciones': tips,
             'campanas': campanas,
             'filas': g[['f', 'h', 'ai', 'd', 'c', 'ti', 'i', 'p', 'n', 'ca', 'ds']].values.tolist()}
    return datos, df


def cruzar_crm(datos, df):
    salientes = df[df.d == 's']
    try:
        indice, detalle, cuando, leads, portal = crm_sync.sincronizar(set(salientes['customer number']))
        crm_sync.construir(salientes, [a['nombre'] for a in datos['asesoras']], indice, detalle, cuando, leads, NUMEROS_REALES, portal)
    except Exception as e:  # el panel de llamadas no depende del CRM
        print(f'\nAVISO: no se pudo cruzar con el CRM; crm.js queda como estaba.\n{e}')


def main(paths, out, con_crm=True):
    df, repetidas, excluidas = leer(paths)
    datos, df = construir(df)
    with open(out, 'w', encoding='utf-8') as fh:
        fh.write('/* Datos del panel: llamadas de Aircall agrupadas. Sin números de clientes. */\nwindow.DATOS = ')
        fh.write(json.dumps(datos, ensure_ascii=False, separators=(',', ':')))
        fh.write(';\n')
    print(f'Listo: {len(df)} llamadas, del {df.f.min()} al {df.f.max()}, {len(datos["asesoras"])} asesoras '
          f'({repetidas} repetidas quitadas, {excluidas} de personas excluidas) -> {out}')
    if con_crm:
        cruzar_crm(datos, df)
    sellar_index()
    return datos, df


def sellar_index():
    """Pone en index.html una versión nueva para datos.js y crm.js, así ningún navegador muestra los datos viejos."""
    import re, time
    ruta = os.path.join(CARPETA, 'index.html')
    if not os.path.exists(ruta):
        return
    with open(ruta, encoding='utf-8') as fh:
        html = fh.read()
    sello = time.strftime('%Y%m%d%H%M')
    nuevo = re.sub(r'src="(datos|crm)\.js(\?v=[^"]*)?"', lambda m: f'src="{m.group(1)}.js?v={sello}"', html)
    if nuevo != html:
        with open(ruta, 'w', encoding='utf-8') as fh:
            fh.write(nuevo)


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args and not os.path.exists(HISTORIAL):
        sys.exit('Uso: python actualizar_datos.py exportacion1.xlsx [exportacion2.xlsx ...] [--sin-crm]\n'
                 'Sin archivos, vuelve a generar datos.js y crm.js con el historial (sirve para refrescar el CRM).')
    main(args, os.path.join(CARPETA, 'datos.js'), con_crm='--sin-crm' not in sys.argv)

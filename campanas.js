/* ---------- Pestaña Campañas: resumen y comparativo de las campañas de Aircall (columna "outbound campaign") ---------- */
/* Usa las utilidades de app.js y crm_panel.js (dash, medir, agrupar, cuerpo, GRUPO_AIR, COL_AIR); se carga después de ellos.
   Toma los filtros de arriba (fecha, semanas, núcleos, equipos, asesoras). A diferencia de las demás pestañas, aquí
   sí entran las activadoras, porque también llaman en las campañas. */
const CAMP_SIN_TIP = 'Outbound Campaign';  // lo que queda como tipificación cuando la asesora no eligió ninguna
const CAMP_MIN = 20;                       // llamadas mínimas para entrar en las tablas (salvo que se marque en el filtro)
const campHora = h => `${String(h).padStart(2, '0')}:00`;
const campFechas = fs => !fs.length ? '' : fs[0] === fs[fs.length - 1] ? fCorto(fs[0]) : `${fCorto(fs[0])} – ${fCorto(fs[fs.length - 1])}`;
const campDiv = (a, b) => b ? a / b : null;
const ent = v => n0(v);  // cantidades que no se suman en el total (días, asesoras): la fila Total queda vacía

// Resultado de cada llamada de campaña, igual para las filas de datos.js y las del cruce con el CRM
function campResultado(clase, tip) {
  const c = typeof clase === 'number' ? clase : clase === 'Efectiva' ? 2 : clase === 'Automática' ? 1 : 0;
  if (tip === CAMP_SIN_TIP) return c === 2 ? 'Sin tipificar · más de 10 s (efectiva)' : c === 1 ? 'Sin tipificar · 10 s o menos (automática)' : 'Sin tipificar · no conectada';
  return tl(tip) + (c === 0 ? '' : c === 2 ? ' · efectiva' : ' · automática');
}

function medirCamp(rs, conFechas) {
  const m = medir(rs);
  let sin_tip = 0, segundos = 0; const dias = new Set(), ases = new Set(), horas = new Set();
  for (const r of rs) {
    if (r.clase !== 'No contestada' && r.tipificacion === CAMP_SIN_TIP) sin_tip += r.llamadas;
    segundos += r.segundos || 0; dias.add(r.fecha); ases.add(r.asesora); horas.add(r.hora);
  }
  const o = {llamadas: m.llamadas, conectadas: m.conectadas, efectivas: m.efectivas, sin_tip, segundos,
    pct_conect: m.pct_conect, pct_efec: m.pct_efec, efec_conect: campDiv(m.efectivas, m.conectadas),
    dur_prom: campDiv(segundos, m.conectadas), pct_sin_tip: campDiv(sin_tip, m.conectadas)};
  if (conFechas) {
    const fs = [...dias].sort(), hs = [...horas].sort((a, b) => a - b);
    Object.assign(o, {fechas: campFechas(fs), franja: hs.length ? `${campHora(hs[0])} – ${campHora(hs[hs.length - 1] + 1)}` : '', dias: dias.size, asesoras: ases.size, desde: fs[0], hasta: fs[fs.length - 1]});
  }
  return o;
}

/* ======== Cálculos ======== */
dash.calc('camp_base0', {inputs: ['filtro_camp'], title: 'Salientes con los filtros de arriba', fn: f => f.filter(r => r.direccion === 'Saliente')});
// Filtro de asesoras propio de esta pestaña (parámetro camp_as): se suma al de asesoras de arriba
dash.calc('camp_base', {
  inputs: ['camp_base0'], title: 'Salientes con los filtros de arriba y las asesoras elegidas en Campañas',
  fn: b => { const as = lista(dash.params().camp_as); return as.length ? b.filter(r => as.includes(r.asesora)) : b; }
});
dash.calc('camp_tabla', {
  inputs: ['camp_base'], title: 'Indicadores por campaña',
  description: 'Una fila por campaña de Aircall (las marcadas en el filtro de campañas, o todas las de 20 llamadas o más), de mejor a peor eficiencia.',
  fn: base => {
    const sel = lista(dash.params().camp);
    return [...agrupar(base.filter(r => r.campana && (!sel.length || sel.includes(r.campana))), 'campana')]
      .map(([c, rs]) => ({campana: c, ...medirCamp(rs, true)}))
      .filter(f => sel.length || f.llamadas >= CAMP_MIN)
      .sort((a, b) => (b.pct_efec || 0) - (a.pct_efec || 0) || b.llamadas - a.llamadas);
  }
});
dash.calc('camp_ref', {inputs: ['camp_base'], title: 'Llamadas sin campaña (referencia)', fn: base => [medirCamp(base.filter(r => !r.campana), true)]});
dash.calc('camp_kpi', {
  inputs: ['camp_base', 'camp_tabla', 'camp_ref'], title: 'Totales de las campañas',
  fn: (base, tabla, ref) => {
    const nombres = new Set(tabla.map(t => t.campana));
    return [{campanas: tabla.length, ...medirCamp(base.filter(r => nombres.has(r.campana)), true), ref_pct_efec: ref[0] ? ref[0].pct_efec : null, ref_efec_conect: ref[0] ? ref[0].efec_conect : null}];
  }
});
// Campañas que no salen en las tablas por tener pocas llamadas (se pueden marcar en el filtro)
dash.calc('camp_pocas', {
  inputs: ['camp_base', 'camp_tabla'], title: 'Campañas con menos de 20 llamadas',
  fn: (base, tabla) => {
    const en = new Set(tabla.map(t => t.campana)), m = new Map();
    for (const r of base) if (r.campana && !en.has(r.campana)) m.set(r.campana, (m.get(r.campana) || 0) + r.llamadas);
    return lista(dash.params().camp).length ? [] : [...m].map(([campana, llamadas]) => ({campana, llamadas}));
  }
});
// Campaña que se ve en el detalle: la elegida, o la primera del ranking
function campDet() {
  const t = dash.data('camp_tabla'); const filas = t.status === 'ok' ? t.data : [];
  const p = dash.params().camp_det;
  if (p && filas.some(f => f.campana === p)) return p;
  return (filas[0] || {}).campana || null;
}
dash.calc('camp_det_base', {inputs: ['camp_base', 'camp_tabla'], title: 'Llamadas de la campaña elegida', fn: base => { const c = campDet(); return base.filter(r => r.campana === c); }});
dash.calc('camp_det_kpi', {inputs: ['camp_det_base'], title: 'Indicadores de la campaña elegida', fn: rs => rs.length ? [{campana: campDet(), ...medirCamp(rs, true)}] : []});
// Asesoras que se quitaron de la tabla "Por asesora" del detalle (por defecto se ven todas)
const campOcultas = () => lista(dash.params().camp_det_ocultas);
dash.calc('camp_det_asesoras', {
  inputs: ['camp_det_base'], title: 'Campaña elegida por asesora',
  fn: rs => [...agrupar(rs.filter(r => !campOcultas().includes(r.asesora)), 'asesora')].map(([a, xs]) => ({asesora: a, ...medirCamp(xs)})).sort((x, y) => y.llamadas - x.llamadas)
});
dash.calc('camp_det_horas', {
  inputs: ['camp_det_base'], title: 'Campaña elegida por hora',
  fn: rs => [...agrupar(rs, 'hora')].sort((a, b) => a[0] - b[0]).map(([h, xs]) => ({hora: campHora(h), ...medirCamp(xs)}))
});
dash.calc('camp_det_result', {
  inputs: ['camp_det_base'], title: 'Cómo terminaron las llamadas de la campaña elegida',
  fn: rs => {
    const tot = rs.reduce((s, r) => s + r.llamadas, 0), m = new Map();
    for (const r of rs) { const k = campResultado(r.clase, r.tipificacion); m.set(k, (m.get(k) || 0) + r.llamadas); }
    return [...m].map(([k, n]) => ({resultado: k, llamadas: n, pct: campDiv(n, tot)})).sort((a, b) => b.llamadas - a.llamadas);
  }
});

/* ======== Clic en las cifras: misma lista de leads que en las demás pestañas ======== */
Object.assign(GRUPO_AIR, {
  camp_tabla: (r, x) => r.camp === x.campana,
  camp_matriz: (r, x) => r.camp === x.campana && r.asesora === x.asesora,
  camp_det_asesoras: (r, x) => r.camp === campDet() && r.asesora === x.asesora,
  camp_det_horas: (r, x) => r.camp === campDet() && campHora(r.hora) === x.hora,
  camp_det_result: (r, x) => r.camp === campDet() && campResultado(r.clase, r.tip) === x.resultado
});
Object.assign(COL_AIR, {
  sin_tip: r => r.clase > 0 && r.tip === CAMP_SIN_TIP, pct_sin_tip: r => r.clase > 0 && r.tip === CAMP_SIN_TIP,
  efec_conect: r => r.clase === 2, dur_prom: r => r.clase > 0, pct: () => true
});

/* ======== Dibujos ======== */
const COLS_CAMP = [['conectadas', n0], ['efectivas', n0], ['pct_conect', pc], ['pct_efec', pc], ['efec_conect', pc], ['dur_prom', v => n0(Math.round(v)) + ' s'], ['sin_tip', n0, '', 'menos'], ['pct_sin_tip', pc, '', 'menos']];
dash.draw('t_camp_tabla', tb => cuerpo(tb, 'camp_tabla', [['campana', S], ['fechas', S, 'eq', 'no'], ['dias', ent, '', 'no'], ['asesoras', ent, '', 'no'], ['llamadas', n0, '', 'no'], ...COLS_CAMP]));
dash.draw('t_camp_det_asesoras', tb => cuerpo(tb, 'camp_det_asesoras', [['asesora', S], ['llamadas', n0], ...COLS_CAMP]));
dash.draw('t_camp_det_horas', tb => cuerpo(tb, 'camp_det_horas', [['hora', S], ['llamadas', n0], ['conectadas', n0], ['efectivas', n0], ['pct_conect', pc], ['pct_efec', pc]]));
dash.draw('t_camp_det_result', tb => cuerpo(tb, 'camp_det_result', [['resultado', S], ['llamadas', n0, '', 'no'], ['pct', pc, '', 'no']]));

// Ranking: una barra por campaña y la línea de las llamadas sin campaña del mismo periodo
// "fecha" (predeterminada): de la campaña más reciente a la más antigua, por su último día de llamadas; la barra muestra la eficiencia
const CAMP_METRICAS = {
  fecha: {t: 'Más recientes primero', f: pc, mejor: 1, valor: 'pct_efec'},
  pct_efec: {t: 'Eficiencia', f: pc, mejor: 1}, efec_conect: {t: 'Efectivas / automáticas', f: pc, mejor: 1},
  pct_conect: {t: '% automáticas', f: pc, mejor: 1}, dur_prom: {t: 'Duración promedio', f: v => n0(Math.round(v)) + ' s', mejor: 1},
  pct_sin_tip: {t: 'Sin tipificar', f: pc, mejor: -1}, llamadas: {t: 'Llamadas', f: n0, mejor: 1, sinRef: true}
};
const CAMP_M_DEF = 'fecha';
const campMetrica = () => CAMP_METRICAS[dash.params().camp_m] ? dash.params().camp_m : CAMP_M_DEF;
document.querySelectorAll('#seg-camp-m button').forEach(b => b.addEventListener('click', () => dash.setParams({camp_m: b.dataset.cm === CAMP_M_DEF ? null : b.dataset.cm})));
dash.draw('ch_camp_rank', cont => {
  const t = dash.data('camp_tabla'), r0 = dash.data('camp_ref');
  cont.replaceChildren();
  if (t.status !== 'ok' || !t.data.length) { cont.textContent = 'No hay llamadas de campaña con estos filtros.'; return; }
  const km = campMetrica(), M = CAMP_METRICAS[km], k = M.valor || km, ref = !M.sinRef && r0.status === 'ok' && r0.data[0] && r0.data[0].llamadas ? r0.data[0][k] : null;
  const filas0 = t.data.slice(), pocas = dash.data('camp_pocas').data || [];
  const filas = km === 'fecha'
    ? filas0.slice().sort((a, b) => (b.hasta || '').localeCompare(a.hasta || '') || (b.desde || '').localeCompare(a.desde || '') || b.llamadas - a.llamadas)
    : filas0.filter(f => f[k] != null).sort((a, b) => (b[k] - a[k]) * M.mejor);
  const max = Math.max(ref || 0, ...filas.map(f => f[k] || 0)) * 1.08 || 1, det = campDet();
  filas.forEach((f, i) => {
    const fila = document.createElement('button'); fila.type = 'button'; fila.className = 'cr-fila' + (f.campana === det ? ' sel' : '');
    fila.setAttribute('aria-pressed', f.campana === det ? 'true' : 'false');
    fila.title = 'Ver el detalle de esta campaña';
    const pos = document.createElement('span'); pos.className = 'cr-pos'; pos.textContent = i + 1;
    const nom = document.createElement('span'); nom.className = 'cr-nom';
    const b = document.createElement('b'); b.textContent = f.campana;
    const s = document.createElement('small'); s.textContent = `${f.fechas} · ${f.franja} · ${f.asesoras} ${f.asesoras === 1 ? 'asesora' : 'asesoras'} · ${n0(f.llamadas)} llamadas`;
    nom.append(b, s);
    const pista = document.createElement('span'); pista.className = 'cr-pista';
    const barra = document.createElement('i'); barra.className = 'cr-barra' + (ref != null && (f[k] - ref) * M.mejor < 0 ? ' bajo' : '');
    barra.style.width = ((f[k] || 0) / max * 100).toFixed(1) + '%'; pista.appendChild(barra);
    if (ref != null) { const l = document.createElement('i'); l.className = 'cr-ref'; l.style.left = (ref / max * 100).toFixed(1) + '%'; pista.appendChild(l); }
    const v = document.createElement('span'); v.className = 'cr-val'; v.textContent = f[k] == null ? '—' : M.f(f[k]);
    fila.append(pos, nom, pista, v);
    fila.onclick = () => { dash.setParams({camp_det: f.campana, camp_det_ocultas: null}); const d = document.getElementById('camp-detalle'); if (d) d.scrollIntoView({behavior: 'smooth', block: 'start'}); };
    cont.appendChild(fila);
  });
  const pie = document.createElement('p'); pie.className = 'cap';
  pie.textContent = (km === 'fecha' ? 'Ordenadas de la más reciente a la más antigua; la barra y la cifra son la eficiencia. ' : '') + (ref != null ? `Línea punteada: llamadas sin campaña del mismo periodo (${M.f(ref)}). Las barras rosadas quedan por debajo. ` : '') +
    (pocas.length ? `No se muestran por tener menos de ${CAMP_MIN} llamadas: ${pocas.map(x => `${x.campana} (${n0(x.llamadas)})`).join(', ')}; se pueden ver marcándolas en el filtro de campañas. ` : '') +
    'Haz clic en una campaña para ver su detalle.';
  cont.appendChild(pie);
});
dash.draw('camp_m_titulo', el => { el.textContent = CAMP_METRICAS[campMetrica()].t; });

// Asesora × campaña: eficiencia de cada asesora en cada campaña; clic abre sus leads de esa campaña
dash.draw('t_camp_matriz', tabla => {
  const t = dash.data('camp_tabla'), b = dash.data('camp_base');
  tabla.replaceChildren();
  if (t.status !== 'ok' || !t.data.length) return;
  const camps = t.data.map(f => f.campana), total = new Map(t.data.map(f => [f.campana, f.pct_efec]));
  const rs = b.data.filter(r => camps.includes(r.campana));
  const porAs = [...agrupar(rs, 'asesora')].map(([a, xs]) => ({a, m: medir(xs), c: new Map([...agrupar(xs, 'campana')].map(([c, ys]) => [c, medir(ys)]))}))
    .sort((x, y) => y.m.efectivas - x.m.efectivas || y.m.llamadas - x.m.llamadas);
  const mejor = new Map(camps.map(c => [c, Math.max(...porAs.map(p => p.c.has(c) && p.c.get(c).llamadas >= 5 ? p.c.get(c).pct_efec : -1))]));
  const thead = document.createElement('thead'), hr = document.createElement('tr');
  ['Asesora', ...camps, 'En campañas'].forEach(h => { const th = document.createElement('th'); th.textContent = h; hr.appendChild(th); });
  thead.appendChild(hr); tabla.appendChild(thead);
  const tb = document.createElement('tbody');
  porAs.forEach(p => {
    const tr = document.createElement('tr');
    const td0 = document.createElement('td'); td0.textContent = p.a; tr.appendChild(td0);
    camps.forEach(c => {
      const td = document.createElement('td'); td.dataset.label = c; const x = p.c.get(c);
      const num = document.createElement('span'); num.className = 'num';
      if (!x) { num.textContent = '—'; td.className = 'vacia'; }
      else {
        num.textContent = pc(x.pct_efec); td.title = `${n0(x.efectivas)} efectivas de ${n0(x.llamadas)} llamadas`;
        const s = document.createElement('small'); s.textContent = `${n0(x.efectivas)} / ${n0(x.llamadas)}`;
        if (x.pct_efec < total.get(c) - 1e-9) td.classList.add('bajo');
        if (x.llamadas >= 5 && Math.abs(x.pct_efec - mejor.get(c)) < 1e-9) td.classList.add('mejor');
        td.classList.add('clic'); td.tabIndex = 0; td.setAttribute('role', 'button');
        td._fila = {asesora: p.a, campana: c}; td._campo = 'llamadas'; td._air = 'camp_matriz';
        td.append(num, s);
      }
      if (!x) td.appendChild(num);
      tr.appendChild(td);
    });
    const tdT = document.createElement('td'); tdT.dataset.label = 'En campañas';
    const nT = document.createElement('span'); nT.className = 'num'; nT.textContent = pc(p.m.pct_efec);
    const sT = document.createElement('small'); sT.textContent = `${n0(p.m.efectivas)} / ${n0(p.m.llamadas)}`; tdT.append(nT, sT); tr.appendChild(tdT);
    tb.appendChild(tr);
  });
  const trT = document.createElement('tr'); trT.className = 'prom tot';
  const t0 = document.createElement('td'); t0.textContent = 'Toda la campaña'; trT.appendChild(t0);
  camps.forEach(c => { const td = document.createElement('td'); td.dataset.label = c; td.textContent = pc(total.get(c)); trT.appendChild(td); });
  const tAll = document.createElement('td'); tAll.dataset.label = 'En campañas'; tAll.textContent = pc(medir(rs).pct_efec); trT.appendChild(tAll);
  tb.appendChild(trT);
  tabla.appendChild(tb);
});

// Filtro de campañas: se pueden marcar varias; sin ninguna marcada se ven todas
dash.draw('camp_opciones', cont => {
  const b = dash.data('camp_base'), sel = lista(dash.params().camp);
  const cuenta = new Map(), desde = new Map();
  if (b.status === 'ok') for (const r of b.data) if (r.campana) { cuenta.set(r.campana, (cuenta.get(r.campana) || 0) + r.llamadas); if (!desde.has(r.campana) || r.fecha < desde.get(r.campana)) desde.set(r.campana, r.fecha); }
  const ops = [...cuenta].sort((x, y) => desde.get(y[0]).localeCompare(desde.get(x[0])));
  sel.filter(c => !cuenta.has(c)).forEach(c => ops.push([c, 0]));
  cont.replaceChildren(...ops.map(([c, k]) => opcion(c, c, `${n0(k)} llamadas${desde.has(c) ? ' · desde el ' + fCorto(desde.get(c)) : ''}`, sel.includes(c))));
  cont.onchange = () => { const v = [...cont.querySelectorAll('input:checked')].map(i => i.value); dash.setParams({camp: v.length ? v : null, camp_det: null, camp_det_ocultas: null}); };
});
// Asesoras de la pestaña Campañas: las que llamaron en alguna campaña con los filtros de arriba, activadoras incluidas
dash.draw('camp_as_opciones', cont => {
  const b = dash.data('camp_base0'), sel = lista(dash.params().camp_as);
  const cuenta = new Map(), eq = new Map();
  if (b.status === 'ok') for (const r of b.data) if (r.campana) { cuenta.set(r.asesora, (cuenta.get(r.asesora) || 0) + r.llamadas); eq.set(r.asesora, r.equipo); }
  const ops = [...cuenta].sort((x, y) => x[0].localeCompare(y[0], 'es'));
  sel.filter(a => !cuenta.has(a)).forEach(a => ops.push([a, 0]));
  cont.replaceChildren(...ops.map(([a, k]) => opcion(a, a, `${eq.get(a) || ''}${eq.has(a) ? ' · ' : ''}${n0(k)} llamadas en campañas`, sel.includes(a))));
  cont.onchange = () => { const v = [...cont.querySelectorAll('input:checked')].map(i => i.value); dash.setParams({camp_as: v.length ? v : null}); };
});
dash.draw('camp_as_label', el => {
  const v = lista(dash.params().camp_as);
  el.textContent = !v.length ? 'Todas las asesoras' : v.length <= 2 ? v.map(a => a.split(' ')[0]).join(' y ') : `${v.length} asesoras`;
});
dash.draw('camp_label', el => {
  const v = lista(dash.params().camp);
  el.textContent = !v.length ? 'Todas las campañas' : v.length <= 2 ? v.join(' y ') : `${v.length} campañas`;
});
dash.draw('camp_aviso', el => {
  const t = dash.data('camp_tabla'), g = dash.data('llamadas'), pocas = dash.data('camp_pocas').data || [];
  const hay = g.status === 'ok' && g.data.some(r => r.campana);
  if (hay && pocas.length && !(t.data || []).length) { el.style.display = ""; el.textContent = `En este periodo solo hay campañas con menos de ${CAMP_MIN} llamadas: ${pocas.map(x => x.campana).join(', ')}. Márcalas en el filtro de campañas para verlas.`; return; }
  el.style.display = t.status === "ok" && t.data.length > 0 ? "none" : "";
  el.textContent = !hay ? 'Todavía no hay llamadas de campaña en los datos cargados.' : 'No hay llamadas de campaña con los filtros elegidos. Prueba con otro periodo o quita los filtros de asesoras.';
});
dash.draw('camp_ref_texto', el => {
  const r = dash.data('camp_ref'); const x = r.status === 'ok' ? r.data[0] : null;
  el.textContent = x && x.llamadas ? `Como referencia, las llamadas sin campaña del mismo periodo: ${n0(x.llamadas)} llamadas, ${pc(x.pct_conect)} automáticas, eficiencia ${pc(x.pct_efec)} y ${pc(x.efec_conect)} de las automáticas terminan en efectiva.` : '';
});
// Detalle: casillas para quitar asesoras de la tabla "Por asesora"; al elegir otra campaña vuelven a quedar todas marcadas
dash.draw('camp_det_as_chips', cont => {
  const b = dash.data('camp_det_base'), ocultas = campOcultas();
  cont.replaceChildren();
  if (b.status !== 'ok' || !b.data.length) return;
  const cuenta = new Map(); for (const r of b.data) cuenta.set(r.asesora, (cuenta.get(r.asesora) || 0) + r.llamadas);
  const ops = [...cuenta].sort((x, y) => y[1] - x[1]);
  ops.forEach(([a, k]) => cont.appendChild(opcion(a, a, `${n0(k)} llamadas`, !ocultas.includes(a))));
  cont.onchange = () => {
    const v = [...cont.querySelectorAll('input:not(:checked)')].map(i => i.value);
    dash.setParams({camp_det_ocultas: v.length ? v : null});
  };
});
dash.draw('camp_det_as_label', el => {
  const b = dash.data('camp_det_base'), ocultas = campOcultas();
  const todas = b.status === 'ok' ? [...new Set(b.data.map(r => r.asesora))] : [];
  const ven = todas.filter(a => !ocultas.includes(a));
  el.textContent = ven.length === todas.length ? 'Todas las asesoras' : ven.length <= 2 ? (ven.map(a => a.split(' ')[0]).join(' y ') || 'Ninguna') : `${ven.length} de ${todas.length} asesoras`;
});
// Detalle: botones para elegir la campaña
dash.draw('camp_det_botones', cont => {
  const t = dash.data('camp_tabla'); const det = campDet();
  cont.replaceChildren();
  if (t.status !== 'ok') return;
  t.data.slice().sort((a, b) => (b.desde || '').localeCompare(a.desde || '')).forEach(f => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = f.campana;
    b.setAttribute('aria-pressed', f.campana === det ? 'true' : 'false');
    b.onclick = () => dash.setParams({camp_det: f.campana, camp_det_ocultas: null});
    cont.appendChild(b);
  });
});
dash.draw('camp_det_sub', el => {
  const k = dash.data('camp_det_kpi'); const x = k.status === 'ok' ? k.data[0] : null;
  el.textContent = x ? `${x.fechas} (${x.dias} ${x.dias === 1 ? 'día' : 'días'}) · ${x.franja} · ${x.asesoras} ${x.asesoras === 1 ? 'asesora' : 'asesoras'}` : '—';
});
dash.draw('camp_det_nombre', el => { el.textContent = campDet() || '—'; });
textDraw('seg', v => n0(Math.round(v)) + ' s');
dash.onData(() => {
  const k = campMetrica();
  document.querySelectorAll('#seg-camp-m button').forEach(b => b.setAttribute('aria-pressed', b.dataset.cm === k ? 'true' : 'false'));
});

/* ======== Enlaces desde las demás pestañas ======== */
// Abre la pestaña Campañas con esa campaña en el detalle. Si los filtros de arriba la dejan por fuera
// (otra fecha, otra asesora), se quitan para que se vea, y se avisa.
window.irACampana = function (nombre) {
  const dlg = document.getElementById('ficha'); if (dlg && dlg.open) dlg.close();
  const g = dash.data('llamadas');
  const visible = (dash.data('camp_base').data || []).some(r => r.campana === nombre);
  const upd = {camp: null, camp_det: nombre, camp_det_ocultas: null, camp_nota: null};
  if (!visible && g.status === 'ok' && g.data.some(r => r.campana === nombre)) {
    Object.assign(upd, {desde: null, hasta: null, semanas: null, nucleos: null, equipos: null, asesoras: null, camp_as: null, camp_nota: 1});
  }
  dash.setParams(upd);
  mostrar('campanas');
  setTimeout(() => { const d = document.getElementById('camp-detalle'); if (d) d.scrollIntoView({behavior: 'smooth', block: 'start'}); }, 120);
};
dash.draw('camp_nota', el => {
  el.style.display = dash.params().camp_nota ? "" : "none";
  el.textContent = 'Se quitaron los filtros de fecha y de asesoras de arriba para mostrar esta campaña completa.';
});
dash.calc('camp_sal', {
  inputs: ['camp_base'], title: 'Resumen de campañas para la pestaña Salientes',
  fn: base => {
    const c = base.filter(r => r.campana), s = base.filter(r => !r.campana);
    if (!c.length) return [];
    const por = [...agrupar(c, 'campana')].map(([n, rs]) => ({n, ...medir(rs)})).filter(x => x.llamadas >= CAMP_MIN).sort((a, b) => b.pct_efec - a.pct_efec);
    return [{camp: medir(c), sin: medir(s), campanas: new Set(c.map(r => r.campana)).size, mejor: por[0] || null}];
  }
});
dash.draw('camp_resumen_sal', el => {
  const g = dash.data('camp_sal'); const x = g.status === 'ok' ? g.data[0] : null;
  el.replaceChildren(); el.style.display = x ? "" : "none";
  if (!x) return;
  const t = document.createElement('span');
  t.textContent = `Campañas: ${n0(x.camp.llamadas)} de estas llamadas fueron de ${x.campanas} ${x.campanas === 1 ? 'campaña' : 'campañas'}, con eficiencia ${pc(x.camp.pct_efec)} (sin campaña, ${pc(x.sin.pct_efec)}).` +
    (x.mejor && x.campanas > 1 ? ` La que más rinde: ${x.mejor.n} (${pc(x.mejor.pct_efec)}).` : '');
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn link'; b.textContent = 'Ver la pestaña Campañas ›';
  b.onclick = () => { mostrar('campanas'); window.scrollTo({top: document.querySelector('.tabs').offsetTop - 8, behavior: 'smooth'}); };
  el.append(t, ' ', b);
});

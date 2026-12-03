'use strict';

/* =====================================================================
   CENA NAVIDEÑA · La Cosecha En Él
   Pega aquí la URL de tu Apps Script (la que termina en /exec)
   ===================================================================== */
const API_URL = 'https://script.google.com/macros/s/AKfycbwCMYI-tkdBe-IGunFGzGqo_aUOCnKfALd7kHdjXAmMR3ELK7WzxKUpKdL_zXfmefLhmQ/exec';
const REFRESCO_MS = 60000;
const CLAVE_SESION = 'cena-navidena-v1';

/* ============================ ESTADO ============================ */
const estado = { config: {}, items: [], aportantes: [], cargado: false };
const sesion = { modo: null, datos: null, carrito: {}, condLeidas: false };
let uiQty = {};              // cantidad que se ve en cada tarjeta (aún sin agregar)
let enviando = false;
let renderPendiente = false;
let flujoIniciado = false;
let modoElegido = null;      // modo seleccionado mientras se llena el formulario

/* ========================== UTILIDADES ========================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => Number(n).toLocaleString('es-CO', { maximumFractionDigits: 2 });
const parseNum = (v) => parseFloat(String(v).replace(',', '.').replace(/[^\d.\-]/g, ''));
const esMultiplo = (q, paso) => { const r = q / paso; return Math.abs(r - Math.round(r)) < 1e-6; };
const itemPorId = (id) => estado.items.find((i) => i.id === id);
const telefonoValido = (t) => { const d = String(t || '').replace(/\D/g, ''); return d.length >= 7 && d.length <= 15; };
const modoObligatorio = () => !(sesion.modo && sesion.datos);

function guardarSesion() {
  try { sessionStorage.setItem(CLAVE_SESION, JSON.stringify(sesion)); } catch (e) { /* sin almacenamiento */ }
}
function cargarSesion() {
  try {
    const s = JSON.parse(sessionStorage.getItem(CLAVE_SESION) || 'null');
    if (s && typeof s === 'object') Object.assign(sesion, s);
  } catch (e) { /* ignorar */ }
}

/* ===== Reglas de cantidades (mismas que en el servidor) ===== */
function minEfectivo(it, tipo) {
  const base = tipo === 'Grupo' ? it.minGrupo : it.minIndividual;
  const disp = it.disponible;
  if (disp <= 0) return 0;
  if (disp >= base) return base;                                   // alcanza el mínimo normal
  if (tipo === 'Grupo' && disp >= it.minIndividual) return it.minIndividual; // grupo baja al mínimo de una persona
  return disp;                                                      // último cupo: lo que quede
}

function ajustarQty(it, q, tipo) {
  const min = minEfectivo(it, tipo);
  const max = it.disponible;
  let msg = '';
  if (!isFinite(q)) q = min;
  let r = q;
  if (!esMultiplo(r, it.paso)) r = Math.round(r / it.paso) * it.paso;
  r = r2(r);
  if (r < min) { r = min; msg = `El mínimo es ${fmt(min)} ${it.unidad}.`; }
  if (r > max) { r = max; msg = `Solo quedan ${fmt(max)} ${it.unidad}.`; }
  return { q: r2(r), msg };
}

/* ============================ VENTANAS ============================ */
function abrir(d) {
  if (!d.open) {
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
  }
  document.body.classList.add('sin-scroll');
}
function cerrar(d) {
  if (d.open) {
    if (typeof d.close === 'function') d.close(); else d.removeAttribute('open');
  }
  if (!$('dialog[open]')) document.body.classList.remove('sin-scroll');
}

function configurarDialogos() {
  // Las condiciones no se pueden saltar: solo se cierran con la X o el botón.
  $('#dlgCondiciones').addEventListener('cancel', (e) => e.preventDefault());
  // Elegir modo y datos es obligatorio la primera vez.
  $('#dlgModo').addEventListener('cancel', (e) => { if (modoObligatorio()) e.preventDefault(); });
  $$('dialog').forEach((d) => d.addEventListener('close', () => {
    if (!$('dialog[open]')) document.body.classList.remove('sin-scroll');
    setTimeout(verificarObligatorios, 0); // por si el navegador cerró una ventana obligatoria
  }));
  const t = $('#toast');
  if (typeof t.showPopover !== 'function') { t.removeAttribute('popover'); t.hidden = true; }
}

function verificarObligatorios() {
  if (!flujoIniciado || estado.config.cerrado) return;
  if (!sesion.condLeidas) abrirCondiciones();
  else if (modoObligatorio() && !$('#dlgModo').open) abrirModo();
}

let toastT;
function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  clearTimeout(toastT);
  if (typeof t.showPopover === 'function') {
    try { t.hidePopover(); } catch (e) { /* ya oculto */ }
    try { t.showPopover(); } catch (e) { /* ignorar */ }
    toastT = setTimeout(() => { try { t.hidePopover(); } catch (e) { /* ignorar */ } }, ms);
  } else {
    t.hidden = false;
    toastT = setTimeout(() => { t.hidden = true; }, ms);
  }
}

/* ======================== CARGA DE DATOS ======================== */
async function cargarEstado(silencioso) {
  if (API_URL.includes('PEGA_AQUI')) {
    mostrarErrorCarga('Falta pegar la URL de Apps Script en app.js (constante API_URL).');
    return false;
  }
  try {
    const r = await fetch(API_URL + '?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'Error');
    aplicarEstado(j, silencioso);
    if (!silencioso) arrancarFlujo();
    return true;
  } catch (err) {
    if (!silencioso) mostrarErrorCarga('No pudimos cargar la información. Revisa tu internet e intenta de nuevo.');
    return false;
  }
}

function mostrarErrorCarga(msg) {
  $('#catalogo').innerHTML = `<div class="error-carga"><p>${esc(msg)}</p><button type="button" class="btn btn-primary" data-act="reintentar">Reintentar</button></div>`;
}

function aplicarEstado(j, silencioso) {
  estado.config = j.config || {};
  estado.items = j.items || [];
  estado.aportantes = j.aportantes || [];
  estado.cargado = true;
  const msgs = normalizarCarrito();
  guardarSesion();
  if (silencioso && hayEdicionActiva()) { renderPendiente = true; renderEncabezado(); } else renderTodo();
  if (msgs.length) toast(msgs[0] + (msgs.length > 1 ? ` (y ${msgs.length - 1} ajuste más)` : ''), 5000);
}

function hayEdicionActiva() {
  const a = document.activeElement;
  return !!(a && a.matches && a.matches('#catalogo input, #formDatos input, #formDatos textarea'));
}

function arrancarFlujo() {
  if (flujoIniciado) return;
  flujoIniciado = true;
  if (!estado.config.cerrado) verificarObligatorios();
  setInterval(() => cargarEstado(true), REFRESCO_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) cargarEstado(true); });
}

/* ============================ CARRITO ============================ */
function lineasCarrito() {
  return Object.keys(sesion.carrito)
    .map((id) => ({ it: itemPorId(id), q: sesion.carrito[id] }))
    .filter((l) => l.it);
}

function normalizarCarrito() {
  const msgs = [];
  const tipo = sesion.modo || 'Individual';
  Object.keys(sesion.carrito).forEach((id) => {
    const it = itemPorId(id);
    if (!it || it.disponible <= 0) {
      delete sesion.carrito[id];
      msgs.push(`${it ? it.nombre : 'Un ítem'} ya se completó y salió de tu canasta.`);
      return;
    }
    const a = ajustarQty(it, sesion.carrito[id], tipo);
    if (a.q !== sesion.carrito[id]) {
      sesion.carrito[id] = a.q;
      msgs.push(`Ajustamos ${it.nombre} a ${fmt(a.q)} ${it.unidad}.`);
    }
  });
  return msgs;
}

function cantidadUI(it) {
  const v = uiQty[it.id];
  if (typeof v === 'number') return v;
  if (v !== undefined) { const n = parseNum(v); if (isFinite(n)) return n; }
  return sesion.carrito[it.id] ?? minEfectivo(it, sesion.modo || 'Individual');
}

function errCard(id, msg) {
  const el = $(`.err[data-err="${CSS.escape(id)}"]`);
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}

function setInputCard(id, q) {
  const inp = $(`input[data-id="${CSS.escape(id)}"]`);
  if (inp) inp.value = fmt(q);
}

function ajustarPaso(id, dir) {
  const it = itemPorId(id);
  if (!it || it.disponible <= 0) return;
  const a = ajustarQty(it, cantidadUI(it) + dir * it.paso, sesion.modo || 'Individual');
  uiQty[id] = a.q;
  setInputCard(id, a.q);
  errCard(id, a.msg);
}

function agregarAlCarrito(id) {
  if (estado.config.cerrado) return;
  if (modoObligatorio()) { abrirModo(); return; }
  const it = itemPorId(id);
  if (!it || it.disponible <= 0) return;
  const a = ajustarQty(it, cantidadUI(it), sesion.modo);
  if (a.msg) {
    uiQty[id] = a.q;
    setInputCard(id, a.q);
    errCard(id, `${a.msg} Revisa la cantidad y toca “Agregar” otra vez.`);
    return;
  }
  const yaEstaba = id in sesion.carrito;
  sesion.carrito[id] = a.q;
  delete uiQty[id];
  guardarSesion();
  renderTodo();
  toast(`${yaEstaba ? 'Actualizado' : 'Agregado'}: ${it.nombre} · ${fmt(a.q)} ${it.unidad}`);
}

function cambiarEnCarrito(id, dir) {
  const it = itemPorId(id);
  if (!it || !(id in sesion.carrito)) return;
  const a = ajustarQty(it, sesion.carrito[id] + dir * it.paso, sesion.modo || 'Individual');
  if (a.msg) toast(dir < 0 ? `${a.msg} Usa 🗑 para quitarlo.` : a.msg);
  sesion.carrito[id] = a.q;
  delete uiQty[id];
  guardarSesion();
  renderTodo();
}

/* ============================ RENDER ============================ */
function renderTodo() {
  renderEncabezado();
  renderEntrega();
  renderCatalogo();
  renderCanasta();
  renderAportantes();
  renderCondiciones();
  renderPendiente = false;
}

function renderEncabezado() {
  const c = estado.config;
  if (c.titulo) { $('#titulo').textContent = c.titulo; document.title = c.titulo; }
  if (c.subtitulo) $('#subtitulo').textContent = c.subtitulo;

  const items = estado.items;
  const prom = items.length
    ? items.reduce((a, i) => a + (i.total > 0 ? Math.min(1, i.comprometido / i.total) : 0), 0) / items.length
    : 0;
  const pct = Math.round(prom * 100);
  const completos = items.filter((i) => i.disponible <= 0).length;
  $('#avancePct').textContent = pct + ' %';
  $('#avanceBar').style.width = pct + '%';
  $('#avanceTxt').textContent = `${completos} de ${items.length} ítems completos`;

  const chip = $('#chipAportante');
  if (sesion.modo && sesion.datos) {
    chip.hidden = false;
    chip.textContent = `${sesion.modo === 'Grupo' ? '👥' : '🙋'} ${sesion.datos.nombre} · Cambiar`;
  } else {
    chip.hidden = true;
  }

  const b = $('#banner');
  if (c.cerrado) {
    b.hidden = false;
    b.textContent = 'Las inscripciones están cerradas. ¡Gracias por tu generosidad!';
  } else {
    b.hidden = true;
  }
}

function renderEntrega() {
  const c = estado.config;
  const el = $('#entrega');
  const filas = [['📅', 'Fecha', c.fecha_entrega], ['🕒', 'Hora', c.hora_entrega], ['📍', 'Lugar', c.lugar], ['🧭', 'Dirección', c.direccion]]
    .filter((f) => f[2]);
  if (!filas.length) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<h2>Entrega de los aportes</h2><dl class="entrega-grid">${
    filas.map((f) => `<div><dt>${f[0]} ${f[1]}</dt><dd>${esc(f[2])}</dd></div>`).join('')
  }</dl>`;
}

function renderCatalogo() {
  $('#catalogo').innerHTML = estado.items.length
    ? estado.items.map(cardHtml).join('')
    : '<p class="cargando">Aún no hay ítems configurados.</p>';
}

function cardHtml(it) {
  const tipo = sesion.modo || 'Individual';
  const pct = it.total > 0 ? Math.min(100, Math.round((it.comprometido / it.total) * 100)) : 0;
  const completo = it.disponible <= 0;
  const cerrado = !!estado.config.cerrado;
  const enCarro = sesion.carrito[it.id];
  const minE = minEfectivo(it, tipo);
  const base = tipo === 'Grupo' ? it.minGrupo : it.minIndividual;
  const ajustado = !completo && minE < base;
  const qty = uiQty[it.id] !== undefined ? uiQty[it.id] : (enCarro ?? minE);
  const qtyTxt = typeof qty === 'number' ? fmt(qty) : String(qty);

  const minTxt = sesion.modo
    ? `Tu mínimo (${sesion.modo === 'Grupo' ? 'grupo' : 'solo/a'}): <strong>${fmt(minE)} ${esc(it.unidad)}</strong>${ajustado ? ' <span class="tag tag-aviso">ajustado: quedan pocos</span>' : ''}`
    : `Mínimo: ${fmt(it.minIndividual)} solo/a · ${fmt(it.minGrupo)} en grupo`;

  const clases = ['card'];
  if (completo) clases.push('completo');
  if (enCarro) clases.push('en-canasta');

  const pie = completo
    ? '<span class="tag tag-ok">¡Completo! 🎉 Gracias</span>'
    : `<div class="acciones">
         <div class="stepper">
           <button type="button" data-act="menos" data-id="${esc(it.id)}" aria-label="Menos">−</button>
           <input type="text" inputmode="decimal" data-id="${esc(it.id)}" value="${esc(qtyTxt)}" aria-label="Cantidad de ${esc(it.nombre)}">
           <button type="button" data-act="mas" data-id="${esc(it.id)}" aria-label="Más">+</button>
         </div>
         <button type="button" class="btn ${enCarro ? 'btn-sec' : 'btn-primary'}" data-act="agregar" data-id="${esc(it.id)}" ${cerrado ? 'disabled' : ''}>${enCarro ? 'Actualizar' : 'Agregar'}</button>
       </div>
       <p class="err" data-err="${esc(it.id)}" role="alert" hidden></p>`;

  return `<article class="${clases.join(' ')}">
    <div class="card-top">
      <span class="emoji" aria-hidden="true">${esc(it.emoji)}</span>
      <div>
        <h3>${esc(it.nombre)}</h3>
        <p class="meta">Meta: ${fmt(it.total)} ${esc(it.unidad)}</p>
      </div>
    </div>
    <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Avance de ${esc(it.nombre)}"><div class="bar" style="width:${pct}%"></div></div>
    <p class="progress-txt"><strong>${fmt(it.comprometido)}</strong> comprometidos · quedan <strong>${fmt(it.disponible)}</strong> ${esc(it.unidad)}</p>
    ${it.nota ? `<p class="nota">💡 ${esc(it.nota)}</p>` : ''}
    ${completo ? '' : `<p class="min">${minTxt}</p>`}
    ${enCarro ? `<span class="tag">🧺 En tu canasta: ${fmt(enCarro)} ${esc(it.unidad)}</span>` : ''}
    ${pie}
  </article>`;
}

function canastaHtml() {
  const ls = lineasCarrito();
  const d = sesion.datos;
  const cerrado = !!estado.config.cerrado;
  const quien = (sesion.modo && d)
    ? `<div class="quien">${sesion.modo === 'Grupo' ? '👥 Grupo' : '🙋 Individual'}: <strong>${esc(d.nombre)}</strong> <button type="button" class="link" data-act="cambiar-datos">Cambiar</button></div>`
    : '<div class="quien"><button type="button" class="link" data-act="cambiar-datos">Elegir cómo voy a donar</button></div>';

  if (!ls.length) {
    return `${quien}<div class="vacio">Tu canasta está vacía.<br>Elige un ítem y toca “Agregar”.</div>`;
  }
  const lineas = ls.map((l) => `
    <li class="linea">
      <span class="l-emoji" aria-hidden="true">${esc(l.it.emoji)}</span>
      <div class="l-info"><strong>${esc(l.it.nombre)}</strong><span class="l-cant">${fmt(l.q)} ${esc(l.it.unidad)}</span></div>
      <div class="l-ctrl">
        <button type="button" class="mini" data-act="c-menos" data-id="${esc(l.it.id)}" aria-label="Menos">−</button>
        <button type="button" class="mini" data-act="c-mas" data-id="${esc(l.it.id)}" aria-label="Más">+</button>
        <button type="button" class="mini mini-del" data-act="c-quitar" data-id="${esc(l.it.id)}" aria-label="Quitar">🗑</button>
      </div>
    </li>`).join('');
  return `${quien}<ul class="lineas">${lineas}</ul>
    <button type="button" class="btn btn-primary btn-block" data-act="revisar" ${cerrado ? 'disabled' : ''}>Revisar y enviar mi aporte</button>`;
}

function renderCanasta() {
  const html = canastaHtml();
  $('#canastaDesktop').innerHTML = `<h2>🧺 Tu canasta</h2>${html}`;
  $('#canastaMovil').innerHTML = html;
  $('#bcCuenta').textContent = lineasCarrito().length;
}

function renderAportantes() {
  const s = $('#aportantes');
  const a = estado.aportantes;
  if (!a.length) { s.hidden = true; return; }
  s.hidden = false;
  s.innerHTML = `<h2>💛 Ya se sumaron</h2>
    <ul class="lista-ap">${a.map((x) => `
      <li><div>${x.tipo === 'Grupo' ? '👥' : '🙋'} <strong>${esc(x.nombre)}</strong></div>
      <div class="ap-res">${(x.resumen || []).map(esc).join(' · ')}</div></li>`).join('')}</ul>`;
}

/* ========================== CONDICIONES ========================== */
function renderCondiciones() {
  if ($('#dlgCondiciones').open) return;
  const c = estado.config;
  const filas = estado.items.map((i) =>
    `<tr><td>${esc(i.emoji)} ${esc(i.nombre)} <small>(${esc(i.unidad)})</small></td><td>${fmt(i.minIndividual)}</td><td>${fmt(i.minGrupo)}</td><td>${fmt(i.total)}</td></tr>`
  ).join('');
  const entrega = [
    [c.fecha_entrega, c.hora_entrega].filter(Boolean).join(' · '),
    [c.lugar, c.direccion].filter(Boolean).join(' – ')
  ].filter(Boolean).join(' | ');
  const publico = c.mostrar_aportantes !== 'NO'
    ? 'Públicamente solo se muestra tu nombre (o el del grupo) y lo que aportas; tu teléfono y tu correo los ve solo la administración.'
    : 'Tus datos los ve solo la administración y no se muestran en la página.';

  $('#condCuerpo').innerHTML = `
    <ol class="reglas">
      <li><span class="ico">🎁</span><p><strong>Todo es por donación.</strong> La cena es para ${esc(c.personas || '150')} personas y todo lo que se sirva viene de los aportes de la comunidad.</p></li>
      <li><span class="ico">👥</span><p><strong>Puedes aportar solo/a o en grupo</strong> (familia, amigos, grupo familiar,...). Los grupos tienen un mínimo un poco mayor para animar a juntarse.</p></li>
      <li><span class="ico">📏</span><div><p><strong>Mínimos y máximos.</strong> Tu mínimo depende de si aportas solo/a o en grupo. El máximo es lo que aún esté disponible: si quieres, puedes donar un ítem completo.</p>
        <div class="tabla-wrap"><table class="tabla-min"><thead><tr><th>Ítem</th><th>Solo/a</th><th>Grupo</th><th>Meta</th></tr></thead><tbody>${filas}</tbody></table></div></div></li>
      <li><span class="ico">🔄</span><p><strong>Cuando queda poco,</strong> el mínimo se ajusta solo: si ya no alcanza el mínimo del grupo, se usa el de una persona sola; y si queda menos que eso, el mínimo es lo que quede.</p></li>
      <li><span class="ico">🧺</span><p><strong>Puedes aportar varios ítems.</strong> Tu canasta siempre está a la vista y la revisas antes de enviar.</p></li>
      <li><span class="ico">📍</span><p><strong>Entrega:</strong> ${esc(entrega || 'se confirmará pronto')}. Lleva lo que te comprometiste a aportar.</p></li>
      <li><span class="ico">🔒</span><p><strong>Tus datos.</strong> Te pedimos nombre, teléfono y correo solo para coordinar la cena. ${esc(publico)}</p></li>
      <li><span class="ico">✏️</span><p><strong>Cambios o cancelaciones:</strong> solo la administración puede hacerlos. Escríbenos por WhatsApp.</p></li>
      <li><span class="ico">📲</span><p><strong>Al terminar</strong> verás el resumen de lo que te comprometiste a llevar, y la administración te escribirá por WhatsApp al número que registres.</p></li>
    </ol>`;
}

function abrirCondiciones() {
  renderCondiciones();
  $('#condCuerpo').scrollTop = 0;
  abrir($('#dlgCondiciones'));
}

function cerrarCondiciones() {
  sesion.condLeidas = true;
  guardarSesion();
  cerrar($('#dlgCondiciones'));
  if (modoObligatorio() && !estado.config.cerrado) abrirModo();
}

/* ===================== CÓMO DONAR + DATOS ===================== */
function abrirModo() {
  $('#modoCancelar').hidden = modoObligatorio();
  mostrarPasoModo();
  abrir($('#dlgModo'));
}

function mostrarPasoModo() {
  modoElegido = null;
  $('#tModo').textContent = '¿Cómo vas a donar?';
  $('#pasoModo').hidden = false;
  $('#formDatos').hidden = true;
  $('#footDatos').hidden = true;
  const ej = estado.items[0];
  const ejInd = ej ? ` (ej.: ${fmt(ej.minIndividual)} ${ej.unidad} de ${ej.nombre})` : '';
  const ejGru = ej ? ` (ej.: ${fmt(ej.minGrupo)} ${ej.unidad} de ${ej.nombre})` : '';
  $('#modosBtns').innerHTML = `
    <button type="button" class="modo-btn ${sesion.modo === 'Individual' ? 'sel' : ''}" data-act="elegir-modo" data-modo="Individual">
      <span class="m-emoji">🙋</span><span><strong>Voy a donar solo/a</strong><small>Mínimos más bajos${esc(ejInd)}</small></span>
    </button>
    <button type="button" class="modo-btn ${sesion.modo === 'Grupo' ? 'sel' : ''}" data-act="elegir-modo" data-modo="Grupo">
      <span class="m-emoji">👥</span><span><strong>Donamos en grupo</strong><small>Mínimo un poco mayor, entre varias personas${esc(ejGru)}</small></span>
    </button>`;
}

function mostrarPasoDatos(modo) {
  modoElegido = modo;
  const d = sesion.modo === modo && sesion.datos ? sesion.datos : {};
  $('#tModo').textContent = modo === 'Grupo' ? '👥 Datos del grupo' : '🙋 Tus datos';
  $('#camposDatos').innerHTML = camposHtml(modo, d);
  $('#pasoModo').hidden = true;
  $('#formDatos').hidden = false;
  $('#footDatos').hidden = false;
  $('#formDatos').closest('.dlg-body').scrollTop = 0;
}

function camposHtml(modo, d) {
  const v = (k) => esc(d[k] || '');
  const correo = `<div class="campo"><label for="f-correo">Correo electrónico *</label>
      <input id="f-correo" name="correo" type="email" inputmode="email" required maxlength="120" autocomplete="email" value="${v('correo')}"></div>`;
  const acepto = `<label class="campo-check"><input type="checkbox" name="acepto" required>
      <span>Acepto que la iglesia use estos datos solo para coordinar la cena navideña.</span></label>`;

  if (modo === 'Individual') {
    return `
      <div class="campo"><label for="f-nombre">Tu nombre completo *</label>
        <input id="f-nombre" name="nombre" required minlength="3" maxlength="80" autocomplete="name" value="${v('nombre')}"></div>
      <div class="campo"><label for="f-tel">Tu teléfono (WhatsApp) *</label>
        <input id="f-tel" name="telefono" type="tel" inputmode="tel" required maxlength="20" autocomplete="tel" placeholder="300 123 4567" value="${v('telefono')}"></div>
      ${correo}${acepto}`;
  }
  return `
    <div class="campo"><label for="f-nombre">Nombre del grupo y/o Familia *</label>
      <input id="f-nombre" name="nombre" required minlength="3" maxlength="80" placeholder="Ej.: Familia Pérez, Jóvenes, Célula Norte" value="${v('nombre')}"></div>
    <div class="campo"><label for="f-resp">Líder 1 · nombre completo *</label>
      <input id="f-resp" name="responsable" required minlength="3" maxlength="80" autocomplete="name" value="${v('responsable')}"></div>
    <div class="campo"><label for="f-tel">Líder 1 · teléfono (WhatsApp) *</label>
      <input id="f-tel" name="telefono" type="tel" inputmode="tel" required maxlength="20" autocomplete="tel" placeholder="300 123 4567" value="${v('telefono')}"></div>
    <div class="campo"><label for="f-l2">Líder 2 · nombre (opcional)</label>
      <input id="f-l2" name="lider2" maxlength="80" value="${v('lider2')}"></div>
    <div class="campo"><label for="f-tel2">Líder 2 · teléfono (opcional)</label>
      <input id="f-tel2" name="telefono2" type="tel" inputmode="tel" maxlength="20" value="${v('telefono2')}"></div>
    ${correo}
    <div class="campo"><label for="f-int">Nombres de los integrantes *</label>
      <textarea id="f-int" name="integrantes" rows="3" required minlength="3" maxlength="600" placeholder="Separados por coma">${v('integrantes')}</textarea>
      <small>Escribe a todas las personas que aportan juntas.</small></div>
    ${acepto}`;
}

function guardarDatos(e) {
  e.preventDefault();
  const f = e.target;
  const modo = modoElegido;
  if (!modo) return;

  $$('input, textarea', f).forEach((i) => i.setCustomValidity(''));
  if (!telefonoValido(f.elements.telefono.value)) {
    f.elements.telefono.setCustomValidity('Escribe un teléfono válido (solo números, de 7 a 15 dígitos).');
  }
  if (modo === 'Grupo') {
    const n2 = f.elements.lider2.value.trim();
    const t2 = f.elements.telefono2.value.trim();
    if (n2 && !telefonoValido(t2)) f.elements.telefono2.setCustomValidity('Escribe el teléfono del líder 2 o borra su nombre.');
    if (!n2 && t2) f.elements.lider2.setCustomValidity('Escribe el nombre del líder 2 o borra su teléfono.');
  }
  if (!f.reportValidity()) return;

  const val = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
  const datos = modo === 'Grupo'
    ? { nombre: val('nombre'), responsable: val('responsable'), telefono: val('telefono'), lider2: val('lider2'), telefono2: val('telefono2'), correo: val('correo'), integrantes: val('integrantes'), sitio: val('sitio') }
    : { nombre: val('nombre'), responsable: val('nombre'), telefono: val('telefono'), lider2: '', telefono2: '', correo: val('correo'), integrantes: '', sitio: val('sitio') };

  const cambioModo = sesion.modo !== modo;
  sesion.modo = modo;
  sesion.datos = datos;
  if (cambioModo) uiQty = {};
  const msgs = normalizarCarrito();
  guardarSesion();
  cerrar($('#dlgModo'));
  renderTodo();
  toast(msgs.length ? msgs[0] : 'Listo. Ahora elige qué vas a aportar 🎁', msgs.length ? 5000 : 3500);
}

/* ===================== RESUMEN, ENVÍO Y WHATSAPP ===================== */
function abrirResumen() {
  if (modoObligatorio()) { abrirModo(); return; }
  const ls = lineasCarrito();
  if (!ls.length) { toast('Tu canasta está vacía.'); return; }
  cerrar($('#dlgCarrito'));
  const d = sesion.datos;
  const grupo = sesion.modo === 'Grupo';
  $('#resumenCuerpo').innerHTML = `
    <div class="resumen-quien">
      <strong>${grupo ? '👥 Grupo' : '🙋 Individual'}: ${esc(d.nombre)}</strong><br>
      ${grupo ? `Líder 1: ${esc(d.responsable)} · ` : ''}📱 ${esc(d.telefono)}<br>
      ✉️ ${esc(d.correo)}
      ${grupo && d.lider2 ? `<br>Líder 2: ${esc(d.lider2)} · ${esc(d.telefono2)}` : ''}
      ${grupo ? `<br>Integrantes: ${esc(d.integrantes)}` : ''}
    </div>
    <h3>Vas a aportar</h3>
    <ul class="resumen-lista">${ls.map((l) => `<li><span>${esc(l.it.emoji)} ${esc(l.it.nombre)}</span><strong>${fmt(l.q)} ${esc(l.it.unidad)}</strong></li>`).join('')}</ul>
    <p class="ayuda" style="margin-top:12px">Al confirmar, tu aporte queda registrado y esas cantidades se reservan para ti.</p>`;
  $('#resumenError').hidden = true;
  abrir($('#dlgResumen'));
}

async function enviarAporte() {
  if (enviando) return;
  const ls = lineasCarrito();
  if (!ls.length) return;
  enviando = true;
  const btn = $('#btnConfirmar');
  btn.disabled = true;
  btn.textContent = 'Enviando…';
  $('#resumenError').hidden = true;

  const payload = { tipo: sesion.modo, ...sesion.datos, items: ls.map((l) => ({ id: l.it.id, cantidad: l.q })) };
  try {
    const r = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const j = await r.json();
    if (!j.ok) {
      if (j.estado) aplicarEstado(j.estado, false);
      mostrarErrorResumen(j.error || 'No pudimos registrar tu aporte.', !!j.estado);
      return;
    }
    // Éxito: se arma el mensaje con las cantidades enviadas ANTES de refrescar el inventario.
    const texto = construirMensaje(ls, j.codigo);
    sesion.carrito = {};
    uiQty = {};
    guardarSesion();
    if (j.estado) aplicarEstado(j.estado, false); else renderTodo();
    cerrar($('#dlgResumen'));
    abrirExito(texto, j.codigo, !!j.correoEnviado);
  } catch (err) {
    mostrarErrorResumen('No pudimos conectar. Revisa tu internet y vuelve a intentar. Tu canasta sigue guardada.', false);
  } finally {
    enviando = false;
    btn.disabled = false;
    btn.textContent = '✅ Confirmar aporte';
  }
}

function mostrarErrorResumen(msg, inventarioActualizado) {
  const el = $('#resumenError');
  el.textContent = msg + (inventarioActualizado ? ' Actualizamos las cantidades disponibles: revisa tu canasta.' : '');
  el.hidden = false;
  if (inventarioActualizado) {
    cerrar($('#dlgResumen'));
    abrir($('#dlgCarrito'));
    toast(msg, 6000);
  }
}

function construirMensaje(ls, codigo) {
  const c = estado.config;
  const d = sesion.datos;
  const quien = sesion.modo === 'Grupo'
    ? `somos el grupo *${d.nombre}* (líder: ${d.responsable})`
    : `soy *${d.nombre}*`;
  const items = ls.map((l) => `• ${l.it.nombre}: ${fmt(l.q)} ${l.it.unidad}`).join('\n');
  const cuando = [c.fecha_entrega, c.hora_entrega].filter(Boolean).join(' · ');
  const donde = [c.lugar, c.direccion].filter(Boolean).join(' – ');
  return [
    '🎄 *Cena Navideña – La Cosecha En Él*',
    `Hola, ${quien}. Me comprometo a llevar:`,
    items,
    cuando ? `📅 Entrega: ${cuando}` : '',
    donde ? `📍 ${donde}` : '',
    `🔖 Código: ${codigo}`,
    '¡Gracias por sembrar amor! 🙏'
  ].filter(Boolean).join('\n');
}

function abrirExito(texto, codigo, correoEnviado) {
  const num = String(estado.config.whatsapp || '').replace(/\D/g, '');
  $('#msgWa').value = texto;
  $('#btnWa').hidden = !num; // solo se muestra si hay un WhatsApp de la administración en Config
  if (num) $('#btnWa').href = `https://wa.me/${num}?text=${encodeURIComponent(texto)}`;
  $('#exitoTexto').innerHTML = `Tu aporte quedó registrado con el código <strong>${esc(codigo)}</strong>. ${
    correoEnviado ? 'También te enviamos un correo con el resumen (si no lo ves, revisa spam). ' : ''
  }${num ? 'Copia o envía este mensaje por WhatsApp para avisar a la administración.' : 'La administración te escribirá por WhatsApp al número que registraste. Guarda este resumen por si lo necesitas.'}`;
  abrir($('#dlgExito'));
}

async function copiarMensaje() {
  const t = $('#msgWa');
  try {
    await navigator.clipboard.writeText(t.value);
    toast('Mensaje copiado ✅');
  } catch (e) {
    t.focus();
    t.select();
    try { document.execCommand('copy'); toast('Mensaje copiado ✅'); }
    catch (e2) { toast('Mantén presionado el texto para copiarlo.'); }
  }
}

/* ============================ EVENTOS ============================ */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  const id = b.dataset.id;
  switch (act) {
    case 'menos': ajustarPaso(id, -1); break;
    case 'mas': ajustarPaso(id, 1); break;
    case 'agregar': agregarAlCarrito(id); break;
    case 'c-menos': cambiarEnCarrito(id, -1); break;
    case 'c-mas': cambiarEnCarrito(id, 1); break;
    case 'c-quitar':
      delete sesion.carrito[id];
      delete uiQty[id];
      guardarSesion();
      renderTodo();
      break;
    case 'revisar': abrirResumen(); break;
    case 'abrir-carrito': abrir($('#dlgCarrito')); break;
    case 'cerrar-carrito': cerrar($('#dlgCarrito')); break;
    case 'cerrar-resumen': cerrar($('#dlgResumen')); break;
    case 'cerrar-exito': cerrar($('#dlgExito')); break;
    case 'confirmar-envio': enviarAporte(); break;
    case 'copiar': copiarMensaje(); break;
    case 'ver-condiciones': abrirCondiciones(); break;
    case 'cerrar-condiciones': cerrarCondiciones(); break;
    case 'cambiar-datos': cerrar($('#dlgCarrito')); abrirModo(); break;
    case 'cancelar-modo': if (!modoObligatorio()) cerrar($('#dlgModo')); break;
    case 'elegir-modo': mostrarPasoDatos(b.dataset.modo); break;
    case 'volver-modo': mostrarPasoModo(); break;
    case 'reintentar': cargarEstado(false); break;
    default: break;
  }
});

$('#catalogo').addEventListener('input', (e) => {
  const i = e.target.closest('input[data-id]');
  if (i) uiQty[i.dataset.id] = i.value;
});

$('#catalogo').addEventListener('change', (e) => {
  const i = e.target.closest('input[data-id]');
  if (!i) return;
  const it = itemPorId(i.dataset.id);
  if (!it) return;
  const a = ajustarQty(it, parseNum(i.value), sesion.modo || 'Individual');
  uiQty[it.id] = a.q;
  i.value = fmt(a.q);
  errCard(it.id, a.msg);
});

$('#formDatos').addEventListener('submit', guardarDatos);
$('#formDatos').addEventListener('input', (e) => { if (e.target.setCustomValidity) e.target.setCustomValidity(''); });

// Si hubo cambios del inventario mientras la persona escribía, se actualizan al soltar el campo.
document.addEventListener('focusout', () => {
  if (renderPendiente) setTimeout(() => { if (!hayEdicionActiva()) renderTodo(); }, 150);
});

/* ============================== INICIO ============================== */
cargarSesion();
configurarDialogos();
renderCanasta();
cargarEstado(false);
'use strict';

/* =====================================================================
   CENA NAVIDEÑA · La Cosecha En Él  (versión sencilla)
   Pegue aquí la URL de su Apps Script (la que termina en /exec)
   ===================================================================== */
const API_URL = 'https://script.google.com/macros/s/AKfycbwCMYI-tkdBe-IGunFGzGqo_aUOCnKfALd7kHdjXAmMR3ELK7WzxKUpKdL_zXfmefLhmQ/exec';
const REFRESCO_MS = 60000;
const CLAVE_SESION = 'cena-navidena-v3';
const TIPO = 'Individual'; // todos usan el mismo mínimo (columna "Mín. individual" de la hoja)

/* ============================ ESTADO ============================ */
const estado = { config: {}, items: [] };
const sesion = { condLeidas: false, carrito: {}, datos: {} };
const PANTALLAS = ['cargando', 'error', 'cerrado', 'inicio', 'items', 'datos', 'gracias'];
let pantalla = 'cargando';
let enviando = false;
let listo = false;
let gracias = null;

/* ========================== UTILIDADES ========================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => Number(n).toLocaleString('es-CO', { maximumFractionDigits: 2 });
const esMultiplo = (q, paso) => { const r = q / paso; return Math.abs(r - Math.round(r)) < 1e-6; };
const itemPorId = (id) => estado.items.find((i) => i.id === id);
const telefonoValido = (t) => { const d = String(t || '').replace(/\D/g, ''); return d.length >= 7 && d.length <= 15; };

function guardar() {
  try { sessionStorage.setItem(CLAVE_SESION, JSON.stringify(sesion)); } catch (e) { /* sin almacenamiento */ }
}
function cargarSesion() {
  try {
    const s = JSON.parse(sessionStorage.getItem(CLAVE_SESION) || 'null');
    if (s && typeof s === 'object') Object.assign(sesion, s);
  } catch (e) { /* ignorar */ }
}

let toastT;
function toast(msg, ms = 4500) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), ms);
}

/* ===== Reglas de cantidades (iguales a las del servidor) ===== */
function minEfectivo(it) {
  const disp = it.disponible;
  if (disp <= 0) return 0;
  if (disp >= it.minIndividual) return it.minIndividual; // alcanza el mínimo normal
  return disp;                                           // último cupo: lo que quede
}

function ajustarQty(it, q) {
  const min = minEfectivo(it);
  const max = it.disponible;
  if (!isFinite(q)) q = min;
  let r = q;
  if (!esMultiplo(r, it.paso)) r = Math.round(r / it.paso) * it.paso;
  r = r2(r);
  if (r < min) r = min;
  if (r > max) r = max;
  return r2(r);
}

/* ============================ PANTALLAS ============================ */
function mostrar(nombre) {
  pantalla = nombre;
  PANTALLAS.forEach((p) => { $('#s-' + p).hidden = p !== nombre; });
  $('#barra').hidden = nombre !== 'items';
  document.body.classList.toggle('con-barra', nombre === 'items');
  if (nombre === 'inicio') renderInicio();
  if (nombre === 'items') { renderCatalogo(); renderBarra(); }
  if (nombre === 'datos') renderDatos();
  if (nombre === 'gracias') renderGracias();
  actualizarAviso();
  window.scrollTo(0, 0);
}

function actualizarAviso() {
  $('#aviso').hidden = !(estado.config.cerrado && pantalla !== 'cerrado' && pantalla !== 'gracias');
}

function textoEntrega() {
  const c = estado.config;
  return [
    [c.fecha_entrega, c.hora_entrega].filter(Boolean).join(' · '),
    [c.lugar, c.direccion].filter(Boolean).join(' – ')
  ].filter(Boolean).join(' | ');
}

/* ---------- Bienvenida ---------- */
function renderInicio() {
  const c = estado.config;
  const entrega = textoEntrega();
  const reglas = [
    ['🎁', `<b>Todo es por donación.</b> La cena es para ${esc(c.personas || '150')} personas y todo lo que se sirva viene de los aportes de la comunidad.`],
    ['📏', '<b>Cada comida o bebida tiene una cantidad mínima.</b> Puede llevar desde ese mínimo hasta lo que falte. Si desea, puede llevar todo un ítem.'],
    ['👨‍👩‍👧', '<b>Si va a llevar algo con su familia o amigos,</b> una sola persona hace el registro a nombre de todos.'],
    ['📍', `<b>Entrega:</b> ${esc(entrega || 'se confirmará pronto')}.`],
    ['✏️', '<b>Para cambiar o cancelar</b> un aporte, hable con la administración.']
  ];
  $('#reglas').innerHTML = reglas.map((r) => `<li><span class="ico">${r[0]}</span><p>${r[1]}</p></li>`).join('');
  $('#privacidad').textContent = 'Sus datos solo se usan para coordinar la cena y no se muestran completos en la página.';
}

/* ---------- Paso 1: elegir qué llevar ---------- */
function lineasCarrito() {
  return Object.keys(sesion.carrito)
    .map((id) => ({ it: itemPorId(id), q: sesion.carrito[id] }))
    .filter((l) => l.it);
}

function normalizarCarrito() {
  const msgs = [];
  Object.keys(sesion.carrito).forEach((id) => {
    const it = itemPorId(id);
    if (!it || it.disponible <= 0) {
      delete sesion.carrito[id];
      msgs.push(`${it ? it.nombre : 'Un ítem'} ya se completó y salió de su lista.`);
      return;
    }
    const q = ajustarQty(it, sesion.carrito[id]);
    if (q !== sesion.carrito[id]) {
      sesion.carrito[id] = q;
      msgs.push(`Ajustamos ${it.nombre} a ${fmt(q)} ${it.unidad}.`);
    }
  });
  return msgs;
}

function cardHtml(it) {
  const q = sesion.carrito[it.id] || 0;
  const pct = it.total > 0 ? Math.min(100, Math.round((it.comprometido / it.total) * 100)) : 0;
  const completo = it.disponible <= 0;
  const minE = minEfectivo(it);
  const clases = ['card'];
  if (completo) clases.push('completo');
  if (q > 0) clases.push('elegido');
  const id = esc(it.id);

  const control = completo
    ? '<p class="ok-completo">✅ Ya está completo. ¡Gracias!</p>'
    : `<p class="minimo">Cantidad mínima: <b>${fmt(minE)} ${esc(it.unidad)}</b>${minE < it.minIndividual ? ' (quedan pocas)' : ''}</p>
       <div class="ctl">
         <button type="button" class="mb" data-act="menos" data-id="${id}" ${q === 0 ? 'disabled' : ''} aria-label="Quitar de ${esc(it.nombre)}">−</button>
         <div class="cant"><span class="num">${fmt(q)}</span><span class="uni">${esc(it.unidad)}</span></div>
         <button type="button" class="mb mb-mas" data-act="mas" data-id="${id}" ${q >= it.disponible - 1e-9 ? 'disabled' : ''} aria-label="Agregar a ${esc(it.nombre)}">+</button>
       </div>
       ${q > 0
    ? `<p class="lleva si">✅ Usted lleva ${fmt(q)} ${esc(it.unidad)}</p>`
    : '<p class="lleva">Toque el + para llevar</p>'}`;

  return `<article class="${clases.join(' ')}" data-card="${id}">
    <div class="card-cab"><span class="emoji" aria-hidden="true">${esc(it.emoji)}</span><h3>${esc(it.nombre)}</h3></div>
    <p class="meta">Se necesitan <b>${fmt(it.total)}</b> ${esc(it.unidad)} · Faltan <b>${fmt(it.disponible)}</b></p>
    <div class="progress" role="img" aria-label="Avance ${pct} por ciento"><div class="bar" style="width:${pct}%"></div></div>
    ${it.nota ? `<p class="nota">💡 ${esc(it.nota)}</p>` : ''}
    ${control}
  </article>`;
}

function renderCatalogo() {
  const cont = $('#catalogo');
  if (!estado.items.length) {
    cont.innerHTML = '<p class="grande">Todavía no hay ítems configurados.</p>';
    return;
  }
  // Se reemplaza tarjeta por tarjeta para no mover la pantalla.
  const faltan = estado.items.some((it) => !$(`[data-card="${CSS.escape(it.id)}"]`, cont));
  if (faltan || cont.children.length !== estado.items.length) {
    cont.innerHTML = estado.items.map(cardHtml).join('');
    return;
  }
  estado.items.forEach((it) => {
    const old = $(`[data-card="${CSS.escape(it.id)}"]`, cont);
    if (old) old.outerHTML = cardHtml(it);
  });
}

function actualizarCard(id) {
  const it = itemPorId(id);
  const old = $(`[data-card="${CSS.escape(id)}"]`);
  if (it && old) old.outerHTML = cardHtml(it); else renderCatalogo();
  renderBarra();
}

function renderBarra() {
  const n = lineasCarrito().length;
  $('#barraTxt').innerHTML = n ? `Eligió <b>${n}</b> ${n === 1 ? 'cosa' : 'cosas'}` : 'Aún no ha elegido nada';
  $('#barraBtn').disabled = n === 0;
}

function mas(id) {
  const it = itemPorId(id);
  if (!it || it.disponible <= 0) return;
  const cur = sesion.carrito[id] || 0;
  if (cur >= it.disponible - 1e-9) return;
  const objetivo = cur === 0 ? minEfectivo(it) : r2(cur + it.paso);
  sesion.carrito[id] = ajustarQty(it, objetivo);
  guardar();
  actualizarCard(id);
}

function menos(id) {
  const it = itemPorId(id);
  const cur = sesion.carrito[id];
  if (!it || !cur) return;
  let n = r2(cur - it.paso);
  if (!esMultiplo(n, it.paso)) n = r2(Math.floor(n / it.paso + 1e-9) * it.paso);
  if (n < minEfectivo(it) - 1e-9) delete sesion.carrito[id]; else sesion.carrito[id] = n;
  guardar();
  actualizarCard(id);
}

/* ---------- Paso 2: datos y confirmación ---------- */
function renderResumenLleva() {
  const ls = lineasCarrito();
  $('#resumenLleva').innerHTML = `<h3>Usted va a llevar:</h3>
    <ul class="lista">${ls.map((l) => `<li><span>${esc(l.it.emoji)} ${esc(l.it.nombre)}</span><b>${fmt(l.q)} ${esc(l.it.unidad)}</b></li>`).join('')}</ul>
    <button type="button" class="link" data-act="cambiar-items">Cambiar lo que voy a llevar</button>`;
}

function camposHtml(d) {
  const v = (k) => esc(d[k] || '');
  return `
    <div class="campo"><label for="f-nombre">Su nombre completo</label>
      <input id="f-nombre" name="nombre" type="text" maxlength="80" autocomplete="name" value="${v('nombre')}"></div>
    <div class="campo"><label for="f-tel">Su número de celular</label>
      <input id="f-tel" name="telefono" type="tel" inputmode="tel" maxlength="20" autocomplete="tel" value="${v('telefono')}">
      <small>Por ejemplo: 300 123 4567</small></div>
    <div class="campo"><label for="f-correo">Correo electrónico</label>
      <input id="f-correo" name="correo" type="email" inputmode="email" maxlength="120" autocomplete="email" value="${v('correo')}">
      <small>Por ejemplo: nombre@gmail.com</small></div>`;
}

function renderDatos() {
  renderResumenLleva();
  $('#camposDatos').innerHTML = camposHtml(sesion.datos || {});
  $('#formError').hidden = true;
  $('#btnEnviar').disabled = false;
}

function validar(f) {
  const v = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
  if (v('nombre').length < 3) return ['nombre', 'Escriba su nombre completo.'];
  if (!telefonoValido(v('telefono'))) return ['telefono', 'Escriba un número de celular válido, por ejemplo 300 123 4567.'];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v('correo'))) return ['correo', 'Revise su correo electrónico. Debe verse así: nombre@gmail.com'];
  return null;
}

function marcarError(f, campo, msg) {
  const box = $('#formError');
  box.textContent = '⚠️ ' + msg;
  box.hidden = false;
  const el = f.elements[campo];
  if (el) {
    el.classList.add('malo');
    el.focus();
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

async function enviar(e) {
  e.preventDefault();
  if (enviando) return;
  const f = $('#formDatos');
  $$('.malo', f).forEach((i) => i.classList.remove('malo'));
  $('#formError').hidden = true;

  const err = validar(f);
  if (err) { marcarError(f, err[0], err[1]); return; }
  const ls = lineasCarrito();
  if (!ls.length) { mostrar('items'); toast('Elija al menos una cosa para llevar.'); return; }

  const v = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
  sesion.datos = { nombre: v('nombre'), responsable: v('nombre'), telefono: v('telefono'), lider2: '', telefono2: '', correo: v('correo'), integrantes: '', sitio: '' };
  guardar();

  enviando = true;
  const btn = $('#btnEnviar');
  btn.disabled = true;
  btn.textContent = 'Enviando… un momento';

  const payload = { tipo: TIPO, ...sesion.datos, items: ls.map((l) => ({ id: l.it.id, cantidad: l.q })) };
  try {
    const r = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const j = await r.json();
    if (!j.ok) {
      let cambio = false;
      if (j.estado) cambio = aplicarEstado(j.estado).length > 0;
      if (cambio) {
        mostrar('items');
        toast(`${j.error || 'Cambió la disponibilidad.'} Revise lo que va a llevar.`, 8000);
      } else {
        const box = $('#formError');
        box.textContent = '⚠️ ' + (j.error || 'No pudimos registrar su aporte. Intente de nuevo.') + (j.detalle ? ' (Detalle técnico: ' + j.detalle + ')' : '');
        box.hidden = false;
        box.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      return;
    }
    gracias = {
      nombre: sesion.datos.nombre.split(/\s+/)[0],
      codigo: j.codigo,
      correo: !!j.correoEnviado,
      lineas: ls.map((l) => ({ emoji: l.it.emoji, nombre: l.it.nombre, unidad: l.it.unidad, q: l.q }))
    };
    sesion.carrito = {};
    if (j.estado) aplicarEstado(j.estado);
    guardar();
    mostrar('gracias');
  } catch (err2) {
    const box = $('#formError');
    box.textContent = '⚠️ No pudimos conectar. Revise su internet e intente de nuevo. Lo que eligió sigue guardado.';
    box.hidden = false;
  } finally {
    enviando = false;
    btn.disabled = false;
    btn.textContent = '✅ Confirmar lo que voy a llevar';
  }
}

/* ---------- Agradecimiento ---------- */
function renderGracias() {
  const g = gracias;
  if (!g) { mostrar('items'); return; }
  $('#gTitulo').textContent = `¡Gracias, ${g.nombre}!`;
  $('#gResumen').innerHTML = `<h3>Usted se comprometió a llevar:</h3>
    <ul class="lista">${g.lineas.map((l) => `<li><span>${esc(l.emoji)} ${esc(l.nombre)}</span><b>${fmt(l.q)} ${esc(l.unidad)}</b></li>`).join('')}</ul>`;
  const entrega = textoEntrega();
  $('#gEntrega').innerHTML = entrega ? `📍 <b>Entrega:</b> ${esc(entrega)}` : '';
  $('#gExtra').textContent = `Código de su aporte: ${g.codigo}. ${g.correo ? 'También le enviamos un correo de confirmación (si no lo ve, revise la carpeta de spam). ' : ''}La administración se comunicará con usted si es necesario.`;
}

/* ======================== CARGA DE DATOS ======================== */
function aplicarEstado(j) {
  estado.config = j.config || {};
  estado.items = j.items || [];
  const msgs = normalizarCarrito();
  guardar();

  const c = estado.config;
  if (c.titulo) { $('#titulo').textContent = c.titulo; document.title = c.titulo; }
  $('#subtitulo').textContent = c.subtitulo || '';
  actualizarAviso();

  if (pantalla === 'items') { renderCatalogo(); renderBarra(); }
  if (pantalla === 'datos') {
    if (!lineasCarrito().length) mostrar('items'); else renderResumenLleva();
  }
  return msgs;
}

function mostrarErrorCarga(msg) {
  $('#errorTxt').textContent = msg;
  mostrar('error');
}

function iniciar() {
  if (estado.config.cerrado) { mostrar('cerrado'); return; }
  mostrar(sesion.condLeidas ? 'items' : 'inicio');
}

async function cargarEstado(silencioso) {
  if (API_URL.includes('PEGA_AQUI')) {
    mostrarErrorCarga('Falta pegar la URL de Apps Script en app.js (constante API_URL).');
    return;
  }
  try {
    const r = await fetch(API_URL + '?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'Error');
    const msgs = aplicarEstado(j);
    if (!listo) {
      listo = true;
      iniciar();
      setInterval(() => cargarEstado(true), REFRESCO_MS);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) cargarEstado(true); });
    }
    if (msgs.length) toast(msgs[0] + (msgs.length > 1 ? ` (y ${msgs.length - 1} cambio más)` : ''), 6000);
  } catch (err) {
    if (!silencioso && !listo) mostrarErrorCarga('Revise su internet e intente de nuevo. Si el problema sigue, avise a la administración.');
  }
}

/* ============================ EVENTOS ============================ */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = b.dataset.id;
  switch (b.dataset.act) {
    case 'mas': mas(id); break;
    case 'menos': menos(id); break;
    case 'empezar':
      sesion.condLeidas = true;
      guardar();
      mostrar('items');
      break;
    case 'ver-inicio': mostrar('inicio'); break;
    case 'continuar':
      if (!lineasCarrito().length) { toast('Toque el + en lo que va a llevar.'); break; }
      mostrar('datos');
      break;
    case 'cambiar-items': mostrar('items'); break;
    case 'otro': mostrar('items'); break;
    case 'reintentar': mostrar('cargando'); cargarEstado(false); break;
    default: break;
  }
});

$('#formDatos').addEventListener('submit', enviar);
$('#formDatos').addEventListener('input', (e) => {
  if (e.target.classList) e.target.classList.remove('malo');
  $('#formError').hidden = true;
});

/* ============================== INICIO ============================== */
cargarSesion();
cargarEstado(false);
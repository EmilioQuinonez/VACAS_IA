const $ = (id) => document.getElementById(id);
let info = null, mode = "nueva", lastResult = null;
const pct = (v) => (100 * v).toFixed(1) + " %";
const pct0 = (v) => Math.round(100 * v) + " %";
// Sin decimales, salvo que dos valores que se comparan se redondeen igual (33.7 % contra 33.8 %).
const pctVs = (v, other) => pct0(v) === pct0(other) ? pct(v) : pct0(v);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
// Nombres reales de vacas y máquinas (Data/mapa_id_vacas.csv); sin el mapa se muestra el identificador.
const cowName = (id) => info?.etiquetas?.vacas?.[id] ?? id;
const machineName = (id) => info?.etiquetas?.maquinas?.[id] ?? id;
const byName = (name) => (a, b) => name(a).localeCompare(name(b), "es", {numeric: true});
// Duraciones en minutos (de tiempos.py) a «5 min 17 s» o «56 s».
function fmtDur(minutes) {
  const total = Math.round(Math.abs(minutes) * 60), m = Math.floor(total / 60), s = total % 60;
  return m ? (s ? `${m}\u00a0min ${s}\u00a0s` : `${m}\u00a0min`) : `${s}\u00a0s`;
}
const fmtExtra = (minutes) => (minutes < 0 ? "−" : "+") + fmtDur(minutes);
const fmtDate = (s) => { const [d, t] = s.split(" "); const [y, m, dd] = d.split("-"); return `${dd}/${m}/${y} ${t.slice(0, 5)}`; };

// Íconos de static/iconos.svg: acompañan al texto, nunca lo reemplazan (por eso aria-hidden).
const ico = (id, cls = "") => `<svg class="ico ${cls}" aria-hidden="true"><use href="iconos.svg#${id}"/></svg>`;
const EVENT_ICONS = {
  mechanical_connection_failure_event: "pezonera", health_anomaly_event: "salud",
  behavior_interruption_event: "patada", alguna_anomalia: "alerta",
};
const eventName = (id) => info.eventos.find((e) => e.id === id).nombre;
// El nombre del evento abre al pasar el cursor una ventanita con qué es (glosario de eventos de traduccion.py).
const eventLabel = (id) => `${ico(EVENT_ICONS[id])}<span class="var-link ev-link" tabindex="0" data-ev="${id}"
  aria-describedby="var-pop">${esc(eventName(id))}</span>`;
// Primero alguna anomalía (la pregunta principal) y después los tres eventos.
const eventsFirstAny = () => [...info.eventos].sort((a, b) => (b.id === "alguna_anomalia") - (a.id === "alguna_anomalia"));

const emptyState = (text) => `<div class="empty">
  <svg class="empty-art" viewBox="0 0 240 96" aria-hidden="true">
    <use href="iconos.svg#vaca" x="20" y="10" width="76" height="76" class="art-cow"/>
    <path d="M108 48h34m-7-7 7 7-7 7" class="art-arrow"/>
    <use href="iconos.svg#robot" x="148" y="10" width="76" height="76" class="art-robot"/>
  </svg><p>${text}</p></div>`;

async function api(path, body) {
  const response = await fetch(path, body ? {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)} : {});
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Error en la petición");
  return data;
}

function thi(t, rh) { return (1.8 * t + 32) - (0.55 - 0.0055 * rh) * (1.8 * t - 26); }
function updateThi() {
  const t = parseFloat($("temperatura").value), rh = parseFloat($("humedad").value);
  $("thi").textContent = isNaN(t) || isNaN(rh) ? "" : `THI de la sesión: ${thi(t, rh).toFixed(1)}`;
}

function setMode(next) {
  mode = next;
  document.querySelectorAll(".modes button").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  $("nueva").hidden = mode !== "nueva";
  $("existente").hidden = mode !== "existente";
  $("mode-hint").textContent = mode === "nueva"
    ? "Capturas lo que se sabe al entrar al robot; el resto sale del historial de la vaca."
    : "Predice un ordeño que ya está en los datos y muestra si el evento ocurrió.";
}

async function loadCow() {
  const cow = await api(`/api/vacas/${encodeURIComponent($("vaca").value)}`);
  $("ultimo").textContent = `Último ordeño: ${fmtDate(cow.ultimo)}`;
  const [date, time] = cow.sugerido.split(" ");
  $("fecha").value = date; $("hora").value = time.slice(0, 5);
  $("maquina").value = cow.maquina; $("numero").value = cow.numero_ordeno;
  $("temperatura").value = cow.temperatura; $("humedad").value = cow.humedad;
  $("horas").value = cow.horas_thi_alto_24h;
  $("ordeno").innerHTML = cow.ordenos.map((s) => `<option value="${s}">${fmtDate(s)}</option>`).join("");
  updateThi();
}

// Ubre vista desde arriba (cabeza hacia arriba) con el cuarto de la variable resaltado.
const QUARTERS = {di: "delantero izquierdo", dd: "delantero derecho", ti: "trasero izquierdo", td: "trasero derecho"};
function udder(variable) {
  const quarter = variable.match(/^blood_diff_(di|dd|ti|td)$/)?.[1];
  if (!quarter) return "";
  const cell = (q, x, y) => `<rect x="${x}" y="${y}" width="40" height="30" rx="10" class="${q === quarter ? "on" : ""}"/>
    <circle cx="${x + 20}" cy="${y + 15}" r="4"/>`;
  return `<figure class="udder"><svg viewBox="0 0 96 76" role="img" aria-label="Cuarto ${QUARTERS[quarter]}">
      <text x="48" y="8">cabeza ↑</text>${cell("di", 6, 12)}${cell("dd", 50, 12)}${cell("ti", 6, 44)}${cell("td", 50, 44)}
    </svg><figcaption>Cuarto ${QUARTERS[quarter]}</figcaption></figure>`;
}

// La variable que más aumenta el riesgo (mayor aporte positivo), con su explicación sin
// tecnicismos y qué revisar.
function factorList(factors) {
  if (!factors.length) return `<p class="hint factors-note">Ninguna variable aumenta el riesgo frente a una vaca promedio.</p>`;
  return `<ol class="factors"><li class="factors-title">Variable más importante</li>${factors.map((f) => `
    <li><span class="name">${ico(f.icono)}${esc(f.nombre)}</span>
      <div class="value">${esc(f.valor_legible)}</div>
      ${udder(f.variable)}
      <div class="up">▲ aumenta el riesgo</div>
      <details><summary>¿Qué significa y qué hacer?</summary>
        ${f.significado ? `<p>${esc(f.significado)}</p><p class="action"><b>Qué revisar:</b> ${esc(f.accion)}</p>` : ""}
        <p class="tech">Variable ${esc(f.variable)} · valor ${esc(f.valor)} · aporte +${f.aporte.toFixed(3)} log-odds</p>
      </details>
    </li>`).join("")}</ol>`;
}

function renderResults(data) {
  const events = info.eventos;
  const times = data.tiempo;
  const header = `<tr><th>Evento</th><th>Probabilidad</th><th>Umbral de alerta</th>${times ? "<th>Si ocurre, tarda</th>" : ""}${data.real ? "<th>Real</th>" : ""}</tr>`;
  const rows = events.map((e) => {
    const r = data.resultados[e.id];
    return `<tr><td><span class="event-cell">${eventLabel(e.id)}</span></td>
      <td class="num">${pct(r.probabilidad)} ${r.alerta ? '<span class="badge alert">alerta</span>' : ""}</td>
      <td class="num">${pct(r.umbral)}</td>${times ? `<td class="num">${fmtExtra(times.eventos[e.id].extra_mediana)}</td>` : ""}${data.real ? `<td>${data.real[e.id] ? "ocurrió" : "no ocurrió"}</td>` : ""}</tr>`;
  }).join("");

  const detail = `<div class="model"><h3>${esc(info.modelo.nombre)}</h3><div class="cards">${events.map((e) => {
    const r = data.resultados[e.id];
    return `<div class="card">
      <div class="event">${eventLabel(e.id)}</div>
      <div class="prob">${pct(r.probabilidad)}</div>
      <div class="meter"><span style="width:${(100 * r.probabilidad).toFixed(1)}%"></span><i style="left:${(100 * r.umbral).toFixed(1)}%"></i></div>
      <span class="badge ${r.alerta ? "alert" : "ok"}">${r.alerta ? "Alerta" : "Sin alerta"} · umbral ${pct(r.umbral)}</span>
      ${data.real ? `<div class="real">Real: ${data.real[e.id] ? "ocurrió" : "no ocurrió"}</div>` : ""}
      ${times ? `<p class="delay">${ico("reloj")}<span>${delayText(e.id, times)}</span></p>` : ""}
      ${factorList(r.factores)}
    </div>`;
  }).join("")}</div></div>`;

  const notes = (data.avisos || []).map((a) => `<p class="notice">${ico("alerta")}${esc(a)}</p>`).join("");
  $("tab-resultados").innerHTML = `<h2 class="cow-title">${ico("vaca")}Vaca ${esc(cowName(data.vaca))} · ${fmtDate(data.inicio)}</h2>${notes}
    <div class="table-wrap"><table>${header}${rows}</table></div>${detail}`;
  $("tab-variables").innerHTML = `<p class="hint">Valores con los que se predijo la sesión, en sus unidades. Casi todas
    describen ordeños anteriores de la vaca o del hato; en la pestaña <b>Glosario</b> está qué significa cada una.</p>
    <div class="table-wrap"><table><tr><th>Variable</th><th>Valor</th></tr>${data.variables.map((v) =>
      `<tr><td><span class="var-name">${ico(v.icono)}${esc(v.nombre)}</span><div class="tech">${esc(v.variable)}</div></td>
        <td class="num">${esc(v.valor)}</td></tr>`).join("")}</table></div>`;
}

function performanceTable(name, performance) {
  const metrics = Object.keys(Object.values(performance)[0]);
  return `<div class="model"><h3>${esc(name)}</h3><div class="table-wrap"><table>
    <tr><th>Evento</th>${metrics.map((k) => `<th>${k}</th>`).join("")}</tr>
    ${info.eventos.map((e) => `<tr><td><span class="event-cell">${eventLabel(e.id)}</span></td>${metrics.map((k) => {
      const v = performance[e.id][k];
      return `<td class="num">${v === null ? "—" : v.toFixed(3)}</td>`;
    }).join("")}</tr>`).join("")}
  </table></div></div>`;
}

function renderPerformance() {
  const baseline = info.linea_base
    ? performanceTable("Línea base sin modelo: persistencia", info.linea_base) +
      `<p class="hint">Alerta si el ordeño anterior de la vaca tuvo el evento (src/EVALUATION/lineas_base.py). No da probabilidad, así que no tiene Brier.</p>`
    : "";
  $("tab-desempeno").innerHTML = `<p class="hint">${info.modelo.nombre} se reentrenó con todos los ordeños, así que no tiene
    un periodo de prueba propio. Se muestra como referencia el modelo con los mismos ajustes evaluado en test (el 15 % más reciente
    de las sesiones). F1, recall y precisión usan el umbral elegido para detectar al menos 80 % de los eventos; Brier mide la
    calibración de la probabilidad (más bajo es mejor).</p>` +
    performanceTable(info.modelo.desempeno_de || info.modelo.nombre, info.modelo.desempeno) + baseline;
}

function renderGlossary() {
  const events = `<h3 class="section-title">Eventos que predice el modelo</h3>
    <dl class="glossary">${eventsFirstAny().map((e) => `<div>
      <dt><span class="glossary-icon">${ico(EVENT_ICONS[e.id])}</span><span>${esc(e.nombre)}</span></dt>
      <dd>${esc(e.que_es)}</dd>
      <dd>Cuenta como evento si:<ul class="var-pop-list">${e.cuenta.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></dd>
      <dd>${esc(e.por_que)}</dd>
      <dd class="action"><b>Qué revisar:</b> ${esc(e.accion)}</dd>
    </div>`).join("")}</dl>
    <h3 class="section-title">Variables</h3>`;
  $("tab-glosario").innerHTML = `<p class="hint">Qué es cada evento que predice el modelo, qué significa cada variable que
    puede aparecer como la más importante y qué revisar. Son sugerencias: es una asociación que encontró el modelo, no
    una causa, y no sustituye la revisión del veterinario o del técnico.</p>${events}
    <dl class="glossary">${info.glosario.map((g) => `<div>
      <dt><span class="glossary-icon">${ico(g.icono)}</span><span>${esc(g.nombre)}<span class="tech">${esc(g.variable)}</span></span></dt>
      <dd>${esc(g.significado)}</dd>
      <dd class="action"><b>Qué revisar:</b> ${esc(g.accion)}</dd>
    </div>`).join("")}</dl>`;
}

// --- Gráficas: velocímetros del XGBoost. «Alguna anomalía» va en grande y los otros tres eventos en
// velocímetros chicos.

// Estado de un evento: alerta desde el umbral; «vigilar» desde la mitad del umbral (regla de la interfaz).
const STATES = {
  alerta: {label: "Alerta", icon: "alerta", rank: 2},
  vigilar: {label: "Vigilar", icon: "ojo", rank: 1},
  normal: {label: "Normal", icon: "check", rank: 0},
};
const stateOf = (r) => r.alerta ? "alerta" : r.probabilidad >= r.umbral / 2 ? "vigilar" : "normal";
const stateBadge = (state) => `<span class="state st-${state}">${ico(STATES[state].icon)}${STATES[state].label}</span>`;
const realText = (eventId) => lastResult.real ? `<span class="viz-real">Real: ${lastResult.real[eventId] ? "ocurrió" : "no ocurrió"}</span>` : "";
const mainFactor = (r) => r.factores[0];
const joinNames = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`;

function whyLine(r, withAction) {
  const f = mainFactor(r);
  if (!f) return `<p class="why muted">Ninguna variable aumenta el riesgo frente a una vaca promedio.</p>`;
  // Al pasar el cursor por el nombre (o enfocarlo) se ve qué significa y qué revisar, si está en el glosario.
  const name = f.significado
    ? `<span class="var-link" tabindex="0" aria-describedby="var-pop">${esc(f.nombre)}${ico("info", "var-link-ico")}</span>`
    : `<b>${esc(f.nombre)}</b>`;
  return `<p class="why">${ico(f.icono)}<span>Lo que más pesó: ${name}${f.valor_legible ? ` · ${esc(f.valor_legible)}` : ""}</span></p>
    ${udder(f.variable)}
    ${withAction ? `<p class="todo"><b>Qué revisar:</b> ${esc(f.accion)}</p>` : ""}`;
}

// Franja de veredicto: el estado de «alguna anomalía» (la referencia de toda la página) y, como detalle, los
// eventos concretos en alerta o vigilar.
function verdict() {
  const results = lastResult.resultados, cow = esc(cowName(lastResult.vaca)), state = stateOf(results.alguna_anomalia);
  const named = (st) => info.eventos.filter((e) => e.id !== "alguna_anomalia" && stateOf(results[e.id]) === st)
    .map((e) => eventName(e.id).toLowerCase());
  const detail = [["alerta", "en alerta"], ["vigilar", "para vigilar"]].map(([st, label]) => named(st).length
    ? `${joinNames(named(st))} ${label}` : "").filter(Boolean).join("; ");
  const text = {
    alerta: `Revisar a la vaca ${cow}: alerta de alguna anomalía`,
    vigilar: `Vigilar a la vaca ${cow}: alguna anomalía cerca del umbral`,
    normal: `Sin alerta de alguna anomalía: ordeño normal para la vaca ${cow}`,
  }[state] + (detail ? ` (${esc(detail)}).` : ".");
  return `<div class="verdict st-${state}"><span class="verdict-light">${ico(STATES[state].icon)}</span><div><p>${text}</p></div></div>`;
}

// --- Tiempo del ordeño (src/EVALUATION/duracion_por_evento.py): cuánto suele alargarse si ocurre cada evento.

// Frase de cuánto se alarga el ordeño si ocurre el evento, frente a lo normal de la vaca.
function delayText(eventId, t = lastResult.tiempo) {
  const e = t.eventos[eventId];
  const range = t.normal != null ? ` (${fmtDur(t.normal)} → ${fmtDur(e.esperado)})` : "";
  return `Si ocurre, el ordeño suele tardar <b>${fmtDur(e.extra_mediana)} más</b> que uno normal de esta vaca${range}.`;
}
const delayLine = (eventId) => lastResult.tiempo ? `<p class="delay">${ico("reloj")}<span>${delayText(eventId)}</span></p>` : "";

// Evento de referencia del tiempo del ordeño: entre los que están en alerta o vigilar (incluida «alguna
// anomalía»), el que más alarga el ordeño. Si todos están en normal, no hay atraso que mostrar.
function mainDelayEvent() {
  const r = lastResult.resultados, t = lastResult.tiempo;
  if (!t) return null;
  const flagged = info.eventos.map((e) => e.id).filter((id) => stateOf(r[id]) !== "normal");
  return flagged.sort((a, b) => t.eventos[b].extra_mediana - t.eventos[a].extra_mediana)[0] ?? null;
}

// Reloj corto para la animación: 7.4 min → «7:24».
const clock = (minutes) => { const total = Math.round(minutes * 60); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`; };
const WALK_MS = 5000;  // Duración de la animación

// Línea de tiempo del ordeño: tramo normal de la vaca (azul) y atraso de alguna anomalía (color de su estado),
// con una vaca que camina encima. Es HTML con tamaños en px (no un SVG que se escala), para que la vaca y los
// textos midan lo mismo en un teléfono chico y en uno grande. playWalk() la anima; aquí se dibuja vacía.
function walkLine(normal, extra, state) {
  const total = normal + extra, mark = 100 * normal / total;
  const markParts = extra > 0 ? [`<span class="walk-mark" style="left:${mark.toFixed(2)}%"></span>`,
    `<span class="walk-mark-label" style="right:${(100 - mark).toFixed(2)}%">lo normal: ${clock(normal)}</span>`] : ["", ""];
  return `<div class="walk st-${state}" data-normal="${normal}" data-extra="${extra}" role="img"
      aria-label="Ordeño normal de ${clock(normal)}${extra > 0 ? ` más ${fmtDur(extra)} de atraso` : ""}">
    <div class="walk-stage">
      <div class="walk-cow" id="walk-cow"><span class="walk-clock" id="walk-clock">0:00</span>
        <svg class="walk-cow-ico" viewBox="0 -2 64 46" aria-hidden="true"><use href="iconos.svg#vaca-lado"/></svg></div>
    </div>
    <div class="walk-track"><span class="walk-normal" id="walk-n"></span>
      <span class="walk-extra" id="walk-x" style="left:${mark.toFixed(2)}%"></span>${markParts[0]}</div>
    <div class="walk-axis"><span>0:00</span>${markParts[1]}</div>
    <button type="button" class="walk-replay" id="walk-replay">${ico("historial")}Repetir</button>
  </div>`;
}

// Corre la animación una vez (~5 s): la vaca avanza a lo largo del ordeño y la barra se llena detrás de ella.
// Con «reducir movimiento» en el sistema se muestra directo el final.
let walkFrame = null;
function playWalk() {
  const el = document.querySelector(".walk");
  cancelAnimationFrame(walkFrame);
  if (!el) return;
  const normal = Number(el.dataset.normal), extra = Number(el.dataset.extra), total = normal + extra;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches, t0 = performance.now();
  const frame = (now) => {
    if (!$("walk-n")) return;  // La página se volvió a dibujar a media animación
    const p = still ? 1 : Math.min(Math.max(now - t0, 0) / WALK_MS, 1), m = total * p;
    $("walk-n").style.width = `${(100 * Math.min(m, normal) / total).toFixed(2)}%`;
    $("walk-x").style.width = `${(100 * Math.max(0, m - normal) / total).toFixed(2)}%`;
    const cow = $("walk-cow");
    cow.style.left = `max(0px, calc(${(100 * p).toFixed(2)}% - var(--cow)))`;  // El hocico va en el avance
    cow.style.transform = `translateY(${p < 1 ? (-Math.abs(Math.sin(now / 110)) * 2).toFixed(1) : 0}px)`;
    $("walk-clock").textContent = clock(m);
    if (p < 1) walkFrame = requestAnimationFrame(frame);
  };
  walkFrame = requestAnimationFrame(frame);
}
$("tab-graficas").addEventListener("click", (e) => { if (e.target.closest("#walk-replay")) playWalk(); });

// Tiempo del ordeño, lo primero después del veredicto: en grande, el atraso del evento principal (el que más
// alarga el ordeño entre los que están en alerta o vigilar) sobre lo normal de la vaca; en chico, los demás.
function timeSection() {
  const t = lastResult.tiempo, results = lastResult.resultados;
  if (!t) return "";
  const main = mainDelayEvent(), cow = esc(cowName(lastResult.vaca));
  let head, walk = "";
  if (t.normal == null) {
    head = `La vaca ${cow} no tiene ordeños sin evento antes de esta sesión para saber cuánto dura uno normal.`;
  } else if (main) {
    const e = t.eventos[main];
    head = `Si ocurre <span class="var-link ev-link" tabindex="0" data-ev="${main}" aria-describedby="var-pop">${esc(eventName(main).toLowerCase())}${ico("info", "var-link-ico")}</span>, este ordeño se atrasa <b class="time-extra st-${stateOf(results[main])}">${fmtDur(e.extra_mediana)}</b>
      <span class="nowrap">(${fmtDur(t.normal)} → ${fmtDur(e.esperado)}).</span>`;
    walk = walkLine(t.normal, e.extra_mediana, stateOf(results[main]));
  } else {
    head = `Se espera un ordeño normal: <b>${fmtDur(t.normal)}</b>, lo que suele durar la vaca ${cow}.`;
    walk = walkLine(t.normal, 0, "normal");
  }
  const others = eventsFirstAny().filter((ev) => ev.id !== main);
  const max = Math.max(...Object.values(t.eventos).map((e) => e.extra_mediana));
  const rows = others.map((ev) => {
    const e = t.eventos[ev.id], state = stateOf(results[ev.id]);
    return `<div class="delay-row st-${state}" tabindex="0" data-event="${ev.id}">
      <span class="delay-name">${eventLabel(ev.id)}</span>
      <span class="delay-track"><span class="delay-bar" style="width:${(100 * e.extra_mediana / max).toFixed(1)}%"></span></span>
      <span class="delay-val">${fmtExtra(e.extra_mediana)}</span>
      <span class="delay-state">${state === "normal" ? "" : stateBadge(state)}</span>
    </div>`;
  }).join("");
  const real = t.real != null && t.normal != null
    ? `<p class="time-real">${ico("historial")}<span>Este ordeño duró <b>${fmtDur(t.real)}</b>: ${fmtExtra(t.real - t.normal)} frente a lo normal.</span></p>` : "";
  return `<h3 class="section-title">${ico("reloj")}Tiempo del ordeño</h3>
    <section class="time-card">
      <p class="time-head">${head}</p>
      ${walk}${real}
      <p class="time-normal">${main ? "Otros eventos" : "Si ocurre un evento"}, el ordeño suele tardar:</p>
      <div class="delay-chart" aria-label="Minutos extra si ocurre cada evento">${rows}</div>
      <p class="hint">Lo normal es la mediana de los últimos ${t.ordenos_normales} ordeños sin evento de la vaca. El atraso es
        la mediana de los ordeños con ese evento en test (${fmtDate(t.periodo[0] + " 00:00").slice(0, 10)} a
        ${fmtDate(t.periodo[1] + " 00:00").slice(0, 10)}, ${t.ordenos_test.toLocaleString("es-MX")} ordeños); pasa el cursor
        sobre una barra para ver el promedio.</p>
    </section>`;
}

// Ficha de la máquina: carga en test, tasa de sangre y espera de las 3 máquinas.
const factRow = (icon, name, value) => `<div class="fact"><dt>${ico(icon)}${esc(name)}</dt><dd>${value}</dd></div>`;
function machineCard() {
  const t = lastResult.tiempo, current = lastResult.maquina, m = t?.maquinas?.[current];
  const rows = [
    m && factRow("numero", "Ordeños al día", Math.round(m.ordenos_por_dia)),
    m && factRow("grafica", "Ocupación", pct0(m.ocupacion)),
    m && factRow("reloj", "Duración media del ordeño", fmtDur(m.duracion_media_min)),
    factRow("gota", "Visitas con sangre (30 días)", esc(lastResult.sangre_maquina)),
  ].filter(Boolean).join("");
  const all = t?.maquinas ? Object.entries(t.maquinas).sort(([a], [b]) => machineName(a).localeCompare(machineName(b), "es", {numeric: true})) : [];
  const max = Math.max(...all.map(([, x]) => x.espera_min));
  const compare = all.length ? `<p class="fact-sub">Espera estimada en las 3 máquinas</p>
    <div class="cmp">${all.map(([code, x]) => `<div class="cmp-row${code === current ? " is-current" : ""}">
      <span>${esc(machineName(code))}</span>
      <span class="delay-track"><span class="cmp-bar" style="width:${(100 * x.espera_min / max).toFixed(1)}%"></span></span>
      <span class="delay-val">${fmtDur(x.espera_min)}</span></div>`).join("")}</div>` : "";
  return `<section class="fact-card">
    <h4>${ico("robot")}${esc(machineName(current))}</h4>
    <dl>${rows}</dl>${compare}
    ${m ? `<p class="hint">Ordeños al día, ocupación, duración y espera: periodo de test.</p>` : ""}
  </section>`;
}
// Tarjeta de la vaca: se queda fija arriba mientras se recorre «Resultado» (position: sticky), con sus datos
// principales antes del ordeño (ficha_vaca de app.py) y lo normal de su ordeño. Se pliega al tocar el nombre
// (útil en teléfonos chicos) y recuerda si quedó plegada al predecir otra vez.
const COW_LABELS = {
  dias_en_leche: "En leche", dias_en_hato: "En el hato", estado_numero_de_ordeno: "Ordeño del día",
  intervalo_horas: "Último ordeño", produccion_previa: "Leche anterior",
};
let cowOpen = true;
function cowCard() {
  const t = lastResult.tiempo;
  const item = (icon, name, value) => `<div class="cow-item"><dt>${ico(icon)}${esc(name)}</dt><dd>${value}</dd></div>`;
  const items = lastResult.ficha_vaca.map((v) => item(v.icono, COW_LABELS[v.variable] ?? v.nombre,
    (v.variable === "intervalo_horas" ? "hace " : "") + esc(v.valor))).join("");
  const normal = t?.normal != null ? item("reloj", "Ordeño normal", fmtDur(t.normal)) : "";
  return `<details class="cow-card"${cowOpen ? " open" : ""}>
    <summary aria-label="Datos de la vaca (tocar para plegar o desplegar)">
      <span class="cow-name">${ico("vaca")}Vaca ${esc(cowName(lastResult.vaca))}</span>
      <small>${fmtDate(lastResult.inicio)} · ${esc(machineName(lastResult.maquina))}</small>
      ${ico("chevron", "cow-chevron")}</summary>
    <dl>${items}${normal}</dl>
  </details>`;
}
$("tab-graficas").addEventListener("toggle", (e) => { if (e.target.matches(".cow-card")) cowOpen = e.target.open; }, true);

// Velocímetro (medio círculo): zonas normal / vigilar / alerta sobre 0-100 %, marca del umbral y aguja en
// la probabilidad.
function gaugeSvg(r) {
  const cx = 100, cy = 100, R = 80, p = Math.min(1, r.probabilidad), u = r.umbral;
  const pt = (v, radius) => [cx - radius * Math.cos(Math.PI * v), cy - radius * Math.sin(Math.PI * v)];
  const xy = ([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  const arc = (a, b, zone) => b > a ? `<path class="zone z-${zone}" d="M ${xy(pt(a, R))} A ${R} ${R} 0 0 1 ${xy(pt(b, R))}"/>` : "";
  const line = (a, b, cls) => `<line class="${cls}" x1="${a[0].toFixed(2)}" y1="${a[1].toFixed(2)}" x2="${b[0].toFixed(2)}" y2="${b[1].toFixed(2)}"/>`;
  return `<svg viewBox="0 0 200 122" class="gauge" role="img"
      aria-label="${pct0(p)}; ${STATES[stateOf(r)].label}; alerta desde ${pct0(u)}">
    ${arc(0, u / 2, "normal")}${arc(u / 2, u, "vigilar")}${arc(u, 1, "alerta")}
    ${line(pt(u, R - 13), pt(u, R + 13), "gauge-thr")}
    <text class="gauge-end" x="${cx - R}" y="${cy + 20}">0</text><text class="gauge-end" x="${cx + R}" y="${cy + 20}">100</text>
    ${line([cx, cy], pt(p, R - 24), "needle")}<circle class="hub" cx="${cx}" cy="${cy}" r="7"/>
  </svg>`;
}

// «Alguna anomalía» en grande: velocímetro, número, las tres zonas escritas con su rango (se resalta la
// zona en la que cae), una frase que lo resume y lo que más pesó.
function heroGauge() {
  const r = lastResult.resultados.alguna_anomalia, state = stateOf(r), u = r.umbral;
  const pv = pctVs(r.probabilidad, u), uv = pctVs(u, r.probabilidad);
  const zones = [["normal", `0 a ${pct0(u / 2)}`], ["vigilar", `${pct0(u / 2)} a ${uv}`], ["alerta", `${uv} a 100 %`]];
  const sentence = {
    alerta: `Está en alerta: ${pv}, por encima del umbral de ${uv}.`,
    vigilar: `Está cerca del umbral: ${pv}; la alerta empieza en ${uv}.`,
    normal: `Está en zona normal: ${pv}; la alerta empieza en ${uv}.`,
  }[state];
  return `<section class="hero st-${state}" data-event="alguna_anomalia">
    <h4>${eventLabel("alguna_anomalia")} ${realText("alguna_anomalia")}</h4>
    <div class="hero-chart">${gaugeSvg(r)}<p class="hero-value">${pv}</p></div>
    <div class="zone-scale" aria-label="Zonas del velocímetro">${zones.map(([z, range]) => `<div class="zone-item p-${z}${z === state ? " is-on" : ""}">
      <i class="zone-swatch"></i><span class="zone-name">${z === state ? ico(STATES[z].icon) : ""}${STATES[z].label}</span>
      <small>${range}</small></div>`).join("")}</div>
    <p class="hero-sentence">${sentence}</p>
    ${moreInfo(state, delayLine("alguna_anomalia"), r)}
  </section>`;
}

// Detalle bajo cada velocímetro (tiempo extra, lo que más pesó y qué revisar), en una pestaña desplegable que
// empieza cerrada. El tiempo extra y qué revisar solo van si el evento está en Vigilar o Alerta.
function moreInfo(state, delay, r) {
  const flagged = state !== "normal";
  return `<details class="more">
    <summary>${ico("info")}<span>${flagged ? "Por qué y qué revisar" : "Por qué"}</span>${ico("chevron", "more-chevron")}</summary>
    <div class="more-body">${flagged ? delay : ""}${whyLine(r, flagged)}</div>
  </details>`;
}

// Velocímetros chicos de los otros tres eventos.
function smallGauges() {
  const results = lastResult.resultados;
  return `<div class="gauge-grid">${info.eventos.filter((e) => e.id !== "alguna_anomalia").map((e) => {
    const r = results[e.id], state = stateOf(r);
    return `<section class="gauge-card st-${state}" data-event="${e.id}">
      <h4>${eventLabel(e.id)}</h4>
      ${gaugeSvg(r)}
      <p class="gauge-value">${pctVs(r.probabilidad, r.umbral)}</p>
      <p class="gauge-meta">${stateBadge(state)} <span>alerta desde ${pctVs(r.umbral, r.probabilidad)}</span></p>
      <p class="gauge-real">${realText(e.id)}</p>
      ${moreInfo(state, delayLine(e.id), r)}
    </section>`;
  }).join("")}</div>`;
}

const gaugeLegend = `<p class="hint key-row"><span class="key-zone z-normal"></span>Normal <span class="key-zone z-vigilar"></span>Vigilar
  (desde la mitad del umbral) <span class="key-zone z-alerta"></span>Alerta (desde el umbral del modelo) <span class="key-tick"></span>Umbral de alerta</p>`;

function renderCharts() {
  if (!lastResult) { $("tab-graficas").innerHTML = emptyState("Elige una vaca, captura la sesión y presiona <b>Predecir</b>."); return; }
  $("tab-graficas").innerHTML = `<p class="hint">Velocímetros de ${esc(info.modelo.nombre)}. Presiona <b>Por qué</b> bajo un
      velocímetro para ver lo que más pesó y qué revisar; pasa el cursor por un nombre subrayado para ver qué significa.</p>
    ${cowCard()}
    ${verdict()}
    ${timeSection()}
    ${machineCard()}
    <h3 class="section-title">${ico("diana")}Probabilidad de cada evento</h3>
    ${heroGauge()}
    <h3 class="section-title">Cada evento</h3>
    ${smallGauges()}${gaugeLegend}`;
  playWalk();
}

// Tooltip compartido: valor primero y después el contexto (textContent: los nombres vienen de datos).
function tip(lines, x, y) {
  const el = $("viz-tip");
  el.replaceChildren(...lines.map((text, i) => {
    const div = document.createElement("div");
    div.textContent = text;
    div.className = i === 0 ? "tip-value" : i === 1 ? "tip-label" : "";
    return div;
  }));
  el.hidden = false;
  const box = el.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(x + 14, window.innerWidth - box.width - 8))}px`;
  el.style.top = `${Math.max(8, y - box.height - 12)}px`;
}
const hideTip = () => { $("viz-tip").hidden = true; };

// Tooltip de las barras de «Tiempo del ordeño» (los velocímetros no llevan tooltip).
function delayTip(el, x, y) {
  const t = lastResult.tiempo, e = t.eventos[el.dataset.event];
  tip([`${fmtExtra(e.extra_mediana)} (mediana)`, `${eventName(el.dataset.event)} · tiempo extra si ocurre`,
    `En promedio: ${fmtExtra(e.extra_media)}`,
    t.normal != null ? `Duración esperada: ${fmtDur(e.esperado)} (normal ${fmtDur(t.normal)})` : ""].filter(Boolean), x, y);
}
$("tab-graficas").addEventListener("pointermove", (e) => {
  if (e.target.closest(".var-link, #var-pop")) { hideTip(); return; }
  const el = e.target.closest(".delay-row");
  if (el) delayTip(el, e.clientX, e.clientY); else hideTip();
});
$("tab-graficas").addEventListener("pointerleave", hideTip);
$("tab-graficas").addEventListener("focusin", (e) => {
  if (e.target.closest(".var-link")) return;
  const el = e.target.closest(".delay-row");
  if (el) { const b = el.getBoundingClientRect(); delayTip(el, b.left + b.width / 2, b.top); }
});
$("tab-graficas").addEventListener("focusout", hideTip);

// --- Ventanitas de explicación: la variable de «Lo que más pesó» (qué significa y qué revisar) y los nombres de
// los eventos (qué es y qué cuenta como evento). Aparecen al pasar el cursor por el nombre y siguen abiertas
// mientras el cursor esté en el nombre o en la ventanita; también con el foco (teclado) o al tocar en el celular.
function variablePop(link) {
  const f = mainFactor(lastResult.resultados[link.closest("[data-event]").dataset.event]);
  return `<div class="var-pop-head"><span class="glossary-icon">${ico(f.icono)}</span><h4>${esc(f.nombre)}</h4></div>
    ${f.valor_legible ? `<p class="var-pop-value">En este ordeño: <b>${esc(f.valor_legible)}</b></p>` : ""}
    <p>${esc(f.significado)}</p>
    <p class="action"><b>Qué revisar:</b> ${esc(f.accion)}</p>
    <p class="hint">Es una asociación que encontró el modelo, no una causa. <span class="tech">${esc(f.variable)}</span></p>`;
}
function eventPop(id) {
  const e = info.eventos.find((ev) => ev.id === id), time = lastResult?.tiempo?.eventos?.[id];
  return `<div class="var-pop-head"><span class="glossary-icon">${ico(EVENT_ICONS[id])}</span><h4>${esc(e.nombre)}</h4></div>
    <p>${esc(e.que_es)}</p>
    <p class="var-pop-sub">Cuenta como evento si:</p>
    <ul class="var-pop-list">${e.cuenta.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
    <p class="var-pop-value">${esc(e.por_que)}</p>
    ${time ? `<p>${ico("reloj")}Si ocurre, el ordeño suele tardar <b>${fmtDur(time.extra_mediana)} más</b>.</p>` : ""}
    <p class="action"><b>Qué revisar:</b> ${esc(e.accion)}</p>`;
}

let popLink = null, hideTimer = null;
function showVarPop(link) {
  clearTimeout(hideTimer);
  if (popLink === link && !$("var-pop").hidden) return;
  const pop = $("var-pop");
  pop.innerHTML = link.dataset.ev ? eventPop(link.dataset.ev) : variablePop(link);
  pop.hidden = false;
  popLink = link;
  hideTip();
  // Debajo del nombre (o arriba si no cabe), dentro de la pantalla; se mueve con la página al hacer scroll.
  const b = link.getBoundingClientRect(), box = pop.getBoundingClientRect();
  const left = Math.max(8, Math.min(b.left, window.innerWidth - box.width - 8));
  const below = b.bottom + 6 + box.height <= window.innerHeight || b.top - 6 - box.height < 0;
  pop.style.left = `${left + window.scrollX}px`;
  pop.style.top = `${(below ? b.bottom + 6 : b.top - 6 - box.height) + window.scrollY}px`;
}
const hideVarPop = () => { clearTimeout(hideTimer); $("var-pop").hidden = true; popLink = null; };
// Un momento de gracia para cruzar del nombre a la ventanita sin que se cierre.
const hideSoon = () => { clearTimeout(hideTimer); hideTimer = setTimeout(hideVarPop, 250); };
const inPop = (el) => el instanceof Node && (el.closest?.("#var-pop") || $("var-pop").contains(el));

document.addEventListener("pointerover", (e) => {
  const link = e.target.closest(".var-link");
  if (link) showVarPop(link);
  else if (inPop(e.target)) clearTimeout(hideTimer);
});
// Con el mouse se cierra al salir del nombre y de la ventanita. Al tocar en el celular no hay hover: se queda
// abierta hasta tocar fuera.
document.addEventListener("pointerout", (e) => {
  if (e.pointerType === "touch" || $("var-pop").hidden) return;
  const from = e.target.closest(".var-link") || (inPop(e.target) ? $("var-pop") : null);
  if (!from || from.contains(e.relatedTarget)) return;
  if (inPop(e.relatedTarget) || e.relatedTarget?.closest?.(".var-link") === popLink) return;
  hideSoon();
});
document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".var-link") && !inPop(e.target)) hideVarPop(); });
document.addEventListener("focusin", (e) => { const link = e.target.closest?.(".var-link"); if (link) showVarPop(link); });
document.addEventListener("focusout", (e) => { if (e.target.closest?.(".var-link") && !popLink?.matches(":hover") && !$("var-pop").matches(":hover")) hideSoon(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideVarPop(); });
window.addEventListener("resize", hideVarPop);

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("error").textContent = "";
  const body = {modo: mode, vaca: $("vaca").value};
  if (mode === "nueva") {
    Object.assign(body, {
      inicio: `${$("fecha").value} ${$("hora").value}`, maquina: $("maquina").value,
      temperatura: parseFloat($("temperatura").value), humedad: parseFloat($("humedad").value),
      horas_thi_alto_24h: parseFloat($("horas").value), numero_ordeno: parseInt($("numero").value),
    });
    if ([body.temperatura, body.humedad, body.horas_thi_alto_24h, body.numero_ordeno].some(isNaN) || !$("fecha").value || !$("hora").value) {
      $("error").textContent = "Completa todos los campos."; return;
    }
  } else {
    body.inicio = $("ordeno").value;
  }
  const button = $("predecir");
  button.disabled = true; button.textContent = "Corriendo el modelo...";
  hideVarPop();
  showTab("graficas");  // Al predecir se muestra la pestaña «Resultado» (los velocímetros)
  ["resultados", "graficas"].forEach((t) => { $(`tab-${t}`).innerHTML = `<p class="loading">Corriendo el modelo...</p>`; });
  try {
    lastResult = await api("/api/predecir", body);
    renderResults(lastResult);
    renderCharts();
  } catch (error) {
    lastResult = null;
    $("error").textContent = error.message;
    ["resultados", "graficas"].forEach((t) => { $(`tab-${t}`).innerHTML = emptyState(esc(error.message)); });
  } finally {
    button.disabled = false; button.textContent = "Predecir";
  }
});

function showTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  hideTip();
  hideVarPop();
  ["graficas", "resultados", "variables", "desempeno", "glosario"].forEach((t) => { $(`tab-${t}`).hidden = t !== name; });
}

document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
document.querySelectorAll(".modes button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
["temperatura", "humedad"].forEach((id) => $(id).addEventListener("input", updateThi));
$("vaca").addEventListener("change", () => loadCow().catch((e) => { $("error").textContent = e.message; }));

(async () => {
  setMode("nueva");
  $("tab-graficas").innerHTML = emptyState("Elige una vaca, captura la sesión y presiona <b>Predecir</b>.");
  $("tab-resultados").innerHTML = emptyState("Aquí aparece el detalle después de presionar <b>Predecir</b>.");
  $("tab-variables").innerHTML = emptyState("Aquí aparecen las variables calculadas para la sesión.");
  try {
    info = await api("/api/info");
    renderCharts();
    const cows = Object.keys(info.etiquetas.vacas).length ? [...info.vacas].sort(byName((v) => cowName(v.id))) : info.vacas;
    $("vaca").innerHTML = cows.map((v) => `<option value="${esc(v.id)}">${esc(cowName(v.id))} (último ${fmtDate(v.ultimo).slice(0, 10)})</option>`).join("");
    $("fecha").max = info.fecha_maxima;
    $("fecha-hint").textContent = `Fecha máxima: ${fmtDate(info.fecha_maxima + " 00:00").slice(0, 10)}, el día siguiente al fin del dataset.`;
    $("maquina").innerHTML = [...info.maquinas].sort(byName(machineName))
      .map((m) => `<option value="${esc(m)}">${esc(machineName(m))}</option>`).join("");
    renderPerformance();
    renderGlossary();
    await loadCow();
    $("predecir").disabled = false; $("predecir").textContent = "Predecir";
  } catch (error) {
    $("error").textContent = "No se pudo conectar con el servidor. Córrelo con: python3 src/INTERFAZ/app.py";
  }
})();

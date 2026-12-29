"use strict";

const icons = {
  box: '<path d="m3 7 9-4 9 4v10l-9 4-9-4V7zm0 0 9 4 9-4m-9 4v10M7.5 5l9 4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  check: '<path d="m5 12 4 4L19 6"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>',
  clipboard: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6m-6 4h6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  flask: '<path d="M9 3h6M10 3v6l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3m-6 11h8"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M9 9v11"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m1 3a4 4 0 0 1 4 4v2"/>',
  expandir: '<path d="M8 4H4v4m12-4h4v4m0 8v4h-4m-8 0H4v-4"/>',
  volver: '<path d="m11 5-7 7 7 7m-7-7h16"/>'
};

const $ = id => document.getElementById(id);
const escapeHTML = value => limpio(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const drawIcon = name => '<svg viewBox="0 0 24 24" aria-hidden="true">' + icons[name] + '</svg>';
document.querySelectorAll("[data-icon]").forEach(el => { el.innerHTML = drawIcon(el.dataset.icon); });

const tiposFuente = [
  { nombre: "Diamondsoft", nota: "Módulo B · Notas de entrega" },
  { nombre: "Mobilvendor", nota: "Facturas fiscales" },
  { nombre: "ReporteDeCombos", nota: "Ventas facturadas por combo", catalogo: true },
  { nombre: "Facturas a excluir", nota: "Opcional · Fecha y número de documento", exclusiones: true }
];
const fuentes = [...tiposFuente];
const requeridos = ["fecha", "documento", "codigo", "descripcion", "cantidad", "unidad", "linea"];
const responsables = new Map();
const encargadosPorLinea = new Map();
const claveEncargados = "encargados-por-linea";
const claveMaestro = "maestro-clientes";
const hojasMaestro = ["MAESTRO CLIENTES", "CLIENTE CON DOS SUCURSALES"];
const numero = new Intl.NumberFormat("es-VE", { maximumSignificantDigits: 15 });
let corte = null;
let pickingPublicado = null;
let tab = "detalle";
let ejemplo = false;
let respaldoEjemplo = null;
let restaurandoReportes = false;
let consultandoCorte = false;
let guardandoMaestro = false;
let filtroArchivos = "actuales";
let baseReportes;
const fuentesOcupadas = new Set();
const archivosPendientes = new Map();
let subiendoPendiente = false;
const nombresCorte = { mediodia: "Mediodía", cierre: "Cierre del día", ambos: "Mediodía y cierre" };
const tipoSeleccionado = () => document.querySelector('input[name="cut-type"]:checked')?.value;
const claveMediodia = fecha => "almacen.mediodia.v1:" + fecha;
const claveArchivoCorte = (fecha, tipo, index) => `archivo-corte:${fecha}:${tipo}:${index}`;
const relojDeCarga = new Intl.DateTimeFormat("es-VE", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Caracas" });
const fechaHoraDeCarga = instante => Number.isFinite(Date.parse(instante))
  ? `<time datetime="${escapeHTML(instante)}">${escapeHTML(relojDeCarga.format(new Date(instante)))}</time>` : "Fecha de carga sin registrar";
const firmaArchivosCorte = archivos => tiposFuente.map((_, i) => {
  const fuente = archivos[i];
  const archivo = fuente?.archivoLocal ?? fuente?.archivo;
  return archivo ? [archivo.name, archivo.size, fuente.cargadoEn ?? null] : null;
});

function leerMediodiaAnterior(fecha) {
  try {
    const datos = JSON.parse(localStorage.getItem(claveMediodia(fecha)));
    const esConteo = conteo => Array.isArray(conteo) && conteo.every(item =>
      Array.isArray(item) && item.length === 2 && typeof item[0] === "string" &&
      Number.isSafeInteger(item[1]) && item[1] > 0);
    return datos && esConteo(datos.ventas) && esConteo(datos.combos) ? datos : null;
  } catch {
    return null;
  }
}

function historialCortes(fecha) {
  if (nubeAlmacen.activa) return nubeAlmacen.historial(fecha);
  return operarReporte("cortes:" + fecha, "readonly", (_, registro) => registro ?? {});
}

function referenciaDelMediodia(fecha, historial, admitirLegado = !nubeAlmacen.activa) {
  return historial.referenciaCompartida?.datos ?? historial.mediodia?.referencia ?? (admitirLegado ? leerMediodiaAnterior(fecha) : null);
}

const idDelMediodia = historial => historial?.referenciaCompartida ? historial.referenciaCompartida.id : historial?.mediodia?.id;

async function mostrarReferencia(fecha = $("cut-date").value) {
  const nota = $("cut-reference");
  const tipo = tipoSeleccionado();
  nota.hidden = !fecha || !tipo || ejemplo;
  if (nota.hidden) return;
  let mediodia;
  try {
    mediodia = referenciaDelMediodia(fecha, await historialCortes(fecha));
  } catch {
    mediodia = nubeAlmacen.activa ? null : leerMediodiaAnterior(fecha);
  }
  if (fecha !== $("cut-date").value || tipo !== tipoSeleccionado() || ejemplo) return;
  nota.textContent = mediodia
    ? tipo === "cierre" ? "Mediodía registrado para esta fecha. El cierre excluirá las líneas ya procesadas."
      : "Ya hay un corte de mediodía para esta fecha. Al procesarlo de nuevo se actualizará la referencia del cierre."
    : tipo === "cierre" ? "Primero procesa el corte de mediodía de esta fecha."
      : "El corte de mediodía quedará guardado para preparar el cierre.";
}

function cambiarCorte() {
  invalidar();
  mensaje();
  if (nubeAlmacen.activa) {
    vincularArchivosPendientes();
    nubeAlmacen.seleccionarOtraCarga();
  }
  mostrarReferencia();
  renderArchivosCargados(fuentes);
}

function mensaje(texto = "", error = false) {
  const el = $("load-message");
  el.hidden = !texto;
  el.textContent = texto;
  el.classList.toggle("error", error);
}

const jornadaElegida = () => {
  const fecha = fechaISO($("cut-date").value);
  const turno = tipoSeleccionado();
  return fecha && turno ? {fecha, turno} : null;
};
const mismaJornada = (a, b) => a && b && a.fecha === b.fecha && a.turno === b.turno;

function vincularArchivosPendientes() {
  const jornada = jornadaElegida();
  if (!jornada) return;
  for (const pendiente of archivosPendientes.values()) pendiente.jornada ??= jornada;
}

function recibirArchivo(indice, archivo) {
  if (!nubeAlmacen.activa) return cargarArchivo(indice, archivo);
  if (!nubeAlmacen.permisoEdicion()) return;
  limpiarEjemplo();
  nubeAlmacen.fijarJornada();
  archivosPendientes.set(indice, {archivo, id:crypto.randomUUID(), cargadoEn:new Date().toISOString(), jornada:jornadaElegida()});
  renderFuentes();
}

async function subirArchivoPendiente() {
  if (subiendoPendiente || !archivosPendientes.size || consultandoCorte || !nubeAlmacen.permisoEdicion() || !nubeAlmacen.lista()) return;
  const jornada = jornadaElegida();
  const entrada = [...archivosPendientes].find(([indice, pendiente]) =>
    !pendiente.error && !fuentesOcupadas.has(indice) && mismaJornada(pendiente.jornada, jornada));
  if (!entrada) return;
  const [indice, pendiente] = entrada;
  subiendoPendiente = true;
  try {
    const guardado = await cargarArchivo(indice, pendiente.archivo, pendiente);
    if (archivosPendientes.get(indice) === pendiente) {
      if (guardado) archivosPendientes.delete(indice);
      else pendiente.error = true;
    }
  } finally {
    subiendoPendiente = false;
    renderFuentes();
  }
}

function prepararEntradasArchivos() {
  for (const [indice, fuente] of tiposFuente.entries()) {
    const entrada = document.createElement("input");
    entrada.type = "file";
    entrada.id = "source-" + indice;
    entrada.accept = ".xlsx,.xls,.csv";
    entrada.setAttribute("aria-label", "Cargar " + fuente.nombre);
    entrada.addEventListener("change", () => {
      const archivo = entrada.files[0];
      entrada.value = "";
      if (archivo) recibirArchivo(indice, archivo);
    });
    $("entradas-reportes").append(entrada);
  }
}

function renderFuentes() {
  const editor = !nubeAlmacen.activa || nubeAlmacen.permisoEdicion();
  const listo = !nubeAlmacen.activa || nubeAlmacen.lista();
  const jornada = jornadaElegida();
  $("sources").innerHTML = fuentes.map((fuente, index) => {
    const ocupada = consultandoCorte || restaurandoReportes || fuentesOcupadas.has(index);
    const pendiente = archivosPendientes.get(index);
    const puedeElegir = !ocupada && editor;
    $("source-" + index).disabled = !puedeElegir;
    const deshabilitado = !puedeElegir || !listo || pendiente || (nubeAlmacen.activa && !jornada) ? "disabled" : "";
    const puedeReintentar = pendiente?.error && puedeElegir && listo && mismaJornada(pendiente.jornada, jornada);
    const estado = pendiente ? (fuentesOcupadas.has(index) ? "Guardando en Supabase…"
      : !pendiente.jornada ? "Selecciona una fecha y un turno para guardarlo."
      : !mismaJornada(pendiente.jornada, jornada) ? "Pendiente para " + nombresCorte[pendiente.jornada.turno] + " del " + pendiente.jornada.fecha + "."
      : pendiente.error ? "El archivo sigue seleccionado. Puedes reintentar la carga."
      : "Pendiente de guardar en Supabase.") : "";
    return `
      <article class="source-card ${fuente.libro ? "loaded" : ""}" aria-busy="${ocupada}">
        <div class="source-title"><span class="source-icon">${drawIcon("table")}</span><div><h3>${fuente.nombre}</h3><p>${fuente.nota}</p></div></div>
        <p class="file-name">${fuente.libro ? escapeHTML(fuente.archivo) : "Excel o CSV · .xlsx, .xls, .csv"}</p>
        ${fuente.archivoLocal ? `<p class="source-hint">Cargado ${fechaHoraDeCarga(fuente.cargadoEn)}</p>` : ""}
        ${pendiente ? `<p class="file-name"><strong>${escapeHTML(pendiente.archivo.name)}</strong></p><p class="source-hint" role="status">${estado}</p>` : ""}
        <div class="actions">
        <button type="button" class="file-button" data-elegir="${index}" ${puedeElegir ? "" : "disabled"}>${fuente.libro || pendiente ? "Cambiar archivo" : "Elegir archivo"}</button>
        ${puedeReintentar ? `<button type="button" class="text-button" data-reintentar="${index}">Reintentar</button>` : ""}
        ${pendiente ? `<button type="button" class="text-button" data-descartar="${index}" ${puedeElegir ? "" : "disabled"}>Descartar selección</button>` : ""}
        ${fuente.libro ? `<button class="text-button" data-map="${index}" ${deshabilitado}>Configurar</button>` : ""}
        ${fuente.libro && !ejemplo ? `<button class="text-button" data-remove="${index}" ${deshabilitado}>Quitar</button>` : ""}</div>
      </article>`;
  }).join("");
  $("sources").querySelectorAll("[data-elegir]").forEach(boton => boton.addEventListener("click", () => {
    if (nubeAlmacen.activa) nubeAlmacen.fijarJornada();
    $("source-" + boton.dataset.elegir).click();
  }));
  $("sources").querySelectorAll("[data-descartar]").forEach(boton => boton.addEventListener("click", () => {
    archivosPendientes.delete(Number(boton.dataset.descartar));
    renderFuentes();
  }));
  $("sources").querySelectorAll("[data-reintentar]").forEach(boton => boton.addEventListener("click", () => {
    archivosPendientes.get(Number(boton.dataset.reintentar)).error = false;
    renderFuentes();
  }));
  $("sources").querySelectorAll("[data-map]").forEach(el => el.addEventListener("click", () => abrirMapeo(Number(el.dataset.map))));
  $("sources").querySelectorAll("[data-remove]").forEach(el => el.addEventListener("click", () => quitarArchivo(Number(el.dataset.remove))));
  renderArchivosCargados(fuentes);
  const pendiente = consultandoCorte || restaurandoReportes || fuentesOcupadas.size > 0 || !listo;
  const quedanArchivos = [...archivosPendientes.values()].some(item => !item.jornada || mismaJornada(item.jornada, jornada));
  $("run").disabled = pendiente || !editor || quedanArchivos || (nubeAlmacen.activa && !jornada);
  $("ver-ambos").disabled = pendiente;
  for (const control of document.querySelectorAll('#cut-date, #decimal, input[name="cut-type"]')) {
    control.disabled = consultandoCorte || (nubeAlmacen.activa && fuentesOcupadas.size > 0);
  }
  $("demo").disabled = pendiente || !editor || quedanArchivos;
  if (nubeAlmacen.activa) $("maestro-archivo").disabled = !editor || !listo || guardandoMaestro;
  $("demo").innerHTML = drawIcon("flask") + (ejemplo ? " Volver a mis archivos" : " Probar con datos de ejemplo");
  if (editor && listo && quedanArchivos) queueMicrotask(subirArchivoPendiente);
}

function abrirBaseReportes(legado = false) {
  if (nubeAlmacen.activa && !legado) throw new Error("La jornada está conectada a Supabase.");
  if (baseReportes) return baseReportes;
  const nombre = "almacen.reportes:" + new URL(".", location.href).pathname;
  baseReportes = new Promise((resolve, reject) => {
    const solicitud = indexedDB.open(nombre, 1);
    solicitud.onupgradeneeded = () => solicitud.result.createObjectStore("archivos");
    solicitud.onsuccess = () => {
      const db = solicitud.result;
      db.onversionchange = () => {
        db.close();
        baseReportes = null;
      };
      resolve(db);
    };
    solicitud.onerror = () => reject(solicitud.error);
  }).catch(error => {
    baseReportes = null;
    throw error;
  });
  return baseReportes;
}

async function operarReporte(index, modo, operacion, { marcarCambios = true, legado = false } = {}) {
  if (nubeAlmacen.activa && !legado && modo === "readonly") return operacion(null, nubeAlmacen.leer(index));
  const db = await abrirBaseReportes(legado);
  return new Promise((resolve, reject) => {
    const tx = db.transaction("archivos", modo);
    const almacen = tx.objectStore("archivos");
    const lectura = almacen.get(index);
    let resultado;
    let fallo;
    lectura.onsuccess = () => {
      try {
        resultado = operacion(almacen, lectura.result);
        if (modo === "readwrite" && marcarCambios) almacen.put(crypto.randomUUID(), "sync:revision");
      } catch (error) {
        fallo = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(resultado);
    tx.onabort = () => reject(fallo ?? tx.error);
  });
}

function guardarNombresPorLinea(almacen, asignaciones) {
  const lectura = almacen.get(claveEncargados);
  lectura.onsuccess = () => {
    const guardados = new Map(lectura.result ?? encargadosPorLinea);
    for (const [linea, nombre] of asignaciones) guardados.set(linea, nombre);
    almacen.put([...guardados], claveEncargados);
  };
}

function cargarResponsables() {
  responsables.clear();
  for (const [linea, nombre] of encargadosPorLinea) responsables.set(linea, nombre);
  for (const [linea, nombre] of corte?.encargados ?? []) responsables.set(linea, nombre);
}

async function restaurarEncargados() {
  const pares = await operarReporte(claveEncargados, "readonly", (almacen, guardados) => {
    if (guardados || nubeAlmacen.activa) return guardados ?? [];
    const lectura = almacen.getAll(IDBKeyRange.bound("cortes:", "cortes:\uffff"));
    return new Promise(resolve => {
      lectura.onsuccess = () => resolve(lectura.result.flatMap(historial => ["mediodia", "cierre", "ambos"]
        .flatMap(tipo => historial[tipo]?.datos.encargados ?? [])));
    });
  });
  encargadosPorLinea.clear();
  for (const [linea, nombre] of pares) encargadosPorLinea.set(linea, nombre);
  if (!corte) {
    cargarResponsables();
    renderPicking();
  }
}

function mostrarMaestro(guardado) {
  const nota = $("maestro-guardado");
  nota.hidden = !guardado;
  nota.textContent = guardado ? guardado.archivo.name + " · Hojas disponibles: " + guardado.hojas.join(" y ") : "";
  document.dispatchEvent(new Event("almacen:maestro"));
}

async function cargarMaestro(archivo) {
  const entrada = $("maestro-archivo");
  if (guardandoMaestro || restaurandoReportes) return;
  const aviso = $("maestro-mensaje");
  guardandoMaestro = true;
  entrada.disabled = true;
  aviso.hidden = true;
  const progreso = $("maestro-progreso");
  const fase = $("maestro-fase");
  const barra = $("maestro-barra");
  const informar = (texto, porcentaje) => {
    if (fase.textContent !== texto) fase.textContent = texto;
    if (porcentaje === undefined) barra.removeAttribute("value");
    else barra.value = porcentaje;
  };
  informar("Validando las hojas del Excel…");
  progreso.hidden = false;
  try {
    if (!/\.(xlsx|xls|xlsm|xlsb)$/i.test(archivo.name)) throw new Error("Selecciona un archivo Excel.");
    const libro = XLSX.read(await archivo.arrayBuffer(), { type: "array", bookSheets: true });
    const hojas = hojasMaestro.map(nombre => libro.SheetNames.find(hoja => canon(hoja) === canon(nombre)));
    const faltantes = hojasMaestro.filter((_, i) => !hojas[i]);
    if (faltantes.length) throw new Error("Faltan estas hojas: " + faltantes.join(", ") + ".");
    const guardado = { archivo, hojas, cargadoEn: new Date().toISOString() };
    if (nubeAlmacen.activa) await nubeAlmacen.guardarMaestro(guardado, informar);
    else {
      informar("Guardando el maestro en este navegador…");
      await operarReporte(claveMaestro, "readwrite", almacen => almacen.put(guardado, claveMaestro));
    }
    mostrarMaestro(guardado);
    aviso.textContent = "Maestro de clientes cargado y guardado.";
    aviso.classList.remove("error");
  } catch (error) {
    aviso.textContent = error.message || "No se pudo guardar el maestro de clientes.";
    aviso.classList.add("error");
  } finally {
    progreso.hidden = true;
    aviso.hidden = false;
    entrada.value = "";
    guardandoMaestro = false;
    if (nubeAlmacen.activa) renderFuentes();
    else entrada.disabled = false;
  }
}

function verificarArchivoGuardado(guardado, actual) {
  if (guardado?.id !== actual.id) {
    throw new Error("Este archivo cambió en otra pestaña. Actualiza la página para ver la versión guardada.");
  }
}

async function quitarArchivo(index) {
  if (consultandoCorte || restaurandoReportes || fuentesOcupadas.has(index) || ejemplo) return;
  fuentesOcupadas.add(index);
  const fuente = fuentes[index];
  renderFuentes();
  try {
    if (nubeAlmacen.activa) await nubeAlmacen.guardarCarga(index, null);
    else await operarReporte(index, "readwrite", (almacen, guardado) => {
      verificarArchivoGuardado(guardado, fuente);
      almacen.delete(index);
    });
    fuentes[index] = tiposFuente[index];
    invalidar();
    mensaje(fuente.archivo + " se quitó de la carga.");
  } catch (error) {
    mensaje("No se pudo quitar el archivo. " + error.message, true);
  } finally {
    fuentesOcupadas.delete(index);
    renderFuentes();
  }
}

function leerHoja(libro, hoja, filaCabecera, soloCabecera = false) {
  const sheet = libro.Sheets[hoja];
  const rango = sheet?.["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : null;
  if (!rango) return { headers: [], filas: [] };
  const ancho = Math.min(rango.e.c + 1, 16384);
  const filaHeader = filaCabecera - 1;
  const celda = (r, c) => sheet[XLSX.utils.encode_cell({ r, c })];
  const headers = Array.from({ length: ancho }, (_, c) => limpio(celda(filaHeader, c)?.v));
  if (soloCabecera) return { headers };
  const filas = [];
  for (let r = filaCabecera; r <= rango.e.r; r++) {
    const celdas = Array.from({ length: ancho }, (_, c) => celda(r, c));
    if (celdas.some(item => limpio(item?.v))) filas.push({ numero: r + 1, celdas });
  }
  return { headers, filas, fecha1904: Boolean(libro.Workbook?.WBProps?.date1904) };
}

function sugerirDocumentoExcluido(headers) {
  return sugerir(headers, "documento") || ["Número de factura", "Nro. de factura", "Nro. factura", "NúmeroFactura"]
    .map(nombre => indiceColumna(headers, nombre)).find(Boolean) || "";
}

function proponer(fuente, hoja, filaCabecera) {
  const datos = leerHoja(fuente.libro, hoja, filaCabecera);
  const perfil = fuente.exclusiones ? "" : perfilReporte(datos.headers);
  const keys = fuente.exclusiones ? ["fecha", "documento"] : fuente.catalogo ? ["fecha", "documento", "codigo", "combo"] : Object.keys(campos);
  const camposOrigen = {
    dinamica: camposDinamica,
    mobilvendor: camposMobilvendor,
    combos: { fecha: "Fecha de creación", documento: "Factura", codigo: "Artículo", combo: "Combo" }
  }[perfil];
  const alterno = indiceColumna(datos.headers, perfil === "mobilvendor" ? "CodProdProve" : "alterno")
    || indiceColumna(datos.headers, "Código alterno");
  const mapeo = Object.fromEntries(keys.map(key => [key, camposOrigen
    ? indiceColumna(datos.headers, camposOrigen[key])
    : fuente.exclusiones && key === "documento" ? sugerirDocumentoExcluido(datos.headers)
    : key === "combo" ? indiceColumna(datos.headers, "Código del combo") : sugerir(datos.headers, key)]));
  const equivalencias = perfil && perfil !== "combos" ? prepararEquivalencias(datos.headers, perfil) : null;
  return { ...datos, hoja, filaCabecera, mapeo, perfil, equivalencias, alterno, combo: "", codigoCombo: "", valoresCombo: [] };
}

function detectarCabecera(libro, hoja, fuente) {
  const ref = libro.Sheets[hoja]["!ref"];
  const rango = ref ? XLSX.utils.decode_range(ref) : null;
  const primera = rango ? rango.s.r + 1 : 1;
  const ultima = rango ? Math.min(rango.e.r + 1, primera + 29) : primera;
  for (let fila = primera; fila <= ultima; fila++) {
    const { headers } = leerHoja(libro, hoja, fila, true);
    if (fuente.exclusiones) {
      if (sugerir(headers, "fecha") && sugerirDocumentoExcluido(headers)) return { hoja, fila };
      continue;
    }
    const perfil = perfilReporte(headers);
    if (perfil && (perfil === "combos") === Boolean(fuente.catalogo)) return { hoja, fila };
  }
  return { hoja, fila: primera };
}

function prepararLibro(fuente, libro, archivo) {
  if (!libro.SheetNames.length) throw new Error("El archivo no tiene hojas.");
  const patron = /^(DINAMICA|ReporteGeneral|ReporteDeCombos)/i.exec(archivo)?.[1].toLowerCase();
  const esperado = fuente.catalogo ? "reportedecombos" : fuente.nombre === "Mobilvendor" ? "reportegeneral" : "dinamica";
  if (!fuente.exclusiones && patron && patron !== esperado) throw new Error("Este archivo corresponde a otro reporte del corte.");
  const { hoja, fila } = detectarCabecera(libro, libro.SheetNames[0], fuente);
  return { ...fuente, libro, archivo, ...proponer({ ...fuente, libro }, hoja, fila) };
}

function limpiarEjemplo() {
  if (!ejemplo) return;
  fuentes.splice(0, fuentes.length, ...respaldoEjemplo.fuentes);
  $("cut-date").value = respaldoEjemplo.fecha;
  $("decimal").value = respaldoEjemplo.decimal;
  for (const control of document.querySelectorAll('input[name="cut-type"]')) {
    control.checked = control.value === respaldoEjemplo.tipo;
  }
  respaldoEjemplo = null;
  responsables.clear();
  ejemplo = false;
  invalidar();
  mostrarReferencia();
}

async function abrirArchivo(index, archivo, id, configuracion, cargadoEn) {
  const extension = archivo.name.split(".").pop().toLowerCase();
  if (!["csv", "xlsx", "xls"].includes(extension)) throw new Error("Selecciona un archivo .xlsx, .xls o .csv.");
  const data = await archivo.arrayBuffer();
  let libro;
  if (extension === "csv") {
    let texto;
    try { texto = new TextDecoder("utf-8", { fatal: true }).decode(data); }
    catch { texto = new TextDecoder("windows-1252").decode(data); }
    libro = XLSX.read(texto, { type: "string", raw: true });
  } else {
    libro = XLSX.read(data, { type: "array", cellText: true });
  }
  const preparado = prepararLibro(tiposFuente[index], libro, archivo.name);
  const datos = configuracion
    ? { ...proponer(preparado, configuracion.hoja, configuracion.filaCabecera), ...configuracion }
    : {};
  return { ...preparado, ...datos, id, archivoLocal: archivo, cargadoEn };
}

async function cargarArchivo(index, archivo, seleccion) {
  if (consultandoCorte || restaurandoReportes || fuentesOcupadas.has(index)) return;
  limpiarEjemplo();
  fuentesOcupadas.add(index);
  renderFuentes();
  try {
    const id = seleccion?.id ?? crypto.randomUUID();
    const cargadoEn = seleccion?.cargadoEn ?? new Date().toISOString();
    const fuente = await abrirArchivo(index, archivo, id, undefined, cargadoEn);
    try {
      const registro = { archivo, id, cargadoEn };
      if (nubeAlmacen.activa) await nubeAlmacen.guardarCarga(index, registro);
      else await operarReporte(index, "readwrite", almacen => almacen.put(registro, index));
    } catch (error) {
      if (nubeAlmacen.activa) throw error;
      throw new Error("El navegador no permitió guardarlo. El archivo anterior sigue disponible si ya había uno cargado.");
    }
    fuentes[index] = fuente;
    invalidar();
    mensaje(archivo.name + (nubeAlmacen.activa ? " guardado en Supabase." : " cargado y guardado en este navegador.") + " Revisa el mapeo en Configurar.");
    return true;
  } catch (error) {
    mensaje("No se pudo cargar " + archivo.name + ". " + error.message, true);
  } finally {
    fuentesOcupadas.delete(index);
    renderFuentes();
  }
}

async function restaurarReportes() {
  restaurandoReportes = true;
  $("maestro-archivo").disabled = true;
  renderFuentes();
  const reportes = tiposFuente.map(async (fuente, index) => {
    fuentes[index] = fuente;
    const guardado = await operarReporte(index, "readonly", (_, registro) => registro);
    if (!guardado) return;
    const { archivo, id, configuracion, cargadoEn } = guardado;
    fuentes[index] = await abrirArchivo(index, archivo, id, configuracion, cargadoEn);
  });
  const resultados = await Promise.allSettled([...reportes, restaurarEncargados(),
    operarReporte(claveMaestro, "readonly", (_, guardado) => mostrarMaestro(guardado))]);
  restaurandoReportes = false;
  $("maestro-archivo").disabled = false;
  renderFuentes();
  const nombres = [...tiposFuente.map(fuente => fuente.nombre), "encargados por línea", "maestro de clientes"];
  const fallidos = resultados.flatMap((resultado, index) =>
    resultado.status === "rejected" ? [nombres[index]] : []);
  if (fallidos.length) mensaje("El navegador no permitió recuperar los archivos guardados de " + fallidos.join(", ") + ".", true);
  else if (fuentes.some(fuente => fuente.libro)) mensaje("Se recuperaron los archivos guardados en este navegador.");
}

function opciones(headers, value, omit = "Sin asignar") {
  return '<option value="">' + omit + '</option>' + headers.map((header, index) => header
    ? `<option value="${index}" ${String(index) === value ? "selected" : ""}>${escapeHTML(header)} · ${XLSX.utils.encode_col(index)}</option>`
    : "").join("");
}

function abrirMapeo(index) {
  const fuente = fuentes[index];
  let datos = { ...fuente, mapeo: { ...fuente.mapeo } };
  $("map-title").textContent = "Columnas de " + fuente.nombre;
  function pintar() {
    const soloDocumentos = fuente.exclusiones || fuente.catalogo;
    const fields = fuente.exclusiones ? ["fecha", "documento"] : fuente.catalogo ? ["documento", "codigo", "fecha", "combo"] : Object.keys(campos);
    $("map-content").innerHTML = `
      <div class="source-selects">
        <label>Hoja<select id="map-sheet">${fuente.libro.SheetNames.map((name, i) => `<option value="${i}" ${name === datos.hoja ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}</select></label>
        <label>Fila de encabezados<input id="map-row" type="number" min="1" max="1048576" step="1" value="${datos.filaCabecera}"></label>
      </div>
      <p class="map-note">${fuente.exclusiones ? "Asigna la fecha y el número de documento de la lista de exclusiones." : fuente.catalogo ? "Asigna la fecha de creación y los campos del reporte de combos. El Excel conserva las columnas de esta hoja." : "Los campos con asterisco son obligatorios. Conserva los códigos tal como aparecen en el reporte."}</p>
      <div class="map-grid">
        ${fields.map(key => `<label>${key === "combo" ? "Código del combo" : campos[key][0]}${(fuente.exclusiones || (!soloDocumentos && requeridos.includes(key))) ? " *" : ""}<select data-field="${key}">${opciones(datos.headers, datos.mapeo[key])}</select></label>`).join("")}
        ${soloDocumentos ? "" : `
          <label>Columna que marca combos<select id="map-combo">${opciones(datos.headers, datos.combo)}</select></label>
          <label>Columna del código de combo<select id="map-combo-id">${opciones(datos.headers, datos.codigoCombo)}</select></label>
          <label class="wide">Valores que identifican combos<input id="map-values" value="${escapeHTML(datos.valoresCombo.join(", "))}" placeholder="Ej. Sí, COMBO, 1"></label>`}
      </div>
      <p class="map-note">${numero.format(datos.filas.length)} filas de datos en esta hoja.</p>
      <p id="map-error" class="message error" role="status" hidden></p>
      <div class="dialog-footer"><button id="map-save" class="button primary">Guardar columnas</button></div>`;
    $("map-sheet").addEventListener("change", event => {
      const hoja = fuente.libro.SheetNames[Number(event.target.value)];
      const { fila } = detectarCabecera(fuente.libro, hoja, fuente);
      datos = proponer(fuente, hoja, fila);
      pintar();
    });
    $("map-row").addEventListener("change", event => {
      if (!event.target.checkValidity() || !event.target.value) return;
      datos = proponer(fuente, datos.hoja, Number(event.target.value));
      pintar();
    });
    $("map-save").addEventListener("click", async () => {
      if (fuentesOcupadas.has(index)) return;
      if (!$("map-row").checkValidity() || !$("map-row").value) return $("map-row").reportValidity();
      $("map-content").querySelectorAll("[data-field]").forEach(el => { datos.mapeo[el.dataset.field] = el.value; });
      if (!soloDocumentos) {
        datos.combo = $("map-combo").value;
        datos.codigoCombo = $("map-combo-id").value;
        datos.valoresCombo = $("map-values").value.split(",").map(limpio).filter(Boolean);
      }
      const fuenteActualizada = { ...fuente, ...datos };
      const problema = validarMapeo(fuenteActualizada);
      if (problema) {
        $("map-error").hidden = false;
        $("map-error").textContent = problema;
        return;
      }
      const guardar = $("map-save");
      if (!ejemplo) {
        const camposGuardados = ["hoja", "filaCabecera", "mapeo", "combo", "codigoCombo", "valoresCombo"];
        const configuracion = Object.fromEntries(camposGuardados.map(campo => [campo, fuenteActualizada[campo]]));
        guardar.disabled = true;
        fuentesOcupadas.add(index);
        renderFuentes();
        try {
          if (nubeAlmacen.activa) await nubeAlmacen.guardarCarga(index, {id: fuente.id, configuracion});
          else await operarReporte(index, "readwrite", (almacen, guardado) => {
            verificarArchivoGuardado(guardado, fuente);
            almacen.put({ ...guardado, configuracion }, index);
          });
        } catch (error) {
          if (guardar.isConnected) {
            $("map-error").hidden = false;
            $("map-error").textContent = "No se pudo guardar el mapeo. " + error.message;
          }
          return;
        } finally {
          guardar.disabled = false;
          fuentesOcupadas.delete(index);
          renderFuentes();
        }
      }
      fuentes[index] = fuenteActualizada;
      invalidar();
      if (guardar.isConnected) $("mapping").close();
      mensaje("Configuración guardada para " + fuente.nombre + ".");
    });
  }
  pintar();
  $("mapping").showModal();
}

function validarMapeo(fuente) {
  if (fuente.exclusiones) {
    const { fecha, documento } = fuente.mapeo;
    if (!fecha || !documento || fecha === documento) return "Asigna columnas distintas para la fecha y el número de documento.";
    return "";
  }
  if (!fuente.filas.length) return "La hoja seleccionada no tiene filas de datos.";
  if (fuente.catalogo && !fuente.mapeo.fecha) {
    return "Selecciona la columna de fecha de creación.";
  }
  if (fuente.equivalencias) {
    const camposFaltantes = Object.keys(fuente.equivalencias).filter(key => fuente.equivalencias[key] === "");
    if (camposFaltantes.length) return "Faltan columnas del reporte: " + camposFaltantes.join(", ") + ".";
  }
  if (!fuente.catalogo) {
    const faltan = requeridos.filter(key => fuente.mapeo[key] === "").map(key => campos[key][0]);
    if (faltan.length) return "Asigna estos campos: " + faltan.join(", ") + ".";
    if ((fuente.combo !== "") !== Boolean(fuente.valoresCombo.length)) return "Completa la columna y los valores de la marca de combo.";
  }
  const indices = Object.values(fuente.mapeo).filter(value => value !== "");
  if (new Set(indices).size !== indices.length) return "Cambia el mapeo: hay columnas asignadas a más de un campo.";
  return "";
}

function invalidar() {
  if (!corte) return;
  corte = null;
  cargarResponsables();
  $("validation-body").className = "empty";
  $("validation-body").innerHTML = drawIcon("table") + "<strong>El corte requiere actualizarse</strong><p>Procesa los reportes con la configuración actual.</p>";
  renderPicking();
  renderFacturacion();
  $("print-area").replaceChildren();
  document.dispatchEvent(new Event("almacen:vista"));
}

function presentarCorte(resultado, conservarVista = false) {
  corte = resultado;
  const busqueda = conservarVista ? consultaValidacion : "";
  if (!conservarVista) tab = "detalle";
  reiniciarRevision();
  consultaValidacion = busqueda;
  cargarResponsables();
  renderCorte();
  renderPicking();
  renderFacturacion();
}

async function consultarCorte(accion) {
  if (consultandoCorte || restaurandoReportes || fuentesOcupadas.size) return;
  consultandoCorte = true;
  renderFuentes();
  try {
    return await accion();
  } catch (error) {
    return mensaje(error.message || "El navegador no pudo guardar o recuperar el corte.", true);
  } finally {
    consultandoCorte = false;
    renderFuentes();
  }
}

function ampliarReferenciaMediodia(referencia, datos) {
  const incluir = (guardados, activos) => {
    const conteo = new Map(guardados);
    for (const [clave, cantidad] of contarRepeticiones(activos)) conteo.set(clave, Math.max(conteo.get(clave) ?? 0, cantidad));
    return [...conteo];
  };
  return {
    ventas: incluir(referencia.ventas, datos.validas.map(claveVenta)),
    combos: incluir(referencia.combos, datos.combos.map(item => item.claveCorte))
  };
}

function calcularCorteDeArchivos(archivos, fecha, tipo, decimal, mediodia, ajustes) {
  const resultado = procesarCorte({ fuentes: archivos.slice(0, 2), catalogo: archivos[2], fecha,
    decimal, mediodia, exclusiones: archivos[3]?.libro ? archivos[3] : null });
  const referencia = tipo === "mediodia" ? {
    ventas: contarRepeticiones([...resultado.validas, ...resultado.marcadas].map(claveVenta)),
    combos: contarRepeticiones(resultado.combos.map(item => item.claveCorte))
  } : null;
  const datos = aplicarAjustesManuales({ ...resultado, tipo, encargados: null,
    columnasCombo: archivos[2].headers.flatMap((titulo, i) => titulo ? [["col" + i, titulo]] : []),
    usaEquivalencias: archivos.slice(0, 2).some(fuente => fuente.equivalencias) }, ajustes);
  return { datos, referencia: referencia ? ampliarReferenciaMediodia(referencia, datos) : null };
}

function ejecutar() {
  const fecha = $("cut-date").value;
  const tipo = tipoSeleccionado();
  if (!tipo) {
    $("cut-midday").focus();
    return mensaje("Selecciona Mediodía o Cierre del día antes de procesar el corte.", true);
  }
  if (!fechaISO(fecha)) return mensaje("Selecciona la fecha del corte.", true);
  const sinCargar = fuentes.find(fuente => !fuente.exclusiones && !fuente.libro);
  if (sinCargar) return mensaje("Carga el archivo de " + sinCargar.nombre + ".", true);
  for (const fuente of fuentes.filter(item => item.libro)) {
    const problema = validarMapeo(fuente);
    if (problema) return mensaje(fuente.nombre + ". " + problema, true);
  }
  return consultarCorte(async () => {
    const guardados = ejemplo ? {} : await historialCortes(fecha);
    const mediodia = tipo === "cierre" && !ejemplo
      ? referenciaDelMediodia(fecha, guardados) : null;
    if (tipo === "cierre" && !mediodia) {
      return mensaje("Para procesar el cierre, primero procesa o recupera el mediodía de esta fecha.", true);
    }
    const ajustes = ajustesManualesDelCorte(guardados, tipo);
    const decimal = $("decimal").value;
    const { datos, referencia } = calcularCorteDeArchivos(fuentes, fecha, tipo, decimal, mediodia, ajustes);
    if (!ejemplo) await restaurarEncargados();
    const asignados = asignacionesPorLinea(lineasDelCorte(datos.resumen), encargadosPorLinea);
    if (asignados.every(([, nombre]) => nombre)) datos.encargados = asignados;
    const guardable = !ejemplo && !datos.incidencias.some(item => item.tipo === "Error");
    if (guardable) {
      const registro = { id: crypto.randomUUID(), datos, decimal, archivos: firmaArchivosCorte(fuentes) };
      datos.idLocal = registro.id;
      if (tipo === "mediodia") {
        registro.referencia = referencia;
      } else {
        registro.mediodiaId = idDelMediodia(guardados);
      }
      const clave = "cortes:" + fecha;
      if (nubeAlmacen.activa) await nubeAlmacen.guardarCorte(fecha, tipo, registro, registro.mediodiaId);
      else await operarReporte(clave, "readwrite", (almacen, actual) => {
        if (tipo === "cierre" && idDelMediodia(actual) !== registro.mediodiaId) {
          throw new Error("El mediodía cambió en otra pestaña. Vuelve a procesar el cierre.");
        }
        fuentes.forEach((fuente, index) => {
          const destino = claveArchivoCorte(fecha, tipo, index);
          if (fuente.archivoLocal) almacen.put({ archivo: fuente.archivoLocal, cargadoEn: fuente.cargadoEn }, destino);
          else almacen.delete(destino);
        });
        almacen.put({ ...actual, ...(tipo === "mediodia" ? { referenciaCompartida: undefined } : {}),
          ajustesManuales: { ...actual?.ajustesManuales, [tipo]: ajustes }, [tipo]: registro }, clave);
      });
    }
    presentarCorte(datos);
    document.dispatchEvent(new Event("almacen:vista"));
    mostrarReferencia(fecha);
    if (nubeAlmacen.activa && !ejemplo && !guardable) {
      nubeAlmacen.mostrarRevisionPendiente();
      mensaje("Corrige los errores de Validación y vuelve a procesar el corte para compartirlo.", true);
    } else {
      mensaje(ejemplo ? "Corte de mediodía generado con datos de ejemplo."
        : "Corte de " + nombresCorte[tipo].toLocaleLowerCase("es") + " generado para " + fecha + ".");
    }
    return datos;
  });
}

function unirCombos(cortes) {
  const columnasCombo = [];
  const indices = new Map();
  const combos = cortes.flatMap(corte => {
    const nombres = new Map();
    const columnas = corte.columnasCombo.map(([origen, titulo]) => {
      const nombre = canon(titulo);
      const ocurrencia = (nombres.get(nombre) ?? 0) + 1;
      nombres.set(nombre, ocurrencia);
      const clave = JSON.stringify([nombre, ocurrencia]);
      if (!indices.has(clave)) {
        const destino = "col" + columnasCombo.length;
        indices.set(clave, destino);
        columnasCombo.push([destino, titulo]);
      }
      return [origen, indices.get(clave)];
    });
    return corte.combos.filter(item => item.unidades > 0).map(item => {
      const datos = Object.fromEntries(Object.entries(item).filter(([campo]) => !/^col\d+$/.test(campo)));
      return { ...datos, tipoCorte: corte.tipo,
        ...Object.fromEntries(columnas.map(([origen, destino]) => [destino, item[origen]])) };
    });
  });
  return { combos, columnasCombo };
}

function recuperarTiposCorte(filas, origenes, clave) {
  const tiposPorRegistro = new Map();
  for (const item of origenes) {
    const id = clave(item);
    const tipos = tiposPorRegistro.get(id) ?? [];
    tipos.push(item.tipoCorte);
    tiposPorRegistro.set(id, tipos);
  }
  return filas.map(item => {
    const tipos = tiposPorRegistro.get(clave(item));
    return { ...item, tipoCorte: item.tipoCorte ?? (tipos?.length > 1 ? tipos.shift() : tipos?.[0]) };
  });
}

function consolidarCortes(fecha, { mediodia, cierre, ambos, ajustesManuales }) {
  if (!mediodia || !cierre || cierre.mediodiaId !== mediodia.id) return null;
  const revision = llave([mediodia.id, cierre.id]);
  if (ambos?.revision === revision && ambos.datos.versionOrigen === 1) return ambos.datos;
  const cortes = [mediodia.datos, cierre.datos];
  const anotar = campo => cortes.flatMap(corte => corte[campo].map(item => ({ ...item, tipoCorte: corte.tipo })));
  const validas = anotar("validas").filter(item => item.cantidad > 0);
  const incidencias = anotar("incidencias");
  const { combos, columnasCombo } = unirCombos(cortes);
  if (ambos?.revision === revision) {
    const legado = ambos.datos;
    const ventas = recuperarTiposCorte(legado.validas, [...validas, ...incidencias], claveVentaVisible);
    const registrosCombo = recuperarTiposCorte(legado.combos, [...combos, ...incidencias], claveComboVisible);
    const claveExclusion = item => llave([item.origen, item.fila, item.documento, codigoVisible(item)]);
    return { ...legado, versionOrigen: 1, validas: ventas, combos: registrosCombo, resumen: resumirVentas(ventas, []),
      incidencias: recuperarTiposCorte(legado.incidencias, [...incidencias, ...validas], claveExclusion) };
  }
  const encargados = new Map([...(mediodia.datos.encargados ?? []), ...(cierre.datos.encargados ?? [])]);
  for (const [linea, nombre] of mediodia.datos.encargados ?? []) {
    const otro = (cierre.datos.encargados ?? []).find(item => item[0] === linea);
    if (otro && !iguales(otro[1], nombre)) encargados.delete(linea);
  }
  const resumen = resumirVentas(validas, []);
  const asignados = resumen.every(item => encargados.has(llave([item.linea])));
  const resultado = { fecha, tipo: "ambos", versionOrigen: 1, revision, validas, incidencias, combos, columnasCombo,
    encargados: asignados ? [...encargados] : null,
    revisadas: cortes.flatMap(item => item.revisadas), usaEquivalencias: cortes.some(item => item.usaEquivalencias),
    resumen };
  return aplicarAjustesManuales(resultado, ajustesManuales?.ambos);
}

function verAmbosCortes() {
  const fecha = $("cut-date").value;
  if (!fechaISO(fecha)) return mensaje("Selecciona la fecha de los cortes.", true);
  return consultarCorte(async () => {
    const historial = await historialCortes(fecha);
    const resultado = consolidarCortes(fecha, historial);
    if (!resultado) {
      return mensaje(historial.mediodia && historial.cierre
        ? "El mediodía cambió después del cierre. Vuelve a procesar el cierre para consultar ambos juntos."
        : "Procesa Mediodía y Cierre del día para esta fecha antes de ver ambos cortes.", true);
    }
    if (ejemplo) {
      limpiarEjemplo();
      $("cut-date").value = fecha;
    }
    presentarCorte(resultado);
    document.dispatchEvent(new Event("almacen:vista"));
    location.hash = "#validacion";
  });
}

function demoLibro(rows) {
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(rows), "Reporte");
  return libro;
}

function cargarEjemplo() {
  if (ejemplo) {
    limpiarEjemplo();
    renderFuentes();
    mensaje();
    return;
  }
  respaldoEjemplo = { fuentes: [...fuentes], fecha: $("cut-date").value, decimal: $("decimal").value, tipo: tipoSeleccionado() };
  const fecha = "2026-12-14";
  const columnasVenta = [...Object.values(campos).map(([title]) => title), "Tipo de venta", "Código combo"];
  const venta = (doc, codigo, descripcion, cantidad, empaque, linea, sublinea, marca = "", combo = "") =>
    [fecha, doc, "J-DEMO", "Cliente de ejemplo", codigo, descripcion, cantidad, "Unidad", empaque, "Consumo", linea, sublinea, marca, combo];
  const reportes = [
    [columnasVenta,
      venta("NE-101", "00120", "Jugo de naranja 1 L", 24, "Botella", "Bebidas", "Jugos"),
      venta("NE-102", "00440", "Galletas de avena 200 g", 18, "Paquete", "Alimentos", "Galletas"),
      venta("NE-103", "00810", "Detergente 1 L", 8, "Botella", "Hogar", "Limpieza"),
      venta("NE-104", "00120", "Jugo de naranja 1 L", 2, "Botella", "Bebidas", "Jugos", "COMBO", "CB-10"),
      venta("NE-104", "00440", "Galletas de avena 200 g", 3, "Paquete", "Alimentos", "Galletas", "COMBO", "CB-10")],
    [columnasVenta,
      venta("F-501", "00120", "Jugo de naranja 1 L", 36, "Botella", "Bebidas", "Jugos"),
      venta("F-502", "00550", "Pasta corta 500 g", 20, "Bolsa", "Alimentos", "Pastas"),
      venta("F-503", "00730", "Agua mineral 600 ml", 48, "Botella", "Bebidas", "Agua"),
      venta("F-504", "00730", "Agua mineral 600 ml", 6, "Botella", "Bebidas", "Agua", "COMBO", "CB-22")],
    [["Fecha de creación", "Factura", "Artículo", "Combo", "Cantidad", "Cantidad de artículo", "Tipo de combo"],
      [fecha, "NE-104", "00120", "CB-10", 2, 2, "Bebida con galletas"], [fecha, "NE-104", "00440", "CB-10", null, 3, "Bebida con galletas"],
      [fecha, "F-504", "00730", "CB-22", 1, 6, "Paquete de agua"]]
  ];
  responsables.clear();
  fuentes[3] = tiposFuente[3];
  tiposFuente.slice(0, 3).forEach((fuente, i) => {
    fuentes[i] = prepararLibro(fuente, demoLibro(reportes[i]), ["diamondsoft-demo.xlsx", "mobilvendor-demo.xlsx", "combos-demo.xlsx"][i]);
    if (i !== 2) Object.assign(fuentes[i], { combo: "12", codigoCombo: "13", valoresCombo: ["COMBO"] });
  });
  ejemplo = true;
  $("cut-midday").checked = true;
  $("cut-date").value = fecha;
  $("decimal").value = ",";
  renderFuentes();
  ejecutar();
}

$("cut-date").addEventListener("change", cambiarCorte);
for (const control of document.querySelectorAll('input[name="cut-type"]')) {
  control.addEventListener("change", cambiarCorte);
}
$("decimal").addEventListener("change", invalidar);
$("run").addEventListener("click", async () => {
  const procesado = await ejecutar();
  if (procesado) location.hash = procesado.encargados || (nubeAlmacen.activa && procesado.incidencias.some(item => item.tipo === "Error"))
    ? "#validacion" : "#picking";
});
$("ver-ambos").addEventListener("click", verAmbosCortes);
$("demo").addEventListener("click", cargarEjemplo);
$("archivos-cargados").querySelectorAll("[data-archivos]").forEach(boton => boton.addEventListener("click", () => {
  filtroArchivos = boton.dataset.archivos;
  renderArchivosCargados(fuentes);
}));
$("maestro-archivo").addEventListener("change", event => {
  const archivo = event.target.files[0];
  if (archivo) cargarMaestro(archivo);
});
const secciones = [...document.querySelectorAll(".sidebar nav a")].map(enlace => ({
  enlace, id: enlace.hash.slice(1)
}));
const seccionesConsulta = new Set(["validacion", "picking", "facturacion"]);

if (nubeAlmacen.consulta) {
  const prefijo = "#" + nubeAlmacen.claveConsulta + "/";
  for (const { enlace, id } of secciones) {
    enlace.hidden = !seccionesConsulta.has(id);
    if (!enlace.hidden) enlace.href = prefijo + id;
  }
  document.querySelector(".brand").href = prefijo + "validacion";
  $("picking-titulo").nextElementSibling.textContent = "Consulta los encargados asignados a cada línea.";
  $("validation-body").querySelector("p").textContent = "Los cortes aparecerán aquí automáticamente después de procesarlos.";
}

function navegarSeccion() {
  if (nubeAlmacen.consulta && location.hash.slice(1).split("/")[0] !== nubeAlmacen.claveConsulta) {
    location.reload();
    return;
  }
  const predeterminada = nubeAlmacen.consulta ? "validacion" : "inicio";
  const vista = secciones.find(({ enlace }) => !enlace.hidden && enlace.hash === location.hash)?.id ?? predeterminada;
  for (const { enlace, id } of secciones) {
    const activa = id === vista;
    $(id).hidden = !activa;
    enlace.classList.toggle("active", activa);
    if (activa) enlace.setAttribute("aria-current", "page");
    else enlace.removeAttribute("aria-current");
  }
  window.scrollTo(0, 0);
}

if (!nubeAlmacen.consulta && location.hash && location.hash !== "#inicio") {
  history.replaceState(history.state, "", location.pathname + location.search);
}
window.addEventListener("hashchange", navegarSeccion);
navegarSeccion();
$("cut-midday").checked = false;
$("cut-close").checked = false;
const hoy = new Date();
$("cut-date").value = [hoy.getFullYear(), hoy.getMonth() + 1, hoy.getDate()].map(n => String(n).padStart(2, "0")).join("-");
prepararEntradasArchivos();
const cargaInicialReportes = nubeAlmacen.activa ? Promise.resolve() : restaurarReportes();
renderFacturacion();

"use strict";

const columnas = keys => keys.map(key => [key, campos[key][0]]);
const columnasPicking = [
  ["codigo", "Código"], ["descripcion", "Nombre del producto"], ["negocio", "Unidad de negocio"],
  ["linea", "Línea"], ["empaque", "Tipo de empaque"], ["unidad", "Tipo de unidad"], ["cantidad", "Cantidad"]
];
const columnasProducto = [
  ...columnasPicking.slice(0, 2), ["cantidad", "Cantidad (venta neta)"], columnasPicking[5], columnasPicking[2],
  columnasPicking[4], columnasPicking[3], ["encargado", "Encargado"]
];
const columnasClienteFactura = [["rif", "RIF"], ["cliente", "Nombre del cliente"]];
const columnasFactura = [["origen", "Origen"], ["documento", "Número de documento"], ...columnasClienteFactura];
const columnasRegistro = [...columnasPicking.slice(0, 2), ["linea", "Línea"], ["sublinea", "Sublínea"],
  ["unidad", "Tipo de unidad"], ["empaque", "Tipo de empaque"], ["cantidad", "Cantidad"]];
const columnasCombo = [["combo", "Combo"], ["descripcion", "Tipo de combo"], ["unidades", "Cantidad"]];
const columnasImpresionCombos = [["descripcion", "Descripción del combo"], ["unidades", "Cantidad"]];
const columnasExclusion = [
  ["origen", "Origen"], ["documento", "Documento"], ["codigo", "Código"], ["descripcion", "Nombre del producto"],
  ["unidad", "Tipo de unidad"], ["cantidad", "Cantidad"], ["motivo", "Motivo"]
];
const columnasProductosExcluidos = columnasExclusion.slice(2);
const columnasFacturacion = [["origen", "Sistema"], ["documento", "Número de factura"], ["cliente", "Nombre del cliente"], ["observaciones", "Observaciones"]];
const columnaCorte = ["corteVisible", "Corte"];

let consultaValidacion = "";
let actualizacionArchivos = 0;
const facturasSeleccionadas = new Set();
const registrosSeleccionados = new Set();
let guardandoRevision = false;

function reiniciarRevision() {
  consultaValidacion = "";
  facturasSeleccionadas.clear();
  registrosSeleccionados.clear();
}

function descargarBlob(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function renderArchivosCargados(fuentes) {
  const el = $("archivos-lista");
  const actualizacion = ++actualizacionArchivos;
  const tipo = filtroArchivos;
  $("archivos-cargados").querySelectorAll("[data-archivos]").forEach(boton => {
    boton.setAttribute("aria-pressed", String(boton.dataset.archivos === tipo));
  });
  let cargados;
  try {
    if (tipo === "actuales") cargados = fuentes.filter(fuente => fuente.archivoLocal);
    else {
      const fecha = fechaISO($("cut-date").value);
      el.innerHTML = '<p class="table-note">Buscando archivos del corte…</p>';
      if (nubeAlmacen.activa) cargados = fecha ? nubeAlmacen.archivosDeCorte(tipo).map(meta =>
        ({nombre: tiposFuente[meta.origen].nombre, archivo:meta.nombre, cargadoEn:meta.cargado_en, meta})) : [];
      else cargados = fecha ? (await Promise.all(tiposFuente.map(async ({ nombre }, i) => {
        const guardado = await operarReporte(claveArchivoCorte(fecha, tipo, i), "readonly", (_, dato) => dato);
        return guardado && { nombre, archivoLocal: guardado.archivo, archivo: guardado.archivo.name, cargadoEn: guardado.cargadoEn };
      }))).filter(Boolean) : [];
    }
  } catch {
    if (actualizacion === actualizacionArchivos) el.innerHTML = '<p class="message error">No se pudieron recuperar los archivos del corte.</p>';
    return;
  }
  if (actualizacion !== actualizacionArchivos) return;
  el.innerHTML = cargados.length ? `<ul>${cargados.map((fuente, i) => `<li>
      <div><strong>${escapeHTML(fuente.archivo)}</strong>
      <small>${escapeHTML(fuente.nombre)} · ${fechaHoraDeCarga(fuente.cargadoEn)}</small></div>
      <button data-descargar-original="${i}" class="button secondary" type="button"
        aria-label="Descargar original de ${escapeHTML(fuente.nombre)}">Descargar original</button>
    </li>`).join("")}</ul>` : `<p class="table-note">${tipo === "actuales" ? "Todavía no hay archivos en la carga actual."
    : "No hay originales guardados para este corte en la fecha seleccionada."}</p>`;
  el.querySelectorAll("[data-descargar-original]").forEach(boton => boton.addEventListener("click", async () => {
    const fuente = cargados[Number(boton.dataset.descargarOriginal)];
    boton.disabled = true;
    try {
      descargarBlob(fuente.archivoLocal ?? await nubeAlmacen.descargar(fuente.meta), fuente.archivo);
    } catch (error) {
      await avisarModal("No se pudo descargar el original", error.message);
    } finally {
      boton.disabled = false;
    }
  }));
}

function avisarModal(titulo, texto = "", { contenido = "", confirmar = false } = {}) {
  const modal = $("aviso-modal");
  modal.returnValue = "";
  $("aviso-titulo").textContent = titulo;
  $("aviso-texto").textContent = texto;
  $("aviso-contenido").innerHTML = contenido;
  $("aviso-cancelar").hidden = !confirmar;
  return new Promise(resolve => {
    modal.addEventListener("close", () => resolve(modal.returnValue === "aceptar"), { once: true });
    modal.showModal();
  });
}

const ordenVisualTablas = new Map();
const columnasDeAccion = new Set(["accion", "seleccion", "registro", "observaciones"]);
const cantidadDeTabla = campo => campo === "cantidad" || campo === "unidades";

function valorParaOrdenar(fila, [campo, , , valor]) {
  const dato = valor ? valor(fila) : fila[campo];
  if (!cantidadDeTabla(campo) || typeof dato === "number") return limpio(dato);
  return limpio(cantidadNumerica(dato, $("decimal").value) ?? dato);
}

function compararOrdenVisual(a, b, orden) {
  if (!a.valor || !b.valor) return Number(!a.valor) - Number(!b.valor) || a.indice - b.indice;
  const aNumero = Number(a.valor);
  const bNumero = Number(b.valor);
  let comparacion = ordenTexto(a.valor, b.valor);
  if (cantidadDeTabla(orden.campo)) {
    if (Number.isFinite(aNumero) !== Number.isFinite(bNumero)) return Number(!Number.isFinite(aNumero)) - Number(!Number.isFinite(bNumero));
    if (Number.isFinite(aNumero)) comparacion = aNumero - bNumero;
  }
  return comparacion * orden.sentido || a.indice - b.indice;
}

const atributoOrden = sentido => sentido === 1 ? "ascending" : "descending";

document.addEventListener("click", event => {
  const boton = event.target.closest("[data-orden-campo]");
  if (!boton) return;
  const tabla = boton.closest("table[data-orden-tabla]");
  const cabecera = boton.closest("th");
  const campo = boton.dataset.ordenCampo;
  const anterior = ordenVisualTablas.get(tabla.dataset.ordenTabla);
  const orden = { campo, sentido: anterior?.campo === campo ? -anterior.sentido : 1 };
  ordenVisualTablas.set(tabla.dataset.ordenTabla, orden);
  tabla.tHead.querySelector("[aria-sort]")?.removeAttribute("aria-sort");
  cabecera.setAttribute("aria-sort", atributoOrden(orden.sentido));
  const cuerpo = tabla.tBodies[0];
  const filas = Array.from(cuerpo.rows, elemento => ({ elemento, indice: Number(elemento.dataset.indiceVista),
    valor: elemento.cells[cabecera.cellIndex].dataset.valorOrden }));
  const resultado = document.createDocumentFragment();
  for (const fila of filas.sort((a, b) => compararOrdenVisual(a, b, orden))) resultado.append(fila.elemento);
  cuerpo.append(resultado);
});

function tabla(filas, cols, opciones = {}) {
  if (!filas.length) return '<div class="empty"><strong>Sin registros en esta vista</strong></div>';
  const orden = ordenVisualTablas.get(opciones.orden);
  const ordenable = campo => opciones.orden && !columnasDeAccion.has(campo);
  const encabezados = cols.map(([key, titulo]) => {
    const texto = escapeHTML(titulo);
    const sentido = orden?.campo === key ? ` aria-sort="${atributoOrden(orden.sentido)}"` : "";
    const contenido = ordenable(key) ? `<button class="orden-columna" type="button" data-orden-campo="${key}" aria-label="${texto}">${texto}</button>` : texto;
    return `<th scope="col"${sentido}${key === "unidad" ? ' class="unidad-destacada"' : ""}>${contenido}</th>`;
  }).join("");
  const porOrden = cols.find(([campo]) => campo === orden?.campo);
  const filasVista = filas.map((fila, indice) => ({ fila, indice, valor: porOrden ? valorParaOrdenar(fila, porOrden) : "" }));
  if (porOrden) filasVista.sort((a, b) => compararOrdenVisual(a, b, orden));
  const cuerpo = filasVista.map(({ fila, indice }) => `<tr${opciones.orden ? ` data-indice-vista="${indice}"` : ""}>` + cols.map(col => {
    const [key, , render] = col;
    const dato = fila[key];
    const numerico = cantidadDeTabla(key);
    const clase = numerico ? ' class="numeric"' : key === "unidad" ? ' class="unidad-destacada"' : "";
    const valorOrden = ordenable(key) ? ` data-valor-orden="${escapeHTML(valorParaOrdenar(fila, col))}"` : "";
    const texto = render ? render(fila, indice) : numerico && typeof dato === "number" ? numero.format(dato) : escapeHTML(dato);
    return `<td${clase}${valorOrden}>${texto}</td>`;
  }).join("") + "</tr>").join("");
  return `<div class="table-scroll${opciones.impresion ? " tabla-impresion" : ""}"><table${opciones.orden ? ` data-orden-tabla="${opciones.orden}"` : ""}>
    ${opciones.anchos ? `<colgroup>${opciones.anchos.map(ancho => `<col style="width:${ancho}%">`).join("")}</colgroup>` : ""}
    <thead>${opciones.titulo ? `<tr class="print-heading"><td colspan="${cols.length}"><h1>${escapeHTML(opciones.titulo)}</h1></td></tr>` : ""}
    <tr>${encabezados}</tr></thead><tbody>${cuerpo}</tbody></table></div>`;
}

function agruparFacturas(lineas, identificar = claveFactura) {
  const documentos = new Map();
  for (const item of [...lineas].sort(ordenProducto)) {
    const clave = identificar(item);
    const factura = documentos.get(clave) ?? { origen: item.origen, documento: item.documento, rif: item.rif, cliente: item.cliente,
      clave, negocio: item.negocio, linea: item.linea, productos: [] };
    factura.tipoCorte = unirTiposCorte(factura.tipoCorte, item.tipoCorte);
    factura.productos.push(item);
    documentos.set(clave, factura);
  }
  return [...documentos.values()];
}

const claveFactura = item => llave([item.origen, normalizarDocumento(item.documento)]);
const claveVentaVisible = item => claveVenta({ ...item, documento: normalizarDocumento(item.documento) });
const claveTipoCombo = item => canon(item.combo || item.descripcion);
const claveComboVisible = item => llave([normalizarDocumento(item.documento), claveTipoCombo(item), item.codigo, item.unidades ?? item.cantidad]);

function conColumnaCorte(cols) {
  return corte.tipo === "ambos" ? [columnaCorte, ...cols] : cols;
}

function conTipoCorte(filas, identificar) {
  const tipos = new Map();
  if (identificar) {
    for (const fila of filas) {
      const clave = identificar(fila);
      tipos.set(clave, unirTiposCorte(tipos.get(clave), fila.tipoCorte));
    }
  }
  return filas.map(fila => {
    const tipo = identificar ? tipos.get(identificar(fila)) : fila.tipoCorte;
    const corteVisible = tipo === "ambos" ? "usado en ambos cortes"
      : nombresCorte[tipo] ?? (corte.tipo === "ambos" ? "Corte original sin identificar" : nombresCorte[corte.tipo]);
    return { ...fila, corteVisible };
  });
}

function buscarEnFilas(filas, columnas, camposExtra = () => []) {
  const consulta = canon(consultaValidacion);
  if (!consulta) return filas;
  return filas.filter(fila => [...columnas.map(([nombre]) => fila[nombre]), ...camposExtra(fila)]
    .some(valor => canon(valor).includes(consulta) || (typeof valor === "number" && canon(numero.format(valor)).includes(consulta))));
}

function productosDelCorte() {
  const nombres = new Map(corte.encargados ?? []);
  return [...corte.resumen].sort(ordenProducto).map(item => ({
    ...item, encargado: nombres.get(llave([item.linea])) ?? ""
  }));
}

function encargadosGuardados() {
  if (!Array.isArray(corte?.encargados) || corte.incidencias.some(item => item.tipo === "Error")) return false;
  const guardados = new Map(corte.encargados);
  return lineasDelCorte(corte.resumen).every(({ key }) => guardados.has(key) && guardados.get(key) === limpio(responsables.get(key)));
}

function datosImprimibles() {
  return Boolean(corte?.resumen.length && encargadosGuardados());
}

function mostrarAvisoImpresion() {
  if (corte?.incidencias.some(item => item.tipo === "Error")) {
    return avisarModal("Revisa Facturas excluidas", "Corrige los errores del corte antes de imprimir.");
  }
  if (nubeAlmacen.consulta) {
    return avisarModal("Impresión pendiente", "Almacén debe guardar los encargados del corte antes de imprimir.");
  }
  return avisarModal("Guarda los encargados", corte?.resumen.length
    ? "Completa las asignaciones en Picking por línea y pulsa Guardar encargados antes de imprimir."
    : "En Picking por línea, pulsa Guardar encargados y confirma el corte antes de imprimir los combos.");
}
function indicadoresCorte({ validas, revisadas, combos, tipo }) {
  const productos = new Set(validas.map(item => llave([codigoVisible(item)])));
  const negocios = new Set(validas.map(item => canon(item.negocio)).filter(Boolean));
  const claveDocumento = claveFactura;
  const documentosIncluidos = new Set(validas.map(claveDocumento));
  const facturasExcluidas = new Set(revisadas.filter(item => item.documento).map(claveDocumento));
  for (const documento of documentosIncluidos) facturasExcluidas.delete(documento);
  return [
    [productos.size, "Productos únicos", "Códigos distintos del detalle del corte."],
    [negocios.size, "Unidades de negocio", "Unidades de negocio identificadas en el detalle del corte."],
    [consolidarCombos(combos).length, tipo === "ambos" ? "Total de combos de ambos cortes" : "Total de combos del archivo",
      "Tipos de combo distintos que aparecen en la lista."],
    [facturasExcluidas.size, "Facturas excluidas", "Documentos del día sin registros en el detalle del corte."]
  ];
}

function tarjetasIndicadores(indicadores) {
  return `<div class="stats">${indicadores.map(([total, etiqueta, descripcion]) =>
    `<div class="stat" title="${escapeHTML(descripcion)}"><b>${numero.format(total)}</b><span>${escapeHTML(etiqueta)}</span></div>`).join("")}</div>`;
}

function renderCorte() {
  const errores = corte.incidencias.some(item => item.tipo === "Error");
  const vistas = [["detalle", "Detalle"], ["resumen", "Por producto"], ["combos", "Combos"], ["incidencias", "Facturas excluidas"]];
  const el = $("validation-body");
  el.className = "";
  el.innerHTML = `
    <p class="turno-resumen"><strong>${nombresCorte[corte.tipo]}</strong> · ${escapeHTML(corte.fecha)}</p>
    ${corte.ventasPorLista || corte.combosPorLista ? `<p class="notice">Excluidas por lista: ${numero.format(corte.ventasPorLista)} líneas de venta y ${numero.format(corte.combosPorLista)} filas de combos.</p>` : ""}
    ${corte.tipo === "cierre" ? `<p class="notice">Excluidas del mediodía: ${numero.format(corte.ventasExcluidas)} líneas de venta y ${numero.format(corte.combosExcluidos)} filas de combos.</p>` : ""}
    ${tarjetasIndicadores(indicadoresCorte(corte))}
    ${errores ? '<div class="notice error">Revisa las incidencias en Facturas excluidas antes de descargar o imprimir.</div>' : ""}
    <div class="result-bar"><div class="tabs" role="group" aria-label="Vista del corte">
      ${vistas.map(([key, titulo]) => `<button data-tab="${key}" aria-pressed="${key === tab}">${titulo}</button>`).join("")}
    </div><div class="actions">
      <button id="export-main" class="button secondary" ${errores || !corte.validas.length ? "disabled" : ""}>Excel del corte</button>
      <button id="export-combos" class="button secondary" ${errores || !corte.combos.some(item => item.unidades > 0) ? "disabled" : ""}>Excel de combos</button>
      <button id="export-excluidos" class="button secondary" ${registrosExcluidos().length ? "" : "disabled"}>Excel de facturas excluidas</button>
    </div></div>
    <label for="buscar-factura" class="busqueda-validacion">Buscar registro<input type="search" id="buscar-factura"
      placeholder="Factura, cliente, producto, combo…" value="${escapeHTML(consultaValidacion)}"></label>
    <div id="vista-validacion"></div>
    <div id="controles-impresion"></div>`;
  el.querySelectorAll("[data-tab]").forEach(boton => boton.addEventListener("click", () => {
    tab = boton.dataset.tab;
    el.querySelectorAll("[data-tab]").forEach(item => item.setAttribute("aria-pressed", String(item.dataset.tab === tab)));
    renderVistaValidacion();
  }));
  $("export-main").addEventListener("click", exportarCorte);
  $("export-combos").addEventListener("click", exportarCombos);
  $("export-excluidos").addEventListener("click", () => exportar("facturas-excluidas", [
    ["Facturas excluidas", conTipoCorte(registrosExcluidos()), [columnaCorte, ...columnasExclusion]]
  ]));
  $("buscar-factura").addEventListener("input", event => {
    consultaValidacion = event.target.value;
    renderVistaValidacion();
  });
  renderVistaValidacion();
  renderControlesImpresion();
}

function ordenCombos(a, b) {
  return ordenTexto(a.negocio ?? "", b.negocio ?? "") || ordenTexto(a.linea ?? "", b.linea ?? "") ||
    ordenTexto(a.combo, b.combo);
}

function consolidarCombos(filas) {
  const grupos = new Map();
  for (const item of filas) {
    if (!(item.unidades > 0)) continue;
    const clave = claveTipoCombo(item);
    const grupo = grupos.get(clave) ?? { ...item, unidades: 0 };
    grupo.tipoCorte = unirTiposCorte(grupo.tipoCorte, item.tipoCorte);
    if (!grupo.descripcion && item.descripcion) grupo.descripcion = item.descripcion;
    grupo.unidades = Number((grupo.unidades + item.unidades).toPrecision(15));
    grupos.set(clave, grupo);
  }
  return [...grupos.values()].map(item => ({ ...item, descripcion: item.descripcion || item.combo })).sort(ordenCombos);
}

function renderVistaValidacion() {
  const el = $("vista-validacion");
  if (tab === "resumen") {
    const cols = conColumnaCorte(columnasProducto);
    el.innerHTML = tabla(buscarEnFilas(conTipoCorte(productosDelCorte()), cols), cols, { orden: "productos" });
  } else if (tab === "combos") {
    const cols = conColumnaCorte(columnasCombo);
    el.innerHTML = tabla(buscarEnFilas(conTipoCorte(consolidarCombos(corte.combos)), cols), cols, { orden: "combos" });
  } else if (tab === "incidencias") {
    renderExclusiones(el);
  } else {
    renderDetalleFacturas(el);
  }
}

function casilla(datos, etiqueta, marcada, habilitada = true) {
  return `<input type="checkbox" ${datos} aria-label="${escapeHTML(etiqueta)}" ${marcada ? "checked" : ""} ${habilitada ? "" : "disabled"}>`;
}

function renderDetalleFacturas(el) {
  const editable = !nubeAlmacen.activa || nubeAlmacen.permisoEdicion();
  const cols = conColumnaCorte([
    ...(editable ? [["seleccion", "Seleccionar", (fila, i) => casilla("data-factura=" + i, "Seleccionar factura " + fila.documento, facturasSeleccionadas.has(fila.clave))]] : []),
    ...columnasFactura,
    ["accion", "Registro", (_, i) => `<button type="button" class="file-button ver-registro" data-ver-factura="${i}">Ver registro</button>`]
  ]);
  const facturas = conTipoCorte(agruparFacturas(corte.validas));
  const visibles = buscarEnFilas(facturas, cols, factura => factura.productos.flatMap(item =>
    columnasRegistro.map(([clave]) => clave === "codigo" ? codigoVisible(item) : item[clave])));
  el.innerHTML = (editable ? `<div class="revision-bar">
    <button id="excluir-facturas" class="button secondary">Excluir facturas seleccionadas</button>
    <p id="seleccion-facturas" class="table-note" role="status"></p>
    </div>` : "") + `<div id="tabla-facturas">${tabla(visibles, cols, { orden: "facturas-validadas" })}</div>`;
  el.querySelectorAll("[data-ver-factura]").forEach(item => item.addEventListener("click", () => {
    const factura = visibles[Number(item.dataset.verFactura)];
    const productos = conTipoCorte(factura.productos.map(fila => ({ ...fila, codigo: codigoVisible(fila) })), claveVentaVisible);
    avisarModal("Documento " + factura.documento, factura.origen + " · " + factura.cliente, {
      contenido: tabla(productos, conColumnaCorte(columnasRegistro), { orden: "productos-factura" })
    });
  }));
  if (!editable) return;
  const boton = $("excluir-facturas");
  const actualizarSeleccion = () => {
    boton.disabled = !facturasSeleccionadas.size || guardandoRevision;
    $("seleccion-facturas").textContent = facturasSeleccionadas.size ? numero.format(facturasSeleccionadas.size) + " seleccionadas" : "";
  };
  el.querySelectorAll("[data-factura]").forEach(input => input.addEventListener("change", () => {
    const { clave } = visibles[Number(input.dataset.factura)];
    if (input.checked) facturasSeleccionadas.add(clave);
    else facturasSeleccionadas.delete(clave);
    actualizarSeleccion();
  }));
  boton.addEventListener("click", excluirFacturas);
  actualizarSeleccion();
}

function registrosExcluidos() {
  return corte.incidencias.map((item, indice) => ({ ...item, codigo: codigoVisible(item), motivo: motivoExclusionVisible(item.motivo), indice }))
    .filter(item => item.excluido || item.tipo === "Error").sort(ordenProducto);
}

const esReintegrable = item => item.reintegrable && item.cantidad > 0;

function renderExclusiones(el) {
  const editable = !nubeAlmacen.activa || nubeAlmacen.permisoEdicion();
  const facturas = agruparFacturas(registrosExcluidos(), item => item.documento ? claveFactura(item) : "registro:" + item.indice)
    .map(factura => ({...factura, motivo:[...new Set(factura.productos.map(item => item.motivo).filter(Boolean))].join(" · ")}));
  const cols = conColumnaCorte([
    ...(editable ? [["seleccion", "Seleccionar", (factura, i) => casilla("data-factura-excluida=" + i,
      "Seleccionar factura " + (factura.documento || "sin número"), false, factura.productos.some(esReintegrable))]] : []),
    ["origen", "Origen"], ["documento", "Documento", factura => escapeHTML(factura.documento || "Sin número")],
    ["motivo", "Motivo"],
    ["accion", "Registro", (_, i) => `<button type="button" class="file-button ver-registro" data-ver-excluida="${i}">Ver registro</button>`]
  ]);
  const filas = buscarEnFilas(conTipoCorte(facturas), cols,
    factura => factura.productos.flatMap(item => columnasProductosExcluidos.map(([campo]) => item[campo])));
  el.innerHTML = (editable ? `<div class="revision-bar"><button id="anadir-registros" class="button primary">Añadir al reporte</button>
    <p class="table-note">Puedes seleccionar una factura o elegir productos en Ver registro.</p></div>` : "") + tabla(filas, cols, { orden: "exclusiones" });

  const boton = $("anadir-registros");
  const casillas = [...el.querySelectorAll("[data-factura-excluida]")];
  const paraReintegrar = input => filas[Number(input.dataset.facturaExcluida)].productos.filter(esReintegrable);
  const actualizarSeleccion = () => {
    if (!editable) return;
    boton.disabled = !registrosSeleccionados.size || guardandoRevision;
    for (const input of casillas) {
      const productos = paraReintegrar(input);
      const seleccionados = productos.filter(item => registrosSeleccionados.has(item.indice)).length;
      input.checked = seleccionados > 0 && seleccionados === productos.length;
      input.indeterminate = seleccionados > 0 && seleccionados < productos.length;
    }
  };
  casillas.forEach(input => input.addEventListener("change", () => {
    for (const item of paraReintegrar(input)) seleccionarExcluido(item.indice, input.checked);
    actualizarSeleccion();
  }));
  el.querySelectorAll("[data-ver-excluida]").forEach(abrir => abrir.addEventListener("click", async () => {
    const factura = filas[Number(abrir.dataset.verExcluida)];
    const productos = conTipoCorte(factura.productos);
    const rif = productos.find(item => limpio(item.rif))?.rif;
    const cliente = productos.find(item => limpio(item.cliente))?.cliente;
    const columnas = editable ? [
      ["seleccion", "Seleccionar", item => casilla("data-producto-excluido=" + item.indice,
        "Seleccionar producto " + (item.codigo || item.descripcion || item.indice),
        registrosSeleccionados.has(item.indice), esReintegrable(item))],
      ...columnasClienteFactura,
      ...conColumnaCorte(columnasProductosExcluidos)
    ] : conColumnaCorte([...columnasClienteFactura, ...columnasProductosExcluidos]);
    const tablaProductos = (datos = {}) => tabla(productos.map(item => ({
      ...item,
      rif: limpio(item.rif) || rif || datos.rif || "—",
      cliente: limpio(item.cliente) || cliente || datos.cliente || "—"
    })), columnas, { orden: "productos-excluidos" });
    const consultar = nubeAlmacen.consulta && factura.documento && (!rif || !cliente);
    const {fecha, tipo} = corte;
    const titulo = factura.documento ? "Factura excluida " + factura.documento : "Registro sin número de factura";
    const aviso = consultar ? '<p id="estado-cliente-excluido" class="table-note" role="status">Consultando los datos del cliente…</p>' : "";
    avisarModal(titulo, factura.origen ?? "", { contenido: aviso + `<div id="productos-factura-excluida">${tablaProductos()}</div>` });
    $("aviso-contenido").querySelectorAll("[data-producto-excluido]").forEach(input => input.addEventListener("change", () => {
      seleccionarExcluido(Number(input.dataset.productoExcluido), input.checked);
      actualizarSeleccion();
    }));
    if (consultar) {
      const estado = $("estado-cliente-excluido");
      const contenedor = $("productos-factura-excluida");
      try {
        const datos = await nubeAlmacen.consultarClienteExcluido(fecha, tipo, factura);
        if (contenedor.isConnected && $("aviso-modal").open) {
          if (datos?.rif || datos?.cliente) contenedor.innerHTML = tablaProductos(datos);
          estado.remove();
        }
      } catch {
        estado.textContent = "No se pudieron consultar los datos del cliente. Vuelve a abrir el registro para reintentar.";
      }
    }
  }));
  boton?.addEventListener("click", restaurarRegistros);
  actualizarSeleccion();
}

function seleccionarExcluido(indice, seleccionado) {
  if (seleccionado) registrosSeleccionados.add(indice);
  else registrosSeleccionados.delete(indice);
}

function recalcularRevision(actual, validas, incidencias, combos = actual.combos) {
  return { ...actual, validas, incidencias, combos, resumen: resumirVentas(validas, []) };
}

const motivoManual = "Factura excluida manualmente.";
const claveFilaManual = item => llave([
  item.tipoCorte, item.tipoRegistro === "combo" || !item.origen ? "ReporteDeCombos" : item.origen,
  normalizarDocumento(item.documento), codigoVisible(item), item.combo, item.unidades ?? item.cantidad, item.unidad, item.empaque
]);

function ajustesManualesDelCorte(historial = {}, tipo) {
  if (historial.ajustesManuales?.[tipo]) return historial.ajustesManuales[tipo];
  const excluidas = historial[tipo]?.datos?.incidencias.filter(item => item.motivo === motivoManual) ?? [];
  return excluidas.length ? [{ accion: "excluir-filas", filas: contarRepeticiones(excluidas.map(claveFilaManual)) }] : [];
}

function aplicarAjustesManuales(datos, ajustes) {
  let actual = datos;
  for (const ajuste of ajustes ?? []) {
    if (ajuste.accion === "excluir-facturas") {
      const seleccion = new Set(ajuste.facturas);
      const coincidencias = actual.validas.filter(item => seleccion.has(claveFactura(item)));
      const facturasCombos = new Set(coincidencias.filter(item => item.origen === "Mobilvendor").map(item => normalizarDocumento(item.documento)));
      actual = excluirFilasDelCorte(actual, coincidencias, actual.combos.filter(item => facturasCombos.has(normalizarDocumento(item.documento))));
    } else if (ajuste.accion === "excluir-filas") {
      const firmas = new Map(ajuste.filas);
      actual = excluirFilasDelCorte(actual, actual.validas.filter(item => yaProcesada(firmas, claveFilaManual(item))),
        actual.combos.filter(item => yaProcesada(firmas, claveFilaManual(item))));
    } else if (ajuste.accion === "restaurar-filas") {
      const firmas = new Map(ajuste.filas);
      actual = restaurarFilasDelCorte(actual, actual.incidencias.filter(item =>
        item.reintegrable && item.cantidad > 0 && yaProcesada(firmas, claveFilaManual(item))));
    }
  }
  return actual;
}

function excluirFilasDelCorte(actual, ventas, combos) {
  const retiradas = new Set([...ventas, ...combos]);
  return recalcularRevision(actual, actual.validas.filter(item => !retiradas.has(item)), [
    ...actual.incidencias,
    ...ventas.map(item => ({ ...item, tipo: "Aviso", excluido: true, reintegrable: true, motivo: motivoManual })),
    ...combos.map(item => ({ ...item, origen: "ReporteDeCombos", cantidad: item.unidades, tipo: "Aviso",
      excluido: true, reintegrable: true, tipoRegistro: "combo", motivo: motivoManual }))
  ], actual.combos.filter(item => !retiradas.has(item)));
}

function restaurarFilasDelCorte(actual, recuperar) {
  const ventas = recuperar.filter(item => item.tipoRegistro !== "combo");
  const combos = recuperar.filter(item => item.tipoRegistro === "combo");
  const seleccion = new Set(recuperar);
  const limpiarRegistro = ({ tipo, motivo, excluido, reintegrable, tipoRegistro, ...item }) => item;
  return recalcularRevision(actual, [...actual.validas, ...ventas.map(limpiarRegistro)],
    actual.incidencias.filter(item => !seleccion.has(item)), [...actual.combos, ...combos.map(limpiarRegistro)]);
}

async function guardarRevision(siguiente, ajuste = null, asignaciones = null) {
  if (guardandoRevision) return false;
  const anterior = corte;
  guardandoRevision = true;
  try {
    if (!ejemplo && nubeAlmacen.activa) {
      if (anterior?.idLocal || anterior?.tipo === "ambos" || asignaciones?.length) {
        await nubeAlmacen.guardarRevision(anterior, asignaciones, ajuste);
        return true;
      }
    }
    if (!ejemplo && (anterior?.idLocal || anterior?.tipo === "ambos")) {
      const clave = "cortes:" + anterior.fecha;
      await operarReporte(clave, "readwrite", (almacen, historial) => {
        if (asignaciones?.length) guardarNombresPorLinea(almacen, asignaciones);
        const ajustesManuales = ajuste ? { ...historial?.ajustesManuales,
          [anterior.tipo]: [...ajustesManualesDelCorte(historial, anterior.tipo), ajuste] } : historial?.ajustesManuales;
        if (anterior.tipo === "ambos") {
          const revision = llave([historial?.mediodia?.id, historial?.cierre?.id]);
          if (revision !== anterior.revision) throw new Error("Los cortes cambiaron. Abre Ver ambos cortes nuevamente.");
          almacen.put({ ...historial, ajustesManuales, ambos: { revision, datos: siguiente } }, clave);
          return;
        }
        const registro = historial?.[anterior.tipo];
        if (registro?.id !== anterior.idLocal) throw new Error("El corte cambió en otra pestaña. Vuelve a procesarlo.");
        const actualizado = { ...registro, datos: siguiente };
        if (ajuste && anterior.tipo === "mediodia") {
          actualizado.id = crypto.randomUUID();
          siguiente.idLocal = actualizado.id;
          const mas = (guardadas, actuales) => {
            const referencia = new Map(guardadas);
            for (const [clave, cantidad] of contarRepeticiones(actuales)) {
              referencia.set(clave, Math.max(cantidad, referencia.get(clave) ?? 0));
            }
            return [...referencia];
          };
          actualizado.referencia = {
            ventas: mas(registro.referencia.ventas, siguiente.validas.map(claveVenta)),
            combos: mas(registro.referencia.combos, siguiente.combos.map(item => item.claveCorte))
          };
        }
        almacen.put({ ...historial, ajustesManuales, ...(ajuste ? { ambos: undefined } : {}),
          ...(ajuste && anterior.tipo === "mediodia" ? { referenciaCompartida: undefined } : {}), [anterior.tipo]: actualizado }, clave);
      });
    } else if (!ejemplo && asignaciones?.length && !nubeAlmacen.activa) {
      await operarReporte(claveEncargados, "readwrite", almacen => guardarNombresPorLinea(almacen, asignaciones));
    }
    if (asignaciones?.length && !ejemplo) await restaurarEncargados();
    if (corte !== anterior) return false;
    if (!anterior) return true;
    corte = siguiente;
    guardandoRevision = false;
    renderCorte();
    renderPicking();
    renderFacturacion();
    document.dispatchEvent(new Event("almacen:vista"));
    return true;
  } catch (error) {
    await avisarModal("No se pudieron guardar los cambios", error.message || "Revisa el almacenamiento del navegador.");
    return false;
  } finally {
    guardandoRevision = false;
  }
}

async function excluirFacturas() {
  const seleccion = new Set(facturasSeleccionadas);
  if (!seleccion.size || guardandoRevision) return;
  const ajuste = { accion: "excluir-facturas", facturas: [...seleccion] };
  const cambio = aplicarAjustesManuales(corte, [ajuste]);
  facturasSeleccionadas.clear();
  if (!await guardarRevision(cambio, ajuste)) for (const clave of seleccion) facturasSeleccionadas.add(clave);
}

async function restaurarRegistros() {
  if (!registrosSeleccionados.size || guardandoRevision) return;
  const seleccion = new Set(registrosSeleccionados);
  const recuperar = corte.incidencias.filter((item, i) => seleccion.has(i) && esReintegrable(item));
  const cambio = restaurarFilasDelCorte(corte, recuperar);
  const ajuste = { accion: "restaurar-filas", filas: contarRepeticiones(recuperar.map(claveFilaManual)) };
  registrosSeleccionados.clear();
  if (!await guardarRevision(cambio, ajuste)) for (const indice of seleccion) registrosSeleccionados.add(indice);
}

function lineasDelCorte(productos) {
  const grupos = new Map();
  for (const item of [...productos].sort(ordenProducto)) {
    const key = llave([item.linea]);
    const grupo = grupos.get(key) ?? { key, linea: item.linea, productos: [] };
    grupo.productos.push(item);
    grupos.set(key, grupo);
  }
  return [...grupos.values()];
}

const asignacionesPorLinea = (lineas, nombres) => lineas.map(({ key }) => [key, limpio(nombres.get(key))]);

function renderPicking() {
  const publicado = !corte && pickingPublicado;
  const editable = !publicado && (!nubeAlmacen.activa || nubeAlmacen.permisoEdicion());
  const activo = corte ?? pickingPublicado;
  const lineas = activo ? lineasDelCorte(activo.resumen) : [...encargadosPorLinea.keys()]
    .map(key => ({ key, linea: JSON.parse(key)[0], productos: [] })).sort((a, b) => ordenTexto(a.linea, b.linea));
  const asignaciones = publicado ? new Map(publicado.encargados.map(([linea, nombre]) => [llave([linea]), nombre])) : responsables;
  const el = $("picking-body");
  const soloCombos = !lineas.length && corte?.combos.some(item => item.unidades > 0);
  if (!lineas.length && !soloCombos) {
    el.className = "empty";
    el.innerHTML = drawIcon("box") + (activo
      ? "<strong>Sin productos para separar</strong><p>El corte no contiene cantidades válidas para picking.</p>"
      : "<strong>Sin líneas para asignar</strong><p>" + (nubeAlmacen.consulta
        ? "Las hojas de picking aparecerán cuando almacén procese un corte."
        : "Procesa un corte para preparar las hojas de picking.") + "</p>");
    return;
  }
  el.className = "";
  el.innerHTML = `
    ${activo ? `<p class="turno-resumen"><strong>${escapeHTML(nombresCorte[activo.tipo] ?? "Corte publicado")}</strong> · ${escapeHTML(activo.fecha)}</p>`
      : '<p class="table-note">Encargados guardados para los próximos cortes.</p>'}
    ${soloCombos && editable ? '<p class="notice">Este corte contiene combos y no requiere asignaciones por línea. Confirma el guardado para imprimirlos.</p>' : ""}
    <div class="assign-grid">${lineas.map(({ key, linea, productos }, i) => `<label class="assignment">
      <strong>${escapeHTML(linea)}</strong>${activo ? `<span>${productos.length} grupos de producto</span>` : ""}
      <input type="text" data-assign="${i}" aria-label="Encargado de ${escapeHTML(linea)}" placeholder="Nombre del encargado"
        value="${escapeHTML(asignaciones.get(key))}" ${editable ? "" : "readonly"}>
    </label>`).join("")}</div>
    ${editable ? '<div class="revision-bar"><button id="guardar-encargados" class="button primary">Guardar encargados</button><p id="estado-encargados" class="table-note" role="status"></p></div>' : ""}`;
  if (!editable) return;
  function indicarEstado() {
    let texto = "Guarda los encargados para poder imprimir.";
    if (!activo) texto = lineas.some(({ key }) => responsables.get(key) !== encargadosPorLinea.get(key))
      ? "Pulsa Guardar encargados para confirmar los cambios." : "";
    else if (encargadosGuardados()) texto = "Corte listo para imprimir en Validación.";
    else if (soloCombos) texto = "Confirma el corte para habilitar la impresión de combos.";
    $("estado-encargados").textContent = texto;
  }
  el.querySelectorAll("[data-assign]").forEach(item => item.addEventListener("input", () => {
    responsables.set(lineas[Number(item.dataset.assign)].key, item.value.trim());
    indicarEstado();
  }));
  $("guardar-encargados").addEventListener("click", async () => {
    if (guardandoRevision) return;
    const asignados = asignacionesPorLinea(lineas, responsables);
    const faltantes = asignados.filter(([, nombre]) => !nombre).length;
    if (faltantes) {
      await avisarModal("Faltan encargados", "Asigna un encargado a cada línea para guardar. Líneas pendientes: " + faltantes + ".");
      return;
    }
    const titulo = soloCombos ? "Confirmar corte de combos" : "Confirmar encargados";
    const pregunta = soloCombos ? "¿Deseas confirmar el corte para imprimir los combos?" : "¿Deseas guardar los encargados por línea?";
    const corteActual = corte;
    if (!await avisarModal(titulo, pregunta, { confirmar: true })) return;
    if (corte !== corteActual) return avisarModal("El corte cambió", "Vuelve a revisar los encargados antes de guardarlos.");
    if (await guardarRevision(corte ? { ...corte, encargados: asignados } : null, null, asignados)) {
      let aviso = "Los encargados quedaron disponibles para próximos cortes.";
      if (corte) {
        location.hash = "#validacion";
        aviso = soloCombos ? "Ya puedes imprimir los combos en Validación." : "Los encargados ya aparecen en Validación.";
      }
      avisarModal("Cambios guardados", aviso);
    }
  });
  indicarEstado();
}

function renderControlesImpresion() {
  const contenedor = $("controles-impresion");
  if (!contenedor) return;
  const guardados = datosImprimibles();
  const combos = consolidarCombos(corte.combos);
  const encargados = new Map((corte.encargados ?? []).map(([, nombre]) => [llave([nombre]), nombre]));
  contenedor.innerHTML = `<div class="picking-bar controles-impresion">
    <label for="print-filter">Encargado a imprimir<select id="print-filter" ${guardados ? "" : "disabled"}>
      <option value="">Selecciona un encargado</option>
      ${[...encargados].sort((a, b) => ordenTexto(a[1], b[1])).map(([key, nombre]) =>
        `<option value="${escapeHTML(key)}">${escapeHTML(nombre)}</option>`).join("")}
    </select></label>
    <div class="acciones-impresion">
      <span id="print-wrap" class="${guardados ? "" : "requiere-guardado"}">
        <button id="print" class="button primary" disabled>${drawIcon("clipboard")} Imprimir picking</button>
      </span>
      <button id="print-combos" class="button primary" ${combos.length ? "" : "disabled"}>${drawIcon("clipboard")} Imprimir combos</button>
    </div>
  </div>${guardados ? "" : `<button id="aviso-impresion" class="text-button">${nubeAlmacen.consulta
    ? "Esperando que almacén guarde los encargados" : "Guarda los encargados antes de imprimir"}</button>`}`;
  const filtro = $("print-filter");
  const imprimir = $("print");
  filtro.addEventListener("change", () => { imprimir.disabled = !guardados || !encargados.has(filtro.value); });
  $("aviso-impresion")?.addEventListener("click", mostrarAvisoImpresion);
  if (!guardados) $("print-wrap").addEventListener("click", mostrarAvisoImpresion);
  $("print-combos").addEventListener("click", () => {
    if (!encargadosGuardados()) return mostrarAvisoImpresion();
    imprimirLista("Lista de combos", combos, columnasImpresionCombos, [80, 20]);
  });
  imprimir.addEventListener("click", () => {
    if (!datosImprimibles()) return mostrarAvisoImpresion();
    const nombre = encargados.get(filtro.value);
    if (!nombre) return;
    imprimirLista(nombre, productosDelCorte().filter(item => llave([item.encargado]) === filtro.value),
      columnasPicking, [11, 27, 17, 14, 10, 11, 10]);
  });
}

function imprimirLista(titulo, filas, cols, anchos) {
  const pie = "Fecha del corte: " + corte.fecha + " · " + nombresCorte[corte.tipo];
  // La caja de margen se repite en cada página sin ocupar espacio de la tabla.
  $("print-page-style").textContent = `@page { size: letter portrait; margin: 14mm 11mm 17mm;
    @bottom-center { content: ${JSON.stringify(pie)}; font: 9pt sans-serif; } }`;
  $("print-area").innerHTML = `<section class="print-sheet">${tabla(filas, cols, { impresion: true, anchos, titulo })}</section>`;
  window.print();
}

function renderFacturacion() {
  const ventas = corte?.validas ?? [];
  const filas = agruparFacturas(ventas).sort((a, b) => ordenTexto(a.documento, b.documento) || ordenTexto(a.origen, b.origen));
  const contarFacturas = facturas => new Set(facturas.map(item => normalizarDocumento(item.documento)).filter(Boolean)).size;
  const indicadores = [
    [contarFacturas(filas), "Facturas del corte", "Números de factura únicos."],
    [new Set(ventas.map(item => rifCliente(item.rif)).filter(Boolean)).size, "Clientes del corte", "RIF únicos."],
    [contarFacturas(filas.filter(item => item.origen === "Mobilvendor")), "Facturas Mobilvendor", "Números de factura únicos de Mobilvendor."],
    [contarFacturas(filas.filter(item => item.origen === "Diamondsoft")), "Facturas Módulo B", "Números de factura únicos de Diamondsoft."]
  ];
  const el = $("facturacion-body");
  el.innerHTML = tarjetasIndicadores(indicadores) + tabla(filas, columnasFacturacion, { orden: "reporte-facturacion" }) + (filas.length
    ? '<div class="revision-bar"><button id="print-facturacion" class="button primary">Imprimir reporte de facturación</button></div>' : "");
  $("print-facturacion")?.addEventListener("click", () => {
    if (!datosImprimibles()) return mostrarAvisoImpresion();
    imprimirLista("Reporte Facturación", filas, columnasFacturacion, [18, 19, 33, 30]);
  });
}

function exportarCorte() {
  const cols = corte.usaEquivalencias
    ? [...columnasDinamica.map(campo => [campo, campo]), ["origen", "Origen"], ["fila", "Fila"]]
    : [...columnas(Object.keys(campos)), ["origen", "Origen"], ["fila", "Fila"]];
  const detalle = conTipoCorte([...corte.validas].sort(ordenProducto), claveVentaVisible).map(item => {
    if (!corte.usaEquivalencias) return { ...item, codigo: codigoVisible(item) };
    const basico = Object.fromEntries(Object.entries(camposDinamica).map(([comun, columna]) => [columna, item[comun]]));
    return { ...basico, ...item.equivalencias, codprod: codigoVisible(item), origen: item.origen, fila: item.fila, corteVisible: item.corteVisible };
  });
  exportar("corte", [["Por producto", conTipoCorte(productosDelCorte()), conColumnaCorte(columnasProducto)],
    ["Detalle", detalle, conColumnaCorte(cols)]]);
}

function exportarCombos() {
  const cols = conColumnaCorte(columnasCombo);
  const detalle = corte.combos.filter(item => item.unidades > 0).sort(ordenCombos);
  const hojas = [["Ventas de combos", conTipoCorte(detalle, claveComboVisible), cols]];
  if (corte.tipo === "ambos") hojas.push(["Por tipo de combo", conTipoCorte(consolidarCombos(detalle)), cols]);
  exportar("ventas-combos", hojas);
}

function exportar(nombre, hojas) {
  const libro = XLSX.utils.book_new();
  const destacar = [];
  for (const [titulo, filas, cols] of hojas) {
    const datos = [cols.map(([, titulo]) => titulo), ...filas.map(fila => cols.map(([campo]) => fila[campo] ?? null))];
    const hoja = XLSX.utils.aoa_to_sheet(datos);
    hoja["!cols"] = cols.map(([campo, titulo]) => ({ wch: ["descripcion", "producto"].includes(campo) ? 44 : Math.max(13, titulo.length + 2) }));
    hoja["!autofilter"] = { ref: hoja["!ref"] };
    XLSX.utils.book_append_sheet(libro, hoja, titulo);
    const unidad = cols.findIndex(([campo]) => campo === "unidad");
    destacar.push(unidad < 0 ? null : XLSX.utils.encode_col(unidad));
  }
  const archivo = XLSX.write(libro, { type: "array", bookType: "xlsx" });
  const bytes = destacar.some(Boolean) ? aplicarNegritaExcel(archivo, destacar) : archivo;
  descargarBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    nombre + "-" + corte.fecha + "-" + corte.tipo + ".xlsx");
}

function aplicarNegritaExcel(archivo, columnas) {
  // SheetJS Community escribe el libro. Agregamos el estilo a sus partes Open XML.
  const contenedor = XLSX.CFB.read(new Uint8Array(archivo), { type: "array" });
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const codificador = new TextEncoder();
  const decodificador = new TextDecoder();
  const encontrar = ruta => XLSX.CFB.find(contenedor, ruta);
  const escribir = (entrada, contenido) => {
    entrada.content = codificador.encode(contenido);
    entrada.size = entrada.content.length;
  };
  const estilos = encontrar("/xl/styles.xml");
  const xml = parser.parseFromString(decodificador.decode(estilos.content), "application/xml");
  const fonts = xml.getElementsByTagName("fonts")[0];
  const formatos = xml.getElementsByTagName("cellXfs")[0];
  const fuente = fonts.firstElementChild.cloneNode(true);
  fuente.prepend(xml.createElementNS(xml.documentElement.namespaceURI, "b"));
  const formato = formatos.firstElementChild.cloneNode(true);
  formato.setAttribute("fontId", String(fonts.children.length));
  formato.setAttribute("applyFont", "1");
  const estilo = formatos.children.length;
  fonts.append(fuente);
  formatos.append(formato);
  fonts.setAttribute("count", String(fonts.children.length));
  formatos.setAttribute("count", String(formatos.children.length));
  escribir(estilos, serializer.serializeToString(xml));
  columnas.forEach((columna, i) => {
    if (!columna) return;
    const entrada = encontrar("/xl/worksheets/sheet" + (i + 1) + ".xml");
    const patron = new RegExp('(<c\\b[^>]*\\br="' + columna + '\\d+"[^>]*?)(/?>)', "g");
    const hoja = decodificador.decode(entrada.content).replace(patron, (_, celda, cierre) =>
      celda.replace(/ s="\d+"/, "") + ' s="' + estilo + '"' + cierre);
    escribir(entrada, hoja);
  });
  return XLSX.CFB.write(contenedor, { fileType: "zip", type: "array" });
}

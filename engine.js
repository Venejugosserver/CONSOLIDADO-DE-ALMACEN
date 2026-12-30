"use strict";
const campos = {
  fecha: ["Fecha", "Fecha documento", "Fecha emisión", "Fecha factura", "FecEmis"],
  documento: ["N.º de documento", "Número de documento", "Nro documento", "Documento", "Factura", "Nota de entrega", "NroDoc", "NumDoc"],
  rif: ["RIF", "RIF cliente", "Identificación fiscal"],
  cliente: ["Cliente", "Nombre cliente", "Razón social", "DesCliente"],
  codigo: ["Código del producto", "Código producto", "Código", "SKU", "CodProd", "CodArt"],
  descripcion: ["Descripción del producto", "Descripción", "Producto", "DesProd", "DesArt"],
  cantidad: ["Cantidad", "Cant", "Cantidad facturada"],
  unidad: ["Tipo de unidad", "Unidad", "Unidad de medida", "UM"],
  empaque: ["Tipo de empaque", "Empaque", "Presentación"],
  negocio: ["Unidad de negocio", "Negocio", "División"],
  linea: ["Línea", "Línea de producto", "Familia"],
  sublinea: ["Sublínea", "Subfamilia", "Sub línea"]
};

const limpio = value => String(value ?? "").trim();
const canon = value => limpio(value).normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ");
const encabezado = value => canon(value).replace(/[^a-z0-9]/g, "");
const rifCliente = dato => {
  const id = encabezado(dato);
  return /\d/.test(id) ? id : "";
};
const iguales = (a, b) => limpio(a).toUpperCase() === limpio(b).toUpperCase();
const llave = values => JSON.stringify(values.map(value => limpio(value).toUpperCase()));

function fechaISO(value, libros = globalThis.XLSX, fecha1904 = false) {
  let partes;
  if (typeof value === "number") {
    const excel = libros?.SSF.parse_date_code(value, { date1904: fecha1904 });
    if (excel) partes = [excel.y, excel.m, excel.d];
  } else {
    const raw = limpio(value);
    const iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T].*)?$/);
    const local = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:\s.*)?$/);
    if (iso) partes = iso.slice(1).map(Number);
    else if (local) partes = [Number(local[3]), Number(local[2]), Number(local[1])];
  }
  if (!partes) return "";
  const [anio, mes, dia] = partes;
  if (anio < 1900 || anio > 9999 || mes < 1 || mes > 12 || dia < 1 || dia > 31) return "";
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCDate() === dia ? fecha.toISOString().slice(0, 10) : "";
}

function cantidadNumerica(value, decimal) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = limpio(value);
  const formato = decimal === ","
    ? /^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/
    : /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
  if (!formato.test(raw)) return null;
  const normal = decimal === "," ? raw.replaceAll(".", "").replace(",", ".") : raw.replaceAll(",", "");
  const numero = Number(normal);
  return Number.isFinite(numero) ? numero : null;
}

function sugerir(headers, key) {
  const opciones = campos[key].map(encabezado);
  const coincidencias = headers.flatMap((nombre, i) => opciones.includes(encabezado(nombre)) ? [i] : []);
  return coincidencias.length === 1 ? String(coincidencias[0]) : "";
}

function valor(fila, indice, mostrar = false) {
  if (indice === "" || indice === undefined) return "";
  const celda = fila.celdas[Number(indice)];
  return (mostrar ? celda?.w ?? celda?.v : celda?.v) ?? "";
}

const claveVenta = fila => llave([fila.origen, fila.documento, fila.codigo || fila.alterno, fila.unidad, fila.empaque, fila.cantidad]);

function contarRepeticiones(claves) {
  const conteo = new Map();
  for (const clave of claves) conteo.set(clave, (conteo.get(clave) ?? 0) + 1);
  return [...conteo];
}

function yaProcesada(conteo, clave) {
  const restantes = conteo.get(clave) ?? 0;
  if (!restantes) return false;
  if (restantes === 1) conteo.delete(clave);
  else conteo.set(clave, restantes - 1);
  return true;
}

const normalizarDocumento = value => limpio(value).toUpperCase().replace(/^0+(?=\d+$)/, "");
const motivoSoloParaFirma = "Factura solo para firma.";
const motivoExclusionVisible = motivo => motivo === "Factura solo para firma (Comentario Cabecera de Mobilvendor, columna CB)."
  ? motivoSoloParaFirma : motivo;

function leerExclusiones(fuente, fecha, libros) {
  const documentos = new Set();
  const incidencias = [];
  for (const fila of fuente?.filas ?? []) {
    const documento = limpio(valor(fila, fuente.mapeo.documento, true));
    const dia = fechaISO(valor(fila, fuente.mapeo.fecha), libros, fuente.fecha1904);
    if (!dia || !documento) {
      incidencias.push({ tipo: "Error", origen: fuente.nombre, fila: fila.numero, documento,
        motivo: "La lista de exclusiones requiere una fecha válida y un número de documento." });
    } else if (dia === fecha) {
      documentos.add(normalizarDocumento(documento));
    }
  }
  return { documentos, incidencias };
}

function procesarCorte({ fuentes, catalogo, fecha, decimal, mediodia, exclusiones }, libros = globalThis.XLSX) {
  const ventasMediodia = new Map(mediodia?.ventas);
  const combosMediodia = new Map(mediodia?.combos);
  const lista = leerExclusiones(exclusiones, fecha, libros);
  const mobilvendor = fuentes.find(fuente => fuente.nombre === "Mobilvendor");
  const soloParaFirma = mobilvendor ? facturasSoloParaFirma(mobilvendor, fecha, libros) : new Set();
  const { filas: combos, incidencias, totalCombos, excluidos: combosExcluidos, excluidosPorLista: combosPorLista } =
    leerCombos(catalogo, fecha, decimal, libros, combosMediodia, lista.documentos, soloParaFirma);
  incidencias.push(...lista.incidencias);
  let ventasPorLista = 0;
  let ventasExcluidas = 0;
  const validas = [];
  const marcadas = [];
  const revisadas = [];
  const duplicados = new Map();
  for (const fuente of fuentes) {
    for (const fila of fuente.filas) {
      const dia = fechaISO(valor(fila, fuente.mapeo.fecha), libros, fuente.fecha1904);
      const registro = Object.fromEntries(Object.keys(campos).map(key => [key, limpio(valor(fila, fuente.mapeo[key], true))]));
      Object.assign(registro, { fecha: dia, origen: fuente.nombre, fila: fila.numero, alterno: limpio(valor(fila, fuente.alterno, true)) });
      const incidencia = (tipo, motivo, excluido = false, reintegrable = false) =>
        incidencias.push({ ...registro, tipo, motivo, excluido, reintegrable });
      if (!dia) {
        incidencia("Error", "Fecha inválida. Revisa el reporte de origen.", true);
        continue;
      }
      if (dia !== fecha) continue;
      revisadas.push(registro);
      const cantidadOriginal = valor(fila, fuente.mapeo.cantidad);
      const cantidad = cantidadNumerica(cantidadOriginal, decimal);
      const documento = normalizarDocumento(registro.documento);
      if (fuente === mobilvendor && soloParaFirma.has(documento)) {
        registro.cantidad = cantidad ?? cantidadOriginal;
        incidencia("Aviso", motivoSoloParaFirma, true);
        continue;
      }
      if (!limpio(cantidadOriginal) || (cantidad !== null && cantidad <= 0)) {
        incidencia("Aviso", "Cantidad vacía, cero o negativa.", true);
        continue;
      }
      if (cantidad === null || ["documento", "descripcion", "unidad"].some(key => !registro[key]) || !(registro.codigo || registro.alterno)) {
        incidencia("Error", "Falta documento, código, descripción o unidad, o la cantidad es inválida.", true);
        continue;
      }
      registro.cantidad = cantidad;
      if (fuente.perfil) registro.equivalencias = datosEquivalentes(fuente, fila, dia, cantidad, decimal, libros);
      registro.alterno = registro.equivalencias?.alterno || registro.alterno;
      const procesadaMediodia = yaProcesada(ventasMediodia, claveVenta(registro));
      if (lista.documentos.has(documento)) {
        ventasPorLista++;
        incidencia("Aviso", "Factura en el archivo de exclusiones.", true, !procesadaMediodia);
        continue;
      }
      if (procesadaMediodia) {
        ventasExcluidas++;
        incidencia("Aviso", "Línea ya procesada al mediodía.", true);
        continue;
      }
      const marca = limpio(valor(fila, fuente.combo, true));
      const marcada = fuente.perfil === "mobilvendor" && /^COMBO_/i.test(limpio(registro.equivalencias.desactivar));
      if (marcada || (fuente.valoresCombo ?? []).some(value => iguales(value, marca))) {
        marcadas.push(registro);
        incidencia("Aviso", "Venta incluida en el reporte de combos.", true);
        continue;
      }
      if (cantidad > 0 && !registro.linea) incidencia("Aviso", "Producto sin línea. Se agrupa en Sin línea para asignación.");
      const firma = llave([registro.documento, registro.rif, registro.codigo, registro.cantidad, registro.unidad, registro.empaque]);
      const previas = duplicados.get(firma) ?? new Set();
      if (previas.size && !previas.has(fuente.nombre)) incidencia("Aviso", "Posible duplicado entre sistemas. Se conserva para revisión.");
      previas.add(fuente.nombre);
      duplicados.set(firma, previas);
      validas.push(registro);
    }
  }
  const resumen = resumirVentas(validas, incidencias);
  return { validas, combos, totalCombos, marcadas, incidencias, resumen, revisadas, fecha,
    ventasExcluidas, combosExcluidos, ventasPorLista, combosPorLista };
}

const ordenTexto = new Intl.Collator("es", { numeric: true, sensitivity: "base" }).compare;
const ordenProducto = (a, b) => ordenTexto(a.negocio ?? "", b.negocio ?? "") ||
  ordenTexto(a.linea ?? "", b.linea ?? "") || ordenTexto(a.codigo ?? "", b.codigo ?? "");

const codigoVisible = registro => registro.codigo || registro.alterno || registro.equivalencias?.alterno || "";
const unirTiposCorte = (a, b) => a && b && a !== b ? "ambos" : a || b;

function resumirVentas(validas, incidencias) {
  const grupos = new Map();
  for (const registro of validas) {
    if (!(registro.cantidad > 0)) continue;
    const codigo = codigoVisible(registro);
    const { descripcion, unidad, empaque, negocio, sublinea, cantidad } = registro;
    const linea = registro.linea || "Sin línea";
    const clave = llave([codigo, unidad, empaque, negocio, linea, sublinea]);
    const grupo = grupos.get(clave) ?? { codigo, descripcion, unidad, empaque, negocio, linea, sublinea, cantidad: 0, registros: 0 };
    if (registro.tipoCorte) grupo.tipoCorte = unirTiposCorte(grupo.tipoCorte, registro.tipoCorte);
    if (grupo.descripcion !== descripcion && canon(grupo.descripcion) !== canon(descripcion)) {
      incidencias.push({ ...registro, tipo: "Aviso", motivo: "El mismo producto tiene distintas descripciones en este grupo." });
    }
    grupo.cantidad = Number((grupo.cantidad + cantidad).toPrecision(15));
    grupo.registros++;
    grupos.set(clave, grupo);
  }
  return [...grupos.values()].sort(ordenProducto);
}

if (typeof module !== "undefined") module.exports = { campos, fechaISO, cantidadNumerica, sugerir, procesarCorte };

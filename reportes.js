"use strict";

const columnasDinamica = [
  "mes", "semana", "fecha", "fechafact", "documento", "codclie", "codalterno", "nomclie", "rif", "grupo",
  "codruta", "ruta", "region", "canal", "segmento", "modelo_atencion", "secuencia", "direccion", "ciudad",
  "estado", "homologado", "codvend", "nomvend", "codsuper", "supervisor", "gerente_regional", "gerente_nacional",
  "alterno", "codprod", "producto", "unidad", "empaque", "emp_aux", "ventas_bruta", "devolucion", "venta_neta",
  "total_emp_aux", "peso", "peso_aux", "total_peso", "total_peso_aux", "costo", "costo_dolar", "precio", "precio_dolar",
  "descuento", "precio_dolar_oferta", "divisa", "total_venta", "total_venta_dolar", "codalt01", "clase_producto",
  "marca", "linea", "sublinea", "unidad_negocio", "desactivar"
];

const columnasDirectasMobilvendor = {
  documento: "NúmeroFactura", codclie: "CódigoCliente", nomclie: "RazónSocial", rif: "RucCliente",
  grupo: "GrupoCliente", region: "DescDirCliente", segmento: "NombSubCanal", secuencia: "CódigoDirecCliente",
  direccion: "DirecCliente", codvend: "CódigoVend", nomvend: "NombreVend", supervisor: "NombSuperv",
  alterno: "CodProdProve", codprod: "CodProducto", producto: "DescrProducto", unidad: "UnidadVenta",
  emp_aux: "UnidadFactor", venta_neta: "Cantidad", total_peso: "Kilos", costo_dolar: "Costo",
  descuento: "Descuento", total_venta_dolar: "PrecioTotal", codalt01: "ListaPrecio", clase_producto: "DescrCategoría",
  marca: "DescrFamilia", linea: "DescrCategoría", sublinea: "DescrSubCategoría", unidad_negocio: "DescrMarca",
  desactivar: "Comentario Detalle"
};

const columnasCalculoMobilvendor = [
  "FechaFactura", "FechaDespacho", "DescZona", "Cantidad", "UnidadFactor", "Kilos", "PrecioUnitario", "Descuento, %"
];

const camposDinamica = {
  fecha: "fecha", documento: "documento", rif: "rif", cliente: "nomclie", codigo: "codprod",
  descripcion: "producto", cantidad: "venta_neta", unidad: "unidad", empaque: "empaque",
  negocio: "unidad_negocio", linea: "linea", sublinea: "sublinea"
};

const camposMobilvendor = Object.fromEntries(Object.entries(camposDinamica).map(([campo, origen]) => [
  campo, campo === "fecha" ? "FechaFactura" : columnasDirectasMobilvendor[origen]
]));

function indiceColumna(headers, nombre) {
  if (!nombre) return "";
  const exacto = headers.findIndex(header => canon(header) === canon(nombre));
  return exacto < 0 ? "" : String(exacto);
}

function cantidadesComboEnJ(headers) {
  return /descripcion|combo|nombre/.test(canon(headers[8])) &&
    /^(?:cantidad(?: de combos)?|cant\.?|unidades)$/.test(canon(headers[9]));
}

function perfilReporte(headers) {
  const tiene = (...nombres) => nombres.every(nombre => indiceColumna(headers, nombre) !== "");
  if (tiene("FechaFactura", "NúmeroFactura", "CodProducto")) return "mobilvendor";
  if (tiene("fecha", "documento", "codprod", "venta_neta")) return "dinamica";
  if (tiene("Factura", "Fecha de creación") && (tiene("Combo", "Artículo") || cantidadesComboEnJ(headers))) return "combos";
  return "";
}

function facturasSoloParaFirma(fuente, fecha, libros) {
  const comentarioCabecera = 79; // Columna CB de ReporteGeneral.
  const frase = /\b(?:(no|no es|no era|no se trata de) )?(?:solo|solamente|unicamente|exclusivamente) (?:(?:para|p) )?(?:(?:la|su) )?(?:firma|firmar|frima|fimra|fima)\b/g;
  const documentos = new Set();
  for (const fila of fuente.filas) {
    const comentario = canon(valor(fila, comentarioCabecera)).replace(/[^\p{L}\d]+/gu, " ");
    if (![...comentario.matchAll(frase)].some(([, negacion]) => !negacion)) continue;
    if (fechaISO(valor(fila, fuente.mapeo.fecha), libros, fuente.fecha1904) !== fecha) continue;
    const documento = normalizarDocumento(valor(fila, fuente.mapeo.documento, true));
    if (documento) documentos.add(documento);
  }
  return documentos;
}

function rutaSinDia(zona) {
  return limpio(zona).replace(/^(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)(?=\s|\p{L}|\d|$)\s*/iu, "");
}

function semanaISO(dia) {
  const fecha = new Date(dia + "T00:00:00Z");
  fecha.setUTCDate(fecha.getUTCDate() + 4 - (fecha.getUTCDay() || 7));
  return Math.ceil(((fecha - Date.UTC(fecha.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

function operar(factorA, factorB, operacion) {
  if (factorA === null || factorB === null) return null;
  const resultado = operacion(factorA, factorB);
  return Number.isFinite(resultado) ? resultado : null;
}
const multiplicar = (a, b) => operar(a, b, (x, y) => x * y);
const dividir = (a, b) => operar(a, b, (x, y) => x / y);

function prepararEquivalencias(headers, perfil) {
  const nombres = perfil === "dinamica"
    ? columnasDinamica
    : [...new Set([...Object.values(columnasDirectasMobilvendor), ...columnasCalculoMobilvendor])];
  return Object.fromEntries(nombres.map(nombre => [nombre, indiceColumna(headers, nombre)]));
}

function datosEquivalentes(fuente, fila, fecha, cantidad, decimal, libros) {
  const indices = fuente.equivalencias;
  const celda = nombre => valor(fila, indices[nombre]);
  const texto = nombre => limpio(valor(fila, indices[nombre], true));
  const numero = nombre => cantidadNumerica(celda(nombre), decimal);
  const leerFecha = nombre => fechaISO(celda(nombre), libros, fuente.fecha1904);
  const identificadores = new Set(["documento", "codclie", "rif", "secuencia", "codvend", "alterno", "codprod", "codalt01"]);
  function copiar(campo, nombre) {
    const dato = celda(nombre);
    return identificadores.has(campo) || typeof dato === "string" ? texto(nombre) : dato;
  }
  if (fuente.perfil === "dinamica") {
    return {
      ...Object.fromEntries(columnasDinamica.map(campo => [campo, copiar(campo, campo)])),
      fecha, fechafact: leerFecha("fechafact"), venta_neta: cantidad
    };
  }

  const equivalentes = Object.fromEntries(Object.entries(columnasDirectasMobilvendor).map(([campo, origen]) => [campo, copiar(campo, origen)]));
  const factor = numero("UnidadFactor");
  const kilos = numero("Kilos");
  const precio = numero("PrecioUnitario");
  const porcentaje = numero("Descuento, %");
  const ruta = rutaSinDia(texto("DescZona"));
  const peso = dividir(kilos, cantidad);
  const pesoAux = dividir(peso, factor);
  const totalEmpAux = multiplicar(cantidad, factor);
  return {
    ...equivalentes,
    mes: Number(fecha.slice(5, 7)), semana: semanaISO(fecha), fecha,
    fechafact: leerFecha("FechaDespacho"), ruta,
    nomclie: limpio(celda("RazónSocial")),
    codalterno: texto("RucCliente") + ruta,
    emp_aux: factor, venta_neta: cantidad,
    ventas_bruta: cantidad > 0 ? cantidad : null,
    devolucion: cantidad < 0 ? cantidad : null,
    total_emp_aux: totalEmpAux, peso, peso_aux: pesoAux, total_peso: kilos,
    total_peso_aux: dividir(pesoAux, totalEmpAux),
    precio_dolar: dividir(precio, factor),
    precio_dolar_oferta: porcentaje === null ? null : dividir(multiplicar(precio, 100 - porcentaje), 100),
    total_venta: multiplicar(cantidad, precio)
  };
}

function camposClienteCombo(columnas) {
  const buscar = (variantes, desde = 0) => columnas.slice(desde).find(([, nombre]) => variantes.includes(encabezado(nombre)))?.[0];
  const articulo = columnas.findIndex(([, nombre]) => ["articulo", "codigoarticulo"].includes(encabezado(nombre)));
  return {
    rif: buscar(["rif", "rifcliente", "identificaciondelcliente", "identificacioncliente", "ruccliente"]),
    cliente: buscar(["cliente", "nombrecliente", "nombredelcliente", "razonsocial"]),
    codigoCliente: buscar(["codigocliente", "codigodelcliente", "codclie"]),
    nombreArticulo: buscar(["descripciondearticulo", "descripciondelarticulo", "nombrearticulo"])
      ?? (articulo >= 0 ? buscar(["descripcion"], articulo + 1) : undefined),
    cantidadArticulo: buscar(["cantidaddearticulo", "cantidaddelarticulo", "cantidadarticulo"])
      ?? (articulo >= 0 ? buscar(["cantidad", "cantidad1"], articulo + 1) : undefined)
  };
}

function leerCombos(fuente, fecha, decimal, libros, combosMediodia, documentosExcluidos, soloParaFirma) {
  const filas = [];
  const incidencias = [];
  const cantidadEnJ = cantidadesComboEnJ(fuente.headers);
  const oficial = !cantidadEnJ && fuente.perfil === "combos" && fuente.headers.length >= 11;
  const indiceCantidad = cantidadEnJ ? "9" : oficial ? "10" : indiceColumna(fuente.headers, "Cantidad");
  const indiceCombo = cantidadEnJ && fuente.mapeo.combo === "8" ? "" : oficial ? "8" : fuente.mapeo.combo;
  const indiceDescripcion = cantidadEnJ ? "8" : oficial ? "9" : indiceColumna(fuente.headers, "Tipo de combo");
  const indiceArticulo = fuente.headers.findIndex((nombre, i) =>
    canon(nombre) === "cantidad de articulo" ||
    canon(nombre) === "cantidad_1" || (canon(nombre) === "cantidad" && i > Number(indiceCantidad)));
  const camposCliente = camposClienteCombo(fuente.headers.map((nombre, i) => [String(i), nombre]));
  let totalCombos = indiceCantidad === "" ? null : 0;
  let excluidos = 0;
  let excluidosPorLista = 0;
  for (const fila of fuente.filas) {
    const cantidad = valor(fila, indiceCantidad);
    const unidades = cantidadNumerica(cantidad, decimal);
    const dia = fechaISO(valor(fila, fuente.mapeo.fecha), libros, fuente.fecha1904);
    const documento = limpio(valor(fila, fuente.mapeo.documento, true));
    const codigo = limpio(valor(fila, fuente.mapeo.codigo, true));
    const descripcion = limpio(valor(fila, indiceDescripcion, true));
    const combo = limpio(valor(fila, indiceCombo, true)) || (cantidadEnJ ? descripcion : "");
    const negocio = oficial ? limpio(valor(fila, "23", true)) : "";
    const linea = oficial ? limpio(valor(fila, "19", true)) : "";
    const cantidadArticulo = valor(fila, indiceArticulo < 0 ? "" : String(indiceArticulo));
    const claveCorte = llave([documento, combo, codigo, unidades ?? cantidad,
      cantidadNumerica(cantidadArticulo, decimal) ?? cantidadArticulo]);
    const datosCliente = Object.fromEntries(Object.entries(camposCliente).map(([campo, indice]) => [campo, limpio(valor(fila, indice, true))]));
    datosCliente.cantidadArticulo = cantidadNumerica(valor(fila, camposCliente.cantidadArticulo), decimal);
    const base = { fecha: dia, documento, codigo, combo, descripcion, negocio, linea, fila: fila.numero, claveCorte, unidades, ...datosCliente };
    const incidencia = motivo => incidencias.push({ ...base, tipo: "Aviso", origen: fuente.nombre,
      cantidad: unidades ?? cantidad, motivo, tipoRegistro: "combo", excluido: true });
    // La tarjeta suma la columna de cantidad del archivo. Las listas usan las líneas del corte.
    if (totalCombos !== null && unidades !== null) totalCombos += unidades;
    if (!dia) {
      incidencia("Fecha de creación inválida en ReporteDeCombos.");
      continue;
    }
    if (dia !== fecha) continue;
    const numeroFactura = normalizarDocumento(documento);
    if (soloParaFirma.has(numeroFactura)) {
      incidencia(motivoSoloParaFirma);
      continue;
    }
    if (!(unidades > 0)) {
      incidencia("Cantidad de combo vacía, sin número, cero o negativa.");
      continue;
    }
    const excluidoPorLista = documentosExcluidos.has(numeroFactura);
    const procesadoMediodia = yaProcesada(combosMediodia, claveCorte);
    if (procesadoMediodia && !excluidoPorLista) {
      excluidos++;
      incidencia("Combo ya procesado al mediodía.");
      continue;
    }
    const datos = Object.fromEntries(fuente.headers.flatMap((header, i) => {
      if (!header) return [];
      const celda = fila.celdas[i];
      const id = /^(?:factura|datos|c[oó]digo|identificaci[oó]n|combo$|art[ií]culo$)/iu.test(header);
      return [["col" + i, id && celda?.t === "n" ? celda.w ?? celda.v : celda?.v]];
    }));
    const registro = { ...datos, ...base };
    if (excluidoPorLista) {
      excluidosPorLista++;
      incidencias.push({ ...registro, origen: fuente.nombre, tipo: "Aviso", cantidad: unidades,
        motivo: "Factura en el archivo de exclusiones.", tipoRegistro: "combo", excluido: true, reintegrable: !procesadoMediodia });
    } else {
      filas.push(registro);
    }
  }
  return { filas, incidencias, totalCombos, excluidos, excluidosPorLista };
}

if (typeof module !== "undefined") module.exports = { rutaSinDia, semanaISO };

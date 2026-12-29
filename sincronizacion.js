"use strict";

function turnoSincronizacion(ahora) {
  const reloj = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  const partes = Object.fromEntries(reloj.formatToParts(ahora).map(({ type, value }) => [type, value]));
  const minutos = Number(partes.hour) * 60 + Number(partes.minute);
  if (!((minutos >= 710 && minutos <= 780) || (minutos >= 870 && minutos <= 930))) return "";
  return partes.year + "-" + partes.month + "-" + partes.day + ":" + Math.floor(minutos / 5);
}

function iniciarSincronizacion({ solicitarGitHub, comprobarRespuesta, base64, validarConfiguracion }, soloImportar = false) {
  const repositorio = "Venejugosserver/CONSOLIDADO-DE-ALMACEN";
  const ubicacion = "almacen-sync/copia-v2.bin";
  const indiceDiario = "almacen-sync/diario.json";
  const tamanoParte = 512 * 1024;
  const shaValido = sha => typeof sha === "string" && /^[a-f0-9]{40}$/i.test(sha);
  const rutaParte = i => "almacen-sync/dia/parte-" + (i + 1) + ".bin";
  const configuracionLocal = "almacen.sync.cifrado.v2:" + new URL(".", location.href).pathname;
  const formato = new TextEncoder().encode("ALMSYNC2");
  const claveVista = "sync:preferencias";
  const claveRevision = "sync:revision";
  const claveRevisionVista = "sync:revision-vista";
  const claveHistorial = /^cortes:\d{4}-\d{2}-\d{2}$/;
  const claveArchivoGuardado = /^archivo-corte:\d{4}-\d{2}-\d{2}:(mediodia|cierre):[0-3]$/;
  const claveLegada = /^almacen\.mediodia\.v1:\d{4}-\d{2}-\d{2}$/;
  const esReporte = clave => Number.isInteger(clave) && clave >= 0 && clave < tiposFuente.length;
  const esArchivo = clave => esReporte(clave) ||
    (typeof clave === "string" && (claveArchivoGuardado.test(clave) || clave === claveMaestro));
  const esDato = clave => esArchivo(clave) || (typeof clave === "string" &&
    (claveHistorial.test(clave) || clave === claveVista || clave === claveEncargados));
  const form = $("sync-form");
  const mensaje = $("sync-message");
  const mensajeInicio = $("sync-inicio");
  const controles = ["sync-save", "sync-publish", "sync-pull"].map($);
  let config = cargarConfig();
  let acceso = null;
  let copiaComprobada;
  let ocupado = false;
  let tokenRechazado = false;
  let aplicando = false;
  let ultimoTurno = "";
  let intento = 0;
  let turnoVista;
  let ultimoSondeo = 0;

  function leerForm() {
    return { repo: repositorio, branch: $("sync-branch").value.trim().replace(/^refs\/heads\//, ""),
      token: $("sync-token").value.trim() };
  }

  function cargarConfig() {
    try {
      const datos = JSON.parse(localStorage.getItem(configuracionLocal));
      if (!datos) return null;
      validarConfiguracion(datos);
      return datos.repo === repositorio ? datos : null;
    } catch {
      return null;
    }
  }

  function listo() {
    const campos = leerForm();
    return acceso && config && !$("sync-clave").value && ["repo", "branch", "token"].every(campo => campos[campo] === config[campo]);
  }

  function mostrarEstado(elemento, texto, error = false) {
    elemento.hidden = !texto;
    if (elemento.textContent !== texto) elemento.textContent = texto;
    elemento.classList.toggle("error", error);
  }

  function estado(texto, error = false) {
    mostrarEstado(mensaje, texto, error);
  }

  function estadoDeCopia(texto, error = false) {
    estado(texto, error);
    mostrarEstado(mensajeInicio, texto, error);
  }

  function trabajandoConReportes() {
    return restaurandoReportes || consultandoCorte || fuentesOcupadas.size > 0 || guardandoRevision || guardandoMaestro || ejemplo;
  }

  function vistaActual() {
    return {
      fecha: $("cut-date").value, tipo: tipoSeleccionado() ?? null, decimal: $("decimal").value,
      corte: corte ? { fecha: corte.fecha, tipo: corte.tipo } : null,
      encargados: corte ? [...responsables] : []
    };
  }

  async function recordarVista(asignacionEditada = false) {
    if (ejemplo || aplicando || restaurandoReportes) return;
    const vista = vistaActual();
    await operarReporte(claveVista, "readwrite", (almacen, actual) => {
      if (JSON.stringify(actual) === JSON.stringify(vista)) return;
      almacen.put(vista, claveVista);
      const revision = crypto.randomUUID();
      almacen.put(revision, claveRevisionVista);
      if (asignacionEditada && JSON.stringify(actual?.encargados) !== JSON.stringify(vista.encargados)) {
        almacen.put(revision, claveRevision);
      }
    }, { marcarCambios: false });
  }

  function identificador(datos) {
    return "sync:destino:cifrado:" + llave([datos.repo]) + ":" + datos.branch;
  }

  const clavePendiente = datos => identificador(datos) + ":pendiente";

  function datosDiarios(mapa, fecha) {
    const historial = mapa.get("cortes:" + fecha) ?? {};
    const archivos = tiposFuente.map((_, i) => mapa.get(i));
    const firma = JSON.stringify(firmaArchivosCorte(archivos));
    const turnos = ["mediodia", "cierre"];
    const ajustes = Object.fromEntries([...turnos, "ambos"].flatMap(tipo => {
      const acciones = ajustesManualesDelCorte(historial, tipo);
      return acciones.length ? [[tipo, acciones]] : [];
    }));
    const cortes = turnos.flatMap(tipo => {
      const guardado = historial[tipo];
      if (!guardado) return [];
      const originales = guardado.archivos ?? firmaArchivosCorte(tiposFuente.map((_, i) => mapa.get(claveArchivoCorte(fecha, tipo, i))));
      if (!originales[0] || JSON.stringify(originales) !== firma) return [];
      return [{ tipo, id: guardado.id, mediodiaId: guardado.mediodiaId, decimal: guardado.decimal ?? $("decimal").value }];
    });
    const vista = mapa.get(claveVista) ?? vistaActual();
    const preferido = cortes.find(item => item.tipo === vista.corte?.tipo)?.tipo;
    const tipo = vista.corte?.tipo === "ambos" && cortes.length === 2 ? "ambos" : preferido ?? cortes.at(-1)?.tipo;
    const referencia = referenciaDelMediodia(fecha, historial);
    const registros = [...mapa].filter(([clave]) => esReporte(clave) || clave === claveMaestro);
    registros.push([claveVista, { fecha, tipo: vista.tipo, decimal: vista.decimal, corte: tipo ? { fecha, tipo } : null }]);
    return { registros, dia: { fecha, ajustes, cortes, mediodiaId: idDelMediodia(historial) },
      referencias: referencia ? [[claveMediodia(fecha), JSON.stringify(referencia)]] : [] };
  }

  async function leerDatos(datos) {
    const db = await abrirBaseReportes();
    const fecha = fechaISO($("cut-date").value);
    return new Promise((resolve, reject) => {
      const tx = db.transaction("archivos", "readonly");
      const almacen = tx.objectStore("archivos");
      const claves = [...tiposFuente.map((_, i) => i), claveMaestro, claveVista, claveRevision, claveRevisionVista,
        identificador(datos), clavePendiente(datos), "cortes:" + fecha,
        ...["mediodia", "cierre"].flatMap(tipo => tiposFuente.map((_, i) => claveArchivoCorte(fecha, tipo, i)))];
      const lecturas = claves.map(clave => [clave, almacen.get(clave)]);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        try {
          const mapa = new Map(lecturas.flatMap(([clave, lectura]) => lectura.result === undefined ? [] : [[clave, lectura.result]]));
          resolve({
            ...datosDiarios(mapa, fecha),
            revision: mapa.get(claveRevision) ?? null,
            revisionVista: mapa.get(claveRevisionVista) ?? null,
            remoto: mapa.get(identificador(datos)) ?? null,
            pendiente: mapa.get(clavePendiente(datos)) ?? null
          });
        } catch (error) {
          reject(error);
        }
      };
    });
  }

  async function escribirDatos(datos, copia, esperado, sha) {
    const reconstruidos = copia.dia ? await reconstruirCortes(copia) : null;
    const referencia = copia.dia && copia.referencias.length ? JSON.parse(copia.referencias[0][1]) : null;
    const db = await abrirBaseReportes();
    const revision = crypto.randomUUID();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("archivos", "readwrite");
      const almacen = tx.objectStore("archivos");
      const actual = almacen.get(claveRevision);
      const vista = almacen.get(claveRevisionVista);
      const fecha = copia.dia?.fecha;
      const historial = fecha ? almacen.get("cortes:" + fecha) : null;
      const claves = almacen.getAllKeys();
      let conflicto = false;
      claves.onsuccess = () => {
        if ((actual.result ?? null) !== esperado.revision || (vista.result ?? null) !== esperado.revisionVista) {
          conflicto = true;
          tx.abort();
          return;
        }
        for (const clave of claves.result) {
          if (esReporte(clave) || clave === claveMaestro || clave === claveVista) almacen.delete(clave);
        }
        for (const [clave, item] of copia.registros) almacen.put(item, clave);
        if (historial && (historial.result || referencia || Object.keys(reconstruidos).length || Object.keys(copia.dia.ajustes).length)) {
          const referenciaCompartida = referencia && !reconstruidos.mediodia ? { id: copia.dia.mediodiaId, datos: referencia } : undefined;
          const registro = { ...historial.result, ajustesManuales: copia.dia.ajustes, ambos: undefined, referenciaCompartida, ...reconstruidos };
          almacen.put(registro, "cortes:" + fecha);
          for (const tipo of Object.keys(reconstruidos)) {
            for (const [clave, archivo] of copia.registros.filter(([clave]) => esReporte(clave))) {
              almacen.put(archivo, claveArchivoCorte(fecha, tipo, clave));
            }
          }
        }
        almacen.put(revision, claveRevision);
        almacen.put(revision, claveRevisionVista);
        almacen.put({ sha, revision, revisionVista: revision }, identificador(datos));
        almacen.delete(clavePendiente(datos));
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(conflicto
        ? new Error("Hubo cambios locales mientras se descargaba la copia. Tus datos locales siguen disponibles.")
        : tx.error);
    });
    if (copia.dia) localStorage.removeItem(claveMediodia(copia.dia.fecha));
    for (const [clave, valor] of copia.referencias) localStorage.setItem(clave, valor);
  }

  async function reconstruirCortes(copia) {
    const { fecha, ajustes, cortes } = copia.dia;
    if (!cortes.length) return {};
    const registros = new Map(copia.registros);
    const archivos = await Promise.all(tiposFuente.map((fuente, index) => {
      const guardado = registros.get(index);
      return guardado ? abrirArchivo(index, guardado.archivo, guardado.id, guardado.configuracion, guardado.cargadoEn) : fuente;
    }));
    if (archivos.slice(0, 3).some(fuente => !fuente.libro) || archivos.some(fuente => fuente.libro && validarMapeo(fuente))) {
      throw new Error("Los archivos no permiten reconstruir el corte publicado.");
    }
    const referencia = JSON.parse(copia.referencias[0]?.[1] ?? "null");
    return Object.fromEntries(cortes.map(({ tipo, id, mediodiaId, decimal }) => {
      const { datos, referencia: calculada } = calcularCorteDeArchivos(archivos, fecha, tipo, decimal,
        tipo === "cierre" ? referencia : null, ajustes[tipo]);
      datos.idLocal = id;
      return [tipo, { id, datos, archivos: firmaArchivosCorte(archivos), decimal,
        ...(tipo === "mediodia" ? { referencia: referencia ?? calculada } : { mediodiaId }) }];
    }));
  }

  async function recuperarParaImportar(frase) {
    const datos = { repo: repositorio, branch: config?.branch ?? "main", token: "" };
    validarConfiguracion(datos);
    const previa = !frase && await operarReporte(claveDeAcceso(datos), "readonly", (_, valor) => valor, { legado: true });
    if (!frase && !previa) throw new Error("Escribe la frase original con la que protegiste la copia de GitHub.");

    const rama = await verificarRama(datos);
    const remota = await consultarCopia(datos, rama.commit.sha);
    if (!remota) throw new Error("GitHub no tiene una copia publicada en la rama «" + datos.branch + "».");
    const cabecera = leerCabecera(await descargarArchivo(datos, remota));
    const acceso = frase ? { sal: cabecera.sal, clave: await derivarClave(frase, cabecera.sal) } : previa;
    const copia = await desempaquetar(await descifrarCopia(datos, cabecera, acceso));
    const registros = new Map(copia.registros);
    const avisos = [];

    for (const [clave, referencia] of copia.referencias) {
      const destino = "cortes:" + clave.slice(-10);
      const jornada = registros.get(destino) ?? {};
      if (!jornada.mediodia && !jornada.referenciaCompartida) {
        registros.set(destino, { ...jornada, referenciaCompartida: { id: copia.dia?.mediodiaId, datos: JSON.parse(referencia) } });
      }
    }
    if (copia.dia) {
      const { fecha, ajustes } = copia.dia;
      const destino = "cortes:" + fecha;
      let reconstruidos = {};
      try {
        reconstruidos = await reconstruirCortes(copia);
      } catch (error) {
        avisos.push("No se pudieron reconstruir los cortes de la copia. " + error.message);
      }
      registros.set(destino, { ...registros.get(destino), ...reconstruidos, ajustesManuales: ajustes });
      for (const tipo of Object.keys(reconstruidos)) {
        for (const [indice, archivo] of copia.registros.filter(([clave]) => esReporte(clave))) {
          registros.set(claveArchivoCorte(fecha, tipo, indice), archivo);
        }
      }
    }
    return { registros, avisos };
  }

  async function aplicarVista(vista) {
    if (!vista) return;
    if (fechaISO(vista.fecha)) $("cut-date").value = vista.fecha;
    if ([",", "."].includes(vista.decimal)) $("decimal").value = vista.decimal;
    for (const control of document.querySelectorAll('input[name="cut-type"]')) control.checked = control.value === vista.tipo;
    if (fechaISO(vista.corte?.fecha) && ["mediodia", "cierre", "ambos"].includes(vista.corte.tipo)) {
      const historial = await historialCortes(vista.corte.fecha);
      const guardado = vista.corte.tipo === "ambos" ? consolidarCortes(vista.corte.fecha, historial) : historial[vista.corte.tipo]?.datos;
      if (guardado) {
        presentarCorte(guardado);
        if (Array.isArray(vista.encargados)) {
          for (const [linea, nombre] of vista.encargados) responsables.set(linea, nombre);
          renderPicking();
          renderCorte();
          renderFacturacion();
        }
      }
    }
    mostrarReferencia();
    renderArchivosCargados(fuentes);
    document.dispatchEvent(new Event("almacen:fecha-restaurada"));
  }

  async function empaquetar(local) {
    const registros = await Promise.all(local.registros.map(async ([clave, item]) => {
      if (!esArchivo(clave)) return [clave, item];
      const { archivo, ...resto } = item;
      return [clave, { ...resto, archivo: {
        nombre: archivo.name, tipo: archivo.type, modificado: archivo.lastModified,
        bytes: base64(new Uint8Array(await archivo.arrayBuffer()))
      } }];
    }));
    const texto = JSON.stringify({ version: 2, registros, referencias: local.referencias, dia: local.dia });
    const flujo = new Blob([texto]).stream().pipeThrough(new CompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(flujo).arrayBuffer());
    return bytes;
  }

  function decodificar(texto) {
    const binario = atob(texto.replace(/\s/g, ""));
    const bytes = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
    return bytes;
  }

  async function desempaquetar(bytes) {
    const flujo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const { version, registros, referencias, dia } = JSON.parse(await new Response(flujo).text());
    const claves = new Set();
    const validos = Array.isArray(registros) && registros.every(item => {
      if (!Array.isArray(item) || item.length !== 2 || !esDato(item[0]) || claves.has(item[0]) || !item[1]) return false;
      claves.add(item[0]);
      return !esArchivo(item[0]) || typeof item[1].archivo?.nombre === "string" && typeof item[1].archivo.bytes === "string";
    });
    if (![1, 2].includes(version) || !validos || !Array.isArray(referencias) || referencias.some(item => !Array.isArray(item) ||
      item.length !== 2 || !claveLegada.test(item[0]) || typeof item[1] !== "string")) {
      throw new Error("El archivo de GitHub no tiene el formato de copia esperado.");
    }
    if (version === 2 && (!fechaISO(dia?.fecha) || !dia.ajustes || !Array.isArray(dia.cortes) ||
      dia.cortes.some(item => !["mediodia", "cierre"].includes(item.tipo) || typeof item.id !== "string" || ![",", "."].includes(item.decimal)) ||
      registros.some(([clave]) => !esReporte(clave) && clave !== claveMaestro && clave !== claveVista) ||
      referencias.some(([clave]) => clave !== claveMediodia(dia.fecha)))) {
      throw new Error("La copia diaria de GitHub tiene datos incompletos.");
    }
    return { referencias, dia: version === 2 ? dia : null, registros: registros.map(([clave, item]) => {
      if (!esArchivo(clave)) return [clave, item];
      const { archivo, ...resto } = item;
      return [clave, { ...resto, archivo: new File([decodificar(archivo.bytes)], archivo.nombre,
        { type: archivo.tipo, lastModified: archivo.modificado }) }];
    }) };
  }

  function claveDeAcceso(datos) {
    return "sync:clave:cifrada:" + datos.repo.toLowerCase() + ":" + datos.branch;
  }

  function mismaSal(a, b) {
    return Boolean(a && b && a.length === b.length && a.every((byte, i) => byte === b[i]));
  }

  function leerCabecera(bytes) {
    const finSal = formato.length + 16;
    const finIv = finSal + 12;
    if (bytes.length <= finIv + 16 || !mismaSal(bytes.subarray(0, formato.length), formato)) {
      throw new Error("El archivo de GitHub no tiene el formato de copia cifrada esperado.");
    }
    return { sal: bytes.subarray(formato.length, finSal), iv: bytes.subarray(finSal, finIv),
      cifrado: bytes.subarray(finIv) };
  }

  function datosAutenticados(datos, sal) {
    return new TextEncoder().encode("ALMSYNC2|" + datos.repo.toLowerCase() + "|" + datos.branch + "|" + base64(sal));
  }

  async function derivarClave(frase, sal) {
    const encoder = new TextEncoder();
    const material = await crypto.subtle.importKey("raw", encoder.encode(frase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: 600000 }, material,
      { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  async function cifrarCopia(datos, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cifrado = new Uint8Array(await crypto.subtle.encrypt({
      name: "AES-GCM", iv, additionalData: datosAutenticados(datos, acceso.sal)
    }, acceso.clave, bytes));
    const archivo = new Uint8Array(formato.length + acceso.sal.length + iv.length + cifrado.length);
    archivo.set(formato, 0);
    archivo.set(acceso.sal, formato.length);
    archivo.set(iv, formato.length + acceso.sal.length);
    archivo.set(cifrado, formato.length + acceso.sal.length + iv.length);
    if (archivo.length > 100 * 1024 * 1024) throw new Error("La copia cifrada supera el límite de 100 MB por archivo de GitHub.");
    return archivo;
  }

  async function descifrarCopia(datos, cabecera, credencial) {
    if (mismaSal(cabecera.sal, credencial?.sal)) {
      try {
        return new Uint8Array(await crypto.subtle.decrypt({
          name: "AES-GCM", iv: cabecera.iv, additionalData: datosAutenticados(datos, cabecera.sal)
        }, credencial.clave, cabecera.cifrado));
      } catch {
        // Una clave distinta o una copia alterada fallan la autenticación.
      }
    }
    throw new Error("La clave no coincide con la copia cifrada. Usa la frase con la que publicaste esa copia.");
  }

  const esperaAgotada = error => error?.name === "TimeoutError" || error?.name === "AbortError";
  const falloDeRed = error => esperaAgotada(error) || error instanceof TypeError;
  const respuestaTemporal = respuesta => [500, 502, 503, 504].includes(respuesta.status);

  async function leerGitHub(datos, destino, accion, noExiste, { admitirAusencia = false, ...opciones } = {}) {
    for (let intento = 0; intento < 2; intento++) {
      try {
        const respuesta = await solicitarGitHub(datos, destino, opciones);
        if (admitirAusencia && respuesta.status === 404) return null;
        if (respuestaTemporal(respuesta) && intento === 0) continue;
        comprobarRespuesta(respuesta, accion, noExiste);
        return await respuesta.json();
      } catch (error) {
        if (!falloDeRed(error)) throw error;
        if (intento === 1) {
          const motivo = esperaAgotada(error) ? "Se agotó el tiempo de espera" : "No se pudo conectar con GitHub";
          throw new Error(motivo + " al " + accion + ". Tus cambios siguen guardados en este navegador.");
        }
      }
    }
  }

  function verificarRepositorio(datos) {
    return leerGitHub(datos, "", "consultar el repositorio", "No se encontró " + datos.repo + " o el token no tiene acceso.");
  }

  async function verificarCuenta(datos) {
    let cuenta;
    try {
      cuenta = await leerGitHub(datos, "", "validar el token de la cuenta", "GitHub no pudo identificar la cuenta.", { cuenta: true });
    } catch (error) {
      // Un token de instalación puede tener acceso al repositorio sin poder consultar una cuenta personal.
      if (error.codigoHTTP === 403) return null;
      if (error.codigoHTTP === 401) error.rechazoDeCuenta = true;
      throw error;
    }
    if (typeof cuenta?.login !== "string" || !cuenta.login) throw new Error("GitHub no devolvió la cuenta asociada al token.");
    if (datos.token === config?.token) tokenRechazado = false;
    return cuenta.login;
  }

  async function explicar401(error, datos, cuenta) {
    let rechazo = error;
    if (!cuenta && !error.rechazoDeCuenta) {
      estado("Verificando si GitHub acepta el token de la cuenta…");
      try {
        cuenta = await verificarCuenta(datos);
      } catch (comprobacion) {
        if (comprobacion.codigoHTTP !== 401) return error.message + " Usa Guardar y probar conexión para verificar el token. Tus cambios siguen en este navegador.";
        rechazo = comprobacion;
      }
    }
    if (cuenta) {
      return "GitHub reconoció la cuenta " + cuenta + ". " + error.message +
        " Revisa el acceso del token al repositorio y el permiso Contents de lectura y escritura. Tus cambios siguen en este navegador.";
    }
    if (!rechazo.rechazoDeCuenta) return error.message + " Revisa que el token tenga acceso al repositorio. Tus cambios siguen en este navegador.";
    if (datos.token === config?.token) tokenRechazado = true;
    return rechazo.message + " Revisa si el token venció o fue revocado. Guarda un token vigente en Administración. Tus cambios siguen en este navegador.";
  }

  async function verificarRama(datos, repo) {
    const sugerencia = repo?.default_branch ? " La rama predeterminada de GitHub es «" + repo.default_branch + "»." : "";
    const rama = await leerGitHub(datos, "/branches/" + encodeURIComponent(datos.branch), "consultar la rama",
      "No se pudo abrir la rama «" + datos.branch + "» de " + datos.repo + "." + sugerencia);
    const sha = rama.commit?.sha;
    if (!/^[a-f0-9]{40}$/i.test(sha ?? "")) throw new Error("GitHub no devolvió un commit para la rama seleccionada.");
    return rama;
  }

  async function consultarCopia(datos, commit) {
    const leerArchivo = nombre => leerGitHub(datos, "/contents/" + nombre + "?ref=" + encodeURIComponent(commit),
      "consultar la copia en GitHub", "No se encontró la copia.", { accept: "application/vnd.github.object+json", admitirAusencia: true });
    const archivo = await leerArchivo(indiceDiario);
    if (!archivo) {
      const anterior = await leerArchivo(ubicacion);
      if (anterior && (anterior.type !== "file" || !shaValido(anterior.sha))) throw new Error("La copia en GitHub no es un archivo válido.");
      return anterior;
    }
    const indice = JSON.parse(new TextDecoder().decode(decodificar(archivo.content)));
    if (archivo.type !== "file" || indice.version !== 3 || !shaValido(indice.sha) || !Number.isInteger(indice.tamano) ||
      indice.tamano <= 0 || indice.tamano > 100 * 1024 * 1024 || !Array.isArray(indice.partes) ||
      indice.partes.length !== Math.ceil(indice.tamano / tamanoParte) || !indice.partes.every(shaValido)) {
      throw new Error("El índice del día en GitHub no es válido.");
    }
    return { ...indice, commit };
  }

  async function porGrupos(lista, ejecutar) {
    const resultado = [];
    for (let i = 0; i < lista.length; i += 3) {
      resultado.push(...await Promise.all(lista.slice(i, i + 3).map((item, j) => ejecutar(item, i + j))));
    }
    return resultado;
  }

  async function descargarBlobGit(datos, sha) {
    const blob = await leerGitHub(datos, "/git/blobs/" + sha, "descargar los datos del día",
      "No se pudo recuperar el contenido de la copia.", { tiempo: 180000 });
    return decodificar(blob.content);
  }

  async function descargarParte(datos, remota, sha, i) {
    if (!datos.token) {
      const url = "https://raw.githubusercontent.com/" + datos.repo + "/" + remota.commit + "/" + rutaParte(i);
      try {
        const respuesta = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20000) });
        if (respuesta.ok) return new Uint8Array(await respuesta.arrayBuffer());
      } catch (error) {
        if (!falloDeRed(error)) throw error;
      }
    }
    return descargarBlobGit(datos, sha);
  }

  async function descargarArchivo(datos, remota) {
    if (!remota.partes) return remota.encoding === "base64" && remota.content ? decodificar(remota.content) : descargarBlobGit(datos, remota.sha);
    const bytes = new Uint8Array(remota.tamano);
    await porGrupos(remota.partes, async (sha, i) => {
      const parte = await descargarParte(datos, remota, sha, i);
      if (parte.length !== Math.min(tamanoParte, bytes.length - i * tamanoParte)) throw new Error("Falta una parte de la publicación del día.");
      bytes.set(parte, i * tamanoParte);
    });
    if (await shaBlobGit(bytes) !== remota.sha) throw new Error("La publicación del día no coincide con la copia de GitHub.");
    return bytes;
  }

  async function descargarCopia(datos, remota) {
    if (copiaComprobada?.sha === remota.sha && copiaComprobada.branch === datos.branch) {
      const copia = copiaComprobada.bytes;
      copiaComprobada = null;
      return desempaquetar(copia);
    }
    const cabecera = leerCabecera(await descargarArchivo(datos, remota));
    return desempaquetar(await descifrarCopia(datos, cabecera, acceso));
  }

  async function shaBlobGit(bytes) {
    // Git identifica el blob como SHA-1 de su encabezado y su contenido cifrado.
    const blob = new Blob(["blob " + bytes.length + "\0", bytes]);
    const hash = await crypto.subtle.digest("SHA-1", await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function marcarPublicada(datos, copia) {
    return operarReporte(clavePendiente(datos), "readwrite", (almacen, pendiente) => {
      if (pendiente?.sha !== copia.sha) return;
      almacen.put(copia, identificador(datos));
      almacen.delete(clavePendiente(datos));
    }, { marcarCambios: false });
  }

  async function comprobarSiLlego(datos, sha) {
    estado("Comprobando si GitHub recibió la copia cifrada…");
    try {
      const rama = await verificarRama(datos);
      const copia = await consultarCopia(datos, rama.commit.sha);
      if (copia?.sha === sha) return rama.commit.sha;
    } catch (error) {
      if (error.codigoHTTP === 401) throw error;
      // La próxima sincronización volverá a comparar el archivo antes de intentar subirlo.
    }
    throw new Error("GitHub tardó demasiado o no confirmó la subida. Tus cambios siguen guardados en este navegador. Vuelve a pulsar Publicar cambios para comprobarla.");
  }

  async function escribirGitHub(datos, destino, cuerpo, accion, method = "POST") {
    const respuesta = await solicitarGitHub(datos, destino, { method, tiempo: 90000, body: JSON.stringify(cuerpo) });
    if (respuestaTemporal(respuesta)) {
      const error = new Error("GitHub tardó demasiado al " + accion + ". Tus cambios siguen en este navegador.");
      error.transitorio = true;
      throw error;
    }
    comprobarRespuesta(respuesta, accion, "El token no permite " + accion + " en este repositorio.");
    return respuesta.json();
  }

  async function enviarCopia(datos, bytes, sha, rama, remota) {
    const inicio = rama.commit.sha;
    const commitBase = await leerGitHub(datos, "/git/commits/" + inicio, "consultar el commit de la rama", "No se encontró el commit de la rama.");
    if (!shaValido(commitBase.tree?.sha)) throw new Error("GitHub no devolvió el árbol de la rama.");
    const bloques = Array.from({ length: Math.ceil(bytes.length / tamanoParte) }, (_, i) => bytes.subarray(i * tamanoParte, (i + 1) * tamanoParte));
    estado("Publicando los archivos y ajustes del día en " + bloques.length + " bloques…");
    const partes = await porGrupos(bloques, async bloque => {
      const cuerpo = { encoding: "base64", content: base64(bloque) };
      const enviar = () => escribirGitHub(datos, "/git/blobs", cuerpo, "subir un bloque del día");
      let blob;
      try {
        blob = await enviar();
      } catch (error) {
        if (!error.transitorio && !falloDeRed(error)) throw error;
        // Git devuelve el mismo identificador si el bloque ya llegó en el primer intento.
        blob = await enviar();
      }
      if (!shaValido(blob.sha)) throw new Error("GitHub no confirmó uno de los bloques.");
      return blob.sha;
    });
    const tree = partes.map((sha, i) => ({ path: rutaParte(i), mode: "100644", type: "blob", sha }));
    for (let i = partes.length; i < (remota?.partes?.length ?? 0); i++) tree.push({ path: rutaParte(i), mode: "100644", type: "blob", sha: null });
    tree.push({ path: indiceDiario, mode: "100644", type: "blob", content: JSON.stringify({ version: 3, sha, tamano: bytes.length, partes }) });
    const arbol = await escribirGitHub(datos, "/git/trees", { base_tree: commitBase.tree.sha, tree }, "preparar la publicación del día");
    if (!shaValido(arbol.sha)) throw new Error("GitHub no confirmó el árbol de la publicación.");
    const commit = await escribirGitHub(datos, "/git/commits", { message: "Publica los archivos y ajustes del día", tree: arbol.sha, parents: [inicio] }, "crear el commit del día");
    if (!shaValido(commit.sha)) throw new Error("GitHub no confirmó el commit del día.");
    try {
      const ref = datos.branch.split("/").map(encodeURIComponent).join("/");
      await escribirGitHub(datos, "/git/refs/heads/" + ref, { sha: commit.sha, force: false }, "publicar en la rama seleccionada", "PATCH");
    } catch (error) {
      if (falloDeRed(error) || error instanceof SyntaxError || error.transitorio) return comprobarSiLlego(datos, sha);
      throw error;
    }
    return commit.sha;
  }

  async function publicarCopia(datos, local, rama, remota) {
    estado("Preparando el maestro, los archivos cargados y los ajustes del día…");
    const bytes = await cifrarCopia(datos, await empaquetar(local));
    const sha = await shaBlobGit(bytes);
    const pendiente = { sha, revision: local.revision, revisionVista: local.revisionVista };
    const clave = clavePendiente(datos);
    await operarReporte(clave, "readwrite", almacen => almacen.put(pendiente, clave), { marcarCambios: false });
    const commit = await enviarCopia(datos, bytes, sha, rama, remota);
    estado("Verificando la publicación del día en GitHub…");
    try {
      const publicada = await consultarCopia(datos, commit);
      if (publicada?.sha !== sha) throw new Error("La publicación aún no está disponible.");
    } catch (error) {
      if (error.codigoHTTP === 401) throw error;
      throw new Error("GitHub devolvió un commit, pero aún falta verificar la publicación. Vuelve a pulsar Publicar cambios para comprobarla.");
    }
    await marcarPublicada(datos, pendiente);
    return { sha, commit };
  }

  function tieneDatos(local) {
    return local.registros.some(([clave]) => clave !== claveVista) || Object.keys(local.dia.ajustes).length > 0;
  }

  async function sincronizar(modo) {
    if (ocupado || trabajandoConReportes()) {
      if (modo === "publicar" || modo === "traer") estado(ejemplo
        ? "Vuelve a tus archivos reales antes de sincronizar."
        : "Espera a que termine la operación con los reportes y vuelve a intentar.", true);
      return false;
    }
    if (!listo()) {
      if (modo === "inicio") mostrarEstado(mensajeInicio,
        "Configura la conexión y la clave en Administración para recuperar la copia de GitHub en este navegador.");
      if (modo === "publicar" || modo === "traer") estado("Guarda la conexión de GitHub y la clave de cifrado antes de sincronizar.", true);
      return false;
    }
    const datos = config;
    if (modo === "publicar" && !datos.token) {
      $("sync-conexion").open = true;
      estado("Guarda un token de GitHub con permiso de escritura para publicar.", true);
      return false;
    }
    ocupado = true;
    controles.forEach(control => { control.disabled = true; });
    if (modo === "inicio") mostrarEstado(mensajeInicio, "Buscando la copia de GitHub…");
    if (modo === "publicar" || modo === "auto" || modo === "traer") estado("Consultando la copia en GitHub…");
    try {
      if (modo === "publicar" || modo === "auto") await recordarVista();
      const local = await leerDatos(datos);
      const rama = await verificarRama(datos);
      const remota = await consultarCopia(datos, rama.commit.sha);
      const confirmada = remota && remota.sha === local.pendiente?.sha;
      if (confirmada) {
        await marcarPublicada(datos, local.pendiente);
        local.remoto = local.pendiente;
        estadoDeCopia("Copia cifrada publicada y verificada en " + datos.branch + " · commit " + rama.commit.sha.slice(0, 7) + ".");
      }
      const cambiosLocales = local.remoto ? local.revision !== local.remoto.revision : tieneDatos(local);
      const cambióRemota = remota && remota.sha !== local.remoto?.sha;
      if (cambióRemota || (modo === "traer" && remota)) {
        if (cambiosLocales && modo !== "traer") {
          estadoDeCopia("Hay una copia más reciente o sin vincular en GitHub y cambios locales pendientes. Revisa la copia con Traer copia de GitHub en Administración.", true);
          return false;
        }
        if (cambiosLocales && !await avisarModal("Recuperar los datos de GitHub",
          "Esta acción reemplaza la carga actual y los ajustes del día por los datos publicados. ¿Deseas continuar?", { confirmar: true })) return false;
        if (modo !== "leer") estado("Descargando la copia cifrada de GitHub…");
        const copia = await descargarCopia(datos, remota);
        if (trabajandoConReportes()) throw new Error("Termina la operación local antes de recuperar los datos de GitHub.");
        aplicando = true;
        await escribirDatos(datos, copia, local, remota.sha);
        invalidar();
        await restaurarReportes();
        await aplicarVista(copia.registros.find(([clave]) => clave === claveVista)?.[1]);
        estadoDeCopia("Se recuperaron los reportes, cortes y ajustes guardados en GitHub.");
      } else if (modo === "publicar" || modo === "auto") {
        const vistaEditada = modo === "publicar" && local.remoto && local.revisionVista !== (local.remoto.revisionVista ?? null);
        const migrar = modo === "publicar" && remota && !remota.partes && tieneDatos(local);
        if (cambiosLocales || vistaEditada || migrar || (!remota && tieneDatos(local))) {
          if (!local.dia.fecha) throw new Error("Selecciona la fecha en Carga de Datos para publicar la jornada.");
          const publicada = await publicarCopia(datos, local, rama, remota);
          estadoDeCopia("Copia cifrada publicada y verificada en " + datos.branch + " · commit " + publicada.commit.slice(0, 7) + ".");
        } else if (!confirmada) {
          estado(tieneDatos(local) ? "GitHub ya tiene los últimos cambios de este equipo." : "Carga los reportes antes de publicar la primera copia.");
        }
      } else if (modo === "traer") {
        estado("Aún no hay una copia en GitHub. Publica los datos desde el equipo que tiene los reportes.");
      } else if (modo === "inicio" && !confirmada) {
        let aviso = "Aún no hay una copia publicada en GitHub.";
        if (remota) aviso = cambiosLocales ? "Se conservaron tus cambios locales pendientes."
          : "Tus reportes y cortes ya coinciden con la copia de GitHub.";
        mostrarEstado(mensajeInicio, aviso);
      }
      return true;
    } catch (error) {
      const es401 = error.codigoHTTP === 401;
      const texto = es401 ? await explicar401(error, datos) : error.message || "Falló la sincronización con GitHub.";
      if (es401) estadoDeCopia(texto, true);
      else if (modo === "inicio") estadoDeCopia("No se pudo recuperar la copia de GitHub. " + texto, true);
      else estado(texto, true);
      return false;
    } finally {
      ocupado = false;
      aplicando = false;
      controles.forEach(control => { control.disabled = false; });
    }
  }

  if (soloImportar) return recuperarParaImportar;

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (ocupado) return;
    ocupado = true;
    controles.forEach(control => { control.disabled = true; });
    estado("Comprobando la conexión con GitHub…");
    const datos = leerForm();
    copiaComprobada = null;
    let cuenta;
    try {
      validarConfiguracion(datos);
      if (datos.token) cuenta = await verificarCuenta(datos);
      const repo = await verificarRepositorio(datos);
      const rama = await verificarRama(datos, repo);
      const remota = await consultarCopia(datos, rama.commit.sha);
      const frase = $("sync-clave").value;
      const claveId = claveDeAcceso(datos);
      const previa = await operarReporte(claveId, "readonly", (_, valor) => valor ?? null);
      const cabecera = remota ? leerCabecera(await descargarArchivo(datos, remota)) : null;
      let credencial = previa;
      if (frase) {
        if (frase.length < 16) throw new Error("Usa una frase de cifrado de al menos 16 caracteres.");
        const sal = cabecera?.sal ?? previa?.sal ?? crypto.getRandomValues(new Uint8Array(16));
        credencial = { sal, clave: await derivarClave(frase, sal) };
      }
      if (!credencial) throw new Error("Escribe una clave de cifrado. En el segundo equipo usa la misma clave del primero.");
      if (cabecera) copiaComprobada = { sha: remota.sha, branch: datos.branch, bytes: await descifrarCopia(datos, cabecera, credencial) };
      await operarReporte(claveId, "readwrite", almacen => almacen.put(credencial, claveId), { marcarCambios: false });
      localStorage.setItem(configuracionLocal, JSON.stringify(datos));
      config = datos;
      acceso = credencial;
      tokenRechazado = false;
      $("sync-branch").value = datos.branch;
      $("sync-clave").value = "";
      $("sync-clave").placeholder = "Clave guardada en este navegador";
      $("sync-conexion").open = false;
      ultimoTurno = "";
      const identidad = cuenta ? " con la cuenta " + cuenta : "";
      estadoDeCopia("Conexión y clave verificadas" + identidad + ". " +
        (datos.token ? "La sincronización automática está activa." : "Este navegador puede consultar los datos publicados."));
    } catch (error) {
      if (error.codigoHTTP === 401) estadoDeCopia(await explicar401(error, datos, cuenta), true);
      else estado(error.message, true);
      return;
    } finally {
      ocupado = false;
      controles.forEach(control => { control.disabled = false; });
    }
    await sincronizar("inicio");
    copiaComprobada = null;
  });
  $("sync-publish").addEventListener("click", () => sincronizar("publicar"));
  $("sync-pull").addEventListener("click", () => sincronizar("traer"));
  document.addEventListener("almacen:vista", () => recordarVista().catch(error => estado(error.message, true)));
  document.addEventListener("input", event => {
    if (!event.target.matches("[data-assign]")) return;
    clearTimeout(turnoVista);
    turnoVista = setTimeout(() => recordarVista(true).catch(error => estado(error.message, true)), 250);
  });
  document.addEventListener("change", event => {
    if (event.target.matches('#cut-date, #decimal, input[name="cut-type"], [data-assign]')) {
      recordarVista(event.target.matches("[data-assign]")).catch(error => estado(error.message, true));
    }
  });
  if (config) {
    for (const campo of ["branch", "token"]) $("sync-" + campo).value = config[campo];
  } else {
    try {
      const anterior = JSON.parse(localStorage.getItem("almacen.github.v1"));
      if (anterior?.repo?.toLowerCase() === repositorio.toLowerCase()) {
        $("sync-token").value = anterior.token ?? "";
        $("sync-branch").value = anterior.branch ?? "main";
      }
    } catch {
      // La configuración anterior es opcional.
    }
  }
  const apertura = cargaInicialReportes.then(async () => {
    try {
      if (config) {
        acceso = await operarReporte(claveDeAcceso(config), "readonly", (_, valor) => valor ?? null);
        if (acceso) $("sync-clave").placeholder = "Clave guardada en este navegador";
      }
      const vista = await operarReporte(claveVista, "readonly", (_, registro) => registro);
      aplicando = true;
      await aplicarVista(vista);
    } catch (error) {
      estado(error.message, true);
    } finally {
      aplicando = false;
    }
    $("sync-conexion").open = !acceso;
    await sincronizar("inicio");
  });
  window.addEventListener("focus", async () => {
    await apertura;
    if (!tokenRechazado) await sincronizar("leer");
  });
  setInterval(async () => {
    const turno = turnoSincronizacion(new Date());
    if (!listo() || ocupado || tokenRechazado) return;
    if (!config.token) return;
    if (!turno || turno === ultimoTurno) {
      if (!document.hidden && Date.now() - ultimoSondeo >= 60000) {
        ultimoSondeo = Date.now();
        await sincronizar("leer");
      }
      return;
    }
    if (Date.now() < intento) return;
    if (await sincronizar("auto")) ultimoTurno = turno;
    else intento = Date.now() + 30000;
  }, 15000);
}

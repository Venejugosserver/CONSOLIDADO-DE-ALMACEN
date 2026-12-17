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

function iniciarSincronizacion({ solicitarGitHub, comprobarRespuesta, base64, validarConfiguracion }) {
  const repositorio = "Venejugosserver/CONSOLIDADO-DE-ALMACEN";
  const ubicacion = "almacen-sync/copia-v2.bin";
  const ruta = "/contents/" + ubicacion;
  const configuracionLocal = "almacen.sync.cifrado.v2:" + new URL(".", location.href).pathname;
  const formato = new TextEncoder().encode("ALMSYNC2");
  const claveVista = "sync:preferencias";
  const claveRevision = "sync:revision";
  const claveRevisionVista = "sync:revision-vista";
  const claveHistorial = /^cortes:\d{4}-\d{2}-\d{2}$/;
  const claveArchivoGuardado = /^archivo-corte:\d{4}-\d{2}-\d{2}:(mediodia|cierre):[0-3]$/;
  const claveLegada = /^almacen\.mediodia\.v1:\d{4}-\d{2}-\d{2}$/;
  const esArchivo = clave => (Number.isInteger(clave) && clave >= 0 && clave < tiposFuente.length) ||
    (typeof clave === "string" && (claveArchivoGuardado.test(clave) || clave === claveMaestro));
  const esDato = clave => esArchivo(clave) || (typeof clave === "string" &&
    (claveHistorial.test(clave) || clave === claveVista || clave === claveEncargados));
  const form = $("sync-form");
  const mensaje = $("sync-message");
  const mensajeInicio = $("sync-inicio");
  const controles = ["sync-save", "sync-publish", "sync-pull"].map($);
  let config = cargarConfig();
  let acceso = null;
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

  async function leerDatos(datos) {
    const db = await abrirBaseReportes();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("archivos", "readonly");
      const almacen = tx.objectStore("archivos");
      const keys = almacen.getAllKeys();
      const values = almacen.getAll();
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        const mapa = new Map(keys.result.map((clave, i) => [clave, values.result[i]]));
        const referencias = Object.keys(localStorage).filter(clave => claveLegada.test(clave))
          .map(clave => [clave, localStorage.getItem(clave)]);
        resolve({
          registros: [...mapa].filter(([clave]) => esDato(clave)),
          revision: mapa.get(claveRevision) ?? null,
          revisionVista: mapa.get(claveRevisionVista) ?? null,
          remoto: mapa.get(identificador(datos)) ?? null,
          pendiente: mapa.get(clavePendiente(datos)) ?? null,
          referencias
        });
      };
    });
  }

  async function escribirDatos(datos, copia, esperado, sha) {
    const db = await abrirBaseReportes();
    const revision = crypto.randomUUID();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("archivos", "readwrite");
      const almacen = tx.objectStore("archivos");
      const actual = almacen.get(claveRevision);
      const vista = almacen.get(claveRevisionVista);
      const claves = almacen.getAllKeys();
      let conflicto = false;
      claves.onsuccess = () => {
        if ((actual.result ?? null) !== esperado.revision || (vista.result ?? null) !== esperado.revisionVista) {
          conflicto = true;
          tx.abort();
          return;
        }
        for (const clave of claves.result) {
          if (esDato(clave) || String(clave).startsWith("sync:destino:")) almacen.delete(clave);
        }
        for (const [clave, item] of copia.registros) almacen.put(item, clave);
        almacen.put(revision, claveRevision);
        almacen.put(revision, claveRevisionVista);
        almacen.put({ sha, revision, revisionVista: revision }, identificador(datos));
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(conflicto
        ? new Error("Hubo cambios locales mientras se descargaba la copia. Tus datos locales siguen disponibles.")
        : tx.error);
    });
    for (const clave of Object.keys(localStorage).filter(clave => claveLegada.test(clave))) localStorage.removeItem(clave);
    for (const [clave, valor] of copia.referencias) localStorage.setItem(clave, valor);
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
    const texto = JSON.stringify({ version: 1, registros, referencias: local.referencias });
    const flujo = new Blob([texto]).stream().pipeThrough(new CompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(flujo).arrayBuffer());
    return bytes;
  }

  function decodificar(texto) {
    const binario = atob(texto.replace(/\s/g, ""));
    return Uint8Array.from(binario, letra => letra.charCodeAt(0));
  }

  async function desempaquetar(bytes) {
    const flujo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const { version, registros, referencias } = JSON.parse(await new Response(flujo).text());
    const claves = new Set();
    const validos = Array.isArray(registros) && registros.every(item => {
      if (!Array.isArray(item) || item.length !== 2 || !esDato(item[0]) || claves.has(item[0]) || !item[1]) return false;
      claves.add(item[0]);
      return !esArchivo(item[0]) || typeof item[1].archivo?.nombre === "string" && typeof item[1].archivo.bytes === "string";
    });
    if (version !== 1 || !validos || !Array.isArray(referencias) || referencias.some(item => !Array.isArray(item) ||
      item.length !== 2 || !claveLegada.test(item[0]) || typeof item[1] !== "string")) {
      throw new Error("El archivo de GitHub no tiene el formato de copia esperado.");
    }
    return { referencias, registros: registros.map(([clave, item]) => {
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
    throw new Error("La clave no coincide con la copia cifrada. Escribe la misma clave del primer equipo y guarda la conexión.");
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
    const existente = await leerGitHub(datos, ruta + "?ref=" + encodeURIComponent(commit), "consultar la copia en GitHub",
      "No se encontró la copia.", { accept: "application/vnd.github.object+json", admitirAusencia: true });
    if (!existente) return null;
    if (existente.type !== "file" || !/^[a-f0-9]{40}$/i.test(existente.sha)) throw new Error("La copia en GitHub no es un archivo válido.");
    return existente;
  }

  function mostrarConexion(datos, rama, copia) {
    $("sync-destino").textContent = datos.repo;
    $("sync-rama").textContent = rama.name ?? datos.branch;
    $("sync-copia").textContent = copia ? "Cifrada · " + copia.sha.slice(0, 7) : "Aún no publicada";
    $("sync-link").hidden = !copia;
    if (copia) $("sync-link").href = "https://github.com/" + datos.repo + "/blob/" +
      (copia.commit ?? rama.commit.sha) + "/" + ubicacion;
  }

  async function descargarArchivo(datos, remota) {
    if (remota.encoding === "base64" && remota.content) return decodificar(remota.content);
    const blob = await leerGitHub(datos, "/git/blobs/" + remota.sha, "descargar la copia cifrada",
      "No se pudo recuperar el contenido de la copia.", { tiempo: 180000 });
    return decodificar(blob.content);
  }

  async function descargarCopia(datos, remota) {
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

  async function enviarCopia(datos, bytes, remota) {
    const megas = bytes.length / (1024 * 1024);
    const tiempo = Math.min(600000, 120000 + Math.ceil(megas) * 20000);
    estado("Subiendo la copia cifrada a GitHub (" + numero.format(Math.round(megas * 10) / 10) + " MB)…");
    const cuerpo = JSON.stringify({
      message: "Actualiza la copia cifrada de almacén",
      branch: datos.branch,
      content: base64(bytes),
      ...(remota ? { sha: remota.sha } : {})
    });
    try {
      const respuesta = await solicitarGitHub(datos, ruta, { method: "PUT", tiempo, body: cuerpo });
      if (respuestaTemporal(respuesta)) return null;
      comprobarRespuesta(respuesta, "publicar la copia", "El token no permite escribir en la rama seleccionada.");
      return await respuesta.json();
    } catch (error) {
      if (falloDeRed(error) || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async function publicarCopia(datos, local, remota) {
    estado("Preparando y cifrando los reportes y cortes…");
    const bytes = await cifrarCopia(datos, await empaquetar(local));
    const sha = await shaBlobGit(bytes);
    const pendiente = { sha, revision: local.revision, revisionVista: local.revisionVista };
    const clave = clavePendiente(datos);
    await operarReporte(clave, "readwrite", almacen => almacen.put(pendiente, clave), { marcarCambios: false });
    const resultado = await enviarCopia(datos, bytes, remota);
    let commit = resultado?.commit?.sha;
    if (resultado?.content?.sha === sha && /^[a-f0-9]{40}$/i.test(commit ?? "")) {
      estado("Verificando la copia guardada en GitHub…");
      try {
        const publicada = await consultarCopia(datos, commit);
        if (publicada?.sha !== sha) throw new Error("La copia aún no está disponible.");
      } catch (error) {
        if (error.codigoHTTP === 401) throw error;
        throw new Error("GitHub devolvió un commit, pero aún no pude verificar el archivo cifrado. Vuelve a pulsar Publicar cambios para comprobarlo.");
      }
    } else {
      commit = await comprobarSiLlego(datos, sha);
    }
    await marcarPublicada(datos, pendiente);
    return { sha, commit };
  }

  function tieneDatos(local) {
    return local.referencias.length > 0 || local.registros.some(([clave]) => clave !== claveVista);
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
    ocupado = true;
    controles.forEach(control => { control.disabled = true; });
    if (modo === "inicio") mostrarEstado(mensajeInicio, "Buscando la copia de GitHub…");
    if (modo === "publicar" || modo === "auto" || modo === "traer") estado("Consultando la copia en GitHub…");
    try {
      if (modo === "publicar" || modo === "auto") await recordarVista();
      const local = await leerDatos(datos);
      const rama = await verificarRama(datos);
      const remota = await consultarCopia(datos, rama.commit.sha);
      mostrarConexion(datos, rama, remota);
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
          "Esta acción reemplaza los archivos, cortes y ajustes locales por la copia de GitHub. ¿Deseas continuar?", { confirmar: true })) return false;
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
        if (cambiosLocales || vistaEditada || (!remota && tieneDatos(local))) {
          const publicada = await publicarCopia(datos, local, remota);
          mostrarConexion(datos, rama, publicada);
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

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (ocupado) return;
    ocupado = true;
    controles.forEach(control => { control.disabled = true; });
    estado("Comprobando la conexión con GitHub…");
    const datos = leerForm();
    let cuenta;
    try {
      validarConfiguracion(datos);
      cuenta = await verificarCuenta(datos);
      const repo = await verificarRepositorio(datos);
      const rama = await verificarRama(datos, repo);
      const remota = await consultarCopia(datos, rama.commit.sha);
      mostrarConexion(datos, rama, remota);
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
      if (cabecera) await descifrarCopia(datos, cabecera, credencial);
      await operarReporte(claveId, "readwrite", almacen => almacen.put(credencial, claveId), { marcarCambios: false });
      localStorage.setItem(configuracionLocal, JSON.stringify(datos));
      config = datos;
      acceso = credencial;
      tokenRechazado = false;
      $("sync-branch").value = datos.branch;
      $("sync-clave").value = "";
      $("sync-clave").placeholder = "Clave guardada en este navegador";
      ultimoTurno = "";
      const identidad = cuenta ? " con la cuenta " + cuenta : "";
      estadoDeCopia("Conexión y clave verificadas" + identidad + ". La sincronización automática está activa en este navegador.");
    } catch (error) {
      if (error.codigoHTTP === 401) estadoDeCopia(await explicar401(error, datos, cuenta), true);
      else estado(error.message, true);
      return;
    } finally {
      ocupado = false;
      controles.forEach(control => { control.disabled = false; });
    }
    await sincronizar("inicio");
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
    await sincronizar("inicio");
  });
  window.addEventListener("focus", async () => {
    await apertura;
    if (!tokenRechazado) await sincronizar("leer");
  });
  setInterval(async () => {
    const turno = turnoSincronizacion(new Date());
    if (!listo() || ocupado || tokenRechazado) return;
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

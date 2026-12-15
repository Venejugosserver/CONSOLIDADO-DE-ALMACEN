"use strict";

{
  const claveConfiguracion = "almacen.github.v1";
  const archivoPublicado = "datos/picking.json";
  const camposGitHub = ["repo", "branch", "folder", "token"];
  const form = $("github-form");
  const guardar = $("github-save");
  const publicar = $("github-publish");
  let configuracion = cargarConfiguracion();
  let ocupado = false;

  function leerFormulario() {
    return Object.fromEntries(camposGitHub.map(campo => [campo, $("github-" + campo).value.trim()]));
  }

  function validarConfiguracion({ repo, branch, folder, token }) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      throw new Error("Escribe el repositorio con el formato propietario/repositorio.");
    }
    if (!branch || /[\s\x00-\x1f~^:?*\[\\]/.test(branch) || branch.includes("..") || branch.includes("@{")) {
      throw new Error("Escribe un nombre de rama válido.");
    }
    if (folder && folder.split("/").some(parte => !parte || parte === "." || parte === "..")) {
      throw new Error("Escribe la carpeta como una ruta relativa, por ejemplo docs.");
    }
    if (!/^[!-~]+$/.test(token)) throw new Error("Ingresa un token de acceso sin espacios.");
  }

  function cargarConfiguracion() {
    try {
      const datos = JSON.parse(localStorage.getItem(claveConfiguracion));
      if (!datos || camposGitHub.some(campo => typeof datos[campo] !== "string")) return null;
      validarConfiguracion(datos);
      return datos;
    } catch {
      return null;
    }
  }

  function completarFormulario(datos) {
    for (const campo of camposGitHub) $("github-" + campo).value = datos[campo];
  }

  function avisar(texto, error = false) {
    const mensaje = $("github-message");
    mensaje.textContent = texto;
    mensaje.hidden = !texto;
    mensaje.classList.toggle("error", error);
  }

  function estadoPublicacion() {
    const formulario = leerFormulario();
    const cambiado = configuracion && camposGitHub.some(campo => formulario[campo] !== configuracion[campo]);
    const mensaje = !configuracion || cambiado
      ? "Completa los datos y pulsa Guardar y probar conexión antes de publicar."
      : !corte || ejemplo ? "En Nuevo corte, carga tus tres reportes y pulsa Procesar corte antes de publicar."
      : corte.incidencias.some(item => item.tipo === "Error") ? "Abre Validación e Incidencias para revisar los errores del corte antes de publicar."
      : !corte.resumen.length ? "El corte no tiene productos para picking. Revisa la fecha y los reportes en Nuevo corte."
      : "";
    guardar.disabled = ocupado;
    publicar.disabled = ocupado;
    $("github-state").textContent = mensaje;
    return mensaje;
  }

  function solicitarGitHub(datos, ruta = "", opciones = {}) {
    const repo = datos.repo.split("/").map(encodeURIComponent).join("/");
    return fetch("https://api.github.com/repos/" + repo + ruta, {
      ...opciones,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: "Bearer " + datos.token,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(opciones.body ? { "Content-Type": "application/json" } : {})
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000)
    });
  }

  function comprobarRespuesta(respuesta, accion, noExiste) {
    if (respuesta.ok) return;
    if (respuesta.status === 401) throw new Error("GitHub rechazó el token. Revisa si es correcto y si está vigente.");
    if (respuesta.status === 403) throw new Error("GitHub denegó el acceso al " + accion + ". Revisa el permiso Contents y el acceso del token al repositorio.");
    if (respuesta.status === 404) throw new Error(noExiste);
    if (respuesta.status === 409 || respuesta.status === 422) {
      throw new Error("GitHub rechazó el cambio. Revisa las reglas de la rama y vuelve a intentar si hubo una publicación simultánea.");
    }
    throw new Error("GitHub devolvió el error " + respuesta.status + " al " + accion + ".");
  }

  async function probarConexion(datos) {
    const repo = await solicitarGitHub(datos);
    comprobarRespuesta(repo, "consultar el repositorio", "GitHub no encontró el repositorio o el token no tiene acceso.");
    const informacion = await repo.json();
    const permisos = (repo.headers.get("X-OAuth-Scopes") ?? "").split(",").map(scope => scope.trim()).filter(Boolean);
    const permisoClasico = permisos.includes("repo") || (!informacion.private && permisos.includes("public_repo"));
    if (informacion.permissions?.push === false || (permisos.length && !permisoClasico)) {
      throw new Error("El acceso detectado es de solo lectura. Usa un token con permiso Contents: Read and write.");
    }
    const rama = await solicitarGitHub(datos, "/branches/" + encodeURIComponent(datos.branch));
    comprobarRespuesta(rama, "consultar la rama", "GitHub no encontró la rama especificada.");
    if (datos.folder) {
      const ruta = datos.folder.split("/").map(encodeURIComponent).join("/");
      const carpeta = await solicitarGitHub(datos, "/contents/" + ruta + "?ref=" + encodeURIComponent(datos.branch));
      comprobarRespuesta(carpeta, "consultar la carpeta", "La carpeta del sitio no existe en esta rama.");
      if (!Array.isArray(await carpeta.json())) throw new Error("La ruta del sitio debe apuntar a una carpeta.");
    }
  }

  function capturarPicking() {
    return {
      version: 1,
      fecha: corte.fecha,
      resumen: corte.resumen.map(item => Object.fromEntries(agregado.map(([campo]) => [campo, item[campo]]))),
      encargados: lineasDelCorte(corte.resumen).map(({ linea, key }) => [linea, limpio(responsables.get(key))])
    };
  }

  function base64(texto) {
    const bytes = new TextEncoder().encode(texto);
    let binario = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binario += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(binario);
  }

  async function subirPicking(datos, picking) {
    const ruta = [datos.folder, archivoPublicado].filter(Boolean).join("/").split("/").map(encodeURIComponent).join("/");
    const recurso = "/contents/" + ruta;
    const existente = await solicitarGitHub(datos, recurso + "?ref=" + encodeURIComponent(datos.branch));
    let sha;
    if (existente.status !== 404) {
      comprobarRespuesta(existente, "consultar el archivo de picking", "El archivo de picking no está disponible.");
      const archivo = await existente.json();
      if (archivo.type !== "file" || !archivo.sha) throw new Error("La ruta de publicación debe apuntar a un archivo.");
      sha = archivo.sha;
    }
    const respuesta = await solicitarGitHub(datos, recurso, {
      method: "PUT",
      body: JSON.stringify({
        message: "Actualiza el picking del " + picking.fecha,
        content: base64(JSON.stringify(picking, null, 2) + "\n"),
        branch: datos.branch,
        ...(sha ? { sha } : {})
      })
    });
    comprobarRespuesta(respuesta, "publicar el corte", "No hay acceso de escritura al repositorio o la rama ya no existe.");
  }

  async function cargarPickingPublicado() {
    if (!["https:", "http:"].includes(location.protocol)) return;
    try {
      const respuesta = await fetch(new URL("./" + archivoPublicado, location.href), { cache: "no-store" });
      if (!respuesta.ok) return;
      const datos = await respuesta.json();
      const productosValidos = Array.isArray(datos?.resumen) && datos.resumen.length && datos.resumen.every(item =>
        item && Number.isFinite(item.cantidad) && item.cantidad > 0 &&
        agregado.every(([campo]) => campo === "cantidad" || typeof item[campo] === "string"));
      const encargadosValidos = Array.isArray(datos?.encargados) && datos.encargados.every(par =>
        Array.isArray(par) && par.length === 2 && par.every(valor => typeof valor === "string"));
      if (datos?.version === 1 && fechaISO(datos.fecha) === datos.fecha && productosValidos && encargadosValidos) {
        pickingPublicado = datos;
        if (!corte) renderPicking();
      }
    } catch {
      // La carga local de los reportes sigue disponible si no se puede leer el corte publicado.
    }
  }

  async function ejecutarAccion(texto, accion) {
    ocupado = true;
    estadoPublicacion();
    avisar(texto);
    try {
      await accion();
    } catch (error) {
      const mensaje = error.name === "TimeoutError" || error instanceof TypeError
        ? "No se pudo conectar con GitHub. Revisa la conexión e inténtalo de nuevo."
        : error.message;
      avisar(mensaje, true);
    } finally {
      ocupado = false;
      estadoPublicacion();
    }
  }

  if (configuracion) {
    completarFormulario(configuracion);
    avisar("Configuración guardada en este navegador.");
  }
  form.addEventListener("input", () => {
    avisar("");
    estadoPublicacion();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (ocupado) return;
    const datos = leerFormulario();
    ejecutarAccion("Probando la conexión con GitHub…", async () => {
      validarConfiguracion(datos);
      await probarConexion(datos);
      try {
        localStorage.setItem(claveConfiguracion, JSON.stringify(datos));
      } catch {
        throw new Error("El navegador impide guardar la configuración. Habilita el almacenamiento para este sitio.");
      }
      configuracion = datos;
      completarFormulario(datos);
      avisar("Configuración guardada. Repositorio y rama verificados. El permiso de escritura se confirma al publicar.");
    });
  });
  publicar.addEventListener("click", () => {
    if (ocupado) return;
    const pendiente = estadoPublicacion();
    if (pendiente) {
      avisar(pendiente, true);
      return;
    }
    const picking = capturarPicking();
    ejecutarAccion("Publicando el corte en GitHub…", async () => {
      await subirPicking(configuracion, picking);
      avisar("Corte publicado en GitHub. Aparecerá en los demás equipos al abrir la página después del despliegue de GitHub Pages.");
    });
  });
  document.addEventListener("picking:actualizado", () => {
    if (!ocupado) avisar("");
    estadoPublicacion();
  });
  estadoPublicacion();
  cargarPickingPublicado();
}

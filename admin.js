"use strict";

{
  const archivoPublicado = "datos/picking.json";

  function validarConfiguracion({ repo, branch, token }) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      throw new Error("Escribe el repositorio con el formato propietario/repositorio.");
    }
    if (!branch || /[\s\x00-\x1f~^:?*\[\\]/.test(branch) || branch.includes("..") || branch.includes("@{")) {
      throw new Error("Escribe un nombre de rama válido.");
    }
    if (token && !/^[!-~]+$/.test(token)) throw new Error("Ingresa un token de acceso sin espacios.");
  }

  function solicitarGitHub(datos, ruta = "", { accept = "application/vnd.github+json", tiempo = 30000, cuenta = false, ...opciones } = {}) {
    const repo = datos.repo.split("/").map(encodeURIComponent).join("/");
    const destino = cuenta ? "/user" : "/repos/" + repo + ruta;
    return fetch("https://api.github.com" + destino, {
      ...opciones,
      headers: {
        Accept: accept,
        ...(datos.token ? { Authorization: "Bearer " + datos.token } : {}),
        "X-GitHub-Api-Version": "2022-11-28",
        ...(opciones.body ? { "Content-Type": "application/json" } : {})
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(tiempo)
    });
  }

  function comprobarRespuesta(respuesta, accion, noExiste) {
    if (respuesta.ok) return;
    if (respuesta.status === 401) {
      const error = new Error("GitHub devolvió HTTP 401 (autenticación rechazada) al " + accion + ".");
      error.codigoHTTP = 401;
      throw error;
    }
    if (respuesta.status === 403) {
      const error = new Error("GitHub denegó el acceso al " + accion + ". Revisa el permiso Contents y el acceso del token al repositorio.");
      error.codigoHTTP = 403;
      throw error;
    }
    if (respuesta.status === 404) throw new Error(noExiste);
    if (respuesta.status === 409 || respuesta.status === 422) {
      throw new Error("GitHub rechazó el cambio. Revisa las reglas de la rama y vuelve a intentar si hubo una publicación simultánea.");
    }
    throw new Error("GitHub devolvió el error " + respuesta.status + " al " + accion + ".");
  }

  function base64(bytes) {
    let binario = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binario += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(binario);
  }

  async function cargarPickingPublicado() {
    if (!["https:", "http:"].includes(location.protocol)) return;
    try {
      const respuesta = await fetch(new URL("./" + archivoPublicado, location.href), { cache: "no-store" });
      if (!respuesta.ok) return;
      const datos = await respuesta.json();
      const productosValidos = Array.isArray(datos?.resumen) && datos.resumen.length && datos.resumen.every(item =>
        item && Number.isFinite(item.cantidad) && item.cantidad > 0 &&
        columnasPicking.every(([campo]) => campo === "cantidad" || typeof item[campo] === "string"));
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

  if (nubeAlmacen.activa) {
    const recuperarGitHub = iniciarSincronizacion({ solicitarGitHub, comprobarRespuesta, base64, validarConfiguracion }, true);
    nubeAlmacen.iniciar(recuperarGitHub);
  }
  else {
    $("nota-sincronizacion").textContent = "Sincronización cifrada con GitHub";
    cargarPickingPublicado();
    iniciarSincronizacion({ solicitarGitHub, comprobarRespuesta, base64, validarConfiguracion });
  }
}

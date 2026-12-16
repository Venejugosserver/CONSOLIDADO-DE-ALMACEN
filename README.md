# CONSOLIDADO-DE-ALMACEN
CORTE DEL CONSOLIDADO DE VENTAS PARA EL PICKING DEL ALMACEN

## Operación

1. En **Carga de Datos**, carga `DINAMICA` del Módulo B, `ReporteGeneral` de Mobilvendor y `ReporteDeCombos`. Se admiten variantes del nombre con el mismo prefijo. La aplicación reconoce los encabezados de los tres formatos y detecta la fila de encabezados de combos. Usa **Configurar** si necesitas cambiar la hoja o el mapeo. El navegador guarda los archivos y su mapeo al cargarlos para recuperarlos al actualizar la página. Usa **Quitar** para retirar un archivo guardado.
2. Elige la fecha y el tipo de corte, **Mediodía** o **Cierre del día**, y pulsa **Publicar corte**. Para el cierre, usa el mismo navegador donde publicaste el mediodía de esa fecha. Vuelve a cargar los reportes del día. El cierre excluye las líneas que coinciden con la referencia de mediodía y conserva las nuevas. Si vuelves a publicar Mediodía, se actualiza esa referencia.
3. En **Picking por línea**, asigna todas las líneas y confirma **Guardar encargados**. La herramienta abre **Validación** con el detalle de facturas, el resumen por producto, los combos y los registros excluidos. El detalle permite localizar facturas, consultar sus líneas y excluirlas. Las líneas válidas excluidas manualmente o por el archivo de exclusiones pueden reincorporarse desde **Registros excluidos**.
4. **Excel del corte** contiene el picking por producto y la unión de las líneas incluidas de Diamondsoft y Mobilvendor. **Excel de combos** contiene los combos incluidos con cantidades positivas. La tarjeta Total de combos suma la columna de cantidades del archivo original. En el formato con descripción en I y cantidad en J se usa J; en el formato con código en I, descripción en J y cantidad en K se usa K. Las ventas con cantidades vacías, cero o negativas quedan excluidas de los reportes.
5. En **Validación**, selecciona un encargado guardado para imprimir su picking en formato Carta vertical. Junto a **Imprimir picking**, **Imprimir combos** imprime la descripción y cantidad total de cada combo tras guardar las asignaciones. **Reporte Facturación** lista una vez cada factura del detalle y la imprime con espacio para observaciones.

**Facturas a excluir** admite un cuarto archivo opcional con Fecha y Número de documento. Cada coincidencia de fecha y factura excluye todas sus líneas, incluso en el reporte de combos. **Ver ambos cortes** abre el consolidado de Mediodía y Cierre guardados para la fecha elegida en este navegador. Si se vuelve a publicar Mediodía, se debe actualizar el Cierre antes de consultar ambos juntos.

## Equivalencias de Mobilvendor

- `rif` proviene de `RucCliente`. Para `codalterno` se une ese valor con `DescZona` sin separador. Se retira el nombre del día al comienzo de la zona, con o sin espacio. Por ejemplo, `LunesD11` aporta `D11`.
- `total_peso_aux` divide `peso_aux` entre `total_emp_aux`. Las divisiones con denominador cero dejan el resultado en blanco.
- `precio_dolar_oferta` se calcula como `PrecioUnitario × (100 − Descuento, %) ÷ 100`.
- `semana` usa el calendario ISO. `ventas_bruta` toma solo cantidades positivas y `devolucion` solo cantidades negativas.

Para actualizar la aplicación, usa **Administración → Publicar aplicación**. Esta acción sube los archivos del sitio que tienes abierto a la rama configurada. Los reportes se procesan en el navegador con **Publicar corte**.

El sitio es estático y puede alojarse en GitHub Pages. Incluye SheetJS Community Edition 0.20.3 y su licencia en `vendor/LICENSE`.

## Sincronización entre dispositivos

En **Administración**, configura en cada navegador el mismo repositorio privado y rama. GitHub Pages debe estar desactivado en ese repositorio. Inicialízalo con un README y usa un token con **Contents: Read and write**. El repositorio de la aplicación puede seguir siendo público.

El recuadro de conexión indica el repositorio, la rama verificada y si existe una copia en esa rama. Cambiar la fecha de consulta mantiene disponibles las actualizaciones de otros equipos.

**Publicar cambios** guarda una copia de los archivos originales, sus mapeos, los cortes y las asignaciones. **Traer copia de GitHub** permite consultar la copia desde otro equipo. El token se guarda solo en el navegador que lo configuró.

Mientras la herramienta está abierta, se sincroniza cada cinco minutos de 11:50 a 13:00 y de 14:30 a 15:30 (hora de Venezuela). Si hay cambios incompatibles entre equipos, se conserva la copia local y se indica que existe otra en GitHub. Al traerla, se pide confirmación si hay cambios locales pendientes.

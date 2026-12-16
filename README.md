# CONSOLIDADO-DE-ALMACEN
CORTE DEL CONSOLIDADO DE VENTAS PARA EL PICKING DEL ALMACEN

## Operación

1. En **Carga de Datos**, carga `DINAMICA` del Módulo B, `ReporteGeneral` de Mobilvendor y `ReporteDeCombos`. Se admiten variantes del nombre con el mismo prefijo. La aplicación reconoce los encabezados de los tres formatos y detecta la fila de encabezados de combos. Usa **Configurar** si necesitas cambiar la hoja o el mapeo. El navegador guarda los archivos y su mapeo al cargarlos para recuperarlos al actualizar la página. Usa **Quitar** para retirar un archivo guardado.
2. Elige la fecha y el tipo de corte, **Mediodía** o **Cierre del día**, y pulsa **Publicar corte**. Para el cierre, usa el mismo navegador donde publicaste el mediodía de esa fecha. Vuelve a cargar los reportes del día. El cierre excluye las líneas que coinciden con la referencia de mediodía y conserva las nuevas. Si vuelves a publicar Mediodía, se actualiza esa referencia. El Módulo B usa `fecha`, Mobilvendor usa `FechaFactura` y ReporteDeCombos usa el día de `Fecha de creación`. Si las cantidades vienen como texto, selecciona su separador decimal.
3. **Excel del corte** contiene un resumen para picking y el detalle con las columnas de DINAMICA. Los campos de Mobilvendor sin equivalencia quedan vacíos. Las incidencias del corte se incluyen en una hoja adicional.
4. **Excel de combos** exporta las filas del día directamente desde ReporteDeCombos con sus columnas originales. En Mobilvendor, el prefijo `COMBO_` de `Comentario Detalle` identifica qué filas se omiten del corte principal.
5. Las devoluciones y cantidades cero se mantienen en el detalle. Para picking se suman cantidades positivas por código, unidad, empaque, unidad de negocio, línea y sublínea. Los productos sin línea se muestran como **Sin línea**. Asigna un encargado por línea e imprime sus cantidades.

**Facturas a excluir** admite un cuarto archivo opcional con Fecha y Número de documento. Cada coincidencia de fecha y factura excluye todas sus líneas, incluso en el reporte de combos. **Ver ambos cortes** abre el consolidado de Mediodía y Cierre guardados para la fecha elegida en este navegador. Si se vuelve a publicar Mediodía, se debe actualizar el Cierre antes de consultar ambos juntos.

## Equivalencias de Mobilvendor

- `rif` proviene de `RucCliente`. Para `codalterno` se une ese valor con `DescZona` sin separador. Se retira el nombre del día al comienzo de la zona, con o sin espacio. Por ejemplo, `LunesD11` aporta `D11`.
- `total_peso_aux` divide `peso_aux` entre `total_emp_aux`. Las divisiones con denominador cero dejan el resultado en blanco.
- `precio_dolar_oferta` se calcula como `PrecioUnitario × (100 − Descuento, %) ÷ 100`.
- `semana` usa el calendario ISO. `ventas_bruta` toma solo cantidades positivas y `devolucion` solo cantidades negativas.

Para actualizar la aplicación, usa **Administración → Publicar cambios**. Esta acción sube los archivos del sitio que tienes abierto a la rama configurada. Los reportes se procesan en el navegador con **Publicar corte**.

El sitio es estático y puede alojarse en GitHub Pages. Incluye SheetJS Community Edition 0.20.3 y su licencia en `vendor/LICENSE`.

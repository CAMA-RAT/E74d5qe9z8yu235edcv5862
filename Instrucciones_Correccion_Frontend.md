# Instrucciones de Corrección de Frontend (Para Antigravity)

**Contexto:**
Este documento contiene las instrucciones precisas para replicar las correcciones de interfaz (UI/UX) y de generación de PDF que se realizaron en el proyecto "Asisttup", aplicándolas ahora a este proyecto original.

Por favor, actúa como un desarrollador experto y aplica las siguientes correcciones paso a paso. **Nota importante:** Ignora cualquier cambio relacionado con paletas de colores oscuros (Dark Mode), mantén los colores originales del proyecto. Solo aplica correcciones funcionales, de espaciado y de responsividad.

## 1. Corrección de Tablas Responsivas (Listas de Cotizaciones y Reportes)
- **Problema:** En vista móvil, las tablas se desbordan horizontalmente.
- **Acción:** En los componentes de tabla (ej. `CotizacionesTable.tsx`), oculta las columnas secundarias (como "Partidas" y "Total") en pantallas pequeñas usando las clases de Tailwind `hidden md:table-cell`. Deja únicamente 4 columnas visibles en móvil: Folio, Fecha, Cliente y Acciones.
- **Buscador:** Asegúrate de que las tablas tengan una barra de búsqueda para filtrar registros.

## 2. Limpieza de Botones Redundantes
- **Problema:** Interfaz saturada con botones innecesarios o textos redundantes.
- **Acción:**
  - En las vistas de lista (`app/cotizaciones/list/page.tsx` y `reportes/list`), si existen botones duplicados como "Ir al Generador" junto a "Nueva Cotización", elimina uno de ellos y usa Flexbox para que no se desborden.
  - Elimina las muletillas de texto en los botones que digan "(Supabase)" o "(Nube)". Solo debe decir "Guardar" o "Subir".

## 3. Correcciones de PDF y Vista de Impresión (Márgenes y Colores)
- **Problema:** Al imprimir o generar el PDF, aparecen márgenes gruesos alrededor de la hoja y el texto se vuelve invisible si hereda colores claros.
- **Acción en `app/cotizaciones/page.tsx` y `edit/[id]/page.tsx`:** 
  - En los contenedores `<main>` y `<div>` principales, agrega las clases `print:p-0`, `print:m-0` y `print:bg-white` para eliminar cualquier margen o fondo durante la impresión.
- **Acción en `CotizacionPrintView.tsx` y `PrintView.tsx` (Reportes):**
  - Asegúrate de que los textos forzosamente se impriman en negro. Agrega explícitamente `text-black` y `print:text-black` a los elementos `<tbody>` o contenedores padre de la vista de impresión para evitar que hereden colores de pantalla.

## 4. Logo Responsivo
- **Problema:** El logo principal se desborda en la vista de celular.
- **Acción:** Asegúrate de que la etiqueta `<img>` del logo en la cabecera tenga un tamaño reducido en móvil usando clases como `h-7 md:h-12`, manteniendo su tamaño original intacto en la vista de impresión (`print:h-16`).

## 5. Tarjeta de Login Legible
- **Problema:** El formulario de Login es transparente y los textos no se leen bien.
- **Acción:** En `app/login/page.tsx`, asegúrate de que el `<div>` que envuelve el formulario tenga un fondo blanco sólido (`bg-white`), bordes redondeados, sombra y padding para que contraste y sea legible en cualquier dispositivo.

---
**Fin de las instrucciones.** 
Una vez que leas esto, procede a buscar los archivos mencionados y realiza los cambios uno por uno.

---
source: docs/developer/writing-documentation.md
sourceHash: a523a42bf6d94908efd52b50bc47c48788704ef7bcbe97667a75a52b9f34fe3a
language: es
summary: "Cómo escribir una página de documentación: Markdown publicado o página React, diagramas, capturas de pantalla, datos generados y traducciones."
---

# Escribir la documentación

La documentación forma parte del repositorio y el hub la publica desde allí. Cada página bajo `/docs` recibe a la derecha un índice de sus encabezados (en un teléfono, un desplegable arriba), y cada diagrama o captura de pantalla se abre a pantalla completa con zoom al hacer clic.

Elija el tipo de página según su lector. Un informe, una guía o un runbook que se lee de principio a fin es Markdown bajo `docs/`, que el hub publica; una página que muestra datos actuales, diagramas y enlaces al hub es una página React escrita a mano. Ambas reciben títulos numerados y el índice de la derecha sin más trabajo.

## Documentos publicados

1. Escriba el Markdown bajo `docs/` y enlace otros archivos por ruta relativa.
2. Añádalo a [DOCS en scripts/gen-docs-content.py](../../scripts/gen-docs-content.py) con una sección, un slug y un resumen de una línea. Las secciones son las del menú de la documentación: [Reglamento EEDS](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/ehds), [Operaciones](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/operations), [Seguridad y protección de datos](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/security), [Klarbefund](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund) y [Guía para desarrolladores](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer).
3. Ejecute `python3 scripts/gen-docs-content.py` y prepare [`ui/src/content/published-docs.json`](../../ui/src/content/published-docs.json); pre-commit ejecuta [su --check](../../.pre-commit-config.yaml), así que la copia nunca se aparta del original.

Ejemplo: [`docs/developer/api-integration-tests.md`](api-integration-tests.md) es la página [`/docs/developer/api-integration-tests`](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer/api-integration-tests). Un enlace a otro documento publicado se convierte en su ruta, cualquier otro enlace relativo en un enlace de GitHub; las imágenes incrustadas se copian y un bloque `mermaid` se dibuja, como en [el ciclo de vida del SDLC](../SDLC.md#2-el-ciclo-de-vida-de-un-vistazo).

## Páginas escritas a mano

Una página bajo `ui/src/app/docs/` es un componente React, como la guía para desarrolladores, [`developer/page.tsx`](../../ui/src/app/docs/developer/page.tsx). Sus textos pasan por [`useT()`](../../ui/src/lib/i18n/translate.tsx) y los diccionarios de [`ui/src/messages/`](../../ui/src/messages), uno por idioma; [`i18n-messages.test.ts`](../../ui/__tests__/unit/lib/i18n-messages.test.ts) falla con un texto sin entrada.

[`DocsToc`](../../ui/src/components/docs/DocsToc.tsx) numera cada h2 y h3 y la incluye en el índice de la derecha; un título dentro de un bloque `nav` o `data-toc-skip` queda fuera, y uno que muestra su propio número lo conserva.

## Diagramas en ArchiMate y UML

1. Escriba la fuente PlantUML en `docs/<area>/diagrams/` con la [biblioteca ArchiMate](https://github.com/plantuml-stdlib/Archimate-PlantUML) ([ArchiMate 3.2](https://pubs.opengroup.org/architecture/archimate32-doc/)) para la estructura, o como [diagrama de secuencia](https://plantuml.com/sequence-diagram) cuando importa el orden de los mensajes. Ejemplo: [`cicd-pipeline.puml`](../architecture/diagrams/cicd-pipeline.puml).
2. Renderícelo con [`scripts/render-plantuml.sh`](../../scripts/render-plantuml.sh) (requiere `brew install plantuml`) a [`img/cicd-pipeline.svg`](../architecture/img/cicd-pipeline.svg); traduzca sus etiquetas en [`cicd-pipeline.labels.json`](../architecture/diagrams/cicd-pipeline.labels.json) y ejecute `python3` [`scripts/render-plantuml-i18n.py`](../../scripts/render-plantuml-i18n.py) para las variantes alemana, francesa, neerlandesa y española.
3. Insértelo con [`DocFigure`](../../ui/src/components/docs/DocFigure.tsx) dentro de un [`DocFigureViewer`](../../ui/src/components/docs/DocFigureViewer.tsx), como hace [la página de arquitectura](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/architecture); un clic lo abre a pantalla completa con zoom.

Dos cosas que la biblioteca de ArchiMate rechaza: un sufijo de color `;line:` en una banda, y relaciones que apuntan hacia abajo entre capas, lo que invierte el orden de las bandas. Use las variantes `_Up`, `_Right` y `_Left` de cada relación.

## Capturas de pantalla

Las vistas previas de la guía de usuario se toman de la demo pública con [`capture-guide-screenshots.spec.ts`](../../ui/__tests__/e2e/capture-guide-screenshots.spec.ts) (`CAPTURE_GUIDE=1`, un WebP por página, `SCREENSHOT_LANG=de` para un idioma) y se muestran mediante [`LocalizedImage`](../../ui/src/components/docs/LocalizedImage.tsx); [`gen-localized-images.py`](../../scripts/gen-localized-images.py) enumera las variantes traducidas.

Las de Klarbefund salen de un simulador mediante [`apps/ios/Scripts/capture-screenshots.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/capture-screenshots.sh) con el conjunto de datos de desarrollo ficticio (`-MBDevData -MBShot <screen>`), a media resolución bajo [`docs/klarbefund/img/`](../klarbefund/img), como en [las guías de Klarbefund](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund). Nunca puede aparecer en ellas un informe, un valor ni una organización reales.

## Hechos y fechas

Las cifras de las páginas escritas a mano (rutas, servicios, hooks, versiones) proceden de [`ui/src/app/docs/docs-facts.json`](../../ui/src/app/docs/docs-facts.json), que escribe [`scripts/gen-docs-facts.py`](../../scripts/gen-docs-facts.py) a partir del repositorio; el mismo script mantiene la fecha de última actualización de cada página, y su comprobación hace fallar un commit cuya página cambió sin ella. Ejecute `python3 scripts/gen-docs-facts.py` después de editar una página de documentación.

## Página de inicio, fechas e índice

[`scripts/gen-docs-index.py`](../../scripts/gen-docs-index.py) mantiene la [página de inicio de `docs/`](../README.md) y escribe en cada documento cuándo cambió su texto por última vez, el documento anterior y el siguiente, y su índice. Dé a un documento nuevo su lugar y una línea en `SECTIONS`; sin ella, el commit falla. No edite las líneas entre los dos comentarios `docs-index`. Las decisiones aceptadas y los textos tal como se presentaron no reciben esas líneas.

## Traducciones

Cada página sigue el selector de idioma ([ADR-071](../ADRs/ADR-071-the-documentation-follows-the-language-picker.md)). La traducción de un documento publicado es `docs/i18n/<lang>/<path>`, sellada con el hash del archivo inglés por [`gen-docs-content.py --stamp`](../../scripts/gen-docs-content.py), por ejemplo [la numeración de artículos en alemán](../i18n/de/ehds-article-numbering.md); `--report-i18n` enumera lo que falta o está desactualizado. Los textos de una página están en los diccionarios, los de un diagrama en su `.labels.json`, la variante de una captura de pantalla en una carpeta `<lang>/` a su lado.

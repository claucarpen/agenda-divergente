---
status: implementada
depends_on: [004]
---

# 005 — Papeles y vencimientos

Llevar el control de los papeles que pide la obra social —del hijo, de cada terapia y de cada
profesional— con sus fechas de vencimiento, su estado de trámite y un único aviso diario a las
09:00 que agrupa todo lo que requiere atención para ambos adultos. Se guardan solo fechas, estados
y notas cortas: nunca PDFs, archivos ni datos clínicos.

**Tipo**: feature · **Flujo**: requirements-first (el Postgres embebido, Web Push y el reloj
`pg_cron` + `tomar_recordatorios` ya están probados en las specs 001 a 004; no requiere paso 0).

## Contexto

- PRD (brain, `orgs/personal/initiatives/agenda-divergente/scope.md` y `problem.md`): v1 =
  calendario de terapias + vencimientos de papeles. La documentación se presenta antes de empezar
  el tratamiento; si llega tarde, la obra social cubre recién desde la fecha de presentación.
- Reglas que aplican (`decisions.md`): `[datos]` (nunca diagnósticos, informes ni archivos),
  `[familia]` (mismos permisos para todos los adultos), `[avisos]` (Web Push vía reloj `pg_cron`,
  sin mail ni WhatsApp), `[diseño]` (Material 3, verde agua `#2f8f83`, Figtree, contraste AA),
  `[stack]` (Astro 7 SSR con formularios POST sin React, hora `America/Argentina/Buenos_Aires`).
- **Supuesto a validar con el uso**: los plazos de anticipación por tipo de papel (90/30/7 para
  CUD, 60/30/7 para autorización, 30/7 para el resto, más el día del vencimiento) se definen como
  supuesto inicial sin evidencia histórica de plazos perdidos. Deben vivir como datos por tipo de
  papel para ajustarlos sin tocar código ni migrar el esquema.

## Preguntas abiertas

> [!QUESTION] Lo que sigue abierto fuera de esta spec
> - ¿Alguna vez se pasó un plazo de renovación o presentación con OSDE y qué costó? (Abierta en
>   `orgs/personal/initiatives/agenda-divergente/open-questions.md`, cierra: Claudio. No bloquea
>   esta spec: los plazos de aviso quedan configurables por tipo de papel como supuesto a validar
>   con el uso.)

## Estado previo

Describe `main` en el commit `4970666`. Ver `ARCHITECTURE.md`: migraciones `001_familias.sql` a
`004_eventos_recordatorios_avatares.sql`; navegación inferior de 3 destinos (`Semana`, `Terapias`,
`Familia`); reloj `pg_cron` cada minuto contra `POST /api/recordatorios` → `tomar_recordatorios`
(única función del reloj para `anon`, idempotente vía `recordatorios_enviados`, textos puros en
`src/lib/textos-aviso.ts`). No existen `tipos_papel`, `papeles` ni la pantalla `/papeles`.

## Qué se construye

### Base de datos — `supabase/migrations/005_papeles.sql`

| Tabla | Columnas clave |
|---|---|
| `tipos_papel` | `id text primary key`, `nombre text not null`, `titular text not null` (`hijo` \| `terapia` \| `profesional` \| `cualquiera`), `ritmo text not null` (`unica_vez` \| `anual` \| `semestral` \| `variable`), `dias_aviso int[] not null` (días antes del vencimiento, incluye `0` para el día mismo; ordenados descendente), `orden int not null` |
| `papeles` | `id uuid primary key`, `familia_id uuid not null`, `tipo_id text not null references tipos_papel`, `nombre_otro text` (`null` salvo cuando `tipo_id = 'otro'`, obligatorio 1–50 caracteres en ese caso), `hijo_id uuid`, `terapia_id uuid`, `profesional_id uuid` (**exactamente uno** no nulo, coherente con `tipos_papel.titular`), `estado text not null` (`pendiente` \| `presentado` \| `aprobado`), `vence_en date` (nullable para papeles sin vencimiento, p. ej. título), `nota text` (nullable, 1–80 caracteres), `actualizado_por uuid`, `creado_en`, `actualizado_en` |

Ambas tablas con RLS habilitado y `revoke all` para `anon` y `authenticated` (sin políticas de
escritura directa). Ninguna columna de archivo, URL, `bytea`, diagnóstico ni documento.

**Semilla de `tipos_papel`** (supuesto inicial configurable por fila en `dias_aviso`):

| `id` | Nombre | Titular | Ritmo | `dias_aviso` |
|---|---|---|---|---|
| `cud` | CUD | `hijo` | `variable` | `{90, 30, 7, 0}` |
| `resumen_historia_clinica` | Resumen de historia clínica | `hijo` | `anual` | `{30, 7, 0}` |
| `autorizacion` | Autorización de obra social | `terapia` | `anual` | `{60, 30, 7, 0}` |
| `indicacion_medica` | Indicación médica | `terapia` | `anual` | `{30, 7, 0}` |
| `plan_tratamiento` | Plan de tratamiento | `terapia` | `anual` | `{30, 7, 0}` |
| `consentimiento` | Consentimiento informado | `terapia` | `anual` | `{30, 7, 0}` |
| `presupuesto` | Presupuesto | `terapia` | `anual` | `{30, 7, 0}` |
| `informe_evolutivo` | Informe evolutivo | `terapia` | `semestral` | `{30, 7, 0}` |
| `titulo` | Título habilitante | `profesional` | `unica_vez` | `{30, 7, 0}` |
| `inscripcion_superintendencia` | Inscripción en Superintendencia | `profesional` | `anual` | `{30, 7, 0}` |
| `habilitacion` | Habilitación | `profesional` | `anual` | `{30, 7, 0}` |
| `mala_praxis` | Póliza de mala praxis | `profesional` | `anual` | `{30, 7, 0}` |
| `matricula` | Matrícula profesional | `profesional` | `anual` | `{30, 7, 0}` |
| `otro` | Otro papel | `cualquiera` | `variable` | `{30, 7, 0}` |

`movimientos.tipo` suma: `agrego_papel`, `edito_papel`, `renovo_papel`, `aprobo_papel`, `quito_papel`.

**Estado de vencimiento (calculado en hora argentina `_hoy()`, nunca guardado a mano):**

- `sin_vencimiento`: `vence_en is null`.
- `vencido`: `vence_en < hoy`.
- `por_vencer`: `vence_en >= hoy` y `(vence_en - hoy) <= coalesce((select max(d) from unnest(tp.dias_aviso) d), 0)`.
- `vigente`: resto.

**Funciones (`security definer set search_path = ''`, solo `authenticated` salvo `tomar_recordatorios`):**

| Función | Qué hace |
|---|---|
| `tipos_papel()` | Devuelve el catálogo ordenado por `orden` (incluyendo `dias_aviso`). |
| `mis_papeles()` | Devuelve los papeles de la familia con su tipo, titular resuelto (nombre del hijo, tipo de terapia o nombre del profesional; si es terapia, incluye `terapia_estado`), `estado`, `vence_en`, `estado_vencimiento` y `dias_restantes`, ordenados por urgencia (`vencido` → `por_vencer` → `pendiente`/`presentado` sin fecha → `vigente` → `sin_vencimiento`, y dentro de cada grupo por `vence_en asc`). |
| `papel(id)` | Devuelve un papel de la propia familia; si no existe o es de otra familia → `ajeno`. |
| `agregar_papel(tipo_id, hijo_id, terapia_id, profesional_id, estado, vence_en, nombre_otro, nota)` | Valida familia, titular perteneciente a la familia y coherente con `tipo_id`, `estado` en `('pendiente','presentado','aprobado')`, `nombre_otro` obligatorio (1–50) solo si `tipo_id = 'otro'`, `nota` ≤ 80. Si `estado = 'aprobado'` y el tipo es `anual` o `semestral`, exige `vence_en` (`vence_en_requerida`); permite fechas pasadas para registrar papeles ya vencidos. Registra `agrego_papel`. |
| `editar_papel(id, estado, vence_en, nombre_otro, nota)` | Solo propia familia (`ajeno`). Permite corregir datos y mover `estado` entre `pendiente` y `presentado` (si el papel ya está `aprobado`, mantiene `aprobado`; nunca pasa de `pendiente`/`presentado` a `aprobado` por acá — para eso existe `aprobar_papel`). Si queda `aprobado` y el tipo es `anual` o `semestral`, exige `vence_en` (`vence_en_requerida`); permite fechas pasadas. Registra `edito_papel`. |
| `renovar_papel(id, estado)` | Inicia o actualiza renovación: exige `estado in ('pendiente', 'presentado')` (rechaza `'aprobado'` con `estado_invalido`). **Conserva intacta la `vence_en` vigente** para que sigan corriendo los avisos hasta la aprobación. Registra `renovo_papel`. |
| `aprobar_papel(id, nueva_vence_en)` | Marca el papel como `aprobado` y actualiza `vence_en`. `nueva_vence_en` es obligatoria solo si `tipos_papel.ritmo` es `anual` o `semestral`; en `variable` y `unica_vez` puede ser `null` (aprobado sin vencimiento). Si se informa `nueva_vence_en`, debe ser estrictamente posterior a `_hoy()` (`nueva_vence_en > _hoy()`). Registra `aprobo_papel`. |
| `quitar_papel(id)` | Borra el papel de la propia familia (`ajeno` si no pertenece). Registra `quito_papel`. |
| `tomar_recordatorios(secreto, ahora)` | (`create or replace`, sigue siendo la **única** función de reloj para `anon`). Además de los recordatorios de la 004 (`diez` y `manana`), a partir de las **09:00** hora de Buenos Aires agrega **un único recordatorio por familia** (`tipo = 'vencimientos'`, clave `'venc:' || familia_id || ':' || hoy` en `recordatorios_enviados`) cuando exista al menos un papel de esa familia con `vence_en is not null` y titular elegible (un hijo; una terapia `activa` —las `terminada` no avisan—; o un profesional que tenga **al menos una terapia `activa`** en esa familia) tal que `(vence_en - hoy) = any(tp.dias_aviso)` **o** esté vencido sin fecha nueva aprobada con múltiplo semanal (`vence_en < hoy` y `mod(hoy - vence_en, 7) = 0`, es decir, a los 7, 14, 21 días, etc.). Devuelve el listado `items` (`[{ papel, contexto, dias }]`, donde `dias = vence_en - hoy`, negativo si venció; **nunca** el nombre del hijo ni la `nota`) y las suscripciones de los adultos de la familia con `recordatorios = true`. |

La migración re-aplica `revoke execute on all functions` y los `grant execute` completos (001 a 005), manteniendo a `anon` solo con `invitacion_publica` y `tomar_recordatorios`.

### Avisos programados (`src/lib/textos-aviso.ts` y `src/lib/recordatorios.ts`)

- Sin avisos inmediatos al cargar, editar, renovar o aprobar papeles (evita ruido al cargar varios
  papeles juntos).
- Un solo aviso push diario a las 09:00 por familia, para todos los adultos con `recordatorios = true`.
- `avisoVencimientos(items)` (función pura en `src/lib/textos-aviso.ts`), URL siempre `/papeles`,
  **nunca** incluye el nombre del hijo ni la `nota`:
  - 1 ítem con `dias < 0` (`n = -dias`): título `"Papel vencido"`, cuerpo `"<papel> (<contexto>) venció hace <n> días"` (o `"<papel> venció hace <n> días"` si es del hijo).
  - 1 ítem con `dias = 0`: título `"Vence hoy"`, cuerpo `"<papel> (<contexto>) vence hoy"` (o `"<papel> vence hoy"` si es del hijo).
  - 1 ítem con `dias > 0`: título `"Papel por vencer"`, cuerpo `"<papel> (<contexto>) vence en <dias> días"` (sin contexto cuando el titular es un hijo, para no exponer su nombre).
  - 2 o más ítems: título `"Papeles por vencer"`, cuerpo agrupado ordenado por urgencia (`dias` ascendente, vencidos primero) con los primeros dos y contador si hay más (p. ej. `"3 papeles para revisar: Autorización (venció hace 7 días), CUD (en 30 días) y 1 más"`).
- `correrReloj` en `src/lib/recordatorios.ts` despacha `tipo: 'vencimientos'` usando `avisoVencimientos`.

### Aplicación

- **Navegación inferior (`src/components/Navegacion.astro`)**: suma cuarto destino `Papeles`
  (`/papeles`), en orden: `Semana`, `Terapias`, `Papeles`, `Familia`.
- **Lista de papeles (`/papeles`, `src/pages/papeles/index.astro` + `Papeles.astro`)**:
  - Ordenada por urgencia (vencidos arriba, luego por vencer, luego pendientes/presentados, luego vigentes y sin vencimiento).
  - Filtro por titular con links (`?titular=todos|hijo|terapia|profesional`, sin JS).
  - Cada tarjeta muestra: nombre del papel, titular, etiqueta de vencimiento (`Vencido`, `Por vencer · en N días`, `Vigente`, `Falta la fecha` si es `anual`/`semestral` en `pendiente`/`presentado` sin fecha, o `Sin vencimiento` en el resto), etiqueta de gestión (`Pendiente`, `Presentado`, `Aprobado`) y enlace para abrir el papel.
  - Botón principal `"+ Agregar papel"` → `/papel`.
- **Alta, edición, renovación y aprobación (`/papel`, `src/pages/papel.astro` + `FormPapel.astro`)**:
  - Página propia con formularios POST (mismo patrón que `/turno` y `/evento`, sin React).
  - Acepta precarga opcional por query (`?hijo=<uuid>`, `?terapia=<uuid>`, `?profesional=<uuid>`) o `?id=<uuid>` para ver/operar un papel existente (id inválido o de otra familia → 404).
  - En alta, `vence_en` pasa a ser obligatoria (sin `min`, admite fechas pasadas) cuando `estado = 'aprobado'` y el tipo es `anual` o `semestral`; en edición de un papel ya `aprobado` de ritmo `anual`/`semestral`, también exige fecha (sin `min`, admite fechas pasadas).
  - Tipo `"Otro papel"`: campo `nombre_otro` corto (máx. 50 caracteres) con texto de ayuda visible: **"No escribas diagnósticos ni datos clínicos"**.
  - Campo `nota` opcional (máx. 80 caracteres) con ayuda **"No pongas datos de salud"**.
  - En un papel existente:
    - Bloque **"Renovar"** (cuando está `aprobado`, o para pasar entre `pendiente` y `presentado`): elige `Pendiente` o `Presentado` (nunca `Aprobado`) y avisa explícitamente que la fecha de vencimiento vigente se mantiene hasta aprobar la renovación.
    - Bloque separado **"Marcar aprobado"**: pide la nueva fecha de vencimiento (obligatoria solo en ritmo `anual` y `semestral`; opcional en `variable` y `unica_vez`; si se carga, posterior a hoy) y marca `aprobado`.
    - Acción **"Quitar papel"** con casilla de confirmación (como "Terminar terapia").
- **Accesos desde Terapias**: en `/terapias/[id]` y en la sección de profesionales de `/terapias`,
  resumen de papeles asociados (si los hay) y enlace `"+ Agregar papel"` precargado con esa terapia
  o profesional.
- **Vista previa de diseño (`src/dev/vista-previa.astro`)**: suma `papeles-lista`, `papel-nuevo`
  (con el campo `"Otro"` y su aviso visible) y `papel-renovar`.
- **`README.md`**: agrega sección `## Migración 005` indicando correr `005_papeles.sql` y aclarando
  que el reloj `pg_cron` de la 004 ya cubre los vencimientos diarios sin crear otro trabajo.

## Criterios de aceptación y sus evals

Los deterministas se agregan a `evals/run.sh`. **Todos los de las specs 001 a 004 siguen y deben pasar.**

| # | Criterio | Eval |
|---|---|---|
| C1 | Compila y no rompe nada | `evals/run.sh` completo: 0 fallan |
| C2 | La migración tiene la forma pedida y respeta `[datos]` | `grep` sobre `supabase/migrations/005_papeles.sql`: tablas `tipos_papel` y `papeles` con RLS; las 8 funciones nuevas + `tomar_recordatorios` con `security definer set search_path = ''`; ninguna policy de escritura para `authenticated`; `tomar_recordatorios` sigue siendo la única función de reloj para `anon`; sin `drop table`; sobre los **nombres de columnas** de `create table` (excluyendo datos del catálogo `insert into` y comentarios SQL), ninguna columna prohibida (`bytea`, `_url`, `archivo`, `pdf`, `diagnost`, `informe`) |
| C3 | Reglas de negocio, renovación, alertas y seguridad en la base | `npm run test:db` (`tests/db/papeles.test.ts`) pasa con, como mínimo: papel de otra familia → `ajeno` · titular de otra familia → `ajeno` · titular incompatible con `tipo_id` → rechazo · `otro` sin `nombre_otro` o >50 → rechazo · `nota` >80 → rechazo · `agregar_papel` y `editar_papel`: `aprobado` + `anual`/`semestral` sin fecha → `vence_en_requerida`, con fecha pasada → permitido (`estado_vencimiento = 'vencido'`); `variable`/`unica_vez` sin fecha → permitido; `pendiente`/`presentado` + `anual` sin fecha → permitido · `renovar_papel` con `'aprobado'` → `estado_invalido` · `renovar_papel` a `'pendiente'` o `'presentado'` conserva `vence_en` intacta · `editar_papel` no salta de `'pendiente'`/`'presentado'` a `'aprobado'` · `aprobar_papel`: en ritmo `anual` y `semestral` exige fecha (`null` → rechazo); en `variable` y `unica_vez` permite `null` (aprobado sin vencimiento); si recibe fecha `<= hoy` (hoy o pasada) → rechazo; con fecha `> hoy` pasa a `'aprobado'` y actualiza `vence_en` · `tomar_recordatorios` a las 08:59 (AR) → sin vencimientos · a las 09:00 (AR) → 1 aviso agrupado por familia con CUD a 90/30/7/0 días, autorización a 60/30/7/0 y otro tipo a 30/7/0 · segunda llamada el mismo día → vacío · papel vencido sin aprobar con fecha nueva sigue disparando a los 7, 14 y 21 días (`dias = -7, -14, -21`) dentro del mismo aviso diario agrupado, y no a los 6 ni 8 días · papel en renovación (`pendiente`/`presentado`) sigue disparando avisos con su `vence_en` anterior (incluidos los semanales si venció) · una vez aprobado con fecha nueva lejana o sin vencimiento (`variable`/`unica_vez`) deja de disparar · modificar `dias_aviso` en `tipos_papel` (p. ej. `{45, 7, 0}`) cambia el día de disparo sin tocar código · papel de terapia `terminada` no dispara aviso · papel de profesional dispara aviso solo si tiene al menos una terapia `activa` en la familia (sin terapias o todas `terminada` → no avisa) · `anon` no lee `tipos_papel` ni `papeles` · ningún `item` de `tomar_recordatorios` contiene `hijos.nombre` ni `nota` · `movimientos` registra los 5 tipos nuevos |
| C4 | El aviso diario agrupa y protege datos sensibles | `npm test` (Vitest sobre `avisoVencimientos`, `correrReloj`, `faltaFecha` y `textoVencimiento`): 1 papel venciendo en N días, 1 papel venciendo hoy, 1 papel vencido (`dias = -7` y `-14` → `"venció hace N días"`, sin contexto cuando es del hijo y con nombre del profesional cuando corresponde a un profesional activo), 2 y 3+ papeles agrupados mezclando vencidos (`"venció hace N días"`) con próximos a vencer (vencidos primero, un solo push), URL `/papeles`, nunca nombre del hijo ni nota; `faltaFecha` / `textoVencimiento` devuelven `"Falta la fecha"` para `anual`/`semestral` + `pendiente`/`presentado` sin fecha y `"Sin vencimiento"` para `variable`/`unica_vez` sin fecha |
| C5 | Páginas protegidas y sin desborde en celular | Playwright (`tests/app/`): `/papeles` y `/papel` sin sesión redirigen a `/`; vistas previas `papeles-lista`, `papel-nuevo` y `papel-renovar` (con los 4 destinos en la barra inferior) sin scroll horizontal a 375 px |
| C6 | La vista previa no llega a producción | Sigue pasando `001·C6` |
| C7 | Sin secretos nuevos | Siguen pasando `001·C7`, `003·C7` y `004·C7` |
| C8 | Claro de usar, accesible y con aviso clínico en "Otro" | Rúbrica (abajo) sobre capturas en `docs/capturas/005/` a 375 y 1280 px, claro y oscuro a 375 px, de las 3 pantallas nuevas; contraste AA en `scripts/contraste.mjs` para todos los pares nuevos |
| C9 | El operador puede ponerla en marcha | `grep -q '^## Migración 005' README.md` en `evals/run.sh` |

### Rúbrica de C8 (pasa si cumple todo)

1. En `/papeles`, los papeles vencidos y por vencer se distinguen de un vistazo de los vigentes, y el estado de gestión (`Pendiente` / `Presentado` / `Aprobado`) se lee sin confundirse con el vencimiento.
2. En `/papel` con tipo `"Otro papel"`, el campo de nombre corto y el aviso `"No escribas diagnósticos ni datos clínicos"` están visibles antes del botón de guardar.
3. En `/papel` al renovar, queda claro que la aprobación es un paso aparte y que la fecha vigente no se pierde hasta aprobar.
4. La barra inferior con 4 destinos (`Semana`, `Terapias`, `Papeles`, `Familia`) entra cómoda a 375 px con área táctil ≥ 48 px; mismo lenguaje visual Material 3, contraste AA y español rioplatense.

## Decisiones

### Cerradas antes de delegar

- DECIDIDO por Claudio (2026-12-20): nueva pestaña `Papeles` en la barra inferior (4 destinos), ordenada por urgencia, más acceso desde terapias y profesionales; catálogo OSDE precargado + opción `"Otro papel"`.
- DECIDIDO por Claudio (2026-12-20): en `"Otro papel"`, nombre corto (máx. 50) y aviso visible en pantalla de no escribir diagnósticos ni datos clínicos.
- DECIDIDO por Claudio (2026-12-20): al renovar, el papel pasa a `pendiente` o `presentado`, nunca directo a `aprobado`; la aprobación se marca aparte. En `aprobar_papel`, la fecha nueva es obligatoria solo en ritmo `anual` y `semestral` (opcional en `variable` y `unica_vez`) y, si se carga, posterior a hoy. En `agregar_papel` y `editar_papel`, si queda `aprobado` en ritmo `anual` o `semestral`, `vence_en` también es obligatoria (pero se permiten fechas pasadas para registrar papeles ya vencidos); si un `anual`/`semestral` queda `pendiente` o `presentado` sin fecha, la UI muestra `"Falta la fecha"`. Mientras no esté aprobado con fecha nueva, sigue vigente la fecha anterior y continúan los avisos.
- DECIDIDO por Claudio (2026-12-20): anticipación por tipo de papel como supuesto a validar con el uso, configurable en datos sin rehacer nada — CUD `90, 30, 7`; autorización `60, 30, 7`; resto `30, 7`; más el día del vencimiento (`0`). Si vence sin aprobarse con fecha nueva, sigue avisando cada 7 días (7, 14, 21, …) con `"venció hace N días"`. Un solo aviso diario agrupado a las 09:00 (hora AR) para todos los adultos de la familia.
- DECIDIDO por Claudio (2026-12-20): los papeles de un profesional avisan solo si tiene al menos una terapia `activa` en la familia.
- DECIDIDO por Claudio (2026-12-20): sin aviso inmediato al cargar papeles.
- DECIDIDO por Claudio (2026-12-20): la pregunta abierta del PRD sobre plazos pasados en OSDE queda abierta en `open-questions.md`, sin cerrar ni inventar respuesta.

### Las decide quien implementa

- Diseño exacto de los chips/etiquetas de vencimiento vs gestión dentro de los tokens Material 3 (criterio: contraste AA verificado por `scripts/contraste.mjs` y lectura inequívoca en 375 px).
- Cómo ordenar los ítems dentro del cuerpo del aviso diario agrupado (criterio: primero los más urgentes —menor `dias`—, sin superar ~160 caracteres para que no se corte en la pantalla bloqueada).
- Nombres de claves de error nuevas en `src/lib/errores.ts` (criterio: mismo estilo snake_case corto que 001–004 y mensajes claros en español rioplatense).

### Condiciones de parada (el agente para y pregunta)

- Algo exige guardar un PDF, archivo, foto, diagnóstico o dato clínico (`decisions.md` `[datos]`).
- El aviso diario requiere crear una segunda función para `anon` o un segundo trabajo de `pg_cron` (debe salir por `tomar_recordatorios`).
- Un criterio contradice a otro, o aparece una regla de negocio no cubierta por las decisiones anteriores.

## Efectos que escapan del sistema

**Ninguno durante la implementación**: todo se prueba en el Postgres embebido y con stubs. Al
poner en marcha, con el OK del operador: correr `supabase/migrations/005_papeles.sql` en Supabase.
Como el trabajo de `pg_cron` de la 004 ya está activo, desde ese momento las familias con papeles
cargados empezarán a recibir el aviso diario real a las 09:00.

## Fuera de alcance, con condición de reactivación

| Fuera | Se reactiva si |
|---|---|
| Adjuntar PDFs o comprobantes | Se resuelve custodia segura de datos de salud en una spec propia (`[datos]`) |
| Editar `dias_aviso` desde una pantalla de configuración | Ajustar los plazos por SQL en `tipos_papel` resulta frecuente o entran otras familias (v3) |
| Aviso inmediato al cargar o renovar un papel | Un adulto reporta que el otro no se entera cuando un papel pasa a `presentado` |
| Integración con el portal de OSDE | Nunca en la v1–v2 (regla de producto: complementa, no reemplaza) |
| Ciclo mensual de facturas | Es la v2 |

## Evidencia de implementación (2026-12-20)

Rama `spec/005-papeles-y-vencimientos`. Decisiones registradas en `decisions.md` (2026-12-20):
`[ui]` etiquetas de vencimiento rellenas con acento lateral y etiquetas de trámite en contorno,
`[avisos]` aviso diario agrupado con los dos más urgentes y tope de 160 caracteres, `[ui]` fila
apilada debajo de 480 px para evitar recorte en campos `date`, y `[datos]` fecha obligatoria en
`agregar_papel`/`editar_papel` para papeles aprobados anuales/semestrales (permitiendo fechas
pasadas) con `"Falta la fecha"` cuando están pendientes o presentados sin fecha.

### `evals/run.sh`

Corrido con `CHROMIUM_PATH=/Users/claudio/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell ./evals/run.sh` (código de salida 0):

```
PASS 001·C0 Postgres embebido + shim de Supabase
PASS 001·C1 el proyecto compila
PASS 001·C2 migración: 7 tablas con RLS, 8 funciones security definer, sin datos prohibidos
PASS 001·C3 a 005·C3 reglas y seguridad en la base
     |       Tests  99 passed (99)
PASS 001·C4 a 005·C4 WhatsApp, fechas, avisos y recordatorios (Vitest)
     |       Tests  33 passed (33)
PASS 001·C5 a 005·C5 sin sesión, instalable y sin scroll horizontal (Playwright)
     |   19 passed (2.2s)
PASS 001·C6 la vista previa no llega a producción
PASS 001·C7 sin secretos
PASS 001·C8 (parte automática) contraste AA de todos los pares, claro y oscuro
PASS 001·C9 README con las secciones del operador
PASS 002·C2 migración: 5 tablas con RLS, 12 funciones security definer, sin datos prohibidos ni drops
PASS 002·C9 README con la sección Migración 002
PASS 003·C0 Web Push cifrado con VAPID hacia un servicio de push falso
PASS 003·C2 migración: 2 tablas con RLS, 9 funciones security definer, destinatarios sin email
PASS 003·C7 sin claves VAPID privadas en el repo ni en el navegador
PASS 003·C9 README con Avisos y Migración 003
PASS 004·C0 el reloj exige el secreto, no repite recordatorios y el endpoint responde 401 sin header
PASS 004·C2 migración: 3 tablas con RLS, 7 funciones security definer, solo tomar_recordatorios para anon, sin archivos
PASS 004·C7 el secreto del reloj no está en el repo y el SQL de pg_cron lo recibe como parámetro
PASS 004·C9 README con Migración 004 y Recordatorios
PASS 005·C2 migración: 2 tablas con RLS, 8 funciones nuevas + tomar_recordatorios, solo tomar_recordatorios para anon, sin columnas prohibidas
PASS 005·C9 README con la sección Migración 005

22 pasan, 0 fallan
```

### Contraste AA (`node scripts/contraste.mjs`)

Todos los pares nuevos de la spec 005 pasan ≥ 4,5:1 en claro y oscuro (mínimo `6.35:1` en claro:
`primary` sobre `surface`; mínimo `7.24:1` en oscuro: `on-secondary-container` sobre
`secondary-container`).

### C8 — rúbrica

Capturas en `docs/capturas/005/` (3 pantallas a 375 px claro/oscuro y 1280 px claro:
`papeles-lista`, `papel-nuevo`, `papel-renovar`), revisadas visualmente.

1. En `/papeles`, los vencidos (borde izquierdo rojo + etiqueta rellena `error`) y por vencer
   (borde + etiqueta `tertiary-container`) se distinguen de un vistazo de vigentes y sin
   vencimiento; el estado de trámite (`Trámite: Pendiente` / `Presentado` / `Aprobado`) se lee en
   pill separado sin confundirse con el vencimiento. ✓
2. En `/papel` con tipo `"Otro papel"`, el campo de nombre corto (`maxlength="50"`) y el aviso
   destacado `"No escribas diagnósticos ni datos clínicos."` aparecen antes del botón
   `Guardar papel`. En la primera revisión se detectó recorte de `dd/mm/yyyy` y truncado del
   `<select>` a 375 px; se corrigieron con `.fila-campos-resp` y quitando el paréntesis redundante,
   verificado en las nuevas capturas. ✓
3. En `/papel` al renovar, `"Renovar"` (solo `Pendiente` / `Presentado`, avisando que la fecha
   vigente se mantiene) y `"Marcar aprobado"` (con nueva fecha obligatoria solo en ritmo
   anual/semestral) son tarjetas separadas y explícitas. ✓
4. La barra inferior con 4 destinos (`Semana`, `Terapias`, `Papeles`, `Familia`) entra cómoda a
   375 px sin scroll horizontal, con área táctil de 56 px (≥ 48 px), lenguaje Material 3,
   contraste AA y español rioplatense. ✓

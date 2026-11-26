# early_builders_outreach_agent

Es el agente de escucha. Busca a diario en Stack Exchange (Stack Overflow, es.stackoverflow y Software Engineering), Hacker News, GitHub Discussions, Bluesky, foros Discourse (Cursor, OpenAI, Hugging Face) y DEV.to hilos donde alguien pregunta por algo que Think4Ever resuelve, redacta la respuesta y la deja en cola. Publica una persona. Sirve de insumo para las tasks de comunidades y de contenido.

- **Task del Hub:** #212, escucha de comunidades (ver `02-estrategia/plan-alcance-comunidades-developer-network.md` en la KB).
- **Alimenta:** #229 (comunidades) y #231 (contenido técnico), con el reporte semanal.
- **Regla de automatización (plan de alcance, 2026-11-05):** se automatiza encontrar, priorizar, redactar y medir. Publicar lo hace una persona desde su propia cuenta, con tope diario. No se usan cuentas falsas, votos ni datos comprados.

## Cómo funciona

```
SE · HN · GitHub · Bluesky · Discourse · DEV  →  filtro previo (sin costo)  →  Claude: ¿es relevante? + borrador  →  revisión automática
                                                                                                   ↓
                         reporte semanal  ←  publicado (URL)  ←  persona publica  ←  aprobado  ←  cola
```

1. **Búsqueda diaria** (por defecto a las 6 a. m. de Bogotá, dentro del servicio) de las últimas 36 horas:
   - **Stack Exchange:** preguntas nuevas por etiqueta y por frase en cada sitio configurado, por la API pública 2.3. Omite las preguntas cerradas o bloqueadas. Solo lectura.
   - **Hacker News:** historias y comentarios, por la API pública de Algolia.
   - **GitHub Discussions:** búsqueda por GraphQL. Omite las discusiones ya respondidas o cerradas.
   - **Bluesky:** publicaciones recientes por consulta (`app.bsky.feed.searchPosts`). Con `BLUESKY_HANDLE` y `BLUESKY_APP_PASSWORD` busca con sesión; sin ellas intenta la API pública, que puede rechazar la búsqueda. La revisión automática bloquea borradores de más de 300 caracteres (límite de Bluesky).
   - **Foros Discourse:** temas nuevos y abiertos por consulta en cada foro configurado (`/search.json`, sin credenciales), con el primer mensaje completo. Omite los cerrados o archivados.
   - **DEV.to:** artículos recientes por etiqueta (API pública de Forem), con el cuerpo completo. La respuesta es un comentario al artículo.
2. **Filtro previo** por temas y señales de pregunta, en español y en inglés (`config/sources.json`). Decide qué pasa a Claude y controla el costo (`MAX_LLM_PER_RUN`).
3. **Claude (Opus 5.5)** decide si el hilo es relevante y le asigna puntaje, tema y persona (p01 a p13). Redacta la respuesta en el idioma del hilo, anota riesgos y propone una idea de contenido. Las instrucciones están en `lib/brief.js` y salen solo de la KB.
4. **Revisión automática** (`lib/lint.js`) con las reglas de la KB. Los errores bloquean la aprobación:
   - la marca se escribe "Think4Ever" y es una "plataforma de IA";
   - si se nombra la marca, la respuesta dice que quien publica trabaja ahí;
   - no lleva frases absolutas, "punta del iceberg" ni "1,000+ developers";
   - no compara con otras herramientas;
   - en la fase sin enlaces no lleva URL, y con enlaces el link lleva UTM;
   - no responde dónde quedan el código y los datos, porque la respuesta oficial de Dirección está pendiente.
5. **Cola** (interfaz web): en cola → editar → aprobar → la persona publica desde su cuenta → marca "publicado" con la URL.
   - Editar borra la aprobación.
   - Quien editó no aprueba (`REQUIRE_DISTINCT_APPROVER`), así que Copy aprueba lo que Research editó.
   - Hay un tope de publicaciones por persona y por día (`MAX_POSTS_PER_PERSON_PER_DAY`).
   - Cada acción queda registrada con persona y hora.
6. **Reporte** en Markdown (botón "Reporte 7 días" o `npm run report`): hilos por comunidad, tema y persona; preguntas más relevantes; ideas de contenido; lo publicado.

## Enlaces y UTM

- **Arranque sin enlaces** (`LINKS_ENABLED=0`): 2 a 3 semanas sin enlaces al inicio (decisión del 2026-10-16; aplica a todas las fuentes).
- **Con enlaces activos:** un solo enlace al destino `LINK_DESTINATION`, con `utm_source` igual al nombre de la fuente (`stackexchange`, `hn`, `github`, `bluesky`, `discourse` o `devto`), `utm_medium=community`, `utm_campaign=developer_network_co_202611` y `utm_content` igual a la comunidad (minúsculas y guion bajo: el sitio, el repo, el dominio del foro o la etiqueta de DEV).
- **Por confirmar:** `stackexchange`, `github`, `bluesky`, `discourse` y `devto` como `utm_source` en el Diccionario del plan de UTM. El plan de alcance solo lista `hn`.

## Puesta en marcha

Requiere Node 20 o superior y MySQL 8. Sigue el mismo patrón del tablero LATAM Growth (#286):

- El runtime inyecta `PORT`, `DATABASE_URL`/`DB_*` y `BASE_PATH`.
- `npm start` instala las dependencias (`prestart`) y crea las tablas al arrancar.
- Todas las URL son relativas, así que funciona detrás del proxy `/run/<id>/`.

```bash
npm install
npm test             # pruebas de la lógica (sin base ni Claude)
npm run scan:dry     # trae y filtra en vivo; no usa base ni Claude
npm run scan         # corrida completa manual (necesita base y ANTHROPIC_API_KEY)
npm run migrate      # crea las tablas a mano (el servicio también lo hace al arrancar)
npm start            # servicio: cola web + corrida diaria
```

En Windows, si PowerShell bloquea `npm` ("running scripts is disabled"), usa `npm.cmd run scan:dry`.

Las variables están en `.env.example`, con los mismos nombres que el tablero donde aplica. Las credenciales van en las variables del servicio, nunca en el repositorio. Para probar en tu máquina, cópialas a `.env`, que Git ignora.

| Variable | Para qué |
|---|---|
| `ANTHROPIC_API_KEY` | Clasificar y redactar. Solo se usa Anthropic: la dirección de la API va fija en el código (se ignora `ANTHROPIC_BASE_URL`) y `ANTHROPIC_MODEL` solo acepta modelos Claude |
| `STACKEXCHANGE_KEY` | Opcional. Clave de app de stackapps.com (registro inmediato, sin revisión): sube la cuota de 300 a 10.000 consultas al día |
| `GITHUB_TOKEN` | Token *fine-grained* con "Public repositories (read-only)" |
| `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` | Opcionales (recomendadas). Cuenta de Bluesky y una *contraseña de app* (Ajustes → Privacidad y seguridad → Contraseñas de app), nunca la contraseña de la cuenta. Solo se envían a `bsky.social` |

### Acceso

Inicio de sesión con Microsoft (Entra ID), igual que el tablero LATAM Growth (`latam_growth/lib/msauth.js`): solo cuentas del tenant de think4ever con correo `@think4ever.com`; las cuentas invitadas y de otras organizaciones se rechazan. Flujo de código con PKCE, sesión en MySQL (tabla `sessions`) y usuarios en la tabla `users` (para desactivar a alguien: `UPDATE users SET status='disabled' WHERE email=...`).

**Se activa solo** cuando el servicio tiene las cuatro variables. Mientras falte alguna, el servicio sigue **sin login** (fase de QA): cualquiera con el enlace entra, todo queda a nombre de `qa@think4ever.com` y la interfaz muestra "Sin login (QA)". Eso va en contra de la regla de T4E de que toda herramienta interna pide autenticación, así que no compartas el enlace fuera del equipo.

| Variable | Para qué |
|---|---|
| `AZURE_TENANT_ID` | ID del directorio (tenant) de think4ever en Entra |
| `AZURE_CLIENT_ID` | ID de la aplicación registrada en Entra |
| `AZURE_CLIENT_SECRET` | Secreto de cliente de esa aplicación (secreta; vence, hay que renovarla) |
| `AUTH_REDIRECT_URI` | URL pública completa de `.../auth/microsoft/callback` de **este** servicio. Debe estar registrada como URI de redirección (plataforma Web) en la app de Entra |
| `SESSION_SECRET` | Secreta. Cadena larga aleatoria; sin ella las sesiones terminan en cada reinicio |
| `ALLOWED_EMAIL_DOMAIN`, `SESSION_HOURS` | Opcionales [`think4ever.com`, 10 horas] |

- **App de Entra:** puede ser la misma del tablero LATAM Growth si se le agrega la URI de redirección de este servicio, o una app propia. Con la misma app, `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` y `AZURE_CLIENT_SECRET` son los del tablero; `AUTH_REDIRECT_URI` y `SESSION_SECRET` son propias de este servicio.
- Con login, la regla "quien edita no aprueba" se enciende por defecto (`REQUIRE_DISTINCT_APPROVER`, 1); sin login va apagada, porque hay un solo usuario.
- **Diagnóstico al arrancar:** el registro dice si el acceso es con Microsoft o sin login, y qué variables faltan, solo por nombre y nunca con su valor. Si a GitHub le falta el token, se omite y la corrida sigue con las demás fuentes.

## Configuración editable sin tocar código

`config/sources.json`:

- sitios de Stack Exchange con sus etiquetas y frases, consultas de HN, GitHub y Bluesky, repos específicos, foros Discourse (dominio y, si se quiere, consultas propias) y etiquetas de DEV.to. Quitar la sección de una fuente la apaga;
- comunidades donde no se menciona la marca (`no_self_promo`); ahí la respuesta es solo ayuda. Por defecto están todos los sitios de Stack Exchange y todos los foros Discourse, cuyas reglas no admiten respuestas promocionales;
- temas, pesos, señales de pregunta, exclusiones y puntaje mínimo del filtro.

## Interfaz

Usa el mismo sistema de diseño del tablero LATAM Growth (`latam_growth/public/css/app.css`): menú lateral, barra superior, tema claro y oscuro. Es JavaScript sin compilar, con un módulo por vista (`public/js/views/`) y un router por hash.

| Vista | Qué muestra |
|---|---|
| Resumen | Cuántos hilos hay en cada estado, tus publicaciones de hoy contra el tope, la última corrida y las reglas activas |
| En cola, Aprobados, Publicados | La lista a la izquierda y el detalle a la derecha: pregunta, extracto, riesgos, borrador, revisión automática, acciones y registro |
| Descartados, No relevantes, Errores | El archivo, con el motivo o el error de cada hilo |
| Corridas | Las últimas 10 búsquedas: leídos, los que pasan el filtro, nuevos, borradores y errores |
| Reporte | El reporte en Markdown de 7, 14, 30 o 90 días, para copiar o descargar |

- Los botones que el servidor rechazaría aparecen desactivados y dicen por qué. Por ejemplo, Aprobar se desactiva si la revisión automática tiene errores o si tú editaste el borrador. El servidor sigue aplicando las reglas.
- Antes de salir de un borrador con cambios sin guardar, la interfaz pide confirmación.

## Datos

- Se guarda la URL, el título y un extracto del hilo público. **No se guarda el autor** ni ningún dato personal. En Bluesky y DEV.to la URL pública del hilo incluye la cuenta (el DID en Bluesky, el usuario en DEV.to); no se guarda aparte.
- Lo que el filtro descarta no se guarda.
- Tablas: `threads` (hilos y borradores), `thread_events` (registro de acciones) y `scan_runs` (corridas).

## Pendientes

- **Fuentes:** confirmar con Research los sitios y etiquetas de Stack Exchange, las consultas de Bluesky, los foros Discourse y las etiquetas de DEV.to de `config/sources.json`.
- **Credenciales:** token de GitHub, clave opcional de Stack Exchange, cuenta y contraseña de app de Bluesky, clave de Anthropic, y las variables de Microsoft (`AZURE_*`, `AUTH_REDIRECT_URI`, `SESSION_SECRET`) en el servicio para activar el login.
- **Dirección:** respuesta oficial sobre dónde quedan el código y los datos del usuario.
- **Equipo web:** `stackexchange`, `github`, `bluesky`, `discourse` y `devto` como `utm_source` en el Diccionario.
- **Publicidad:** fecha en que se pasa a fase con enlaces (`LINKS_ENABLED=1`).

# BarberPro · Plataforma de reservas para barberías

Una sola plataforma para muchas barberías. Cada dueño **crea su barbería** en `/admin`, obtiene su página pública en
**`/<su-slug>`** (por ejemplo `/barrio-barber-club`) y la maneja desde su panel. Sus barberos entran a su propia app
(`/barbero` o el APK). Cristian, como super-admin, ve todas las barberías en `/super` y marca cada una como activa,
en prueba o suspendida. Cada barbería nueva tiene **3 días de prueba gratis**; después paga su plan con tarjeta en
**Mercado Pago** (suscripción con cobro automático) o por transferencia que Cristian marca en `/super`. El abono de cada
reserva sigue transfiriéndose directo al barbero o al local.

## Direcciones

| Dirección | Para quién | Qué hay |
| --- | --- | --- |
| `/` | Todos | Landing de BarberPro: "Crea tu barbería" e "Ingresar". |
| `/<slug>` | Clientes | La página de una barbería: servicios, equipo, reservas, club, galería, reseñas, asesor IA. Suspendida → "no disponible". Slug inexistente → 404. |
| `/<slug>/reservar` | Clientes | **App de reserva** (el enlace que se manda por WhatsApp): 1) elige tu barbero (foto grande, nombre vertical, selector 1‑2‑3…), 2) servicio (con foto al elegirlo), 3) día y hora (horas libres reales), 4) revisa y confirma (nombre + WhatsApp), luego "¡Listo, Nombre!" con el abono si corresponde. Todos los botones "Reservar" de `/<slug>` llevan aquí. Acepta `?barbero=<id>&servicio=<id>&fecha=AAAA-MM-DD&hora=HH:MM&nombre=…&tel=…` para dejar todo pre-elegido. Colores: naranja "Naranja Mafia" por defecto; si la barbería eligió otra paleta en Apariencia, usa su color. |
| `/admin` | Dueños | Ingresar, **crear barbería** (nombre, barbería, correo + código de 6 dígitos, contraseña), olvidé mi contraseña. Panel general de su barbería y aviso si está suspendida. `/admin?crear=1` abre el registro. |
| `/barbero` | Barberos | App del barbero (también dentro del APK). |
| `/app` | APK | Primera pantalla de la app Android: "Soy barbero" / "Soy dueño". |
| `/admin` › **Plan y pago** | Dueños | Estado del plan, días de prueba o próximo cobro, planes Mensual / Semestral / Anual con "Elegir y pagar" (Mercado Pago) y "Cancelar suscripción". |
| `/super` | Super-admin | Lista de barberías (dueño, barberos, reservas, última reserva), estado, plan, fin de prueba, pagado hasta, último pago y **MRR**; estado manual, extender prueba y "marcar pagado" (transferencias). |

### Fotos de barberos y servicios (reserva)
- **Equipo** (dueño): nombre, especialidad (el texto bajo el nombre) y foto de cada barbero; correo opcional (sin correo el barbero es solo un perfil: aparece y recibe reservas, pero nadie entra a la app como él). El barbero puede cambiar lo mismo desde su app.
- **Servicios y precios** (dueño): foto + texto corto que se ve en la reserva al elegir el servicio. Se guardan en `settings.club_config.servicePhotos` (`{ "<serviceId>": { url, caption } }`), porque el usuario de la base no puede agregar columnas.
- Para el look de la reserva conviene una foto vertical recortada (PNG/WebP sin fondo); con fondo también funciona (se difumina abajo).

## Qué ve cada uno

- **Dueño (`/admin`) = lo general de SU barbería:** datos del local y **abono general**, apariencia/paleta, textos, fotos y
  galería, servicios y precios, club, asesor IA, avisos, reseñas, horario del local, cierres del local y el **equipo**
  (agregar barberos con el correo con que crearán su cuenta, activo sí/no, **reiniciar su cuenta**). Resumen y
  estadísticas solo con cifras; los avisos al dueño no llevan datos del cliente.
- **Barbero (`/barbero` y APK) = lo suyo:**
  - **Agenda**: hoy / próximas / anteriores (90 días), búsqueda por cliente, servicio o teléfono y filtro por estado
    (confirmadas, asistió, no vino, canceladas, abono pendiente); llamar, WhatsApp con mensajes listos, comprobantes,
    abono recibido, asistencia, cancelar.
  - **Mis clientes**: todos los que reservaron con él (por teléfono): contacto, visitas, última y próxima visita,
    faltas ("no vino"), total, **notas privadas** y botón de WhatsApp. Orden por recientes, más visitas o más faltas.
  - **Horario** propio (o el del local) y días libres.
  - **Mi abono**: usar el del local, **su propio monto** o **no pedir abono**. La página de reservas usa el abono de
    cada barbero (con "cualquier barbero" muestra el mayor posible y la confirmación dice el real).
  - **Perfil** (nombre, especialidad, foto, datos para transferirle), cifras del mes y cambio de contraseña.
- **Cliente (`/<slug>`)**: reserva sin cuenta; abono por transferencia + pantallazo; club opcional con código por correo.

## Seguridad y aislamiento

- El `shop_id` **nunca** lo manda el navegador: las rutas públicas usan el slug (`?shop=` o `"shop"` en el cuerpo) y
  rechazan barberías suspendidas (403); el panel lo saca de la sesión del dueño; la app del barbero, de su sesión firmada.
- Dueños y barberos: contraseña scrypt (N=16384, r=8, p=1, sal propia), **5 intentos fallidos → bloqueo de 15 min**,
  recuperación con **código de 6 dígitos** por correo (10 min, 5 intentos, máx. 5 por hora), límites por IP.
- Barberos: solo pueden crear cuenta con el correo que el dueño agregó al equipo; un correo de barbero pertenece a
  **una sola barbería en toda la plataforma**. Cambiar la contraseña, que el dueño reinicie la cuenta, cambie el correo
  o desactive al barbero cierra todas sus sesiones.
- `scripts/isolation-test.mjs` crea 2 barberías de prueba por la API, comprueba que A no afecta a B, que el dueño A no
  puede leer ni escribir datos de B, que el barbero solo ve lo suyo y que una barbería suspendida no recibe reservas, y
  luego las borra:

  ```bash
  BASE_URL=http://localhost:3000 DATABASE_URL=... node scripts/isolation-test.mjs
  ```

## Qué incluye

- **Reservas online** con abono opcional por barbero, pantallazo del pago, bloqueos de horario y calendario.
- **Club de clientes**: los clientes se unen gratis con su correo (código de 6 dígitos, sin contraseña),
  ven su tarjeta digital con premios a las N visitas, su historial de cortes, guardan su estilo preferido
  y reservan "su estilo de siempre" en un clic. Al reservar con sesión iniciada, la visita se suma sola.
- **Avisos de reservas nuevas** en el panel (sonido, tarjeta, contador), notificaciones del sistema,
  Web Push opcional (con el panel cerrado) y WhatsApp automático opcional vía CallMeBot.
- **WhatsApp**: botón flotante en el sitio, botón para escribir al local después de reservar, y
  mensajes ya escritos para confirmar, recordar o reprogramar desde cada reserva.
- **Galería "Nuestros cortes"** administrable, reseñas moderadas, redes sociales.
- **App del barbero** (`/barbero`) y **app Android "BarberPro"**: agenda con filtros, Mis clientes, abono propio,
  horario, días libres y avisos de reservas nuevas.
- **Horario propio por barbero**: las horas disponibles respetan el horario de cada uno (o el del local si no tiene).
- **Asesor de cortes con IA**: el cliente se saca una selfie y recibe 3 cortes sugeridos para reservar en un toque.
  La foto no se guarda.
- **Sitio interactivo**: animaciones al hacer scroll, encabezado compacto, cifras animadas, "próxima hora libre",
  reserva con días y horas en botones, carrusel de reseñas, galería antes/después y barra de acciones en celulares.
- **Paletas listas** en Apariencia (Clásico dorado, Barber pole, Whisky & cuero, Verde inglés, Urbano negro & neón),
  todas revisadas para contraste AA.
- **SEO**: título, descripción e imagen para redes desde la configuración, datos estructurados
  (HairSalon) para Google, `sitemap.xml`, `robots.txt` e íconos.

## Suscripciones y pagos (Mercado Pago)

| Plan | Precio (CLP) | Cobro |
| --- | --- | --- |
| Mensual | $29.990 | cada mes |
| Semestral | $89.990 | cada 6 meses |
| Anual | $129.990 | cada 12 meses |

- **Prueba**: al crear la barbería, `trial_ends_at` = registro + 3 días (estado `trial`). La barbería de demostración
  (`/barrio-barber-club`) está exenta y siempre activa.
- **Pagar**: en `/admin` › Plan y pago el dueño elige un plan y escribe el correo de su cuenta de Mercado Pago. El servidor
  crea una **suscripción sin plan asociado** (`POST /preapproval`, `status: "pending"`, `auto_recurring` con
  `frequency` 1, 6 o 12 y `frequency_type: "months"`, `currency_id: "CLP"`, `back_url` = `/admin?pago=mp`) y lo manda al
  `init_point` de Mercado Pago, donde agrega su tarjeta. Mercado Pago cobra solo en cada período.
- **Cómo se entera la plataforma**: (1) al volver del pago, el panel consulta el estado cada 10 s por hasta 3 minutos
  (`GET /preapproval/{id}` y `GET /authorized_payments/search`); (2) el **webhook** `POST /api/mp/webhook` (solo llega en
  producción: los previews de Vercel piden login); (3) cada vez que el dueño abre el panel (si pasaron 10 min); (4) el
  **cron diario** `/api/billing/cron` (`vercel.json`, solo producción, requiere `CRON_SECRET`). Solo se confía en lo que
  responde la API de Mercado Pago con nuestro token: el webhook solo dice "algo cambió".
- **Estados** (`src/lib/billing-rules.ts`): `active` mientras `paid_until` esté en el futuro (cada cobro aprobado lo
  extiende 1/6/12 meses desde el fin de la prueba o del período pagado; mientras Mercado Pago reintenta una renovación
  se dan 3 días); `trial` hasta `trial_ends_at`; si no, `suspended` (página "no disponible", la API pública responde 403,
  y `/admin` muestra el aviso con el botón para pagar). La revisión corre en cada visita (máx. una vez por minuto por
  servidor), así que una prueba vencida se suspende sola sin esperar el cron.
- **Cancelar**: el dueño cancela desde `/admin` (`PUT /preapproval/{id}` `status: "cancelled"`); no hay más cobros y la
  barbería sigue activa hasta `paid_until`.
- **`/super`**: "Automático (según pagos)" o un estado **manual** que no cambia solo; extender prueba N días; marcar pagado
  (plan, monto, nota) para transferencias, que extiende `paid_until` y queda en `bp_payments`.

### Configurar Mercado Pago (Cristian)

1. Entrar a <https://www.mercadopago.cl/developers/panel/app> con la cuenta de Mercado Pago que recibirá el dinero y
   **crear una aplicación** (producto: Suscripciones / pagos online).
2. En la aplicación › **Credenciales de producción** copiar el **Access Token** (`APP_USR-…`). Para probar primero, usar
   las **credenciales de prueba** y **cuentas de prueba** (vendedor y comprador de prueba; con credenciales de prueba el
   pagador también debe ser un usuario de prueba) y las tarjetas de prueba de la documentación.
3. En Vercel › proyecto **barberpro-app** › Settings › Environment Variables agregar (solo servidor, nunca `NEXT_PUBLIC_`):
   - `MP_ACCESS_TOKEN` = el Access Token.
   - `MP_WEBHOOK_SECRET` = la clave secreta de Webhooks (paso 4), opcional pero recomendada.
   - `CRON_SECRET` = un texto largo al azar (para el cron diario).
   - `SITE_URL` (opcional) = el dominio público, para que `back_url` use ese dominio.
   Luego volver a desplegar.
4. En la aplicación › **Webhooks › Configurar notificaciones**: URL de producción
   `https://<dominio-de-producción>/api/mp/webhook` (hoy `https://barberpro-app-omega.vercel.app/api/mp/webhook`, cuando
   esta versión esté en producción), eventos **Planes y suscripciones** (`subscription_preapproval`,
   `subscription_authorized_payment`) y **Pagos** (`payment`). Guardar y copiar la **clave secreta** a `MP_WEBHOOK_SECRET`.
5. Sin `MP_ACCESS_TOKEN` el botón dice **"Pagos aún no configurados"** y todo lo demás funciona (transferencias en `/super`).

## Abonos con Mercado Pago de cada barbería

Distinto de la suscripción: aquí el dinero va a la **cuenta de Mercado Pago del dueño**, nunca a la de BarberPro, y
`MP_ACCESS_TOKEN` no se usa.

1. En `/admin` › **Mercado Pago** el dueño pega su **Access Token de producción** (y, si quiere, la Public Key), toca
   **Verificar** (BarberPro consulta `GET /users/me` con ese token y muestra el nombre de la cuenta; debe ser de Chile) y
   **Conectar**. El token se guarda cifrado (`bp_shop_mp`, AES-256-GCM con la barbería como dato asociado) y nunca vuelve
   al navegador: el panel muestra solo "Conectado como NICK", **Verificar conexión** y **Desconectar**. El dueño elige si
   el cliente paga **solo con Mercado Pago** o **Mercado Pago o transferencia + pantallazo**.
2. Al reservar con abono (> $0), la confirmación muestra **"Pagar $X con Mercado Pago"**: `POST /api/appointments/abono-mp`
   (con el token de la reserva que solo recibió ese navegador) crea una preferencia de Checkout Pro **con el token de esa
   barbería**: `external_reference` = id de la reserva, `back_urls` → `/<slug>?abono_mp=<id>`,
   `notification_url` → `/api/mp/abono-webhook?shop=<slug>`, `binary_mode`.
3. Al volver y con cada aviso, el pago se **lee de nuevo en Mercado Pago con el token de esa barbería** y solo cuenta si
   está aprobado, en CLP, por al menos el abono, cobrado por la cuenta conectada y con `external_reference` = una reserva
   de esa barbería. Entonces la reserva queda con el abono pagado (`bp_deposit_payments` + `deposit_paid`) y el barbero
   recibe un push "Abono pagado con Mercado Pago".
4. El barbero ve en su agenda **pagado con Mercado Pago / recibido / comprobante por revisar / pendiente**; el dueño ve
   el estado en Resumen y los últimos abonos en la pestaña Mercado Pago. Sin Mercado Pago conectado todo sigue con
   transferencia + pantallazo.

Pruebas: `node scripts/billing-unit-test.mjs` (reglas, precios, firma) y `scripts/billing-test.mjs` (integración con un
Mercado Pago simulado; instrucciones en el archivo).

## Variables de entorno

| Variable | Obligatoria | Para qué |
| --- | --- | --- |
| `DATABASE_URL` | Sí | PostgreSQL. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Recomendada | Correos de reservas y **todos los códigos** (registro de dueños y barberos, contraseña olvidada, club). Sin ellas nadie puede crear cuenta. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` o `TWILIO_MESSAGING_SERVICE_SID` | No | SMS a clientes sin correo. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:...`) | No | Notificaciones push con el panel cerrado. Genéralas con `npx web-push generate-vapid-keys`. |
| `SITE_URL` | No | Dominio propio para enlaces canónicos (si no, se usa el dominio de la visita). |
| `BARBER_SESSION_SECRET` | No | Clave para firmar las sesiones del portal de barberos. Si no está, se deriva de `DATABASE_URL` (cambiarla cierra todas las sesiones). |
| `MP_ACCESS_TOKEN` | Para cobrar | Access Token de Mercado Pago (solo servidor). Sin él: "Pagos aún no configurados". |
| `MP_WEBHOOK_SECRET` | No (recomendada) | Clave secreta de Webhooks de Mercado Pago: valida el header `x-signature` de `/api/mp/webhook`. |
| `CRON_SECRET` | No | Activa el cron diario `/api/billing/cron` (Vercel lo envía como `Authorization: Bearer`). |
| `BILLING_CHECK_MS` | No | Cada cuánto (ms) se revisan pruebas vencidas en cada servidor (por defecto 60000; 0 en las pruebas). |
| `MP_API_BASE` | No | Solo para pruebas: apunta a un Mercado Pago simulado. No usar en producción. |
| `FIREBASE_SERVICE_ACCOUNT` (o `FCM_SERVICE_ACCOUNT`) | No | JSON de la cuenta de servicio de Firebase (en una línea o en base64) para el **push nativo** de la app de barberos. Sin esto la app revisa sola (1 min abierta, ~15 min cerrada). |
| `SHOP_SECRETS_KEY` | Recomendada | Clave (≥ 32 caracteres al azar, `openssl rand -base64 32`) para cifrar el Access Token de Mercado Pago de cada barbería (AES-256-GCM). Si falta, se deriva de `DATABASE_URL`; los tokens guardados así siguen leyéndose después de agregarla. Si se cambia o se borra, cada dueño debe volver a pegar su token. |

El aviso por WhatsApp con CallMeBot se configura desde el panel (pestaña **Avisos**), no con variables.

## Desarrollo

```bash
npm ci
npm run dev          # http://localhost:3000
npm run typecheck && npm run lint && npm run build
```

Las tablas `bp_` se crean solas al primer arranque (ver `docs/DATABASE.md`).

## App Android "BarberPro" (`/mobile`)

App Capacitor 7 (`cl.barberpro.barberos`, nombre visible "BarberPro") para **dueños y barberos**. Abre `/app` del
servidor: "Soy barbero" lleva a `/barbero?app=1` (agenda, clientes, abono y **notificaciones** de reservas nuevas:
cada minuto con la app abierta, ~15 min en segundo plano) y "Soy dueño" al panel `/admin`. Los clientes usan solo la web.

- **Dirección del servidor**: `plugins.BarberPro.serverUrl` en `mobile/capacitor.config.json`
  (`https://barberpro-app-omega.vercel.app`, producción). Mientras producción no tenga esta versión, la app dice
  "BarberPro aún no disponible"; se puede cambiar la dirección en sus ajustes.
- **Descargar el APK**: GitHub → **Actions** → "Android · BarberPro Barberos (APK)" → última ejecución verde →
  **Artifacts** → `BarberPro-Barberos-APK`. Se genera con cada push a `pro-v2` o a mano (**Run workflow**). Es un APK de
  prueba (debug); para Google Play hace falta firmarlo.
- **Compilar localmente** (Node 22, Java 21, Android SDK): `cd mobile && npm ci && npm run android:add && npm run android:debug`.
- **Push nativo (Firebase Cloud Messaging)**: con Firebase configurado, cada reserva nueva (y cada abono pagado con
  Mercado Pago) llega como notificación arriba del teléfono aunque la app esté cerrada. Necesita: un proyecto Firebase
  con la app Android `cl.barberpro.barberos`, su `google-services.json` como secreto **`GOOGLE_SERVICES_JSON`** del
  repositorio (el workflow lo pone en el build; sin él el APK se compila igual, con push apagado) y la cuenta de
  servicio en **`FIREBASE_SERVICE_ACCOUNT`** en Vercel. Cada teléfono queda en `bp_barber_devices` (barbero + barbería).
  Con push activo la app deja de duplicar avisos locales; sin él siguen las revisiones de 1 min / ~15 min.
- **WhatsApp**: "Confirmar por WhatsApp" en la agenda abre `https://wa.me/56…` con el mensaje listo (local, servicio,
  fecha, hora, barbero y dirección); en la app lo abre el propio Android (`@capacitor/app-launcher`). La reserva queda
  marcada "Confirmación enviada por WhatsApp" (`bp_booking_confirmations`).
- **Para publicar el panel del dueño en el teléfono** sin APK también sirve instalar `/admin` como app desde el navegador.

## API

- Públicas (por barbería): `GET /api/availability?shop=<slug>&…`, `POST /api/appointments` (`shop`),
  `POST /api/appointments/receipt` (form `shop`), `GET|POST /api/club` (`?shop=` / `shop`), `POST /api/reviews` (`shop`).
- Dueños: `POST /api/admin` (`login`, `signupStart`, `signupFinish`, `resetStart`, `resetFinish`, `state`, … con `token`),
  `POST /api/admin/upload`.
- Barberos: `POST /api/barbero` (`signupStart/Finish`, `login`, `resetStart/Finish`, `state`, `saveDeposit`, `clients`,
  `saveClientNote`, …), `GET /api/barbero/poll?after=<id>` con `Authorization: Bearer <token>`.
- Dueños, pagos: `POST /api/admin` `billingCheckout` (`plan`, `payerEmail` → `url` de Mercado Pago), `billingRefresh`,
  `billingCancel`.
- Mercado Pago: `POST /api/mp/webhook` (firma `x-signature` si hay `MP_WEBHOOK_SECRET`), `GET /api/billing/cron` (cron).
- Super-admin: `POST /api/super` (`list`; `setPlan` con `shopId` y `status` = `active`/`trial`/`suspended` (manual) o
  `auto`; `extendTrial` con `days`; `markPaid` con `plan`, `amount` opcional y `note`).

## Asesor de cortes con IA

Sección "¿No sabes qué corte te queda?" en el sitio y acceso desde el área del club. El cliente se saca una selfie
(cámara frontal en el celular) o sube una foto; el navegador la achica a 1024 px (JPEG) y la envía directo al servicio
de análisis, junto con sus preferencias opcionales (largo, estilo, barba). Recibe la forma de su rostro, **3 cortes
sugeridos** (con el porqué y la mantención), un consejo de barba y uno de peinado. Cada corte tiene **Reservar este
corte**: abre la reserva con el servicio más parecido ya elegido y el nombre del corte como nota (la ven el dueño y el
barbero).

- **La foto no se guarda**: no pasa por el servidor del sitio ni por la base de datos.
- Se activa/desactiva y se cambia la dirección del servicio en el panel, pestaña **Club** (se guarda en
  `bp_shops.club_config.aiAdvisor = { enabled, endpoint }`). Por defecto está activo con
  `https://evucdrymkahnkfkjmvnh.supabase.co/functions/v1/corte-ia`.
- La nota del corte sugerido se guarda en la reserva (`bp_appointments.note`) y la ve el barbero en su app.

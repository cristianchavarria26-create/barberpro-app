# Base de datos (BarberPro multi-barbería)

Toda la plataforma vive en el esquema `public` con tablas que empiezan con **`bp_`**. Cada fila que pertenece a una
barbería lleva su **`shop_id`** (y se borra sola si se borra la barbería: `on delete cascade`).

Las tablas antiguas de un solo local (`settings`, `services`, `barbers`, `appointments`, `club_members`, …) **no se
tocan ni se leen** en esta versión: siguen sirviendo a producción hasta que se publique. El esquema
`barberpro_saas` pertenece a otra app (barberpro-platform) y tampoco se toca.

## Cómo se crean

`src/lib/schema-sync.ts` revisa al arrancar si existen todas las tablas `bp_`; si falta alguna, ejecuta las
sentencias de `src/db/bp-sql.ts` (todas `if not exists`: solo agregan). El usuario `barberpro_app` puede crear tablas
en `public`. Si un día no pudiera, el sitio deja el aviso "Schema sync skipped" en los registros y un administrador
puede ejecutar a mano el SQL de abajo.

La barbería de demostración se copió una sola vez desde las tablas antiguas con
`scripts/migrate-demo.ts` (barbería 1, `/barrio-barber-club`, dueño 1 = super-admin). Volver a ejecutarlo no hace nada.

## Tablas

| Tabla | Qué guarda | Aislamiento |
| --- | --- | --- |
| `bp_owners` | Dueños (correo único, contraseña scrypt, intentos fallidos/bloqueo, `is_super_admin`) | — |
| `bp_owner_sessions` | Sesiones del panel (hash del token, versión de contraseña) | por dueño |
| `bp_shops` | Una fila por barbería: `slug` (su dirección `/slug`), `plan_status` (`active`/`trial`/`suspended`), contacto, horario, abono general, textos, tema y `club_config` (club, galería, redes, avisos, push, asesor IA, dispositivos de la app) | un dueño = una barbería |
| `bp_services` | Servicios y precios | `shop_id` |
| `bp_barbers` | Equipo: nombre, foto, correo de acceso (**único en toda la plataforma**), horario propio (`schedule`, `null` = el del local) y **abono propio** (`deposit_amount`: `null` = el del local, `0` = sin abono) | `shop_id` |
| `bp_barber_accounts` | Contraseña de cada barbero (scrypt `s1$sal$hash`), versión, intentos y bloqueo | `shop_id` + barbero |
| `bp_appointments` | Reservas (copia nombre/precio del servicio, abono pedido, estado `confirmed`/`attended`/`no_show`/`cancelled`, comprobante, `note`) | `shop_id` |
| `bp_client_notes` | Notas privadas de un barbero sobre un cliente (cliente = últimos 9 dígitos del teléfono) | `shop_id` + barbero |
| `bp_club_members`, `bp_club_sessions` | Club de clientes (el mismo correo puede ser socio de dos barberías por separado) | `shop_id` |
| `bp_images` | Fotos subidas y comprobantes (`private = true`, nunca públicos) | `shop_id` |
| `bp_reviews` | Reseñas (pendiente/mostrada/oculta) | `shop_id` |
| `bp_blocks` | Cierres del local (`barber_id` null) y días libres de cada barbero | `shop_id` |
| `bp_subscriptions` | Cobro de cada barbería (una fila por barbería): `plan`, `manual_status` (estado fijado a mano / barbería exenta), `trial_ends_at`, `paid_until`, suscripción de Mercado Pago (`mp_preapproval_id`, `mp_status`, `mp_plan`, `payer_email`, `authorized_at`, `next_charge_at`, `cancelled_at`, `checked_at`) | `shop_id` (clave) |
| `bp_payments` | Pagos de la suscripción: cobros de Mercado Pago (aprobados o rechazados, `mp_ref` único = id del cobro) y transferencias marcadas en `/super` (`source = 'manual'`), con monto, plan y `period_until` | `shop_id` |
| `bp_shop_mp` | Mercado Pago **propio de cada barbería** para abonos: `token_enc` (Access Token cifrado AES-256-GCM, nunca sale del servidor), `public_key`, `mp_user_id`, `nickname`, `live`, `mode` (`mp` / `both`) | `shop_id` (clave, y dato asociado del cifrado) |
| `bp_deposit_payments` | Abonos pagados (o iniciados) con Mercado Pago: reserva, preferencia, `mp_payment_id` único, estado, monto | `shop_id` + reserva |
| `bp_barber_devices` | Teléfonos de cada barbero para push nativo (token FCM único) | `shop_id` + barbero |
| `bp_booking_confirmations` | Cuándo el barbero envió la confirmación por WhatsApp de una reserva | `shop_id` + reserva |
| `bp_login_codes` | Códigos de 6 dígitos (club, registro/recuperación de dueños y barberos); solo el hash, clave = propósito + barbería + hash del correo | `shop_id` |

`bp_shops.plan_status` sigue siendo el estado que leen todas las páginas; `src/lib/billing.ts` lo mantiene al día con
`bp_subscriptions` (las tablas existentes no se alteran: la base no permite `ALTER`, por eso el cobro vive en tablas
nuevas). Al primer arranque, cada barbería sin fila recibe una: la demo `barrio-barber-club` exenta (`manual_status`)
y las demás con prueba hasta registro + 3 días (al menos un día más desde ese momento).

**Regla de oro del código:** el `shop_id` nunca viene del navegador. Las rutas públicas reciben el `slug` y buscan la
barbería (si está suspendida responden 403); el panel la toma de la sesión del dueño; la app del barbero, de su
sesión (firmada con su barbería). Cada consulta filtra por ese `shop_id`. `scripts/isolation-test.mjs` lo comprueba.

## SQL

```sql
create table if not exists bp_owners (
  id serial primary key,
  email varchar(160) not null,
  name varchar(100) not null default '',
  password_hash varchar(255) not null,
  pv varchar(24) not null,
  fails integer not null default 0,
  lock_until timestamptz,
  is_super_admin boolean not null default false,
  created_at timestamptz not null default now()
  );
create unique index if not exists bp_owners_email_key on bp_owners (lower(email));
create table if not exists bp_owner_sessions (
  token_hash varchar(64) primary key,
  owner_id integer not null references bp_owners(id) on delete cascade,
  pv varchar(24) not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
  );
create index if not exists bp_owner_sessions_owner_idx on bp_owner_sessions (owner_id);
create table if not exists bp_shops (
  id serial primary key,
  slug varchar(60) not null,
  name varchar(100) not null,
  owner_id integer references bp_owners(id) on delete set null,
  plan_status varchar(20) not null default 'trial',
  address varchar(160) not null default '',
  commune varchar(80) not null default '',
  city varchar(80) not null default '',
  phone varchar(30) not null default '',
  email varchar(160) not null default '',
  schedule jsonb not null,
  deposit_amount integer not null default 0,
  payment_instructions text not null default '',
  hero_image varchar(255) not null,
  about_image varchar(255) not null,
  visit_image varchar(255) not null,
  texts jsonb not null default '{}'::jsonb,
  theme jsonb not null default '{}'::jsonb,
  club_config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint bp_shops_slug_key unique (slug),
  constraint bp_shops_plan_status_check check (plan_status in ('active', 'trial', 'suspended'))
  );
create unique index if not exists bp_shops_owner_key on bp_shops (owner_id) where owner_id is not null;
create table if not exists bp_services (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  name varchar(80) not null,
  description varchar(200) not null default '',
  duration integer not null,
  price integer not null,
  active boolean not null default true
  );
create index if not exists bp_services_shop_idx on bp_services (shop_id);
create table if not exists bp_barbers (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  name varchar(100) not null,
  role varchar(80) not null default '',
  photo varchar(255) not null default '',
  payment_instructions text not null default '',
  email varchar(160) not null default '',
  active boolean not null default true,
  schedule jsonb,
  deposit_amount integer,
  created_at timestamptz not null default now()
  );
create index if not exists bp_barbers_shop_idx on bp_barbers (shop_id);
create unique index if not exists bp_barbers_email_key on bp_barbers (lower(email)) where email <> '';
create table if not exists bp_barber_accounts (
  barber_id integer primary key references bp_barbers(id) on delete cascade,
  shop_id integer not null references bp_shops(id) on delete cascade,
  email varchar(160) not null,
  salt varchar(64) not null,
  hash varchar(128) not null,
  pv varchar(24) not null,
  fails integer not null default 0,
  lock_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
  );
create table if not exists bp_club_members (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  email varchar(160) not null,
  name varchar(100) not null,
  phone varchar(30) not null default '',
  preferred_style varchar(240) not null default '',
  barber_notes text not null default '',
  bonus_visits integer not null default 0,
  rewards_redeemed integer not null default 0,
  tier2_rewards_redeemed integer not null default 0,
  created_at timestamptz not null default now()
  );
create unique index if not exists bp_club_members_shop_email_key on bp_club_members (shop_id, email);
create table if not exists bp_appointments (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  service_id integer not null,
  service_name varchar(80) not null,
  barber_id integer not null,
  barber_name varchar(100) not null,
  appointment_date date not null,
  appointment_time varchar(5) not null,
  duration integer not null,
  price integer not null,
  deposit_amount integer not null default 0,
  deposit_paid boolean not null default false,
  status varchar(20) not null default 'confirmed',
  receipt_image_id integer,
  receipt_token_hash varchar(64),
  customer_notice varchar(20),
  barber_notice varchar(20),
  customer_name varchar(100) not null,
  customer_phone varchar(30) not null,
  customer_email varchar(160),
  club_member_id integer references bp_club_members(id) on delete set null,
  note varchar(160) not null default '',
  created_at timestamptz not null default now()
  );
create index if not exists bp_appointments_shop_date_idx on bp_appointments (shop_id, appointment_date, barber_id);
create index if not exists bp_appointments_barber_idx on bp_appointments (barber_id, appointment_date);
create index if not exists bp_appointments_member_idx on bp_appointments (club_member_id);
create table if not exists bp_images (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  mime_type varchar(40) not null,
  private boolean not null default false,
  data bytea not null,
  created_at timestamptz not null default now()
  );
create index if not exists bp_images_shop_idx on bp_images (shop_id);
create table if not exists bp_reviews (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  name varchar(80) not null,
  rating integer not null,
  comment varchar(600) not null,
  status varchar(20) not null default 'pending',
  created_at timestamptz not null default now()
  );
create index if not exists bp_reviews_shop_idx on bp_reviews (shop_id);
create table if not exists bp_blocks (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  barber_id integer references bp_barbers(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  start_time varchar(5),
  end_time varchar(5),
  reason varchar(120) not null default '',
  created_at timestamptz not null default now()
  );
create index if not exists bp_blocks_shop_dates_idx on bp_blocks (shop_id, start_date, end_date);
create table if not exists bp_login_codes (
  id serial primary key,
  shop_id integer references bp_shops(id) on delete cascade,
  key varchar(255) not null,
  code_hash varchar(64) not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
  );
create index if not exists bp_login_codes_key_idx on bp_login_codes (key, expires_at);
create table if not exists bp_club_sessions (
  token_hash varchar(64) primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  member_id integer not null references bp_club_members(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
  );
create index if not exists bp_club_sessions_member_idx on bp_club_sessions (member_id);
create table if not exists bp_client_notes (
  shop_id integer not null references bp_shops(id) on delete cascade,
  barber_id integer not null references bp_barbers(id) on delete cascade,
  client_key varchar(20) not null,
  notes text not null default '',
  updated_at timestamptz not null default now(),
  primary key (barber_id, client_key)
  );
create table if not exists bp_subscriptions (
  shop_id integer primary key references bp_shops(id) on delete cascade,
  plan varchar(20),
  manual_status boolean not null default false,
  trial_ends_at timestamptz,
  paid_until timestamptz,
  mp_preapproval_id varchar(64),
  mp_status varchar(20),
  mp_plan varchar(20),
  payer_email varchar(160),
  authorized_at timestamptz,
  next_charge_at timestamptz,
  cancelled_at timestamptz,
  checked_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
  );
create unique index if not exists bp_subscriptions_preapproval_key on bp_subscriptions (mp_preapproval_id) where mp_preapproval_id is not null;
create table if not exists bp_payments (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  source varchar(12) not null,
  mp_ref varchar(64),
  plan varchar(20),
  amount integer not null default 0,
  status varchar(20) not null,
  paid_at timestamptz not null default now(),
  period_until timestamptz,
  note varchar(200) not null default '',
  created_at timestamptz not null default now()
  );
create unique index if not exists bp_payments_mp_ref_key on bp_payments (mp_ref) where mp_ref is not null;
create index if not exists bp_payments_shop_idx on bp_payments (shop_id, paid_at desc);
create table if not exists bp_shop_mp (
  shop_id integer primary key references bp_shops(id) on delete cascade,
  token_enc text not null,
  public_key varchar(120) not null default '',
  mp_user_id varchar(40) not null default '',
  nickname varchar(120) not null default '',
  live boolean not null default true,
  mode varchar(12) not null default 'both',
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists bp_deposit_payments (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  appointment_id integer not null references bp_appointments(id) on delete cascade,
  preference_id varchar(80),
  mp_payment_id varchar(40),
  mp_user_id varchar(40) not null default '',
  status varchar(20) not null default 'created',
  amount integer not null default 0,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists bp_deposit_payments_mp_key on bp_deposit_payments (mp_payment_id) where mp_payment_id is not null;
create index if not exists bp_deposit_payments_appt_idx on bp_deposit_payments (shop_id, appointment_id);
create table if not exists bp_barber_devices (
  id serial primary key,
  shop_id integer not null references bp_shops(id) on delete cascade,
  barber_id integer not null references bp_barbers(id) on delete cascade,
  token varchar(512) not null,
  platform varchar(20) not null default 'android',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bp_barber_devices_token_key unique (token)
);
create index if not exists bp_barber_devices_barber_idx on bp_barber_devices (shop_id, barber_id);
create table if not exists bp_booking_confirmations (
  appointment_id integer primary key references bp_appointments(id) on delete cascade,
  shop_id integer not null references bp_shops(id) on delete cascade,
  barber_id integer not null,
  channel varchar(20) not null default 'whatsapp',
  confirmed_at timestamptz not null default now()
);
```

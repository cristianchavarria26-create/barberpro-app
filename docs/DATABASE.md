# Base de datos

El sitio crea por su cuenta (al primer arranque) las tablas y columnas que le faltan, siempre que el
usuario de la base de datos tenga permiso para hacerlo. Si no lo tiene, el sitio sigue funcionando y
deja un aviso en los registros ("Schema sync skipped"); en ese caso, un administrador de la base de
datos puede ejecutar a mano estas sentencias. Todas solo agregan: nunca borran ni cambian datos.

```sql
create table if not exists club_members (
  id serial primary key,
  email varchar(160) not null,
  name varchar(100) not null,
  phone varchar(30) not null default '',
  preferred_style varchar(240) not null default '',
  barber_notes text not null default '',
  bonus_visits integer not null default 0,
  rewards_redeemed integer not null default 0,
  created_at timestamptz not null default now(),
  tier2_rewards_redeemed integer not null default 0,
  constraint club_members_email_key unique (email)
);
create table if not exists club_login_codes (
  id serial primary key,
  email varchar(160) not null,
  code_hash varchar(64) not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists club_login_codes_email_idx on club_login_codes (email, expires_at);
create table if not exists club_sessions (
  token_hash varchar(64) primary key,
  member_id integer not null references club_members(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists club_sessions_member_idx on club_sessions (member_id);
alter table appointments add column if not exists club_member_id integer references club_members(id) on delete set null;
create index if not exists appointments_club_member_idx on appointments (club_member_id);
alter table settings add column if not exists club_config jsonb not null default '{}'::jsonb;
alter table barbers add column if not exists schedule jsonb;
```

`settings.club_config` guarda en un solo objeto JSON la configuración del club (activo, textos, visitas
por premio) y, junto a ella, la galería de fotos (`gallery`), las redes sociales (`social`), el aviso por
WhatsApp del dueño (`ownerAlerts`) y los dispositivos con notificaciones push (`push`).

Otras claves dentro de `settings.club_config` (todas se agregan con un merge, sin tocar las demás):
`aiAdvisor` (asesor de cortes con IA: `{ enabled, endpoint }`), `barberAccounts` (cuentas de barberos:
`{ "<id de barbero>": { email, salt, hash, pv, fails, lockUntil, createdAt, updatedAt } }`, hash scrypt; nunca se envía a
ningún navegador: `getSettings()` la quita), `bookingNotes` (`{ "<id de reserva>": "nota" }`,
solo las más recientes) y `barberDevices` (dispositivos para push nativo de la app de barberos, opcional).

El portal de barberos no necesita tablas nuevas: usa `barbers.email` (acceso), `barbers.schedule` (horario propio,
7 días como en `settings.schedule`, o `null` para usar el del local), `blocks.barber_id` (días libres),
`settings.club_config.barberAccounts` (contraseñas) y `club_login_codes` (códigos para crear la cuenta o recuperar la
contraseña, bajo una clave propia que no choca con los socios del club). En
`appointments.status` aparecen dos valores nuevos además de `confirmed` y `cancelled`: `attended` y `no_show`.

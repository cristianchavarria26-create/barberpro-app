// One-off: creates the bp_* tables and copies the original single-shop data (settings, services,
// barbers, appointments, ...) into them as the first tenant, "Barrio Barber Club". The old tables are
// only read. Running it again does nothing once the shop exists.
//
//   DATABASE_URL=... node --experimental-strip-types scripts/migrate-demo.ts
import { randomBytes } from "node:crypto";
import pg from "pg";
import { BP_SCHEMA } from "../src/db/bp-sql.ts";

const SLUG = process.env.DEMO_SLUG || "barrio-barber-club";
const SUPER_ADMIN = "cristian.chavarria26@gmail.com";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes("localhost") ? undefined : { rejectUnauthorized: false } });
await client.connect();
try {
  for (const statement of BP_SCHEMA) await client.query(statement);
  const existing = await client.query("select id from bp_shops where slug = $1", [SLUG]);
  if (existing.rowCount) {
    console.log(`Shop ${SLUG} already exists (id ${existing.rows[0].id}); nothing to copy.`);
  } else {
    await client.query("begin");
    const [settings] = (await client.query("select * from settings where id = 1")).rows;
    if (!settings) throw new Error("The old settings row is missing");
    const [admin] = (await client.query("select * from admin_users order by id limit 1")).rows;

    let ownerId: number | null = null;
    if (admin) {
      const found = await client.query("select id from bp_owners where lower(email) = lower($1)", [admin.email]);
      ownerId = found.rows[0]?.id ?? (await client.query(
        "insert into bp_owners (email, name, password_hash, pv, is_super_admin) values ($1, '', $2, $3, $4) returning id",
        [admin.email.toLowerCase(), admin.password_hash, randomBytes(9).toString("base64url"), admin.email.toLowerCase() === SUPER_ADMIN],
      )).rows[0].id;
    }

    const imageMap = new Map<number, number>();
    const config: Record<string, unknown> = { ...(settings.club_config ?? {}) };
    const accounts = (config.barberAccounts ?? {}) as Record<string, Record<string, unknown>>;
    const notes = (config.bookingNotes ?? {}) as Record<string, string>;
    delete config.barberAccounts;
    delete config.bookingNotes;
    delete config.barberDevices;

    const brand = `${settings.texts?.brandName ?? "Barrio"} ${settings.texts?.brandTagline ?? "Barber Club"}`.replace(/\.\s/, " ").trim();
    const shop = (await client.query(
      `insert into bp_shops (slug, name, owner_id, plan_status, address, commune, city, phone, email, schedule, deposit_amount, payment_instructions, hero_image, about_image, visit_image, texts, theme, club_config)
       values ($1, $2, $3, 'active', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, '{}'::jsonb) returning id`,
      [SLUG, brand || "Barrio Barber Club", ownerId, settings.address, settings.commune, settings.city, settings.phone, settings.email, JSON.stringify(settings.schedule), settings.deposit_amount, settings.payment_instructions, settings.hero_image, settings.about_image, settings.visit_image, JSON.stringify(settings.texts ?? {}), JSON.stringify(settings.theme ?? {})],
    )).rows[0].id as number;

    for (const image of (await client.query("select * from images order by id")).rows) {
      const created = await client.query("insert into bp_images (shop_id, mime_type, private, data, created_at) values ($1, $2, $3, $4, $5) returning id", [shop, image.mime_type, image.private, image.data, image.created_at]);
      imageMap.set(image.id, created.rows[0].id);
    }
    const remap = (value: string) => value.replace(/\/api\/images\/(\d+)/g, (match, id) => (imageMap.has(Number(id)) ? `/api/images/${imageMap.get(Number(id))}` : match));
    await client.query(
      "update bp_shops set hero_image = $2, about_image = $3, visit_image = $4, theme = $5::jsonb, club_config = $6::jsonb where id = $1",
      [shop, remap(settings.hero_image), remap(settings.about_image), remap(settings.visit_image), remap(JSON.stringify(settings.theme ?? {})), remap(JSON.stringify(config))],
    );

    const serviceMap = new Map<number, number>();
    for (const row of (await client.query("select * from services order by id")).rows) {
      serviceMap.set(row.id, (await client.query("insert into bp_services (shop_id, name, description, duration, price, active) values ($1, $2, $3, $4, $5, $6) returning id", [shop, row.name, row.description, row.duration, row.price, row.active])).rows[0].id);
    }
    const barberMap = new Map<number, number>();
    for (const row of (await client.query("select * from barbers order by id")).rows) {
      const id = (await client.query(
        "insert into bp_barbers (shop_id, name, role, photo, payment_instructions, email, active, schedule) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id",
        [shop, row.name, row.role, remap(row.photo), row.payment_instructions, (row.email ?? "").trim().toLowerCase(), row.active, row.schedule === null ? null : JSON.stringify(row.schedule)],
      )).rows[0].id as number;
      barberMap.set(row.id, id);
      const account = accounts[String(row.id)];
      if (account && typeof account.hash === "string" && typeof account.salt === "string" && account.email === (row.email ?? "").trim().toLowerCase()) {
        await client.query("insert into bp_barber_accounts (barber_id, shop_id, email, salt, hash, pv) values ($1, $2, $3, $4, $5, $6)", [id, shop, account.email, account.salt, account.hash, String(account.pv ?? randomBytes(9).toString("base64url"))]);
      }
    }
    const memberMap = new Map<number, number>();
    for (const row of (await client.query("select * from club_members order by id")).rows) {
      memberMap.set(row.id, (await client.query(
        "insert into bp_club_members (shop_id, email, name, phone, preferred_style, barber_notes, bonus_visits, rewards_redeemed, tier2_rewards_redeemed, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id",
        [shop, row.email, row.name, row.phone, row.preferred_style, row.barber_notes, row.bonus_visits, row.rewards_redeemed, row.tier2_rewards_redeemed, row.created_at],
      )).rows[0].id);
    }
    let copied = 0;
    for (const row of (await client.query("select * from appointments order by id")).rows) {
      await client.query(
        `insert into bp_appointments (shop_id, service_id, service_name, barber_id, barber_name, appointment_date, appointment_time, duration, price, deposit_amount, deposit_paid, status, receipt_image_id, receipt_token_hash, customer_notice, barber_notice, customer_name, customer_phone, customer_email, club_member_id, note, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
        [shop, serviceMap.get(row.service_id) ?? 0, row.service_name, barberMap.get(row.barber_id) ?? 0, row.barber_name, row.appointment_date, row.appointment_time, row.duration, row.price, row.deposit_amount, row.deposit_paid, row.status, row.receipt_image_id ? imageMap.get(row.receipt_image_id) ?? null : null, row.receipt_token_hash, row.customer_notice, row.barber_notice, row.customer_name, row.customer_phone, row.customer_email, row.club_member_id ? memberMap.get(row.club_member_id) ?? null : null, String(notes[String(row.id)] ?? "").slice(0, 160), row.created_at],
      );
      copied += 1;
    }
    for (const row of (await client.query("select * from reviews order by id")).rows) {
      await client.query("insert into bp_reviews (shop_id, name, rating, comment, status, created_at) values ($1,$2,$3,$4,$5,$6)", [shop, row.name, row.rating, row.comment, row.status, row.created_at]);
    }
    for (const row of (await client.query("select * from blocks order by id")).rows) {
      if (row.barber_id && !barberMap.has(row.barber_id)) continue;
      await client.query("insert into bp_blocks (shop_id, barber_id, start_date, end_date, start_time, end_time, reason, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8)", [shop, row.barber_id ? barberMap.get(row.barber_id) : null, row.start_date, row.end_date, row.start_time, row.end_time, row.reason, row.created_at]);
    }
    await client.query("commit");
    console.log(`Copied the demo shop as /${SLUG} (shop ${shop}): ${serviceMap.size} services, ${barberMap.size} barbers, ${copied} appointments, ${imageMap.size} images, ${memberMap.size} club members.`);
  }
  // The super-admin flag always follows the platform owner's email.
  await client.query("update bp_owners set is_super_admin = true where lower(email) = $1 and not is_super_admin", [SUPER_ADMIN]);
} catch (error) {
  await client.query("rollback").catch(() => {});
  throw error;
} finally {
  await client.end();
}

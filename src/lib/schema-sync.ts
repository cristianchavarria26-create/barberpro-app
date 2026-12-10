import { sql } from "drizzle-orm";
import { db } from "@/db";
import { BP_SCHEMA, BP_TABLES } from "@/db/bp-sql";

// Creates the platform tables (bp_*) that are missing. Every statement only adds, so it never touches
// data or the old single-shop tables. One quick query per server start when everything exists.

let synced: Promise<void> | null = null;

async function sync() {
  const result = await db.execute<{ table_name: string }>(sql`select table_name from information_schema.tables where table_schema = 'public' and table_name like 'bp\\_%'`);
  const present = new Set(result.rows.map((row) => row.table_name));
  if (BP_TABLES.every((table) => present.has(table))) return;
  for (const statement of BP_SCHEMA) await db.execute(sql.raw(statement));
}

/** Runs once per server process. If the database user may not create tables, the error is logged (see docs/DATABASE.md). */
export function ensureSchema() {
  if (!synced) {
    synced = sync().catch((error) => {
      synced = null;
      console.error("Schema sync skipped:", error instanceof Error ? error.message : error);
    });
  }
  return synced;
}

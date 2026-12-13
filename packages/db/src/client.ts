import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

const DEFAULT_DEV_DATABASE_URL = "postgresql://pel:pel_dev_pass@localhost:5432/pel_lineage";

const globalForPelDb = globalThis as typeof globalThis & {
  __pelDbPool?: Pool;
  __pelDbInstance?: NodePgDatabase<typeof schema>;
};

export function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  return url && url.length > 0 ? url : DEFAULT_DEV_DATABASE_URL;
}

export function getPool(): Pool {
  if (!globalForPelDb.__pelDbPool) {
    globalForPelDb.__pelDbPool = new Pool({
      connectionString: getDatabaseUrl(),
    });
  }
  return globalForPelDb.__pelDbPool;
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (!globalForPelDb.__pelDbInstance) {
    globalForPelDb.__pelDbInstance = drizzle(getPool(), { schema });
  }
  return globalForPelDb.__pelDbInstance;
}

export const db: NodePgDatabase<typeof schema> = new Proxy({} as NodePgDatabase<typeof schema>, {
  get(_target, prop, receiver) {
    const instance = getDb();
    const value: unknown = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export async function closeDb(): Promise<void> {
  if (globalForPelDb.__pelDbPool) {
    const current = globalForPelDb.__pelDbPool;
    globalForPelDb.__pelDbPool = undefined;
    globalForPelDb.__pelDbInstance = undefined;
    await current.end();
  }
}

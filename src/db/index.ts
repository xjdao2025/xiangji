import { sql } from "drizzle-orm";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres, { type Sql } from "postgres";
import { OFFICIAL_NODES } from "../data/official-nodes.js";
import * as schema from "./schema.js";

export type AppDb = PostgresJsDatabase<typeof schema>;

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super("DATABASE_URL 未配置，请填入 PostgreSQL 连接串");
    this.name = "DatabaseNotConfiguredError";
  }
}

let sqlClient: Sql | null = null;
let dbInstance: AppDb | null = null;
let nodesSeedPromise: Promise<void> | null = null;
let migrationPromise: Promise<void> | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getDb(): AppDb {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new DatabaseNotConfiguredError();
  }
  if (!dbInstance) {
    sqlClient = postgres(url, {
      max: 10,
      idle_timeout: 20,
      connect_timeout: 10,
    });
    dbInstance = drizzle(sqlClient, { schema });
  }
  return dbInstance;
}

export async function closeDb(): Promise<void> {
  if (sqlClient) {
    await sqlClient.end({ timeout: 5 });
    sqlClient = null;
    dbInstance = null;
    nodesSeedPromise = null;
    migrationPromise = null;
  }
}

/**
 * 容器启动或 CLI 运行时幂等执行 Drizzle SQL 迁移并初始化 30 个官方节点
 */
export async function runMigrationsAndSeed(migrateOnly = false): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    const url = new URL(process.env.DATABASE_URL || "");
    if (url.pathname !== "/xiangji" || !url.username) throw Error("乡集数据库或角色配置错误");
    const [row] = await getDb().execute(sql`select current_database() as db, current_user as role`);
    if (row.db !== "xiangji" || row.role !== decodeURIComponent(url.username)) throw Error("错误的 PG 连接");
    if (!migrateOnly) {
      await getDb().execute(sql`select id from public.merchants limit 0`);
      const [result] = await getDb().execute(sql`select count(*)::int as count from public.nodes`);
      if (Number(result.count) < OFFICIAL_NODES.length) throw Error("请先运行迁移和节点初始化");
      return;
    }
  }
  if (!isDatabaseConfigured()) return;
  if (!migrationPromise) {
    migrationPromise = (async () => {
      const db = getDb();
      const here = dirname(fileURLToPath(import.meta.url));
      const migrationsFolder = resolve(here, "..", "..", "drizzle");
      await migrate(db, { migrationsFolder });
      await ensureOfficialNodesSeeded();
    })().catch((err) => {
      migrationPromise = null;
      throw err;
    });
  }
  return migrationPromise;
}

export async function ensureOfficialNodesSeeded(): Promise<void> {
  if (!isDatabaseConfigured()) return;
  if (!nodesSeedPromise) {
    nodesSeedPromise = (async () => {
      const db = getDb();
      for (const n of OFFICIAL_NODES) {
        await db
          .insert(schema.nodes)
          .values({
            id: n.id,
            name: n.name,
            shortName: n.shortName,
            clusterId: n.clusterId,
            clusterName: n.clusterName,
            province: n.province,
            city: n.city,
            description: n.description,
            logoUrl: n.logoUrl,
            latWgs84: n.lat,
            lngWgs84: n.lng,
            safeBoxJson: n.safeBox ?? null,
            status: "upcoming",
          })
          .onConflictDoNothing();
      }
    })().catch((err) => {
      nodesSeedPromise = null;
      throw err;
    });
  }
  return nodesSeedPromise;
}

export async function appendActionEvent(
  executor: Pick<AppDb, "insert">,
  event: {
    actorUserId: string | null;
    subjectType: "user" | "merchant" | "node";
    subjectId: string;
    action: string;
    payload?: Record<string, unknown>;
  }
): Promise<void> {
  await executor.insert(schema.actionEvents).values({
    actorUserId: event.actorUserId,
    subjectType: event.subjectType,
    subjectId: event.subjectId,
    action: event.action,
    payloadJson: event.payload ?? {},
  });
}

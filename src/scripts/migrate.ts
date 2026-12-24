import { closeDb, runMigrationsAndSeed } from "../db/index.js";
if (!process.env.DATABASE_URL) throw Error("DATABASE_URL required");
try {
  await runMigrationsAndSeed(true);
} finally {
  await closeDb();
}

// Prepares the database the server tests run against: a separate database
// (DATABASE_URL's name plus `_test`, or TEST_DATABASE_URL) that is created
// if missing, migrated, and emptied once per run. The dev database is never
// touched. When Postgres is unreachable the database suites skip, unless
// CI is set, where that is a failure.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import "dotenv/config";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    testDatabaseUrl: string | null;
  }
}

function testUrlFrom(devUrl: string) {
  const url = new URL(devUrl);
  url.pathname = `${url.pathname.replace(/^\//, "")}_test`;
  return url.toString();
}

export default async function setup(project: TestProject) {
  const devUrl = process.env.DATABASE_URL;
  const testUrl = process.env.TEST_DATABASE_URL ?? (devUrl ? testUrlFrom(devUrl) : undefined);
  if (!testUrl) return skip(project, "DATABASE_URL is not set");
  if (testUrl === devUrl) throw new Error("TEST_DATABASE_URL must not point at the dev database.");

  const target = new URL(testUrl);
  const name = decodeURIComponent(target.pathname.slice(1));
  const admin = new URL(testUrl);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  try {
    await client.connect();
  } catch (error) {
    return skip(project, `cannot reach Postgres (${(error as Error).message})`);
  }
  try {
    const found = await client.query("select 1 from pg_database where datname = $1", [name]);
    if (found.rowCount === 0) await client.query(`create database "${name.replaceAll('"', '""')}"`);
  } finally {
    await client.end();
  }

  const prismaCli = join(dirname(createRequire(import.meta.url).resolve("prisma/package.json")), "dist/prisma.js");
  const migrate = spawnSync(
    process.execPath,
    [prismaCli, "db", "migrate", "--db", testUrl, "--no-advance-ref", "--yes"],
    { env: { ...process.env, DATABASE_URL: testUrl }, encoding: "utf8" },
  );
  if (migrate.status !== 0) {
    throw new Error(`prisma db migrate failed for ${name}:\n${migrate.stdout}\n${migrate.stderr}`);
  }

  const db = new pg.Client({ connectionString: testUrl });
  await db.connect();
  try {
    const tables = await db.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' and tablename <> '_prisma_migrations'",
    );
    if (tables.rows.length > 0) {
      const list = tables.rows.map((row) => `"public"."${row.tablename}"`).join(", ");
      await db.query(`truncate ${list} cascade`);
    }
  } finally {
    await db.end();
  }

  project.provide("testDatabaseUrl", testUrl);
}

function skip(project: TestProject, reason: string) {
  if (process.env.CI) throw new Error(`Database tests cannot run: ${reason}.`);
  console.warn(`\n[vitest] Skipping database tests: ${reason}.\n`);
  project.provide("testDatabaseUrl", null);
}

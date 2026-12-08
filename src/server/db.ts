import "server-only";
import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import { env } from "virtual:solid-env/server";

import type { Contract } from "../prisma/contract";
import contractJson from "../prisma/contract.json" with { type: "json" };

export const db = postgres({ contract: contractFromJson<Contract>(contractJson), url: env.DATABASE_URL });

export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Takes a pg advisory lock for the rest of the transaction. */
export async function lockKey(tx: Tx, key: string, space: number) {
  await tx.execute(tx.raw.sql`SELECT pg_advisory_xact_lock(hashtext(${key}), ${space})`.affectedCount().build());
}

/** Text for ILIKE that matches itself only: `%`, `_`, and `\` lose their meaning. */
export function likeText(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function isUnique(error: unknown) {
  return typeof error === "object" && error !== null && (error as { sqlState?: string }).sqlState === "23505";
}

import "server-only";

import { Prisma } from "../generated/prisma/client";
import { prisma } from "./prisma";

// Every report reads the ledger. `branchId: null` is the whole bank; a
// branch id limits accounts to those opened there and transactions to those
// posted there.
export type ReportScope = { branchId: string | null };

// Ledger timestamps are stored as UTC in a column without a time zone. Days
// are the bank's local days, matching formatStamp.
const LOCAL_DAY = Prisma.raw(`(("postedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Chicago')::date`);
const TODAY = Prisma.raw(`(now() AT TIME ZONE 'America/Chicago')::date`);

export const ACTIVITY_DAYS = 7;
const TOP_ACCOUNTS = 10;
const MAX_FINDINGS = 25;

function inScope(column: string, scope: ReportScope) {
  return scope.branchId === null ? Prisma.sql`TRUE` : Prisma.sql`${Prisma.raw(column)} = ${scope.branchId}`;
}

export async function depositsByBranch(scope: ReportScope) {
  return prisma.$queryRaw<
    { branchId: string; branchName: string; product: "CHECKING" | "SAVINGS"; accounts: number; balance: bigint }[]
  >`
    SELECT b.id AS "branchId", b.name AS "branchName", ba.product::text AS product,
      COUNT(DISTINCT ba.id)::int AS accounts,
      COALESCE(SUM(CASE WHEN e.side = 'CREDIT' THEN e."amountCents" ELSE -e."amountCents" END), 0)::bigint AS balance
    FROM bank_account ba
    JOIN "Branch" b ON b.id = ba."branchId"
    LEFT JOIN "LedgerEntry" e ON e."accountId" = ba.id
    WHERE ${inScope(`ba."branchId"`, scope)}
    GROUP BY b.id, b.name, ba.product
    ORDER BY b.name, ba.product`;
}

export async function vaultByBranch(scope: ReportScope) {
  return prisma.$queryRaw<
    { branchId: string; branchName: string; cashIn: bigint; cashOut: bigint; position: bigint }[]
  >`
    SELECT b.id AS "branchId", b.name AS "branchName",
      COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'DEBIT'), 0)::bigint AS "cashIn",
      COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'CREDIT'), 0)::bigint AS "cashOut",
      COALESCE(SUM(CASE WHEN e.side = 'DEBIT' THEN e."amountCents" ELSE -e."amountCents" END), 0)::bigint AS position
    FROM "Branch" b
    LEFT JOIN "Transaction" t ON t."branchId" = b.id
    LEFT JOIN "LedgerEntry" e ON e."transactionId" = t.id AND e."glCode" = 'VAULT'
    WHERE ${inScope(`b.id`, scope)}
    GROUP BY b.id, b.name
    ORDER BY b.name`;
}

// A transaction's amount is the sum of its debit legs, which equals the sum
// of its credit legs when the ledger balances.
const RECENT_TRANSACTIONS = (scope: ReportScope) => Prisma.sql`
  SELECT t.id, t.kind::text AS kind, t."createdByUserId", ${LOCAL_DAY} AS day,
    (SELECT COALESCE(SUM(e."amountCents"), 0) FROM "LedgerEntry" e
      WHERE e."transactionId" = t.id AND e.side = 'DEBIT') AS amount
  FROM "Transaction" t
  WHERE ${LOCAL_DAY} > ${TODAY} - ${ACTIVITY_DAYS}::int
    AND ${inScope(`t."branchId"`, scope)}`;

export async function activityByDay(scope: ReportScope) {
  return prisma.$queryRaw<{ day: string; kind: string; count: number; amount: bigint }[]>`
    WITH recent AS (${RECENT_TRANSACTIONS(scope)})
    SELECT day::text AS day, kind, COUNT(*)::int AS count, SUM(amount)::bigint AS amount
    FROM recent
    GROUP BY day, kind
    ORDER BY day DESC, kind`;
}

export async function activityByPoster(scope: ReportScope) {
  return prisma.$queryRaw<
    {
      userId: string;
      name: string;
      role: "TELLER" | "BRANCH_MANAGER" | "BANK_ADMIN" | null;
      count: number;
      amount: bigint;
    }[]
  >`
    WITH recent AS (${RECENT_TRANSACTIONS(scope)})
    SELECT u.id AS "userId", u.name, s.role::text AS role, COUNT(*)::int AS count, SUM(r.amount)::bigint AS amount
    FROM recent r
    JOIN "user" u ON u.id = r."createdByUserId"
    LEFT JOIN "StaffAssignment" s ON s."userId" = u.id
    GROUP BY u.id, u.name, s.role
    ORDER BY count DESC, u.name`;
}

type AccountRow = {
  id: string;
  number: string;
  nickname: string | null;
  product: "CHECKING" | "SAVINGS";
  status: "OPEN" | "FROZEN" | "CLOSED";
  branchName: string;
  owners: string;
  balance: bigint;
};

function accountRows(scope: ReportScope, filter: Prisma.Sql, order: Prisma.Sql, limit: number) {
  return prisma.$queryRaw<AccountRow[]>`
    SELECT ba.id, ba.number, ba.nickname, ba.product::text AS product, ba.status::text AS status,
      b.name AS "branchName",
      COALESCE((
        SELECT string_agg(p."firstName" || ' ' || p."lastName", ', ' ORDER BY ao.role, p."lastName")
        FROM "AccountOwner" ao JOIN "Person" p ON p.id = ao."personId"
        WHERE ao."accountId" = ba.id
      ), '') AS owners,
      COALESCE(SUM(CASE WHEN e.side = 'CREDIT' THEN e."amountCents" ELSE -e."amountCents" END), 0)::bigint AS balance
    FROM bank_account ba
    JOIN "Branch" b ON b.id = ba."branchId"
    LEFT JOIN "LedgerEntry" e ON e."accountId" = ba.id
    WHERE ${inScope(`ba."branchId"`, scope)} AND ${filter}
    GROUP BY ba.id, b.name
    ORDER BY ${order}
    LIMIT ${limit}`;
}

export function largestAccounts(scope: ReportScope) {
  return accountRows(scope, Prisma.sql`ba.status = 'OPEN'`, Prisma.sql`balance DESC, ba.number`, TOP_ACCOUNTS);
}

export function inactiveAccounts(scope: ReportScope) {
  return accountRows(scope, Prisma.sql`ba.status <> 'OPEN'`, Prisma.sql`ba.status, ba.number`, MAX_FINDINGS);
}

export async function ledgerCheck(scope: ReportScope) {
  const [totals] = await prisma.$queryRaw<{ entries: number; debits: bigint; credits: bigint }[]>`
    SELECT COUNT(e.id)::int AS entries,
      COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'DEBIT'), 0)::bigint AS debits,
      COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'CREDIT'), 0)::bigint AS credits
    FROM "LedgerEntry" e
    JOIN "Transaction" t ON t.id = e."transactionId"
    WHERE ${inScope(`t."branchId"`, scope)}`;

  const unbalanced = await prisma.$queryRaw<
    { id: string; kind: string; memo: string; postedAt: Date; debits: bigint; credits: bigint }[]
  >`
    SELECT t.id, t.kind::text AS kind, t.memo, t."postedAt",
      COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'DEBIT'), 0)::bigint AS debits,
      COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'CREDIT'), 0)::bigint AS credits
    FROM "Transaction" t
    LEFT JOIN "LedgerEntry" e ON e."transactionId" = t.id
    WHERE ${inScope(`t."branchId"`, scope)}
    GROUP BY t.id
    HAVING COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'DEBIT'), 0)
      <> COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'CREDIT'), 0)
    ORDER BY t."postedAt" DESC
    LIMIT ${MAX_FINDINGS}`;

  const overdrawn = await accountRows(
    scope,
    Prisma.sql`TRUE`,
    Prisma.sql`balance, ba.number`,
    MAX_FINDINGS,
  ).then((rows) => rows.filter((row) => row.balance < 0n));

  const negativeBuckets = await prisma.$queryRaw<
    { id: string; name: string; accountNumber: string; balance: bigint }[]
  >`
    SELECT bk.id, bk.name, ba.number AS "accountNumber",
      SUM(CASE WHEN e.side = 'CREDIT' THEN e."amountCents" ELSE -e."amountCents" END)::bigint AS balance
    FROM "Bucket" bk
    JOIN bank_account ba ON ba.id = bk."accountId"
    JOIN "LedgerEntry" e ON e."bucketId" = bk.id
    WHERE ${inScope(`ba."branchId"`, scope)}
    GROUP BY bk.id, bk.name, ba.number
    HAVING SUM(CASE WHEN e.side = 'CREDIT' THEN e."amountCents" ELSE -e."amountCents" END) < 0
    ORDER BY ba.number, bk.name
    LIMIT ${MAX_FINDINGS}`;

  return { ...totals!, unbalanced, overdrawn, negativeBuckets };
}

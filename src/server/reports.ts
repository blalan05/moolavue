import "server-only";

import { db } from "./db";

// Every report reads the ledger. `branchId: null` is the whole bank; a
// branch id limits accounts to those opened there and transactions to those
// posted there.
export type ReportScope = { branchId: string | null };

// Ledger timestamps are stored as UTC in a column without a time zone. Days
// are the bank's local days, matching formatStamp:
//   local day: (("postedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Chicago')::date
//   today:     (now() AT TIME ZONE 'America/Chicago')::date

export const ACTIVITY_DAYS = 7;
const TOP_ACCOUNTS = 10;
const MAX_FINDINGS = 25;

type Product = "CHECKING" | "SAVINGS";
type StaffRole = "TELLER" | "BRANCH_MANAGER" | "BANK_ADMIN";

// The scope parameters for `(${everywhere} OR column = ${branchId})`.
function inScope(scope: ReportScope) {
  return { everywhere: scope.branchId === null, branchId: scope.branchId ?? "" };
}

export async function depositsByBranch(scope: ReportScope) {
  const { everywhere, branchId } = inScope(scope);
  const rows = await db.query(
    db.raw.sql`
      SELECT b.id AS "branchId", b.name AS "branchName", ba.product::text AS product,
        COUNT(DISTINCT ba.id)::int AS accounts,
        COALESCE(SUM(CASE WHEN e.side = 'CREDIT' THEN e."amountCents" ELSE -e."amountCents" END), 0)::bigint AS balance
      FROM bank_account ba
      JOIN "Branch" b ON b.id = ba."branchId"
      LEFT JOIN "LedgerEntry" e ON e."accountId" = ba.id
      WHERE (${everywhere} OR ba."branchId" = ${branchId})
      GROUP BY b.id, b.name, ba.product
      ORDER BY b.name, ba.product`
      .returnsRow({
        branchId: "pg/text@1",
        branchName: "pg/text@1",
        product: "pg/text@1",
        accounts: "pg/int4@1",
        balance: "pg/int8@1",
      })
      .build(),
  );
  return rows.map((row) => ({ ...row, product: row.product as Product }));
}

export async function vaultByBranch(scope: ReportScope) {
  const { everywhere, branchId } = inScope(scope);
  return db.query(
    db.raw.sql`
      SELECT b.id AS "branchId", b.name AS "branchName",
        COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'DEBIT'), 0)::bigint AS "cashIn",
        COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'CREDIT'), 0)::bigint AS "cashOut",
        COALESCE(SUM(CASE WHEN e.side = 'DEBIT' THEN e."amountCents" ELSE -e."amountCents" END), 0)::bigint AS position
      FROM "Branch" b
      LEFT JOIN "Transaction" t ON t."branchId" = b.id
      LEFT JOIN "LedgerEntry" e ON e."transactionId" = t.id AND e."glCode" = 'VAULT'
      WHERE (${everywhere} OR b.id = ${branchId})
      GROUP BY b.id, b.name
      ORDER BY b.name`
      .returnsRow({
        branchId: "pg/text@1",
        branchName: "pg/text@1",
        cashIn: "pg/int8@1",
        cashOut: "pg/int8@1",
        position: "pg/int8@1",
      })
      .build(),
  );
}

// A transaction's amount is the sum of its debit legs, which equals the sum
// of its credit legs when the ledger balances.
function recentTransactions(scope: ReportScope) {
  const { everywhere, branchId } = inScope(scope);
  return db.raw.sql`
    SELECT t.id, t.kind::text AS kind, t."createdByUserId",
      ((t."postedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Chicago')::date AS day,
      (SELECT COALESCE(SUM(e."amountCents"), 0) FROM "LedgerEntry" e
        WHERE e."transactionId" = t.id AND e.side = 'DEBIT')::bigint AS amount
    FROM "Transaction" t
    WHERE ((t."postedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Chicago')::date
        > (now() AT TIME ZONE 'America/Chicago')::date - ${ACTIVITY_DAYS}::int
      AND (${everywhere} OR t."branchId" = ${branchId})`.returnsRow({
    id: "pg/text@1",
    kind: "pg/text@1",
    createdByUserId: "pg/text@1",
    day: "pg/date-string@1",
    amount: "pg/int8@1",
  });
}

export async function activityByDay(scope: ReportScope) {
  return db.query(
    db.raw.sql`
      WITH recent AS (${recentTransactions(scope)})
      SELECT day::text AS day, kind, COUNT(*)::int AS count, SUM(amount)::bigint AS amount
      FROM recent
      GROUP BY day, kind
      ORDER BY day DESC, kind`
      .returnsRow({ day: "pg/text@1", kind: "pg/text@1", count: "pg/int4@1", amount: "pg/int8@1" })
      .build(),
  );
}

export async function activityByPoster(scope: ReportScope) {
  const rows = await db.query(
    db.raw.sql`
      WITH recent AS (${recentTransactions(scope)})
      SELECT u.id AS "userId", u.name, s.role::text AS role, COUNT(*)::int AS count, SUM(r.amount)::bigint AS amount
      FROM recent r
      JOIN "user" u ON u.id = r."createdByUserId"
      LEFT JOIN "StaffAssignment" s ON s."userId" = u.id
      GROUP BY u.id, u.name, s.role
      ORDER BY count DESC, u.name`
      .returnsRow({
        userId: "pg/text@1",
        name: "pg/text@1",
        role: { codecId: "pg/text@1", nullable: true },
        count: "pg/int4@1",
        amount: "pg/int8@1",
      })
      .build(),
  );
  return rows.map((row) => ({ ...row, role: row.role as StaffRole | null }));
}

type AccountRow = {
  id: string;
  number: string;
  nickname: string | null;
  product: Product;
  status: "OPEN" | "FROZEN" | "CLOSED";
  branchName: string;
  owners: string;
  balance: bigint;
};

// Every account in scope with its owners and balance. Callers wrap it to
// filter, order, and limit; `statusOrder` keeps the enum's order, which the
// text `status` loses.
function accountRows(scope: ReportScope) {
  const { everywhere, branchId } = inScope(scope);
  return db.raw.sql`
    SELECT ba.id, ba.number, ba.nickname, ba.product::text AS product, ba.status::text AS status,
      array_position(enum_range(NULL::"AccountStatus"), ba.status) AS "statusOrder",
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
    WHERE (${everywhere} OR ba."branchId" = ${branchId})
    GROUP BY ba.id, b.name`.returnsRow({
    id: "pg/text@1",
    number: "pg/text@1",
    nickname: { codecId: "pg/text@1", nullable: true },
    product: "pg/text@1",
    status: "pg/text@1",
    statusOrder: "pg/int4@1",
    branchName: "pg/text@1",
    owners: "pg/text@1",
    balance: "pg/int8@1",
  });
}

const ACCOUNT_ROW = {
  id: "pg/text@1",
  number: "pg/text@1",
  nickname: { codecId: "pg/text@1", nullable: true },
  product: "pg/text@1",
  status: "pg/text@1",
  branchName: "pg/text@1",
  owners: "pg/text@1",
  balance: "pg/int8@1",
} as const;

function asAccountRows(rows: readonly { product: string; status: string }[]) {
  return rows as unknown as AccountRow[];
}

export async function largestAccounts(scope: ReportScope) {
  const rows = await db.query(
    db.raw.sql`
      SELECT a.id, a.number, a.nickname, a.product, a.status, a."branchName", a.owners, a.balance
      FROM (${accountRows(scope)}) a
      WHERE a.status = 'OPEN'
      ORDER BY a.balance DESC, a.number
      LIMIT ${TOP_ACCOUNTS}::int`
      .returnsRow(ACCOUNT_ROW)
      .build(),
  );
  return asAccountRows(rows);
}

export async function inactiveAccounts(scope: ReportScope) {
  const rows = await db.query(
    db.raw.sql`
      SELECT a.id, a.number, a.nickname, a.product, a.status, a."branchName", a.owners, a.balance
      FROM (${accountRows(scope)}) a
      WHERE a.status <> 'OPEN'
      ORDER BY a."statusOrder", a.number
      LIMIT ${MAX_FINDINGS}::int`
      .returnsRow(ACCOUNT_ROW)
      .build(),
  );
  return asAccountRows(rows);
}

export async function ledgerCheck(scope: ReportScope) {
  const { everywhere, branchId } = inScope(scope);
  const [totals] = await db.query(
    db.raw.sql`
      SELECT COUNT(e.id)::int AS entries,
        COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'DEBIT'), 0)::bigint AS debits,
        COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'CREDIT'), 0)::bigint AS credits
      FROM "LedgerEntry" e
      JOIN "Transaction" t ON t.id = e."transactionId"
      WHERE (${everywhere} OR t."branchId" = ${branchId})`
      .returnsRow({ entries: "pg/int4@1", debits: "pg/int8@1", credits: "pg/int8@1" })
      .build(),
  );

  const unbalanced = await db.query(
    db.raw.sql`
      SELECT t.id, t.kind::text AS kind, t.memo, t."postedAt",
        COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'DEBIT'), 0)::bigint AS debits,
        COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'CREDIT'), 0)::bigint AS credits
      FROM "Transaction" t
      LEFT JOIN "LedgerEntry" e ON e."transactionId" = t.id
      WHERE (${everywhere} OR t."branchId" = ${branchId})
      GROUP BY t.id
      HAVING COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'DEBIT'), 0)
        <> COALESCE(SUM(e."amountCents") FILTER (WHERE e.side = 'CREDIT'), 0)
      ORDER BY t."postedAt" DESC
      LIMIT ${MAX_FINDINGS}::int`
      .returnsRow({
        id: "pg/text@1",
        kind: "pg/text@1",
        memo: "pg/text@1",
        postedAt: "pg/timestamp-date@1",
        debits: "pg/int8@1",
        credits: "pg/int8@1",
      })
      .build(),
  );

  const overdrawn = asAccountRows(
    await db.query(
      db.raw.sql`
        SELECT a.id, a.number, a.nickname, a.product, a.status, a."branchName", a.owners, a.balance
        FROM (${accountRows(scope)}) a
        ORDER BY a.balance, a.number
        LIMIT ${MAX_FINDINGS}::int`
        .returnsRow(ACCOUNT_ROW)
        .build(),
    ),
  ).filter((row) => row.balance < 0n);

  const negativeBuckets = await db.query(
    db.raw.sql`
      SELECT bk.id, bk.name, ba.number AS "accountNumber",
        SUM(CASE WHEN e.side = 'CREDIT' THEN e."amountCents" ELSE -e."amountCents" END)::bigint AS balance
      FROM "Bucket" bk
      JOIN bank_account ba ON ba.id = bk."accountId"
      JOIN "LedgerEntry" e ON e."bucketId" = bk.id
      WHERE (${everywhere} OR ba."branchId" = ${branchId})
      GROUP BY bk.id, bk.name, ba.number
      HAVING SUM(CASE WHEN e.side = 'CREDIT' THEN e."amountCents" ELSE -e."amountCents" END) < 0
      ORDER BY ba.number, bk.name
      LIMIT ${MAX_FINDINGS}::int`
      .returnsRow({ id: "pg/text@1", name: "pg/text@1", accountNumber: "pg/text@1", balance: "pg/int8@1" })
      .build(),
  );

  return { ...totals!, unbalanced, overdrawn, negativeBuckets };
}

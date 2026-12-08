import "server-only";
import { markSafeError } from "@solidjs/web";

import {
  assertBalanced,
  availableOf,
  foldEntries,
  type Leg,
} from "../domain/ledger";
import { db, isUnique, lockKey, type Db, type Tx } from "./db";

async function foldedBalance(q: Db | Tx, accountId: string) {
  const entries = await q.orm.public.LedgerEntry.where({ accountId }).select("bucketId", "side", "amountCents").all();
  return foldEntries(entries);
}

async function bucketBalance(q: Db | Tx, bucketId: string) {
  const entries = await q.orm.public.LedgerEntry.where({ bucketId }).select("side", "amountCents").all();
  return entries.reduce(
    (sum, entry) => sum + (entry.side === "CREDIT" ? entry.amountCents : -entry.amountCents),
    0n,
  );
}

export async function balancesFor(accountIds: string[]) {
  if (accountIds.length === 0) return new Map<string, { balance: bigint; available: bigint }>();
  const entries = await db.orm.public.LedgerEntry.where((e) => e.accountId.in(accountIds))
    .select("accountId", "bucketId", "side", "amountCents")
    .all();
  const grouped = new Map<string, typeof entries>();
  for (const entry of entries) {
    if (!entry.accountId) continue;
    const list = grouped.get(entry.accountId) ?? [];
    list.push(entry);
    grouped.set(entry.accountId, list);
  }
  const result = new Map<string, { balance: bigint; available: bigint }>();
  for (const id of accountIds) {
    const folded = foldEntries(grouped.get(id) ?? []);
    result.set(id, { balance: folded.balance, available: availableOf(folded) });
  }
  return result;
}

export type PostInput = {
  branchId: string;
  kind: "DEPOSIT" | "WITHDRAWAL" | "TRANSFER" | "OPENING" | "BUCKET_MOVE";
  memo: string;
  idempotencyKey: string;
  createdByUserId: string;
  legs: Leg[];
};

export async function postTransaction(input: PostInput) {
  assertBalanced(input.legs);
  const existing = await db.orm.public.Transaction.where({ idempotencyKey: input.idempotencyKey }).first();
  if (existing) return existing;

  try {
    return await db.transaction(async (tx) => {
      const replay = await tx.orm.public.Transaction.where({ idempotencyKey: input.idempotencyKey }).first();
      if (replay) return replay;
      return postWithin(tx, input);
    });
  } catch (error) {
    if (isUnique(error)) {
      const replay = await db.orm.public.Transaction.where({ idempotencyKey: input.idempotencyKey }).first();
      if (replay) return replay;
    }
    throw error;
  }
}

// Posts inside the caller's database transaction, with the same locks and
// checks as postTransaction. The caller handles idempotency replays.
export async function postWithin(tx: Tx, input: PostInput) {
  assertBalanced(input.legs);
  const accountIds = [...new Set(input.legs.map((leg) => leg.accountId).filter((id): id is string => !!id))];
  for (const accountId of [...accountIds].sort()) {
    await lockKey(tx, accountId, 0);
  }

  const accounts = await tx.orm.public.BankAccount.where((a) => a.id.in(accountIds))
    .select("id", "status", "product")
    .all();
  if (accounts.length !== accountIds.length) {
    throw markSafeError(new Error("One of those accounts does not exist."));
  }
  for (const account of accounts) {
    if (account.status !== "OPEN") {
      throw markSafeError(new Error("That account is not open."));
    }
  }
  const productById = new Map(accounts.map((account) => [account.id, account.product]));

  for (const accountId of accountIds) {
    const legs = input.legs.filter((leg) => leg.accountId === accountId);
    const netLeave = legs.reduce(
      (sum, leg) => sum + (leg.side === "DEBIT" ? leg.amountCents : -leg.amountCents),
      0n,
    );
    const newlyAllocated = legs.reduce((sum, leg) => {
      if (!leg.bucketId) return sum;
      return sum + (leg.side === "CREDIT" ? leg.amountCents : -leg.amountCents);
    }, 0n);
    const folded = await foldedBalance(tx, accountId);
    const available = availableOf(folded);
    if (netLeave > available || newlyAllocated > available) {
      throw markSafeError(
        new Error("That amount is larger than the money available. Funds in buckets stay set aside."),
      );
    }
    for (const leg of legs) {
      if (!leg.bucketId || leg.side !== "DEBIT") continue;
      if (productById.get(accountId) !== "SAVINGS") {
        throw markSafeError(new Error("Buckets belong on savings accounts."));
      }
      const held = await bucketBalance(tx, leg.bucketId);
      if (held < leg.amountCents) {
        throw markSafeError(new Error("That bucket does not have enough set aside."));
      }
    }
  }

  return tx.orm.public.Transaction.create({
    branchId: input.branchId,
    kind: input.kind,
    memo: input.memo,
    idempotencyKey: input.idempotencyKey,
    createdByUserId: input.createdByUserId,
    entries: (entries) => entries.create(input.legs.map(entryOf)),
  });
}

export function entryOf(leg: Leg) {
  return {
    accountId: leg.accountId ?? null,
    bucketId: leg.bucketId ?? null,
    glCode: leg.glCode ?? null,
    side: leg.side,
    amountCents: leg.amountCents,
  };
}

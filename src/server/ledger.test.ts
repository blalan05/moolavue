import { beforeAll, describe, expect, it } from "vitest";

import { balancesFor, postTransaction } from "./ledger";
import { db } from "./db";
import {
  createAccount,
  createBranch,
  createPerson,
  createStaff,
  fund,
  hasDatabase,
  postDirect,
  uid,
} from "./testing/fixtures";

describe.skipIf(!hasDatabase)("postTransaction", () => {
  let branchId: string;
  let tellerId: string;
  let personId: string;

  beforeAll(async () => {
    const branch = await createBranch();
    branchId = branch.id;
    tellerId = (await createStaff(branch.id)).userId;
    personId = (await createPerson()).id;
  });

  async function checking(cents: bigint, status?: "OPEN" | "FROZEN" | "CLOSED") {
    const account = await createAccount({
      branchId,
      product: "CHECKING",
      owners: [[personId, "PRIMARY"]],
      status,
    });
    if (cents > 0n) await fund(branchId, tellerId, account.id, cents);
    return account;
  }

  async function savingsWithBucket(cents: bigint, setAside: bigint) {
    const account = await createAccount({
      branchId,
      product: "SAVINGS",
      owners: [[personId, "PRIMARY"]],
      buckets: ["Emergency"],
    });
    const bucket = account.buckets[0]!;
    await fund(branchId, tellerId, account.id, cents);
    if (setAside > 0n) {
      await postDirect(branchId, tellerId, [
        { accountId: account.id, side: "DEBIT", amountCents: setAside },
        { accountId: account.id, bucketId: bucket.id, side: "CREDIT", amountCents: setAside },
      ]);
    }
    return { account, bucket };
  }

  function transfer(from: string, to: string, amountCents: bigint, idempotencyKey = uid()) {
    return postTransaction({
      branchId,
      kind: "TRANSFER",
      memo: "Test transfer",
      idempotencyKey,
      createdByUserId: tellerId,
      legs: [
        { accountId: from, side: "DEBIT", amountCents },
        { accountId: to, side: "CREDIT", amountCents },
      ],
    });
  }

  function withdraw(accountId: string, amountCents: bigint, idempotencyKey = uid()) {
    return postTransaction({
      branchId,
      kind: "WITHDRAWAL",
      memo: "Test withdrawal",
      idempotencyKey,
      createdByUserId: tellerId,
      legs: [
        { accountId, side: "DEBIT", amountCents },
        { glCode: "VAULT", side: "CREDIT", amountCents },
      ],
    });
  }

  async function balanceOf(accountId: string) {
    return (await balancesFor([accountId])).get(accountId)!;
  }

  it("moves money between accounts", async () => {
    const from = await checking(10_000n);
    const to = await checking(0n);
    await transfer(from.id, to.id, 2_500n);
    expect(await balanceOf(from.id)).toEqual({ balance: 7_500n, available: 7_500n });
    expect(await balanceOf(to.id)).toEqual({ balance: 2_500n, available: 2_500n });
  });

  it("refuses an overdraft and writes nothing", async () => {
    const from = await checking(1_000n);
    const to = await checking(0n);
    const key = uid();
    await expect(transfer(from.id, to.id, 1_001n, key)).rejects.toThrow(/larger than the money available/);
    expect(await db.orm.public.Transaction.first({ idempotencyKey: key })).toBeNull();
    expect((await balanceOf(from.id)).balance).toBe(1_000n);
  });

  it("keeps bucket money out of what can be spent", async () => {
    const { account } = await savingsWithBucket(10_000n, 8_000n);
    const to = await checking(0n);
    expect(await balanceOf(account.id)).toEqual({ balance: 10_000n, available: 2_000n });
    await expect(transfer(account.id, to.id, 2_001n)).rejects.toThrow(/Funds in buckets stay set aside/);
    await transfer(account.id, to.id, 2_000n);
    expect(await balanceOf(account.id)).toEqual({ balance: 8_000n, available: 0n });
  });

  it("refuses to set aside more than is available", async () => {
    const { account, bucket } = await savingsWithBucket(5_000n, 4_000n);
    await expect(
      postTransaction({
        branchId,
        kind: "BUCKET_MOVE",
        memo: "Set aside",
        idempotencyKey: uid(),
        createdByUserId: tellerId,
        legs: [
          { accountId: account.id, side: "DEBIT", amountCents: 1_001n },
          { accountId: account.id, bucketId: bucket.id, side: "CREDIT", amountCents: 1_001n },
        ],
      }),
    ).rejects.toThrow(/larger than the money available/);
  });

  it("refuses to draw a bucket below zero", async () => {
    const { account, bucket } = await savingsWithBucket(5_000n, 1_000n);
    await expect(
      postTransaction({
        branchId,
        kind: "BUCKET_MOVE",
        memo: "Release",
        idempotencyKey: uid(),
        createdByUserId: tellerId,
        legs: [
          { accountId: account.id, bucketId: bucket.id, side: "DEBIT", amountCents: 1_001n },
          { accountId: account.id, side: "CREDIT", amountCents: 1_001n },
        ],
      }),
    ).rejects.toThrow(/bucket does not have enough/);
  });

  it("refuses to draw from a bucket on a checking account", async () => {
    const account = await createAccount({
      branchId,
      product: "CHECKING",
      owners: [[personId, "PRIMARY"]],
      buckets: ["Stray"],
    });
    const bucket = account.buckets[0]!;
    await fund(branchId, tellerId, account.id, 1_000n);
    await expect(
      postTransaction({
        branchId,
        kind: "BUCKET_MOVE",
        memo: "Release",
        idempotencyKey: uid(),
        createdByUserId: tellerId,
        legs: [
          { accountId: account.id, bucketId: bucket.id, side: "DEBIT", amountCents: 100n },
          { accountId: account.id, side: "CREDIT", amountCents: 100n },
        ],
      }),
    ).rejects.toThrow(/Buckets belong on savings accounts/);
  });

  it("refuses accounts that are not open", async () => {
    const frozen = await checking(0n, "FROZEN");
    await fund(branchId, tellerId, frozen.id, 5_000n);
    await expect(withdraw(frozen.id, 100n)).rejects.toThrow(/not open/);
  });

  it("refuses an account that does not exist", async () => {
    const to = await checking(0n);
    await expect(transfer("missing-account", to.id, 100n)).rejects.toThrow(/does not exist/);
  });

  it("refuses unbalanced legs before touching the database", async () => {
    const account = await checking(1_000n);
    await expect(
      postTransaction({
        branchId,
        kind: "WITHDRAWAL",
        memo: "Bad",
        idempotencyKey: uid(),
        createdByUserId: tellerId,
        legs: [
          { accountId: account.id, side: "DEBIT", amountCents: 100n },
          { glCode: "VAULT", side: "CREDIT", amountCents: 90n },
        ],
      }),
    ).rejects.toThrow(/must match/);
  });

  it("posts a repeated idempotency key once", async () => {
    const account = await checking(10_000n);
    const key = uid();
    const first = await withdraw(account.id, 1_000n, key);
    const second = await withdraw(account.id, 1_000n, key);
    expect(second.id).toBe(first.id);
    expect((await balanceOf(account.id)).balance).toBe(9_000n);
  });

  it("posts a double-submitted form once when the requests race", async () => {
    const account = await checking(10_000n);
    const key = uid();
    const results = await Promise.all([withdraw(account.id, 1_000n, key), withdraw(account.id, 1_000n, key)]);
    expect(results[0].id).toBe(results[1].id);
    const { entries } = await db.orm.public.LedgerEntry.where({ transactionId: results[0].id }).aggregate((a) => ({
      entries: a.count(),
    }));
    expect(entries).toBe(2);
    expect((await balanceOf(account.id)).balance).toBe(9_000n);
  });

  it("lets only one of two racing withdrawals through when both would overdraw", async () => {
    const account = await checking(10_000n);
    const results = await Promise.allSettled([withdraw(account.id, 6_000n), withdraw(account.id, 6_000n)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((await balanceOf(account.id)).balance).toBe(4_000n);
  });
});

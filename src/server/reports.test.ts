import { beforeAll, describe, expect, it } from "vitest";

import {
  activityByDay,
  activityByPoster,
  depositsByBranch,
  inactiveAccounts,
  largestAccounts,
  ledgerCheck,
  vaultByBranch,
} from "./reports";
import {
  createAccount,
  createBranch,
  createPerson,
  createStaff,
  fund,
  hasDatabase,
  postDirect,
  withdrawCash,
} from "./testing/fixtures";

describe.skipIf(!hasDatabase)("reports", () => {
  let main: string;
  let other: string;
  let broken: string;
  let tellerId: string;
  let checkingId: string;
  let savingsId: string;
  let frozenId: string;

  beforeAll(async () => {
    [main, other, broken] = await Promise.all([createBranch(), createBranch(), createBranch()]).then(
      (branches) => branches.map((branch) => branch.id),
    );
    tellerId = (await createStaff(main)).userId;
    const person = (await createPerson()).id;

    const checking = await createAccount({ branchId: main, product: "CHECKING", owners: [[person, "PRIMARY"]] });
    const savings = await createAccount({ branchId: main, product: "SAVINGS", owners: [[person, "PRIMARY"]] });
    const frozen = await createAccount({
      branchId: main,
      product: "CHECKING",
      owners: [[person, "PRIMARY"]],
      status: "FROZEN",
    });
    [checkingId, savingsId, frozenId] = [checking.id, savings.id, frozen.id];
    await fund(main, tellerId, checking.id, 10_000n);
    await fund(main, tellerId, savings.id, 5_000n);
    await fund(main, tellerId, frozen.id, 700n);
    await withdrawCash(main, tellerId, checking.id, 1_500n);

    const elsewhere = await createAccount({ branchId: other, product: "CHECKING", owners: [[person, "PRIMARY"]] });
    await fund(other, tellerId, elsewhere.id, 2_000n);

    // Writes that postTransaction would refuse, for the ledger check to find.
    const short = await createAccount({ branchId: broken, product: "CHECKING", owners: [[person, "PRIMARY"]] });
    await postDirect(broken, tellerId, [
      { glCode: "VAULT", side: "DEBIT", amountCents: 100n },
      { accountId: short.id, side: "CREDIT", amountCents: 90n },
    ]);
    const overdrawn = await createAccount({ branchId: broken, product: "CHECKING", owners: [[person, "PRIMARY"]] });
    await withdrawCash(broken, tellerId, overdrawn.id, 500n);
    const bucketed = await createAccount({
      branchId: broken,
      product: "SAVINGS",
      owners: [[person, "PRIMARY"]],
      buckets: ["Trip"],
    });
    await postDirect(broken, tellerId, [
      { accountId: bucketed.id, bucketId: bucketed.buckets[0]!.id, side: "DEBIT", amountCents: 300n },
      { accountId: bucketed.id, side: "CREDIT", amountCents: 300n },
    ]);
  });

  it("totals deposits by product for one branch", async () => {
    const rows = await depositsByBranch({ branchId: main });
    expect(rows.map(({ product, accounts, balance }) => ({ product, accounts, balance }))).toEqual([
      { product: "CHECKING", accounts: 2, balance: 9_200n },
      { product: "SAVINGS", accounts: 1, balance: 5_000n },
    ]);
  });

  it("shows every branch to the bank-wide scope and only one to a branch scope", async () => {
    const bank = await depositsByBranch({ branchId: null });
    const ids = new Set(bank.map((row) => row.branchId));
    expect(ids.has(main) && ids.has(other)).toBe(true);
    const branch = await depositsByBranch({ branchId: other });
    expect(branch.map(({ branchId, balance }) => ({ branchId, balance }))).toEqual([
      { branchId: other, balance: 2_000n },
    ]);
  });

  it("works out the vault position from cash in and out", async () => {
    expect(await vaultByBranch({ branchId: main })).toEqual([
      expect.objectContaining({ branchId: main, cashIn: 15_700n, cashOut: 1_500n, position: 14_200n }),
    ]);
  });

  it("counts today's activity by kind and by who posted it", async () => {
    const byDay = await activityByDay({ branchId: main });
    expect(byDay.map(({ kind, count, amount }) => ({ kind, count, amount }))).toEqual([
      { kind: "OPENING", count: 3, amount: 15_700n },
      { kind: "WITHDRAWAL", count: 1, amount: 1_500n },
    ]);
    expect(new Set(byDay.map((row) => row.day)).size).toBe(1);
    expect(await activityByPoster({ branchId: main })).toEqual([
      expect.objectContaining({ userId: tellerId, role: "TELLER", count: 4, amount: 17_200n }),
    ]);
  });

  it("ranks open accounts by balance and lists the rest separately", async () => {
    const largest = await largestAccounts({ branchId: main });
    expect(largest.map(({ id, balance }) => ({ id, balance }))).toEqual([
      { id: checkingId, balance: 8_500n },
      { id: savingsId, balance: 5_000n },
    ]);
    expect((await inactiveAccounts({ branchId: main })).map(({ id, status }) => ({ id, status }))).toEqual([
      { id: frozenId, status: "FROZEN" },
    ]);
  });

  it("finds nothing wrong in a clean branch", async () => {
    const check = await ledgerCheck({ branchId: main });
    expect(check).toMatchObject({ debits: 17_200n, credits: 17_200n, unbalanced: [], overdrawn: [], negativeBuckets: [] });
  });

  it("finds an unbalanced transaction, an overdrawn account, and a bucket below zero", async () => {
    const check = await ledgerCheck({ branchId: broken });
    expect(check.unbalanced).toEqual([expect.objectContaining({ debits: 100n, credits: 90n })]);
    expect(check.overdrawn.map((row) => row.balance)).toEqual([-500n]);
    expect(check.negativeBuckets).toEqual([expect.objectContaining({ name: "Trip", balance: -300n })]);
  });
});

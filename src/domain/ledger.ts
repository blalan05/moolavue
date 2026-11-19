// Customer deposits are liabilities. A credit increases what the bank owes
// the member. A debit decreases it. The vault is the asset side: a deposit
// debits the vault and credits the member, and the two sides are equal.

export type EntrySide = "DEBIT" | "CREDIT";

export type Leg = {
  accountId?: string;
  bucketId?: string;
  glCode?: "VAULT";
  side: EntrySide;
  amountCents: bigint;
};

export function assertBalanced(legs: Leg[]) {
  if (legs.length < 2) throw new Error("A transaction needs at least two entries.");
  let debit = 0n;
  let credit = 0n;
  for (const leg of legs) {
    if (leg.amountCents <= 0n) throw new Error("Entry amounts must be positive.");
    if (leg.side === "DEBIT") debit += leg.amountCents;
    else credit += leg.amountCents;
    if (leg.accountId && leg.glCode) {
      throw new Error("An entry cannot name both a member account and the vault.");
    }
    if (!leg.accountId && leg.glCode !== "VAULT") {
      throw new Error("An entry must name a member account or the vault.");
    }
    if (leg.bucketId && !leg.accountId) {
      throw new Error("A bucket entry must name its account.");
    }
  }
  if (debit !== credit) throw new Error("Debits and credits must match.");
}

export type FoldedBalance = { balance: bigint; allocated: bigint };

export function foldEntries(
  entries: { bucketId: string | null; side: EntrySide; amountCents: bigint }[],
): FoldedBalance {
  let balance = 0n;
  let allocated = 0n;
  for (const entry of entries) {
    const signed = entry.side === "CREDIT" ? entry.amountCents : -entry.amountCents;
    balance += signed;
    if (entry.bucketId) allocated += signed;
  }
  return { balance, allocated };
}

export function availableOf(folded: FoldedBalance): bigint {
  return folded.balance - folded.allocated;
}

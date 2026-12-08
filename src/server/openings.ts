import "server-only";

import { makeAccountNumber } from "../domain/account-number";
import { db, isUnique, lockKey, type Tx } from "./db";
import { postWithin } from "./ledger";

export type OwnerRole = "PRIMARY" | "JOINT" | "CUSTODIAN" | "MINOR" | "SIGNER";

export type Opening = {
  branchId: string;
  product: "CHECKING" | "SAVINGS";
  nickname: string | null;
  amountCents: bigint;
  memo: string;
  idempotencyKey: string;
  createdByUserId: string;
  organizationId?: string;
};

// Creates the account, its owners, and the opening deposit in one database
// transaction, so a failed deposit leaves no empty account behind. The
// idempotency key is locked first so a double submit opens one account.
export async function openWithDeposit(opening: Opening, owners: (tx: Tx) => Promise<[string, OwnerRole][]>) {
  try {
    return await db.transaction(async (tx) => {
      await lockKey(tx, opening.idempotencyKey, 1);
      const replay = await tx.orm.public.Transaction.where({ idempotencyKey: opening.idempotencyKey })
        .include("entries", (entries) => entries.where((e) => e.accountId.isNotNull()).select("accountId"))
        .first();
      if (replay) return replay.entries[0]?.accountId ?? null;

      const branch = await tx.orm.public.Branch.firstOrThrow({ id: opening.branchId });
      let number = makeAccountNumber(branch.code);
      while (await tx.orm.public.BankAccount.where({ number }).select("id").first()) {
        number = makeAccountNumber(branch.code);
      }
      const ownerList = await owners(tx);
      const account = await tx.orm.public.BankAccount.create({
        branchId: branch.id,
        product: opening.product,
        number,
        nickname: opening.nickname,
        organizationId: opening.organizationId ?? null,
        owners: (rows) => rows.create(ownerList.map(([personId, role]) => ({ personId, role }))),
      });
      await postWithin(tx, {
        branchId: branch.id,
        kind: "OPENING",
        memo: opening.memo,
        idempotencyKey: opening.idempotencyKey,
        createdByUserId: opening.createdByUserId,
        legs: [
          { glCode: "VAULT", side: "DEBIT", amountCents: opening.amountCents },
          { accountId: account.id, side: "CREDIT", amountCents: opening.amountCents },
        ],
      });
      return account.id;
    });
  } catch (error) {
    if (isUnique(error)) {
      const replay = await db.orm.public.Transaction.where({ idempotencyKey: opening.idempotencyKey }).first();
      if (replay) return null;
    }
    throw error;
  }
}

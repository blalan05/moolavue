import "server-only";

import { makeAccountNumber } from "../domain/account-number";
import type { Prisma } from "../generated/prisma/client";
import { isUnique, postWithin } from "./ledger";
import { prisma } from "./prisma";

type Tx = Prisma.TransactionClient;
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
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${opening.idempotencyKey}), 1)`;
      const replay = await tx.transaction.findUnique({
        where: { idempotencyKey: opening.idempotencyKey },
        include: { entries: { where: { accountId: { not: null } }, select: { accountId: true } } },
      });
      if (replay) return replay.entries[0]?.accountId ?? null;

      const branch = await tx.branch.findUniqueOrThrow({ where: { id: opening.branchId } });
      let number = makeAccountNumber(branch.code);
      while (await tx.bankAccount.findUnique({ where: { number }, select: { id: true } })) {
        number = makeAccountNumber(branch.code);
      }
      const ownerList = await owners(tx);
      const account = await tx.bankAccount.create({
        data: {
          branchId: branch.id,
          product: opening.product,
          number,
          nickname: opening.nickname,
          organizationId: opening.organizationId ?? null,
          owners: { create: ownerList.map(([personId, role]) => ({ personId, role })) },
        },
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
      const replay = await prisma.transaction.findUnique({ where: { idempotencyKey: opening.idempotencyKey } });
      if (replay) return null;
    }
    throw error;
  }
}

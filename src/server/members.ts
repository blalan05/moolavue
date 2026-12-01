import "server-only";
import { markSafeError } from "@solidjs/web";

import { assertCanDebit } from "./access";
import { auth } from "./auth";
import { ageOn, type NewPerson } from "./forms";
import type { Prisma } from "../generated/prisma/client";
import { postTransaction } from "./ledger";
import { openWithDeposit, type Opening } from "./openings";
import { debitOrRequest } from "./organizations";
import { prisma } from "./prisma";
import { csvForAccounts, postingsFor } from "./statements";

type Tx = Prisma.TransactionClient;

export type NewAddress = { line1: string; line2: string; city: string; state: string; postalCode: string };

export async function createMember(person: NewPerson, address: NewAddress) {
  const same = await prisma.person.findFirst({
    where: {
      firstName: { equals: person.firstName, mode: "insensitive" },
      lastName: { equals: person.lastName, mode: "insensitive" },
      dateOfBirth: person.dateOfBirth,
      taxIdLast4: person.taxIdLast4,
    },
    select: { id: true },
  });
  if (same) {
    throw markSafeError(new Error("Someone with that name, birth date, and tax ID is already a member. Search for them."));
  }
  return prisma.person.create({
    data: {
      ...person,
      addresses: {
        create: { kind: "RESIDENTIAL", isPrimary: true, ...address, line2: address.line2 || null },
      },
    },
  });
}

// Money moves between accounts with the same kind of owner: a person's own
// accounts, or one organization's.
export async function assertSameOwner(fromAccountId: string, toAccountId: string) {
  const accounts = await prisma.bankAccount.findMany({
    where: { id: { in: [fromAccountId, toAccountId] } },
    select: { organizationId: true },
  });
  if (accounts.length === 2 && accounts[0]!.organizationId !== accounts[1]!.organizationId) {
    throw markSafeError(
      new Error("Business and personal money stay separate. Transfer between accounts with the same owner."),
    );
  }
}

async function requirePerson(personId: string) {
  const person = await prisma.person.findUnique({ where: { id: personId } });
  if (!person) throw markSafeError(new Error("No member with that id."));
  return person;
}

async function requireOwnedAccount(memberId: string, accountId: string) {
  const owner = accountId
    ? await prisma.accountOwner.findUnique({
        where: { accountId_personId: { accountId, personId: memberId } },
        include: { account: true },
      })
    : null;
  if (!owner) throw markSafeError(new Error("Choose one of this member's accounts."));
  return owner.account;
}

export async function openAccountFor(memberId: string, opening: Opening) {
  await requirePerson(memberId);
  return openWithDeposit(opening, async () => [[memberId, "PRIMARY"]]);
}

export async function openChildAccount(custodianId: string, child: NewPerson, opening: Opening, today = new Date()) {
  const custodian = await requirePerson(custodianId);
  if (ageOn(child.dateOfBirth, today) >= 18) {
    throw markSafeError(new Error("A child account is for someone under 18. Open a regular account instead."));
  }
  if (ageOn(custodian.dateOfBirth, today) < 18) {
    throw markSafeError(new Error("The custodian must be an adult."));
  }
  return openWithDeposit(opening, async (tx) => {
    const created = await tx.person.create({ data: child });
    const households = await tx.householdMember.findMany({
      where: { personId: custodianId, role: { in: ["PRIMARY", "SPOUSE"] } },
      select: { householdId: true },
    });
    if (households.length > 0) {
      await tx.householdMember.createMany({
        data: households.map((household) => ({
          householdId: household.householdId,
          personId: created.id,
          role: "CHILD" as const,
        })),
      });
    }
    return [
      [created.id, "MINOR"],
      [custodianId, "CUSTODIAN"],
    ];
  });
}

export async function addCoOwner(
  memberId: string,
  accountId: string,
  role: "JOINT" | "CUSTODIAN",
  who: { personId: string } | { newPerson: NewPerson },
) {
  const account = await requireOwnedAccount(memberId, accountId);
  if (account.status === "CLOSED") throw markSafeError(new Error("That account is closed."));
  if (account.organizationId) {
    throw markSafeError(new Error("Signers on an organization's account are managed from the organization's page."));
  }
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${accountId}), 0)`;
    let personId: string;
    if ("personId" in who) {
      const person = await tx.person.findUnique({ where: { id: who.personId }, select: { id: true } });
      if (!person) throw markSafeError(new Error("Choose a person from the search results."));
      const already = await tx.accountOwner.findUnique({
        where: { accountId_personId: { accountId, personId: person.id } },
      });
      if (already) throw markSafeError(new Error("That person already owns this account."));
      personId = person.id;
    } else {
      const { firstName, lastName, dateOfBirth, taxIdLast4 } = who.newPerson;
      const resubmit = await tx.accountOwner.findFirst({
        where: { accountId, person: { firstName, lastName, dateOfBirth, taxIdLast4 } },
      });
      if (resubmit) return;
      personId = (await tx.person.create({ data: who.newPerson })).id;
    }
    await tx.accountOwner.create({ data: { accountId, personId, role } });
  });
}

export async function setAccountFrozen(memberId: string, accountId: string, frozen: boolean) {
  const account = await requireOwnedAccount(memberId, accountId);
  if (account.status === "CLOSED") throw markSafeError(new Error("That account is closed."));
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${accountId}), 0)`;
    await tx.bankAccount.updateMany({
      where: { id: accountId, status: { in: ["OPEN", "FROZEN"] } },
      data: { status: frozen ? "FROZEN" : "OPEN" },
    });
  });
}

export async function setLoginEnabled(memberId: string, enabled: boolean, actingUserId: string) {
  const person = await requirePerson(memberId);
  if (!person.userId) throw markSafeError(new Error("This member has no online login."));
  if (person.userId === actingUserId) throw markSafeError(new Error("You cannot turn off your own login."));
  await prisma.$transaction([
    prisma.person.update({
      where: { id: person.id },
      data: { loginDisabledAt: enabled ? null : new Date() },
    }),
    ...(enabled ? [] : [prisma.session.deleteMany({ where: { userId: person.userId } })]),
  ]);
}

const PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";

function temporaryPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((byte) => PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8).join("")}`;
}

// Sets a temporary password for staff to hand to the member, and signs the
// member out everywhere. Returns the password; it is not stored in the clear.
export async function resetMemberPassword(memberId: string, actingUserId: string) {
  const person = await requirePerson(memberId);
  if (!person.userId) throw markSafeError(new Error("This member has no online login."));
  if (person.userId === actingUserId) throw markSafeError(new Error("Change your own password from your profile."));
  const credential = await prisma.account.findFirst({
    where: { userId: person.userId, providerId: "credential" },
    select: { id: true },
  });
  if (!credential) throw markSafeError(new Error("This login has no password to reset."));
  const password = temporaryPassword();
  const context = await auth.$context;
  const hash = await context.password.hash(password);
  await prisma.$transaction([
    prisma.account.update({ where: { id: credential.id }, data: { password: hash } }),
    prisma.session.deleteMany({ where: { userId: person.userId } }),
  ]);
  return password;
}

type HouseholdRole = "PRIMARY" | "SPOUSE" | "CHILD" | "OTHER";

async function requireHouseholdOf(memberId: string, householdId: string, tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${householdId}), 2)`;
  const membership = await tx.householdMember.findUnique({
    where: { householdId_personId: { householdId, personId: memberId } },
  });
  if (!membership) throw markSafeError(new Error("Choose one of this member's households."));
}

async function assertKeepsPrimary(tx: Tx, householdId: string) {
  const members = await tx.householdMember.findMany({ where: { householdId }, select: { role: true } });
  if (members.length > 0 && !members.some((member) => member.role === "PRIMARY")) {
    throw markSafeError(new Error("A household needs a primary member. Make someone else primary first."));
  }
}

export async function createHousehold(memberId: string, name: string) {
  await requirePerson(memberId);
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 60) throw markSafeError(new Error("Name the household, up to 60 characters."));
  return prisma.household.create({
    data: { name: clean, members: { create: { personId: memberId, role: "PRIMARY" } } },
  });
}

export async function addHouseholdMember(memberId: string, householdId: string, personId: string, role: HouseholdRole) {
  await prisma.$transaction(async (tx) => {
    await requireHouseholdOf(memberId, householdId, tx);
    const person = await tx.person.findUnique({ where: { id: personId }, select: { id: true } });
    if (!person) throw markSafeError(new Error("Choose a person from the search results."));
    const already = await tx.householdMember.findUnique({
      where: { householdId_personId: { householdId, personId } },
    });
    if (already) throw markSafeError(new Error("That person is already in this household."));
    await tx.householdMember.create({ data: { householdId, personId, role } });
  });
}

export async function setHouseholdRole(memberId: string, householdId: string, personId: string, role: HouseholdRole) {
  await prisma.$transaction(async (tx) => {
    await requireHouseholdOf(memberId, householdId, tx);
    const updated = await tx.householdMember.updateMany({ where: { householdId, personId }, data: { role } });
    if (updated.count === 0) throw markSafeError(new Error("That person is not in this household."));
    await assertKeepsPrimary(tx, householdId);
  });
}

// Removing the last member deletes the household.
export async function removeHouseholdMember(memberId: string, householdId: string, personId: string) {
  await prisma.$transaction(async (tx) => {
    await requireHouseholdOf(memberId, householdId, tx);
    await tx.householdMember.deleteMany({ where: { householdId, personId } });
    const left = await tx.householdMember.count({ where: { householdId } });
    if (left === 0) await tx.household.delete({ where: { id: householdId } });
    else await assertKeepsPrimary(tx, householdId);
  });
}

export async function postCashFor(
  memberId: string,
  input: {
    accountId: string;
    direction: "deposit" | "withdrawal";
    amountCents: bigint;
    memo: string;
    idempotencyKey: string;
    createdByUserId: string;
  },
) {
  const account = await requireOwnedAccount(memberId, input.accountId);
  const { accountId, amountCents } = input;
  const post = {
    branchId: account.branchId,
    memo: input.memo,
    idempotencyKey: input.idempotencyKey,
    createdByUserId: input.createdByUserId,
  };
  if (input.direction === "deposit") {
    await postTransaction({
      ...post,
      kind: "DEPOSIT",
      legs: [
        { glCode: "VAULT", side: "DEBIT", amountCents },
        { accountId, side: "CREDIT", amountCents },
      ],
    });
    return { status: "posted" as const };
  }
  await assertCanDebit(memberId, account.id);
  return debitOrRequest({
    kind: "WITHDRAWAL",
    requestedById: memberId,
    fromAccountId: accountId,
    amountCents,
    post: {
      ...post,
      kind: "WITHDRAWAL",
      legs: [
        { accountId, side: "DEBIT", amountCents },
        { glCode: "VAULT", side: "CREDIT", amountCents },
      ],
    },
  });
}

export async function transferBetween(
  memberId: string,
  input: {
    fromAccountId: string;
    toAccountId: string;
    amountCents: bigint;
    memo: string;
    idempotencyKey: string;
    createdByUserId: string;
  },
) {
  if (input.fromAccountId === input.toAccountId) {
    throw markSafeError(new Error("Choose two different accounts."));
  }
  await assertCanDebit(memberId, input.fromAccountId);
  const from = await requireOwnedAccount(memberId, input.fromAccountId);
  await requireOwnedAccount(memberId, input.toAccountId);
  await assertSameOwner(input.fromAccountId, input.toAccountId);
  return debitOrRequest({
    kind: "TRANSFER",
    requestedById: memberId,
    fromAccountId: input.fromAccountId,
    toAccountId: input.toAccountId,
    amountCents: input.amountCents,
    post: {
      branchId: from.branchId,
      kind: "TRANSFER",
      memo: input.memo,
      idempotencyKey: input.idempotencyKey,
      createdByUserId: input.createdByUserId,
      legs: [
        { accountId: input.fromAccountId, side: "DEBIT", amountCents: input.amountCents },
        { accountId: input.toAccountId, side: "CREDIT", amountCents: input.amountCents },
      ],
    },
  });
}

export async function transactionsCsv(memberId: string, accountIds: string[]) {
  const unique = [...new Set(accountIds)];
  if (unique.length === 0) throw markSafeError(new Error("Choose at least one account."));
  return csvForAccounts(await Promise.all(unique.map((id) => requireOwnedAccount(memberId, id))));
}

// One of the member's accounts with its owners and its most recent postings,
// newest first.
export async function accountActivity(memberId: string, accountId: string, limit = 50) {
  await requireOwnedAccount(memberId, accountId);
  const [account, postings] = await Promise.all([
    prisma.bankAccount.findUniqueOrThrow({
      where: { id: accountId },
      include: {
        branch: { select: { name: true } },
        owners: { include: { person: { select: { id: true, firstName: true, lastName: true } } } },
      },
    }),
    postingsFor([accountId]),
  ]);
  return { account, total: postings.length, postings: postings.slice(-limit).reverse() };
}

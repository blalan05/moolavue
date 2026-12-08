import "server-only";
import { and } from "@prisma/orm-postgres/orm-client";
import { markSafeError } from "@solidjs/web";

import { fromDay, toDay } from "../domain/format";
import { assertCanDebit } from "./access";
import { auth } from "./auth";
import { db, likeText, lockKey, type Tx } from "./db";
import { ageOn, type NewPerson } from "./forms";
import { postTransaction } from "./ledger";
import { openWithDeposit, type Opening } from "./openings";
import { debitOrRequest } from "./organizations";
import { csvForAccounts, postingsFor } from "./statements";

export type NewAddress = { line1: string; line2: string; city: string; state: string; postalCode: string };

function personRow(person: NewPerson) {
  return { ...person, dateOfBirth: toDay(person.dateOfBirth) };
}

export async function createMember(person: NewPerson, address: NewAddress) {
  const same = await db.orm.public.Person.where((p) => p.firstName.ilike(likeText(person.firstName)))
    .where((p) => p.lastName.ilike(likeText(person.lastName)))
    .where({ dateOfBirth: toDay(person.dateOfBirth), taxIdLast4: person.taxIdLast4 })
    .select("id")
    .first();
  if (same) {
    throw markSafeError(new Error("Someone with that name, birth date, and tax ID is already a member. Search for them."));
  }
  return db.orm.public.Person.create({
    ...personRow(person),
    addresses: (rows) =>
      rows.create([{ kind: "RESIDENTIAL", isPrimary: true, ...address, line2: address.line2 || null }]),
  });
}

// Money moves between accounts with the same kind of owner: a person's own
// accounts, or one organization's.
export async function assertSameOwner(fromAccountId: string, toAccountId: string) {
  const accounts = await db.orm.public.BankAccount.where((a) => a.id.in([fromAccountId, toAccountId]))
    .select("organizationId")
    .all();
  if (accounts.length === 2 && accounts[0]!.organizationId !== accounts[1]!.organizationId) {
    throw markSafeError(
      new Error("Business and personal money stay separate. Transfer between accounts with the same owner."),
    );
  }
}

async function requirePerson(personId: string) {
  const person = await db.orm.public.Person.first({ id: personId });
  if (!person) throw markSafeError(new Error("No member with that id."));
  return person;
}

async function requireOwnedAccount(memberId: string, accountId: string) {
  const owner = accountId
    ? await db.orm.public.AccountOwner.where({ accountId, personId: memberId }).include("account").first()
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
  if (ageOn(fromDay(custodian.dateOfBirth), today) < 18) {
    throw markSafeError(new Error("The custodian must be an adult."));
  }
  return openWithDeposit(opening, async (tx) => {
    const created = await tx.orm.public.Person.create(personRow(child));
    const households = await tx.orm.public.HouseholdMember.where({ personId: custodianId })
      .where((m) => m.role.in(["PRIMARY", "SPOUSE"]))
      .select("householdId")
      .all();
    if (households.length > 0) {
      await tx.orm.public.HouseholdMember.createAndCount(
        households.map((household) => ({
          householdId: household.householdId,
          personId: created.id,
          role: "CHILD" as const,
        })),
      );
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
  await db.transaction(async (tx) => {
    await lockKey(tx, accountId, 0);
    let personId: string;
    if ("personId" in who) {
      const person = await tx.orm.public.Person.where({ id: who.personId }).select("id").first();
      if (!person) throw markSafeError(new Error("Choose a person from the search results."));
      const already = await tx.orm.public.AccountOwner.where({ accountId, personId: person.id }).first();
      if (already) throw markSafeError(new Error("That person already owns this account."));
      personId = person.id;
    } else {
      const { firstName, lastName, dateOfBirth, taxIdLast4 } = who.newPerson;
      const resubmit = await tx.orm.public.AccountOwner.where({ accountId })
        .where((o) =>
          o.person.some((p) =>
            and(
              p.firstName.eq(firstName),
              p.lastName.eq(lastName),
              p.dateOfBirth.eq(toDay(dateOfBirth)),
              p.taxIdLast4.eq(taxIdLast4),
            ),
          ),
        )
        .first();
      if (resubmit) return;
      personId = (await tx.orm.public.Person.create(personRow(who.newPerson))).id;
    }
    await tx.orm.public.AccountOwner.create({ accountId, personId, role });
  });
}

export async function setAccountFrozen(memberId: string, accountId: string, frozen: boolean) {
  const account = await requireOwnedAccount(memberId, accountId);
  if (account.status === "CLOSED") throw markSafeError(new Error("That account is closed."));
  await db.transaction(async (tx) => {
    await lockKey(tx, accountId, 0);
    await tx.orm.public.BankAccount.where({ id: accountId })
      .where((a) => a.status.in(["OPEN", "FROZEN"]))
      .updateAndCount({ status: frozen ? "FROZEN" : "OPEN" });
  });
}

export async function setLoginEnabled(memberId: string, enabled: boolean, actingUserId: string) {
  const person = await requirePerson(memberId);
  const userId = person.userId;
  if (!userId) throw markSafeError(new Error("This member has no online login."));
  if (userId === actingUserId) throw markSafeError(new Error("You cannot turn off your own login."));
  await db.transaction(async (tx) => {
    await tx.orm.public.Person.where({ id: person.id }).update({ loginDisabledAt: enabled ? null : new Date() });
    if (!enabled) await tx.orm.public.Session.where({ userId }).deleteAndCount();
  });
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
  const userId = person.userId;
  if (!userId) throw markSafeError(new Error("This member has no online login."));
  if (userId === actingUserId) throw markSafeError(new Error("Change your own password from your profile."));
  const credential = await db.orm.public.Account.where({ userId, providerId: "credential" }).select("id").first();
  if (!credential) throw markSafeError(new Error("This login has no password to reset."));
  const password = temporaryPassword();
  const context = await auth.$context;
  const hash = await context.password.hash(password);
  await db.transaction(async (tx) => {
    await tx.orm.public.Account.where({ id: credential.id }).update({ password: hash });
    await tx.orm.public.Session.where({ userId }).deleteAndCount();
  });
  return password;
}

type HouseholdRole = "PRIMARY" | "SPOUSE" | "CHILD" | "OTHER";

async function requireHouseholdOf(memberId: string, householdId: string, tx: Tx) {
  await lockKey(tx, householdId, 2);
  const membership = await tx.orm.public.HouseholdMember.where({ householdId, personId: memberId }).first();
  if (!membership) throw markSafeError(new Error("Choose one of this member's households."));
}

async function assertKeepsPrimary(tx: Tx, householdId: string) {
  const members = await tx.orm.public.HouseholdMember.where({ householdId }).select("role").all();
  if (members.length > 0 && !members.some((member) => member.role === "PRIMARY")) {
    throw markSafeError(new Error("A household needs a primary member. Make someone else primary first."));
  }
}

export async function createHousehold(memberId: string, name: string) {
  await requirePerson(memberId);
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 60) throw markSafeError(new Error("Name the household, up to 60 characters."));
  return db.orm.public.Household.create({
    name: clean,
    members: (rows) => rows.create([{ personId: memberId, role: "PRIMARY" }]),
  });
}

export async function addHouseholdMember(memberId: string, householdId: string, personId: string, role: HouseholdRole) {
  await db.transaction(async (tx) => {
    await requireHouseholdOf(memberId, householdId, tx);
    const person = await tx.orm.public.Person.where({ id: personId }).select("id").first();
    if (!person) throw markSafeError(new Error("Choose a person from the search results."));
    const already = await tx.orm.public.HouseholdMember.where({ householdId, personId }).first();
    if (already) throw markSafeError(new Error("That person is already in this household."));
    await tx.orm.public.HouseholdMember.create({ householdId, personId, role });
  });
}

export async function setHouseholdRole(memberId: string, householdId: string, personId: string, role: HouseholdRole) {
  await db.transaction(async (tx) => {
    await requireHouseholdOf(memberId, householdId, tx);
    const updated = await tx.orm.public.HouseholdMember.where({ householdId, personId }).updateAndCount({ role });
    if (updated === 0) throw markSafeError(new Error("That person is not in this household."));
    await assertKeepsPrimary(tx, householdId);
  });
}

// Removing the last member deletes the household.
export async function removeHouseholdMember(memberId: string, householdId: string, personId: string) {
  await db.transaction(async (tx) => {
    await requireHouseholdOf(memberId, householdId, tx);
    await tx.orm.public.HouseholdMember.where({ householdId, personId }).deleteAndCount();
    const { left } = await tx.orm.public.HouseholdMember.where({ householdId }).aggregate((a) => ({ left: a.count() }));
    if (left === 0) await tx.orm.public.Household.where({ id: householdId }).delete();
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
    db.orm.public.BankAccount.include("branch", (branch) => branch.select("name"))
      .include("owners", (owners) =>
        owners.include("person", (person) => person.select("id", "firstName", "lastName")),
      )
      .firstOrThrow({ id: accountId }),
    postingsFor([accountId]),
  ]);
  return { account, total: postings.length, postings: postings.slice(-limit).reverse() };
}

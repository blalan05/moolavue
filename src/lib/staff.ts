import { markSafeError } from "@solidjs/web";
import { formAction, query } from "@solidjs/router";

import { makeAccountNumber } from "../domain/account-number";
import { formatDay } from "../domain/format";
import { householdRoleLabel, productLabel, roleLabel, staffRoleLabel } from "../domain/labels";
import { requireStaff } from "../server/access";
import { readAmount, readIdempotencyKey, readMemo } from "../server/forms";
import { balancesFor, postTransaction } from "../server/ledger";
import { prisma } from "../server/prisma";

export const searchPeople = query(async (term: string) => {
  "use server";
  await requireStaff();
  const queryText = term.trim();
  const people = await prisma.person.findMany({
    where: queryText
      ? {
          OR: [
            { lastName: { contains: queryText, mode: "insensitive" } },
            { firstName: { contains: queryText, mode: "insensitive" } },
            { email: { contains: queryText, mode: "insensitive" } },
          ],
        }
      : {},
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    take: 20,
    select: { id: true, firstName: true, lastName: true, email: true, dateOfBirth: true },
  });
  return people.map((person) => ({
    id: person.id,
    name: `${person.firstName} ${person.lastName}`,
    email: person.email,
    dateOfBirth: formatDay(person.dateOfBirth),
  }));
}, "people");

export const getStaffPerson = query(async (personId: string) => {
  "use server";
  const viewer = await requireStaff();
  const person = await prisma.person.findUnique({
    where: { id: personId },
    include: {
      addresses: { orderBy: { kind: "asc" } },
      households: { include: { household: true } },
      ownerships: {
        include: {
          account: {
            include: {
              owners: { include: { person: { select: { firstName: true, lastName: true } } } },
            },
          },
        },
      },
    },
  });
  if (!person) throw markSafeError(new Error("No member with that id."));
  const accountIds = person.ownerships.map((ownership) => ownership.accountId);
  const balances = await balancesFor(accountIds);
  return {
    id: person.id,
    name: `${person.firstName} ${person.lastName}`,
    email: person.email,
    phone: person.phone,
    dateOfBirth: formatDay(person.dateOfBirth),
    taxIdLast4: person.taxIdLast4,
    hasLogin: person.userId !== null,
    staffBranch: viewer.staff.branchName,
    staffRole: staffRoleLabel(viewer.staff.role),
    households: person.households.map((membership) => ({
      name: membership.household.name,
      role: householdRoleLabel(membership.role),
    })),
    addresses: person.addresses.map((address) => ({
      id: address.id,
      kind: address.kind === "RESIDENTIAL" ? "Residential" : "Mailing",
      line: [address.line1, address.line2, `${address.city}, ${address.state} ${address.postalCode}`]
        .filter((part): part is string => !!part)
        .join(", "),
    })),
    accounts: person.ownerships.map((ownership) => {
      const money = balances.get(ownership.accountId) ?? { balance: 0n, available: 0n };
      return {
        id: ownership.account.id,
        number: ownership.account.number,
        nickname: ownership.account.nickname,
        product: productLabel(ownership.account.product),
        status: ownership.account.status,
        role: roleLabel(ownership.role),
        balance: money.balance.toString(),
        available: money.available.toString(),
        owners: ownership.account.owners.map(
          (owner) => `${owner.person.firstName} ${owner.person.lastName} (${roleLabel(owner.role)})`,
        ),
      };
    }),
  };
}, "staff-person");

export const openAccount = formAction(async (personId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  const product = String(form.get("product") ?? "");
  if (product !== "CHECKING" && product !== "SAVINGS") {
    throw markSafeError(new Error("Choose checking or savings."));
  }
  const nickname = String(form.get("nickname") ?? "").trim().replace(/\s+/g, " ");
  if (nickname.length > 40) throw markSafeError(new Error("Keep the nickname to 40 characters."));
  const amount = readAmount(form.get("amount"));
  const memo = readMemo(form.get("memo"));
  const idempotencyKey = readIdempotencyKey(form.get("idempotencyKey"));
  const person = await prisma.person.findUnique({ where: { id: personId } });
  if (!person) throw markSafeError(new Error("No member with that id."));
  const already = await prisma.transaction.findUnique({ where: { idempotencyKey } });
  if (already) return;

  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: viewer.staff.branchId } });
  let createdId: string | undefined;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const created = await prisma.bankAccount.create({
        data: {
          branchId: branch.id,
          product,
          number: makeAccountNumber(branch.code),
          nickname: nickname || null,
          owners: { create: { personId, role: "PRIMARY" } },
        },
      });
      createdId = created.id;
      break;
    } catch (error) {
      if (!isUnique(error) || attempt === 4) throw error;
    }
  }
  if (!createdId) throw new Error("Could not assign an account number.");
  await postTransaction({
    branchId: branch.id,
    kind: "OPENING",
    memo,
    idempotencyKey,
    createdByUserId: viewer.userId,
    legs: [
      { glCode: "VAULT", side: "DEBIT", amountCents: amount },
      { accountId: createdId, side: "CREDIT", amountCents: amount },
    ],
  });
});

export const postCash = formAction(async (accountId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  const direction = String(form.get("direction") ?? "");
  if (direction !== "deposit" && direction !== "withdrawal") {
    throw markSafeError(new Error("Choose a deposit or a withdrawal."));
  }
  const account = await prisma.bankAccount.findUnique({ where: { id: accountId } });
  if (!account) throw markSafeError(new Error("That account does not exist."));
  const amount = readAmount(form.get("amount"));
  await postTransaction({
    branchId: account.branchId,
    kind: direction === "deposit" ? "DEPOSIT" : "WITHDRAWAL",
    memo: readMemo(form.get("memo")),
    idempotencyKey: readIdempotencyKey(form.get("idempotencyKey")),
    createdByUserId: viewer.userId,
    legs:
      direction === "deposit"
        ? [
            { glCode: "VAULT", side: "DEBIT", amountCents: amount },
            { accountId, side: "CREDIT", amountCents: amount },
          ]
        : [
            { accountId, side: "DEBIT", amountCents: amount },
            { glCode: "VAULT", side: "CREDIT", amountCents: amount },
          ],
  });
});

function isUnique(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002";
}

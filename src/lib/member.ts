import { and } from "@prisma/orm-postgres/orm-client";
import { markSafeError } from "@solidjs/web";
import { formAction, query } from "@solidjs/router";

import { formatDay, formatStamp } from "../domain/format";
import { productLabel, roleLabel, householdRoleLabel, txKindLabel } from "../domain/labels";
import { accountsForPerson, assertCanDebit, canDebit, requirePerson } from "../server/access";
import { auth } from "../server/auth";
import { readAmount, readIdempotencyKey, readMailingAddress, readMemo, readSecurityAnswers } from "../server/forms";
import { applySetCookies, requestEvent } from "../server/http";
import { balancesFor, postTransaction } from "../server/ledger";
import { assertSameOwner } from "../server/members";
import { approvePayment, closePayment, debitOrRequest } from "../server/organizations";
import { db } from "../server/db";
import { checkLoginPassword, setPin, setSecurityAnswers } from "../server/verification";

export const getHome = query(async () => {
  "use server";
  const viewer = await requirePerson();
  const [accounts, membership] = await Promise.all([
    accountsForPerson(viewer.person.id),
    db.orm.public.HouseholdMember.where({ personId: viewer.person.id })
      .include("household", (household) =>
        household.include("members", (members) =>
          members
            .include("person", (person) => person.select("id", "firstName", "lastName"))
            .orderBy((m) => m.role.asc()),
        ),
      )
      .first(),
  ]);
  const balances = await balancesFor(accounts.map((account) => account.id));
  const household = membership?.household ?? null;
  return {
    person: viewer.person,
    household: household
      ? {
          name: household.name,
          members: household.members.map((member) => ({
            id: member.person!.id,
            name: `${member.person!.firstName} ${member.person!.lastName}`,
            role: householdRoleLabel(member.role),
          })),
        }
      : null,
    accounts: accounts.map((account) => {
      const owner = account.owners.find((item) => item.personId === viewer.person.id);
      const money = balances.get(account.id) ?? { balance: 0n, available: 0n };
      return {
        id: account.id,
        number: account.number,
        nickname: account.nickname,
        product: productLabel(account.product),
        organization: account.organization?.legalName ?? null,
        role: owner ? roleLabel(owner.role) : "",
        canMove: owner ? canDebit(owner.role) : false,
        balance: money.balance.toString(),
        available: money.available.toString(),
        branchName: account.branch!.name,
      };
    }),
  };
}, "home");

export const getAccount = query(async (accountId: string) => {
  "use server";
  const viewer = await requirePerson();
  const accounts = await accountsForPerson(viewer.person.id);
  const account = accounts.find((item) => item.id === accountId);
  if (!account) throw markSafeError(new Error("That account is not on your profile."));
  const owner = account.owners.find((item) => item.personId === viewer.person.id);
  const balances = await balancesFor(accounts.map((item) => item.id));
  const money = balances.get(account.id) ?? { balance: 0n, available: 0n };
  const bucketEntries = await db.orm.public.LedgerEntry.where((e) =>
    e.bucketId.in(account.buckets.map((bucket) => bucket.id)),
  )
    .select("bucketId", "side", "amountCents")
    .all();
  const entries = await db.orm.public.LedgerEntry.where({ accountId: account.id })
    .include("transaction")
    .orderBy((e) => e.transaction.postedAt.desc())
    .limit(20)
    .all();
  return {
    id: account.id,
    number: account.number,
    nickname: account.nickname,
    product: account.product,
    productLabel: productLabel(account.product),
    status: account.status,
    role: owner ? roleLabel(owner.role) : "",
    canMove: owner ? canDebit(owner.role) : false,
    balance: money.balance.toString(),
    available: money.available.toString(),
    branchName: account.branch!.name,
    owners: account.owners.map((item) => ({
      id: item.person!.id,
      name: `${item.person!.firstName} ${item.person!.lastName}`,
      role: roleLabel(item.role),
    })),
    buckets: account.buckets.map((bucket) => {
      const held = bucketEntries
        .filter((entry) => entry.bucketId === bucket.id)
        .reduce(
          (sum, entry) => sum + (entry.side === "CREDIT" ? entry.amountCents : -entry.amountCents),
          0n,
        );
      return { id: bucket.id, name: bucket.name, balance: held.toString() };
    }),
    entries: entries.map((entry) => ({
      id: entry.id,
      when: formatStamp(entry.transaction!.postedAt),
      kind: txKindLabel(entry.transaction!.kind),
      memo: entry.transaction!.memo,
      direction: entry.side === "CREDIT" ? "in" : "out",
      amount: entry.amountCents.toString(),
    })),
    organization: account.organization?.legalName ?? null,
    targets: accounts
      .filter(
        (item) =>
          item.id !== account.id && item.status === "OPEN" && item.organizationId === account.organizationId,
      )
      .map((item) => ({
        id: item.id,
        label: `${item.nickname ?? productLabel(item.product)} · ${item.number}`,
      })),
  };
}, "account");

export const getProfile = query(async () => {
  "use server";
  const viewer = await requirePerson();
  const person = await db.orm.public.Person.include("addresses", (addresses) =>
    addresses.orderBy((a) => a.kind.asc()),
  ).firstOrThrow({ id: viewer.person.id });
  const mailing = person.addresses.find((address) => address.kind === "MAILING");
  return {
    name: `${person.firstName} ${person.lastName}`,
    email: person.email,
    phone: person.phone,
    dateOfBirth: formatDay(person.dateOfBirth),
    taxIdLast4: person.taxIdLast4,
    addresses: person.addresses.map((address) => ({
      id: address.id,
      kind: address.kind === "RESIDENTIAL" ? "Residential" : "Mailing",
      lines: [address.line1, address.line2, `${address.city}, ${address.state} ${address.postalCode}`].filter(
        (line): line is string => !!line,
      ),
    })),
    mailing: mailing
      ? {
          line1: mailing.line1,
          line2: mailing.line2 ?? "",
          city: mailing.city,
          state: mailing.state,
          postalCode: mailing.postalCode,
        }
      : { line1: "", line2: "", city: "", state: "", postalCode: "" },
  };
}, "profile");

export const getSecurity = query(async () => {
  "use server";
  const viewer = await requirePerson();
  const [person, answers] = await Promise.all([
    db.orm.public.Person.select("verificationPinHash").firstOrThrow({ id: viewer.person.id }),
    db.orm.public.SecurityAnswer.where({ personId: viewer.person.id })
      .select("questionId")
      .orderBy((a) => a.questionId.asc())
      .all(),
  ]);
  return { hasPin: !!person.verificationPinHash, questionIds: answers.map((answer) => answer.questionId) };
}, "security");

export const setMemberPin = formAction(async (form: FormData) => {
  "use server";
  const viewer = await requirePerson();
  const pin = String(form.get("pin") ?? "");
  if (pin !== String(form.get("confirmPin") ?? "")) throw markSafeError(new Error("The two PINs do not match."));
  await checkLoginPassword(viewer.userId, String(form.get("currentPassword") ?? ""));
  await setPin(viewer.person.id, pin);
  return true;
});

export const setMemberAnswers = formAction(async (form: FormData) => {
  "use server";
  const viewer = await requirePerson();
  await checkLoginPassword(viewer.userId, String(form.get("currentPassword") ?? ""));
  await setSecurityAnswers(viewer.person.id, readSecurityAnswers(form));
  return true;
});

export const changePassword = formAction(async (form: FormData) => {
  "use server";
  await requirePerson();
  const newPassword = String(form.get("newPassword") ?? "");
  if (newPassword !== String(form.get("confirmPassword") ?? "")) {
    throw markSafeError(new Error("The two new passwords do not match."));
  }
  if (newPassword.length < 10) throw markSafeError(new Error("Use at least 10 characters."));
  let response: Response;
  try {
    response = await auth.api.changePassword({
      body: {
        currentPassword: String(form.get("currentPassword") ?? ""),
        newPassword,
        revokeOtherSessions: true,
      },
      headers: requestEvent().request.headers,
      asResponse: true,
    });
  } catch {
    throw markSafeError(new Error("That did not work. Check your current password."));
  }
  applySetCookies(response);
  if (!response.ok) throw markSafeError(new Error("That did not work. Check your current password."));
  return true;
});

export const updateMailingAddress = formAction(async (form: FormData) => {
  "use server";
  const viewer = await requirePerson();
  const address = readMailingAddress(form);
  const existing = await db.orm.public.Address.where({ personId: viewer.person.id, kind: "MAILING" }).first();
  if (existing) {
    await db.orm.public.Address.where({ id: existing.id }).update({
      ...address,
      line2: address.line2 || null,
      isPrimary: false,
    });
  } else {
    await db.orm.public.Address.create({
      personId: viewer.person.id,
      kind: "MAILING",
      ...address,
      line2: address.line2 || null,
      isPrimary: false,
    });
  }
});

export const transferFunds = formAction(async (fromAccountId: string, form: FormData) => {
  "use server";
  const viewer = await requirePerson();
  const toAccountId = String(form.get("toAccountId") ?? "");
  if (!toAccountId || toAccountId === fromAccountId) {
    throw markSafeError(new Error("Choose a different account to receive the transfer."));
  }
  await assertCanDebit(viewer.person.id, fromAccountId);
  const destination = await db.orm.public.AccountOwner.where({
    accountId: toAccountId,
    personId: viewer.person.id,
  }).first();
  if (!destination) {
    throw markSafeError(new Error("You can only transfer to an account you can see."));
  }
  const source = await db.orm.public.BankAccount.first({ id: fromAccountId });
  if (!source) throw markSafeError(new Error("That account is not on your profile."));
  await assertSameOwner(fromAccountId, toAccountId);
  const amountCents = readAmount(form.get("amount"));
  return debitOrRequest({
    kind: "TRANSFER",
    requestedById: viewer.person.id,
    fromAccountId,
    toAccountId,
    amountCents,
    post: {
      branchId: source.branchId,
      kind: "TRANSFER",
      memo: readMemo(form.get("memo")),
      idempotencyKey: readIdempotencyKey(form.get("idempotencyKey")),
      createdByUserId: viewer.userId,
      legs: [
        { accountId: fromAccountId, side: "DEBIT", amountCents },
        { accountId: toAccountId, side: "CREDIT", amountCents },
      ],
    },
  });
});

export const getApprovals = query(async () => {
  "use server";
  const viewer = await requirePerson();
  const requests = await db.orm.public.PaymentRequest.where({ status: "PENDING" })
    .where((r) =>
      r.organization.some((o) =>
        o.members.some((m) => and(m.personId.eq(viewer.person.id), m.isSigner.eq(true))),
      ),
    )
    .include("organization", (organization) => organization.select("legalName"))
    .include("fromAccount", (account) => account.select("number", "nickname", "product"))
    .include("toAccount", (account) => account.select("number", "nickname", "product"))
    .include("requestedBy", (person) => person.select("firstName", "lastName"))
    .orderBy((r) => r.createdAt.asc())
    .all();
  const label = (account: { number: string; nickname: string | null; product: "CHECKING" | "SAVINGS" }) =>
    `${account.nickname ?? productLabel(account.product)} · ${account.number}`;
  return requests.map((request) => ({
    id: request.id,
    organization: request.organization!.legalName,
    kind: request.kind === "WITHDRAWAL" ? "Cash withdrawal" : "Transfer",
    atCounter: request.kind === "WITHDRAWAL",
    from: label(request.fromAccount!),
    to: request.toAccount ? label(request.toAccount) : null,
    amount: request.amountCents.toString(),
    memo: request.memo,
    requestedBy: `${request.requestedBy!.firstName} ${request.requestedBy!.lastName}`,
    mine: request.requestedById === viewer.person.id,
    when: formatStamp(request.createdAt),
  }));
}, "approvals");

export const approveRequest = formAction(async (requestId: string, _form: FormData) => {
  "use server";
  const viewer = await requirePerson();
  await approvePayment(requestId, viewer.person.id, viewer.userId, "online");
  return true;
});

/** Declines someone else's request, or cancels the viewer's own. */
export const closeRequest = formAction(async (requestId: string, _form: FormData) => {
  "use server";
  const viewer = await requirePerson();
  await closePayment(requestId, viewer.person.id, viewer.userId);
  return true;
});

export const moveBucket = formAction(async (accountId: string, form: FormData) => {
  "use server";
  const viewer = await requirePerson();
  await assertCanDebit(viewer.person.id, accountId);
  const account = await db.orm.public.BankAccount.first({ id: accountId });
  if (!account || account.product !== "SAVINGS") {
    throw markSafeError(new Error("Buckets belong on savings accounts."));
  }
  const fromBucketId = String(form.get("fromBucketId") ?? "");
  const toBucketId = String(form.get("toBucketId") ?? "");
  if (!fromBucketId || fromBucketId === toBucketId) {
    throw markSafeError(new Error("Choose two different places to move money."));
  }
  const amount = readAmount(form.get("amount"));
  const buckets = await db.orm.public.Bucket.where({ accountId }).all();
  const known = new Set(buckets.map((bucket) => bucket.id));
  for (const id of [fromBucketId, toBucketId]) {
    if (id !== "available" && !known.has(id)) {
      throw markSafeError(new Error("That bucket is not on this account."));
    }
  }
  const from = fromBucketId === "available" ? {} : { bucketId: fromBucketId };
  const to = toBucketId === "available" ? {} : { bucketId: toBucketId };
  await postTransaction({
    branchId: account.branchId,
    kind: "BUCKET_MOVE",
    memo: readMemo(form.get("memo")),
    idempotencyKey: readIdempotencyKey(form.get("idempotencyKey")),
    createdByUserId: viewer.userId,
    legs: [
      { accountId, side: "DEBIT", amountCents: amount, ...from },
      { accountId, side: "CREDIT", amountCents: amount, ...to },
    ],
  });
});

import { or } from "@prisma/orm-postgres/orm-client";
import { markSafeError, redirect } from "@solidjs/web";
import { formAction, query } from "@solidjs/router";

import { formatDay, formatStamp } from "../domain/format";
import { questionText } from "../domain/verification";
import {
  householdRoleLabel,
  paymentStatusLabel,
  productLabel,
  roleLabel,
  staffRoleLabel,
  txKindLabel,
} from "../domain/labels";
import { formatUsd } from "../domain/money";
import {
  DOCUMENTS,
  memberRolesLabel,
  missingForOpening,
  organizationTypeLabel,
  ownershipRules,
  requiredDocuments,
} from "../domain/organizations";
import { canDebit, requireStaff } from "../server/access";
import {
  readAmount,
  readIdempotencyKey,
  readMailingAddress,
  readMemberFacts,
  readMemo,
  readNewOrganization,
  readNewPerson,
  readSecurityAnswers,
} from "../server/forms";
import { balancesFor } from "../server/ledger";
import {
  approvePayment,
  closePayment,
  createOrganization,
  depositTo,
  openOrganizationAccount,
  removeOrganizationMember,
  requireOrganizationAccount,
  requireOrganizationSigner,
  setDocumentReceived,
  setDualApproval,
  setOrganizationAccountFrozen,
  setOrganizationMember,
} from "../server/organizations";
import {
  accountActivity,
  addCoOwner,
  addHouseholdMember,
  createHousehold,
  createMember,
  openAccountFor,
  openChildAccount,
  postCashFor,
  removeHouseholdMember,
  resetMemberPassword,
  setHouseholdRole,
  setAccountFrozen,
  setLoginEnabled,
  transferBetween,
} from "../server/members";
import { db, likeText } from "../server/db";
import {
  requireVerified,
  setPin,
  setSecurityAnswers,
  unlockVerification,
  verificationStatus,
  verifyByPhotoId,
  verifyByPin,
  verifyByQuestion,
} from "../server/verification";

function verificationMethodLabel(method: "PIN" | "QUESTION" | "PHOTO_ID" | "UNLOCK") {
  if (method === "PIN") return "PIN";
  if (method === "QUESTION") return "Security question";
  if (method === "PHOTO_ID") return "Photo ID";
  return "Unlocked";
}

export const verifyPin = formAction(async (memberId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await verifyByPin(memberId, viewer.userId, String(form.get("pin") ?? ""));
  return true;
});

export const verifyQuestion = formAction(async (memberId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await verifyByQuestion(memberId, viewer.userId, String(form.get("questionId") ?? ""), String(form.get("answer") ?? ""));
  return true;
});

export const verifyPhotoId = formAction(async (memberId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await verifyByPhotoId(memberId, viewer.userId, {
    kind: String(form.get("kind") ?? ""),
    last4: String(form.get("last4") ?? "").trim(),
    matches: form.get("matches") === "yes",
  });
  return true;
});

export const unlockVerify = formAction(async (memberId: string, _form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await unlockVerification(memberId, viewer.userId, viewer.staff.role);
  return true;
});

export const staffSetPin = formAction(async (memberId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await requireVerified(memberId, viewer.userId);
  await setPin(memberId, String(form.get("pin") ?? ""));
  return true;
});

export const staffSetAnswers = formAction(async (memberId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await requireVerified(memberId, viewer.userId);
  await setSecurityAnswers(memberId, readSecurityAnswers(form));
  return true;
});

export const createNewMember = formAction(async (form: FormData) => {
  "use server";
  await requireStaff();
  const person = await createMember(readNewPerson(form), readMailingAddress(form));
  return redirect(`/staff/people/${person.id}`);
});

export const createNewOrganization = formAction(async (form: FormData) => {
  "use server";
  await requireStaff();
  const organization = await createOrganization(readNewOrganization(form));
  return redirect(`/staff/organizations/${organization.id}`);
});

export const searchOrganizations = query(async (term: string) => {
  "use server";
  await requireStaff();
  const queryText = term.trim();
  const pattern = `%${likeText(queryText)}%`;
  const all = db.orm.public.Organization.orderBy((o) => o.legalName.asc()).limit(20);
  const organizations = await (
    queryText ? all.where((o) => or(o.legalName.ilike(pattern), o.dbaName.ilike(pattern))) : all
  ).all();
  return organizations.map((organization) => ({
    id: organization.id,
    name: organization.legalName,
    dbaName: organization.dbaName,
    type: organizationTypeLabel(organization.entityType),
  }));
}, "organizations");

export const searchPeople = query(async (term: string) => {
  "use server";
  await requireStaff();
  const queryText = term.trim();
  const pattern = `%${likeText(queryText)}%`;
  const all = db.orm.public.Person.orderBy([(p) => p.lastName.asc(), (p) => p.firstName.asc()])
    .limit(20)
    .select("id", "firstName", "lastName", "email", "dateOfBirth");
  const people = await (
    queryText
      ? all.where((p) => or(p.lastName.ilike(pattern), p.firstName.ilike(pattern), p.email.ilike(pattern)))
      : all
  ).all();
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
  const person = await db.orm.public.Person.include("addresses", (addresses) => addresses.orderBy((a) => a.kind.asc()))
    .include("households", (households) =>
      households.include("household", (household) =>
        household.include("members", (members) =>
          members
            .include("person", (member) => member.select("firstName", "lastName", "dateOfBirth"))
            .orderBy([(m) => m.role.asc(), (m) => m.person.firstName.asc()]),
        ),
      ),
    )
    .include("ownerships", (ownerships) =>
      ownerships
        .include("account", (account) =>
          account
            .include("owners", (owners) => owners.include("person", (owner) => owner.select("firstName", "lastName")))
            .include("organization", (organization) => organization.select("id", "legalName")),
        )
        .orderBy((o) => o.account.openedAt.asc()),
    )
    .include("organizations", (organizations) =>
      organizations.include("organization", (organization) => organization.select("id", "legalName", "entityType")),
    )
    .first({ id: personId });
  if (!person) throw markSafeError(new Error("No member with that id."));
  const accountIds = person.ownerships.map((ownership) => ownership.accountId);
  const [balances, verification] = await Promise.all([
    balancesFor(accountIds),
    verificationStatus(person.id, viewer.userId),
  ]);
  return {
    id: person.id,
    name: `${person.firstName} ${person.lastName}`,
    canUnlock: viewer.staff.role !== "TELLER",
    verification: {
      hasPin: verification.hasPin,
      questions: verification.questionIds.map((id) => ({ id, text: questionText(id) })),
      verifiedUntil: verification.verifiedUntil ? formatStamp(verification.verifiedUntil) : null,
      verifiedUntilMs: verification.verifiedUntil?.getTime() ?? null,
      verifiedBy: verification.verifiedBy ? verificationMethodLabel(verification.verifiedBy) : null,
      misses: verification.misses,
      locked: verification.locked,
      recent: verification.recent.map((event) => ({
        id: event.id,
        when: formatStamp(event.createdAt),
        method: verificationMethodLabel(event.method),
        success: event.success,
        detail: event.method === "QUESTION" && event.detail ? questionText(event.detail) : event.detail,
        staff: event.staffUser!.name,
      })),
    },
    email: person.email,
    phone: person.phone,
    dateOfBirth: formatDay(person.dateOfBirth),
    taxIdLast4: person.taxIdLast4,
    hasLogin: person.userId !== null,
    loginEnabled: person.userId !== null && person.loginDisabledAt === null,
    staffBranch: viewer.staff.branchName,
    staffRole: staffRoleLabel(viewer.staff.role),
    households: person.households.map((membership) => ({
      id: membership.householdId,
      name: membership.household!.name,
      role: householdRoleLabel(membership.role),
      members: membership.household!.members.map((member) => ({
        personId: member.personId,
        name: `${member.person!.firstName} ${member.person!.lastName}`,
        dateOfBirth: formatDay(member.person!.dateOfBirth),
        role: member.role,
      })),
    })),
    addresses: person.addresses.map((address) => ({
      id: address.id,
      kind: address.kind === "RESIDENTIAL" ? "Residential" : "Mailing",
      line: [address.line1, address.line2, `${address.city}, ${address.state} ${address.postalCode}`]
        .filter((part): part is string => !!part)
        .join(", "),
    })),
    accounts: person.ownerships.map((ownership) => {
      const account = ownership.account!;
      const money = balances.get(ownership.accountId) ?? { balance: 0n, available: 0n };
      return {
        id: account.id,
        number: account.number,
        nickname: account.nickname,
        product: productLabel(account.product),
        status: account.status,
        role: roleLabel(ownership.role),
        canDebit: canDebit(ownership.role),
        balance: money.balance.toString(),
        available: money.available.toString(),
        organization: account.organization
          ? { id: account.organization.id, name: account.organization.legalName }
          : null,
        owners: account.organization
          ? [`${account.organization.legalName} (Owner)`]
          : account.owners.map(
              (owner) => `${owner.person!.firstName} ${owner.person!.lastName} (${roleLabel(owner.role)})`,
            ),
      };
    }),
    organizations: person.organizations.map((membership) => ({
      id: membership.organization!.id,
      name: membership.organization!.legalName,
      type: organizationTypeLabel(membership.organization!.entityType),
      roles: memberRolesLabel(membership),
      title: membership.title,
    })),
  };
}, "staff-person");

export const getStaffAccount = query(async (memberId: string, accountId: string) => {
  "use server";
  await requireStaff();
  const { account, total, postings } = await accountActivity(memberId, accountId);
  const money = (await balancesFor([account.id])).get(account.id) ?? { balance: 0n, available: 0n };
  const role = account.owners.find((owner) => owner.personId === memberId)!.role;
  return {
    id: account.id,
    number: account.number,
    nickname: account.nickname,
    product: productLabel(account.product),
    status: account.status,
    role: roleLabel(role),
    branch: account.branch!.name,
    openedOn: formatDay(account.openedAt),
    balance: money.balance.toString(),
    available: money.available.toString(),
    owners: account.owners.map((owner) => ({
      personId: owner.person!.id,
      name: `${owner.person!.firstName} ${owner.person!.lastName}`,
      role: roleLabel(owner.role),
    })),
    total,
    postings: postings.map((posting) => ({
      id: posting.key,
      when: formatStamp(posting.tx.postedAt),
      kind: txKindLabel(posting.tx.kind),
      memo: posting.tx.memo,
      amount: posting.amount.toString(),
      balance: posting.balance.toString(),
    })),
  };
}, "staff-account");

function readOpening(form: FormData, branchId: string, createdByUserId: string, product = form.get("product")) {
  if (product !== "CHECKING" && product !== "SAVINGS") {
    throw markSafeError(new Error("Choose checking or savings."));
  }
  const nickname = String(form.get("nickname") ?? "").trim().replace(/\s+/g, " ");
  if (nickname.length > 40) throw markSafeError(new Error("Keep the nickname to 40 characters."));
  return {
    branchId,
    product: product as "CHECKING" | "SAVINGS",
    nickname: nickname || null,
    amountCents: readAmount(form.get("amount")),
    memo: readMemo(form.get("memo")),
    idempotencyKey: readIdempotencyKey(form.get("idempotencyKey")),
    createdByUserId,
  };
}

// The dialog actions below return true so the form knows to close its dialog.

export const openAccount = formAction(async (personId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await openAccountFor(personId, readOpening(form, viewer.staff.branchId, viewer.userId));
  return true;
});

export const openChild = formAction(async (custodianId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  const child = readNewPerson(form);
  await openChildAccount(custodianId, child, readOpening(form, viewer.staff.branchId, viewer.userId, "SAVINGS"));
  return true;
});

export const addOwner = formAction(async (memberId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await requireVerified(memberId, viewer.userId);
  const role = form.get("role");
  if (role !== "JOINT" && role !== "CUSTODIAN") throw markSafeError(new Error("Choose joint owner or custodian."));
  const accountId = String(form.get("accountId") ?? "");
  if (form.get("who") === "new") {
    await addCoOwner(memberId, accountId, role, { newPerson: readNewPerson(form) });
    return true;
  }
  const personId = String(form.get("personId") ?? "");
  if (!personId) throw markSafeError(new Error("Search for the person and pick them from the list."));
  await addCoOwner(memberId, accountId, role, { personId });
  return true;
});

export const setFrozen = formAction(
  async (memberId: string, accountId: string, frozen: boolean, _form: FormData) => {
    "use server";
    await requireStaff();
    await setAccountFrozen(memberId, accountId, frozen);
    return true;
  },
);

export const setLogin = formAction(async (memberId: string, enabled: boolean, _form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  if (enabled) await requireVerified(memberId, viewer.userId);
  await setLoginEnabled(memberId, enabled, viewer.userId);
  return true;
});

export const resetPassword = formAction(async (memberId: string, _form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await requireVerified(memberId, viewer.userId);
  return resetMemberPassword(memberId, viewer.userId);
});

function readHouseholdRole(value: FormDataEntryValue | null) {
  if (value === "PRIMARY" || value === "SPOUSE" || value === "CHILD" || value === "OTHER") return value;
  throw markSafeError(new Error("Choose a household role."));
}

export const newHousehold = formAction(async (memberId: string, form: FormData) => {
  "use server";
  await requireStaff();
  await createHousehold(memberId, String(form.get("name") ?? ""));
  return true;
});

export const addToHousehold = formAction(async (memberId: string, householdId: string, form: FormData) => {
  "use server";
  await requireStaff();
  const personId = String(form.get("personId") ?? "");
  if (!personId) throw markSafeError(new Error("Search for the person and pick them from the list."));
  await addHouseholdMember(memberId, householdId, personId, readHouseholdRole(form.get("role")));
  return true;
});

export const changeHouseholdRole = formAction(
  async (memberId: string, householdId: string, personId: string, form: FormData) => {
    "use server";
    await requireStaff();
    await setHouseholdRole(memberId, householdId, personId, readHouseholdRole(form.get("role")));
    return true;
  },
);

export const removeFromHousehold = formAction(
  async (memberId: string, householdId: string, personId: string, _form: FormData) => {
    "use server";
    await requireStaff();
    await removeHouseholdMember(memberId, householdId, personId);
    return true;
  },
);

export const transferFunds = formAction(async (memberId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await requireVerified(memberId, viewer.userId);
  return transferBetween(memberId, {
    fromAccountId: String(form.get("fromAccountId") ?? ""),
    toAccountId: String(form.get("toAccountId") ?? ""),
    amountCents: readAmount(form.get("amount")),
    memo: readMemo(form.get("memo")),
    idempotencyKey: readIdempotencyKey(form.get("idempotencyKey")),
    createdByUserId: viewer.userId,
  });
});

export const postCash = formAction(async (memberId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  const direction = String(form.get("direction") ?? "");
  if (direction !== "deposit" && direction !== "withdrawal") {
    throw markSafeError(new Error("Choose a deposit or a withdrawal."));
  }
  if (direction === "withdrawal") await requireVerified(memberId, viewer.userId);
  return postCashFor(memberId, {
    accountId: String(form.get("accountId") ?? ""),
    direction,
    amountCents: readAmount(form.get("amount")),
    memo: readMemo(form.get("memo")),
    idempotencyKey: readIdempotencyKey(form.get("idempotencyKey")),
    createdByUserId: viewer.userId,
  });
});


export const getStaffOrganization = query(async (organizationId: string) => {
  "use server";
  const viewer = await requireStaff();
  const organization = await db.orm.public.Organization.include("members", (members) =>
    members
      .include("person", (person) => person.select("id", "firstName", "lastName", "dateOfBirth"))
      .orderBy((m) => m.ownershipPercent.desc({ nulls: "last" })),
  )
    .include("documents", (documents) =>
      documents.include("receivedBy", (user) => user.select("name")),
    )
    .include("accounts", (accounts) => accounts.orderBy((a) => a.openedAt.asc()))
    .include("paymentRequests", (requests) =>
      requests
        .include("fromAccount", (account) => account.select("number", "nickname", "product"))
        .include("toAccount", (account) => account.select("number", "nickname", "product"))
        .include("requestedBy", (person) => person.select("firstName", "lastName"))
        .include("decidedBy", (person) => person.select("firstName", "lastName"))
        .include("enteredBy", (user) => user.select("name"))
        .orderBy((r) => r.createdAt.desc())
        .limit(30),
    )
    .first({ id: organizationId });
  if (!organization) throw markSafeError(new Error("No organization with that id."));
  // Controllers first; the sort is stable, so ownership order holds within each group.
  organization.members.sort((a, b) => Number(b.isController) - Number(a.isController));
  const [balances, checks] = await Promise.all([
    balancesFor(organization.accounts.map((account) => account.id)),
    Promise.all(organization.members.map((member) => verificationStatus(member.personId, viewer.userId))),
  ]);
  const received = new Map(organization.documents.map((doc) => [doc.kind, doc]));
  const accountLabel = (account: { number: string; nickname: string | null; product: "CHECKING" | "SAVINGS" }) =>
    `${account.nickname ?? productLabel(account.product)} · ${account.number}`;
  const name = (person: { firstName: string; lastName: string }) => `${person.firstName} ${person.lastName}`;
  const requests = organization.paymentRequests.map((request) => ({
    id: request.id,
    kind: request.kind === "WITHDRAWAL" ? "Cash withdrawal" : "Transfer",
    isWithdrawal: request.kind === "WITHDRAWAL",
    status: request.status,
    statusLabel: paymentStatusLabel(request.status),
    from: accountLabel(request.fromAccount!),
    to: request.toAccount ? accountLabel(request.toAccount) : null,
    amount: request.amountCents.toString(),
    memo: request.memo,
    requestedById: request.requestedById,
    requestedBy: name(request.requestedBy!),
    enteredBy: request.enteredBy!.name,
    decidedBy: request.decidedBy ? name(request.decidedBy) : null,
    when: formatStamp(request.createdAt),
    decidedAt: request.decidedAt ? formatStamp(request.decidedAt) : null,
  }));
  return {
    id: organization.id,
    legalName: organization.legalName,
    dbaName: organization.dbaName,
    type: organizationTypeLabel(organization.entityType),
    rules: ownershipRules(organization.entityType),
    einLast4: organization.einLast4,
    formationState: organization.formationState,
    email: organization.email,
    phone: organization.phone,
    address: [
      organization.line1,
      organization.line2,
      `${organization.city}, ${organization.state} ${organization.postalCode}`,
    ]
      .filter((part): part is string => !!part)
      .join(", "),
    dualApproval: organization.dualApprovalCents === null ? null : formatUsd(organization.dualApprovalCents),
    dualApprovalCents: organization.dualApprovalCents?.toString() ?? null,
    staffBranch: viewer.staff.branchName,
    staffRole: staffRoleLabel(viewer.staff.role),
    missing: missingForOpening({
      ...organization,
      documents: organization.documents.map((doc) => doc.kind),
    }),
    documents: requiredDocuments(organization).map((kind) => {
      const doc = received.get(kind);
      return {
        kind,
        label: DOCUMENTS[kind],
        received: doc ? `${formatStamp(doc.receivedAt)} by ${doc.receivedBy!.name}` : null,
      };
    }),
    members: organization.members.map((member, index) => ({
      personId: member.personId,
      name: name(member.person!),
      dateOfBirth: formatDay(member.person!.dateOfBirth),
      title: member.title,
      isSigner: member.isSigner,
      isController: member.isController,
      ownershipPercent: member.ownershipPercent,
      roles: memberRolesLabel(member),
      verifiedUntilMs: checks[index]!.verifiedUntil?.getTime() ?? null,
    })),
    accounts: organization.accounts.map((account) => {
      const money = balances.get(account.id) ?? { balance: 0n, available: 0n };
      return {
        id: account.id,
        number: account.number,
        nickname: account.nickname,
        product: productLabel(account.product),
        status: account.status,
        balance: money.balance.toString(),
        available: money.available.toString(),
      };
    }),
    pending: requests.filter((request) => request.status === "PENDING"),
    decided: requests.filter((request) => request.status !== "PENDING").slice(0, 10),
  };
}, "staff-organization");

export const orgSetMember = formAction(async (organizationId: string, form: FormData) => {
  "use server";
  await requireStaff();
  const personId = String(form.get("personId") ?? "");
  if (!personId) throw markSafeError(new Error("Search for the person and pick them from the list."));
  await setOrganizationMember(organizationId, personId, readMemberFacts(form));
  return true;
});

export const orgRemoveMember = formAction(async (organizationId: string, personId: string, _form: FormData) => {
  "use server";
  await requireStaff();
  await removeOrganizationMember(organizationId, personId);
  return true;
});

export const orgSetDocument = formAction(
  async (organizationId: string, kind: string, received: boolean, _form: FormData) => {
    "use server";
    const viewer = await requireStaff();
    await setDocumentReceived(organizationId, kind, received, viewer.userId);
    return true;
  },
);

export const orgOpenAccount = formAction(async (organizationId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  await openOrganizationAccount(organizationId, readOpening(form, viewer.staff.branchId, viewer.userId));
  return true;
});

export const orgSetLimit = formAction(async (organizationId: string, form: FormData) => {
  "use server";
  await requireStaff();
  const limit = form.get("dualApproval") === "on" ? readAmount(form.get("limit")) : null;
  await setDualApproval(organizationId, limit);
  return true;
});

export const orgSetFrozen = formAction(
  async (organizationId: string, accountId: string, frozen: boolean, _form: FormData) => {
    "use server";
    await requireStaff();
    await setOrganizationAccountFrozen(organizationId, accountId, frozen);
    return true;
  },
);

// Withdrawals and transfers act for a signer at the counter, whom staff have
// verified. They go through the signer's own access, so the organization's
// second-signer limit applies.
async function counterSigner(organizationId: string, form: FormData, staffUserId: string) {
  const signerId = String(form.get("signerId") ?? "");
  await requireOrganizationSigner(organizationId, signerId);
  await requireVerified(signerId, staffUserId);
  return signerId;
}

export const orgCash = formAction(async (organizationId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  const accountId = String(form.get("accountId") ?? "");
  await requireOrganizationAccount(organizationId, accountId);
  const money = {
    amountCents: readAmount(form.get("amount")),
    memo: readMemo(form.get("memo")),
    idempotencyKey: readIdempotencyKey(form.get("idempotencyKey")),
    createdByUserId: viewer.userId,
  };
  const direction = String(form.get("direction") ?? "");
  if (direction === "deposit") {
    await depositTo(organizationId, { accountId, ...money });
    return { status: "posted" as const };
  }
  if (direction !== "withdrawal") throw markSafeError(new Error("Choose a deposit or a withdrawal."));
  const signerId = await counterSigner(organizationId, form, viewer.userId);
  return postCashFor(signerId, { accountId, direction, ...money });
});

export const orgTransfer = formAction(async (organizationId: string, form: FormData) => {
  "use server";
  const viewer = await requireStaff();
  const fromAccountId = String(form.get("fromAccountId") ?? "");
  const toAccountId = String(form.get("toAccountId") ?? "");
  await requireOrganizationAccount(organizationId, fromAccountId);
  await requireOrganizationAccount(organizationId, toAccountId);
  const signerId = await counterSigner(organizationId, form, viewer.userId);
  return transferBetween(signerId, {
    fromAccountId,
    toAccountId,
    amountCents: readAmount(form.get("amount")),
    memo: readMemo(form.get("memo")),
    idempotencyKey: readIdempotencyKey(form.get("idempotencyKey")),
    createdByUserId: viewer.userId,
  });
});

export const orgDecidePayment = formAction(
  async (organizationId: string, requestId: string, decision: "approve" | "decline", form: FormData) => {
    "use server";
    const viewer = await requireStaff();
    const signerId = await counterSigner(organizationId, form, viewer.userId);
    if (decision === "approve") await approvePayment(requestId, signerId, viewer.userId, "counter");
    else await closePayment(requestId, signerId, viewer.userId);
    return true;
  },
);

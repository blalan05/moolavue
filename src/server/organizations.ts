import "server-only";
import { markSafeError } from "@solidjs/web";

import { paymentStatusLabel } from "../domain/labels";
import {
  isDocumentKind,
  memberProblem,
  missingForOpening,
  ownershipRules,
  type OrganizationType,
  type OrgMemberFacts,
} from "../domain/organizations";
import type { Prisma } from "../generated/prisma/client";
import { balancesFor, postTransaction, postWithin, type PostInput } from "./ledger";
import { openWithDeposit, type Opening } from "./openings";
import { prisma } from "./prisma";
import { csvForAccounts } from "./statements";

type Tx = Prisma.TransactionClient;

export type NewOrganization = {
  legalName: string;
  dbaName: string | null;
  entityType: OrganizationType;
  einLast4: string | null;
  formationState: string | null;
  email: string | null;
  phone: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
};

function refuse(message: string): never {
  throw markSafeError(new Error(message));
}

async function lockOrganization(tx: Tx, organizationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}), 5)`;
  const organization = await tx.organization.findUnique({ where: { id: organizationId } });
  if (!organization) refuse("No organization with that id.");
  return organization;
}

export async function createOrganization(input: NewOrganization) {
  const same = await prisma.organization.findFirst({
    where: { legalName: { equals: input.legalName, mode: "insensitive" }, einLast4: input.einLast4 },
    select: { id: true },
  });
  if (same) refuse("An organization with that legal name and EIN is already on file. Search for it instead.");
  return prisma.organization.create({ data: input });
}

export async function setDualApproval(organizationId: string, limitCents: bigint | null) {
  if (limitCents !== null && limitCents <= 0n) refuse("Set a limit above $0, or turn second signers off.");
  await prisma.organization.update({ where: { id: organizationId }, data: { dualApprovalCents: limitCents } });
}

// Signers of an organization appear as SIGNER owners on every one of its
// accounts, which is what lets them see and move its money.
async function syncSigners(tx: Tx, organizationId: string) {
  const [signers, accounts] = await Promise.all([
    tx.organizationMember.findMany({ where: { organizationId, isSigner: true }, select: { personId: true } }),
    tx.bankAccount.findMany({ where: { organizationId }, select: { id: true } }),
  ]);
  const accountIds = accounts.map((account) => account.id);
  if (accountIds.length === 0) return;
  const signerIds = signers.map((signer) => signer.personId);
  await tx.accountOwner.deleteMany({
    where: { accountId: { in: accountIds }, role: "SIGNER", personId: { notIn: signerIds } },
  });
  await tx.accountOwner.createMany({
    data: accountIds.flatMap((accountId) => signerIds.map((personId) => ({ accountId, personId, role: "SIGNER" as const }))),
    skipDuplicates: true,
  });
  await tx.paymentRequest.updateMany({
    where: { organizationId, status: "PENDING", requestedById: { notIn: signerIds } },
    data: { status: "CANCELLED", decidedAt: new Date() },
  });
}

// An organization that holds accounts keeps someone who can act for it.
async function assertStillStaffed(tx: Tx, organizationId: string, type: OrganizationType) {
  const live = await tx.bankAccount.count({ where: { organizationId, status: { not: "CLOSED" } } });
  if (live === 0) return;
  const members = await tx.organizationMember.findMany({ where: { organizationId } });
  if (!members.some((member) => member.isSigner)) {
    refuse("This organization has open accounts, so it needs at least one signer.");
  }
  if (ownershipRules(type).needsController && !members.some((member) => member.isController)) {
    refuse("This organization has open accounts, so it needs a controlling person.");
  }
}

export async function setOrganizationMember(
  organizationId: string,
  personId: string,
  facts: OrgMemberFacts & { title: string | null },
) {
  await prisma.$transaction(async (tx) => {
    const organization = await lockOrganization(tx, organizationId);
    const person = await tx.person.findUnique({ where: { id: personId }, select: { id: true } });
    if (!person) refuse("Choose a person from the search results.");
    const others = await tx.organizationMember.findMany({
      where: { organizationId, personId: { not: personId } },
    });
    const problem = memberProblem(organization.entityType, facts, others);
    if (problem) refuse(problem);
    const data = {
      title: facts.title,
      isSigner: facts.isSigner,
      isController: facts.isController,
      ownershipPercent: facts.ownershipPercent,
    };
    await tx.organizationMember.upsert({
      where: { organizationId_personId: { organizationId, personId } },
      create: { organizationId, personId, ...data },
      update: data,
    });
    await assertStillStaffed(tx, organizationId, organization.entityType);
    await syncSigners(tx, organizationId);
  });
}

export async function removeOrganizationMember(organizationId: string, personId: string) {
  await prisma.$transaction(async (tx) => {
    const organization = await lockOrganization(tx, organizationId);
    await tx.organizationMember.deleteMany({ where: { organizationId, personId } });
    await assertStillStaffed(tx, organizationId, organization.entityType);
    await syncSigners(tx, organizationId);
  });
}

export async function setDocumentReceived(
  organizationId: string,
  kind: string,
  received: boolean,
  receivedByUserId: string,
) {
  if (!isDocumentKind(kind)) refuse("That is not on the checklist.");
  if (received) {
    await prisma.organizationDocument.upsert({
      where: { organizationId_kind: { organizationId, kind } },
      create: { organizationId, kind, receivedByUserId },
      update: {},
    });
  } else {
    await prisma.organizationDocument.deleteMany({ where: { organizationId, kind } });
  }
}

export async function openingStatus(organizationId: string) {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    include: { members: true, documents: { select: { kind: true } } },
  });
  if (!organization) refuse("No organization with that id.");
  return missingForOpening({ ...organization, documents: organization.documents.map((doc) => doc.kind) });
}

export async function openOrganizationAccount(organizationId: string, opening: Omit<Opening, "organizationId">) {
  const missing = await openingStatus(organizationId);
  if (missing.length > 0) refuse(`Before opening an account, add: ${missing.join("; ")}.`);
  return openWithDeposit({ ...opening, organizationId }, async (tx) => {
    await lockOrganization(tx, organizationId);
    const signers = await tx.organizationMember.findMany({
      where: { organizationId, isSigner: true },
      select: { personId: true },
    });
    return signers.map((signer) => [signer.personId, "SIGNER"]);
  });
}

export async function requireOrganizationAccount(organizationId: string, accountId: string) {
  const account = accountId
    ? await prisma.bankAccount.findFirst({ where: { id: accountId, organizationId } })
    : null;
  if (!account) refuse("Choose one of this organization's accounts.");
  return account;
}

export async function requireOrganizationSigner(organizationId: string, personId: string) {
  const member = personId
    ? await prisma.organizationMember.findUnique({
        where: { organizationId_personId: { organizationId, personId } },
      })
    : null;
  if (!member?.isSigner) refuse("Choose one of this organization's signers.");
  return member;
}

export async function depositTo(
  organizationId: string,
  input: { accountId: string; amountCents: bigint; memo: string; idempotencyKey: string; createdByUserId: string },
) {
  const account = await requireOrganizationAccount(organizationId, input.accountId);
  await postTransaction({
    branchId: account.branchId,
    kind: "DEPOSIT",
    memo: input.memo,
    idempotencyKey: input.idempotencyKey,
    createdByUserId: input.createdByUserId,
    legs: [
      { glCode: "VAULT", side: "DEBIT", amountCents: input.amountCents },
      { accountId: account.id, side: "CREDIT", amountCents: input.amountCents },
    ],
  });
}

export async function setOrganizationAccountFrozen(organizationId: string, accountId: string, frozen: boolean) {
  const account = await requireOrganizationAccount(organizationId, accountId);
  if (account.status === "CLOSED") refuse("That account is closed.");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${accountId}), 0)`;
    await tx.bankAccount.updateMany({
      where: { id: accountId, status: { in: ["OPEN", "FROZEN"] } },
      data: { status: frozen ? "FROZEN" : "OPEN" },
    });
  });
}

export async function organizationTransactionsCsv(organizationId: string, accountIds: string[]) {
  const unique = [...new Set(accountIds)];
  const accounts = await Promise.all(unique.map((id) => requireOrganizationAccount(organizationId, id)));
  return csvForAccounts(accounts);
}

export type DebitOutcome = { status: "posted" } | { status: "pending"; requestId: string };

/**
 * Posts a debit, unless it leaves an organization's account above the
 * organization's limit; then it waits as a request for a second signer.
 */
export async function debitOrRequest(input: {
  kind: "TRANSFER" | "WITHDRAWAL";
  requestedById: string;
  post: PostInput;
  fromAccountId: string;
  toAccountId?: string;
  amountCents: bigint;
}): Promise<DebitOutcome> {
  const account = await prisma.bankAccount.findUnique({
    where: { id: input.fromAccountId },
    include: { organization: { select: { id: true, dualApprovalCents: true } } },
  });
  const limit = account?.organization?.dualApprovalCents ?? null;
  if (!account?.organization || limit === null || input.amountCents <= limit) {
    await postTransaction(input.post);
    return { status: "posted" };
  }

  const replay = await prisma.paymentRequest.findUnique({ where: { idempotencyKey: input.post.idempotencyKey } });
  if (replay) return { status: "pending", requestId: replay.id };
  if (account.status !== "OPEN") refuse("That account is not open.");
  const money = (await balancesFor([account.id])).get(account.id);
  if (!money || input.amountCents > money.available) {
    refuse("That amount is larger than the money available. Funds in buckets stay set aside.");
  }
  try {
    const request = await prisma.paymentRequest.create({
      data: {
        organizationId: account.organization.id,
        kind: input.kind,
        fromAccountId: input.fromAccountId,
        toAccountId: input.toAccountId ?? null,
        amountCents: input.amountCents,
        memo: input.post.memo,
        requestedById: input.requestedById,
        enteredByUserId: input.post.createdByUserId,
        idempotencyKey: input.post.idempotencyKey,
      },
    });
    return { status: "pending", requestId: request.id };
  } catch (error) {
    const again = await prisma.paymentRequest.findUnique({ where: { idempotencyKey: input.post.idempotencyKey } });
    if (again) return { status: "pending", requestId: again.id };
    throw error;
  }
}

async function lockPendingRequest(tx: Tx, requestId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${requestId}), 4)`;
  const request = await tx.paymentRequest.findUnique({
    where: { id: requestId },
    include: { fromAccount: { select: { branchId: true } } },
  });
  if (!request) refuse("No payment request with that id.");
  if (request.status !== "PENDING") {
    refuse(`That request is no longer waiting. It was ${paymentStatusLabel(request.status).toLowerCase()}.`);
  }
  return request;
}

async function assertSigner(tx: Tx, organizationId: string, personId: string) {
  const member = await tx.organizationMember.findUnique({
    where: { organizationId_personId: { organizationId, personId } },
  });
  if (!member?.isSigner) refuse("Only a signer for this organization can do that.");
}

/**
 * A second signer approves, and the money moves. Cash withdrawals are only
 * approved at the counter, where the cash is handed over.
 */
export async function approvePayment(
  requestId: string,
  approverId: string,
  decidedByUserId: string,
  channel: "counter" | "online",
) {
  return prisma.$transaction(async (tx) => {
    const request = await lockPendingRequest(tx, requestId);
    if (request.requestedById === approverId) {
      refuse("The person who asked cannot also approve. A second signer has to.");
    }
    await assertSigner(tx, request.organizationId, approverId);
    if (request.kind === "WITHDRAWAL" && channel === "online") {
      refuse("A cash withdrawal is approved at the counter, when the cash is handed over.");
    }
    const legs: PostInput["legs"] =
      request.kind === "WITHDRAWAL"
        ? [
            { accountId: request.fromAccountId, side: "DEBIT", amountCents: request.amountCents },
            { glCode: "VAULT", side: "CREDIT", amountCents: request.amountCents },
          ]
        : [
            { accountId: request.fromAccountId, side: "DEBIT", amountCents: request.amountCents },
            { accountId: request.toAccountId!, side: "CREDIT", amountCents: request.amountCents },
          ];
    const posted = await postWithin(tx, {
      branchId: request.fromAccount.branchId,
      kind: request.kind,
      memo: request.memo,
      idempotencyKey: `approval-${request.id}`,
      createdByUserId: decidedByUserId,
      legs,
    });
    return tx.paymentRequest.update({
      where: { id: request.id },
      data: {
        status: "APPROVED",
        decidedById: approverId,
        decidedByUserId,
        decidedAt: new Date(),
        transactionId: posted.id,
      },
    });
  });
}

/** Another signer declines, or the person who asked cancels. */
export async function closePayment(requestId: string, personId: string, decidedByUserId: string) {
  return prisma.$transaction(async (tx) => {
    const request = await lockPendingRequest(tx, requestId);
    const own = request.requestedById === personId;
    if (!own) await assertSigner(tx, request.organizationId, personId);
    return tx.paymentRequest.update({
      where: { id: request.id },
      data: {
        status: own ? "CANCELLED" : "DECLINED",
        decidedById: personId,
        decidedByUserId,
        decidedAt: new Date(),
      },
    });
  });
}

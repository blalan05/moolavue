import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { inject } from "vitest";

import type { Leg } from "../../domain/ledger";
import { prisma } from "../prisma";

export const hasDatabase = inject("testDatabaseUrl") !== null;

export const PASSWORD = "MoolaVue-test-1";

// The app's auth instance has sign-up closed; tests create logins the way
// the seed does, through a second instance on the same tables.
const signUpAuth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: { enabled: true },
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
});

export function uid() {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 12);
}

function digits(length: number) {
  return Array.from({ length }, () => Math.floor(Math.random() * 10)).join("");
}

export async function createBranch() {
  const bank = await prisma.bank.create({
    data: { name: `Test bank ${uid()}`, routingNumber: digits(9) },
  });
  return prisma.branch.create({
    data: {
      bankId: bank.id,
      name: `Branch ${uid()}`,
      code: digits(6),
      phone: "608-555-0100",
      line1: "1 Test Street",
      city: "Madison",
      state: "WI",
      postalCode: "53703",
    },
  });
}

export async function createLogin(name = "Test User") {
  const email = `${uid()}@moolavue.test`;
  const result = await signUpAuth.api.signUpEmail({ body: { email, password: PASSWORD, name } });
  return { userId: result.user.id, email };
}

export async function createPerson(userId?: string) {
  return prisma.person.create({
    data: {
      userId,
      firstName: "Test",
      lastName: `Person ${uid()}`,
      dateOfBirth: new Date("1990-01-01"),
      taxIdLast4: "0000",
    },
  });
}

export async function createStaff(
  branchId: string,
  role: "TELLER" | "BRANCH_MANAGER" | "BANK_ADMIN" = "TELLER",
) {
  const login = await createLogin(`Test ${role}`);
  await prisma.staffAssignment.create({
    data: { userId: login.userId, branchId, role },
  });
  return login;
}

export async function createAccount(input: {
  branchId: string;
  product: "CHECKING" | "SAVINGS";
  owners: [personId: string, role: "PRIMARY" | "JOINT" | "CUSTODIAN" | "MINOR"][];
  buckets?: string[];
  status?: "OPEN" | "FROZEN" | "CLOSED";
}) {
  return prisma.bankAccount.create({
    data: {
      branchId: input.branchId,
      product: input.product,
      number: `${digits(4)}-${digits(8)}`,
      status: input.status,
      owners: { create: input.owners.map(([personId, role]) => ({ personId, role })) },
      buckets: { create: (input.buckets ?? []).map((name) => ({ name })) },
    },
    include: { buckets: true },
  });
}

// Writes ledger entries directly, bypassing postTransaction's checks, to
// set up a starting position.
export async function postDirect(
  branchId: string,
  createdByUserId: string,
  legs: Leg[],
  kind: "OPENING" | "DEPOSIT" | "WITHDRAWAL" | "TRANSFER" | "BUCKET_MOVE" = "OPENING",
) {
  return prisma.transaction.create({
    data: {
      branchId,
      kind,
      memo: "Test setup",
      idempotencyKey: `setup-${uid()}`,
      createdByUserId,
      entries: {
        create: legs.map((leg) => ({
          accountId: leg.accountId,
          bucketId: leg.bucketId,
          glCode: leg.glCode,
          side: leg.side,
          amountCents: leg.amountCents,
        })),
      },
    },
  });
}

export function fund(branchId: string, createdByUserId: string, accountId: string, amountCents: bigint) {
  return postDirect(branchId, createdByUserId, [
    { glCode: "VAULT", side: "DEBIT", amountCents },
    { accountId, side: "CREDIT", amountCents },
  ]);
}

export function withdrawCash(branchId: string, createdByUserId: string, accountId: string, amountCents: bigint) {
  return postDirect(
    branchId,
    createdByUserId,
    [
      { accountId, side: "DEBIT", amountCents },
      { glCode: "VAULT", side: "CREDIT", amountCents },
    ],
    "WITHDRAWAL",
  );
}

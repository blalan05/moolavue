import { prismaAdapter } from "@prisma/orm-better-auth";
import { betterAuth } from "better-auth";
import { inject } from "vitest";

import { toDay } from "../../domain/format";
import type { Leg } from "../../domain/ledger";
import { db } from "../db";
import { entryOf } from "../ledger";

export const hasDatabase = inject("testDatabaseUrl") !== null;

export const PASSWORD = "MoolaVue-test-1";

// The app's auth instance has sign-up closed; tests create logins the way
// the seed does, through a second instance on the same tables.
const signUpAuth = betterAuth({
  database: prismaAdapter(db),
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
  const bank = await db.orm.public.Bank.create({ name: `Test bank ${uid()}`, routingNumber: digits(9) });
  return db.orm.public.Branch.create({
    bankId: bank.id,
    name: `Branch ${uid()}`,
    code: digits(6),
    phone: "608-555-0100",
    line1: "1 Test Street",
    city: "Madison",
    state: "WI",
    postalCode: "53703",
  });
}

export async function createLogin(name = "Test User") {
  const email = `${uid()}@moolavue.test`;
  const result = await signUpAuth.api.signUpEmail({ body: { email, password: PASSWORD, name } });
  return { userId: result.user.id, email };
}

export async function createPerson(userId?: string) {
  return db.orm.public.Person.create({
    userId: userId ?? null,
    firstName: "Test",
    lastName: `Person ${uid()}`,
    dateOfBirth: toDay(new Date("1990-01-01")),
    taxIdLast4: "0000",
  });
}

export async function createStaff(
  branchId: string,
  role: "TELLER" | "BRANCH_MANAGER" | "BANK_ADMIN" = "TELLER",
) {
  const login = await createLogin(`Test ${role}`);
  await db.orm.public.StaffAssignment.create({ userId: login.userId, branchId, role });
  return login;
}

export async function createAccount(input: {
  branchId: string;
  product: "CHECKING" | "SAVINGS";
  owners: [personId: string, role: "PRIMARY" | "JOINT" | "CUSTODIAN" | "MINOR"][];
  buckets?: string[];
  status?: "OPEN" | "FROZEN" | "CLOSED";
}) {
  const buckets = input.buckets ?? [];
  const account = await db.orm.public.BankAccount.create({
    branchId: input.branchId,
    product: input.product,
    number: `${digits(4)}-${digits(8)}`,
    ...(input.status ? { status: input.status } : {}),
    owners: (owners) => owners.create(input.owners.map(([personId, role]) => ({ personId, role }))),
    ...(buckets.length > 0 ? { buckets: (rows) => rows.create(buckets.map((name) => ({ name }))) } : {}),
  });
  return { ...account, buckets: await db.orm.public.Bucket.where({ accountId: account.id }).all() };
}

// Writes ledger entries directly, bypassing postTransaction's checks, to
// set up a starting position.
export async function postDirect(
  branchId: string,
  createdByUserId: string,
  legs: Leg[],
  kind: "OPENING" | "DEPOSIT" | "WITHDRAWAL" | "TRANSFER" | "BUCKET_MOVE" = "OPENING",
) {
  return db.orm.public.Transaction.create({
    branchId,
    kind,
    memo: "Test setup",
    idempotencyKey: `setup-${uid()}`,
    createdByUserId,
    entries: (entries) => entries.create(legs.map(entryOf)),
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

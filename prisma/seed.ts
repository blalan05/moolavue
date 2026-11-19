import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";

import { assertBalanced, type Leg } from "../src/domain/ledger";
import { PrismaClient } from "../src/generated/prisma/client";

const PASSWORD = "MoolaVue-learn-1";
const databaseUrl = process.env.DATABASE_URL;
const secret = process.env.BETTER_AUTH_SECRET;
const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

if (!databaseUrl || !secret) {
  throw new Error("DATABASE_URL and BETTER_AUTH_SECRET must be set before seeding.");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
const seedAuth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: { enabled: true },
  secret,
  baseURL,
});

const logins = [
  { email: "jordan@moolavue.test", name: "Jordan Harper" },
  { email: "riley@moolavue.test", name: "Riley Harper" },
  { email: "avery@moolavue.test", name: "Avery Chen" },
] as const;

async function main() {
  await prisma.ledgerEntry.deleteMany();
  await prisma.transaction.deleteMany();
  await prisma.bucket.deleteMany();
  await prisma.accountOwner.deleteMany();
  await prisma.bankAccount.deleteMany();
  await prisma.householdMember.deleteMany();
  await prisma.household.deleteMany();
  await prisma.address.deleteMany();
  await prisma.staffAssignment.deleteMany();
  await prisma.person.deleteMany();
  await prisma.user.deleteMany({ where: { email: { in: logins.map((login) => login.email) } } });

  const users = new Map<string, string>();
  for (const login of logins) {
    const result = await seedAuth.api.signUpEmail({
      body: { email: login.email, password: PASSWORD, name: login.name },
    });
    users.set(login.email, result.user.id);
  }

  const bank = await prisma.bank.upsert({
    where: { routingNumber: "990000016" },
    update: { name: "MoolaVue Bank" },
    create: { name: "MoolaVue Bank", routingNumber: "990000016" },
  });
  const branch = await prisma.branch.upsert({
    where: { code: "1001" },
    update: { name: "Main Street", bankId: bank.id },
    create: {
      bankId: bank.id,
      name: "Main Street",
      code: "1001",
      phone: "608-555-0142",
      line1: "100 Main Street",
      city: "Madison",
      state: "WI",
      postalCode: "53703",
    },
  });

  const jordan = await prisma.person.create({
    data: {
      userId: users.get("jordan@moolavue.test"),
      firstName: "Jordan",
      lastName: "Harper",
      dateOfBirth: new Date("1984-03-12"),
      taxIdLast4: "1111",
      email: "jordan@moolavue.test",
      phone: "608-555-0101",
    },
  });
  const riley = await prisma.person.create({
    data: {
      userId: users.get("riley@moolavue.test"),
      firstName: "Riley",
      lastName: "Harper",
      dateOfBirth: new Date("1986-11-02"),
      taxIdLast4: "2222",
      email: "riley@moolavue.test",
      phone: "608-555-0102",
    },
  });
  const sam = await prisma.person.create({
    data: {
      firstName: "Sam",
      lastName: "Harper",
      dateOfBirth: new Date("2016-06-19"),
      taxIdLast4: "3333",
    },
  });

  const home = {
    line1: "18 Lakeland Avenue",
    city: "Madison",
    state: "WI",
    postalCode: "53704",
  };
  await prisma.address.createMany({
    data: [jordan, riley, sam].map((person) => ({
      personId: person.id,
      kind: "RESIDENTIAL" as const,
      isPrimary: true,
      ...home,
    })),
  });

  await prisma.household.create({
    data: {
      name: "Harper household",
      members: {
        create: [
          { personId: jordan.id, role: "PRIMARY" },
          { personId: riley.id, role: "SPOUSE" },
          { personId: sam.id, role: "CHILD" },
        ],
      },
    },
  });

  await prisma.staffAssignment.create({
    data: {
      userId: users.get("avery@moolavue.test")!,
      branchId: branch.id,
      role: "TELLER",
    },
  });

  const checking = await prisma.bankAccount.create({
    data: {
      branchId: branch.id,
      product: "CHECKING",
      number: "1001-10000001",
      nickname: "Household checking",
      owners: {
        create: [
          { personId: jordan.id, role: "PRIMARY" },
          { personId: riley.id, role: "JOINT" },
        ],
      },
    },
  });
  const savings = await prisma.bankAccount.create({
    data: {
      branchId: branch.id,
      product: "SAVINGS",
      number: "1001-10000002",
      nickname: "Jordan savings",
      owners: { create: { personId: jordan.id, role: "PRIMARY" } },
      buckets: {
        create: [{ name: "Emergency" }, { name: "Vacation" }],
      },
    },
    include: { buckets: true },
  });
  const custodial = await prisma.bankAccount.create({
    data: {
      branchId: branch.id,
      product: "SAVINGS",
      number: "1001-10000003",
      nickname: "Sam savings",
      owners: {
        create: [
          { personId: sam.id, role: "MINOR" },
          { personId: jordan.id, role: "CUSTODIAN" },
        ],
      },
    },
  });

  const averyId = users.get("avery@moolavue.test")!;
  const jordanId = users.get("jordan@moolavue.test")!;
  const emergency = savings.buckets.find((bucket) => bucket.name === "Emergency")!;
  const vacation = savings.buckets.find((bucket) => bucket.name === "Vacation")!;

  await post(branch.id, averyId, "OPENING", "seed-open-checking", "Opening deposit", [
    { glCode: "VAULT", side: "DEBIT", amountCents: 245000n },
    { accountId: checking.id, side: "CREDIT", amountCents: 245000n },
  ]);
  await post(branch.id, averyId, "OPENING", "seed-open-savings", "Opening deposit", [
    { glCode: "VAULT", side: "DEBIT", amountCents: 800000n },
    { accountId: savings.id, side: "CREDIT", amountCents: 800000n },
  ]);
  await post(branch.id, averyId, "OPENING", "seed-open-sam", "Opening deposit", [
    { glCode: "VAULT", side: "DEBIT", amountCents: 64000n },
    { accountId: custodial.id, side: "CREDIT", amountCents: 64000n },
  ]);
  await post(branch.id, jordanId, "BUCKET_MOVE", "seed-emergency", "Set aside emergency savings", [
    { accountId: savings.id, side: "DEBIT", amountCents: 500000n },
    { accountId: savings.id, bucketId: emergency.id, side: "CREDIT", amountCents: 500000n },
  ]);
  await post(branch.id, jordanId, "BUCKET_MOVE", "seed-vacation", "Set aside vacation savings", [
    { accountId: savings.id, side: "DEBIT", amountCents: 120000n },
    { accountId: savings.id, bucketId: vacation.id, side: "CREDIT", amountCents: 120000n },
  ]);
  await post(branch.id, averyId, "WITHDRAWAL", "seed-cash", "Cash withdrawal", [
    { accountId: checking.id, side: "DEBIT", amountCents: 8000n },
    { glCode: "VAULT", side: "CREDIT", amountCents: 8000n },
  ]);
  await post(branch.id, jordanId, "TRANSFER", "seed-to-savings", "Move to savings", [
    { accountId: checking.id, side: "DEBIT", amountCents: 20000n },
    { accountId: savings.id, side: "CREDIT", amountCents: 20000n },
  ]);

  console.log("Seeded MoolaVue Bank. Password for every login: " + PASSWORD);
}

async function post(
  branchId: string,
  createdByUserId: string,
  kind: "OPENING" | "BUCKET_MOVE" | "WITHDRAWAL" | "TRANSFER",
  idempotencyKey: string,
  memo: string,
  legs: Leg[],
) {
  assertBalanced(legs);
  await prisma.transaction.create({
    data: {
      branchId,
      kind,
      memo,
      idempotencyKey,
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

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });

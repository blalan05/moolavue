import "dotenv/config";
import { prismaAdapter } from "@prisma/orm-better-auth";
import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import { betterAuth } from "better-auth";

import { assertBalanced, type Leg } from "../src/domain/ledger";
import { normalizeAnswer } from "../src/domain/verification";
import type { Contract } from "../src/prisma/contract";
import contractJson from "../src/prisma/contract.json" with { type: "json" };

const PASSWORD = "MoolaVue-learn-1";
const databaseUrl = process.env.DATABASE_URL;
const secret = process.env.BETTER_AUTH_SECRET;
const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

if (!databaseUrl || !secret) {
  throw new Error("DATABASE_URL and BETTER_AUTH_SECRET must be set before seeding.");
}

const db = postgres({ contract: contractFromJson<Contract>(contractJson), url: databaseUrl });
const { public: orm } = db.orm;
const seedAuth = betterAuth({
  database: prismaAdapter(db),
  emailAndPassword: { enabled: true },
  secret,
  baseURL,
});

const logins = [
  { email: "jordan@moolavue.test", name: "Jordan Harper" },
  { email: "riley@moolavue.test", name: "Riley Harper" },
  { email: "avery@moolavue.test", name: "Avery Chen" },
  { email: "morgan@moolavue.test", name: "Morgan Ellis" },
  { email: "casey@moolavue.test", name: "Casey Brooks" },
] as const;

async function seedVerification(personId: string, pin: string, answers: [questionId: string, answer: string][]) {
  const { password } = await seedAuth.$context;
  await orm.Person.where({ id: personId }).update({ verificationPinHash: await password.hash(pin) });
  for (const [questionId, answer] of answers) {
    await orm.SecurityAnswer.create({ personId, questionId, answerHash: await password.hash(normalizeAnswer(answer)) });
  }
}

const BAKERY_DOCUMENTS = [
  "articles-organization",
  "operating-agreement",
  "dba-certificate",
  "ein-letter",
  "ownership-certification",
];
const CLUB_DOCUMENTS = [
  "articles-incorporation",
  "bylaws",
  "signer-resolution",
  "determination-letter",
  "ein-letter",
  "ownership-certification",
];

async function main() {
  await orm.PaymentRequest.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.LedgerEntry.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.Transaction.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.Bucket.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.AccountOwner.where((m) => m.accountId.isNotNull()).deleteAndCount();
  await orm.BankAccount.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.Organization.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.HouseholdMember.where((m) => m.householdId.isNotNull()).deleteAndCount();
  await orm.Household.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.Address.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.StaffAssignment.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.Person.where((m) => m.id.isNotNull()).deleteAndCount();
  await orm.User.where((m) => m.email.in(logins.map((login) => login.email))).deleteAndCount();

  const users = new Map<string, string>();
  for (const login of logins) {
    const result = await seedAuth.api.signUpEmail({
      body: { email: login.email, password: PASSWORD, name: login.name },
    });
    users.set(login.email, result.user.id);
  }

  const bankRow = { name: "MoolaVue Bank", routingNumber: "990000016" };
  const bank =
    (await orm.Bank.where({ routingNumber: bankRow.routingNumber }).update({ name: bankRow.name })) ??
    (await orm.Bank.create(bankRow));
  const branch = await upsertBranch({
    bankId: bank.id,
    name: "Main Street",
    code: "1001",
    phone: "608-555-0142",
    line1: "100 Main Street",
    city: "Madison",
    state: "WI",
    postalCode: "53703",
  });
  const monroe = await upsertBranch({
    bankId: bank.id,
    name: "Monroe Street",
    code: "1002",
    phone: "608-555-0177",
    line1: "2400 Monroe Street",
    city: "Madison",
    state: "WI",
    postalCode: "53711",
  });

  const jordan = await orm.Person.create({
    userId: users.get("jordan@moolavue.test")!,
    firstName: "Jordan",
    lastName: "Harper",
    dateOfBirth: "1984-03-12",
    taxIdLast4: "1111",
    email: "jordan@moolavue.test",
    phone: "608-555-0101",
  });
  await seedVerification(jordan.id, "2468", [
    ["first-pet", "Biscuit"],
    ["birth-city", "Eau Claire"],
  ]);
  const riley = await orm.Person.create({
    userId: users.get("riley@moolavue.test")!,
    firstName: "Riley",
    lastName: "Harper",
    dateOfBirth: "1986-11-02",
    taxIdLast4: "2222",
    email: "riley@moolavue.test",
    phone: "608-555-0102",
  });
  const sam = await orm.Person.create({
    firstName: "Sam",
    lastName: "Harper",
    dateOfBirth: "2016-06-19",
    taxIdLast4: "3333",
  });

  const home = {
    line1: "18 Lakeland Avenue",
    city: "Madison",
    state: "WI",
    postalCode: "53704",
  };
  await orm.Address.createAndCount(
    [jordan, riley, sam].map((person) => ({
      personId: person.id,
      kind: "RESIDENTIAL" as const,
      isPrimary: true,
      ...home,
    })),
  );

  await orm.Household.create({
    name: "Harper household",
    members: (members) =>
      members.create([
        { personId: jordan.id, role: "PRIMARY" },
        { personId: riley.id, role: "SPOUSE" },
        { personId: sam.id, role: "CHILD" },
      ]),
  });

  await orm.StaffAssignment.create({
    userId: users.get("avery@moolavue.test")!,
    branchId: branch.id,
    role: "TELLER",
  });
  // The president's assignment names a home branch; the role reads every branch.
  await orm.StaffAssignment.create({
    userId: users.get("morgan@moolavue.test")!,
    branchId: branch.id,
    role: "BANK_ADMIN",
  });
  await orm.StaffAssignment.create({
    userId: users.get("casey@moolavue.test")!,
    branchId: monroe.id,
    role: "BRANCH_MANAGER",
  });

  const checking = await orm.BankAccount.create({
    branchId: branch.id,
    product: "CHECKING",
    number: "1001-10000001",
    nickname: "Household checking",
    owners: (owners) =>
      owners.create([
        { personId: jordan.id, role: "PRIMARY" },
        { personId: riley.id, role: "JOINT" },
      ]),
  });
  const savings = await orm.BankAccount.create({
    branchId: branch.id,
    product: "SAVINGS",
    number: "1001-10000002",
    nickname: "Jordan savings",
    owners: (owners) => owners.create([{ personId: jordan.id, role: "PRIMARY" }]),
    buckets: (buckets) => buckets.create([{ name: "Emergency" }, { name: "Vacation" }]),
  });
  const custodial = await orm.BankAccount.create({
    branchId: branch.id,
    product: "SAVINGS",
    number: "1001-10000003",
    nickname: "Sam savings",
    owners: (owners) =>
      owners.create([
        { personId: sam.id, role: "MINOR" },
        { personId: jordan.id, role: "CUSTODIAN" },
      ]),
  });

  const rileySavings = await orm.BankAccount.create({
    branchId: monroe.id,
    product: "SAVINGS",
    number: "1002-10000004",
    nickname: "Riley savings",
    owners: (owners) => owners.create([{ personId: riley.id, role: "PRIMARY" }]),
  });

  const averyId = users.get("avery@moolavue.test")!;
  const caseyId = users.get("casey@moolavue.test")!;
  const jordanId = users.get("jordan@moolavue.test")!;
  const savingsBuckets = await orm.Bucket.where({ accountId: savings.id }).all();
  const emergency = savingsBuckets.find((bucket) => bucket.name === "Emergency")!;
  const vacation = savingsBuckets.find((bucket) => bucket.name === "Vacation")!;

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
  await post(monroe.id, caseyId, "OPENING", "seed-open-riley", "Opening deposit", [
    { glCode: "VAULT", side: "DEBIT", amountCents: 150000n },
    { accountId: rileySavings.id, side: "CREDIT", amountCents: 150000n },
  ]);
  await post(monroe.id, caseyId, "DEPOSIT", "seed-riley-cash", "Cash deposit", [
    { glCode: "VAULT", side: "DEBIT", amountCents: 32500n },
    { accountId: rileySavings.id, side: "CREDIT", amountCents: 32500n },
  ]);

  await seedOrganizations({ branchId: branch.id, staffUserId: averyId, jordanId: jordan.id, rileyId: riley.id });

  console.log("Seeded MoolaVue Bank. Password for every login: " + PASSWORD);
}

// A bakery LLC the Harpers own, and a youth soccer club where Riley is
// treasurer. Both have their paperwork done and a second-signer limit.
async function seedOrganizations(ids: { branchId: string; staffUserId: string; jordanId: string; rileyId: string }) {
  const address = { line1: "410 Atwood Avenue", city: "Madison", state: "WI", postalCode: "53704" };
  const bakery = await orm.Organization.create({
    legalName: "Harper Bakery LLC",
    dbaName: "Lakeland Bakery",
    entityType: "LLC",
    einLast4: "4455",
    formationState: "WI",
    phone: "608-555-0190",
    ...address,
    dualApprovalCents: 500000n,
    members: (members) =>
      members.create([
        { personId: ids.jordanId, title: "Managing member", isSigner: true, isController: true, ownershipPercent: 60 },
        { personId: ids.rileyId, title: "Member", isSigner: true, ownershipPercent: 40 },
      ]),
    documents: (documents) =>
      documents.create(BAKERY_DOCUMENTS.map((kind) => ({ kind, receivedByUserId: ids.staffUserId }))),
  });
  const club = await orm.Organization.create({
    legalName: "Eau Claire Youth Soccer Club",
    entityType: "NONPROFIT_501C3",
    einLast4: "7788",
    formationState: "WI",
    email: "treasurer@ecysc.test",
    line1: "2 Soccer Park Drive",
    city: "Eau Claire",
    state: "WI",
    postalCode: "54701",
    dualApprovalCents: 100000n,
    members: (members) =>
      members.create([
        { personId: ids.rileyId, title: "Treasurer", isSigner: true, isController: true },
        { personId: ids.jordanId, title: "Board president", isSigner: true },
      ]),
    documents: (documents) =>
      documents.create(CLUB_DOCUMENTS.map((kind) => ({ kind, receivedByUserId: ids.staffUserId }))),
  });

  const openings: [string, string, "CHECKING" | "SAVINGS", string, bigint][] = [
    [bakery.id, "1001-20000001", "CHECKING", "Bakery operating", 1250000n],
    [bakery.id, "1001-20000002", "SAVINGS", "Bakery reserve", 2000000n],
    [club.id, "1001-20000003", "CHECKING", "Club checking", 320000n],
  ];
  for (const [organizationId, number, product, nickname, cents] of openings) {
    const account = await orm.BankAccount.create({
      branchId: ids.branchId,
      product,
      number,
      nickname,
      organizationId,
      owners: (owners) =>
        owners.create([
          { personId: ids.jordanId, role: "SIGNER" },
          { personId: ids.rileyId, role: "SIGNER" },
        ]),
    });
    await post(ids.branchId, ids.staffUserId, "OPENING", `seed-open-${number}`, "Opening deposit", [
      { glCode: "VAULT", side: "DEBIT", amountCents: cents },
      { accountId: account.id, side: "CREDIT", amountCents: cents },
    ]);
  }
}

// `code` is a unique index, not a constraint, so upsert cannot target it.
async function upsertBranch(row: {
  bankId: string;
  name: string;
  code: string;
  phone: string;
  line1: string;
  city: string;
  state: string;
  postalCode: string;
}) {
  const updated = await orm.Branch.where({ code: row.code }).update({ name: row.name, bankId: row.bankId });
  return updated ?? orm.Branch.create(row);
}

async function post(
  branchId: string,
  createdByUserId: string,
  kind: "OPENING" | "BUCKET_MOVE" | "DEPOSIT" | "WITHDRAWAL" | "TRANSFER",
  idempotencyKey: string,
  memo: string,
  legs: Leg[],
) {
  assertBalanced(legs);
  await orm.Transaction.create({
    branchId,
    kind,
    memo,
    idempotencyKey,
    createdByUserId,
    entries: (entries) =>
      entries.create(
        legs.map((leg) => ({
          accountId: leg.accountId ?? null,
          bucketId: leg.bucketId ?? null,
          glCode: leg.glCode ?? null,
          side: leg.side,
          amountCents: leg.amountCents,
        })),
      ),
  });
}

main()
  .then(() => db.close())
  .catch(async (error) => {
    console.error(error);
    await db.close();
    process.exit(1);
  });

import { beforeAll, describe, expect, it } from "vitest";

import { auth, LOGIN_DISABLED_MESSAGE } from "./auth";
import type { NewPerson } from "./forms";
import { balancesFor, postTransaction } from "./ledger";
import {
  accountActivity,
  addCoOwner,
  addHouseholdMember,
  createHousehold,
  openAccountFor,
  openChildAccount,
  postCashFor,
  removeHouseholdMember,
  resetMemberPassword,
  setAccountFrozen,
  setHouseholdRole,
  setLoginEnabled,
  transactionsCsv,
  transferBetween,
} from "./members";
import { db } from "./db";
import {
  PASSWORD,
  createAccount,
  createBranch,
  createLogin,
  createPerson,
  createStaff,
  fund,
  hasDatabase,
  uid,
} from "./testing/fixtures";

const TODAY = new Date("2026-12-01T12:00:00Z");

function newPerson(overrides: Partial<NewPerson> = {}): NewPerson {
  return {
    firstName: "New",
    lastName: `Person ${uid()}`,
    dateOfBirth: new Date("1992-05-05"),
    taxIdLast4: "1234",
    email: null,
    phone: null,
    ...overrides,
  };
}

describe.skipIf(!hasDatabase)("member actions", () => {
  let branchId: string;
  let staffId: string;

  beforeAll(async () => {
    const branch = await createBranch();
    branchId = branch.id;
    const staff = await createStaff(branchId);
    staffId = (await db.orm.public.User.firstOrThrow({ email: staff.email })).id;
  });

  const sessionCount = async (userId: string) =>
    (await db.orm.public.Session.where({ userId }).aggregate((a) => ({ n: a.count() }))).n;
  const peopleNamed = async (lastName: string) =>
    (await db.orm.public.Person.where({ lastName }).aggregate((a) => ({ n: a.count() }))).n;

  const opening = (amountCents = 5_000n) => ({
    branchId,
    product: "CHECKING" as const,
    nickname: null,
    amountCents,
    memo: "Opening deposit",
    idempotencyKey: `test-${uid()}`,
    createdByUserId: staffId,
  });

  it("opens one account with its opening deposit when the form is submitted twice", async () => {
    const member = await createPerson();
    const input = opening(7_500n);
    await Promise.all([openAccountFor(member.id, input), openAccountFor(member.id, input)]);
    const accounts = await db.orm.public.BankAccount.where((a) =>
      a.owners.some((o) => o.personId.eq(member.id)),
    ).all();
    expect(accounts).toHaveLength(1);
    const balances = await balancesFor([accounts[0]!.id]);
    expect(balances.get(accounts[0]!.id)).toEqual({ balance: 7_500n, available: 7_500n });
  });

  it("opens a child account with the member as custodian and adds the child to the household", async () => {
    const parent = await createPerson();
    const household = await db.orm.public.Household.create({
      name: `Household ${uid()}`,
      members: (members) => members.create([{ personId: parent.id, role: "PRIMARY" }]),
    });
    const accountId = await openChildAccount(
      parent.id,
      newPerson({ firstName: "Kid", dateOfBirth: new Date("2016-03-01") }),
      { ...opening(2_000n), product: "SAVINGS" },
      TODAY,
    );
    const owners = await db.orm.public.AccountOwner.where({ accountId: accountId! }).include("person").all();
    expect(owners.map((owner) => [owner.person.firstName, owner.role]).sort()).toEqual([
      ["Kid", "MINOR"],
      ["Test", "CUSTODIAN"],
    ]);
    const kid = owners.find((owner) => owner.role === "MINOR")!.personId;
    const membership = await db.orm.public.HouseholdMember.where({ householdId: household.id, personId: kid }).first();
    expect(membership?.role).toBe("CHILD");
  });

  it("refuses a child account for an adult and writes nothing", async () => {
    const parent = await createPerson();
    const adult = newPerson({ dateOfBirth: new Date("2008-11-30") });
    await expect(openChildAccount(parent.id, adult, opening(), TODAY)).rejects.toThrow(/under 18/);
    expect(await peopleNamed(adult.lastName)).toBe(0);
  });

  it("adds an existing person as a joint owner once", async () => {
    const member = await createPerson();
    const partner = await createPerson();
    const account = await createAccount({ branchId, product: "CHECKING", owners: [[member.id, "PRIMARY"]] });
    await addCoOwner(member.id, account.id, "JOINT", { personId: partner.id });
    await expect(addCoOwner(member.id, account.id, "JOINT", { personId: partner.id })).rejects.toThrow(
      /already owns/,
    );
    const owner = await db.orm.public.AccountOwner.where({ accountId: account.id, personId: partner.id }).first();
    expect(owner?.role).toBe("JOINT");
  });

  it("creates a new co-owner once when the form is resubmitted", async () => {
    const member = await createPerson();
    const account = await createAccount({ branchId, product: "CHECKING", owners: [[member.id, "PRIMARY"]] });
    const partner = newPerson();
    await addCoOwner(member.id, account.id, "JOINT", { newPerson: partner });
    await addCoOwner(member.id, account.id, "JOINT", { newPerson: partner });
    expect(await peopleNamed(partner.lastName)).toBe(1);
  });

  it("only acts on the member's own accounts", async () => {
    const member = await createPerson();
    const stranger = await createPerson();
    const theirs = await createAccount({ branchId, product: "CHECKING", owners: [[stranger.id, "PRIMARY"]] });
    await expect(addCoOwner(member.id, theirs.id, "JOINT", { personId: member.id })).rejects.toThrow(
      /this member's accounts/,
    );
    await expect(setAccountFrozen(member.id, theirs.id, true)).rejects.toThrow(/this member's accounts/);
    await expect(transactionsCsv(member.id, [theirs.id])).rejects.toThrow(/this member's accounts/);
    await expect(
      postCashFor(member.id, {
        accountId: theirs.id,
        direction: "deposit",
        amountCents: 100n,
        memo: "Cash",
        idempotencyKey: `test-${uid()}`,
        createdByUserId: staffId,
      }),
    ).rejects.toThrow(/this member's accounts/);
  });

  it("stops postings while an account is frozen", async () => {
    const member = await createPerson();
    const account = await createAccount({ branchId, product: "CHECKING", owners: [[member.id, "PRIMARY"]] });
    const deposit = () =>
      postCashFor(member.id, {
        accountId: account.id,
        direction: "deposit",
        amountCents: 100n,
        memo: "Cash",
        idempotencyKey: `test-${uid()}`,
        createdByUserId: staffId,
      });
    await setAccountFrozen(member.id, account.id, true);
    await expect(deposit()).rejects.toThrow(/not open/);
    await setAccountFrozen(member.id, account.id, false);
    await deposit();
    expect((await balancesFor([account.id])).get(account.id)?.balance).toBe(100n);
  });

  it("does not reopen a closed account", async () => {
    const member = await createPerson();
    const account = await createAccount({
      branchId,
      product: "CHECKING",
      owners: [[member.id, "PRIMARY"]],
      status: "CLOSED",
    });
    await expect(setAccountFrozen(member.id, account.id, false)).rejects.toThrow(/closed/);
  });

  it("turns a login off, ending its sessions, and back on", async () => {
    const login = await createLogin("Member Login");
    const member = await createPerson(login.userId);
    const signIn = () =>
      auth.api.signInEmail({ body: { email: login.email, password: PASSWORD }, asResponse: true });
    expect((await signIn()).ok).toBe(true);
    expect(await sessionCount(login.userId)).toBeGreaterThan(0);

    await setLoginEnabled(member.id, false, staffId);
    expect(await sessionCount(login.userId)).toBe(0);
    const refused = await signIn();
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain(LOGIN_DISABLED_MESSAGE);

    await setLoginEnabled(member.id, true, staffId);
    expect((await signIn()).ok).toBe(true);
  });

  it("refuses to turn off a login for someone with no login, or the staff member's own", async () => {
    const noLogin = await createPerson();
    await expect(setLoginEnabled(noLogin.id, false, staffId)).rejects.toThrow(/no online login/);
    const self = await createPerson(staffId);
    await expect(setLoginEnabled(self.id, false, staffId)).rejects.toThrow(/your own login/);
  });

  it("resets a password to a temporary one and ends the member's sessions", async () => {
    const login = await createLogin("Reset Me");
    const member = await createPerson(login.userId);
    const signIn = (password: string) =>
      auth.api.signInEmail({ body: { email: login.email, password }, asResponse: true });
    expect((await signIn(PASSWORD)).ok).toBe(true);

    const temporary = await resetMemberPassword(member.id, staffId);
    expect(temporary).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
    expect(await sessionCount(login.userId)).toBe(0);
    expect((await signIn(PASSWORD)).ok).toBe(false);
    expect((await signIn(temporary)).ok).toBe(true);
    await expect(resetMemberPassword(member.id, login.userId)).rejects.toThrow(/your own password/);
  });

  it("manages household members and keeps a primary", async () => {
    const member = await createPerson();
    const spouse = await createPerson();
    const household = await createHousehold(member.id, `  Test   household ${uid()} `);
    expect(household.name).toMatch(/^Test household /);

    await addHouseholdMember(member.id, household.id, spouse.id, "SPOUSE");
    await expect(addHouseholdMember(member.id, household.id, spouse.id, "OTHER")).rejects.toThrow(/already/);
    await expect(setHouseholdRole(member.id, household.id, member.id, "SPOUSE")).rejects.toThrow(/primary/);
    await expect(removeHouseholdMember(member.id, household.id, member.id)).rejects.toThrow(/primary/);

    await setHouseholdRole(member.id, household.id, spouse.id, "PRIMARY");
    await removeHouseholdMember(member.id, household.id, member.id);
    const left = await db.orm.public.HouseholdMember.where({ householdId: household.id }).all();
    expect(left.map((row) => [row.personId, row.role])).toEqual([[spouse.id, "PRIMARY"]]);

    await expect(removeHouseholdMember(member.id, household.id, spouse.id)).rejects.toThrow(/this member's households/);
    await removeHouseholdMember(spouse.id, household.id, spouse.id);
    expect(await db.orm.public.Household.first({ id: household.id })).toBeNull();
  });

  it("transfers between the member's accounts but not out of a minor's", async () => {
    const parent = await createPerson();
    const kid = await createPerson();
    const checking = await createAccount({ branchId, product: "CHECKING", owners: [[parent.id, "PRIMARY"]] });
    const savings = await createAccount({
      branchId,
      product: "SAVINGS",
      owners: [
        [kid.id, "MINOR"],
        [parent.id, "CUSTODIAN"],
      ],
    });
    const kidChecking = await createAccount({ branchId, product: "CHECKING", owners: [[kid.id, "PRIMARY"]] });
    await fund(branchId, staffId, checking.id, 10_000n);
    await fund(branchId, staffId, savings.id, 1_000n);

    await transferBetween(parent.id, {
      fromAccountId: checking.id,
      toAccountId: savings.id,
      amountCents: 2_500n,
      memo: "Allowance",
      idempotencyKey: `test-${uid()}`,
      createdByUserId: staffId,
    });
    const balances = await balancesFor([checking.id, savings.id]);
    expect(balances.get(checking.id)?.balance).toBe(7_500n);
    expect(balances.get(savings.id)?.balance).toBe(3_500n);

    await expect(
      transferBetween(kid.id, {
        fromAccountId: savings.id,
        toAccountId: kidChecking.id,
        amountCents: 100n,
        memo: "Spend",
        idempotencyKey: `test-${uid()}`,
        createdByUserId: staffId,
      }),
    ).rejects.toThrow(/cannot move money/);
  });

  it("exports postings with a running balance and defuses formula memos", async () => {
    const member = await createPerson();
    const account = await createAccount({ branchId, product: "SAVINGS", owners: [[member.id, "PRIMARY"]] });
    await fund(branchId, staffId, account.id, 10_000n);
    await postTransaction({
      branchId,
      kind: "WITHDRAWAL",
      memo: '=HYPERLINK("x")',
      idempotencyKey: `test-${uid()}`,
      createdByUserId: staffId,
      legs: [
        { accountId: account.id, side: "DEBIT", amountCents: 2_550n },
        { glCode: "VAULT", side: "CREDIT", amountCents: 2_550n },
      ],
    });
    const lines = (await transactionsCsv(member.id, [account.id])).trimEnd().split("\r\n");
    expect(lines[0]).toBe('"Posted (Central)","Account","Product","Kind","Memo","Amount","Balance"');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"Opening deposit","Test setup","100.00","100.00"');
    expect(lines[2]).toContain(`"Withdrawal","'=HYPERLINK(""x"")","-25.50","74.50"`);
  });

  it("shows an account's latest postings first with the balance after each", async () => {
    const member = await createPerson();
    const account = await createAccount({ branchId, product: "CHECKING", owners: [[member.id, "PRIMARY"]] });
    await fund(branchId, staffId, account.id, 10_000n);
    await postCashFor(member.id, {
      accountId: account.id,
      direction: "withdrawal",
      amountCents: 1_200n,
      memo: "Cash out",
      idempotencyKey: `test-${uid()}`,
      createdByUserId: staffId,
    });
    const activity = await accountActivity(member.id, account.id, 1);
    expect(activity.total).toBe(2);
    expect(activity.postings).toHaveLength(1);
    expect(activity.postings[0]).toMatchObject({ amount: -1_200n, balance: 8_800n, tx: { memo: "Cash out" } });
    expect(activity.account.owners.map((owner) => owner.personId)).toEqual([member.id]);

    const stranger = await createPerson();
    await expect(accountActivity(stranger.id, account.id)).rejects.toThrow(/this member's accounts/);
  });
});

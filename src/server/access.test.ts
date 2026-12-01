import { createRequestEvent } from "@solidjs/web";
import { provideRequestEvent } from "@solidjs/web/storage";
import { beforeAll, describe, expect, it } from "vitest";

import {
  accountsForPerson,
  assertCanDebit,
  canDebit,
  loadViewer,
  reportScopeFor,
  requirePerson,
  requireStaff,
} from "./access";
import { auth } from "./auth";
import {
  PASSWORD,
  createAccount,
  createBranch,
  createLogin,
  createPerson,
  createStaff,
  hasDatabase,
  uid,
} from "./testing/fixtures";

describe("canDebit", () => {
  it("lets primary, joint, and custodian owners move money", () => {
    expect(canDebit("PRIMARY")).toBe(true);
    expect(canDebit("JOINT")).toBe(true);
    expect(canDebit("CUSTODIAN")).toBe(true);
  });

  it("does not let a minor or an unknown role move money", () => {
    expect(canDebit("MINOR")).toBe(false);
    expect(canDebit("TELLER")).toBe(false);
  });
});

describe.skipIf(!hasDatabase)("account access", () => {
  let parent: string;
  let child: string;
  let partner: string;
  let stranger: string;
  let joint: string;
  let custodial: string;
  let parentOnly: string;

  beforeAll(async () => {
    const branch = await createBranch();
    [parent, child, partner, stranger] = await Promise.all(
      [1, 2, 3, 4].map(async () => (await createPerson()).id),
    );
    joint = (
      await createAccount({
        branchId: branch.id,
        product: "CHECKING",
        owners: [
          [parent, "PRIMARY"],
          [partner, "JOINT"],
        ],
      })
    ).id;
    custodial = (
      await createAccount({
        branchId: branch.id,
        product: "SAVINGS",
        owners: [
          [child, "MINOR"],
          [parent, "CUSTODIAN"],
        ],
      })
    ).id;
    parentOnly = (
      await createAccount({ branchId: branch.id, product: "SAVINGS", owners: [[parent, "PRIMARY"]] })
    ).id;
  });

  const ids = async (personId: string) => (await accountsForPerson(personId)).map((a) => a.id).sort();

  it("shows each person the accounts they own or hold as custodian", async () => {
    expect(await ids(parent)).toEqual([joint, custodial, parentOnly].sort());
    expect(await ids(partner)).toEqual([joint]);
    expect(await ids(child)).toEqual([custodial]);
    expect(await ids(stranger)).toEqual([]);
  });

  it("lets owners and custodians debit", async () => {
    await expect(assertCanDebit(parent, joint)).resolves.toMatchObject({ role: "PRIMARY" });
    await expect(assertCanDebit(partner, joint)).resolves.toMatchObject({ role: "JOINT" });
    await expect(assertCanDebit(parent, custodial)).resolves.toMatchObject({ role: "CUSTODIAN" });
  });

  it("refuses a minor, a non-owner, and a co-owner of a different account", async () => {
    await expect(assertCanDebit(child, custodial)).rejects.toThrow(/cannot move money/);
    await expect(assertCanDebit(stranger, joint)).rejects.toThrow(/cannot move money/);
    await expect(assertCanDebit(partner, parentOnly)).rejects.toThrow(/cannot move money/);
  });
});

describe.skipIf(!hasDatabase)("sessions", () => {
  let member: { email: string; userId: string; personId: string };
  let teller: { email: string; userId: string };

  beforeAll(async () => {
    const branch = await createBranch();
    const login = await createLogin("Test Member");
    member = { ...login, personId: (await createPerson(login.userId)).id };
    teller = await createStaff(branch.id);
  });

  async function cookieFor(email: string, password = PASSWORD) {
    const response = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
    if (!response.ok) throw new Error(`sign-in returned ${response.status}`);
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  }

  function asRequest<T>(cookie: string | null, run: () => Promise<T>) {
    const headers = new Headers(cookie ? { cookie } : {});
    const event = createRequestEvent(new Request("http://localhost:3000/", { headers }));
    return provideRequestEvent(event, run);
  }

  it("has no viewer without a session cookie", async () => {
    expect(await asRequest(null, loadViewer)).toBeNull();
    await expect(asRequest(null, requirePerson)).rejects.toThrow(/Sign in required/);
  });

  it("resolves a member's session to their person", async () => {
    const viewer = await asRequest(await cookieFor(member.email), requirePerson);
    expect(viewer.userId).toBe(member.userId);
    expect(viewer.person.id).toBe(member.personId);
    expect(viewer.staff).toBeNull();
  });

  it("resolves a teller's session to their branch, with no member profile", async () => {
    const cookie = await cookieFor(teller.email);
    const viewer = await asRequest(cookie, requireStaff);
    expect(viewer.staff).toMatchObject({ role: "TELLER" });
    await expect(asRequest(cookie, requirePerson)).rejects.toThrow(/no member profile/);
  });

  async function reportScopeOf(email: string) {
    const viewer = await asRequest(await cookieFor(email), loadViewer);
    return reportScopeFor(viewer!.staff);
  }

  it("gives reports to the president for every branch and to a manager for their branch", async () => {
    const branch = await createBranch();
    const president = await createStaff(branch.id, "BANK_ADMIN");
    const manager = await createStaff(branch.id, "BRANCH_MANAGER");
    expect(await reportScopeOf(president.email)).toEqual({ branchId: null, label: "All branches" });
    expect(await reportScopeOf(manager.email)).toMatchObject({ branchId: branch.id });
  });

  it("keeps tellers and members out of reports", async () => {
    expect(await reportScopeOf(teller.email)).toBeNull();
    expect(await reportScopeOf(member.email)).toBeNull();
  });

  it("keeps a member out of staff tools", async () => {
    await expect(asRequest(await cookieFor(member.email), requireStaff)).rejects.toThrow(
      /Staff access required/,
    );
  });

  it("ignores a forged session cookie", async () => {
    const forged = `better-auth.session_token=${uid()}.${uid()}`;
    expect(await asRequest(forged, loadViewer)).toBeNull();
  });

  it("rejects a wrong password", async () => {
    await expect(cookieFor(member.email, "not-the-password")).rejects.toThrow();
  });

  it("keeps public sign-up closed", async () => {
    await expect(
      auth.api.signUpEmail({
        body: { email: `${uid()}@moolavue.test`, password: PASSWORD, name: "Walk-in" },
      }),
    ).rejects.toThrow();
  });
});

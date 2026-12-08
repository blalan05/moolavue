import { beforeAll, describe, expect, it } from "vitest";

import { memberProblem, missingForOpening, requiredDocuments } from "../domain/organizations";
import { balancesFor } from "./ledger";
import { createMember, postCashFor, transferBetween } from "./members";
import {
  approvePayment,
  closePayment,
  createOrganization,
  type NewOrganization,
  openOrganizationAccount,
  removeOrganizationMember,
  setDocumentReceived,
  setDualApproval,
  setOrganizationMember,
} from "./organizations";
import { db } from "./db";
import { createAccount, createBranch, createPerson, createStaff, fund, hasDatabase, uid } from "./testing/fixtures";

const signer = { isSigner: true, isController: false, ownershipPercent: null };

describe("organization rules", () => {
  it("asks businesses for owners and nonprofits for none", () => {
    expect(memberProblem("NONPROFIT_501C3", { ...signer, ownershipPercent: 50 }, [])).toMatch(/no owners/);
    expect(memberProblem("LLC", { ...signer, ownershipPercent: 60 }, [{ ...signer, ownershipPercent: 50 }])).toMatch(
      /more than 100%/,
    );
    expect(memberProblem("SOLE_PROPRIETOR", { ...signer, ownershipPercent: 40 }, [])).toMatch(/owns 100%/);
    expect(memberProblem("LLC", { isSigner: false, isController: false, ownershipPercent: null }, [])).toMatch(
      /Give them a role/,
    );
    expect(memberProblem("LLC", { ...signer, ownershipPercent: 40 }, [{ ...signer, ownershipPercent: 60 }])).toBeNull();
  });

  it("lists the documents each kind of organization brings", () => {
    expect(requiredDocuments({ entityType: "NONPROFIT_501C3", dbaName: null, einLast4: "1234" })).toContain(
      "determination-letter",
    );
    expect(requiredDocuments({ entityType: "LLC", dbaName: "Bakes", einLast4: "1234" })).toEqual([
      "articles-organization",
      "operating-agreement",
      "dba-certificate",
      "ein-letter",
      "ownership-certification",
    ]);
    expect(requiredDocuments({ entityType: "SOLE_PROPRIETOR", dbaName: null, einLast4: null })).toEqual([]);
  });

  it("says what is missing before an account can open", () => {
    const missing = missingForOpening({
      entityType: "ASSOCIATION",
      dbaName: null,
      einLast4: null,
      members: [signer],
      documents: ["constitution"],
    });
    expect(missing).toEqual([
      "The EIN",
      "The controlling person",
      "Minutes electing the officers and naming the signers",
      "IRS EIN confirmation letter (CP 575 or 147C)",
      "Beneficial ownership certification, signed",
    ]);
  });
});

describe.skipIf(!hasDatabase)("organizations", () => {
  let branchId: string;
  let staffId: string;

  beforeAll(async () => {
    branchId = (await createBranch()).id;
    staffId = (await createStaff(branchId)).userId;
  });

  const org = (overrides: Partial<NewOrganization> = {}): NewOrganization => ({
    legalName: `Test Org ${uid()}`,
    dbaName: null,
    entityType: "LLC",
    einLast4: "4321",
    formationState: "WI",
    email: null,
    phone: null,
    line1: "1 Market Street",
    line2: null,
    city: "Madison",
    state: "WI",
    postalCode: "53703",
    ...overrides,
  });

  const opening = (amountCents = 50_000n) => ({
    branchId,
    product: "CHECKING" as const,
    nickname: null,
    amountCents,
    memo: "Opening deposit",
    idempotencyKey: `test-${uid()}`,
    createdByUserId: staffId,
  });

  // An LLC with two signers, one of them the controlling owner, and every
  // document received.
  async function readyLlc() {
    const organization = await createOrganization(org());
    const owner = await createPerson();
    const partner = await createPerson();
    await setOrganizationMember(organization.id, owner.id, {
      title: "Managing member",
      isSigner: true,
      isController: true,
      ownershipPercent: 70,
    });
    await setOrganizationMember(organization.id, partner.id, { title: null, ...signer, ownershipPercent: 30 });
    for (const kind of requiredDocuments(organization)) {
      await setDocumentReceived(organization.id, kind, true, staffId);
    }
    return { organization, owner, partner };
  }

  it("creates a member with a residential address, once", async () => {
    const person = {
      firstName: "Dana",
      lastName: `New ${uid()}`,
      dateOfBirth: new Date("1990-04-04"),
      taxIdLast4: "5555",
      email: null,
      phone: null,
    };
    const address = { line1: "5 Oak Street", line2: "", city: "Madison", state: "WI", postalCode: "53703" };
    const created = await createMember(person, address);
    const addresses = await db.orm.public.Address.where({ personId: created.id }).all();
    expect(addresses).toMatchObject([{ kind: "RESIDENTIAL", isPrimary: true, line2: null }]);
    await expect(createMember({ ...person, lastName: person.lastName.toUpperCase() }, address)).rejects.toThrow(
      /already a member/,
    );
  });

  it("refuses to open an account until the checklist is done", async () => {
    const organization = await createOrganization(org({ entityType: "NONPROFIT_501C3" }));
    await expect(openOrganizationAccount(organization.id, opening())).rejects.toThrow(
      /At least one signer.*controlling person.*determination letter/,
    );
    expect(
      await db.orm.public.BankAccount.where({ organizationId: organization.id }).aggregate((a) => ({ n: a.count() })),
    ).toEqual({ n: 0 });
  });

  it("opens an account its signers can use, and keeps signers in step", async () => {
    const { organization, owner, partner } = await readyLlc();
    const accountId = (await openOrganizationAccount(organization.id, opening()))!;
    const owners = async () =>
      (await db.orm.public.AccountOwner.where({ accountId }).orderBy((o) => o.personId.asc()).all()).map(
        (row) => `${row.personId}:${row.role}`,
      );
    expect(await owners()).toEqual([`${owner.id}:SIGNER`, `${partner.id}:SIGNER`].sort());

    await setOrganizationMember(organization.id, partner.id, {
      title: null,
      isSigner: false,
      isController: false,
      ownershipPercent: 30,
    });
    expect(await owners()).toEqual([`${owner.id}:SIGNER`]);

    await expect(removeOrganizationMember(organization.id, owner.id)).rejects.toThrow(/at least one signer/);
    expect(await owners()).toEqual([`${owner.id}:SIGNER`]);
  });

  it("keeps business and personal money apart", async () => {
    const { organization, owner } = await readyLlc();
    const business = (await openOrganizationAccount(organization.id, opening()))!;
    const personal = await createAccount({ branchId, product: "CHECKING", owners: [[owner.id, "PRIMARY"]] });
    await expect(
      transferBetween(owner.id, {
        fromAccountId: business,
        toAccountId: personal.id,
        amountCents: 1_000n,
        memo: "Draw",
        idempotencyKey: `test-${uid()}`,
        createdByUserId: staffId,
      }),
    ).rejects.toThrow(/stay separate/);
  });

  it("holds a large debit for a second signer, who approves it", async () => {
    const { organization, owner, partner } = await readyLlc();
    const checking = (await openOrganizationAccount(organization.id, opening(500_000n)))!;
    const savings = (await openOrganizationAccount(organization.id, { ...opening(1_000n), product: "SAVINGS" }))!;
    await setDualApproval(organization.id, 100_000n);

    const small = await transferBetween(owner.id, {
      fromAccountId: checking,
      toAccountId: savings,
      amountCents: 100_000n,
      memo: "At the limit",
      idempotencyKey: `test-${uid()}`,
      createdByUserId: staffId,
    });
    expect(small).toEqual({ status: "posted" });

    const key = `test-${uid()}`;
    const big = {
      fromAccountId: checking,
      toAccountId: savings,
      amountCents: 250_000n,
      memo: "Over the limit",
      idempotencyKey: key,
      createdByUserId: staffId,
    };
    const held = await transferBetween(owner.id, big);
    expect(held.status).toBe("pending");
    expect(await transferBetween(owner.id, big)).toEqual(held);
    expect((await balancesFor([checking])).get(checking)!.balance).toBe(400_000n);

    const requestId = (held as { requestId: string }).requestId;
    await expect(approvePayment(requestId, owner.id, staffId, "online")).rejects.toThrow(/cannot also approve/);
    await approvePayment(requestId, partner.id, staffId, "online");
    expect((await balancesFor([checking])).get(checking)!.balance).toBe(150_000n);
    await expect(approvePayment(requestId, partner.id, staffId, "online")).rejects.toThrow(/no longer waiting/);
  });

  it("approves cash withdrawals only at the counter, and lets the asker cancel", async () => {
    const { organization, owner, partner } = await readyLlc();
    const checking = (await openOrganizationAccount(organization.id, opening(500_000n)))!;
    await setDualApproval(organization.id, 10_000n);
    const withdraw = () =>
      postCashFor(owner.id, {
        accountId: checking,
        direction: "withdrawal",
        amountCents: 20_000n,
        memo: "Petty cash",
        idempotencyKey: `test-${uid()}`,
        createdByUserId: staffId,
      });

    const first = (await withdraw()) as { requestId: string };
    await expect(approvePayment(first.requestId, partner.id, staffId, "online")).rejects.toThrow(/at the counter/);
    const approved = await approvePayment(first.requestId, partner.id, staffId, "counter");
    expect(approved.status).toBe("APPROVED");

    const second = (await withdraw()) as { requestId: string };
    const outsider = await createPerson();
    await expect(closePayment(second.requestId, outsider.id, staffId)).rejects.toThrow(/Only a signer/);
    expect((await closePayment(second.requestId, owner.id, staffId)).status).toBe("CANCELLED");
    expect((await balancesFor([checking])).get(checking)!.balance).toBe(480_000n);
  });

  it("cancels a signer's waiting requests when they stop being a signer", async () => {
    const { organization, partner } = await readyLlc();
    const checking = (await openOrganizationAccount(organization.id, opening(500_000n)))!;
    await setDualApproval(organization.id, 10_000n);
    const held = (await postCashFor(partner.id, {
      accountId: checking,
      direction: "withdrawal",
      amountCents: 20_000n,
      memo: "Cash",
      idempotencyKey: `test-${uid()}`,
      createdByUserId: staffId,
    })) as { requestId: string };
    await setOrganizationMember(organization.id, partner.id, {
      title: null,
      isSigner: false,
      isController: false,
      ownershipPercent: 30,
    });
    const request = await db.orm.public.PaymentRequest.firstOrThrow({ id: held.requestId });
    expect(request.status).toBe("CANCELLED");
  });

  it("does not let an outsider use an organization's account", async () => {
    const { organization } = await readyLlc();
    const checking = (await openOrganizationAccount(organization.id, opening()))!;
    const stranger = await createPerson();
    await fund(branchId, staffId, checking, 1_000n);
    await expect(
      postCashFor(stranger.id, {
        accountId: checking,
        direction: "withdrawal",
        amountCents: 100n,
        memo: "Cash",
        idempotencyKey: `test-${uid()}`,
        createdByUserId: staffId,
      }),
    ).rejects.toThrow(/this member's accounts/);
  });
});

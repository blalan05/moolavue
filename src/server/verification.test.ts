import { beforeAll, describe, expect, it } from "vitest";

import { MAX_MISSES, normalizeAnswer, readPin } from "../domain/verification";
import { db } from "./db";
import { PASSWORD, createBranch, createLogin, createPerson, createStaff, hasDatabase } from "./testing/fixtures";
import {
  checkLoginPassword,
  requireVerified,
  setPin,
  setSecurityAnswers,
  unlockVerification,
  verificationStatus,
  verifyByPhotoId,
  verifyByPin,
  verifyByQuestion,
} from "./verification";

describe("verification rules", () => {
  it("ignores case, spacing, and punctuation in answers", () => {
    expect(normalizeAnswer("  Mr. Whiskers! ")).toBe(normalizeAnswer("mr whiskers"));
    expect(normalizeAnswer("Saint-Paul")).toBe("saint paul");
  });

  it("accepts 4 to 6 digit PINs that are not trivial", () => {
    expect(readPin(" 2468 ")).toBe("2468");
    expect(readPin("905172")).toBe("905172");
    for (const bad of ["123", "1234567", "12a4", "1111", "1234", "9876"]) {
      expect(() => readPin(bad)).toThrow();
    }
  });
});

describe.skipIf(!hasDatabase)("verification", () => {
  let teller: string;
  let otherTeller: string;
  let manager: string;

  const userIdOf = async (email: string) => (await db.orm.public.User.firstOrThrow({ email })).id;
  const countEvents = async (where: { personId: string; method?: "PIN" }) =>
    (await db.orm.public.VerificationEvent.where(where).aggregate((a) => ({ n: a.count() }))).n;

  beforeAll(async () => {
    const branch = await createBranch();
    teller = await userIdOf((await createStaff(branch.id, "TELLER")).email);
    otherTeller = await userIdOf((await createStaff(branch.id, "TELLER")).email);
    manager = await userIdOf((await createStaff(branch.id, "BRANCH_MANAGER")).email);
  });

  it("verifies by PIN for that staff member, for fifteen minutes", async () => {
    const member = await createPerson();
    await setPin(member.id, "2468");
    await expect(requireVerified(member.id, teller)).rejects.toThrow(/Verify the member first/);

    await verifyByPin(member.id, teller, "2468");
    await requireVerified(member.id, teller);
    await expect(requireVerified(member.id, otherTeller)).rejects.toThrow(/Verify the member first/);
    const later = new Date(Date.now() + 16 * 60_000);
    await expect(requireVerified(member.id, teller, later)).rejects.toThrow(/Verify the member first/);
  });

  it("never stores the PIN or answers in the clear", async () => {
    const member = await createPerson();
    await setPin(member.id, "8642");
    await setSecurityAnswers(member.id, [
      { questionId: "first-pet", answer: "Biscuit" },
      { questionId: "birth-city", answer: "Eau Claire" },
    ]);
    const stored = await db.orm.public.Person.include("securityAnswers").firstOrThrow({ id: member.id });
    expect(stored.verificationPinHash).not.toContain("8642");
    for (const answer of stored.securityAnswers) {
      expect(answer.answerHash).not.toMatch(/biscuit|eau claire/i);
    }
  });

  it("verifies by security question regardless of how the answer is said", async () => {
    const member = await createPerson();
    await setSecurityAnswers(member.id, [
      { questionId: "first-pet", answer: "Mr. Whiskers" },
      { questionId: "birth-city", answer: "Eau Claire" },
    ]);
    await verifyByQuestion(member.id, teller, "first-pet", "  mr whiskers ");
    await requireVerified(member.id, teller);
    await expect(verifyByQuestion(member.id, teller, "first-car", "Ford")).rejects.toThrow(/not answered/);
  });

  it("requires two different questions", async () => {
    const member = await createPerson();
    await expect(setSecurityAnswers(member.id, [{ questionId: "first-pet", answer: "Rex" }])).rejects.toThrow(
      /at least 2/,
    );
    await expect(
      setSecurityAnswers(member.id, [
        { questionId: "first-pet", answer: "Rex" },
        { questionId: "first-pet", answer: "Max" },
      ]),
    ).rejects.toThrow(/different question/);
  });

  it("locks after five misses until a manager unlocks it; a photo ID still verifies", async () => {
    const member = await createPerson();
    await setPin(member.id, "2468");
    for (let miss = 1; miss < MAX_MISSES; miss += 1) {
      await expect(verifyByPin(member.id, teller, "0000")).rejects.toThrow(`${MAX_MISSES - miss}`);
    }
    await expect(verifyByPin(member.id, teller, "0000")).rejects.toThrow(/locked/);
    await expect(verifyByPin(member.id, teller, "2468")).rejects.toThrow(/locked/);
    expect((await verificationStatus(member.id, teller)).locked).toBe(true);
    expect(await countEvents({ personId: member.id, method: "PIN" })).toBe(MAX_MISSES);

    await verifyByPhotoId(member.id, teller, { kind: "drivers-license", last4: "x123", matches: true });
    await requireVerified(member.id, teller);
    expect((await verificationStatus(member.id, teller)).locked).toBe(true);

    await expect(unlockVerification(member.id, teller, "TELLER")).rejects.toThrow(/branch manager/);
    await unlockVerification(member.id, manager, "BRANCH_MANAGER");
    await verifyByPin(member.id, otherTeller, "2468");
    await requireVerified(member.id, otherTeller);
  });

  it("records the photo ID check and requires the match confirmation", async () => {
    const member = await createPerson();
    await expect(
      verifyByPhotoId(member.id, teller, { kind: "passport", last4: "1234", matches: false }),
    ).rejects.toThrow(/Confirm/);
    await verifyByPhotoId(member.id, teller, { kind: "passport", last4: "ab12", matches: true });
    const event = await db.orm.public.VerificationEvent.firstOrThrow({ personId: member.id });
    expect(event).toMatchObject({ method: "PHOTO_ID", success: true, detail: "Passport ending AB12" });
  });

  it("does not count a check against a member with no PIN", async () => {
    const member = await createPerson();
    await expect(verifyByPin(member.id, teller, "2468")).rejects.toThrow(/not set a PIN/);
    expect(await countEvents({ personId: member.id })).toBe(0);
  });

  it("checks a member's current password", async () => {
    const login = await createLogin("Password Check");
    await checkLoginPassword(login.userId, PASSWORD);
    await expect(checkLoginPassword(login.userId, "wrong-password")).rejects.toThrow(/not right/);
  });
});

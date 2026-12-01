import { markSafeError } from "@solidjs/web";

import { normalizeLine, normalizePostalCode, normalizeState } from "../domain/address";
import { parseDollars } from "../domain/money";
import { isOrganizationType, ownershipRules } from "../domain/organizations";
import { SECURITY_QUESTIONS } from "../domain/verification";

export function readAmount(value: FormDataEntryValue | null) {
  try {
    return parseDollars(String(value ?? ""));
  } catch (error) {
    throw markSafeError(error instanceof Error ? error : new Error("Enter a dollar amount."));
  }
}

export function readMemo(value: FormDataEntryValue | null) {
  const memo = String(value ?? "").trim().replace(/\s+/g, " ");
  if (memo.length < 2 || memo.length > 140) {
    throw markSafeError(new Error("Add a short memo, up to 140 characters."));
  }
  return memo;
}

export function readIdempotencyKey(value: FormDataEntryValue | null) {
  const key = String(value ?? "").trim();
  if (!/^[A-Za-z0-9:_-]{4,80}$/.test(key)) {
    throw markSafeError(new Error("Reload the page and try that again."));
  }
  return key;
}

export type NewPerson = {
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
  taxIdLast4: string;
  email: string | null;
  phone: string | null;
};

export function readNewPerson(form: FormData, today = new Date()): NewPerson {
  const text = (name: string) => String(form.get(name) ?? "").trim().replace(/\s+/g, " ");
  const firstName = text("firstName");
  const lastName = text("lastName");
  if (!firstName || !lastName || firstName.length > 60 || lastName.length > 60) {
    throw markSafeError(new Error("Enter a first and last name, up to 60 characters each."));
  }
  const born = text("dateOfBirth");
  const dateOfBirth = new Date(`${born}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(born) || Number.isNaN(dateOfBirth.getTime()) || dateOfBirth > today) {
    throw markSafeError(new Error("Enter a birth date that is not in the future."));
  }
  const taxIdLast4 = text("taxIdLast4");
  if (!/^\d{4}$/.test(taxIdLast4)) throw markSafeError(new Error("Enter the last four digits of the tax ID."));
  const email = text("email").toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw markSafeError(new Error("Check the email address."));
  const phone = text("phone") || null;
  if (phone && !/^[\d\s().+-]{7,20}$/.test(phone)) throw markSafeError(new Error("Check the phone number."));
  return { firstName, lastName, dateOfBirth, taxIdLast4, email, phone };
}

export function ageOn(dateOfBirth: Date, today = new Date()) {
  let age = today.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const birthdayPassed =
    today.getUTCMonth() > dateOfBirth.getUTCMonth() ||
    (today.getUTCMonth() === dateOfBirth.getUTCMonth() && today.getUTCDate() >= dateOfBirth.getUTCDate());
  if (!birthdayPassed) age -= 1;
  return age;
}

export function readSecurityAnswers(form: FormData) {
  return SECURITY_QUESTIONS.map((_, index) => ({
    questionId: String(form.get(`question${index}`) ?? ""),
    answer: String(form.get(`answer${index}`) ?? ""),
  }));
}

export function readNewOrganization(form: FormData) {
  const text = (name: string) => String(form.get(name) ?? "").trim().replace(/\s+/g, " ");
  const entityType = form.get("entityType");
  if (!isOrganizationType(entityType)) throw markSafeError(new Error("Choose what kind of organization it is."));
  const legalName = text("legalName");
  if (legalName.length < 2 || legalName.length > 120) {
    throw markSafeError(new Error("Enter the legal name, up to 120 characters."));
  }
  const dbaName = text("dbaName") || null;
  if (dbaName && dbaName.length > 120) throw markSafeError(new Error("Keep the trade name to 120 characters."));
  const einLast4 = text("einLast4") || null;
  if (einLast4 && !/^\d{4}$/.test(einLast4)) throw markSafeError(new Error("Enter the last four digits of the EIN."));
  if (!einLast4 && ownershipRules(entityType).needsEin) {
    throw markSafeError(new Error("This kind of organization needs an EIN. Enter its last four digits."));
  }
  let formationState: string | null = null;
  try {
    formationState = text("formationState") ? normalizeState(text("formationState")) : null;
  } catch (error) {
    throw markSafeError(error instanceof Error ? error : new Error("Check the state it was formed in."));
  }
  const email = text("email").toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw markSafeError(new Error("Check the email address."));
  const phone = text("phone") || null;
  if (phone && !/^[\d\s().+-]{7,20}$/.test(phone)) throw markSafeError(new Error("Check the phone number."));
  const address = readMailingAddress(form);
  return {
    legalName,
    dbaName,
    entityType,
    einLast4,
    formationState,
    email,
    phone,
    ...address,
    line2: address.line2 || null,
  };
}

export function readMemberFacts(form: FormData) {
  const percentText = String(form.get("ownershipPercent") ?? "").trim().replace(/%$/, "");
  const ownershipPercent = percentText === "" ? null : Number(percentText);
  if (ownershipPercent !== null && !Number.isInteger(ownershipPercent)) {
    throw markSafeError(new Error("Ownership is a whole percent from 1 to 100."));
  }
  const title = String(form.get("title") ?? "").trim().replace(/\s+/g, " ") || null;
  if (title && title.length > 60) throw markSafeError(new Error("Keep the title to 60 characters."));
  return {
    title,
    isSigner: form.get("isSigner") === "yes",
    isController: form.get("isController") === "yes",
    ownershipPercent,
  };
}

export function readMailingAddress(form: FormData) {
  try {
    return {
      line1: normalizeLine(String(form.get("line1") ?? ""), "Street"),
      line2: String(form.get("line2") ?? "").trim(),
      city: normalizeLine(String(form.get("city") ?? ""), "City"),
      state: normalizeState(String(form.get("state") ?? "")),
      postalCode: normalizePostalCode(String(form.get("postalCode") ?? "")),
    };
  } catch (error) {
    throw markSafeError(error instanceof Error ? error : new Error("Check the address."));
  }
}

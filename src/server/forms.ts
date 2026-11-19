import { markSafeError } from "@solidjs/web";

import { normalizeLine, normalizePostalCode, normalizeState } from "../domain/address";
import { parseDollars } from "../domain/money";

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

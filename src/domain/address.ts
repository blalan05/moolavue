export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL",
  "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
  "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH",
  "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
  "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;

const ZIP = /^\d{5}(-\d{4})?$/;

export function normalizeState(input: string): string {
  const state = input.trim().toUpperCase();
  if (!US_STATES.includes(state as (typeof US_STATES)[number])) {
    throw new Error("Use a two-letter US state code.");
  }
  return state;
}

export function normalizePostalCode(input: string): string {
  const postalCode = input.trim();
  if (!ZIP.test(postalCode)) throw new Error("Use a ZIP code like 53703 or 53703-1234.");
  return postalCode;
}

export function normalizeLine(input: string, label: string): string {
  const line = input.trim().replace(/\s+/g, " ");
  if (line.length < 2 || line.length > 80) {
    throw new Error(`${label} should be between 2 and 80 characters.`);
  }
  return line;
}

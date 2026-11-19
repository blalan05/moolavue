import { describe, expect, it } from "vitest";

import { normalizePostalCode, normalizeState } from "../domain/address";
import { assertBalanced } from "../domain/ledger";
import { formatUsd, parseDollars } from "../domain/money";

describe("money", () => {
  it("parses dollars into cents", () => {
    expect(parseDollars("25")).toBe(2500n);
    expect(parseDollars("25.5")).toBe(2550n);
    expect(parseDollars(" 0.01 ")).toBe(1n);
  });

  it("rejects empty, zero, and extra precision", () => {
    expect(() => parseDollars("")).toThrow();
    expect(() => parseDollars("0")).toThrow();
    expect(() => parseDollars("1.234")).toThrow();
    expect(() => parseDollars("1,000")).toThrow();
  });

  it("formats cents", () => {
    expect(formatUsd(245000n)).toBe("$2,450.00");
    expect(formatUsd(-5n)).toBe("-$0.05");
  });
});

describe("addresses", () => {
  it("accepts a state and ZIP", () => {
    expect(normalizeState("wi")).toBe("WI");
    expect(normalizePostalCode("53703-1234")).toBe("53703-1234");
  });

  it("rejects a made-up state", () => {
    expect(() => normalizeState("ZZ")).toThrow();
  });
});

describe("ledger", () => {
  it("requires a deposit to hit the vault and the member for the same amount", () => {
    expect(() =>
      assertBalanced([
        { glCode: "VAULT", side: "DEBIT", amountCents: 100n },
        { accountId: "checking", side: "CREDIT", amountCents: 100n },
      ]),
    ).not.toThrow();
    expect(() =>
      assertBalanced([
        { glCode: "VAULT", side: "DEBIT", amountCents: 100n },
        { accountId: "checking", side: "CREDIT", amountCents: 90n },
      ]),
    ).toThrow(/match/);
  });
});

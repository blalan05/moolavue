const DOLLARS = /^\d+(\.\d{1,2})?$/;
const MAX_CENTS = 100_000_000n; // $1,000,000.00

export function parseDollars(input: string): bigint {
  const trimmed = input.trim();
  if (!DOLLARS.test(trimmed)) {
    throw new Error("Enter a dollar amount like 25.00.");
  }
  const [dollars, fraction = ""] = trimmed.split(".");
  const cents = BigInt(dollars) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (cents <= 0n) throw new Error("Enter an amount greater than zero.");
  if (cents > MAX_CENTS) throw new Error("Enter an amount of $1,000,000.00 or less.");
  return cents;
}

export function formatUsd(cents: bigint | string): string {
  const value = typeof cents === "bigint" ? cents : BigInt(cents);
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const dollars = absolute / 100n;
  const remainder = (absolute % 100n).toString().padStart(2, "0");
  const grouped = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${grouped}.${remainder}`;
}

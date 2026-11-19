export function makeAccountNumber(branchCode: string) {
  const suffix = Math.floor(Math.random() * 100_000_000)
    .toString()
    .padStart(8, "0");
  return `${branchCode}-${suffix}`;
}

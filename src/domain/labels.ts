export function productLabel(product: "CHECKING" | "SAVINGS") {
  return product === "CHECKING" ? "Checking" : "Savings";
}

export function roleLabel(role: "PRIMARY" | "JOINT" | "CUSTODIAN" | "MINOR") {
  if (role === "PRIMARY") return "Primary";
  if (role === "JOINT") return "Joint";
  if (role === "CUSTODIAN") return "Custodian";
  return "Minor";
}

export function householdRoleLabel(role: "PRIMARY" | "SPOUSE" | "CHILD" | "OTHER") {
  if (role === "PRIMARY") return "Primary";
  if (role === "SPOUSE") return "Spouse";
  if (role === "CHILD") return "Child";
  return "Other";
}

export function staffRoleLabel(role: "TELLER" | "BRANCH_MANAGER" | "BANK_ADMIN") {
  if (role === "TELLER") return "Teller";
  if (role === "BRANCH_MANAGER") return "Branch manager";
  return "Bank admin";
}

export function txKindLabel(kind: string) {
  if (kind === "DEPOSIT") return "Deposit";
  if (kind === "WITHDRAWAL") return "Withdrawal";
  if (kind === "TRANSFER") return "Transfer";
  if (kind === "OPENING") return "Opening deposit";
  if (kind === "BUCKET_MOVE") return "Bucket move";
  return kind;
}

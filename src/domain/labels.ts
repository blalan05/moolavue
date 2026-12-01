export function productLabel(product: "CHECKING" | "SAVINGS") {
  return product === "CHECKING" ? "Checking" : "Savings";
}

export function roleLabel(role: "PRIMARY" | "JOINT" | "CUSTODIAN" | "MINOR" | "SIGNER") {
  if (role === "PRIMARY") return "Primary";
  if (role === "JOINT") return "Joint";
  if (role === "CUSTODIAN") return "Custodian";
  if (role === "SIGNER") return "Signer";
  return "Minor";
}

export function paymentStatusLabel(status: "PENDING" | "APPROVED" | "DECLINED" | "CANCELLED") {
  if (status === "PENDING") return "Waiting for a second signer";
  if (status === "APPROVED") return "Approved";
  if (status === "DECLINED") return "Declined";
  return "Cancelled";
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
  return "President";
}

export function canViewReports(role: "TELLER" | "BRANCH_MANAGER" | "BANK_ADMIN" | undefined) {
  return role === "BRANCH_MANAGER" || role === "BANK_ADMIN";
}

export function txKindLabel(kind: string) {
  if (kind === "DEPOSIT") return "Deposit";
  if (kind === "WITHDRAWAL") return "Withdrawal";
  if (kind === "TRANSFER") return "Transfer";
  if (kind === "OPENING") return "Opening deposit";
  if (kind === "BUCKET_MOVE") return "Bucket move";
  return kind;
}

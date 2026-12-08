import "server-only";
import { and } from "@prisma/orm-postgres/orm-client";
import { markSafeError } from "@solidjs/web";

import { canViewReports } from "../domain/labels";
import { auth } from "./auth";
import { db } from "./db";
import { requestEvent } from "./http";

export type Viewer = {
  userId: string;
  email: string;
  name: string;
  person: { id: string; firstName: string; lastName: string } | null;
  staff: {
    role: "TELLER" | "BRANCH_MANAGER" | "BANK_ADMIN";
    branchId: string;
    branchName: string;
  } | null;
};

const viewRoles = ["PRIMARY", "JOINT", "CUSTODIAN", "MINOR", "SIGNER"] as const;
const debitRoles = ["PRIMARY", "JOINT", "CUSTODIAN", "SIGNER"] as const;

export async function loadViewer(): Promise<Viewer | null> {
  const session = await auth.api.getSession({
    headers: requestEvent().request.headers,
  });
  if (!session) return null;
  const [person, staff] = await Promise.all([
    db.orm.public.Person.where({ userId: session.user.id }).select("id", "firstName", "lastName").first(),
    db.orm.public.StaffAssignment.where({ userId: session.user.id })
      .include("branch", (branch) => branch.select("id", "name"))
      .first(),
  ]);
  return {
    userId: session.user.id,
    email: session.user.email,
    name: session.user.name,
    person,
    staff: staff
      ? { role: staff.role, branchId: staff.branchId, branchName: staff.branch!.name }
      : null,
  };
}

export async function requireUser() {
  const viewer = await loadViewer();
  if (!viewer) throw markSafeError(new Error("Sign in required."));
  return viewer;
}

export async function requirePerson() {
  const viewer = await requireUser();
  if (!viewer.person) throw markSafeError(new Error("This login has no member profile."));
  return { ...viewer, person: viewer.person };
}

export async function requireStaff() {
  const viewer = await requireUser();
  if (!viewer.staff) throw markSafeError(new Error("Staff access required."));
  return { ...viewer, staff: viewer.staff };
}

// The president (BANK_ADMIN) reads every branch; a branch manager reads
// their own branch. Tellers have no reports.
export function reportScopeFor(staff: Viewer["staff"]) {
  if (!staff || !canViewReports(staff.role)) return null;
  if (staff.role === "BANK_ADMIN") return { branchId: null, label: "All branches" };
  return { branchId: staff.branchId, label: staff.branchName };
}

export async function accountsForPerson(personId: string) {
  return db.orm.public.BankAccount.where((a) =>
    a.owners.some((o) => and(o.personId.eq(personId), o.role.in([...viewRoles]))),
  )
    .include("branch", (branch) => branch.select("name", "code"))
    .include("owners", (owners) =>
      owners.include("person", (person) => person.select("id", "firstName", "lastName")),
    )
    .include("buckets", (buckets) => buckets.orderBy((b) => b.name.asc()))
    .include("organization", (organization) => organization.select("id", "legalName"))
    .orderBy((a) => a.openedAt.asc())
    .all();
}

export function canDebit(role: string) {
  return (debitRoles as readonly string[]).includes(role);
}

export async function assertCanDebit(personId: string, accountId: string) {
  const owner = await db.orm.public.AccountOwner.where({ accountId, personId }).first();
  if (!owner || !canDebit(owner.role)) {
    throw markSafeError(new Error("You cannot move money from that account."));
  }
  return owner;
}

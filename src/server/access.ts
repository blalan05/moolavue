import "server-only";
import { markSafeError } from "@solidjs/web";

import { auth } from "./auth";
import { requestEvent } from "./http";
import { prisma } from "./prisma";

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

const viewRoles = ["PRIMARY", "JOINT", "CUSTODIAN", "MINOR"] as const;
const debitRoles = ["PRIMARY", "JOINT", "CUSTODIAN"] as const;

export async function loadViewer(): Promise<Viewer | null> {
  const session = await auth.api.getSession({
    headers: requestEvent().request.headers,
  });
  if (!session) return null;
  const [person, staff] = await Promise.all([
    prisma.person.findUnique({
      where: { userId: session.user.id },
      select: { id: true, firstName: true, lastName: true },
    }),
    prisma.staffAssignment.findUnique({
      where: { userId: session.user.id },
      include: { branch: { select: { id: true, name: true } } },
    }),
  ]);
  return {
    userId: session.user.id,
    email: session.user.email,
    name: session.user.name,
    person,
    staff: staff
      ? { role: staff.role, branchId: staff.branchId, branchName: staff.branch.name }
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

export async function accountsForPerson(personId: string) {
  return prisma.bankAccount.findMany({
    where: { owners: { some: { personId, role: { in: [...viewRoles] } } } },
    include: {
      branch: { select: { name: true, code: true } },
      owners: { include: { person: { select: { id: true, firstName: true, lastName: true } } } },
      buckets: { orderBy: { name: "asc" } },
    },
    orderBy: { openedAt: "asc" },
  });
}

export function canDebit(role: string) {
  return (debitRoles as readonly string[]).includes(role);
}

export async function assertCanDebit(personId: string, accountId: string) {
  const owner = await prisma.accountOwner.findUnique({
    where: { accountId_personId: { accountId, personId } },
  });
  if (!owner || !canDebit(owner.role)) {
    throw markSafeError(new Error("You cannot move money from that account."));
  }
  return owner;
}

export type OrganizationType =
  | "SOLE_PROPRIETOR"
  | "LLC"
  | "CORPORATION"
  | "PARTNERSHIP"
  | "NONPROFIT_501C3"
  | "ASSOCIATION";

export const ORGANIZATION_TYPES: { id: OrganizationType; label: string }[] = [
  { id: "SOLE_PROPRIETOR", label: "Sole proprietor" },
  { id: "LLC", label: "LLC" },
  { id: "CORPORATION", label: "Corporation" },
  { id: "PARTNERSHIP", label: "Partnership" },
  { id: "NONPROFIT_501C3", label: "501(c)(3) nonprofit" },
  { id: "ASSOCIATION", label: "Unincorporated association or club" },
];

export function organizationTypeLabel(type: OrganizationType) {
  return ORGANIZATION_TYPES.find((item) => item.id === type)!.label;
}

export function isOrganizationType(value: unknown): value is OrganizationType {
  return ORGANIZATION_TYPES.some((item) => item.id === value);
}

export const DOCUMENTS = {
  "ein-letter": "IRS EIN confirmation letter (CP 575 or 147C)",
  "dba-certificate": "Assumed name (DBA) certificate",
  "articles-organization": "Articles of organization",
  "operating-agreement": "Operating agreement",
  "articles-incorporation": "Articles of incorporation",
  bylaws: "Bylaws",
  "signer-resolution": "Resolution naming the authorized signers",
  "partnership-agreement": "Partnership agreement",
  "determination-letter": "IRS 501(c)(3) determination letter",
  constitution: "Constitution or bylaws",
  "officer-minutes": "Minutes electing the officers and naming the signers",
  "ownership-certification": "Beneficial ownership certification, signed",
} as const;

export type DocumentKind = keyof typeof DOCUMENTS;

export function isDocumentKind(value: unknown): value is DocumentKind {
  return typeof value === "string" && Object.hasOwn(DOCUMENTS, value);
}

/**
 * Legal entities name a controlling person. Businesses also list everyone
 * owning 25% or more; nonprofits and clubs have no owners. A sole proprietor
 * is the person, so neither applies.
 */
export function ownershipRules(type: OrganizationType) {
  return {
    needsController: type !== "SOLE_PROPRIETOR",
    hasOwners: type === "SOLE_PROPRIETOR" || type === "LLC" || type === "CORPORATION" || type === "PARTNERSHIP",
    needsEin: type !== "SOLE_PROPRIETOR",
  };
}

export function requiredDocuments(org: { entityType: OrganizationType; dbaName: string | null; einLast4: string | null }) {
  const kinds: DocumentKind[] = [];
  switch (org.entityType) {
    case "SOLE_PROPRIETOR":
      if (org.dbaName) kinds.push("dba-certificate");
      if (org.einLast4) kinds.push("ein-letter");
      return kinds;
    case "LLC":
      kinds.push("articles-organization", "operating-agreement");
      break;
    case "CORPORATION":
      kinds.push("articles-incorporation", "bylaws", "signer-resolution");
      break;
    case "PARTNERSHIP":
      kinds.push("partnership-agreement");
      break;
    case "NONPROFIT_501C3":
      kinds.push("articles-incorporation", "bylaws", "signer-resolution", "determination-letter");
      break;
    case "ASSOCIATION":
      kinds.push("constitution", "officer-minutes");
      break;
  }
  if (org.dbaName) kinds.push("dba-certificate");
  kinds.push("ein-letter", "ownership-certification");
  return kinds;
}

export type OrgMemberFacts = { isSigner: boolean; isController: boolean; ownershipPercent: number | null };

/** What still stands between this organization and opening an account. */
export function missingForOpening(org: {
  entityType: OrganizationType;
  dbaName: string | null;
  einLast4: string | null;
  members: OrgMemberFacts[];
  documents: string[];
}) {
  const rules = ownershipRules(org.entityType);
  const missing: string[] = [];
  if (rules.needsEin && !org.einLast4) missing.push("The EIN");
  if (!org.members.some((member) => member.isSigner)) missing.push("At least one signer");
  if (rules.needsController && !org.members.some((member) => member.isController)) {
    missing.push("The controlling person");
  }
  if (org.entityType === "SOLE_PROPRIETOR" && !org.members.some((member) => member.ownershipPercent === 100)) {
    missing.push("The proprietor, as owner of 100%");
  }
  const received = new Set(org.documents);
  for (const kind of requiredDocuments(org)) {
    if (!received.has(kind)) missing.push(DOCUMENTS[kind]);
  }
  return missing;
}

/** Checks one member's roles against the others'. Returns a reason it is refused, or null. */
export function memberProblem(type: OrganizationType, member: OrgMemberFacts, others: OrgMemberFacts[]) {
  const rules = ownershipRules(type);
  const percent = member.ownershipPercent;
  if (percent !== null) {
    if (!rules.hasOwners) return "A nonprofit or club has no owners. Leave ownership blank.";
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) return "Ownership is a whole percent from 1 to 100.";
    const total = others.reduce((sum, other) => sum + (other.ownershipPercent ?? 0), percent);
    if (total > 100) return "Ownership would add up to more than 100%.";
  }
  if (type === "SOLE_PROPRIETOR" && percent !== null && percent !== 100) {
    return "A sole proprietor owns 100%. Other people can be signers.";
  }
  if (!member.isSigner && !member.isController && percent === null) {
    return "Give them a role: signer, controlling person, or owner.";
  }
  return null;
}

export function memberRolesLabel(member: OrgMemberFacts) {
  const roles: string[] = [];
  if (member.ownershipPercent !== null) roles.push(`Owner ${member.ownershipPercent}%`);
  if (member.isController) roles.push("Controlling person");
  if (member.isSigner) roles.push("Signer");
  return roles.join(" · ");
}

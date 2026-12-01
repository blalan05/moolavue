import "server-only";
import { markSafeError } from "@solidjs/web";

import {
  MAX_MISSES,
  MIN_QUESTIONS,
  PHOTO_ID_KINDS,
  VERIFY_WINDOW_MINUTES,
  isQuestionId,
  normalizeAnswer,
  readPin,
} from "../domain/verification";
import type { Prisma } from "../generated/prisma/client";
import { auth } from "./auth";
import { prisma } from "./prisma";

type Tx = Prisma.TransactionClient;
type StaffRole = "TELLER" | "BRANCH_MANAGER" | "BANK_ADMIN";

const IDENTITY_METHODS = ["PIN", "QUESTION", "PHOTO_ID"] as const;

async function hashSecret(secret: string) {
  return (await auth.$context).password.hash(secret);
}

async function secretMatches(secret: string, hash: string) {
  return (await auth.$context).password.verify({ password: secret, hash });
}

function safe(message: string) {
  return markSafeError(new Error(message));
}

// Misses count from the last PIN or question success, or the last unlock. A
// photo ID check verifies the caller but does not clear the count.
async function missCount(db: Tx | typeof prisma, personId: string) {
  const reset = await db.verificationEvent.findFirst({
    where: { personId, success: true, method: { in: ["PIN", "QUESTION", "UNLOCK"] } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return db.verificationEvent.count({
    where: {
      personId,
      success: false,
      method: { in: ["PIN", "QUESTION"] },
      ...(reset ? { createdAt: { gt: reset.createdAt } } : {}),
    },
  });
}

export async function verificationStatus(personId: string, staffUserId: string, now = new Date()) {
  const since = new Date(now.getTime() - VERIFY_WINDOW_MINUTES * 60_000);
  const [person, answers, latest, misses, recent] = await Promise.all([
    prisma.person.findUnique({ where: { id: personId }, select: { verificationPinHash: true } }),
    prisma.securityAnswer.findMany({ where: { personId }, select: { questionId: true }, orderBy: { questionId: "asc" } }),
    prisma.verificationEvent.findFirst({
      where: { personId, staffUserId, success: true, method: { in: [...IDENTITY_METHODS] }, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
    }),
    missCount(prisma, personId),
    prisma.verificationEvent.findMany({
      where: { personId },
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { staffUser: { select: { name: true } } },
    }),
  ]);
  return {
    hasPin: !!person?.verificationPinHash,
    questionIds: answers.map((answer) => answer.questionId),
    verifiedUntil: latest ? new Date(latest.createdAt.getTime() + VERIFY_WINDOW_MINUTES * 60_000) : null,
    verifiedBy: latest?.method ?? null,
    misses,
    locked: misses >= MAX_MISSES,
    recent,
  };
}

export async function requireVerified(personId: string, staffUserId: string, now = new Date()) {
  const status = await verificationStatus(personId, staffUserId, now);
  if (!status.verifiedUntil) {
    throw safe(`Verify the member first. A check lasts ${VERIFY_WINDOW_MINUTES} minutes.`);
  }
}

async function attempt(
  personId: string,
  staffUserId: string,
  method: "PIN" | "QUESTION",
  detail: string | null,
  check: (tx: Tx) => Promise<boolean>,
) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${personId}), 3)`;
    if ((await missCount(tx, personId)) >= MAX_MISSES) return { locked: true, success: false, left: 0 };
    const success = await check(tx);
    await tx.verificationEvent.create({ data: { personId, staffUserId, method, success, detail } });
    const left = success ? MAX_MISSES : MAX_MISSES - (await missCount(tx, personId));
    return { locked: left <= 0, success, left };
  });
  if (result.success) return;
  if (result.locked) {
    throw safe("Verification is locked after too many misses. A branch manager can unlock it, or check a photo ID in person.");
  }
  throw safe(`That does not match. ${result.left} ${result.left === 1 ? "try" : "tries"} left before verification locks.`);
}

export async function verifyByPin(personId: string, staffUserId: string, pin: string) {
  await attempt(personId, staffUserId, "PIN", null, async (tx) => {
    const person = await tx.person.findUnique({ where: { id: personId }, select: { verificationPinHash: true } });
    if (!person?.verificationPinHash) throw safe("This member has not set a PIN.");
    return secretMatches(pin.trim(), person.verificationPinHash);
  });
}

export async function verifyByQuestion(personId: string, staffUserId: string, questionId: string, answer: string) {
  await attempt(personId, staffUserId, "QUESTION", questionId, async (tx) => {
    const stored = await tx.securityAnswer.findUnique({
      where: { personId_questionId: { personId, questionId } },
    });
    if (!stored) throw safe("This member has not answered that question.");
    return secretMatches(normalizeAnswer(answer), stored.answerHash);
  });
}

export async function verifyByPhotoId(
  personId: string,
  staffUserId: string,
  input: { kind: string; last4: string; matches: boolean },
) {
  const kind = PHOTO_ID_KINDS.find((item) => item.id === input.kind);
  if (!kind) throw safe("Choose the kind of photo ID.");
  if (!/^[A-Za-z0-9]{4}$/.test(input.last4)) throw safe("Enter the last four characters of the ID number.");
  if (!input.matches) throw safe("Confirm the photo, name, and date of birth match the member.");
  const person = await prisma.person.findUnique({ where: { id: personId }, select: { id: true } });
  if (!person) throw safe("No member with that id.");
  await prisma.verificationEvent.create({
    data: {
      personId,
      staffUserId,
      method: "PHOTO_ID",
      success: true,
      detail: `${kind.label} ending ${input.last4.toUpperCase()}`,
    },
  });
}

export async function unlockVerification(personId: string, staffUserId: string, role: StaffRole) {
  if (role === "TELLER") throw safe("A branch manager or the president unlocks verification.");
  await prisma.verificationEvent.create({
    data: { personId, staffUserId, method: "UNLOCK", success: true, detail: null },
  });
}

export async function setPin(personId: string, pinInput: string) {
  let pin: string;
  try {
    pin = readPin(pinInput);
  } catch (error) {
    throw markSafeError(error as Error);
  }
  await prisma.person.update({ where: { id: personId }, data: { verificationPinHash: await hashSecret(pin) } });
}

export async function setSecurityAnswers(personId: string, answers: { questionId: string; answer: string }[]) {
  const filled = answers.filter((item) => item.questionId && item.answer.trim());
  if (filled.length < MIN_QUESTIONS) throw safe(`Answer at least ${MIN_QUESTIONS} different questions.`);
  const ids = new Set(filled.map((item) => item.questionId));
  if (ids.size !== filled.length) throw safe("Choose a different question for each answer.");
  for (const item of filled) {
    if (!isQuestionId(item.questionId)) throw safe("Choose a question from the list.");
    const normalized = normalizeAnswer(item.answer);
    if (normalized.length < 2 || normalized.length > 80) throw safe("Keep each answer between 2 and 80 characters.");
  }
  const hashed = await Promise.all(
    filled.map(async (item) => ({ questionId: item.questionId, answerHash: await hashSecret(normalizeAnswer(item.answer)) })),
  );
  await prisma.$transaction([
    prisma.securityAnswer.deleteMany({ where: { personId } }),
    prisma.securityAnswer.createMany({ data: hashed.map((item) => ({ personId, ...item })) }),
  ]);
}

export async function checkLoginPassword(userId: string, password: string) {
  const credential = await prisma.account.findFirst({
    where: { userId, providerId: "credential" },
    select: { password: true },
  });
  if (!credential?.password || !(await secretMatches(password, credential.password))) {
    throw safe("Your current password is not right.");
  }
}

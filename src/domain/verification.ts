export const VERIFY_WINDOW_MINUTES = 15;
export const MAX_MISSES = 5;
export const MIN_QUESTIONS = 2;

export const SECURITY_QUESTIONS = [
  { id: "first-pet", text: "What was the name of your first pet?" },
  { id: "birth-city", text: "In what city were you born?" },
  { id: "first-school", text: "What was the name of your first school?" },
  { id: "first-street", text: "What street did you live on as a child?" },
  { id: "first-car", text: "What was the make of your first car?" },
  { id: "favorite-teacher", text: "What was your favorite teacher's last name?" },
] as const;

export type QuestionId = (typeof SECURITY_QUESTIONS)[number]["id"];

export function questionText(id: string) {
  return SECURITY_QUESTIONS.find((question) => question.id === id)?.text ?? id;
}

export function isQuestionId(id: string): id is QuestionId {
  return SECURITY_QUESTIONS.some((question) => question.id === id);
}

// Callers say answers aloud, so case, spacing, and punctuation do not count.
export function normalizeAnswer(answer: string) {
  return answer
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function readPin(value: string) {
  const pin = value.trim();
  if (!/^\d{4,6}$/.test(pin)) throw new Error("A PIN is 4 to 6 digits.");
  if (/^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) {
    throw new Error("Choose a PIN that is not a repeated digit or a straight run.");
  }
  return pin;
}

export const PHOTO_ID_KINDS = [
  { id: "drivers-license", label: "Driver's license" },
  { id: "state-id", label: "State ID card" },
  { id: "passport", label: "Passport" },
  { id: "military-id", label: "Military ID" },
] as const;

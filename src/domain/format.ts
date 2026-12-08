const STAMP = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Chicago",
});

const DAY = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: "UTC",
});

export function formatStamp(value: Date) {
  return STAMP.format(value);
}

export function formatDay(value: Date | string) {
  return DAY.format(typeof value === "string" ? fromDay(value) : value);
}

// A calendar day, such as a birth date, is stored as "YYYY-MM-DD" and held
// in the app as midnight UTC.
export function toDay(value: Date) {
  return value.toISOString().slice(0, 10);
}

export function fromDay(value: string) {
  return new Date(`${value}T00:00:00Z`);
}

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

export function formatDay(value: Date) {
  return DAY.format(value);
}

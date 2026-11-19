import "server-only";
import { getRequestEvent } from "@solidjs/web";
import type { StartRequestEvent } from "@solidjs/vite-plugin";

export function requestEvent() {
  const event = getRequestEvent() as StartRequestEvent | undefined;
  if (!event) throw new Error("No request is in progress.");
  return event;
}

export function applySetCookies(response: Response) {
  const headers = requestEvent().response.headers;
  for (const cookie of response.headers.getSetCookie()) {
    headers.append("set-cookie", cookie);
  }
}

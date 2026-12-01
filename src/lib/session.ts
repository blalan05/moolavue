import { redirect, markSafeError } from "@solidjs/web";
import { formAction, query } from "@solidjs/router";

import { loadViewer } from "../server/access";
import { auth, LOGIN_DISABLED_MESSAGE } from "../server/auth";
import { applySetCookies, requestEvent } from "../server/http";

export const getViewer = query(async () => {
  "use server";
  return loadViewer();
}, "viewer");

export const enterHome = query(async () => {
  "use server";
  const viewer = await loadViewer();
  if (!viewer) return redirect("/sign-in");
  if (viewer.person) return redirect("/app");
  if (viewer.staff) return redirect("/staff");
}, "enter-home");

export const enterSignIn = query(async () => {
  "use server";
  const viewer = await loadViewer();
  if (viewer?.person || viewer?.staff) return redirect("/");
}, "enter-sign-in");

export const enterApp = query(async () => {
  "use server";
  const viewer = await loadViewer();
  if (!viewer) return redirect("/sign-in");
  if (!viewer.person) return redirect(viewer.staff ? "/staff" : "/sign-in");
}, "enter-app");

export const enterStaff = query(async () => {
  "use server";
  const viewer = await loadViewer();
  if (!viewer) return redirect("/sign-in");
  if (!viewer.staff) return redirect(viewer.person ? "/app" : "/sign-in");
}, "enter-staff");

export const signIn = formAction(async (form: FormData) => {
  "use server";
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  let response: Response;
  try {
    response = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
  } catch {
    throw markSafeError(new Error("Those credentials were not recognized."));
  }
  applySetCookies(response);
  if (response.status === 403) throw markSafeError(new Error(LOGIN_DISABLED_MESSAGE));
  if (!response.ok) {
    throw markSafeError(new Error("Those credentials were not recognized."));
  }
  return redirect("/");
});

export const signOut = formAction(async () => {
  "use server";
  const response = await auth.api.signOut({
    headers: requestEvent().request.headers,
    asResponse: true,
  });
  applySetCookies(response);
  return redirect("/sign-in");
});

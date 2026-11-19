import type { StartMiddleware } from "@solidjs/vite-plugin";
import { createAPIHandler } from "filesystem-routing/api";
import routes from "virtual:file-routes";

import { loadViewer, type Viewer } from "./server/access";

const securityHeaders: StartMiddleware = async (_event, next) => {
  const response = await next();
  response.headers.set("x-frame-options", "DENY");
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "same-origin");
  return response;
};

// Auth redirects run before any HTML is flushed. A redirect decided inside
// the page can only be a script tag once streaming has started.
const guard: StartMiddleware = async (event, next) => {
  const url = new URL(event.request.url);
  const destination = await guardDestination(url.pathname);
  if (!destination) return next();
  return Response.redirect(new URL(destination, url.origin), 302);
};

async function guardDestination(pathname: string) {
  if (!isPage(pathname)) return null;
  const viewer = await loadViewer();
  return destinationFor(pathname, viewer);
}

function isPage(pathname: string) {
  return pathname === "/" || pathname === "/sign-in" || pathname.startsWith("/app") || pathname.startsWith("/staff");
}

function destinationFor(pathname: string, viewer: Viewer | null) {
  const member = !!viewer?.person;
  const staff = !!viewer?.staff;
  if (pathname === "/") {
    if (!viewer) return "/sign-in";
    if (member) return "/app";
    if (staff) return "/staff";
    return null;
  }
  if (pathname === "/sign-in") return member || staff ? "/" : null;
  if (pathname === "/app" || pathname.startsWith("/app/")) {
    if (!viewer) return "/sign-in";
    if (!member) return staff ? "/staff" : "/sign-in";
    return null;
  }
  if (pathname === "/staff" || pathname.startsWith("/staff/")) {
    if (!viewer) return "/sign-in";
    if (!staff) return member ? "/app" : "/sign-in";
    return null;
  }
  return null;
}

export default [guard, securityHeaders, createAPIHandler(routes)] satisfies StartMiddleware[];

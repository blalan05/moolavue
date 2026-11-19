import type { APIHandler } from "filesystem-routing/api";

import { auth } from "../../../server/auth";

const handle: APIHandler = ({ request }) => auth.handler(request);

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;

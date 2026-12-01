import { isSafeError } from "@solidjs/web";
import type { APIHandler } from "filesystem-routing/api";

import { loadViewer } from "../../../../../server/access";
import { organizationTransactionsCsv } from "../../../../../server/organizations";

export const GET: APIHandler = async ({ request, params }) => {
  const viewer = await loadViewer();
  if (!viewer?.staff) return new Response("Staff access required.", { status: 403 });
  const organizationId = params?.id ?? "";
  const accountIds = new URL(request.url).searchParams.getAll("account");
  let csv: string;
  try {
    csv = await organizationTransactionsCsv(organizationId, accountIds);
  } catch (error) {
    if (!isSafeError(error)) throw error;
    return new Response(error.message, { status: 400 });
  }
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="transactions-${day}.csv"`,
      "cache-control": "no-store",
    },
  });
};

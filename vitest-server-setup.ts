// Runs in each server-test worker before any test module loads, so the
// Prisma client in src/server/prisma.ts connects to the test database.
// Without one, point at an address that cannot resolve: a suite that forgot
// `describe.skipIf(!hasDatabase)` fails instead of reaching the dev data.
import { inject } from "vitest";

const testUrl = inject("testDatabaseUrl");

process.env.DATABASE_URL = testUrl ?? "postgresql://no-test-database.invalid:5432/none";
process.env.BETTER_AUTH_SECRET = "vitest-secret-vitest-secret-vitest-secret";
process.env.BETTER_AUTH_URL = "http://localhost:3000";

export {};

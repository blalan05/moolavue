import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";
import { env } from "virtual:solid-env/server";

import { prisma } from "./prisma";

export const LOGIN_DISABLED_MESSAGE = "This online login is turned off. Call your branch to turn it back on.";

export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: {
    enabled: true,
    // Logins are created by the seed (and, later, by staff). The public
    // sign-up endpoint stays closed.
    disableSignUp: true,
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const person = await prisma.person.findUnique({
            where: { userId: session.userId },
            select: { loginDisabledAt: true },
          });
          if (person?.loginDisabledAt) throw new APIError("FORBIDDEN", { message: LOGIN_DISABLED_MESSAGE });
        },
      },
    },
  },
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: [env.BETTER_AUTH_URL],
});

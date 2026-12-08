import { prismaAdapter } from "@prisma/orm-better-auth";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { env } from "virtual:solid-env/server";

import { db } from "./db";

export const LOGIN_DISABLED_MESSAGE = "This online login is turned off. Call your branch to turn it back on.";

export const auth = betterAuth({
  database: prismaAdapter(db),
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
          const person = await db.orm.public.Person.where({ userId: session.userId })
            .select("loginDisabledAt")
            .first();
          if (person?.loginDisabledAt) throw new APIError("FORBIDDEN", { message: LOGIN_DISABLED_MESSAGE });
        },
      },
    },
  },
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: [env.BETTER_AUTH_URL],
});

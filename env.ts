import * as v from "valibot";

export default {
  server: {
    DATABASE_URL: v.pipe(v.string(), v.minLength(1)),
    BETTER_AUTH_SECRET: v.pipe(v.string(), v.minLength(32)),
    BETTER_AUTH_URL: v.pipe(v.string(), v.url()),
  },
  client: {
    VITE_APP_NAME: v.optional(v.pipe(v.string(), v.minLength(1)), "MoolaVue Bank"),
  },
};

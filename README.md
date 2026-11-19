# MoolaVue Bank

A practice bank for learning Solid 2, Better Auth, Prisma, and the shape of a small US bank. The people, balances, and tax-id fragments are fake. Nothing here moves real money.

Solid 2 runs the server. Pages call server functions. Better Auth is mounted at `/api/auth/*` because sign-in is an HTTP cookie exchange. Prisma talks to your Postgres database.

## Run it

1. Put your Postgres connection string in `.env` as `DATABASE_URL`. A starter file is `.env.example`.
2. `BETTER_AUTH_SECRET` needs at least 32 characters. Keep it in `.env`, which is gitignored.
3. Install, migrate, and seed:

```bash
npm install
npx prisma migrate dev
npm run db:seed
npm run dev
```

Open http://localhost:3000. Every seeded login uses the password `MoolaVue-learn-1`.

| Email | Who |
| --- | --- |
| jordan@moolavue.test | Member. Joint checking, own savings with buckets, custodian of Sam's savings. |
| riley@moolavue.test | Joint owner on the household checking account. |
| avery@moolavue.test | Teller at the Main Street branch. No member profile. |

Sam Harper is a minor with no login.

## What the first version models

One bank, one branch (Main Street, Madison). A person is separate from a login, so a child can exist without a password. Accounts have owners: primary, joint, custodian, and minor. Savings can hold named buckets. Balances are the sum of a double-entry ledger in integer cents. A deposit debits the branch vault and credits the member. Bucket moves stay inside one account, so the balance does not change and the set-aside amount does.

A member can see accounts they own or hold as custodian, transfer among those accounts, and change their own mailing address. A teller can search members, open an account, and post a deposit or withdrawal. The buttons hide nothing important: each server function checks the caller again.

## Not in this version

No ACH, cards, wires, or interest. No second branch yet; the branch table is there so the next one does not require a new shape. Better Auth's published Solid client still peers on Solid 1, so this app uses Better Auth's server and HTTP handler with Solid 2 server functions instead. `.npmrc` sets `legacy-peer-deps` for that reason.

# MoolaVue Bank

A practice bank for learning Solid 2, Better Auth, Prisma, and the shape of a small US bank. The people, balances, and tax-id fragments are fake. Nothing here moves real money.

Solid 2 runs the server. Pages call server functions. Better Auth is mounted at `/api/auth/*` because sign-in is an HTTP cookie exchange. Prisma 8 talks to your Postgres database. `prisma/schema.prisma` is the schema; after changing it, run `bun run db:contract` to rebuild `src/prisma/contract.*`, then `bunx prisma migration plan` and `bunx prisma db migrate`.

## Run it

1. Put your Postgres connection string in `.env` as `DATABASE_URL`. A starter file is `.env.example`.
2. `BETTER_AUTH_SECRET` needs at least 32 characters. Keep it in `.env`, which is gitignored.
3. Install, migrate, and seed:

```bash
bun install
bunx prisma db migrate
bun run db:seed
bun run dev
```

`bun run test` runs the suite. The server tests use a separate database named after yours plus `_test` (or `TEST_DATABASE_URL`). The run creates it if missing, migrates it, and empties it first; your dev data is not touched. Without a reachable Postgres those suites skip with a warning, and with `CI` set they fail instead.

Open http://localhost:3000. Every seeded login uses the password `MoolaVue-learn-1`.

| Email | Who |
| --- | --- |
| jordan@moolavue.test | Member. Joint checking, own savings with buckets, custodian of Sam's savings. |
| riley@moolavue.test | Joint owner on the household checking account. |
| avery@moolavue.test | Teller at the Main Street branch. No member profile. |
| casey@moolavue.test | Manager of the Monroe Street branch. Reports for that branch. |
| morgan@moolavue.test | Bank president (the `BANK_ADMIN` role). Reports for every branch. |

Sam Harper is a minor with no login.

## What the first version models

One bank, two branches in Madison: Main Street, which holds the Harper household, and Monroe Street, which holds Riley's savings. A person is separate from a login, so a child can exist without a password. Accounts have owners: primary, joint, custodian, and minor. Savings can hold named buckets. Balances are the sum of a double-entry ledger in integer cents. A deposit debits the branch vault and credits the member. Bucket moves stay inside one account, so the balance does not change and the set-aside amount does.

Businesses and nonprofits are organizations, separate from people: a sole proprietor, LLC, corporation, partnership, 501(c)(3) nonprofit, or unincorporated association or club. People join an organization with a title and any of three roles: signer, controlling person, and owner with a whole percent. Each kind has its own document checklist (articles, an operating agreement or bylaws, a signer resolution, the IRS determination letter for a 501(c)(3), a DBA certificate when there is a trade name, the EIN letter, and a beneficial ownership certification), and its own people rules: a sole proprietor owns 100%, every other kind needs a controlling person, and nonprofits and clubs have no owners. Accounts open only when the checklist is complete. Signers see the organization's accounts online and move money among them; organization money never moves to or from a personal account. An organization can set a limit above which a second signer must approve a withdrawal or transfer: a transfer waits in the app for another signer, and a cash withdrawal is approved at the counter. The seed adds Harper Bakery LLC (Jordan 60%, Riley 40%, a $5,000 limit) and Eau Claire Youth Soccer Club, a 501(c)(3) where Riley is treasurer.

A member can see accounts they own or hold as custodian, transfer among those accounts, and change their own mailing address. Any staff member can search members and organizations, add a new member or organization, and, from the Actions menu on a member's page, post cash, transfer between the member's accounts, open an account or a child account (a new minor with the member as custodian), add an existing or new person as a co-owner, freeze or unfreeze an account, export transactions as CSV, and turn the member's online login off or on. Turning a login off ends its sessions and refuses sign-in until it is turned back on.

Before the sensitive actions (cash withdrawals, transfers, adding a co-owner, resetting a password, turning a login back on, changing the PIN or security answers), staff verify the member: by the PIN or a security answer the member gives, or by checking a photo ID in person. A check lasts 15 minutes for the staff member who made it. PINs and answers are stored hashed, and staff only learn whether what they typed matches. Five misses lock PIN and question checks until a branch manager or the president unlocks them; a photo ID check still works while locked. Every attempt is kept. Members set their own PIN, answers, and password on their profile page. The seeded Jordan Harper has PIN `2468`, first pet `Biscuit`, and birth city `Eau Claire`. Branch managers and the president also get `/staff/reports`: deposits by branch and product, vault cash, the last seven days of activity, the largest and the frozen or closed accounts, and a ledger check that every transaction balances and nothing is below zero. A manager sees their own branch; the president sees every branch. The buttons hide nothing important: each server function checks the caller again.

## Not in this version

No ACH, cards, wires, or interest. Better Auth's published Solid client still peers on Solid 1, so this app uses Better Auth's server and HTTP handler with Solid 2 server functions instead. `bunfig.toml` sets `install.peer = false` so Bun does not install that Solid 1 peer, or the other optional framework peers.

Dev, test, and Prisma commands run on Bun (`bunfig.toml` sets `run.bun`). Production still starts Solid's emitted server at `dist/server/node.js`; that file speaks `node:http`, and `bun run start` executes it with Bun. Bun loads `.env` on its own.

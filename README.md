# Mintcode

Runs on Cloudflare Workers with a D1 database. Address: https://mintcode.radii-office.com

## Put it online (about 10 minutes)

Run these in the `mintcode` folder:

```
npm install
npx wrangler login
npx wrangler d1 create mintcode-db
```

The last command prints a `database_id`. Paste it into `wrangler.toml` where it says REPLACE-WITH-YOUR-DATABASE-ID. Then:

```
npm run db:remote
npm run deploy
```

`deploy` also makes the address mintcode.radii-office.com for you. The radii-office.com site has to be in the same Cloudflare account, and there must be no DNS record already named `mintcode`.

## Try it on your computer first

```
npm run db:local
npm run dev
```

Then open the address it prints (usually http://localhost:8787).

## Good to know

- Passwords are hashed with PBKDF2 (100,000 rounds). If logins ever fail with "exceeded CPU time limit" on the free Workers plan, the paid Workers plan ( a month) fixes it.
- Posting, logging in and signing up are rate limited.
- The `mint` tool is served at /mint.mjs and lives in `public/mint.mjs`. Files over 1 MB are skipped for now, and Mint does not merge yet.
- License: MIT, the Unlicense or CC0 (your choice). See LICENSE.
- Keydown: `public/Keydown.js` (a copy of the Keydown engine) is loaded only when a page needs it. A name ending in `.kd` gets a button for the Keydown editor (Source, View, Visual), and README.kd is drawn on the repo page. Rendered Keydown is cleaned again by `public/kd.js` before it reaches the page.

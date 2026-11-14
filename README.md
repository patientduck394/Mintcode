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
- The `mint` tool is served at /mint.mjs and lives in `public/mint.mjs`. Files over 1 MB are skipped for now, and the `mint` tool does not merge yet (merging is done on the website: Spoon, Knife and Whisk).
- License: MIT, the Unlicense or CC0 (your choice). See LICENSE.
- Keydown: `public/Keydown.js` (a copy of the Keydown engine) is loaded only when a page needs it. A name ending in `.kd` gets a button for the Keydown editor (Source, View, Visual), and README.kd is drawn on the repo page. Rendered Keydown is cleaned again by `public/kd.js` before it reaches the page.

## What Mintcode can do now

- Repos with a License picker (16 standard licenses, from `public/licenses.json`; rebuild it with `tools/build_licenses.py`). A file name with "license" in it gets a License templates button, and the License in a repo's About box is found by reading its LICENSE file
- Forks, marks (named saves like v1.0, each with a ZIP download), issues with comments, collaborators who can send saves, repo rename, starred repos
- Line-by-line differences for every save, file history, a Go to file box, a "Made with" language bar, and Download ZIP
- New `mint` commands: diff, show, undo, mark, marks, fork, create, license, issues, issue, whoami, logout
- The new tables (marks, issues, issue_comments, collaborators, forks) are made by the Worker itself the first time it runs after a deploy

## GitHub-style extras (version 3)

- Pull requests: open from a line or a fork, files changed with line-by-line differences, reviews (approve or ask for changes), comments, reactions, and merging by fast-forward or a file-by-file three-way merge (conflicts are resolved by choosing a version for each file)
- Issues with labels, assignees, filters and reactions; "fixes #3" in a save message or pull request closes issue 3; a label manager
- Notifications (issues, comments, mentions, assignments, pull requests, follows) with a bell; Watch a repo
- Follow people; profiles with bio, website, location, pinned repos, and a profile README
- Repo topics and a topic filter in Explore; a repo website; default line; archive; template repos; turn issues off
- Search the code of a repo, Blame (which save wrote each line), Insights (saves per week, contributors), line links like #L12, keyboard shortcuts
- The Worker makes all new tables by itself the first time it runs after a deploy

## Profiles

- PROFILE.kd: a public repo named exactly like you (for example `me/me`) shows its PROFILE.kd (or README.kd / README.md) on your profile, written in Keydown. A button on your own profile makes it for you
- Pinned repos (up to 6, with language, stars and forks) and a year-long contribution grid (saves, issues, pull requests and reviews; private repos only count for you)
- Profile pictures: Change picture on your profile or in Settings. They are cropped square in the browser, kept under 400 KB, and served from /api/avatar/NAME

- Light and dark mode: a sun/moon button in the top bar flips between them (it is remembered in this browser), and Settings also has "Match my device". public/theme.js sets the theme before the page is drawn so nothing flashes.

## Spoons, Knives, Whisks and Record (version 6)

- Spoon: on an open pull request, merges it into the repo's main line, so the repo is up to date with it. Conflicts are resolved file by file, the same as before
- Knife: merges a pull request into a line other than the main line (you pick it from a menu). "Knife a line" on the Pull requests page merges one line into another with no pull request at all. The line it went into is remembered on the pull request
- Whisk: pick several open pull requests, a variation and an order, look at the combined changes, then make ONE new pull request on a new line named whisk-N. Variations: Fold (each one added in order, stops on a conflict), Stack (stops at the first conflict and keeps what came before), Squash (one save), Cherry (the saves of each one picked one by one) and Fold, skip conflicts (a conflicting pull request is left out and listed). The whisked pull request links its sources, and spooning or knifing it merges the pull requests inside it too
- A new diff viewer on saves, pull requests, whisks and knives: Unified or Split view (remembered), line numbers, changed words marked, a file list with +/- counts, and Open all / Close all
- Record (which save last changed each line) replaces Blame: a Record button on every file, a colour bar per save, hover to light up all lines of one save, and a button for the details of a save. It looks back through the newest 160 saves and handles files up to 3,000 lines. The old /blame address still works
- New tables pr_actions, whisks and whisk_sources are made by the Worker itself the first time it runs after a deploy (schema.sql lists them too)

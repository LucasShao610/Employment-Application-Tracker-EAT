# Tech stack and design choices

EAT uses only what browsers and Node.js provide out of the box: no frameworks, no libraries and no build step. This document explains each choice, why it was made, and where it stops working well.

## Frontend: plain HTML, CSS and JavaScript

**What it is:** three files (`index.html`, `styles.css` and `app.js`) that run as they are, with no React, no TypeScript and no bundler.

**Why:**
- **Size:** it's one board, one dialog and a toolbar. A framework would add more setup and tooling than the app itself needs.
- **Nothing to install:** anyone can clone it and run it straight away, which keeps the setup steps short.
- **Nothing to maintain:** there are no `node_modules` to fall out of date and no security alerts from dependencies. A security review has no third-party code to check.
- **Clear to read:** what you read in the repo is exactly what runs, with nothing generated.

**Trade-off:** a few things are written by hand that a framework would provide.
- `render()` rebuilds the whole board with `innerHTML` instead of updating only what changed. That's fast enough for hundreds of cards, but it loses scroll position, which has to be saved and restored by hand.
- Escaping is manual through `esc()`, where React would do it automatically. Forgetting it once would open an XSS hole, so every insertion point has to be checked.

If the app grew to several screens or got more complex, React or Svelte with TypeScript would become the better choice.

## Browser features instead of libraries

| Need | What EAT uses | Instead of |
|---|---|---|
| Drag and drop | The browser's built-in drag and drop | SortableJS, dnd-kit |
| Modal dialog | `<dialog>` with `showModal()` | A modal library, plus hand-built focus trapping and Escape handling |
| Form validation | `required`, `maxlength`, `setCustomValidity` | A validation library |
| Date pickers | `<input type="date">` | A date-picker widget |
| Dark mode | The CSS `prefers-color-scheme` setting | A theme toggle and state |
| Cross-tab sync | The `storage` event | Polling or a backend |

Modern browsers handle all of these well. Two caveats:
- The built-in drag and drop doesn't work on phones and tablets, so the ◀ ▶ buttons and keyboard moves are the fallback.
- `<dialog>` and `Object.hasOwn` need a reasonably recent browser.

## Storage: `localStorage`

**Why:**
- No backend, no accounts and no hosting costs.
- Your data never leaves your machine, which suits something as personal as a job search.
- It's synchronous and simple: the whole board is one JSON array under one key.

**Trade-offs:**
- **No sync:** the board doesn't move between devices or browsers, so JSON export and import are the workaround.
- **Easy to lose:** clearing your browser data erases the board.
- **About 5 MB limit:** that's plenty for job applications, but saves can still fail, so `save()` reports failures.

Possible upgrades:
- IndexedDB, for more room and saving in the background.
- A small backend such as Supabase or SQLite plus an API, for accounts and sync.

## Server: a small Node.js script (`server.js`)

**Why it exists:** the app could run as an opened file, but some browsers restrict `localStorage` for pages opened that way.

**Why so small:**
- It uses only Node's built-in `http` and `fs`, with no Express, so there's still nothing to install.
- It does only what's needed: serves a fixed list of three files and refuses everything else.
- **Security comes from what it leaves out:**
  - With a fixed list of files, a crafted address can't reach anything else on your computer.
  - It listens only on this machine (`127.0.0.1`), so nothing else on your network can reach it.
  - A security policy limits the page to its own scripts and styles.
  - It refuses requests addressed to other site names, which blocks a trick called DNS rebinding.

**Trade-off:** it isn't a production web server (no compression, HTTPS or caching strategy). For public hosting, put the three files on a static host such as GitHub Pages, Netlify or Vercel, which needs no server code at all.

## Validating all incoming data

`normalize()` cleans every application read from storage or an imported file, so the rest of the code can trust the data's shape. This replaces a type system or schema library such as TypeScript or Zod. It also protects against a corrupted or malicious backup file, because a bad file can't crash the board.

## In short

The stack was chosen for a **small, single-user, local-first tool**: nothing to install, nothing to maintain, nothing that sends your data anywhere, and code a reader can follow from top to bottom. The costs are no syncing between devices, weaker touch support, and some hand-written plumbing a framework would handle. Those would be the first things to change if EAT became a multi-user product.

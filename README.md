# EAT — Employment Application Tracker

A Kanban board for job applications. No dependencies, no build step, no account.

See TECH_STACK.md for explanations of why it was built this way.

## Getting started

### 1. Download the code
**With Git:**
```
git clone https://github.com/LucasShao610/Employment-Application-Tracker-EAT.git
cd Employment-Application-Tracker-EAT
```

**Without Git:** on this page, click the green **Code** button, then **Download ZIP**, and unzip it. The folder is called `Employment-Application-Tracker-EAT-main`.

### 2. Run it
1. Install [Node.js](https://nodejs.org) if you don't have it. There's nothing else to install: no `npm install` needed.
2. In a terminal inside the project folder, run:
   ```
   node server.js
   ```
3. Open **http://127.0.0.1:5173** in your browser. Press **Ctrl+C** in the terminal to stop the server.

**Without Node:** double-click `index.html` to open it in your browser. It works the same, though some browsers limit storage for pages opened directly from a file.

**Port already in use?** If you see `EADDRINUSE`, run the server on another port instead and open that address (e.g. http://127.0.0.1:5174):
- PowerShell: `$env:PORT=5174; node server.js`
- macOS / Linux: `PORT=5174 node server.js`

### Moving your data
Your board is saved in the browser you use, not in the project folder, so a fresh download on another computer starts empty. Use **⋯ → Export backup (JSON)** on the old machine and **⋯ → Import backup (JSON)** on the new one.

## Features
- **Five columns:** Wishlist → Applied → Interviewing → Offer → Rejected / Closed
- **Drag and drop** cards between and within columns. You can also use the ◀ ▶ buttons on a card, or press Shift + ←/→ on a focused card.
- **Application details:** company, role, priority, location, salary, posting link, applied date, follow-up date, deadline, contact, tags and notes
- **Checklist for each application:** research, tailored résumé, cover letter, submitted, follow-up, thank-you note. Progress shows on the card.
- **Timeline:** every status change is recorded with a timestamp
- **Reminders:** overdue follow-ups and close deadlines are highlighted, and a stats bar counts the follow-ups due
- **Stats:** total tracked, applications sent, applications this week, interviews, offers and interview rate
- **Search and filters:** search across text fields and filter by priority
- **Backup:** export and import JSON, and export CSV for spreadsheets
- **Automatic dark mode**, keyboard shortcuts (`n` for a new application, `/` to search) and undo after a delete

## Data
Your data is saved in the browser's `localStorage` on this machine and is never sent anywhere. Clearing the browser's site data deletes it, so use **⋯ → Export backup (JSON)** regularly.

## Files
- `index.html`: page structure and the edit dialog
- `styles.css`: styles, with light and dark themes
- `app.js`: all app logic
- `server.js` (optional): run `node server.js` and open http://127.0.0.1:5173. It serves only the three app files, listens on this machine only, and sends a strict Content-Security-Policy.
- `TECH_STACK.md`: the tech stack, why each piece was chosen, and its trade-offs

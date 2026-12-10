# EAT — Employment Application Tracker

A Kanban board for job applications. No install, no build step, no account: open `index.html` in a browser.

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
Your data is saved in the browser's `localStorage` on this machine and is never sent anywhere. Clearing the browser's site data deletes it, so use **⋯ → Export backup** regularly.

## Files
- `index.html`: page structure and the edit dialog
- `styles.css`: styles, with light and dark themes
- `app.js`: all app logic
- `server.js` (optional): run `node server.js` and open http://127.0.0.1:5173. It serves only the three app files, listens on this machine only, and sends a strict Content-Security-Policy.

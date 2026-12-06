# Wellness Fair Passport

- `/` – admin dashboard: create events, add clubs/orgs, print QR codes, track scans
- `/p.html?e=<event>` – attendee passport (opened from the "Start here" QR)

## Deploy (Netlify)
Functions + Blobs need a Git or CLI deploy (drag-and-drop won't run the API).

1. Push this folder to a GitHub repo and import it in Netlify, **or** run `npx netlify-cli deploy --prod` from this folder.
2. Netlify → Site configuration → Environment variables → add `ADMIN_KEY` (your dashboard password). Redeploy.
3. Open the site, sign in with that key, click **New event**.

## Day-of flow
1. Print the QR sheet (QR codes tab → Print). Post "Start here" at the entrance; give each club its card.
2. Attendees scan "Start here", then each booth's QR (in-page scanner or phone camera).
3. After N booths the passport shows a live "Unlocked!" screen (ticking clock = not a screenshot).
4. Watch "Scan tracking" for per-booth visitors and total scans; export CSV after.

# IEEE exam site

- Students: `https://<your-site>/`
- Admin: `https://<your-site>/admin.html`

## Put it online (once)

You need Node.js 22 or newer and a Cloudflare account. In this folder:

1. `npm install`
2. `npx wrangler login`
3. `npx wrangler d1 create ieee-exam`, then copy the `database_id` it prints into `wrangler.toml`. If it offers to edit the config for you, say no.
4. `npm run db:live`
5. `npx wrangler secret put ADMIN_PASSWORD`, then type a long password (15+ characters). If it asks to create the Worker, say yes.
6. `npm run deploy`, which prints your site address

To try it on your own PC first: make a file named `.dev.vars` containing `ADMIN_PASSWORD="anything"`, run `npm run db:local`, then `npm run dev`.

## Before the exam

1. **Settings:** title, duration, questions per student, violation limit, negative marks.
2. **Questions:** upload a CSV like `samples/questions.csv`. Put text that contains commas inside double quotes (Excel does this for you).
3. **Teams:** set "Members per team" in Settings (1 = everyone writes alone). In the Teams tab, upload the Google Form responses as CSV (see `samples/teams.csv`). Repeated roll numbers are shown and left out before anything is saved. Any one member logs in with their own roll number and phone, and each team can write once.
4. **Students (individual exams):** press Open registration and share the link. Students enter name, roll number and phone number. You can also add students one by one or upload a CSV like `samples/students.csv`.
5. Do a trial with 5 to 10 people on the real lab PCs. Then use Settings > Clear data.

## On the day

1. New students register on the spot with the same link. Everyone logs in with roll number + phone number and sees the rules. Start stays locked.
2. Choose a batch (or all) and press **Open exam**. Each student's timer begins when they press Start.
3. After everyone has started, press **Stop new starts**. Students already writing are not affected.
4. When finished, press **Download results** and choose Excel, PDF or CSV.

| Problem | Fix in Live monitor |
|---|---|
| PC crashed, student must move | Release login. They log in on the new PC and continue. |
| Auto-submitted by mistake | Resume. Their remaining time comes back and violations are cleared. |
| Lost time | +5 min |
| Wrong answer key | Questions tab, change the correct answer. Everyone is re-graded. |

If a PC crashes before unsent answers are saved, those answers stay on that PC only.

## What counts as a violation

Switching tab, opening another window, leaving fullscreen, refreshing the page, or staying away for each further 15 seconds.

A normal browser can detect these but cannot fully prevent them, and a skilled student could tamper with the page through developer tools. For a real lock, install [Safe Exam Browser](https://safeexambrowser.org) on the lab PCs, set its start URL to your site, and tick "Safe Exam Browser only" in Settings. That tick only checks the browser's name, so invigilators are still needed.

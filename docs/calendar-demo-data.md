# Calendar demonstration data

`prisma/seed-calendar.ts` fills **your own development database** with realistic
Calendar data: about 60 fictional commitments over four weeks (the week before,
the current week and the two weeks after), with invitations, responses,
reminders and notifications. It uses the people, departments, projects and
project teams from the team seed (`prisma/seed.ts`), and the same weeks as its
sample timesheets.

It only adds Calendar rows. It never changes employees, departments, projects,
project teams, timesheets, or commitments that people created in the app.

## Set up (once)

1. Pull the latest `main` and run `npm install`.
2. Check that `DATABASE_URL` in your `.env` points at **your own** development
   database (your own Neon branch or a local database), never the shared or
   production one, and that it is on the team's latest migrations.
3. Load the team seed if you have not yet:

   ```powershell
   npx prisma db seed
   ```

4. Preview the Calendar data. This only reads, nothing is written:

   ```powershell
   npm run seed:calendar
   ```

   It prints what it would add, anything it skips and why, and the exact command
   to write it.

5. Write it. On Neon, the script asks you to confirm your branch's endpoint id
   (the part of the host that starts with `ep-`); the preview prints it for you:

   ```powershell
   npm run seed:calendar -- --apply --target=ep-your-endpoint-id
   ```

   On a database on your own computer (`localhost`), `--target` is not needed:

   ```powershell
   npm run seed:calendar -- --apply
   ```

6. Start the app with `ENABLE_DEV_LOGIN=true`, sign in at `/dev/sign-in` and open
   **Calendar**. Good people to try:

   | Sign in as | What you see |
   |---|---|
   | Tharushi Silva (SG-003) | EduTrack project manager: project meetings, responses, a rescheduled and a cancelled meeting |
   | Dinuka Abeysekara (SG-004) | FitPulse project manager: stand-ups, reviews, a declined invitation |
   | Ruwan Perera (SG-002) | Head of Technology: department reviews and a FitPulse release assessment he organises without attending |
   | Nadeesha Fernando (SG-005) | Head of Design: Design department sessions |
   | Sachini Rajapaksha (SG-006) | EduTrack developer: invitations, pending responses, reminders |
   | Dilini Wickramasinghe (SG-001) | HR: personal HR work blocks |

## Running it again

Running it again is safe: anything already there is left as it is, so nothing is
duplicated. The data is placed in the week you first ran it. To move it to the
current week later (for example before a demonstration), rebuild it:

```powershell
npm run seed:calendar -- --refresh --apply --target=ep-your-endpoint-id
```

## Removing it

```powershell
npm run seed:calendar -- --cleanup
```

```powershell
npm run seed:calendar -- --cleanup --apply --target=ep-your-endpoint-id
```

Only rows whose id starts with `demo-cal-` are removed, plus any notifications
the app created about those commitments. Everything else stays.

## Options

| Option | Effect |
|---|---|
| _(none)_ | Dry run: reads only and prints a summary |
| `--apply` | Writes (needs `--target` for a database that is not on your computer) |
| `--cleanup` | Removal instead of adding (dry run unless `--apply`) |
| `--refresh` | Removal, then adding again for the current week (dry run unless `--apply`) |
| `--week=YYYY-MM-DD` | Use another Monday as the demonstration week. `2026-12-14` gives the original demonstration dates |
| `--report=file.md` | Writes a full preview: every commitment, each person's week, and a cross-check with the sample timesheets |
| `--holidays=YYYY-MM-DD,...` | More days to keep free (25 December is always kept free) |
| `--company-grant` | Gives Dilini (SG-001) company commitment authority for the demo, recorded as granted by the first active IT Admin. Without an IT Admin it adds nothing |

## Good to know

- **Company events.** The four company-wide events (information security
  session, town hall, knowledge-sharing session, year-end gathering) need
  company commitment authority, which only an IT Admin can give. The team seed
  has no IT Admin, so they are skipped and the preview says so. If your database
  has an active IT Admin, add `--company-grant`.
- **Human Resources has no department head** in the team seed, so its HR
  coordination items are Dilini's personal work blocks rather than department
  commitments.
- **Skipped items** are always reported with a reason, for example a person who
  is no longer on a project team, an existing commitment at the same time, or a
  holiday. The script follows the Calendar's own permission and conflict rules
  and never forces anything.
- The script refuses to run when `NODE_ENV=production` or on Vercel.

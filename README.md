# Arduino Uno Event-Driven LMS

A web LMS for a college **Event-Driven Programming** course built on the **Basic Starter Kit for Arduino Uno (CH340)**. Students refactor the kit's 17 blocking `delay()` projects into non-blocking event loops, ISRs and finite-state machines. They run each lab on a real Uno over **Web Serial** or in a built-in **Kit Simulator**, record JSON event traces, and submit `.ino` code plus traces for automatic validation and instructor grading.

## Quick start (works out of the box, no backend)
```bash
npm install
npm run dev          # http://localhost:5173
```
With no Supabase keys the app runs in **local demo mode**: localStorage for data and BroadcastChannel for realtime. It is seeded with 5 modules, 8 labs, 1 instructor, 6 students and 29 demo submissions; those submissions were produced by actually running the simulator and validator. Open one tab as *Demo Instructor → Live Telemetry* and another as a student in a Lab Workbench to watch telemetry arrive live.

## Supabase mode
1. Create a Supabase project. In the SQL editor run `supabase/schema.sql`, then `supabase/seed.sql`.
2. `cp .env.example .env` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
3. Add instructor emails to the allowlist **before** they sign up (they become instructors automatically):
   `insert into public.instructor_emails (email) values ('you@school.edu');`
   Or promote an existing account:
   `update public.profiles set role = 'instructor' where id = (select id from auth.users where email = 'you@school.edu');`
4. Instead of running `seed.sql`, an instructor can open **Curriculum → ⟳ Sync seed curriculum**. It upserts the 5 modules / 8 labs straight from the firmware bundled in the deployed build, keeps each lab's "solution released" setting, and never touches submissions. Use it again after changing any `firmware/**/*.ino`.
5. After editing `src/data/curriculum.ts` or any `firmware/**/*.ino`, `npm run seed:sql` regenerates `supabase/seed.sql` for SQL-editor seeding.
6. In Supabase **Authentication → URL Configuration**, set **Site URL** to your deployed URL so confirmation emails link back to the app. For a classroom, you can turn off **Confirm email** under Authentication → Providers → Email.

## Lab groups
All labs are group work. Instructors create groups and assign students under **Groups**. Any member can submit for the group; every member sees the group's submissions and feedback; the grade counts for every member (the Grades CSV has one row per student with their group). In the review dialog you can optionally give one member an **individual score** (e.g. absent during the lab); it replaces the group grade for that member only, and each student sees only their own adjustment. Students cannot change groups; the database enforces this, and a student without a group cannot submit.

### Class lists (rosters)
On **Groups → Import class list**, paste a section's groupings (`Group N` headings, one `Surname, Given names` per line). Groups are created and each student is placed in their group **automatically when they sign up** with a matching name (all surname words + at least one given name; only when exactly one name fits). Anyone not matched (nicknames, typos, same names) appears with a one-click **Link** suggestion. Class lists are visible only to instructors and are stored only in the database. Never commit real class lists to this repository.

## Scripts
| Command | What it does |
|---|---|
| `npm run dev` / `build` / `preview` | Vite dev server / type-check + production build / serve `dist/` |
| `npm test` | 39 Vitest tests: auditor rules, protocol, debounce, and every lab's simulated trace (event-driven ≥ 95, blocking kit sketch lower) |
| `npm run seed:sql` | Regenerate `supabase/seed.sql` from the curriculum and firmware sources |

## Docs
- `docs/ARCHITECTURE.md`: system architecture, Uno JSON serial protocol, SRAM-safe `snprintf_P`, validator rules, data model
- `docs/SETUP_GUIDE.md`: Arduino IDE + CH340 driver setup, troubleshooting, classroom testing guide (also shown in-app under **Setup & CH340**)
- `firmware/`: flash-ready event-driven sketches, student starters, and the original kit reference sketches

## Browser support
Web Serial: Chrome / Edge / Opera on desktop, over `https://` or `localhost`. Everything else, including the simulator, works in any modern browser.

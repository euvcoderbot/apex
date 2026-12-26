# Hosting and recording: the plan

Branch `feature/hosting-and-recording`, started 26 December 2026 from `feature/parallel-work` (3b93048). Nothing here is built yet. Work on the
site's pages stays on `feature/parallel-work`; bring that branch in from time to time and leave `next/` alone here except where a step below needs it.

## Goals

1. A site at its own short address, on a free plan, that holds up when many people come at once.
2. A session's laps and telemetry on the site within minutes of its end, without anyone at the keyboard.

## Hosting

Prepare the data on our own machine and publish finished files, as now. Move the site to a free Cloudflare account of the owner's.

- `dist` is already a Cloudflare Worker with an R2 bucket (`worker/index.ts`, `lib/data-store.mjs`).
- Free plan, read 26 December 2026 (check again before building): 100,000 Worker requests a day, 10 ms of processor time each, 20,000 static files of up to 25 MiB;
  requests for static files are free and not counted. R2: 10 GB and 10 million reads a month, but it asks for a payment method first.
- Wanted: no payment method, so the data goes out as static files.
- Vercel's free plan was looked at and left: 1 GB of Blob storage and 10,000 reads a month.

What is in the way:

- **Files.** The indexes name about 20,140 data files (16,927 of them in `local-captures`) and the build has 661 more. Merge small ones to stay well under 20,000.
- **Size.** About 2 GB, estimated from a sample: measure it on the shared folder.
- **Processor time.** `lib/one-lap.mjs`, `lib/lean-race.mjs` and `lib/index-slice.mjs` cut files when a page asks. One lap from a race pack took 22 ms here, the index of
  `local-captures` 36 ms. Make those pieces beforehand.
- **Publishing.** `scripts/publish-data.mjs` and `publish-prepared-delta.mjs` upload to R2 through the Site. Static files need a deploy instead, which must be able to run unattended.
- **Address.** The present one is written into `next/index.html`, `public/robots.txt`, `public/sitemap.xml` and `scripts/publish-testing.mjs`. The Live service also decides which pages may reach it
  (`lib/local-server.mjs`). No "F1" in the new name.
- The 2007 to 2017 race data behind the ratings is CC BY-NC-SA 4.0: no advertising or payment.

The present site stays up until the new one has been checked beside it.

## Recording

Now: `scripts/session-archive-scheduler.py` runs 40 minutes after a session's scheduled end, because OpenF1's free data is closed until 30 minutes after it. The wait is the delay, not
the processing (not timed yet: time it first).

Wanted:

1. The Live service records the session, as it does today.
2. When the feed says the session is finished, and not by the clock, the recording goes through the same calculation as the published data, not Live's quick one.
3. A completeness check: every driver's laps and telemetry are there, or that part waits for OpenF1.
4. Publish.
5. The present job still runs at 40 minutes: it fills gaps and takes in deleted laps and corrected times. Later runs take in late penalties.

- It should run on any always-on Windows machine, with nothing needed from the main one: its own checkout, and what it lacks from `npm run data:pull`.
- Windows only for now: "Keep me signed in" (`f1tv_login.py`) encrypts with Windows. F1 ends a sign-in after about four days; the service repeats it up to 12 hours before. That
  has not been seen to run unattended for weeks.
- The tasks start only once a Windows user is signed in, so a restart must be thought of.
- An alert to the owner when the machine is not ready before a session.
- Tested so far: a qualifying and a race rebuilt as live messages from published laps gave every lap time right. That shows the feed is read correctly, not that a real recording is complete.

## Order and dates

1. Time the present job; measure the data.
2. Hosting: pieces made beforehand, files merged, unattended deploy, the new address checked beside the old one.
3. Recording to published files, compared lap by lap with OpenF1, nothing published early until they agree.
4. Pre-season testing, Bahrain, 24 to 27 February 2027: the first real comparison. First race weekend: 12 to 14 March.

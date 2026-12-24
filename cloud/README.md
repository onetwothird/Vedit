# Vedit website: setup guide

This is the owner's checklist for putting the Vedit website online. Do the steps in order. You create every
account and key yourself; nobody else should do it for you.

The pieces:

| Piece | What it does | Where |
|---|---|---|
| Website | The same app as the desktop one, built for the browser | Vercel, from `app/` |
| Cloud engine | Analyses and exports videos for signed-in visitors | Modal, `cloud/modal_app.py` |
| Uploads and downloads | Visitors' videos and finished clips | Cloudflare R2, bucket `vedit-media` |
| Accounts and monthly minutes | Sign-in, and how many minutes each person used | Supabase |

**Cost.** Steps marked **(costs money)** can charge you. Modal bills GPU and CPU time by the second and Volume
storage by the month. R2 bills storage past its free 10 GB and very large numbers of requests (downloads are free).
Supabase and Vercel have free plans that are enough to start (Vercel's free Hobby plan is for non-commercial use).
Set the Modal budget in step 1 before anything else, and the engine's own monthly cap in step 4.

**Secrets.** Every `<...>` below is a placeholder: replace it, brackets included, with your own value. Keys never go
into the repo, a chat, a screenshot or an issue. PowerShell saves every line you type in a history file, so where a
command needs a password or a secret key, this guide has PowerShell ask for it instead: what you type then is not
saved. Paste into such a question with a right-click.

**Your website's address.** Steps 2 to 4 ask for `<your-vercel-domain>`, but Vercel only confirms it in step 7. It is
`<project name>.vercel.app` when that name is still free, so choose an unusual project name now, use it everywhere,
and check it in step 7.

All commands run from the repo root in PowerShell unless a step says otherwise. Run them one block at a time.

---

## 1. Modal account and spending limit

1. Sign up at modal.com.
2. Install the Modal command-line tool:

   ```powershell
   pip install modal
   ```

3. Connect it to your account (a browser window opens):

   ```powershell
   modal token new
   ```

4. Set the budget: in the Modal dashboard open **Settings**, then **Usage & Billing**, and set the monthly usage
   limit of the workspace. Modal stops running your apps when it is reached, so this is the hard end of what a bad
   month can cost. Pick an amount you are happy to lose; you can raise it later. Do not skip this: anyone can sign up
   on the website, and each new account may use minutes you pay for.

Your workspace name is shown at the top of the dashboard. The engine's address will be
`https://<workspace>--vedit-engine-api.modal.run`.

## 2. Cloudflare R2: bucket, key and CORS

1. In the Cloudflare dashboard open **R2 Object Storage** and create a bucket named `vedit-media`.
2. Note your **Account ID** (shown on the R2 overview page). It is `R2_ACCOUNT_ID` below.
3. Under **R2 > Manage API tokens** create an API token with **Object Read & Write**, limited to the `vedit-media`
   bucket. Copy the **Access Key ID** and **Secret Access Key** it shows once: they are `R2_ACCESS_KEY_ID` and
   `R2_SECRET_ACCESS_KEY` below.
4. Open the bucket, **Settings > CORS policy**, and paste this, with your website's address (Vercel gives it in
   step 7; add your own domain too if you use one):

   ```json
   [
     {
       "AllowedOrigins": ["https://<your-vercel-domain>"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["Content-Type"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   Browsers upload straight to R2 (PUT) with the link the engine signs; without this rule every upload fails.

## 3. Supabase: database, sign-in, email, keys

1. Create a Supabase project. Its address is `https://<project-ref>.supabase.co` (**Project Settings > Data API**).
2. Open the **SQL editor**, paste the whole of `cloud/supabase/001_usage.sql` and run it once. It creates the
   tables and functions that count each person's monthly minutes.
3. Run the checks in [Checking the usage functions](#checking-the-usage-functions) below.
4. **Authentication > Sign In / Providers > Email**: turn on **Confirm email**, and set the minimum password length
   to 8, the same as the website's.
5. **Authentication > URL Configuration**: set **Site URL** to `https://<your-vercel-domain>`, and add these to
   **Redirect URLs**: `https://<your-vercel-domain>/` (the website, with the slash at the end; add your own domain the
   same way if you use one) and `vedit://auth` (desktop app sign-in). The confirmation email, the password reset email
   and the Google and Facebook sign-ins all send people back to one of these addresses. With a wrong Site URL, the
   link in the reset email opens the wrong page and nobody can choose a new password.
6. **Set up an email sender (needed before launch).** Signing up and resetting a forgotten password both send an
   email. Supabase's built-in sender is only for testing: it writes only to the members of your own Supabase team,
   and only a couple of emails an hour. Visitors would never get theirs. Make an account with an email service that
   offers SMTP, and enter its host, port, user, password and your "from" address under **Authentication > Emails >
   SMTP Settings**. Then raise the number of emails an hour under **Authentication > Rate Limits** if you expect more
   than about 30 sign-ups and resets an hour.
7. **Google and Facebook sign-in.** The website shows both buttons. Set both up now by following parts 4 and 5 of
   [Accounts with Supabase](../docs/accounts-supabase.md): until then a click on one ends in an error. Facebook only
   lets the public in once its app is switched to Live.
8. **Captcha (Turnstile): leave it off for now.** The website's sign-up and sign-in form does not send a captcha
   answer yet, so turning on captcha protection in Supabase would block every email sign-up and sign-in. Turn it on
   only after the website supports it. Until then nothing stops a script from making many accounts, so the monthly cap
   in step 4 matters.
9. **Project Settings > API Keys**: you need two keys.
   - The **publishable** key (`sb_publishable_...`) is meant for the browser. It goes into Vercel in step 7.
   - A **secret** key (`sb_secret_...`) can read and change everything. It goes only into the Modal secret in step 4,
     as `SUPABASE_SECRET_KEY`.
10. **Project Settings > JWT Keys**: if the project uses JWT signing keys (the default for new projects), do nothing:
    the engine checks sign-ins with the project's public keys. Only for a project still on the legacy JWT secret,
    copy that secret as `SUPABASE_JWT_SECRET` in step 4.

### Checking the usage functions

These use a made-up month (`2099-01`) and made-up user ids, so they never touch real usage. Do all three, then the
clean-up.

**A. Two charges at the same moment can't overspend.** The made-up user has 100 seconds; two 60-second charges
start together. One must answer `ok` and the other `limit`. PowerShell asks for your secret key (`sb_secret_...`)
and keeps it in `$key` until the clean-up below:

```powershell
$key = [Net.NetworkCredential]::new("", (Read-Host "Secret key" -AsSecureString)).Password
```

```powershell
$url = "https://<project-ref>.supabase.co/rest/v1/rpc/vedit_charge"
$jobs = 1..2 | ForEach-Object { Start-Job -ArgumentList $_, $url, $key -ScriptBlock { param($n, $url, $key)
  $body = @{ p_uid = "00000000-0000-4000-8000-000000000001"; p_job_id = "check-$n"; p_seconds = 60;
             p_month = "2099-01"; p_default_limit = 100; p_global_limit = $null } | ConvertTo-Json
  Invoke-RestMethod -Method Post -Uri $url -Headers @{ apikey = $key } -ContentType "application/json" -Body $body } }
$jobs | Wait-Job | Receive-Job | Format-Table status, remaining
```

Expected: one row `ok 40` and one row `limit 40`. Then in the SQL editor:

```sql
select seconds_used from public.usage
where user_id = '00000000-0000-4000-8000-000000000001' and month = '2099-01';
```

Expected: `60` (not 120).

**B. A double refund gives the seconds back once.** In the SQL editor:

```sql
select public.vedit_charge('00000000-0000-4000-8000-000000000002', 'refund-a', 30, '2099-01', 3600, null);
select public.vedit_charge('00000000-0000-4000-8000-000000000002', 'refund-b', 40, '2099-01', 3600, null);
select public.vedit_refund('refund-a');
select public.vedit_refund('refund-a');
select seconds_used from public.usage
where user_id = '00000000-0000-4000-8000-000000000002' and month = '2099-01';
```

Expected: `40` (70 charged, 30 refunded once; a second refund would show 10).

**C. The browser key can't call the functions.** With the publishable key, each call must be refused with 401 or
403:

```powershell
$pub = "<publishable key>"
```

```powershell
$u = '"p_uid": "00000000-0000-4000-8000-000000000001", "p_month": "2099-01", "p_default_limit": 3600'
$calls = @{
  vedit_remaining = "{ $u }"
  vedit_status = "{ $u }"
  vedit_charge = "{ $u, ""p_job_id"": ""anon-check"", ""p_seconds"": 1, ""p_global_limit"": null }"
  vedit_refund = '{ "p_job_id": "anon-check" }'
}
foreach ($fn in $calls.Keys) {
  try {
    Invoke-WebRequest -UseBasicParsing -Method Post -Uri "https://<project-ref>.supabase.co/rest/v1/rpc/$fn" `
      -Headers @{ apikey = $pub } -ContentType "application/json" -Body $calls[$fn] | Out-Null
    "$fn FAIL: the call was allowed"
  } catch { "$fn " + [int]$_.Exception.Response.StatusCode }
}
```

Expected: every line ends in `401` or `403`. (`404` means the SQL file was not run; anything that says "allowed"
means the functions are open to everyone: stop and fix it before going on.)

**Clean-up**, in the SQL editor:

```sql
delete from public.charges where month = '2099-01';
delete from public.usage where month = '2099-01';
```

Then clear the keys from PowerShell:

```powershell
Remove-Variable key, pub
```

## 4. The Modal secret `vedit-cloud`

The engine reads its settings from one Modal secret. It refuses to start, naming what is missing, if a required one
is not set.

| Name | Required | What it is |
|---|---|---|
| `SUPABASE_URL` | yes | `https://<project-ref>.supabase.co` |
| `SUPABASE_SECRET_KEY` | yes | the Supabase secret key (`sb_secret_...`) |
| `SUPABASE_JWT_SECRET` | no | only for a project on the legacy JWT secret (step 3.10) |
| `R2_ACCOUNT_ID` | yes | the Cloudflare account id |
| `R2_BUCKET` | no | the bucket name; `vedit-media` when not set |
| `R2_ACCESS_KEY_ID` | yes | the R2 token's access key id |
| `R2_SECRET_ACCESS_KEY` | yes | the R2 token's secret access key |
| `VEDIT_ORIGINS` | yes | the addresses allowed to call the engine, comma-separated: `https://<your-vercel-domain>` (and your own domain if you add one), plus `http://tauri.localhost` so the Windows desktop app can sync |
| `VEDIT_SWEEP_TOKEN` | yes | a long random string you make (below); the daily clean-up job uses it to start the 7-day retention sweep |
| `VEDIT_GLOBAL_LIMIT_SECONDS` | strongly recommended | your cost cap inside the app: the most seconds of video all visitors together may analyse and export in a month. Past it, new jobs are turned away as "busy". A whole number, no spaces or commas: `36000` is ten hours of video |
| `VEDIT_PAUSED` | no | `1` turns away every new job (an emergency stop); leave unset normally |

Make the sweep token:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

**Set the cap.** The engine starts without `VEDIT_GLOBAL_LIMIT_SECONDS`, but captcha is off (step 3.8), so somebody
could make many accounts and use each one's free minutes. The cap ends that with a "busy" message; the Modal budget
from step 1 would end it by stopping the whole engine. Use both. Start low, for example with `36000`, and raise it as
people come. To run without a cap, leave the row out altogether (in the command below, leave out the last part); do
not type a word like "none", or the engine will not start.

Create the secret in the Modal dashboard: **Secrets > Create new secret > Custom**, named `vedit-cloud`, one row per
name above. The same from PowerShell is one line, but it leaves all your keys in the PowerShell history file, so use
the dashboard if you can:

```powershell
modal secret create vedit-cloud SUPABASE_URL=<...> SUPABASE_SECRET_KEY=<...> R2_ACCOUNT_ID=<...> R2_BUCKET=vedit-media R2_ACCESS_KEY_ID=<...> R2_SECRET_ACCESS_KEY=<...> VEDIT_ORIGINS=<...> VEDIT_SWEEP_TOKEN=<...> VEDIT_GLOBAL_LIMIT_SECONDS=<...>
```

Add `SUPABASE_JWT_SECRET=<...>` only for a legacy-JWT project. To change a value later, edit the secret in the
dashboard and deploy again (step 5.2), so the engine reads it.

## 5. Models and deploy

1. **(costs money)** Copy the speech-recognition models onto the engine's storage. It runs once, for a few minutes
   on a CPU, and stores a few GB on the Modal Volume `vedit-data`:

   ```powershell
   modal run cloud/modal_app.py::download_models
   ```

2. **(costs money)** Deploy the engine. The address it prints ends in `--vedit-engine-api.modal.run`; that is your
   engine URL. Nothing runs (or costs) while nobody uses it, except the daily clean-up job (a few seconds a day) and
   the stored files:

   ```powershell
   modal deploy cloud/modal_app.py
   ```

   The build checks the video tools it installed and stops with a message if one cannot do what Vedit needs.

**Later deploys: only when no jobs are running.** A deploy replaces the engine while it is following people's jobs.
It picks them up again afterwards, but a job can still fail that way (its minutes are then given back). In the Modal
dashboard open the app `vedit-engine`; when `step_gpu` and `step_cpu` show no running calls, deploy. This also counts
for a change to the secret, which needs a deploy to take effect.

## 6. Check the deploy

Run the live check right after every deploy. It signs in as a test account of your own. Make one in Supabase:
**Authentication > Users > Add user > Create new user**, with an email and password you keep for testing and
**Auto Confirm User** ticked. Then get that account's access token. PowerShell asks for the email:

```powershell
$email = Read-Host "Test account email"
```

and for the password, which it neither shows nor saves:

```powershell
$pw = Read-Host "Test account password" -AsSecureString
```

This signs in with them:

```powershell
$body = @{ email = $email; password = [Net.NetworkCredential]::new("", $pw).Password } | ConvertTo-Json
$r = Invoke-RestMethod -Method Post -Uri "https://<project-ref>.supabase.co/auth/v1/token?grant_type=password" -Headers @{ apikey = "<publishable key>" } -ContentType "application/json; charset=utf-8" -Body $body
$env:VEDIT_SMOKE_TOKEN = $r.access_token
```

and this forgets everything but the token:

```powershell
Remove-Variable email, pw, body, r
```

**(costs money: a few cents)** Then run the check:

```powershell
modal run cloud/smoke.py
```

It prints one `PASS` or `FAIL` line per check: the engine answers (`/health`, `/doctor`, `/usage`), a tiny image
uploads to R2 and back (and is deleted again), a three-second video with text and subtitles renders, and the Modal
behaviours the engine relies on hold (reloading the Volume with unsaved files and with an open file, changing the
warm-container setting from inside a function, and how a still-running step reports). It never prints the token or any
signed link, and removes everything it made (if it says the probe volume could not be removed, run
`modal volume delete vedit-smoke`). The token expires after an hour; clear it when done:

```powershell
Remove-Item Env:VEDIT_SMOKE_TOKEN
```

A `FAIL` names what to fix; most often a secret value from step 4. Send the output (it holds no secrets) with any
bug report.

## 7. Vercel: the website

1. In Vercel, **Add New > Project**, import this GitHub repository, and set **Root Directory** to `app`. The
   framework, build command (`npm run build:web`) and output folder come from `app/vercel.json`.
   Give the project the name you chose at the start of this guide.
2. Under **Settings > Environment Variables** add these four, for **Production only** (untick Preview and
   Development):

   | Name | Value |
   |---|---|
   | `VITE_ENGINE_URL` | your engine URL from step 5, `https://<workspace>--vedit-engine-api.modal.run` |
   | `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | the publishable key (`sb_publishable_...`); never the secret key: these end up in the browser |
   | `VITE_CONTACT_EMAIL` | where takedown and privacy requests go (shown on the Terms and Privacy pages); leave empty until a real address exists |

   Why not Preview: Vercel also builds a copy of the website for every other branch, at an address of its own. The
   engine, R2 and Supabase only know the real address, so such a copy could not sign anyone in or upload, and an
   unfinished branch should not reach real accounts. Without these variables a preview build stops with a message;
   that is expected.

   `VITE_ENGINE=cloud` is already set by `app/.env.web`.
3. Fill in the security policy (Vercel headers cannot read these variables, so they are written into the file). In
   `app/vercel.json`, in the `Content-Security-Policy` value, replace:
   - every `<engine-host>` with your engine's host name, `<workspace>--vedit-engine-api.modal.run` (no `https://`;
     it appears four times: `img-src`, `media-src`, and `connect-src` as both `https://` and `wss://`)
   - `<r2-account-id>` with your Cloudflare account id from step 2

   Commit and push that change. A Vercel build stops with a message while a placeholder is left or the host does not
   match `VITE_ENGINE_URL`, so a broken policy never goes live. Video plays from the engine; uploads go to R2;
   downloads are links to R2 that the browser follows, so R2 needs no `media-src` entry.
4. Deploy. A changed variable also needs a new deploy before the website uses it.
5. Compare the address Vercel gave you with the one you used so far. If it is different, or you add your own domain in
   Vercel, change it in: R2 CORS (step 2.4), Supabase URL Configuration (step 3.5) and `VEDIT_ORIGINS` (step 4, then
   deploy the engine again).

## 8. Try the website before you tell anyone

The check in step 6 talks to the engine directly. Only a browser on the real address shows whether sign-in, uploads
and the website's security policy work together. Open `https://<your-vercel-domain>` in a private window, press F12 and
keep the **Console** tab open: a line that says "Refused to" or "blocked by CORS" names a wrong address in step 7.3 or
step 2.4.

1. **Sign up** with an email address that is not in your Supabase team. The email arrives, and its link opens the
   website signed in. (No email: step 3.6. Wrong page: step 3.5.)
2. **Sign out**, choose the forgotten-password link, and set a new password through the email.
3. Sign in once with **Google** and once with **Facebook**.
4. **Upload** a short video. (It fails at once: R2 CORS, step 2.4.)
5. **Analyse** it and **play** a clip, dragging the time bar back and forth.
6. **Export** two clips and **download** them. Play one: the subtitles and any text must be there.
7. Open the page once on a phone.

Announce the website only when all seven work. Do this again after a change to `app/vercel.json` or to an address.

## 9. GPU choice: T4 or L4 (costs money)

The engine uses an L4 GPU (`GPU = "L4"` near the top of `cloud/modal_app.py`). A T4 is cheaper per second but slower;
check which costs less per video on your own footage:

1. On the website, with your test account, import a 10-minute video and run the analysis.
2. In the Modal dashboard, open the app `vedit-engine`, the function `step_gpu`, and note how many seconds the run
   took. Cost = seconds x the GPU's price per second on modal.com/pricing.
3. Change the line to `GPU = "T4"`, deploy again (step 5.2), and repeat with the same video.
4. Keep the cheaper one (or the faster one if the difference is small), deploy, and write the numbers here:

   | GPU | Seconds for 10 min of video | Cost |
   |---|---|---|
   | L4 | | |
   | T4 | | |

## Everyday controls

- **Stop new jobs at once:** set `VEDIT_PAUSED` to `1` in the `vedit-cloud` secret and deploy again; remove it and
  deploy to reopen. In an emergency do not wait for running jobs.
- **Update the engine or change a setting:** wait until no jobs run, deploy (step 5.2), then run the check (step 6).
- **Cap the month's cost:** `VEDIT_GLOBAL_LIMIT_SECONDS` in the secret (step 4), and the Modal budget (step 1) as the
  hard limit.
- **Give one person more minutes:** in the Supabase SQL editor (seconds per month):

  ```sql
  insert into public.limits (user_id, seconds_limit) values ('<user id>', 7200)
  on conflict (user_id) do update set seconds_limit = excluded.seconds_limit;
  ```

- **Logs:** the Modal dashboard shows the engine's logs: one line per request, with sign-in tokens shown as
  `REDACTED`.

## The desktop app and the website

The desktop app syncs projects with the website when it is built with `VITE_CLOUD_URL` set to the engine URL. See
"Sign-in and sync" under "Building the installer" in the main README.

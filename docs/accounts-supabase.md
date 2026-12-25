# Accounts with Supabase

Vedit Studio signs people in through Supabase Auth. The app only needs your project's address and its
**publishable key**. Both are meant to ship inside the app. Never put a secret (`sb_secret_…`) key in the app.

## 1. Create the project

1. Go to supabase.com, create a project (the free tier is enough to start), and wait for it to finish setting up.
2. Copy the **Project URL** from the project home page, and the **publishable** key (`sb_publishable_…`) from **Project Settings > API Keys**.
3. In `app/`, copy `.env.example` to `.env.local` and paste both values in. `.env.local` is git-ignored.

```
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your-key
```

Restart `npm run dev`. The sign-in screen now talks to your project. (`npm run dev:mock` keeps using the
demo accounts, whatever `.env.local` says.)

## 2. Allow the app's addresses

**Authentication > URL Configuration**

- **Site URL:** `http://localhost:5173`
- **Redirect URLs:** add `http://localhost:5173/` and `vedit://auth` (the installed app)

Google and Facebook, and the links in the confirmation and password reset emails, send people back to these
addresses. For an address that is not listed, Supabase uses the Site URL instead.

These are the settings for working on the app on your own computer. Once the same project serves the website, the
**Site URL** must be the website's address, with `http://localhost:5173/` kept under Redirect URLs: the reset email
asked for in the desktop app always opens the Site URL. See step 3 of the [website guide](../cloud/README.md).

## 3. Email sign in

**Authentication > Sign In / Providers > Email** is on by default.

- Keep **Confirm email** on. New accounts then get a confirmation link, and vedit shows "Check your inbox".
- Signing up and resetting a forgotten password both send an email. Supabase's built-in sender is meant for testing:
  it writes only to members of your Supabase team, a couple of emails an hour. Before launch, set up your own SMTP
  under **Authentication > Emails > SMTP Settings**, then check the hourly limit under **Authentication > Rate
  Limits**.
- Set the minimum password length to 8 to match the app.

## 4. Google

1. In Google Cloud Console, create an **OAuth client ID** of type **Web application**.
2. Under **Authorized redirect URIs**, add `https://your-project-ref.supabase.co/auth/v1/callback`.
3. In Supabase, open **Authentication > Sign In / Providers > Google**, turn it on, and paste the client ID and secret.
4. A new client is in **Testing**: only the accounts listed under **Google Auth Platform > Audience > Test users** can sign
   in. To let everyone in, fill in the home page, privacy policy and terms links under **Branding**, add the website's
   domain to **Authorized domains**, save, and choose **Publish app** under **Audience**. Vedit asks only for the name, email
   and picture, so no Google review is needed as long as you don't upload a logo.

## 5. Facebook

1. In Meta for Developers, create an app and add **Facebook Login**.
2. Under **Valid OAuth Redirect URIs**, add the same callback, `https://your-project-ref.supabase.co/auth/v1/callback`.
3. In Supabase, open **Authentication > Sign In / Providers > Facebook**, turn it on, and paste the App ID and App Secret.
4. In the Facebook Login use case, add the **email** permission. Then, in Supabase's Facebook panel, turn on
   **Allow users without an email**. Facebook accounts made with a phone number don't share an email, and Supabase
   refuses them otherwise ("Error getting user email from external provider"). Such an account stays separate from
   the same person's Google account, because there is no email to link the two.
5. Until the app is published, only people with a role in it can sign in; everyone else sees "App not active". Under
   **App settings > Basic**, add the privacy policy and terms links, the data deletion link, a 1024 x 1024 icon and a
   category, save, and then choose **Publish**.

The website has the three pages both ask for: `/privacy/`, `/terms/` and `/delete-data/`.

## 6. Lifetime plan

The header menu shows **Lifetime** when the account's `app_metadata.plan` is `"lifetime"`. Only the server can
set `app_metadata`, so people can't give it to themselves. Until a payment hook does this, you can set it by
hand in the **SQL Editor**:

```sql
update auth.users
set raw_app_meta_data = raw_app_meta_data || '{"plan": "lifetime"}'
where email = 'buyer@example.com';
```

The person sees the new plan the next time their session refreshes (within an hour), or right away after
signing out and back in.

## Desktop app

- The installed app is allowed to reach `https://*.supabase.co` (see `connect-src` in `src-tauri/tauri.conf.json`).
- Email sign in works in the desktop window.
- Google refuses sign in from embedded windows, so Google and Facebook open in the person's own browser and come back
  to the app through a `vedit://auth` link. That address must be in the **Redirect URLs** list; without it the browser
  ends up on the Site URL and the app keeps waiting.

## When a sign in doesn't work

- **"Can't reach the account service"**: open the project in the Supabase dashboard. Supabase pauses a free project
  after about a week without use, and then its address stops working for everyone: email, Google and Facebook. Choose
  **Resume project** and wait a few minutes. The Pro plan never pauses.
- **"That sign in isn't available yet"**: Google or Facebook is switched off under **Authentication > Sign In /
  Providers**. The app asks the project before it opens the provider's page.
- **Google says `redirect_uri_mismatch`, or Facebook says the URL is blocked**: the callback address in step 4 or 5 is
  missing or misspelled there.

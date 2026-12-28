# Register EasyTransfer with Google and Dropbox

One person does this once for the whole team. Google and Dropbox sometimes rename buttons, so a label may differ slightly.

Never put the resulting codes in a commit, an issue, or a chat. They belong only in `.env.local`, which Git ignores.

## Google

1. Open <https://console.cloud.google.com/> and create a project named EasyTransfer.
2. Under **APIs & Services > Library**, find **Google Drive API** and enable it.
3. Open **Google Auth Platform** and choose **Get started**. Enter the app name and your contact email, and choose **External** as the audience.
4. Under **Data Access**, add these scopes:
   - `https://www.googleapis.com/auth/drive.readonly`, used by the first release
   - `https://www.googleapis.com/auth/drive`, used later for copying into Google Drive
5. Under **Audience**, choose **Publish app** so the status is **In production**. In **Testing**, sign-ins expire after 7 days. You don't need to submit the app for verification.
6. Under **Clients**, create a client of type **Desktop app**. Keep the client ID and client secret.

Unverified apps show a warning at sign-in and are limited to 100 new users for the life of the project.

## Dropbox

1. Open <https://www.dropbox.com/developers/apps/create>.
2. Choose **Scoped access**, then **Full Dropbox**. Team folders need Full Dropbox. App names must be unique across Dropbox.
3. On the **Permissions** tab, tick `account_info.read`, `files.metadata.write`, `files.content.write`, `files.content.read`, and `sharing.write`, then submit. EasyTransfer only reads in this release, but its copying engine asks for these when signing in.
4. On the **Settings** tab, add the redirect address `http://localhost:53682/`.
5. Keep the App key and App secret.

## HiDrive

No registration is needed to run the first check.

## Save the codes

Copy `.env.example` to `.env.local` in the project folder and fill in the four values.

## Prepare the test accounts

In both Google Drive and HiDrive, create a folder named exactly `EasyTransfer Test` at the top level.

- **HiDrive:** put any small file in it.
- **Dropbox:** make sure at least one top-level team folder directly contains a file under 50 MB.
- **Google Drive:** put these in it:
  - a Google Doc named `Small Doc`, plus one Sheet, one Slides file, one Drawing, and one Form
  - two files both named `Twin.txt` with different contents
  - two folders both named `Twin folder`, each holding a different file
  - optional: a Google Doc named `Large Doc` with enough images to go well over 10 MB

For the native copy check, share `Small Doc` with a second, throwaway Google account.

## Run the checks

Your browser opens the first time each service is used. Sign in to the account you prepared.

```
node scripts/risk/hidrive.mjs
node scripts/risk/dropbox-team.mjs
node scripts/risk/drive-export.mjs
node scripts/risk/drive-duplicates.mjs
node scripts/risk/drive-native-copy.mjs
```

The last check signs in twice: first the source account, then the throwaway account. It creates one small file in the throwaway account. Nothing else is changed.

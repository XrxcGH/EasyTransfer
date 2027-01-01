# Changelog

What changed in each version of OverEasy.

## 1.1.0

- **Updates**: on Windows, OverEasy now downloads new versions by itself and installs them when you close it with no copy running or paused. On a Mac, or if it is installed for all users on Windows, it tells you and opens the download. You can turn this off or check now in Settings.
- **Coming from 1.0.0**: download and run the installer one last time. Your accounts and past copies stay.

## 1.0.0

- **Name**: test builds had other names. If you have one, uninstall it first, then connect your accounts again.
- **Copying**: copy files and folders from Google Drive, Dropbox, and IONOS HiDrive to your computer, with the same folder structure.
- **Google files**: Docs, Sheets, and Slides are saved as Office files, PDFs, or both.
- **Copy again**: a repeat copy adds only what changed. An edited file gets a numbered copy, and nothing is overwritten.
- **Scan sizes**: before copying, see folder sizes, the largest files, types of files, possible duplicates, and a map of what takes the space. Export the scan as a CSV file.
- **Leave out**: skip files by name or type. They are listed as left out in the review and the report.
- **Accounts**: signing in again with a different account is refused, and removing an account warns about its paused copies.
- **Settings**: see your accounts and change them.
- **Pause and resume**: a copy carries on after a lost connection, a restart, or a full disk.
- **Retry failed**: the report updates as soon as a retry finishes.
- **Report**: every item is copied or listed with a reason, and you can export the list as a CSV file.
- **Progress**: see how much is copied and how much is left. A file that can't be copied no longer keeps the bar from reaching the end.
- **Appearance**: choose Dark or Light mode. Windows contrast themes work too.
- **About**: read the license, the third-party notices, and what happens to your information, all inside the app.

### Good to know

- Google shows a warning at sign-in, because it hasn't reviewed the app yet. Until it does, only the first 100 people can connect Google Drive.
- Dropbox hasn't reviewed the app yet either. Until it does, up to 500 people can connect Dropbox.
- HiDrive and the Mac app pass their automated tests, but haven't been tried with a real account or by hand on a real Mac yet.
- Windows and macOS also warn when you first open the app, because it isn't signed with a paid certificate. The [install guide](https://github.com/XrxcGH/OverEasy/blob/main/docs/guides/install.md) shows what to choose.
- Files are copied to your computer or an external drive. Copying from one service to another isn't available yet.
- If you pause a copy, a file that was only partly copied starts again.

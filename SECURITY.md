# Security

## Reporting a problem

Please report security problems privately, not in a public issue. Use GitHub's private vulnerability reporting on this repository: open the **Security** tab and choose **Report a vulnerability**. We aim to reply within 7 days.

## What OverEasy is built to protect

- **Your sign-ins.** You sign in on the service's own page, so OverEasy never sees a password. The access it gets back is kept in an encrypted file, and the key to that file is kept by Windows or by the Mac's Keychain. Another program that runs as you can still ask for that key.
- **Your files at the source.** Google Drive and HiDrive access is read only. Dropbox's sign-in also allows editing, because the copying engine always asks for it, but OverEasy never uses it.
- **Your files at the destination.** A copy arrives under a temporary name, is checked, and then gets its real name. A different file that is already there is never replaced.
- **The copying engine.** rclone runs as a separate program that answers only on this computer, on a random port, with a new random name and password at each start. Its download is checked against a pinned checksum.
- **The window.** It shows only the app's own page, loads nothing from the internet, and can ask the app only for a fixed list of actions.

OverEasy has no server and no tracking. Files pass only between the service and your computer.

## Updates

Installed apps get new versions from this repository's GitHub releases. Updates are not signed by a publisher. On Windows, a download is checked against a hash that comes from the same release, so the check catches a damaged download, not a release that someone else replaced. The protection against that is the security of the GitHub account and of the connection to GitHub.

## Supported versions

Only the latest release gets fixes.

# Security

## Reporting a problem

Please report security problems privately, not in a public issue. Use GitHub's private vulnerability reporting on this repository: open the **Security** tab and choose **Report a vulnerability**. We aim to reply within 7 days.

## What EasyTransfer is built to protect

- **Your sign-ins.** You sign in on the service's own page, so EasyTransfer never sees a password. The access it gets back is kept in an encrypted file, and the key to that file is kept by Windows or by the Mac's Keychain. Another program that runs as you can still ask for that key.
- **Your files at the source.** Google Drive and HiDrive access is read only. Dropbox's sign-in also allows editing, because the copying engine always asks for it, but EasyTransfer never uses it.
- **Your files at the destination.** A copy arrives under a temporary name, is checked, and then gets its real name. A different file that is already there is never replaced.
- **The copying engine.** rclone runs as a separate program that answers only on this computer, on a random port, with a new random name and password at each start. Its download is checked against a pinned checksum.
- **The window.** It shows only the app's own page, loads nothing from the internet, and can ask the app only for a fixed list of actions.

EasyTransfer has no server and no tracking. Files pass only between the service and your computer.

## Supported versions

Only the latest release gets fixes.

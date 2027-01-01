# Install OverEasy

Get the installer only from this repository's Releases page. It includes everything the app needs.

## Windows

1. Open `OverEasy-X.Y.Z-setup.exe`.
2. Windows may show **Windows protected your PC**, because the app isn't signed with a paid certificate. Choose **More info**, then **Run anyway**.
3. Follow the steps, then open **OverEasy** from the Start menu.

## Mac

You need macOS 13 or later. The same file works on Apple silicon and Intel Macs.

1. Open `OverEasy-X.Y.Z-mac.dmg` and drag **OverEasy** to **Applications**.
2. Open it. macOS says it can't check the app, because it isn't signed with a paid certificate. Choose **Done**.
3. Open **System Settings > Privacy & Security**, scroll down, and choose **Open Anyway**.
4. macOS may ask to use your Keychain. Choose **Always Allow**. OverEasy keeps the key to your saved sign-ins there. It can ask again after an update.

Next: [connect an account](sign-in.md).

## Updates

From version 1.1.0, OverEasy checks this repository's releases for a newer version shortly after it opens, and every four hours while it stays open. If you have version 1.0.0, you need to run the installer one last time.

- **Windows**: the new version downloads by itself and installs when you close OverEasy. While any copy is running or paused, closing does not install it: finish or cancel your paused copies to let the update in.
  - The install goes on for a moment after the window closes. If you open OverEasy again during it, the installer can close it, even in the middle of a copy. Wait a minute first. A copy cut off that way shows as paused when you next open OverEasy, and you can resume it. A file that was only partly copied starts again.
- **Windows, installed for all users**: OverEasy tells you, and opens the download, because installing it needs an administrator. Close OverEasy for everyone signed in to the computer, then run the installer.
- **Mac**: OverEasy tells you, and opens the download. Install it as above, replacing the app in **Applications**. macOS asks you to allow it again.

In **Settings**, you can turn automatic updates off or check now.

## Remove it

On Windows, use **Settings > Apps > Installed apps**. On a Mac, move the app to the Trash. Your copied files stay. Saved sign-ins and past copies stay in the `OverEasy` folder in `%APPDATA%` on Windows or `~/Library/Application Support` on a Mac until you delete it.

# Privacy

OverEasy has no server and no tracking. Files go straight from your online drive to your computer.

## What OverEasy uses

When you connect Google Drive, Dropbox, or IONOS HiDrive, OverEasy reads:

- the names, sizes, dates, and folders of your files, to show them and plan a copy
- the contents of the files you choose, to copy them to your computer
- an account number, and for HiDrive also your user name, to check that you sign in again with the same account

It uses this only to copy the files you choose. Nothing is sent to the maker of OverEasy, sold, or shared with anyone else.

Google Drive and HiDrive access is read only. Dropbox's sign-in also allows editing, but OverEasy never uses it.

## Checking for updates

From version 1.1.0, OverEasy asks GitHub, where its releases are, whether there is a newer version. This happens shortly after it opens, every four hours while it stays open, and when you choose **Check for updates**. On Windows, unless it is installed for all users, it also downloads the new version from GitHub.

Like any download, this shows GitHub your internet address and the time. The request names the update tool (`electron-builder`), not you. No files, file names, account details, or ID for you or your computer are sent. [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) covers what GitHub keeps.

To stop the automatic checks, turn off automatic updates in **Settings**.

## What stays on your computer

- **Your sign-ins** are kept in an encrypted file. You sign in on the service's own page, so OverEasy never sees your password. Another program running under your computer account could still ask for the key to that file.
- **Your account number**, and for HiDrive your user name, are saved with the account's name.
- **Your past copies**, including file names, are saved so you can see and repeat them.
- **The files you copied** are saved in the folder you choose.

## Remove your information

- To remove a saved sign-in, open **Accounts** in OverEasy and remove the account.
- To end Google's permission, open [your Google Account's connections](https://myaccount.google.com/connections), choose OverEasy, and delete the connection.
- To delete everything else OverEasy saved, see [Remove it](install.md#remove-it).

## Questions

Ask in [the repository's issues](https://github.com/XrxcGH/OverEasy/issues). They are public, so leave out private details.

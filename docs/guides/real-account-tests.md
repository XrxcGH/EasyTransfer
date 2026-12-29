# Real-account tests

Automated tests use folders on the computer, never real accounts. These checks use a test account for each service. Connecting and copying passed on Windows with Google Drive and Dropbox. Pausing, canceling, and quitting during a copy passed there with Google Drive. The rest have not been run yet.

## Before you start

- Set up the [app registrations](app-registration.md) and the test folder that guide describes.
- Note the number of files, and the size and date of a few of them, so you can check that the source stays the same.

## For each service

| Check | Expected | Google Drive | Dropbox | HiDrive |
|---|---|---|---|---|
| Connect the account | It appears under **Accounts** as connected | Passed, 2026-12-29 | Passed, 2026-12-29 | Not run |
| Copy the test folder | Every item is copied or listed with a reason | Passed, 2026-12-29 | Passed, 2026-12-29 | Not run |
| Choose **Pause**, then **Resume** | The copy carries on and finishes | Passed, 2026-12-29 | Not run | Not run |
| Choose **Cancel copy** | The copy stops, and finished files stay | Passed, 2026-12-29 | Not run | Not run |
| Quit the app during a copy, then open it again | **Resume** finishes the copy | Passed, 2026-12-29 | Not run | Not run |
| Copy 10 GB, and turn the network off for a minute | It pauses, then carries on by itself | Not run | Not run | Not run |
| End the app from Task Manager or Activity Monitor during a copy | **Resume** finishes it without copying finished files again | Not run | Not run | Not run |
| Edit two files at the source, then choose **Copy again** | Only two numbered copies are added | Not run | Not run | Not run |
| Look at the source | Nothing has changed | Not run | Not run | Not run |
| Sign in again after 8 days | The account still works, or asks you to sign in again | Not run | Not run | Not run |
| Sign in again with the same account, then with a different one | The first is accepted, the second is refused and changes nothing | Not run | Not run | Not run |

## One large copy

Copy at least 100 GB from one service and write down the app's memory use every minute. The last hour should use at most 20% more than the first hour.

Result: not run.

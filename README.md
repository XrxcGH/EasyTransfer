# EasyTransfer

EasyTransfer, a Groundwork Robotics project.

A Windows and Mac app that copies files and folders out of Google Drive, Dropbox, and IONOS HiDrive. Folder structure stays the same, and Google Docs, Sheets, and Slides are saved as Office files and PDFs.

## Get the app

Download it for Windows or Mac from [Releases](https://github.com/XrxcGH/EasyTransfer/releases/latest), then open it and sign in to your account. There is nothing else to set up. The [install guide](docs/guides/install.md) explains the warnings you may see.

## Principles

- Nothing at the source is changed, renamed, or deleted.
- Nothing at the destination is overwritten.
- Every item is either copied or listed with a reason.
- No tracking. Files pass only between the service and your computer.

## Guides

- [Install EasyTransfer](docs/guides/install.md)
- [Connect an account](docs/guides/sign-in.md)
- [Changelog](docs/changelog.md)

## Develop

You need Node.js 24.

```sh
npm install
npm run rclone
npm run dev
```

| Command | What it does |
|---|---|
| `npm test` | Unit, screen, and writing tests |
| `npm run e2e` | Whole-app tests |
| `npm run typecheck` | Type checks |
| `npm run lint` | Lint |
| `npm run dist` | Builds the installer for this system |

If you build the app yourself, connecting to Google Drive or Dropbox needs your own app registration: see [App registrations](docs/guides/app-registration.md). The [design](docs/superpowers/specs/2026-12-27-easytransfer-design.md) and [plan](docs/superpowers/plans/2026-12-27-easytransfer-first-release.md) explain how it is built.

Copying is done by [rclone](https://rclone.org), a separate MIT-licensed project.

Brand: Groundwork-Brand main @ a2b0c71

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Contributions are welcome under the [DCO](CONTRIBUTING.md#sign-your-work-dco).

Maintained by Eric Dean.

<p align="center"><a href="https://groundworkrobotics.org"><img src="docs/assets/groundwork-mark.svg" width="28" height="28" alt="Groundwork Robotics"></a><br><sub>A GROUNDWORK ROBOTICS PROJECT</sub></p>

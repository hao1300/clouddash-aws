# CloudDash for AWS

CloudDash for AWS is a local-first AWS management dashboard built with Tauri, SvelteKit, TypeScript, and Rust. It is designed for developers and operators who want a fast native interface for day-to-day AWS work without moving their cloud credentials, profiles, or operational data into a hosted team service.

This repository contains the CloudDash app source code, including the desktop shell, frontend UI, Tauri commands, AWS service integrations, and release automation. Find official downloads on the [CloudDash website](https://clouddash.dev/download). The macOS app is distributed through the [Mac App Store](https://apps.apple.com/us/app/clouddash-for-aws/id6837349494?mt=12&platform=mac).

Official Website: [clouddash.dev](https://clouddash.dev/)

DISCLAIMER: CloudDash is not affiliated with Amazon Web Services.

## Screenshots

![CloudDash S3 preview](static/screenshots/s3-preview.png)

![CloudDash CloudWatch Logs Insights](static/screenshots/logs-insights.png)

![CloudDash EC2 metrics](static/screenshots/ec2-metrics.png)

## Project Goals

- Keep AWS profiles and user data local.
- Provide native builds for Windows, Linux, macOS, Android, iPhone, and iPad.
- Make the source available so users can inspect, build, and contribute to the app.

## Releasing CloudDash

Bump the version in [the Tauri configuration](src-tauri/tauri.conf.json), then run [**Actions → Release**](.github/workflows/release.yml) on `main`. A stable release attaches the Android APK and AAB to the GitHub Release, submits the Windows MSIX to the Microsoft Store, and submits the iPhone/iPad and macOS builds to Apple. GitHub drafts, prereleases, and runs from other branches skip store submissions. Use **Apple release notes** to supply the English What’s New text for both Apple stores.

Apple and Microsoft publish after their respective reviews. Each store has its own job result in the Release run. If an Apple submission fails after upload, fix the reported issue and rerun that submission job. It reuses the signed artifact while it’s available and checks whether App Store Connect already received its build. If Apple rejects the binary, rerun the platform’s build job to create a new signed artifact and retry submission.

### App Store Connect setup

CloudDash uses one [App Store Connect record](https://appstoreconnect.apple.com/apps/6837349494/distribution) with separate iOS and macOS versions. Prepare the required listing metadata, screenshots, and private App Review access before the first submission for each platform. If App Store Connect already has a first-version draft, set its version number to match the Tauri configuration. For updates, Release creates the matching version when needed and selects the build from that run. App Store Connect can require additional information such as export compliance before it accepts a submission.

Use an App Store Connect team API key with the **App Manager** role. Configure the issuer UUID, key ID, and private key in the `ios-app-store` and `mac-app-store` GitHub environments using the corresponding `IOS_APP_STORE_API_*` and `MAC_APP_STORE_API_*` secrets. Upload-only Developer keys need to be replaced with keys that can submit builds for review.

The `ios-app-store` environment also needs the following signing secrets.

| Secret | Value |
| --- | --- |
| `IOS_APP_STORE_CERTIFICATE` | Base64-encoded Apple Distribution `.p12` export. |
| `IOS_APP_STORE_CERTIFICATE_PASSWORD` | Password for the `.p12` export. |
| `IOS_APP_STORE_PROVISIONING_PROFILE` | Base64-encoded iOS App Store provisioning profile for `dev.clouddash.aws`. |

The `mac-app-store` environment needs the following signing secrets.

| Secret | Value |
| --- | --- |
| `MAC_APP_STORE_APP_CERTIFICATE` | Base64-encoded `.p12` export of the Apple Distribution or Mac App Distribution certificate and its private key. |
| `MAC_APP_STORE_APP_CERTIFICATE_PASSWORD` | Password for that `.p12` export. |
| `MAC_APP_STORE_INSTALLER_CERTIFICATE` | Base64-encoded `.p12` export of the Mac Installer Distribution certificate and its private key. |
| `MAC_APP_STORE_INSTALLER_CERTIFICATE_PASSWORD` | Password for that `.p12` export. |
| `MAC_APP_STORE_PROVISIONING_PROFILE` | Base64-encoded Mac App Store provisioning profile for `dev.clouddash.aws` from the signing team. |

See the [Apple listing metadata](store/apple/listing.json) and [App Review submission requirements](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-app).

## Sponsorship

CloudDash development is sponsored by [ChatbotsPlace](https://chatbotsplace.com/), an all-in-one AI workspace.

If CloudDash is useful to you or your company, please consider sponsoring the project. Sponsorship helps pay for code signing, release infrastructure, CI builds, test devices, security maintenance, and the time required to keep CloudDash improving.

You can support the project by using the GitHub Sponsors button available on this repository, sharing feedback, reporting issues, and contributing patches.

## License

CloudDash is source-available under the Functional Source License, Version 1.1, ALv2 Future License (`FSL-1.1-ALv2`).

Each version becomes available under Apache License 2.0 on the second anniversary of the date that version was made available. See [LICENSE.md](LICENSE.md) and [NOTICE.md](NOTICE.md).

CloudDash trademarks, logos, signing keys, official builds, update endpoints, and distribution infrastructure are not granted under the software license.

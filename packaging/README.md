# Nawa packaging

<!-- Modified for Nawa: replaces wrappers for upstream GenOffice binaries with native build guidance. -->

Build Nawa from this checkout using the platform configuration in [electron-builder.cjs](../apps/shell/electron-builder.cjs).

| Platform    | Command                     | Output                          |
| ----------- | --------------------------- | ------------------------------- |
| Windows x64 | `.\Build-NawaInstaller.ps1` | NSIS installer and unpacked app |
| macOS       | `npm run dist:mac`          | DMG and ZIP                     |
| Linux x64   | `npm run dist:linux`        | AppImage, deb and rpm           |

Build on the target platform with Node.js 22.12+, npm 10+, Rust and its native build prerequisites. Windows additionally needs the MSVC toolchain, Microsoft C++ Build Tools and Windows SDK; macOS needs the Xcode command-line tools. See [CONTRIBUTING.md](../CONTRIBUTING.md) for setup.

The Windows build script installs locked npm dependencies, builds all editors and the CLI, and verifies the expected installer resources. Packaged Windows builds require [offline PC approval](../docs/approved-pcs.md). See [runtime setup](../docs/runtime-setup.md) for the model and dependency installation offered by the app.

The root distribution commands regenerate third-party notices. Signing, notarization and update publishing depend on the distributor's credentials and release configuration. A Linux distributor can set `NAWA_LINUX_MAINTAINER` to its verified maintainer identity.

## Release policy files

- `renderer-budgets.json` defines renderer size limits used by validation.
- `security-advisories.json` records reviewed dependency mitigations and their evidence. Preserve the referenced reports and tests when reorganizing documentation.

Native Nawa packages are published separately from upstream GenOffice releases.

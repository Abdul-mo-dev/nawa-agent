# Nawa packaging

<!-- Modified for Nawa: replaces inherited binary wrappers with native build guidance. -->

Build Nawa from this checkout using the platform configuration in [electron-builder.cjs](../apps/shell/electron-builder.cjs).

| Platform    | Command                     | Output                          |
| ----------- | --------------------------- | ------------------------------- |
| Windows x64 | `.\Build-NawaInstaller.ps1` | NSIS installer and unpacked app |
| macOS       | `npm run dist:mac`          | DMG and ZIP                     |
| Linux x64   | `npm run dist:linux`        | AppImage, deb and rpm           |

Build on the target platform with Node.js 22.12+, npm 10+, Rust and its native build prerequisites. Windows additionally needs the MSVC toolchain, Microsoft C++ Build Tools and Windows SDK; macOS needs the Xcode command-line tools. See [CONTRIBUTING.md](../CONTRIBUTING.md) for setup.

The Windows build script installs locked npm dependencies, builds all editors and the CLI, and verifies the expected installer resources. Packaged Windows builds require [offline PC approval](../docs/approved-pcs.md). See [runtime setup](../docs/runtime-setup.md) for the model and dependency installation offered by the app.

The root distribution commands regenerate third-party notices. Signing, notarization and update publishing depend on the distributor's credentials and release configuration. A Linux distributor can set `NAWA_LINUX_MAINTAINER` to its verified maintainer identity.

## Windows signing

Run the Windows build under the account that can use the signing key. Install the code-signing certificate in that account's **Current User → Personal** certificate store with its private key available, either directly or through the distributor's key provider. For a self-signed test certificate, trust it on the dedicated signing and validation machines so Authenticode verification can succeed.

| Environment variable            | Value                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `NAWA_WIN_SIGN_MODE`            | `test` for test signing or `production` for timestamped release signing. Leave unset for the ordinary local build. |
| `NAWA_WIN_SIGN_CERT_THUMBPRINT` | The certificate's 40-digit thumbprint in hexadecimal.                                                              |
| `NAWA_WIN_SIGNTOOL_PATH`        | Optional absolute path to Windows SDK `signtool.exe`. Otherwise the build uses `signtool.exe` from `PATH`.         |
| `NAWA_WIN_SIGN_TIMESTAMP_URL`   | The signing provider's HTTPS RFC 3161 endpoint. Required in production and optional for tests.                     |

The build signs and verifies the application, installer, uninstaller, and bundled native executable helpers. It signs the licensing helper before recording its integrity hash and signs the packaged XLSX and OCR helpers after copying them. Signing or verification failures stop the build. [Microsoft SignTool documentation](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)

## Release policy files

- `renderer-budgets.json` defines renderer size limits used by validation.
- `security-advisories.json` records reviewed dependency mitigations and their evidence. Preserve the referenced reports and tests when reorganizing documentation.

Native Nawa packages are published separately from the upstream project's releases.

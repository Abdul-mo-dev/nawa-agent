# Installing Nawa

<!-- Modified for Nawa: installation and distribution guidance. -->

Get packages from the [Nawa releases page](https://github.com/Abdul-mo-dev/nawa-agent/releases), or build this repository. Upstream Nawa releases install a separate product. Available packages depend on the release distributor.

## Choose a package

| Platform      | Nawa package                                                           |
| ------------- | ---------------------------------------------------------------------- |
| Windows x64   | `Nawa-Setup-<version>.exe`                                             |
| Windows ARM64 | `Nawa-Setup-<version>-arm64.exe`, when provided                        |
| macOS         | A `.dmg` matching the machine's CPU architecture                       |
| Linux x64     | `nawa_<version>_amd64.deb`, `nawa-<version>.x86_64.rpm` or an AppImage |

## Windows

Run the Nawa installer. Packaged Windows builds require a signed offline PC approval. Export a device request, obtain approval from the administrator distributing your build, then import the returned license. Updates reuse a valid approval for that PC.

See the [offline approval instructions](https://github.com/Abdul-mo-dev/nawa-agent/blob/main/docs/approved-pcs.md). After installation, Nawa can offer model and runtime setup; these optional components download separately.

## macOS and Linux

On macOS, open the disk image and copy Nawa into Applications. On Linux, install the Nawa deb or rpm with your distribution's package manager, or run its AppImage. Follow the signing and runtime instructions supplied with the chosen build.

## Build from source

Source builds require Node.js 22.12+, npm 10+, Rust and the platform's native build tools. Windows uses the Rust MSVC toolchain, Microsoft C++ Build Tools and Windows SDK. See the [Nawa development guide](https://github.com/Abdul-mo-dev/nawa-agent#development).

```sh
npm ci
npm run build:all
```

On Windows, use `Build-NawaInstaller.ps1` to create the installer. Native macOS and Linux packages use `npm run dist:mac` and `npm run dist:linux` on a suitable build host.

## Version and command line

**Settings → About** shows the installed version and update channel. Update availability depends on the distributor's configured feed.

The bundled `nawa` CLI uses Nawa's document engines. See **Command line and agents** for external assistant integration and command examples.

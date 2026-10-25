# Nawa branding and upgrades

The product, workspace packages, command line, integrations, application protocols and bundled font families use Nawa names. Copyright, license notices, upstream references and actual third-party service names retain their original identity.

## Developer interfaces

Use `@nawa/*` imports, the `nawa` command, the `nawa` agent skill and `NAWA_*` environment variables. New CLI bundles are named `nawa.cjs`. Build the CLI and all editors before launching a checkout after upgrading.

The runtime-neutral `@nawa/branding` package owns Nawa identities and the earlier values accepted by document compatibility readers. Application code uses Nawa-named helpers and APIs. MCP exposes `open_in_nawa` over both supported transports.

The packaged CLI includes the `nawa` launchers and `nawa.cjs` bundle. Configuration uses `NAWA_*` environment variables. Existing automation should point at the current Nawa installation. Obsolete installation aliases and executable fallbacks have been removed.

## Saved state

Nawa uses its own desktop profiles, `~/.nawa` for CLI audit and launcher state, and `NawaBrowser` for browser state. Explicitly configured directories remain authoritative. Existing Nawa profiles and files retain their current locations.

Native editors load directly on the `nawa-app` origin, where their preferences and conversation history persist. Fresh installations do not import profiles or browser storage from earlier product installations.

Bundled fonts have Nawa family and file names. Their glyph metrics and copyright/license records are preserved; document font aliases keep existing documents using earlier family names readable. The `DOCUMENT_COMPATIBILITY` export of the [shared branding module](../packages/branding/src/index.mjs) defines the older document identities still accepted by readers, including cover-page bookmarks, PDF form metadata, HTML briefs, media placeholders and asset manifests. New redaction extensions use the Nawa namespace and prefix; existing redaction markers remain readable and retain their protection when edited and saved. The extension identifier remains stable.

## Attribution and services

Keep the root `LICENSE`, `NOTICE`, Unicode notices and applicable dependency licenses with distributed builds. Packaging includes these files and the aggregated third-party notices. Hosted account, billing and cloud-project integrations have been removed. Chat and media tools use only the providers configured by the user; search also supports free sources.

# Nawa branding and upgrades

The product, workspace packages, command line, integrations, application protocols and bundled font families use Nawa names. Copyright, license notices, upstream references and actual third-party service names retain their original identity.

## Developer interfaces

Use `@nawa/*` imports, the `nawa` command, the `nawa` agent skill and `NAWA_*` environment variables. New CLI bundles are named `nawa.cjs`. Build the CLI and all editors before launching a checkout after upgrading.

The packaged CLI also includes `genoffice` launchers and `genoffice.cjs` as compatibility aliases. Configurations with absolute paths to a former installation need their paths updated; new configurations use Nawa names. Legacy `GENOFFICE_*` environment overrides remain accepted when the corresponding `NAWA_*` value is absent.

## Saved state

Existing Nawa desktop profiles remain in place. An older `AI Office` or `GenOffice` profile is copied into a new Nawa profile only when that destination is empty. CLI audit and launcher state move from `~/.genoffice` to `~/.nawa`; browser defaults move from `GenOfficeBrowser` to `NawaBrowser`. Explicitly configured directories remain authoritative. Original directories are preserved, and an existing Nawa profile wins over older data.

Native editor preferences are copied from their previous Chromium storage origin before loading the new `nawa-app` origin. Legacy preference keys receive Nawa aliases without replacing current choices. A completion marker prevents importing deleted conversations or credentials again on later launches.

Bundled fonts have Nawa family and file names. Their glyph metrics and copyright/license records are preserved; legacy CSS aliases keep existing documents using the earlier family names readable. Readers also accept legacy cover-page bookmarks, PDF form metadata, HTML briefs and asset manifests. New saves use Nawa identifiers; immutable document namespaces remain unchanged.

## Attribution and services

Keep the root `LICENSE`, `NOTICE`, Unicode notices and applicable dependency licenses with distributed builds. Packaging includes these files and the aggregated third-party notices. Hosted account, billing and cloud-project integrations have been removed. Chat and media tools use only the providers configured by the user; search also supports free sources.

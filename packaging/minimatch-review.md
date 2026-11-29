# Dependency review for the Pi desktop runtime

Reviewed 29 November 2026 against the committed npm lockfile. Review again by 13 December 2026, or on a change to the affected advisory, package versions, dependency reachability or packaging configuration.

GitHub lists the affected range for GHSA-g3hv-75wg-m249 as `>=7.0.0 <11.0.1`. Version 11.0.1 contains the upstream fix. [GitHub advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)

| Locked version  | Consumers in this tree                         | Review                                                                                                                    |
| --------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 3.1.5 and 5.1.9 | Electron packaging and its file-list utilities | Development only. Outside the published affected range.                                                                   |
| 9.0.9           | @electron/universal                            | Affected. Used at build time for repository-controlled packaging patterns.                                                |
| 10.2.6          | ESLint, TypeScript ESLint and app-builder-lib  | Affected. Lint and package configuration provide patterns. These consumers have development-only entries in the lockfile. |
| 11.0.3          | @earendil-works/pi-coding-agent 1.7.0          | Ships in the desktop runtime and contains the upstream fix.                                                               |

The review used `npm ls minimatch --all`, every minimatch installation in `package-lock.json`, the Electron builder configuration and the ESLint configuration. Workspace files and the Pi command interface do not supply patterns to those development processes during normal desktop operation.

The dependency check verifies the full locked version set and the exact path and version of the reviewed runtime installation. During the registry audit it rejects an advisory that lists this runtime installation among affected nodes. Other advisories and critical findings require separate review. Run `npm run check:security` with npm registry access before packaging.

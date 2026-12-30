# Changelog

Historical entries are reconstructed from Git commits. Dates are the dates of
the version-bump commits, not necessarily publication dates. Versions 2.2.2
through 2.2.5 have Git tags; earlier versions are identified from
`package.json`.

## 3.0.1 - 2026-12-30

### Fixed

- Allow OpenLDAP fixture files under AppArmor in CI and report startup errors.

## 3.0.0 - 2026-12-30

### Changed

- Moved the source to TypeScript under `src/` and added CommonJS and ESM builds
  with declarations. Removed the `lderp/lib/...` import paths.
- Require Node.js 22.13+ or 24+. LDAP entry attributes are typed as
  `unknown`; boolean-looking strings remain strings.
- Treat lookup values as literals and validate filter attributes. Escape
  eDirectory DN values.
- Reject ambiguous eDirectory updates, preserve the existing parent when
  renaming, and avoid mutating update inputs or sending alias attributes.
- Honor `timeout: 0`, forward search options, and avoid creating an unused
  client when checking its status or closing it.
- Return `null` for AD `lastLogon: "0"`.
- Recognize timestamp attribute names case-insensitively and preserve malformed
  or out-of-range AD `lastLogon` values.
- Reject multiple matches in unique searches and snapshot update arrays and
  buffers before asynchronous lookup.
- Reject search references during unique lookups and empty attribute arrays in
  eDirectory updates.
- Reject differently cased conflicting `dn` attributes and no-op eDirectory
  updates. An exact `dn` attribute can overwrite the entry DN before detection;
  see the migration guide. Paged searches reject referrals.
- Retain only the first entry in first-match lookups while consuming the
  complete search to preserve error handling.
- Reject `timeLimit: 0` for compatibility.
- Match personal-name attributes case-insensitively and validate explicit paging
  sizes.
- Snapshot paged-search bases and attributes, reject invalid or duplicate
  update descriptions, and preserve unparseable generalized-time values.
- Replace `ldapjs-promise` with `ldapts` at runtime. Searches buffer full
  responses or pages, cancellation is local, and early termination does not
  release paging cookies. Missing paging controls may go undetected. Raw binary
  reads depend on exact returned attribute names and fail if bytes are unavailable.
- Restrict TypeScript URL arrays to one element and alias dereferencing to the
  supported `0` and `'never'` values.
- Reject unsupported update values before lookup and detect duplicate removal
  descriptions regardless of attribute-option order.

### Added

- Streaming searches with optional paging and `AbortSignal` cancellation.
- Opt-in binary attribute reads as copied `Buffer` values.
- Configurable Active Directory bind domain.
- Unique-match lookup, explicit eDirectory attribute removal, and a typed error
  for rename failures after attribute updates.
- Deletion by unique user lookup, selected-value deletion, and optional critical
  identity assertions for matched eDirectory writes.
- A typed `LderpReferralError` for incomplete unique lookups.
- Weekly npm and GitHub Actions dependency update checks.
- An API reference covering options, return values, and errors.
- ESLint, CI, package-consumer checks, loopback and OpenLDAP integration tests,
  and optional read-only tests against existing directories.
- Contribution, migration, and security guides and an MIT license.

See [MIGRATING.md](MIGRATING.md) for compatibility guidance.

## 2.2.5 - 2026-11-25

- Handle LDAP client error events and expose connection status.
- Raised the `ldapjs-promise` dependency minimum to 4.0.0.

## 2.2.4 - 2026-10-07

- Distinguish Active Directory file times from generalized timestamps and
  improve generalized-time parsing.

## 2.2.3 - 2026-10-07

- Bumped the version for the npm publishing workflow.

## 2.2.2 - 2026-10-07

- Added creation timestamp formatting and updated directory date handling.
- Added an npm publishing workflow and updated `ldapjs-promise`.

## 2.2.1 - 2026-08-21

- Split the LDAP, Active Directory, and eDirectory classes into separate
  modules and added a package entry point.

## 2.2.0 - 2026-08-14

- Added handling for plus signs in eDirectory CNs and validation for user
  creation.
- Updated LDAP and other dependencies.

## 2.1.1 - 2024-08-19

- Added user lookup by mail attribute.

## 2.1.0 - 2023-12-06

- Updated LDAP modification objects for the stricter client format.

## 2.0.2 - 2023-12-01

- Corrected the DN used when renaming an eDirectory user.

## 2.0.1 - 2023-11-29

- Updated LDAP entry formatting and date and boolean conversions.
- Fixed eDirectory create and delete calls and search scope handling.

## 2.0.0 - 2023-11-29

- Switched to `ldapjs-promise` and added Active Directory and eDirectory
  support.

## 1.1.1 - 2022-09-16

- Updated LDAP, Bluebird, Lodash, and Moment dependencies.

## 1.1.0 - 2017-03-17

- Added client destruction and improved bind error and connection cleanup
  handling.

## 1.0.1 - 2015-11-17

- Bumped the version for npm republication.

## 1.0.0 - 2015-11-17

- Updated LDAP, Bluebird, Lodash, and Moment dependencies.

## 0.1.0 - 2015-11-09

- Updated promise handling and dependencies.
- Returned the client from `bindAsUser()` and stopped unbinding during status
  checks.

## 0.0.3 - 2014-07-22

- Added options for the base DN, default attributes, and username attribute.

## 0.0.2 - 2014-07-22

- Renamed the base class and entry point to `Ldap`.

## 0.0.1 - 2014-07-22

- Initial LDAP client implementation.

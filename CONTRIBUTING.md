# Contributing

## Setup

Use Node.js 22.13 or later in the 22.x line, or 24 or later. Install the
locked dependencies:

```sh
npm ci
```

Source is in `src/`. Builds clear `dist/` and generate CommonJS, ESM, and
TypeScript declarations. Edit the source rather than generated files.

## Checks

Run the relevant checks before opening a pull request:

```sh
npm run lint
npm test
npm run test:package
```

`npm test` builds the project and runs unit, loopback LDAP, lint-rule, and
TypeScript consumer tests. `test:package` installs the packed tarball in a
temporary project, runs CommonJS and ESM searches against a loopback LDAP
server, and checks TypeScript entry points.

On Linux with `slapd`, `slapadd`, and `ldapsearch` installed, run
`bash test/openldap.sh` for the isolated OpenLDAP integration test. The script
creates a temporary database and exercises paging and modifications.
CI runs these checks and tests Node 22.13 and 24.

The optional `npm run test:directory` command performs read-only tests against
an existing OpenLDAP, Active Directory, or eDirectory server. See the
[README](README.md#real-directory-integration-tests) for its environment
variables. Use test accounts and directories, and never commit credentials or
real directory data.

## LDAP dependency review

The runtime client is [ldapts](https://github.com/ldapts/ldapts), replacing
the decommissioned ldapjs dependency chain. `ldapjs-promise` remains a
development dependency for the loopback LDAP server only. Changes to the
client integration must account for the documented buffering, cancellation,
paging, raw-byte, and DN-collision limitations. Exercise controls and writes
against both the loopback server and OpenLDAP when possible.

### Upstream follow-up

When updating ldapts, review its [releases](https://github.com/ldapts/ldapts/releases)
and [issue tracker](https://github.com/ldapts/ldapts/issues) for:

- A way to distinguish the entry DN from an attribute named `dn`. Preserve the
  matched-user write warning until an actual wire-level collision is detected
  safely.
- Search cancellation, paging-cookie release, and access to response controls.
  The page iterator was introduced in
  [ldapts/ldapts#156](https://github.com/ldapts/ldapts/pull/156), but does not
  currently provide these capabilities. Keep the documented limitations until
  loopback tests verify them.

No matching upstream issue for the DN collision or paging cleanup was identified
in the tracker during the 9.3.11 review; the links above are a starting point
for finding new reports rather than claims that those limitations are tracked
upstream.

## Pull requests

Describe the change and any compatibility impact. Include focused tests for
behavior changes, update relevant documentation, and keep CommonJS, ESM, and
TypeScript consumers in mind. Follow the existing ESLint configuration and
project conventions.

Report suspected vulnerabilities privately as described in
[SECURITY.md](SECURITY.md), not in a public issue or pull request.

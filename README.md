# lderp

A promise-based LDAP library for Node.js, with helpers for Active Directory and
eDirectory. It supports CommonJS, ESM, and TypeScript.

- Find users by username or email, or require a unique match.
- Iterate over searches with optional paging and cancellation.
- Create, update, and delete eDirectory users.
- Use the underlying LDAP client when you need lower-level operations.

**Requirements:** Node.js 22.13 or later in the 22.x line, or Node.js 24 or later.

## Install

```sh
npm install lderp
```

## Quick start

Set `LDAP_BIND_PASSWORD` in your environment and replace the example server
and directory settings:

```js
// example.mjs
import { LderpAd } from 'lderp';

const password = process.env.LDAP_BIND_PASSWORD;
if (!password) throw new Error('LDAP_BIND_PASSWORD is required');

const directory = new LderpAd('ldaps://ldap.example.com', {
    baseDn: 'dc=example,dc=com',
    domain: 'EXAMPLE',
    zombieUsername: 'service-account',
    zombiePassword: password,
});

try {
    await directory.bindAsZombie();
    const user = await directory.findUser('alice');
    console.log(user); // LDAP entry, or null
} finally {
    await directory.destroy();
}
```

For CommonJS:

```js
const { LderpAd, LderpEdir } = require('lderp');
```

Use LDAPS or another secured connection when sending credentials. Configure
certificate trust with `client.tlsOptions` or Node's `NODE_EXTRA_CA_CERTS`.
The AD bind domain defaults to `AD`; set `domain: ''` to use an unqualified
username.

## Finding users

Run these examples inside the quick start's `try` block, while `directory` is
bound:

```js
const user = await directory.findUser('alice');
const byEmail = await directory.findMail('alice@example.com');
const matches = await directory.find({ mail: 'alice@example.com' });
const unique = await directory.findUnique({ cn: 'Alice Smith' });
```

| Method | Result |
| --- | --- |
| `findUser(username)` | First username match, or `null`. |
| `findMail(email)` | First email match, or `null`. |
| `find(where)` | Array of matches; combines conditions with AND. |
| `findUnique(where)` | One match or `null`; throws `LderpAmbiguousMatchError` for multiple matches, or `LderpReferralError` for a search reference. |

These lookups treat values literally, including `*`, parentheses, and
backslashes. First-match lookups consume the complete search to propagate
errors.

### Entry values

Entries include `dn`; other attributes are typed as `unknown` in TypeScript
and must be narrowed before use. Boolean-looking values such as `"TRUE"`
remain strings. Selected timestamps become `Date` objects, and AD
`lastLogon: "0"` becomes `null`. Unparseable timestamps remain unchanged.

To read binary values, set `binaryAttributes: ['jpegPhoto']` when constructing
the directory. Matching is case-insensitive, and a name without options also
matches descriptions such as `jpegPhoto;binary`. Values are returned as copied
`Buffer`s. The underlying client selects raw bytes by exact returned attribute
name; if bytes are unavailable, the search fails. See the
[API reference](API.md#entries-and-searches) for selection details.

## Filters and paging

Use `search()` for a raw or structured LDAP filter. Raw filter strings must
contain only trusted input: the underlying parser does not reliably decode
escaped values. For untrusted values, use the literal lookups above or a
structured `ldapts` filter.

For large searches, request pages and iterate over the results:

```js
for await (const user of directory.searchStream('(objectClass=*)', {
    paged: { pageSize: 100 },
    signal: AbortSignal.timeout(30_000),
})) {
    console.log(user.dn);
}
```

Paging requires server support. The underlying `ldapts` client buffers each
page before yielding entries, or the entire response without paging. It waits
until a page is consumed before requesting the next one.

Stopping early does not release the server's paging cookie, and an unsupported
paging control may go undetected. Aborting rejects locally with the signal's
reason but does not abandon an in-flight request. Paged searches reject
referrals with `LderpReferralError`; ordinary unpaged searches ignore them.

Search options include `scope`, `attributes`, `sizeLimit`, and `timeLimit`.
See the [API reference](API.md#entries-and-searches) for defaults and limits.

## Managing eDirectory users

Use a test directory and account with appropriate permissions when trying
write operations. Your directory's schema may require additional attributes.

```js
// edir-example.mjs
import { LderpEdir } from 'lderp';

const password = process.env.LDAP_BIND_PASSWORD;
if (!password) throw new Error('LDAP_BIND_PASSWORD is required');

const directory = new LderpEdir('ldaps://ldap.example.com', {
    baseDn: 'ou=people,dc=example,dc=com',
    zombieUsername: 'service-account',
    zombiePassword: password,
});

try {
    await directory.bindAsZombie();
    await directory.createUser({ cn: 'alice', sn: 'Smith', givenName: 'Alice' });
    await directory.modifyUser('alice', { mail: 'alice@example.com' });
} finally {
    await directory.destroy();
}
```

Set `zombieDn` if the service account is not under `baseDn`. Inside the
`try` block, you can also remove values or delete users:

```js
// Remove selected values, or remove the entire attribute.
await directory.removeUserAttributeValues('alice', 'mail', ['alice@example.com']);
// await directory.removeUserAttributes('alice', ['mail']);

// Choose one deletion method:
await directory.deleteMatchedUser('alice'); // Unique match, including nested OUs
// await directory.deleteUser('alice');     // DN constructed directly under baseDn
```

**DN safety:** An LDAP attribute named exactly `dn` can overwrite the entry's
actual DN before lderp sees it. Matched-user writes could then target that
value; do not use them if such an attribute can be returned. Other casings of
`dn` are rejected.

Matched-user writes reject ambiguous matches and search references, but the
lookup and write are separate requests and do not lock the entry. Where
supported, `assertionIdentityAttribute` can protect against replacement at the
same DN. See the [API reference](API.md#edirectory-operations) for requirements
and limitations.

Attribute updates and renames are also separate operations. If a rename fails
after an update, `LderpPartialRenameError` reports the partial operation.
Inspect the directory before retrying because the rename outcome may be unknown.
The server can also reject removal of missing or required attributes or values.

## Documentation

- [API reference](API.md) - options, methods, return values, and errors
- [Migration guide](MIGRATING.md) - upgrading from 2.x to 3.0
- [Changelog](CHANGELOG.md) - version history
- [Contributing](CONTRIBUTING.md) - development and pull requests
- [Security](SECURITY.md) - private vulnerability reporting

The underlying client is [`ldapts`](https://github.com/ldapts/ldapts).

## Development

```sh
npm ci
npm run lint
npm test
npm run test:package
```

`npm test` builds and runs unit, loopback LDAP, lint-rule, and TypeScript tests.
`test:package` checks an installed tarball with CommonJS, ESM, and TypeScript
consumers. Builds clear `dist` first. On Linux with `slapd`, `slapadd`, and
`ldapsearch` installed, `bash test/openldap.sh` runs an isolated OpenLDAP
fixture for paging and write operations.

### Real directory integration tests

`npm run test:directory` performs read-only bind and search tests against an
existing OpenLDAP, Active Directory, or eDirectory server. It requires a
pre-existing test user and these environment variables:

| Variable | Value |
| --- | --- |
| `LDERP_TEST_PROFILE` | `openldap`, `ad`, or `edir` |
| `LDERP_TEST_URL` | LDAP or LDAPS server URL |
| `LDERP_TEST_BASE_DN` | Search base DN |
| `LDERP_TEST_BIND_DN` | DN or bind name for the test account |
| `LDERP_TEST_BIND_PASSWORD` | Test account password |
| `LDERP_TEST_USERNAME` | Username of the fixture user |
| `LDERP_TEST_USER_DN` | Fixture user DN exactly as returned by the server |

Optionally set `LDERP_TEST_USERNAME_ATTRIBUTE` to override the profile's default
username attribute, and `LDERP_TEST_TIMEOUT_MS` to a value from 1 to 10000.
Use LDAPS outside an isolated local test environment. `npm test` exercises the
test harness against its loopback server; it does not connect to configured
real directories.

## License

[MIT](LICENSE.md)

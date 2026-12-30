# API reference

Import classes and types from `lderp`. All asynchronous methods return
promises unless otherwise stated. The directory methods use the configured
`baseDn`; LDAP errors are propagated unless noted below.

## Construction

```ts
import { LderpAd, LderpEdir } from 'lderp';

const ad = new LderpAd('ldaps://directory.example.com', {
    baseDn: 'dc=example,dc=com',
    domain: 'EXAMPLE',
});
const edir = new LderpEdir('ldaps://directory.example.com', {
    baseDn: 'ou=people,dc=example,dc=com',
});
```

`new Lderp(host, options?, logger?)`, `new LderpAd(...)`, and
`new LderpEdir(...)` accept an LDAP URL or a one-element URL array. Multiple
URLs are not supported; TypeScript arrays must be typed as a one-element tuple
(`LderpHost`). `Lderp` is a base
class: subclasses must implement `buildDn()` and `buildUserEntry()` when using
operations that require them. `logger`, if supplied, implements
`Logger.error(message: string): void`; it receives errors from searches that
fail after local cancellation. Without a logger, those errors go to stderr.

### Options

| Option | Meaning |
| --- | --- |
| `baseDn` | Search base DN; defaults to an empty string. |
| `defaultAttributes` | Attributes requested by searches unless overridden; defaults to `[]` (all user attributes). |
| `binaryAttributes` | Attribute descriptions whose returned values should be copied as `Buffer`s instead of decoded strings; defaults to `[]`. |
| `usernameAttribute` | Attribute used to find users; defaults to `cn`, or `sAMAccountName` for AD. |
| `timeout` | Client request timeout in milliseconds; defaults to 600000. Set `0` to disable it. |
| `client` | Options forwarded to the `ldapts.Client` constructor, including `tlsOptions`. Supplied client options override matching defaults, including `url` and `timeout`. |
| `zombieUsername`, `zombiePassword` | Default service-account credentials for `bindAsZombie()` on AD and eDirectory. |
| `zombieDn` | eDirectory service-account base DN; defaults to `baseDn`. |
| `domain` | `LderpAdOptions` only. AD bind-name prefix; defaults to `AD`. An empty string uses the username without a prefix. |
| `assertionIdentityAttribute` | `LderpEdirOptions` only. Opts matched-user writes into critical LDAP assertion controls using the named immutable identity attribute. See below. |

Use LDAPS or another secured connection for credentials. Configure certificate
trust using the client TLS options or Node's `NODE_EXTRA_CA_CERTS`.

## Entries and searches

An `LdapEntry` has a `dn: string` and other attributes typed as `unknown`.
One value is returned as a scalar, multiple values as an array, and an
attribute with no values as `undefined`. Selected timestamp attributes are
recognized case-insensitively and converted to `Date` without changing the
returned attribute name. Unparseable generalized-time values are left unchanged.
AD `lastLogon` values consisting only of zeroes are returned as `null`
(unknown); malformed or out-of-range values are left unchanged. Strings such
as `"TRUE"` remain strings.
**DN safety:** ldapts converts entries to objects before lderp sees them. An
LDAP attribute named exactly `dn` can overwrite the actual DN and cannot be
detected by lderp. In particular, matched-user writes could target that value.
Do not use these writes where such an attribute can be returned. Other casings
of `dn` are rejected.

Set `binaryAttributes: ['jpegPhoto']` on the instance to read binary values
without UTF-8 decoding. The option is validated and copied at construction; it
does not change which attributes are requested. Matching is case-insensitive:
a name without options matches that name with any options (for example,
`jpegPhoto;binary`), while a name with options matches only descriptions with
the same options, regardless of their order. Binary selection takes precedence
over timestamp conversion.
The usual scalar/array/`undefined` rules apply, and returned buffers are copies.
ldapts requests raw bytes only when the returned attribute description exactly
matches an `explicitBufferAttributes` name. lderp supplies configured names
and explicitly selected matching descriptions, but server-changed casing or
options can still prevent a match. The search fails if raw values for a
selected attribute are unavailable. `explicitBufferAttributes` can also be
set per search; matching returned attributes are copied as buffers and have the
same limitations. Configure names using the exact descriptions returned by the
server, including casing and options.

| Method | Return value and behavior |
| --- | --- |
| `find(where?)` | `Promise<LdapEntry[]>`. Combines literal attribute/value conditions with AND. With no conditions, searches for entries with the username attribute. A nonempty string `filter` property supplies a raw filter instead. |
| `findUnique(where?)` | `Promise<LdapEntry \| null>`. Uses the same conditions as `find()`; returns `null` for no match and throws `LderpAmbiguousMatchError` for multiple entries. Throws `LderpReferralError` if the search returns a reference. |
| `findUser(username)` | `Promise<LdapEntry \| null>`. Finds the first literal match on `usernameAttribute`, while consuming the complete search to propagate errors. |
| `findMail(mail)` | `Promise<LdapEntry \| null>`. Finds the first literal `mail` match, while consuming the complete search to propagate errors. |
| `getPersonalNameByUsername(username)` | `Promise<{ first: unknown; last: unknown } \| null>`, from `givenName` and `sn` on the first match, matched case-insensitively. |
| `search(filter, options?)` | `Promise<LdapEntry[]>`. Collects entries matching a raw string or structured `ldapts` filter. |
| `searchStream(filter, options?)` | `AsyncGenerator<LdapEntry>`. Yields entries after each page, or the complete unpaged request, has been buffered. |

`find()` and `findUnique()` accept `Record<string, string | number | boolean>`.
For literal searches, attribute names must be valid LDAP attribute
descriptions. Raw filters should contain only trusted input: the underlying
string parser does not reliably decode escaped values. For untrusted values,
use literal lookups or a structured filter.

`LderpSearchOptions` forwards the underlying client's search options, including
`scope`, `attributes`, `sizeLimit`, `timeLimit`, `typesOnly`, `derefAliases`,
`explicitBufferAttributes`, and `paged`. Only `derefAliases: 0` or `'never'`
is supported: ldapts currently ignores other values, so lderp rejects them.
`typesOnly` maps to the inverse of `returnAttributeValues`. The wrapper defaults to `scope: 'sub'`,
`attributes: defaultAttributes`, and `timeLimit: 600` seconds. A `timeLimit`
of `0` is rejected for compatibility. An explicit positive `sizeLimit` can return partial results when the
server reports a size-limit error. Searches return entries, not referrals.
Unpaged ordinary searches ignore references; paged searches reject them with
`LderpReferralError` rather than silently returning incomplete results.
`search()` collects all pages and does not pause when `pagePause` is set.
Use `searchStream()` for page-by-page consumption. An explicitly supplied
`pageSize` must be an integer from 1 through 2147483647; omitting it keeps the
default of `sizeLimit - 1` when `sizeLimit > 1`, or 100 otherwise. Paged
searches snapshot the base DN and requested attributes when iteration begins;
later pages use that same selection.

`searchStream()` also accepts `signal: AbortSignal`. With paging enabled, it
waits until the current page is consumed before requesting the next, regardless
of `pagePause`. Paging requires server support, but ldapts does not expose paging
response controls to lderp, so a missing control may go undetected. Early
termination does not release the server-side paging cookie. Aborting rejects
locally with the signal's reason; it does not abandon the in-flight request.
Late request errors are logged. Unpaged searches buffer the entire response;
paged searches buffer each page. `findUnique()` therefore waits for the full
unpaged response, propagates its errors, and rejects references rather than
treating an incomplete result as unique. Uniqueness is based on entries visible
to the bound account.

## Connection and base operations

| Member | Return value and behavior |
| --- | --- |
| `client` | The lazily created underlying `ldapts.Client`; its API and options differ from the former client. |
| `connected` | `boolean`; `false` before client creation. |
| `bindAsUser(dn, password)` | `Promise<void>`; binds using the supplied DN or bind name. |
| `unbind()` | `Promise<void \| undefined>`; unbinds an existing client without creating one. |
| `destroy()` | `Promise<void \| undefined>`; unbinds an existing client without creating one. |
| `createUser(dn, values)` | `Promise<void>` on the base class and AD; calls `buildUserEntry(values)` before adding the entry. The base implementation of `buildUserEntry()` must be overridden. eDirectory uses the signature below. |
| `deleteUser(dn)` | `Promise<void>` on the base class and AD; deletes the supplied DN. eDirectory accepts a CN instead. |
| `buildDn(username, baseDn?)` | Returns a bind name or DN in subclasses; the base implementation throws. |
| `buildUserEntry(values)` | Returns attributes for an add operation; the base implementation throws. |
| `buildLdapModificationObject(type, values)` | Builds a modification object, wrapping a scalar value in an array. |
| `buildLdapChangeObject(operation, modification)` | Builds an `ldapts.Change`; values must be strings or buffers. |

`LderpAd.bindAsZombie(username?, password?)` binds using the supplied or
configured service-account credentials. `buildDn(username)` produces
`domain\username`, or just `username` when `domain` is empty.

## eDirectory operations

`LderpEdir` inherits the search and connection methods above and provides:

| Method | Return value and behavior |
| --- | --- |
| `bindAsZombie(username?, password?, baseDn?)` | `Promise<void>`; binds using the supplied or configured service-account values. |
| `buildDn(cn, baseDn?)` | Escapes the CN and returns its DN under the supplied base or `baseDn`. |
| `buildUserEntry(values)` | Returns a cloned entry with eDirectory object classes and `uid` derived from `cn`. Requires a string `cn`. |
| `createUser(values)` | `Promise<void>`; adds the entry under `baseDn`. |
| `deleteUser(cn)` | `Promise<void>`; deletes the entry built from the CN and `baseDn`. |
| `deleteMatchedUser(cn)` | `Promise<void>`; searches for a unique user and deletes its actual DN, including under nested organizational units. |
| `findAllEmailAddressless(prefix)` | `Promise<LdapEntry[]>`; searches for CNs with a literal prefix and no `@`. |
| `modifyUser(cn, values?)` | `Promise<void>`; replaces supplied attributes and optionally renames a uniquely matching user. |
| `removeUserAttributes(cn, attributes)` | `Promise<void>`; deletes all values of each named LDAP attribute on a uniquely matching user. |
| `removeUserAttributeValues(cn, attribute, values)` | `Promise<void>`; deletes only the specified values of an LDAP attribute on a uniquely matching user. |

`modifyUser()` recognizes `username` as a CN alias; `firstname`, `firstName`,
and `first` as `givenName` aliases; `lastname`, `lastName`, and `last` as `sn`
aliases; `email` as a `mail` alias; and `password` as a `userPassword` alias.
Truthy canonical values take precedence. Null values are omitted, not deleted.
Empty arrays are rejected before lookup; use `removeUserAttributes()` for
whole-attribute deletion. Updates with no effective attribute changes are also
rejected before lookup, as are remaining attributes with `undefined` values.
Effective attribute values must be strings or `Buffer`s (or arrays of them);
unsupported values are rejected before lookup.
Effective update descriptions must be valid and unique, ignoring case and
attribute-option order. The method snapshots input arrays and buffers before
the user lookup.

`removeUserAttributes()` requires a non-empty array of unique LDAP attribute
descriptions, such as `['mail', 'description']`. Uniqueness ignores case and
attribute-option order. For selected values, use
`removeUserAttributeValues('alice', 'mail', ['old@example.com'])`; its
non-empty values array accepts strings and `Buffer`s. Both methods use LDAP
names, not `modifyUser()` aliases, and snapshot mutable inputs before searching.
The server enforces schema and permissions and may reject deletion of a missing
or required attribute or a missing value.

`modifyUser()`, both removal methods, and `deleteMatchedUser()` match `cn`
literally against `usernameAttribute`; they reject missing users and throw
`LderpAmbiguousMatchError` for multiple returned matches. They also throw
`LderpReferralError` if their unique lookup returns a search reference. Lookup
and writes are separate requests and do not lock the directory.

For servers supporting the LDAP assertion control (RFC 4528), set
`assertionIdentityAttribute` to an immutable, single-valued, unique identity
attribute appropriate to the directory, such as `entryUUID` on OpenLDAP. The
bind account must be able to read it, and the server must support equality
matching on it. The library retrieves its raw bytes during the unique lookup
and sends a **critical** assertion on each matched-user modify, rename, and
delete. Missing, empty, or multi-valued identities fail before the write;
unsupported or failed assertions are propagated without retrying unprotected.
If ldapts has already decoded the identity instead of returning raw bytes, the
lookup fails before any write. Configure the exact returned attribute spelling.
This guards against replacing the matched entry at the same DN only if the
identity is unique, immutable, and never reused. It does not prevent other
changes to that entry, guarantee that a username still matches, or make
modify-and-rename atomic. Direct-DN `deleteUser()` and `createUser()` are not
covered. Server support and attribute names vary; verify both for your directory.

Attribute replacement and rename are separate operations. If replacement
succeeds but the rename does not complete successfully, `modifyUser()` throws
`LderpPartialRenameError`. It has `attributesModified: true`, the original
`dn`, the attempted `newRdn`, and the underlying error in `cause`. A timeout
or connection failure can leave the rename outcome unknown; inspect the
directory before retrying. Failures during the modify request are propagated
without this wrapper; a timeout or connection failure can also leave that
request's outcome unknown.

## Exported types

`LderpHost`, `LderpOptions`, `LderpAdOptions`, `LderpEdirOptions`, `Logger`, `UserValues`, `LdapEntry`,
`FilterValue`, `LderpSearchFilter`, `LderpSearchOptions`, and
`LderpSearchStreamOptions` are exported from the package root. The latter
extends the search options with an optional `signal`. The package also exports
`LderpAmbiguousMatchError`, `LderpReferralError`, and `LderpPartialRenameError`
for error handling.

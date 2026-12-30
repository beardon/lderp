# Migrating from 2.x to 3.0

## Runtime and imports

lderp 3.0 requires Node.js 22.13+ or 24+. Node 20, 21, and 23 are not supported.

The runtime client is now `ldapts` instead of `ldapjs-promise`. The public
`client` property, `client` options, structured filters, and change objects
use ldapts APIs. Multi-host URL arrays are no longer supported (a one-element
array still works). `destroy()` now unbinds the client rather than calling a
separate forced-destroy method. Review custom client integrations and TLS
options when upgrading. TypeScript URL arrays must be typed as a one-element
tuple; `LderpHost` is exported for this purpose.

Import from the package root; the `lderp/lib/...` paths have been removed.
Existing CommonJS imports from `lderp` continue to work:

```js
const { LderpAd, LderpEdir } = require('lderp');
```

ESM and TypeScript consumers can use named imports:

```ts
import { LderpAd, LderpEdir } from 'lderp';
```

## Search filters

`find()`, `findUser()`, and `findMail()` treat supplied values literally.
For example, `find({ cn: 'alice*' })` matches a literal asterisk rather than
requesting a wildcard. `findAllEmailAddressless()` treats its prefix
literally and adds its own wildcard.

For intentional filter syntax, use a trusted raw filter with `search()` or
`find({ filter: '...' })`, or pass a structured `ldapts` filter to
`search()`. The underlying raw-filter parser does not reliably decode escaped
values; do not construct raw filters from untrusted input.

`timeLimit: 0` is rejected for compatibility. Omit it to use the wrapper's default, or supply a positive
limit in seconds. This is separate from the client request `timeout`.
Only `derefAliases: 0` or `'never'` is accepted because ldapts does not
currently forward other values.
`findUnique()` and matched-user writes reject search references with
`LderpReferralError` instead of assuming a partial result is unique.
Paged searches also reject references, while ordinary unpaged searches still
ignore them. `search()` consumes all pages even if `pagePause` is requested.
`findUser()` and `findMail()` consume their entire search while retaining only
the first match. Subclasses overriding `search()` should override
`searchStream()` as well if their first-match lookups rely on that behavior.
An explicitly supplied `pageSize` must now be an integer between 1 and
2147483647 instead of silently falling back to a default. ldapts buffers the
entire unpaged response or each page before yielding entries. Consequently,
unique lookups wait for the full request. Stopping early does not release the
server's paging cookie, missing paging response controls can go undetected,
and aborting rejects locally without abandoning the active request. Late
request errors are logged. The base DN and selected attributes are snapshotted
when paged iteration starts.

## Entry values

TypeScript entry attributes are `unknown` and must be narrowed before use:

```ts
const user = await directory.findUser('alice');
if (typeof user?.mail === 'string') {
    console.log(user.mail.toLowerCase());
}
```

Strings such as `"TRUE"` and `"FALSE"` are no longer converted automatically
to booleans. Convert known boolean attributes explicitly. Selected timestamp
attributes are still converted to `Date` objects. AD `lastLogon: "0"` now
returns `null` to indicate an unknown login time instead of a date in 1601.
Timestamp conversion recognizes attribute names case-insensitively without
changing their returned casing. Unparseable generalized times now remain
unchanged instead of becoming `null`; malformed or out-of-range AD `lastLogon`
values also remain unchanged.
**DN safety:** ldapts can overwrite the entry's actual DN with an LDAP
attribute named exactly `dn` before lderp can detect it. Matched-user writes
could target that value; do not use them where such an attribute can be
returned. Other casings of `dn` are rejected.
Use the opt-in `binaryAttributes` instance option to return selected attributes
as copied `Buffer`s rather than decoded strings. ldapts selects raw bytes by
exact returned attribute description; a casing or option mismatch can make
the raw bytes unavailable, in which case lderp fails the search. Identity
assertions similarly fail before writing if raw identity bytes are unavailable.
See the
[API reference](API.md) for attribute-option matching. Personal-name lookups
now recognize `givenName` and `sn` regardless of their returned casing.

## eDirectory changes

CNs are escaped when constructing DNs but stored as their original attribute
values. Names previously rejected due to the old client's DN parser may now be
accepted; verify directory-specific naming rules.

`modifyUser()` no longer mutates its input, and keeps a renamed entry in its
existing parent. It rejects empty attribute arrays, updates with no effective
changes, invalid or duplicate effective LDAP attribute descriptions, and
ambiguous username matches. Duplicate detection ignores casing and the order
of attribute options.
Narrow `baseDn` if multiple entries have the same username. Use
`removeUserAttributes()` to delete an entire attribute. The new CN is validated
before attribute changes, but modification and rename remain separate operations:
a failed rename can leave attribute changes in place. Rename failures after
successful attribute updates now throw `LderpPartialRenameError`; the
original error is available as `cause`. The rename outcome can be unknown
after a timeout or connection failure, so inspect the directory before
retrying.

`removeUserAttributeValues()` deletes selected values, while
`removeUserAttributes()` still deletes whole attributes. Matched-user writes
can optionally use critical identity assertion controls via
`assertionIdentityAttribute`; see the [API reference](API.md) for requirements
and limitations.

See the [README](README.md) for connection, search, and streaming examples.

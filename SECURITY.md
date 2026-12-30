# Security

## Reporting a vulnerability

Please do not report suspected vulnerabilities in public issues, discussions,
or pull requests. Use
[GitHub private vulnerability reporting](https://github.com/beardon/lderp/security/advisories/new)
if it is available for this repository. If it is unavailable, contact the
maintainer using the email address in `package.json` to arrange a private
report.

Include the affected version, a description of the impact, and steps or a
minimal example to reproduce the issue. Do not include production credentials,
private keys, or real directory data; use sanitized fixtures.

Please report issues against the latest release when possible. Maintenance or
backports for older versions are not guaranteed.

## Secure usage

Use LDAPS or another appropriately secured connection when sending credentials,
and configure certificate trust rather than disabling verification. Treat raw
LDAP filters as trusted input only; prefer literal-value lookup methods or
structured filters for untrusted values. See the
[README](README.md#filters-and-search) for the underlying filter-parser
limitations and safe search options.

import { Lderp, LderpAd, LderpEdir, LderpReferralError, type LderpOptions } from 'lderp';

const options: LderpOptions = { baseDn: 'dc=example', binaryAttributes: [ 'jpegPhoto' ] as const };
// @ts-expect-error binary attribute descriptions must be strings
const invalidBinaryOptions: LderpOptions = { binaryAttributes: [ 123 ] };
void invalidBinaryOptions;
const base = new Lderp('ldap://localhost', options);
const ad = new LderpAd('ldap://localhost', options);
const edir = new LderpEdir('ldap://localhost', options);
base.createUser('cn=alice,dc=example', { cn: 'alice' });
ad.bindAsZombie();
edir.createUser({ cn: 'alice' });
// @ts-expect-error eDirectory createUser takes an entry, not a DN
edir.createUser('cn=alice,dc=example', { cn: 'alice' });
base.search('(cn=alice)', { sizeLimit: 5, timeLimit: 42 });
base.search('(cn=alice)', { derefAliases: 0 });
base.search('(cn=alice)', { derefAliases: 'never' });
new Lderp([ 'ldap://localhost' ], options);
new LderpAd([ 'ldap://localhost' ], options);
new LderpEdir([ 'ldap://localhost' ], options);
// @ts-expect-error only never-dereferencing is supported
base.search('(cn=alice)', { derefAliases: 'always' });
// @ts-expect-error other numeric dereferencing modes are unsupported
base.search('(cn=alice)', { derefAliases: 1 });
// @ts-expect-error multiple LDAP URLs are unsupported
new Lderp([ 'ldap://one', 'ldap://two' ], options);
// @ts-expect-error an LDAP URL is required
new LderpAd([], options);
// @ts-expect-error multiple LDAP URLs are unsupported
new LderpEdir([ 'ldap://one', 'ldap://two' ], options);
// @ts-expect-error the filter must be supplied as the first argument
base.search('(cn=alice)', { filter: '(cn=other)' });
// @ts-expect-error filter values must be scalar
base.find({ cn: { nested: true } });
async function useEntry() {
    const entry = await edir.findUser('alice');
    // @ts-expect-error LDAP attributes must be narrowed before use
    entry?.mail.toUpperCase();
}
void useEntry;
const referralError: Error = new LderpReferralError();
void referralError;

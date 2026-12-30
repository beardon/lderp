import { LderpAd, LderpEdir, LderpPartialRenameError, LderpAmbiguousMatchError, LderpReferralError, type LderpAdOptions, type LderpEdirOptions, type LderpOptions, type LderpSearchStreamOptions } from 'lderp';

const options: LderpOptions = { baseDn: 'dc=example', binaryAttributes: [ 'jpegPhoto' ] as const };
new LderpAd('ldap://localhost', options).bindAsZombie();
new LderpEdir('ldap://localhost', options).createUser({ cn: 'alice' });
const adOptions: LderpAdOptions = { domain: 'EXAMPLE', timeout: 0 };
const ad = new LderpAd('ldap://localhost', adOptions);
new LderpEdir('ldap://localhost', options).removeUserAttributes('alice', [ 'mail' ] as const);
const edirOptions: LderpEdirOptions = { assertionIdentityAttribute: 'entryUUID' };
new LderpEdir('ldap://localhost', edirOptions).removeUserAttributeValues('alice', 'mail', [ 'a@example.com', Buffer.from('binary') ] as const);
// @ts-expect-error attribute values must be strings or buffers
new LderpEdir('ldap://localhost', edirOptions).removeUserAttributeValues('alice', 'mail', [ 123 ]);
const deleted: Promise<void> = new LderpEdir('ldap://localhost', options).deleteMatchedUser('alice');
void deleted;
const unique: Promise<import('lderp').LdapEntry | null> = ad.findUnique({ sAMAccountName: 'alice' });
void unique;
function inspectError(error: unknown) {
    if (error instanceof LderpPartialRenameError) {
        const modified: true = error.attributesModified;
        const originalCause: unknown = error.cause;
        void modified;
        void originalCause;
    }
    return error instanceof LderpAmbiguousMatchError || error instanceof LderpReferralError;
}
void inspectError;
const streamOptions: LderpSearchStreamOptions = { paged: { pageSize: 50 }, signal: new AbortController().signal };
async function streamUsers() {
    for await (const entry of ad.searchStream('(cn=*)', streamOptions)) {
        const dn: string = entry.dn;
        void dn;
    }
}
void streamUsers;

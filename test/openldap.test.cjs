const assert = require('node:assert/strict');
const test = require('node:test');
const { LderpEdir } = require('lderp');

test('paging and modifications against OpenLDAP', { timeout: 30000 }, async () => {
    const url = process.env.LDERP_OPENLDAP_URL;
    if (!url) throw new Error('LDERP_OPENLDAP_URL is required');
    const baseDn = 'ou=people,dc=example,dc=com';
    const directory = new LderpEdir(url, { baseDn, timeout: 5000, binaryAttributes: [ 'jpegPhoto' ] });
    try {
        await directory.bindAsUser('cn=admin,dc=example,dc=com', 'secret');
        assert.equal((await directory.findUser('TRUE')).cn, 'TRUE');
        assert.equal((await directory.findUnique({ cn: 'unique' })).cn, 'unique');
        assert.deepEqual((await directory.findUser('unique')).jpegPhoto, Buffer.from([ 0, 0xff, 0x80 ]));
        await assert.rejects(directory.findUnique({ cn: 'duplicate' }), /ambiguous/);

        const names = [];
        for await (const user of directory.searchStream('(objectClass=inetOrgPerson)', { paged: { pageSize: 1 } })) {
            names.push(user.cn);
        }
        assert.deepEqual(names.sort(), [ 'TRUE', 'duplicate', 'duplicate', 'unique' ]);
        const collected = await directory.search('(objectClass=inetOrgPerson)', { paged: { pageSize: 1, pagePause: true } });
        assert.deepEqual(collected.map((user) => user.cn).sort(), names);
        const iterator = directory.searchStream('(objectClass=inetOrgPerson)', { paged: { pageSize: 1 } });
        assert.equal((await iterator.next()).done, false);
        await iterator.return();

        await assert.rejects(directory.modifyUser('duplicate', { mail: 'wrong@example.com' }), /ambiguous/);
        const duplicates = await directory.find({ cn: 'duplicate' });
        assert.equal(duplicates.length, 2);
        assert.ok(duplicates.every((user) => user.mail === undefined));
        await assert.rejects(directory.removeUserAttributes('duplicate', [ 'sn' ]), /ambiguous/);

        await directory.modifyUser('unique', { cn: 'renamed', mail: 'renamed@example.com' });
        assert.equal(await directory.findUser('unique'), null);
        const renamed = await directory.findUser('renamed');
        assert.equal(renamed.dn, 'cn=renamed,ou=one,ou=people,dc=example,dc=com');
        assert.equal(renamed.mail, 'renamed@example.com');
        await directory.modifyUser('renamed', { description: [ 'one', 'two' ] });
        await directory.removeUserAttributeValues('renamed', 'description', [ 'one' ]);
        assert.equal((await directory.findUser('renamed')).description, 'two');
        await assert.rejects(directory.removeUserAttributeValues('renamed', 'description', [ 'missing' ]));
        assert.equal((await directory.findUser('renamed')).description, 'two');
        await assert.rejects(directory.removeUserAttributes('renamed', [ 'mail', 'sn' ]));
        assert.equal((await directory.findUser('renamed')).mail, 'renamed@example.com');
        await directory.removeUserAttributes('renamed', [ 'mail' ]);
        assert.equal((await directory.findUser('renamed')).mail, undefined);
        await assert.rejects(directory.removeUserAttributes('renamed', [ 'mail' ]));
        await assert.rejects(directory.deleteMatchedUser('duplicate'), /ambiguous/);
        assert.equal((await directory.find({ cn: 'duplicate' })).length, 2);
        await directory.deleteMatchedUser('renamed');
        assert.equal(await directory.findUser('renamed'), null);
        await assert.rejects(directory.deleteMatchedUser('renamed'), /could not be located/);

        for (const name of [ ' leading', 'trailing ', 'a\\b', '#ab' ]) {
            await directory.client.add(directory.buildDn(name), { objectClass: [ 'top', 'inetOrgPerson' ], cn: name, sn: 'Special' });
            assert.equal((await directory.findUser(name)).cn, name);
            await directory.modifyUser(name, { cn: `${ name }x` });
            assert.equal((await directory.findUser(`${ name }x`)).cn, `${ name }x`);
            await directory.deleteMatchedUser(`${ name }x`);
        }

        const protectedDirectory = new LderpEdir(url, {
            baseDn,
            timeout: 5000,
            assertionIdentityAttribute: 'entryUUID',
            binaryAttributes: [ 'entryUUID' ],
        });
        try {
            await protectedDirectory.bindAsUser('cn=admin,dc=example,dc=com', 'secret');
            await protectedDirectory.modifyUser('TRUE', { cn: 'asserted', description: [ 'one', 'two' ] });
            await protectedDirectory.removeUserAttributeValues('asserted', 'description', [ 'one' ]);
            assert.equal((await protectedDirectory.findUser('asserted')).description, 'two');
            await protectedDirectory.removeUserAttributes('asserted', [ 'description' ]);
            const searchStream = protectedDirectory.searchStream.bind(protectedDirectory);
            protectedDirectory.searchStream = async function* (...args) {
                yield* searchStream(...args);
                const dn = 'cn=asserted,ou=one,ou=people,dc=example,dc=com';
                await directory.client.del(dn);
                await directory.client.add(dn, { objectClass: [ 'top', 'inetOrgPerson' ], cn: 'asserted', sn: 'Replacement' });
            };
            await assert.rejects(protectedDirectory.removeUserAttributes('asserted', [ 'sn' ]));
            assert.equal((await directory.findUser('asserted')).sn, 'Replacement');
            protectedDirectory.searchStream = searchStream;
            await protectedDirectory.deleteMatchedUser('asserted');
            assert.equal(await protectedDirectory.findUser('asserted'), null);
        } finally {
            await protectedDirectory.destroy();
        }
    } finally {
        await directory.destroy();
    }
});

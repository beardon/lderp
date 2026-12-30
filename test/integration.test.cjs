const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { LderpEdir, LderpReferralError } = require('lderp');

function runDirectoryProfile(profile, url, baseDn, userDn) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [ '--test', path.join(__dirname, 'directory.test.cjs') ], {
            env: {
                ...process.env,
                LDERP_TEST_PROFILE: profile,
                LDERP_TEST_URL: url,
                LDERP_TEST_BASE_DN: baseDn,
                LDERP_TEST_BIND_DN: userDn,
                LDERP_TEST_BIND_PASSWORD: 'secret',
                LDERP_TEST_USERNAME: 'alice',
                LDERP_TEST_USER_DN: userDn,
                LDERP_TEST_USERNAME_ATTRIBUTE: 'cn',
                LDERP_TEST_TIMEOUT_MS: '3000',
            },
        });
        let output = '';
        child.stdout.on('data', (data) => { output += data; });
        child.stderr.on('data', (data) => { output += data; });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code !== 0) return reject(new Error(`${ profile } directory test failed:\n${ output }`));
            resolve();
        });
    });
}

test('LDAP operations over a real local server', { timeout: 20000 }, async () => {
    const ldap = await import('ldapjs-promise');
    const server = ldap.createServer();
    const baseDn = 'dc=example,dc=com';
    const aliceDn = `cn=alice,${ baseDn }`;
    const alice = { cn: 'alice', mail: 'alice@example.com', sn: 'Smith', jpegPhoto: Buffer.from([ 0, 0xff, 0x80 ]) };
    const requests = [];
    const releases = [];
    const wireData = [];
    let returnReferral = false;
    let pagedReferralAt = -1;
    let resolveStalled;
    const stalled = new Promise((resolve) => { resolveStalled = resolve; });
    server.server.on('connection', (socket) => {
        socket.on('data', (chunk) => wireData.push(chunk));
    });

    server.bind(baseDn, (req, res, next) => {
        if (req.credentials !== 'secret') return next(new ldap.InvalidCredentialsError());
        res.end();
        return next();
    });
    server.search(baseDn, (req, res, next) => {
        if (req.filter.toString() === '(cn=stall)') {
            resolveStalled();
            return;
        }
        if (req.filter.toString() === '(cn=collision)') {
            res.send({ dn: aliceDn, attributes: { dn: `cn=other,${ baseDn }` } });
            res.end();
            return next();
        }
        const paged = req.controls.find((control) => control.type === ldap.PagedResultsControl.OID);
        if (paged) {
            if (paged.value.size === 0) {
                releases.push(Buffer.from(paged.value.cookie));
                res.addControl(new ldap.PagedResultsControl({ value: { size: 0, cookie: Buffer.alloc(0) } }));
                res.end();
                return next();
            }
            if (req.filter.toString() === '(cn=unsupported)') {
                res.end();
                return next();
            }
            const users = [ alice, { cn: 'bob', sn: 'Jones' }, { cn: 'carol', sn: 'Brown' } ];
            const start = Number(paged.value.cookie.toString() || 0);
            const end = Math.min(start + paged.value.size, users.length);
            if (start === pagedReferralAt) res.send(res.createSearchReference([ 'ldap://other.example/dc=example' ]));
            for (const user of users.slice(start, end)) {
                res.send({ dn: `cn=${ user.cn },${ baseDn }`, attributes: { ...user } });
            }
            res.addControl(new ldap.PagedResultsControl({
                value: { size: paged.value.size, cookie: end < users.length ? Buffer.from(String(end)) : Buffer.alloc(0) },
            }));
            res.end();
            return next();
        }
        if (req.filter.matches(alice)) res.send({ dn: aliceDn, attributes: { ...alice } });
        if (returnReferral) res.send(res.createSearchReference([ 'ldap://other.example/dc=example' ]));
        res.end();
        return next();
    });
    server.add(baseDn, (req, res, next) => {
        requests.push({ operation: 'add', dn: req.dn.toString(), attributes: req.pojo.attributes });
        res.end();
        return next();
    });
    server.modify(baseDn, (req, res, next) => {
        requests.push({ operation: 'modify', dn: req.dn.toString(), changes: req.changes });
        res.end();
        return next();
    });
    server.modifyDN(baseDn, (req, res, next) => {
        requests.push({ operation: 'rename', dn: req.dn.toString(), newRdn: req.newRdn.toString() });
        res.end();
        return next();
    });
    server.del(baseDn, (req, res, next) => {
        requests.push({ operation: 'delete', dn: req.dn.toString() });
        res.end();
        return next();
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const client = new LderpEdir(server.url, {
        baseDn,
        zombieUsername: 'alice',
        zombiePassword: 'secret',
        timeout: 2000,
        binaryAttributes: [ 'jpegPhoto' ],
    });
    try {
        await client.bindAsZombie();
        assert.equal((await client.findUser('alice')).mail, alice.mail);
        assert.deepEqual((await client.findUser('alice')).jpegPhoto, alice.jpegPhoto);
        assert.deepEqual((await client.search('(cn=alice)'))[0].jpegPhoto, alice.jpegPhoto);
        assert.equal((await client.search('(cn=collision)'))[0].dn, `cn=other,${ baseDn }`);
        returnReferral = true;
        assert.equal((await client.findUser('alice')).mail, alice.mail);
        const partial = [];
        for await (const user of client.searchStream('(cn=alice)')) partial.push(user);
        assert.equal(partial.length, 1);
        await assert.rejects(client.findUnique({ cn: 'alice' }), LderpReferralError);
        await assert.rejects(client.findUnique({ cn: 'missing' }), LderpReferralError);
        await assert.rejects(client.modifyUser('alice', { mail: 'new@example.com' }), LderpReferralError);
        await assert.rejects(client.removeUserAttributes('alice', [ 'mail' ]), LderpReferralError);
        await assert.rejects(client.removeUserAttributeValues('alice', 'mail', [ alice.mail ]), LderpReferralError);
        await assert.rejects(client.deleteMatchedUser('alice'), LderpReferralError);
        assert.deepEqual(requests, []);
        returnReferral = false;
        const streamed = [];
        for await (const user of client.searchStream('(cn=alice)')) streamed.push(user);
        assert.equal(streamed.length, 1);
        assert.equal(streamed[0].mail, alice.mail);
        const pagedNames = [];
        for await (const user of client.searchStream('(cn=*)', { paged: { pageSize: 1 } })) {
            pagedNames.push(user.cn);
        }
        assert.deepEqual(pagedNames, [ 'alice', 'bob', 'carol' ]);
        assert.deepEqual((await client.search('(cn=*)', { paged: { pageSize: 1, pagePause: true } })).map((entry) => entry.cn),
            [ 'alice', 'bob', 'carol' ]);
        assert.deepEqual(releases, []);
        const stopped = client.searchStream('(cn=*)', { paged: { pageSize: 1 } });
        assert.deepEqual((await stopped.next()).value.jpegPhoto, alice.jpegPhoto);
        await stopped.return();
        assert.deepEqual(releases, []);
        for (const page of [ 0, 1 ]) {
            pagedReferralAt = page;
            await assert.rejects(client.search('(cn=*)', { paged: { pageSize: 1 } }), LderpReferralError);
            await assert.rejects(async () => {
                for await (const user of client.searchStream('(cn=*)', { paged: { pageSize: 1 } })) void user;
            }, LderpReferralError);
        }
        pagedReferralAt = -1;
        assert.deepEqual(await client.search('(cn=unsupported)', { paged: true }), []);
        const controller = new AbortController();
        const waiting = client.searchStream('(cn=stall)', { signal: controller.signal }).next();
        await stalled;
        controller.abort();
        await assert.rejects(waiting, { name: 'AbortError' });
        const noTimeout = new LderpEdir(server.url, { baseDn, timeout: 0 });
        try {
            await noTimeout.bindAsUser(aliceDn, 'secret');
        } finally {
            await noTimeout.destroy();
        }
        const literalValues = [ 'alice*)(cn=*)', '\\2a', 'name\0*😀' ];
        for (const value of literalValues) {
            assert.equal(await client.findUser(value), null);
        }
        const wire = Buffer.concat(wireData);
        for (const value of literalValues) {
            const filter = new ldap.filters.EqualityFilter({ attribute: 'cn', value: Buffer.from(value) });
            assert.ok(wire.includes(filter.toBer().buffer));
        }
        await assert.rejects(client.bindAsUser(aliceDn, 'wrong'));
        await client.createUser({ cn: 'new,user', sn: 'New' });
        await client.createUser({ cn: 'a+b', sn: 'New' });
        await client.modifyUser('alice', { cn: 'new,user', mail: 'new@example.com' });
        await client.removeUserAttributes('alice', [ 'mail', 'sn' ]);
        await client.removeUserAttributeValues('alice', 'description', [ 'one', Buffer.from([ 0, 0xff ]) ]);
        await client.deleteUser('alice');
        assert.deepEqual(requests.map((request) => request.operation), [ 'add', 'add', 'modify', 'rename', 'modify', 'modify', 'delete' ]);
        assert.deepEqual(requests[0].attributes.find((attribute) => attribute.type === 'cn').values, [ 'new,user' ]);
        assert.equal(requests[1].dn, `cn=a\\2bb,${ baseDn }`);
        assert.deepEqual(requests[1].attributes.find((attribute) => attribute.type === 'cn').values, [ 'a+b' ]);
        assert.deepEqual(requests[2].changes.map((change) => change.pojo), [
            { operation: 'replace', modification: { type: 'mail', values: [ 'new@example.com' ] } },
            { operation: 'replace', modification: { type: 'uid', values: [ 'new,user' ] } },
        ]);
        assert.equal(requests[3].newRdn, 'cn=new\\2cuser');
        assert.deepEqual(requests[4].changes.map((change) => change.pojo), [
            { operation: 'delete', modification: { type: 'mail', values: [] } },
            { operation: 'delete', modification: { type: 'sn', values: [] } },
        ]);
        assert.equal(requests[5].changes[0].operation, 'delete');
        assert.equal(requests[5].changes[0].modification.type, 'description');
        const binaryChange = new ldap.Change({
            operation: 'delete',
            modification: { type: 'description', values: [ 'one', Buffer.from([ 0, 0xff ]) ] },
        });
        assert.ok(Buffer.concat(wireData).includes(binaryChange.toBer().buffer));
        assert.equal(requests[6].dn, aliceDn);
        await Promise.all([ 'openldap', 'ad', 'edir' ].map((profile) =>
            runDirectoryProfile(profile, server.url, baseDn, aliceDn)));
    } finally {
        await client.destroy();
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
});

test('critical identity assertions protect matched-user writes on the wire', { timeout: 20000 }, async () => {
    const ldap = await import('ldapjs-promise');
    const server = ldap.createServer();
    const baseDn = 'dc=example,dc=com';
    const initialIdentity = Buffer.from([ 0, 0xff, 0x80, 0x61 ]);
    let identity = initialIdentity;
    let mode = 'normal';
    const accepted = [];
    server.search(baseDn, (_req, res, next) => {
        const attrs = { cn: 'alice' };
        if (mode !== 'missing') attrs.identitytoken = mode === 'multiple' ? [ identity, identity ] : identity;
        res.send({ dn: `cn=alice,${ baseDn }`, attributes: attrs });
        if (mode === 'referral') res.send(res.createSearchReference([ 'ldap://other.example/dc=example' ]));
        if (mode === 'ambiguous') res.send({ dn: `cn=alice,ou=other,${ baseDn }`, attributes: attrs });
        if (mode === 'race') identity = Buffer.from('replacement');
        res.end();
        return next();
    });
    const write = (operation) => (req, res, next) => {
        const control = req.controls.find((item) => item.type === '1.3.6.1.1.12');
        assert.ok(control);
        assert.equal(control.criticality, true);
        if (mode === 'unsupported') return next(new ldap.UnavailableCriticalExtensionError());
        const expected = new ldap.filters.EqualityFilter({ attribute: 'identitytoken', value: identity }).toBer().buffer;
        if (!control.value.equals(expected)) return next(new ldap.ConstraintViolationError());
        accepted.push(operation);
        if (mode === 'race-after-modify' && operation === 'modify') identity = Buffer.from('replacement');
        res.end();
        return next();
    };
    server.modify(baseDn, write('modify'));
    server.modifyDN(baseDn, write('rename'));
    server.del(baseDn, write('delete'));
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const client = new LderpEdir(server.url, { baseDn, assertionIdentityAttribute: 'identitytoken', timeout: 2000 });
    try {
        await client.modifyUser('alice', { cn: 'bob', mail: 'a@example.com' });
        await client.removeUserAttributes('alice', [ 'mail' ]);
        await client.removeUserAttributeValues('alice', 'mail', [ 'a@example.com' ]);
        await client.deleteMatchedUser('alice');
        assert.deepEqual(accepted, [ 'modify', 'rename', 'modify', 'modify', 'delete' ]);
        for (const invalidMode of [ 'missing', 'multiple' ]) {
            mode = invalidMode;
            await assert.rejects(client.deleteMatchedUser('alice'), /exactly one non-empty/);
        }
        mode = 'ambiguous';
        await assert.rejects(client.deleteMatchedUser('alice'), /ambiguous/);
        mode = 'referral';
        await assert.rejects(client.deleteMatchedUser('alice'), LderpReferralError);
        mode = 'unsupported';
        await assert.rejects(client.deleteMatchedUser('alice'), { name: 'UnavailableCriticalExtensionError' });
        mode = 'race-after-modify';
        await assert.rejects(client.modifyUser('alice', { cn: 'bob' }), (error) => {
            assert.equal(error.name, 'LderpPartialRenameError');
            assert.equal(error.cause.name, 'ConstraintViolationError');
            return true;
        });
        assert.equal(accepted.length, 6);
        identity = initialIdentity;
        mode = 'race';
        await assert.rejects(client.deleteMatchedUser('alice'), { name: 'ConstraintViolationError' });
        assert.equal(accepted.length, 6);
        assert.throws(() => new LderpEdir(server.url, { assertionIdentityAttribute: '' }), /Invalid LDAP attribute/);
    } finally {
        await client.destroy();
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
});

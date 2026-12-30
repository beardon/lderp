const assert = require('node:assert/strict');
const test = require('node:test');

function searchResponse(entries) {
    return { searchEntries: entries.map((entry) => {
        const result = { dn: entry.pojo.objectName };
        for (const [ index, attribute ] of entry.pojo.attributes.entries()) {
            const values = entry.attributes ? entry.attributes[index].buffers : attribute.values;
            result[attribute.type] = values.length === 1 ? values[0] : values;
        }
        return result;
    }), searchReferences: [] };
}

function changePojo(change) {
    return { operation: change.operation, modification: {
        type: change.modification.type,
        values: change.modification.values.map((value) => Buffer.isBuffer(value) ? value.toString() : value),
    } };
}

async function exercise({ Lderp, LderpAd, LderpEdir, LderpAmbiguousMatchError, LderpPartialRenameError }) {
    assert.ok(new LderpAmbiguousMatchError() instanceof Error);
    assert.ok(new LderpPartialRenameError('cn=alice', 'cn=bob', new Error('test')) instanceof Error);
    assert.equal(new LderpAd('ldap://localhost').buildDn('alice'), 'AD\\alice');
    const edir = new LderpEdir('ldap://localhost', { baseDn: 'dc=example' });
    assert.equal(edir.buildDn('a+b'), 'cn=a\\2bb,dc=example');

    const calls = [];
    Object.defineProperty(edir, 'client', {
        value: {
            add: async (...args) => { calls.push(args); },
            search: async (base, options) => {
                calls.push([ base, options ]);
                return searchResponse([{ pojo: { objectName: 'cn=alice,dc=example', attributes: [
                    { type: 'givenName', values: [ 'Alice' ] },
                    { type: 'active', values: [ 'TRUE' ] },
                    { type: 'createTimestamp', values: [ '20260102030405Z' ] },
                ] } }]);
            },
        },
    });
    await edir.createUser({ cn: 'a+b', sn: 'Smith' });
    assert.equal(calls[0][0], 'cn=a\\2bb,dc=example');
    assert.deepEqual(calls[0][1].find((item) => item.type === 'uid').values, [ 'a+b' ]);
    assert.equal(calls[0][1].find((item) => item.type === 'objectClass').values.includes('inetOrgPerson'), true);

    const entries = await edir.findUser('alice');
    assert.equal(calls[1][1].filter.value, 'alice');
    assert.equal(entries.givenName, 'Alice');
    assert.equal(entries.active, 'TRUE');
    assert.equal(entries.createTimestamp.toISOString(), '2026-01-02T03:04:05.000Z');
    assert.throws(() => new Lderp('ldap://localhost').buildDn('alice'), /must be overridden/);

    const configured = [ 'JPEGPHOTO', 'createTimestamp', 'description;lang-en;binary', 'empty' ];
    const binaryDirectory = new LderpAd('ldap://localhost', { binaryAttributes: configured });
    configured[0] = 'sn';
    const raw = [
        { type: 'jpegPhoto;binary', buffers: [ Buffer.from([ 0, 0xff, 0x80 ]) ] },
        { type: 'CREATETIMESTAMP', buffers: [ Buffer.from('20260102030405Z') ] },
        { type: 'description;BINARY;lang-en', buffers: [ Buffer.from([ 0xfe ]), Buffer.from([ 0xfd ]) ] },
        { type: 'description', buffers: [ Buffer.from('text') ] },
        { type: 'empty', buffers: [] },
    ];
    const binaryEntry = {
        attributes: raw,
        pojo: { objectName: 'cn=alice', attributes: raw.map(({ type, buffers }) =>
            ({ type, values: buffers.map((value) => value.toString()) })) },
    };
    Object.defineProperty(binaryDirectory, 'client', { value: {
        search: async () => searchResponse([ binaryEntry ]),
    } });
    const [ binaryResult ] = await binaryDirectory.search('(cn=alice)');
    assert.deepEqual(binaryResult['jpegPhoto;binary'], Buffer.from([ 0, 0xff, 0x80 ]));
    assert.deepEqual(binaryResult.CREATETIMESTAMP, Buffer.from('20260102030405Z'));
    assert.deepEqual(binaryResult['description;BINARY;lang-en'], [ Buffer.from([ 0xfe ]), Buffer.from([ 0xfd ]) ]);
    assert.equal(binaryResult.description, 'text');
    assert.equal(binaryResult.empty, undefined);
    binaryResult['jpegPhoto;binary'].fill(1);
    assert.deepEqual((await binaryDirectory.findUser('alice'))['jpegPhoto;binary'], Buffer.from([ 0, 0xff, 0x80 ]));
    assert.deepEqual((await binaryDirectory.findUnique({ cn: 'alice' }))['description;BINARY;lang-en'],
        [ Buffer.from([ 0xfe ]), Buffer.from([ 0xfd ]) ]);

    const unavailable = new Lderp('ldap://localhost', { binaryAttributes: [ 'cn' ] });
    Object.defineProperty(unavailable, 'client', { value: {
        search: async () => searchResponse([ { pojo: { objectName: 'cn=alice', attributes: [ { type: 'cn', values: [ 'alice' ] } ] } } ]),
    } });
    await assert.rejects(unavailable.search('(cn=alice)'), /Raw LDAP values are unavailable/);
    await assert.rejects(unavailable.findUser('alice'), /Raw LDAP values are unavailable/);
    for (const invalid of [ 'cn', [ 5 ], [ '' ], [ 'bad name' ] ]) {
        assert.throws(() => new Lderp('ldap://localhost', { binaryAttributes: invalid }), /binaryAttributes|Invalid LDAP attribute/);
    }
}

test('CommonJS entry', async () => {
    const api = require('lderp');
    await exercise(api);
});

test('ESM entry', async () => {
    await exercise(await import('lderp'));
});

test('personal names use attribute descriptions case-insensitively', async () => {
    const { Lderp } = require('lderp');
    const directory = new Lderp('ldap://localhost');
    let result = { dn: 'cn=alice', GIVENNAME: 'Alice', SN: 'Smith' };
    directory.findUser = async () => result;
    assert.deepEqual(await directory.getPersonalNameByUsername('alice'), { first: 'Alice', last: 'Smith' });
    result = { dn: 'cn=alice', givenName: 'A', GivenName: 'B' };
    assert.deepEqual(await directory.getPersonalNameByUsername('alice'), { first: 'A', last: undefined });
    result = null;
    assert.equal(await directory.getPersonalNameByUsername('alice'), null);
});

test('configures AD domain and preserves the default', async () => {
    const { LderpAd } = require('lderp');
    assert.equal(new LderpAd('ldap://localhost').buildDn('alice'), 'AD\\alice');
    assert.equal(new LderpAd('ldap://localhost', { domain: '' }).buildDn('alice'), 'alice');
    const directory = new LderpAd('ldap://localhost', { domain: 'EXAMPLE', zombieUsername: 'alice', zombiePassword: 'secret' });
    let bind;
    directory.bindAsUser = async (...args) => { bind = args; };
    await directory.bindAsZombie();
    assert.deepEqual(bind, [ 'EXAMPLE\\alice', 'secret' ]);
});

test('validates AD lastLogon values before converting file times', () => {
    const { LderpAd } = require('lderp');
    const directory = new LderpAd('ldap://localhost');
    assert.equal(directory._fixValue('lastLogon', '0'), null);
    assert.equal(directory._fixValue('lastLogon', '0000'), null);
    assert.equal(directory._fixValue('lastLogon', '132537600000000000').toISOString(), '2020-12-30T00:00:00.000Z');
    assert.equal(directory._fixValue('lastLogon', '132537600000009999').toISOString(), '2020-12-30T00:00:00.000Z');
    assert.equal(directory._fixValue('lastLogon', '132537600000010000').toISOString(), '2020-12-30T00:00:00.001Z');
    assert.equal(directory._fixValue('lastLogon', null), null);
    for (const invalid of [ '', 'bad', '123x', '-1', '1e9', '99999999999999999999' ]) {
        assert.equal(directory._fixValue('lastLogon', invalid), invalid);
    }
});

test('converts known timestamps regardless of LDAP attribute casing', async () => {
    const { LderpAd, LderpEdir } = require('lderp');
    const ad = new LderpAd('ldap://localhost');
    const edir = new LderpEdir('ldap://localhost');
    for (const directory of [ ad, edir ]) {
        Object.defineProperty(directory, 'client', { value: {
            search: async () => searchResponse([ { pojo: { objectName: 'cn=alice', attributes: [
                { type: 'CREATETIMESTAMP', values: [ '20260102030405Z' ] },
                { type: 'WHENCReated', values: [ '20260102030405Z' ] },
                { type: 'LASTLOGON', values: [ '132537600000000000' ] },
                { type: 'LOGINTIME', values: [ '20260102030405Z' ] },
            ] } } ]),
        } });
    }
    const [ adEntry ] = await ad.search('(cn=alice)');
    assert.equal(adEntry.CREATETIMESTAMP.toISOString(), '2026-01-02T03:04:05.000Z');
    assert.equal(adEntry.WHENCReated.toISOString(), '2026-01-02T03:04:05.000Z');
    assert.equal(adEntry.LASTLOGON.toISOString(), '2020-12-30T00:00:00.000Z');
    assert.equal(adEntry.LOGINTIME, '20260102030405Z');
    const [ edirEntry ] = await edir.search('(cn=alice)');
    assert.equal(edirEntry.CREATETIMESTAMP.toISOString(), '2026-01-02T03:04:05.000Z');
    assert.equal(edirEntry.LOGINTIME.toISOString(), '2026-01-02T03:04:05.000Z');
    assert.equal(edirEntry.LASTLOGON, '132537600000000000');
});

test('preserves unparseable generalized timestamps without changing valid values', async () => {
    const { LderpAd, LderpEdir } = require('lderp');
    const attributes = [
        { type: 'createTimestamp', values: [ 'not-a-timestamp', '20260102030405.125+0230' ] },
        { type: 'whenCreated', values: [ '20261302030405Z' ] },
        { type: 'loginTime', values: [ 'invalid' ] },
    ];
    for (const [ Directory, specific ] of [ [ LderpAd, 'whenCreated' ], [ LderpEdir, 'loginTime' ] ]) {
        const directory = new Directory('ldap://localhost');
        const result = { pojo: { objectName: 'cn=alice', attributes } };
        Object.defineProperty(directory, 'client', { value: {
            search: async () => searchResponse([ result ]),
        } });
        for (const user of [ (await directory.search('(cn=alice)'))[0], await directory.findUser('alice') ]) {
            assert.equal(user.createTimestamp[0], 'not-a-timestamp');
            assert.equal(user.createTimestamp[1].toISOString(), '2026-01-02T00:34:05.125Z');
            assert.equal(user[specific], specific === 'whenCreated' ? '20261302030405Z' : 'invalid');
        }
        assert.equal(directory._fixGeneralizedTime(null), null);
        assert.equal(directory._fixGeneralizedTime(123), 123);
    }
});

test('preserves a zero LDAP client timeout', () => {
    const { Lderp } = require('lderp');
    assert.equal(new Lderp('ldap://localhost', { timeout: 0 }).timeout, 0);
    assert.equal(new Lderp('ldap://localhost').timeout, 600000);
});

test('checking or closing an unused client does not create one', async () => {
    const { Lderp } = require('lderp');
    const directory = new Lderp('not-a-valid-url');
    assert.equal(directory.connected, false);
    await directory.unbind();
    await directory.destroy();
    assert.throws(() => directory.client, /invalid LDAP url/i);
});

test('rejects a non-string CN before modifying a user', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('ldap://localhost', { baseDn: 'dc=example' });
    const calls = [];
    Object.defineProperty(directory, 'client', { value: {
        searchReturnAll: async () => {
            calls.push('search');
            return { entries: [ { pojo: { objectName: 'cn=alice,dc=example', attributes: [] } } ] };
        },
        modify: async () => { calls.push('modify'); },
        modifyDN: async () => { calls.push('rename'); },
    } });
    await assert.rejects(directory.modifyUser('alice', { cn: 123, mail: 'new@example.com' }), /CN must be a string/);
    assert.deepEqual(calls, []);
});

test('rejects empty attribute arrays before looking up or modifying a user', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('not-a-valid-url');
    for (const values of [ { mail: [] }, { email: [] }, { cn: [] }, { mail: 'a@example.com', description: [] } ]) {
        await assert.rejects(directory.modifyUser('alice', values), /Empty attribute arrays/);
    }
});

test('rejects updates with no effective changes before lookup', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('not-a-valid-url');
    for (const values of [ undefined, {}, { mail: null }, { email: null }, { cn: '' } ]) {
        await assert.rejects(directory.modifyUser('alice', values), /At least one attribute change/);
    }
    await assert.rejects(directory.modifyUser('alice', { description: undefined }), /cannot be undefined/);
});

test('rejects invalid and duplicate update descriptions before lookup', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('not-a-valid-url');
    for (const values of [
        { 'bad name': 'value' },
        { mail: 'one', MAIL: 'two' },
        { 'description;binary;lang-en': 'one', 'DESCRIPTION;LANG-EN;BINARY': 'two' },
        { firstName: 'Alice', GIVENNAME: 'Other' },
        { cn: 'renamed', CN: 'other' },
    ]) {
        await assert.rejects(directory.modifyUser('alice', values), /Invalid LDAP attribute|LDAP attributes must be unique/);
    }
    let changes;
    const valid = new LderpEdir('ldap://localhost');
    valid.searchStream = async function* () { yield { dn: 'cn=alice,dc=example' }; };
    Object.defineProperty(valid, 'client', { value: {
        modify: async (_dn, result) => { changes = result; },
    } });
    await valid.modifyUser('alice', { 'description;lang-en': 'one', 'description;lang-fr': 'two' });
    assert.equal(changes.length, 2);
});

test('rejects unsupported update values before lookup', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('ldap://localhost');
    let searches = 0;
    let writes = 0;
    directory.searchStream = async function* () {
        searches++;
        yield { dn: 'cn=alice,dc=example' };
    };
    Object.defineProperty(directory, 'client', { value: {
        modify: async () => { writes++; },
    } });
    for (const values of [
        { description: 123 },
        { email: { address: 'alice@example.com' } },
        { description: [ 'valid', null ] },
        { description: Array(1) },
    ]) {
        await assert.rejects(directory.modifyUser('alice', values), /values must be strings or Buffers/);
    }
    assert.equal(searches, 0);
    assert.equal(writes, 0);
});

test('rejects differently cased LDAP attributes that conflict with an entry DN', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('ldap://localhost');
    let writes = 0;
    const attribute = 'DN';
    const collidingEntry = () => ({ pojo: { objectName: 'cn=alice,dc=example', attributes: [
        { type: attribute, values: [ 'cn=other,dc=example' ] },
    ] } });
    Object.defineProperty(directory, 'client', { value: {
        search: async () => searchResponse([ collidingEntry() ]),
        modify: async () => { writes++; },
        del: async () => { writes++; },
    } });
    await assert.rejects(directory.search('(cn=alice)'), /conflicts with its DN/);
    await assert.rejects(directory.findUser('alice'), /conflicts with its DN/);
    await assert.rejects(directory.modifyUser('alice', { mail: 'a@example.com' }), /conflicts with its DN/);
    await assert.rejects(directory.deleteMatchedUser('alice'), /conflicts with its DN/);
    assert.equal(writes, 0);
});

test('normalizes eDirectory aliases without mutating input', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('ldap://localhost');
    const values = Object.freeze({
        firstName: 'Alice',
        first: 'Ignored',
        lastName: 'Smith',
        last: 'Ignored',
        mail: 'canonical@example.com',
        email: 'alias@example.com',
        password: 'example',
    });
    let modifications;
    directory.searchStream = async function* () { yield { dn: 'cn=alice,dc=example' }; };
    Object.defineProperty(directory, 'client', { value: {
        modify: async (_dn, changes) => { modifications = changes.map(changePojo); },
    } });
    await directory.modifyUser('alice', values);
    assert.deepEqual(modifications.map((change) => [ change.modification.type, change.modification.values ]), [
        [ 'mail', [ 'canonical@example.com' ] ],
        [ 'givenName', [ 'Alice' ] ],
        [ 'sn', [ 'Smith' ] ],
        [ 'userPassword', [ 'example' ] ],
    ]);
    assert.deepEqual(Object.keys(values), [ 'firstName', 'first', 'lastName', 'last', 'mail', 'email', 'password' ]);
    for (const [ alias, attribute ] of [
        [ 'firstname', 'givenName' ],
        [ 'firstName', 'givenName' ],
        [ 'first', 'givenName' ],
        [ 'lastname', 'sn' ],
        [ 'lastName', 'sn' ],
        [ 'last', 'sn' ],
    ]) {
        await directory.modifyUser('alice', Object.freeze({ [alias]: 'value' }));
        assert.deepEqual(modifications.map((change) => change.modification.type), [ attribute ]);
    }
});

test('rejects ambiguous modifications and preserves the parent on rename', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('ldap://localhost', { baseDn: 'dc=example' });
    const calls = [];
    let matches = [ 'cn=alice,ou=one,dc=example', 'cn=alice,ou=two,dc=example' ];
    directory.searchStream = async function* (filter, options) {
        assert.equal(filter.value, 'alice');
        assert.deepEqual(options.attributes, [ '1.1' ]);
        for (const dn of matches) yield { dn };
    };
    Object.defineProperty(directory, 'client', { value: {
        modify: async (...args) => { calls.push([ 'modify', ...args ]); },
        modifyDN: async (...args) => { calls.push([ 'rename', ...args ]); },
    } });
    await assert.rejects(directory.modifyUser('alice', { cn: 'renamed' }), /ambiguous/);
    assert.deepEqual(calls, []);
    matches = matches.slice(0, 1);
    await directory.modifyUser('alice', { cn: 'renamed' });
    assert.deepEqual(calls[1], [ 'rename', matches[0], 'cn=renamed' ]);
});

test('findUnique returns only an unambiguous match', async () => {
    const { Lderp, LderpAmbiguousMatchError } = require('lderp');
    const directory = new Lderp('ldap://localhost');
    let matches = [];
    let delivered = 0;
    let closed = 0;
    directory.searchStream = async function* (filter) {
        assert.equal(filter.value, 'alice*');
        try {
            for (const dn of matches) {
                delivered++;
                yield { dn };
            }
        } finally {
            closed++;
        }
    };
    assert.equal(await directory.findUnique({ cn: 'alice*' }), null);
    matches = [ 'cn=alice,dc=example' ];
    assert.equal((await directory.findUnique({ cn: 'alice*' })).dn, matches[0]);
    matches.push('cn=alice,ou=other,dc=example', 'cn=alice,ou=third,dc=example');
    delivered = 0;
    await assert.rejects(directory.findUnique({ cn: 'alice*' }), LderpAmbiguousMatchError);
    assert.equal(delivered, 2);
    assert.equal(closed, 3);
    const searchError = new Error('incomplete search');
    directory.searchStream = async function* () {
        yield { dn: matches[0] };
        throw searchError;
    };
    await assert.rejects(directory.findUnique({ cn: 'alice*' }), searchError);
    const cancelError = new Error('abandon failed');
    let index = 0;
    directory.searchStream = () => ({
        next: async () => ({ done: false, value: { dn: matches[index++] } }),
        return: async () => { throw cancelError; },
    });
    await assert.rejects(directory.findUnique({ cn: 'alice*' }), cancelError);
});

test('removes LDAP attributes only for a unique user', async () => {
    const { LderpEdir, LderpAmbiguousMatchError } = require('lderp');
    const directory = new LderpEdir('ldap://localhost');
    let matches = [ 'cn=alice,dc=example' ];
    let searches = 0;
    const calls = [];
    directory.searchStream = async function* () {
        searches++;
        for (const dn of matches) yield { dn };
    };
    Object.defineProperty(directory, 'client', { value: {
        modify: async (...args) => { calls.push(args); },
    } });
    const attributes = Object.freeze([ 'mail', 'description;lang-en', 'description;lang-fr' ]);
    await directory.removeUserAttributes('alice', attributes);
    assert.equal(calls[0][0], matches[0]);
    assert.deepEqual(calls[0][1].map(changePojo), [
        { operation: 'delete', modification: { type: 'mail', values: [] } },
        { operation: 'delete', modification: { type: 'description;lang-en', values: [] } },
        { operation: 'delete', modification: { type: 'description;lang-fr', values: [] } },
    ]);
    for (const invalid of [
        [],
        [ '' ],
        [ 'mail)(cn' ],
        [ 'mail', 'MAIL' ],
        [ 'description;binary;lang-en', 'DESCRIPTION;LANG-EN;BINARY' ],
        [ null ],
    ]) {
        await assert.rejects(directory.removeUserAttributes('alice', invalid));
    }
    assert.equal(searches, 1);
    matches = [];
    await assert.rejects(directory.removeUserAttributes('alice', [ 'mail' ]), /could not be located/);
    matches = [ 'cn=alice,dc=example', 'cn=alice,ou=other,dc=example' ];
    await assert.rejects(directory.removeUserAttributes('alice', [ 'mail' ]), LderpAmbiguousMatchError);
    await assert.rejects(directory.removeUserAttributes('', [ 'mail' ]), /non-empty string/);
    assert.equal(calls.length, 1);
});

test('snapshots attributes before awaiting user lookup', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('ldap://localhost');
    let resolveSearch;
    let changes;
    directory.searchStream = async function* () {
        const users = await new Promise((resolve) => { resolveSearch = resolve; });
        yield* users;
    };
    Object.defineProperty(directory, 'client', { value: {
        modify: async (_dn, operations) => { changes = operations.map(changePojo); },
    } });
    const attributes = [ 'mail' ];
    const removing = directory.removeUserAttributes('alice', attributes);
    attributes.push('sn');
    resolveSearch([ { dn: 'cn=alice,dc=example' } ]);
    await removing;
    assert.deepEqual(changes.map((change) => change.modification.type), [ 'mail' ]);
});

test('removes selected attribute values for a unique user and snapshots inputs', async () => {
    const { LderpEdir, LderpAmbiguousMatchError } = require('lderp');
    const directory = new LderpEdir('ldap://localhost');
    let matches = [ { dn: 'cn=alice,dc=example' } ];
    let searches = 0;
    let resolveSearch;
    let changes;
    const failure = new Error('modify failed');
    let rejectModify = false;
    directory.searchStream = async function* () {
        searches++;
        if (resolveSearch === null) await new Promise((resolve) => { resolveSearch = resolve; });
        yield* matches;
    };
    Object.defineProperty(directory, 'client', { value: {
        modify: async (dn, change) => {
            if (rejectModify) throw failure;
            changes = [ dn, change ];
        },
    } });
    for (const [ attribute, values ] of [
        [ 'bad)(cn', [ 'x' ] ],
        [ 'mail', [] ],
        [ 'mail', [ null ] ],
        [ 'mail', Array(1) ],
        [ 'mail', 'x' ],
    ]) await assert.rejects(directory.removeUserAttributeValues('alice', attribute, values));
    assert.equal(searches, 0);
    resolveSearch = null;
    const binary = Buffer.from([ 0, 0xff ]);
    const values = [ 'one', binary ];
    const pending = directory.removeUserAttributeValues('alice', 'description', values);
    values[0] = 'changed';
    values.push('extra');
    binary.fill(1);
    resolveSearch();
    await pending;
    assert.equal(changes[0], matches[0].dn);
    assert.equal(changes[1].operation, 'delete');
    assert.equal(changes[1].modification.type, 'description');
    assert.deepEqual(changes[1].modification.values, [ Buffer.from('one'), Buffer.from([ 0, 0xff ]) ]);
    matches = [];
    await assert.rejects(directory.removeUserAttributeValues('alice', 'mail', [ 'one' ]), /could not be located/);
    matches = [ { dn: 'cn=a' }, { dn: 'cn=b' } ];
    await assert.rejects(directory.removeUserAttributeValues('alice', 'mail', [ 'one' ]), LderpAmbiguousMatchError);
    matches = [ { dn: 'cn=a' } ];
    rejectModify = true;
    await assert.rejects(directory.removeUserAttributeValues('alice', 'mail', [ 'one' ]), failure);
});

test('snapshots update arrays and buffers before awaiting user lookup', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('ldap://localhost');
    let resolveSearch;
    let changes;
    directory.searchStream = async function* () {
        const users = await new Promise((resolve) => { resolveSearch = resolve; });
        yield* users;
    };
    Object.defineProperty(directory, 'client', { value: {
        modify: async (_dn, operations) => { changes = operations.map(changePojo); },
    } });
    const binary = Buffer.from('abc');
    const single = Buffer.from('xyz');
    const descriptions = [ 'original', binary ];
    const modifying = directory.modifyUser('alice', { description: descriptions, photo: single });
    descriptions[0] = 'changed';
    descriptions.push('new');
    binary.fill(0x64);
    single.fill(0x65);
    resolveSearch([ { dn: 'cn=alice,dc=example' } ]);
    await modifying;
    assert.deepEqual(changes.map((change) => change.modification.values), [ [ 'original', 'abc' ], [ 'xyz' ] ]);
});

test('deletes only an unambiguous matched user by its actual DN', async () => {
    const { LderpEdir, LderpAmbiguousMatchError } = require('lderp');
    const directory = new LderpEdir('ldap://localhost', { baseDn: 'dc=example' });
    let matches = [ 'cn=alice,ou=people,dc=example' ];
    const deleted = [];
    directory.searchStream = async function* () {
        for (const dn of matches) yield { dn };
    };
    Object.defineProperty(directory, 'client', { value: {
        del: async (dn) => { deleted.push(dn); },
    } });
    await directory.deleteMatchedUser('alice');
    assert.deepEqual(deleted, matches);
    matches = [];
    await assert.rejects(directory.deleteMatchedUser('alice'), /could not be located/);
    matches = [ 'cn=alice,ou=one,dc=example', 'cn=alice,ou=two,dc=example' ];
    await assert.rejects(directory.deleteMatchedUser('alice'), LderpAmbiguousMatchError);
    assert.equal(deleted.length, 1);
});

test('reports rename failure only after successful attribute modification', async () => {
    const { LderpEdir, LderpPartialRenameError } = require('lderp');
    const directory = new LderpEdir('ldap://localhost');
    const renameFailure = new Error('rename failed');
    const modifyFailure = new Error('modify failed');
    let failure = null;
    let renames = 0;
    directory.searchStream = async function* () { yield { dn: 'cn=alice,ou=people,dc=example' }; };
    Object.defineProperty(directory, 'client', { value: {
        modify: async () => { if (failure) throw failure; },
        modifyDN: async () => { renames++; throw renameFailure; },
    } });
    await assert.rejects(directory.modifyUser('alice', { cn: 'bob' }), (error) => {
        assert.ok(error instanceof LderpPartialRenameError);
        assert.equal(error.attributesModified, true);
        assert.equal(error.dn, 'cn=alice,ou=people,dc=example');
        assert.equal(error.newRdn, 'cn=bob');
        assert.equal(error.cause, renameFailure);
        return true;
    });
    failure = modifyFailure;
    await assert.rejects(directory.modifyUser('alice', { cn: 'bob' }), modifyFailure);
    assert.equal(renames, 1);
});

test('preserves boolean-looking LDAP string values', () => {
    const { Lderp } = require('lderp');
    const directory = new Lderp('ldap://localhost');
    for (const value of [ 'TRUE', 'FALSE', 'true', 'false' ]) {
        assert.equal(directory._fixValue('cn', value), value);
    }
});

test('preserves per-search binary values and rejects unavailable raw bytes', async () => {
    const { Lderp } = require('lderp');
    let returned = Buffer.from([ 0xef, 0xbb, 0xbf, 0x61 ]);
    let options;
    const directory = new Lderp('ldap://localhost');
    Object.defineProperty(directory, 'client', { value: {
        search: async (_base, received) => {
            options = received;
            return { searchEntries: [ { dn: 'cn=alice', 'jpegPhoto;binary': returned } ], searchReferences: [] };
        },
    } });
    const values = await directory.search('(cn=alice)', {
        attributes: [ 'jpegPhoto;binary' ],
        explicitBufferAttributes: [ 'jpegPhoto' ],
    });
    assert.deepEqual(values[0]['jpegPhoto;binary'], returned);
    assert.notEqual(values[0]['jpegPhoto;binary'], returned);
    assert.ok(options.explicitBufferAttributes.includes('jpegPhoto;binary'));
    returned = 'decoded';
    await assert.rejects(directory.search('(cn=alice)', { explicitBufferAttributes: [ 'jpegPhoto' ] }), /Raw LDAP values are unavailable/);
});

test('fails safely if raw assertion identity is unavailable', async () => {
    const { LderpEdir } = require('lderp');
    const directory = new LderpEdir('ldap://localhost', { assertionIdentityAttribute: 'entryUUID' });
    let writes = 0;
    Object.defineProperty(directory, 'client', { value: {
        search: async () => ({
            searchEntries: [ { dn: 'cn=alice', cn: 'alice', entryuuid: 'decoded' } ],
            searchReferences: [],
        }),
        del: async () => { writes++; },
    } });
    await assert.rejects(directory.deleteMatchedUser('alice'), /Raw LDAP values are unavailable/);
    assert.equal(writes, 0);
});

test('escapes literal filter values while retaining explicit wildcards', async () => {
    const { LderpEdir } = require('lderp');
    const edir = new LderpEdir('ldap://localhost');
    const filters = [];
    Object.defineProperty(edir, 'client', { value: {
        search: async (_base, options) => {
            filters.push(options.filter);
            return searchResponse([]);
        },
    } });

    await edir.findUser('a*)(cn=*)\\\0');
    await edir.findUser('');
    await edir.findMail('a*b@example.com');
    await edir.find({ cn: 'a*b', uid: 'x(y)' });
    await edir.find();
    await edir.findAllEmailAddressless('a*b');
    await edir.find({ filter: '(cn=a*)' });
    assert.equal(filters[0].value, 'a*)(cn=*)\\\0');
    assert.equal(filters[1].value, '');
    assert.equal(filters[2].value, 'a*b@example.com');
    assert.deepEqual(filters[3].filters.map((filter) => [ filter.attribute, filter.value ]), [
        [ 'cn', 'a*b' ],
        [ 'uid', 'x(y)' ],
    ]);
    assert.equal(filters[4].constructor.name, 'PresenceFilter');
    assert.equal(filters[5].filters[0].initial, 'a*b');
    assert.equal(filters[5].filters[1].filter.any[0], '@');
    assert.equal(filters[6], '(cn=a*)');
    await assert.rejects(edir.find({ 'cn)(uid': 'alice' }), /Invalid LDAP attribute name/);
    edir.usernameAttribute = 'cn)(uid';
    await assert.rejects(edir.find(), /Invalid LDAP attribute name/);
});

test('escapes DN values without modifying LDAP attribute values', () => {
    const { LderpEdir } = require('lderp');
    const edir = new LderpEdir('ldap://localhost', { baseDn: 'dc=example' });
    const cn = 'a,b+c"d<e>f;g=h\0';
    assert.equal(edir.buildDn(cn), 'cn=a\\2cb\\2bc\\22d\\3ce\\3ef\\3bg\\3dh\\00,dc=example');
    assert.equal(edir.buildDn('#alice'), 'cn=\\23alice,dc=example');
    assert.equal(edir.buildUserEntry({ cn }).cn, cn);
    assert.equal(edir.buildDn(' leading'), 'cn=\\20leading,dc=example');
    assert.equal(edir.buildDn('a\\b'), 'cn=a\\5cb,dc=example');
});

test('forwards search options and propagates errors', async () => {
    const { LderpEdir } = require('lderp');
    const edir = new LderpEdir('ldap://localhost');
    let received;
    const failure = new Error('search failed');
    Object.defineProperty(edir, 'client', { value: {
        search: async (_base, options) => {
            received = options;
            if (options.filter === '(fail=1)') throw failure;
            return searchResponse([]);
        },
    } });
    await edir.search('(cn=alice)', { scope: 'one', timeLimit: 42, sizeLimit: 5, typesOnly: true });
    assert.deepEqual(received, {
        filter: '(cn=alice)',
        attributes: [],
        explicitBufferAttributes: [],
        scope: 'one',
        timeLimit: 42,
        sizeLimit: 5,
        returnAttributeValues: false,
    });
    await assert.rejects(edir.search('(fail=1)'), failure);
    await assert.rejects(edir.createUser({}), /CN must be a string/);
    edir.searchStream = async function* () {};
    await assert.rejects(edir.modifyUser('missing', { mail: 'a@example.com' }), /could not be located/);
});

test('rejects a zero search time limit before creating a client', async () => {
    const { Lderp } = require('lderp');
    const directory = new Lderp('not-a-valid-url');
    await assert.rejects(directory.search('(cn=alice)', { timeLimit: 0 }), /timeLimit: 0 is not supported/);
    await assert.rejects(directory.searchStream('(cn=alice)', { timeLimit: 0 }).next(), /timeLimit: 0 is not supported/);
});

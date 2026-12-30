const assert = require('node:assert/strict');
const test = require('node:test');
const { Lderp, LderpReferralError } = require('lderp');

function directoryWith(client) {
    const directory = new Lderp('ldap://localhost', { baseDn: 'dc=example' });
    Object.defineProperty(directory, 'client', { value: client });
    return directory;
}

function result(entries = [], references = []) {
    return { searchEntries: entries, searchReferences: references };
}

test('unpaged streams wait for the full result and forward search options', async () => {
    let resolveSearch;
    let received;
    const directory = directoryWith({
        search: async (base, options) => {
            received = { base, options };
            return new Promise((resolve) => { resolveSearch = resolve; });
        },
    });
    const iterator = directory.searchStream('(cn=*)', { scope: 'one', timeLimit: 42 });
    const pending = iterator.next();
    assert.equal(received.base, 'dc=example');
    assert.equal(received.options.scope, 'one');
    assert.equal(received.options.timeLimit, 42);
    resolveSearch(result([ { dn: 'cn=alice', cn: 'alice' }, { dn: 'cn=bob', cn: 'bob' } ]));
    assert.equal((await pending).value.cn, 'alice');
    assert.equal((await iterator.next()).value.cn, 'bob');
    assert.equal((await iterator.next()).done, true);
});

test('first and unique lookups preserve search errors and reject referrals for uniqueness', async () => {
    const error = new Error('incomplete search');
    const failed = directoryWith({ search: async () => { throw error; } });
    await assert.rejects(failed.findUser('alice'), error);
    await assert.rejects(failed.findUnique({ cn: 'alice' }), error);
    const directory = directoryWith({ search: async () => result([ { dn: 'cn=alice' } ], [ 'ldap://other.example' ]) });
    assert.equal((await directory.findUser('alice')).dn, 'cn=alice');
    await assert.rejects(directory.findUnique({ cn: 'alice' }), LderpReferralError);
});

test('paged streams snapshot the base and attributes and pause between pages', async () => {
    const calls = [];
    let closed = false;
    const directory = directoryWith({
        async *searchPaginated(base, options) {
            calls.push({ base, options });
            try {
                yield result([ { dn: 'cn=alice' }, { dn: 'cn=bob' } ]);
                yield result([ { dn: 'cn=carol' } ]);
            } finally {
                closed = true;
            }
        },
    });
    const attributes = [ 'cn' ];
    const iterator = directory.searchStream('(cn=*)', { paged: { pageSize: 2 }, attributes });
    assert.equal((await iterator.next()).value.dn, 'cn=alice');
    attributes[0] = 'mail';
    directory.baseDn = 'dc=changed';
    assert.equal((await iterator.next()).value.dn, 'cn=bob');
    assert.equal((await iterator.next()).value.dn, 'cn=carol');
    await iterator.return();
    assert.equal(calls[0].base, 'dc=example');
    assert.deepEqual(calls[0].options.attributes, [ 'cn' ]);
    assert.equal(closed, true);
});

test('paged searches reject references and invalid page sizes', async () => {
    const directory = directoryWith({
        async *searchPaginated() { yield result([ { dn: 'cn=alice' } ], [ 'ldap://other.example' ]); },
    });
    await assert.rejects(directory.search('(cn=*)', { paged: true }), LderpReferralError);
    for (const size of [ 0, -1, 0.5, NaN, Infinity, 2147483648, '2', null ]) {
        await assert.rejects(directory.search('(cn=*)', { paged: { pageSize: size } }), /pageSize/);
    }
});

test('abort rejects locally while an unpaged request continues', async () => {
    let resolveSearch;
    const directory = directoryWith({ search: () => new Promise((resolve) => { resolveSearch = resolve; }) });
    const controller = new AbortController();
    const reason = new Error('cancel search');
    const pending = directory.searchStream('(cn=*)', { signal: controller.signal }).next();
    controller.abort(reason);
    await assert.rejects(pending, reason);
    resolveSearch(result());
});

test('abort rejects locally while a paged request continues', async () => {
    let resolvePage;
    let closed = false;
    const directory = directoryWith({
        async *searchPaginated() {
            try {
                yield await new Promise((resolve) => { resolvePage = resolve; });
            } finally {
                closed = true;
            }
        },
    });
    const controller = new AbortController();
    const pending = directory.searchStream('(cn=*)', { paged: true, signal: controller.signal }).next();
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    resolvePage(result());
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closed, true);
});

test('already aborted searches do not create a client', async () => {
    const directory = new Lderp('not-a-valid-url');
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(directory.searchStream('(cn=*)', { signal: controller.signal }).next(), { name: 'AbortError' });
});

test('late search errors after local cancellation are logged', async () => {
    let rejectSearch;
    const messages = [];
    const directory = new Lderp('ldap://localhost', {}, { error: (message) => messages.push(message) });
    Object.defineProperty(directory, 'client', { value: {
        search: () => new Promise((_resolve, reject) => { rejectSearch = reject; }),
    } });
    const controller = new AbortController();
    const pending = directory.searchStream('(cn=*)', { signal: controller.signal }).next();
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    rejectSearch(new Error('late failure'));
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(messages[0], /late failure/);
});

test('rejects unsupported alias dereferencing and multiple URLs', async () => {
    const directory = new Lderp([ 'ldap://one', 'ldap://two' ]);
    await assert.rejects(directory.search('(cn=*)', { derefAliases: 'always' }), /only never is supported/);
    await assert.rejects(directory.search('(cn=*)'), /exactly one LDAP URL/);
});

const assert = require('node:assert/strict');
const test = require('node:test');
const { Lderp, LderpAd, LderpEdir } = require('lderp');

function required(name) {
    const value = process.env[name];
    if (!value) throw new Error(`${ name } is required for directory integration tests`);
    return value;
}

test('bind and search against a configured directory', { timeout: 30000 }, async () => {
    const profile = required('LDERP_TEST_PROFILE');
    const directories = { openldap: Lderp, ad: LderpAd, edir: LderpEdir };
    if (!Object.hasOwn(directories, profile)) {
        throw new Error('LDERP_TEST_PROFILE must be openldap, ad, or edir');
    }

    const url = required('LDERP_TEST_URL');
    const baseDn = required('LDERP_TEST_BASE_DN');
    const bindDn = required('LDERP_TEST_BIND_DN');
    const password = required('LDERP_TEST_BIND_PASSWORD');
    const username = required('LDERP_TEST_USERNAME');
    const expectedDn = required('LDERP_TEST_USER_DN');
    const usernameAttribute = process.env.LDERP_TEST_USERNAME_ATTRIBUTE;
    const timeout = Number(process.env.LDERP_TEST_TIMEOUT_MS || 5000);
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 10000) {
        throw new Error('LDERP_TEST_TIMEOUT_MS must be an integer between 1 and 10000');
    }

    const Directory = directories[profile];
    const directory = new Directory(url, { baseDn, usernameAttribute, timeout });
    try {
        await directory.bindAsUser(bindDn, password);
        assert.equal(directory.connected, true);
        const user = await directory.findUser(username);
        assert.ok(user, 'The fixture user was not found');
        assert.equal(user.dn, expectedDn);

        const matches = await directory.find({ [directory.usernameAttribute]: username });
        assert.ok(matches.some((entry) => entry.dn === expectedDn), 'The fixture user was not returned by find()');
    } finally {
        await directory.destroy();
    }
});

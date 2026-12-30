const assert = require('node:assert/strict');
const { execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

test('packed package works for installed CJS, ESM, and TypeScript consumers', { timeout: 120000 }, async () => {
    const npm = process.env.npm_execpath;
    assert.ok(npm, 'Run this test using npm run test:package');
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lderp-package-'));
    const runNpm = (args, cwd) => execFileSync(process.execPath, [ npm, ...args ], { cwd, encoding: 'utf8' });
    try {
        const [ pack ] = JSON.parse(runNpm([ 'pack', '--ignore-scripts', '--json', '--pack-destination', temp ], path.join(__dirname, '..')));
        assert.ok(pack.files.some((file) => file.path === 'API.md'));
        const tarball = path.join(temp, pack.filename);
        fs.writeFileSync(path.join(temp, 'package.json'), '{"private":true}\n');
        runNpm([ 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', tarball ], temp);
        const checkLdap = `
            async function check() {
                const directory = new Lderp(process.env.LDAP_URL, { baseDn: 'dc=example,dc=com' });
                try {
                    await directory.bindAsUser('cn=alice,dc=example,dc=com', 'secret');
                    const entry = await directory.findUser('alice');
                    assert.equal(entry.dn, 'cn=alice,dc=example,dc=com');
                    assert.equal(entry.mail, 'alice@example.com');
                    assert.ok(new LderpReferralError() instanceof Error);
                } finally {
                    await directory.destroy();
                }
            }
        `;
        fs.writeFileSync(path.join(temp, 'consumer.cjs'), `
            const assert = require('node:assert/strict');
            const { Lderp, LderpReferralError } = require('lderp');
            ${ checkLdap }
            check().catch((error) => { console.error(error); process.exitCode = 1; });
        `);
        fs.writeFileSync(path.join(temp, 'consumer.mjs'), `
            import assert from 'node:assert/strict';
            import { Lderp, LderpReferralError } from 'lderp';
            ${ checkLdap }
            await check();
        `);
        const types = `
            import { LderpAd, LderpEdir, LderpPartialRenameError, LderpAmbiguousMatchError, LderpReferralError,
                type LdapEntry, type LderpEdirOptions, type LderpSearchStreamOptions } from 'lderp';
            const options: LderpSearchStreamOptions = { signal: new AbortController().signal };
            const validHost = new LderpAd(['ldap://localhost']);
            validHost.search('(cn=*)', { derefAliases: 'never' });
            validHost.search('(cn=*)', { derefAliases: 0 });
            // @ts-expect-error multi-host arrays are unsupported
            new LderpAd(['ldap://one', 'ldap://two']);
            // @ts-expect-error dereferencing aliases is unsupported
            validHost.search('(cn=*)', { derefAliases: 'always' });
            const entries: AsyncGenerator<{ dn: string }> = new LderpAd('ldap://localhost').searchStream('(cn=*)', options);
            const edirOptions: LderpEdirOptions = { assertionIdentityAttribute: 'entryUUID', binaryAttributes: [ 'jpegPhoto' ] };
            const directory = new LderpEdir('ldap://localhost', edirOptions);
            const entry: Promise<LdapEntry | null> = directory.findUnique({ cn: 'alice' });
            const removal: Promise<void> = directory.removeUserAttributes('alice', ['mail']);
            const valueRemoval: Promise<void> = directory.removeUserAttributeValues('alice', 'mail', ['a@example.com', Buffer.from('x')]);
            const deletion: Promise<void> = directory.deleteMatchedUser('alice');
            function handle(error: unknown) {
                if (error instanceof LderpPartialRenameError) return error.cause;
                return error instanceof LderpAmbiguousMatchError || error instanceof LderpReferralError;
            }
            void entries;
            void entry;
            void removal;
            void valueRemoval;
            void deletion;
            void handle;
        `;
        fs.writeFileSync(path.join(temp, 'consumer.cts'), types);
        fs.writeFileSync(path.join(temp, 'consumer.mts'), types);
        execFileSync(process.execPath, [
            require.resolve('typescript/bin/tsc'),
            '--noEmit',
            '--strict',
            '--target',
            'ES2022',
            '--module',
            'NodeNext',
            '--moduleResolution',
            'NodeNext',
            'consumer.cts',
            'consumer.mts',
        ], { cwd: temp, stdio: 'pipe' });
        const ldap = await import('ldapjs-promise');
        const server = ldap.createServer();
        const baseDn = 'dc=example,dc=com';
        server.bind(baseDn, (req, res, next) => {
            if (req.credentials !== 'secret') return next(new ldap.InvalidCredentialsError());
            res.end();
            return next();
        });
        server.search(baseDn, (req, res, next) => {
            const user = { cn: 'alice', mail: 'alice@example.com' };
            if (req.filter.matches(user)) res.send({ dn: `cn=alice,${ baseDn }`, attributes: user });
            res.end();
            return next();
        });
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        try {
            for (const consumer of [ 'consumer.cjs', 'consumer.mjs' ]) {
                await execFileAsync(process.execPath, [ consumer ], {
                    cwd: temp,
                    env: { ...process.env, LDAP_URL: server.url },
                    timeout: 10000,
                });
            }
        } finally {
            await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        }
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
});

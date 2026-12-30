// Copyright (c) 2014-2026 by Beardon Services, Inc.

import _ from 'lodash';
import { Ber, BerWriter, Control } from 'ldapts';
import { Lderp } from './Lderp.js';
import { andFilter, containsFilter, equalityFilter, normalizeAttributeDescription, notFilter, prefixFilter, validateAttribute } from './filters.js';
import type { LderpHost, LderpOptions, Logger, UserValues } from './Lderp.js';

export interface LderpEdirOptions extends LderpOptions {
    assertionIdentityAttribute?: string;
}

class AssertionControl extends Control {
    #filter: Buffer;

    constructor(attribute: string, identity: Buffer) {
        super('1.3.6.1.1.12', { critical: true });
        const writer = new BerWriter();
        equalityFilter(attribute, identity).write(writer);
        this.#filter = writer.buffer;
    }

    protected override writeControl(writer: BerWriter) {
        writer.writeBuffer(this.#filter, Ber.OctetString);
    }
}

export class LderpPartialRenameError extends Error {
    readonly attributesModified = true;
    readonly dn: string;
    readonly newRdn: string;

    constructor(dn: string, newRdn: string, cause: unknown) {
        super('Attributes were modified, but the rename did not complete successfully', { cause });
        this.name = 'LderpPartialRenameError';
        this.dn = dn;
        this.newRdn = newRdn;
    }
}

export class LderpEdir extends Lderp<[UserValues]> {

    #zombie: { dn: string; username: string; password: string };
    #assertionIdentityAttribute: string | undefined;

    constructor(host: LderpHost, options?: LderpEdirOptions, logger?: Logger | null) {
        options = options || { };
        if (options.assertionIdentityAttribute !== undefined) validateAttribute(options.assertionIdentityAttribute);
        super(host, options, logger);
        this.name = 'lderp-edir';
        this.#assertionIdentityAttribute = options.assertionIdentityAttribute;
        this.#zombie = {
            dn: options.zombieDn || this.baseDn,
            username: options.zombieUsername || '',
            password: options.zombiePassword || '',
        };
    }

    async bindAsZombie(zombieUsername?: string, zombiePassword?: string, zombieDn?: string) {
        return this.bindAsUser(this.buildDn((zombieUsername || this.#zombie.username), (zombieDn || this.#zombie.dn)), zombiePassword || this.#zombie.password);
    }

    #buildRdn(cn: string) {
        const escaped = this._escapeCn(cn);
        if (escaped === null) throw new TypeError('CN must be a string');
        return `cn=${ escaped }`;
    }

    buildDn(cn: string, baseDn = this.baseDn) {
        return `${ this.#buildRdn(cn) },${ baseDn }`;
    }

    #buildObjectClass() {
        return [
            'inetOrgPerson',
            'organizationalPerson',
            'Person',
            'ndsLoginProperties',
            'Top'
        ];
    }

    buildUserEntry(values: UserValues) {
        if (!_.isObject(values)) throw new Error('Options must be an object');
        if (!_.isString(values.cn)) throw new Error('CN must be a string');
        const entry = _.clone(values);
        entry.objectClass = this.#buildObjectClass();
        entry.uid = entry.cn;
        return entry;
    }

    async createUser(values: UserValues): Promise<void> {
        if (!_.isObject(values)) throw new Error('Values must be an object');
        if (!_.isString(values.cn)) throw new Error('CN must be a string');
        return this._createUser(this.buildDn(values.cn), values);
    }

    async deleteUser(cn: string) {
        return super.deleteUser(this.buildDn(cn));
    }

    async findAllEmailAddressless(startsWith: string) {
        return this.search(andFilter([
            prefixFilter('cn', startsWith),
            notFilter(containsFilter('cn', '@')),
        ]));
    }

    _fixValue(type: string, value: unknown): unknown {
        value = super._fixValue(type, value);
        switch (type.toLowerCase()) {
            case 'logintime': return this._fixGeneralizedTime(value);
        }
        return value;
    }

    async #findUserForModification(cn: string) {
        if (typeof cn !== 'string' || cn.length === 0) throw new TypeError('Username must be a non-empty string');
        const filter = equalityFilter(this.usernameAttribute, cn);
        if (this.#assertionIdentityAttribute) {
            const user = await this._findUniqueWithIdentity(filter, this.#assertionIdentityAttribute);
            if (!user) throw new Error('User could not be located');
            return { dn: user.dn, control: new AssertionControl(this.#assertionIdentityAttribute, user.identity) };
        }
        const user = await this._findUnique(filter, { attributes: [ '1.1' ] });
        if (!user) throw new Error('User could not be located');
        return { dn: user.dn, control: undefined };
    }

    async deleteMatchedUser(cn: string): Promise<void> {
        const user = await this.#findUserForModification(cn);
        return this.client.del(user.dn, ...(user.control ? [ user.control ] : []));
    }

    async removeUserAttributes(cn: string, attributes: readonly string[]): Promise<void> {
        if (!Array.isArray(attributes) || attributes.length === 0) {
            throw new TypeError('At least one LDAP attribute is required');
        }
        const names = [ ...attributes ];
        const seen = new Set<string>();
        for (const attribute of names) {
            validateAttribute(attribute);
            const name = normalizeAttributeDescription(attribute);
            if (seen.has(name)) throw new TypeError('LDAP attributes must be unique');
            seen.add(name);
        }
        const user = await this.#findUserForModification(cn);
        const changes = names.map((attribute) =>
            this.buildLdapChangeObject('delete', { type: attribute, values: [] }));
        return this.client.modify(user.dn, changes, ...(user.control ? [ user.control ] : []));
    }

    async removeUserAttributeValues(cn: string, attribute: string, values: readonly (string | Buffer)[]): Promise<void> {
        validateAttribute(attribute);
        if (!Array.isArray(values) || values.length === 0) {
            throw new TypeError('At least one string or Buffer LDAP attribute value is required');
        }
        const snapshot = Array.from(values, (value) => {
            if (typeof value !== 'string' && !Buffer.isBuffer(value)) {
                throw new TypeError('At least one string or Buffer LDAP attribute value is required');
            }
            return Buffer.isBuffer(value) ? Buffer.from(value) : value;
        });
        const user = await this.#findUserForModification(cn);
        const change = this.buildLdapChangeObject('delete', { type: attribute, values: snapshot });
        return this.client.modify(user.dn, change, ...(user.control ? [ user.control ] : []));
    }

    async modifyUser(cn: string, values?: UserValues) {
        values = _.mapValues(values, (value) => {
            if (Buffer.isBuffer(value)) return Buffer.from(value);
            if (Array.isArray(value)) {
                if (value.length === 0) throw new TypeError('Empty attribute arrays are not allowed; use removeUserAttributes()');
                return value.map((item) => Buffer.isBuffer(item) ? Buffer.from(item) : item);
            }
            return value;
        });
        const newCn = values.cn || values.username || null;
        if (newCn !== null && typeof newCn !== 'string') throw new TypeError('CN must be a string');
        const newRdn = newCn ? this.#buildRdn(newCn) : null;
        values.uid = values.uid || newCn || null; // keeping UID and CN in sync
        values.givenName = values.givenName || values.firstname || values.firstName || values.first || null;
        values.mail = values.mail || values.email || null;
        values.sn = values.sn || values.lastname || values.lastName || values.last || null;
        values.userPassword = values.userPassword || values.password || null;
        values = _.omitBy(_.omit(values, [
            'cn',
            'username',
            'firstname',
            'firstName',
            'first',
            'email',
            'lastname',
            'lastName',
            'last',
            'password',
        ]), _.isNull);
        if (_.isEmpty(values)) throw new TypeError('At least one attribute change is required');
        const seen = new Set<string>(newRdn ? [ 'cn' ] : []);
        for (const [ attribute, value ] of Object.entries(values)) {
            validateAttribute(attribute);
            const name = normalizeAttributeDescription(attribute);
            if (seen.has(name)) throw new TypeError('LDAP attributes must be unique');
            seen.add(name);
            if (value === undefined) throw new TypeError(`LDAP attribute ${ attribute } cannot be undefined`);
        }
        const buildLdapChangeObject = this.buildLdapChangeObject;
        const buildLdapModificationObject = this.buildLdapModificationObject;
        const changes = _.map(values, function (value, key) {
            const modification = buildLdapModificationObject(key, value);
            return buildLdapChangeObject('replace', modification);
        });
        const user = await this.#findUserForModification(cn);
        const result = await this.client.modify(user.dn, changes, ...(user.control ? [ user.control ] : []));
        if (!newRdn) return result;
        try {
            await this.client.modifyDN(user.dn, newRdn, ...(user.control ? [ user.control ] : []));
        } catch (error) {
            throw new LderpPartialRenameError(user.dn, newRdn, error);
        }
        return result;
    }

}

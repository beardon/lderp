// Copyright (c) 2014-2026 by Beardon Services, Inc.

import _ from 'lodash';
import { DateTime } from 'luxon';
import { Attribute, Change, Client, type ClientOptions, type Entry, type SearchOptions } from 'ldapts';
import { andFilter, equalityFilter, normalizeAttributeDescription, presenceFilter, validateAttribute } from './filters.js';

export interface Logger {
    error(message: string): void;
}

export interface LderpOptions {
    client?: Partial<ClientOptions>;
    baseDn?: string;
    defaultAttributes?: string[];
    binaryAttributes?: readonly string[];
    usernameAttribute?: string;
    timeout?: number;
    zombieUsername?: string;
    zombiePassword?: string;
    zombieDn?: string;
}

export type UserValues = Record<string, unknown>;
export type LdapEntry = Record<string, unknown> & { dn: string };
export type FilterValue = string | number | boolean;
export type LderpHost = string | [string];
export type LderpSearchOptions = Omit<SearchOptions, 'filter' | 'attributes' | 'paged' | 'derefAliases'> & {
    attributes?: string | string[];
    paged?: boolean | { pageSize?: number; pagePause?: boolean };
    typesOnly?: boolean;
    derefAliases?: 0 | 'never';
};
export type LderpSearchStreamOptions = LderpSearchOptions & { signal?: AbortSignal };
export type LderpSearchFilter = NonNullable<SearchOptions['filter']>;

const uniqueLookup = Symbol('uniqueLookup');
const identityLookup = Symbol('identityLookup');
const identityValues = Symbol('identityValues');

type InternalSearchOptions = LderpSearchStreamOptions & {
    [uniqueLookup]?: boolean;
    [identityLookup]?: string;
};
type IdentityEntry = LdapEntry & { [identityValues]?: Buffer[] };

function ldapAttribute(type: string, values: unknown[]): Attribute {
    values = Array.from(values);
    if (!values.every((value) => typeof value === 'string' || Buffer.isBuffer(value))) {
        throw new TypeError(`LDAP attribute ${ type } values must be strings or Buffers`);
    }
    if (values.every((value) => typeof value === 'string')) return new Attribute({ type, values });
    const bytes = values.map((value) => typeof value === 'string' ? Buffer.from(value) : Buffer.from(value));
    return new Attribute({ type, values: bytes });
}

export class LderpAmbiguousMatchError extends Error {
    constructor() {
        super('LDAP lookup is ambiguous');
        this.name = 'LderpAmbiguousMatchError';
    }
}

export class LderpReferralError extends Error {
    constructor() {
        super('LDAP search returned a referral; results may be incomplete');
        this.name = 'LderpReferralError';
    }
}

export class Lderp<CreateArgs extends [string, UserValues] | [UserValues] = [string, UserValues]> {

    #client: Client | null = null;
    #binaryAttributes: Set<string>;
    #binaryAttributeNames: string[];
    name: string;
    clientOptions: Partial<ClientOptions>;
    host: LderpHost;
    baseDn: string;
    defaultAttributes: string[];
    usernameAttribute: string;
    logger: Logger | null;
    timeout: number;

    constructor(host: LderpHost, options?: LderpOptions, logger?: Logger | null) {
        options = options || { };
        if (options.binaryAttributes !== undefined && !Array.isArray(options.binaryAttributes)) {
            throw new TypeError('binaryAttributes must be an array of LDAP attribute descriptions');
        }
        this.#binaryAttributes = new Set();
        this.#binaryAttributeNames = [];
        for (const attribute of options.binaryAttributes ?? []) {
            validateAttribute(attribute);
            this.#binaryAttributes.add(normalizeAttributeDescription(attribute));
            this.#binaryAttributeNames.push(attribute);
        }
        this.name = 'lderp';
        this.clientOptions = options.client || { };
        this.host = host;
        this.baseDn = options.baseDn || '';
        this.defaultAttributes = options.defaultAttributes || [ ];
        this.usernameAttribute = options.usernameAttribute || 'cn';
        this.logger = logger || null;
        this.timeout = options.timeout ?? (1000 * 60 * 10); // ten minutes
    }

    get client(): Client {
        if (!this.#client) {
            const host = this.clientOptions.url ?? this.host;
            if (Array.isArray(host) && host.length !== 1) throw new Error('ldapts requires exactly one LDAP URL');
            this.#client = new Client({
                ...this.clientOptions,
                url: Array.isArray(host) ? host[0] : host,
                timeout: this.clientOptions.timeout ?? this.timeout,
            });
        }
        return this.#client;
    }

    get connected() {
        return this.#client?.isConnected ?? false;
    }

    async bindAsUser(dn: string, password: string) {
        return this.client.bind(dn, password);
    }

    buildDn(username: string, baseDn?: string): string {
        throw new Error('Lderp#buildDn must be overridden by subclass');
    }

    #buildFilterFromWhere(where: Record<string, FilterValue>) {
        const filters = _.map(where, function (value, key) {
            return equalityFilter(key, value);
        });
        return filters.length > 1 ? andFilter(filters) : filters[0];
    }

    buildLdapChangeObject(operation: string, modification: { type: string; values: unknown[] }): Change {
        if (operation !== 'add' && operation !== 'delete' && operation !== 'replace') throw new TypeError('Invalid LDAP change operation');
        return new Change({ operation, modification: ldapAttribute(modification.type, modification.values) });
    }

    buildLdapModificationObject(type: string, values: unknown) {
        return { type, values: _.isArray(values) ? values : [ values ] }
    }

    #buildMailFilter(mail: string) {
        return equalityFilter('mail', mail);
    }

    buildUserEntry(values: UserValues): UserValues {
        throw new Error('Lderp#buildUserEntry must be overridden by subclass');
    }

    #buildUserFilter(username: string) {
        return equalityFilter(this.usernameAttribute, username);
    }

    async createUser(...args: CreateArgs): Promise<void> {
        const [ dn, values ] = args;
        if (!_.isString(dn)) throw new Error('DN must be a string');
        if (!_.isObject(values)) throw new Error('Values must be an object');
        return this._createUser(dn, values);
    }

    protected async _createUser(dn: string, values: UserValues): Promise<void> {
        if (!_.isString(dn)) throw new Error('DN must be a string');
        if (!_.isObject(values)) throw new Error('Values must be an object');
        const entry = this.buildUserEntry(values);
        const attributes = Object.entries(entry).map(([ type, value ]) => ldapAttribute(type, Array.isArray(value) ? value : [ value ]));
        return this.client.add(dn, attributes);
    }

    async deleteUser(dn: string) {
        return this.client.del(dn);
    }

    async destroy() {
        return this.#client?.unbind();
    }

    _escapeCn(cn: string) {
        if (!_.isString(cn)) return null;
        // eslint-disable-next-line no-control-regex -- LDAP DN control characters must be escaped.
        return cn.replace(/[\x00-\x1f",+\\<>;=]|^ | $|^#/g, (char) =>
            `\\${ char.charCodeAt(0).toString(16).padStart(2, '0') }`);
    }

    #findFilter(where?: Record<string, FilterValue>): LderpSearchFilter {
        if (_.isEmpty(where)) return presenceFilter(this.usernameAttribute);
        if (where.filter) {
            if (typeof where.filter !== 'string') throw new TypeError('Filter must be a string');
            return where.filter;
        }
        return this.#buildFilterFromWhere(where);
    }

    async find(where?: Record<string, FilterValue>) {
        return this.search(this.#findFilter(where));
    }

    protected async _findUnique(filter: LderpSearchFilter, options?: LderpSearchOptions): Promise<LdapEntry | null> {
        if (options?.paged) {
            throw new Error('Paged unique lookups are not supported');
        }
        const streamOptions = { ...options, [uniqueLookup]: true };
        const iterator = this.searchStream(filter, streamOptions);
        const first = await iterator.next();
        if (first.done) return null;
        const second = await iterator.next();
        if (second.done) return first.value;
        await iterator.return(undefined);
        throw new LderpAmbiguousMatchError();
    }

    protected async _findUniqueWithIdentity(filter: LderpSearchFilter, attribute: string): Promise<{ dn: string; identity: Buffer } | null> {
        const options: InternalSearchOptions = { attributes: [ attribute ], [identityLookup]: attribute };
        const entry: IdentityEntry | null = await this._findUnique(filter, options);
        if (!entry) return null;
        const values = entry[identityValues];
        if (!values || values.length !== 1 || values[0].length === 0) {
            throw new Error('Matched user must have exactly one non-empty assertion identity value');
        }
        return { dn: entry.dn, identity: values[0] };
    }

    async findUnique(where?: Record<string, FilterValue>): Promise<LdapEntry | null> {
        return this._findUnique(this.#findFilter(where));
    }

    async #findFirst(filter: LderpSearchFilter): Promise<LdapEntry | null> {
        let first: LdapEntry | null = null;
        for await (const entry of this.searchStream(filter)) {
            if (!first) first = entry;
        }
        return first;
    }

    async findMail(mail: string) {
        return this.#findFirst(this.#buildMailFilter(mail));
    }

    async findUser(username: string) {
        return this.#findFirst(this.#buildUserFilter(username));
    }

    _fixGeneralizedTime(generalizedTime: unknown) {
        if (!_.isString(generalizedTime)) return generalizedTime;
        const isoString = generalizedTime.replace(
            /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d+))?([Zz]|(?:[+-]\d{2}\d{2}))$/,
            (_, y, m, d, hh, mm, ss, ms, tz) => {
                const formattedMs = ms ? `.${ms}` : '';
                const formattedTz = (tz.toUpperCase() === 'Z') ? 'Z' : `${ tz.slice(0, 3) }:${ tz.slice(3) }`;
                return `${ y }-${ m }-${ d }T${ hh }:${ mm }:${ ss }${ formattedMs }${ formattedTz }`;
            }
        );
        const isoLuxon = DateTime.fromISO(isoString, { zone: 'utc' });
        return (_.isObject(isoLuxon) && isoLuxon.isValid) ? isoLuxon.toJSDate() : generalizedTime;
    }

    _fixValue(type: string, value: unknown): unknown {
        switch (type.toLowerCase()) {
            case 'createtimestamp': return this._fixGeneralizedTime(value);
        }
        return value;
    }

    #isBinaryAttribute(name: string): boolean {
        const normalized = normalizeAttributeDescription(name);
        return this.#binaryAttributes.has(normalized) || this.#binaryAttributes.has(normalized.split(';')[0]);
    }

    #formatEntry(entry: Entry, identityAttribute?: string, additionalBinary: readonly string[] = []): IdentityEntry {
        if (typeof entry.dn !== 'string') throw new Error('LDAP entry has an invalid DN');
        const formatted: IdentityEntry = { dn: entry.dn };
        for (const [ type, raw ] of Object.entries(entry)) {
            if (type === 'dn') continue;
            if (type.toLowerCase() === 'dn') throw new Error('LDAP entry contains an attribute that conflicts with its DN');
            const name = normalizeAttributeDescription(type);
            const binary = this.#isBinaryAttribute(type) || additionalBinary.some((item) => {
                const normalized = normalizeAttributeDescription(item);
                return normalized === name || normalized === name.split(';')[0];
            });
            const identity = identityAttribute !== undefined &&
                normalizeAttributeDescription(type) === normalizeAttributeDescription(identityAttribute);
            const values = Array.isArray(raw) ? raw : [ raw ];
            if ((binary || identity) && !values.every(Buffer.isBuffer)) {
                throw new Error(`Raw LDAP values are unavailable for binary attribute ${ type }`);
            }
            if (identity) formatted[identityValues] = values.map((value) => Buffer.from(value));
            const converted = values.map((value) => {
                if (binary) return Buffer.from(value);
                return this._fixValue(type, Buffer.isBuffer(value) ? value.toString('utf8') : value);
            });
            formatted[type] = converted.length > 1 ? converted : converted[0];
        }
        return formatted;
    }

    async getPersonalNameByUsername(username: string) {
        const entry = await this.findUser(username);
        if (!entry) return null;
        const value = (name: string) => {
            const key = Object.hasOwn(entry, name) ? name : Object.keys(entry).find((key) => key.toLowerCase() === name.toLowerCase());
            return key === undefined ? undefined : entry[key];
        };
        return { first: value('givenName'), last: value('sn') };
    }

    #searchOptions(filter: LderpSearchFilter, options: LderpSearchOptions, identityAttribute?: string): SearchOptions {
        const { attributes, paged, typesOnly, derefAliases, explicitBufferAttributes, ...rest } = options;
        if (rest.timeLimit === 0) throw new RangeError('timeLimit: 0 is not supported by this wrapper');
        if (derefAliases !== undefined && derefAliases !== 0 && derefAliases !== 'never') {
            throw new Error('ldapts does not forward derefAliases; only never is supported');
        }
        const selection = attributes ?? this.defaultAttributes;
        const selected = typeof selection === 'string' ? [ selection ] : [ ...selection ];
        const binaryNames = [ ...this.#binaryAttributeNames, ...(explicitBufferAttributes ?? []) ];
        if (identityAttribute) binaryNames.push(identityAttribute);
        for (const name of selected) {
            const normalized = normalizeAttributeDescription(name);
            if (this.#isBinaryAttribute(name) || binaryNames.some((item) => {
                const configured = normalizeAttributeDescription(item);
                return configured === normalized || configured === normalized.split(';')[0];
            })) binaryNames.push(name);
        }
        const paging = typeof paged === 'object' ? paged : undefined;
        if (paging?.pageSize !== undefined &&
            (!Number.isInteger(paging.pageSize) || paging.pageSize <= 0 || paging.pageSize > 2147483647)) {
            throw new RangeError('pageSize must be an integer between 1 and 2147483647');
        }
        return {
            ...rest,
            filter,
            attributes: selected,
            explicitBufferAttributes: binaryNames,
            scope: rest.scope ?? 'sub',
            timeLimit: rest.timeLimit ?? 600,
            ...(typesOnly === undefined ? {} : { returnAttributeValues: !typesOnly }),
            ...(paged ? { paged: paging?.pageSize === undefined ? true : { pageSize: paging.pageSize } } : {}),
        };
    }

    async search(filter: LderpSearchFilter, options?: LderpSearchOptions) {
        const entries: LdapEntry[] = [];
        for await (const entry of this.searchStream(filter, options)) entries.push(entry);
        return entries;
    }

    async #waitForSearch<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
        if (!signal) return pending;
        if (signal.aborted) {
            void pending.catch((error: unknown) => this.#logLateSearchError(error));
            signal.throwIfAborted();
        }
        let abort: () => void = () => {};
        const aborted = new Promise<never>((_resolve, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) abort();
        });
        try {
            return await Promise.race([ pending, aborted ]);
        } catch (error) {
            if (signal.aborted) {
                void pending.catch((lateError: unknown) => this.#logLateSearchError(lateError));
            }
            throw error;
        } finally {
            signal.removeEventListener('abort', abort);
        }
    }

    #logLateSearchError(error: unknown): void {
        if (this.logger) this.logger.error(`LDAP search error after cancellation: ${ error }`);
        else console.error('LDAP search error after cancellation:', error);
    }

    async *searchStream(filter: LderpSearchFilter, options?: LderpSearchStreamOptions): AsyncGenerator<LdapEntry> {
        const { signal, [uniqueLookup]: unique, [identityLookup]: identityAttribute, ...ldapOptions } =
            (options ?? {}) as InternalSearchOptions;
        signal?.throwIfAborted();
        const searchOptions = this.#searchOptions(filter, ldapOptions, identityAttribute);
        const additionalBinary = [ ...(ldapOptions.explicitBufferAttributes ?? []) ];
        const baseDn = this.baseDn;
        const client = this.client;
        if (!searchOptions.paged) {
            const result = await this.#waitForSearch(client.search(baseDn, searchOptions), signal);
            if (unique && result.searchReferences.length) throw new LderpReferralError();
            for (const entry of result.searchEntries) {
                signal?.throwIfAborted();
                yield this.#formatEntry(entry, identityAttribute, additionalBinary);
            }
            return;
        }
        const iterator = client.searchPaginated(baseDn, searchOptions);
        let inFlight = false;
        try {
            while (true) {
                signal?.throwIfAborted();
                const next = iterator.next();
                inFlight = true;
                void next.then(() => { inFlight = false; }, () => { inFlight = false; });
                const page = await this.#waitForSearch(next, signal);
                if (page.done) return;
                if (page.value.searchReferences.length) throw new LderpReferralError();
                for (const entry of page.value.searchEntries) {
                    signal?.throwIfAborted();
                    yield this.#formatEntry(entry, identityAttribute, additionalBinary);
                }
            }
        } finally {
            const closing = iterator.return(undefined);
            if (inFlight) {
                void closing.catch((error: unknown) => this.#logLateSearchError(error));
            } else {
                await closing;
            }
        }
    }

    async unbind() {
        return this.#client?.unbind();
    }

}

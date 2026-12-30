import { AndFilter, EqualityFilter, NotFilter, PresenceFilter, SubstringFilter, type Filter } from 'ldapts';

export type LdapFilter = Filter;

export function validateAttribute(attribute: string): void {
    if (typeof attribute !== 'string' || !/^(?:[a-z][a-z0-9-]*|\d+(?:\.\d+)+)(?:;[a-z0-9-]+)*$/i.test(attribute)) {
        throw new Error('Invalid LDAP attribute name');
    }
}

export function normalizeAttributeDescription(attribute: string): string {
    const [ type, ...options ] = attribute.toLowerCase().split(';');
    return [ type, ...options.sort() ].join(';');
}

export function equalityFilter(attribute: string, value: string | number | boolean | Buffer): LdapFilter {
    validateAttribute(attribute);
    return new EqualityFilter({ attribute, value: Buffer.isBuffer(value) ? Buffer.from(value) : String(value) });
}

export function presenceFilter(attribute: string): LdapFilter {
    validateAttribute(attribute);
    return new PresenceFilter({ attribute });
}

export function prefixFilter(attribute: string, initial: string): LdapFilter {
    validateAttribute(attribute);
    return initial ? new SubstringFilter({ attribute, initial }) : presenceFilter(attribute);
}

export function containsFilter(attribute: string, value: string): LdapFilter {
    validateAttribute(attribute);
    return new SubstringFilter({ attribute, any: [ value ] });
}

export function andFilter(clauses: LdapFilter[]): LdapFilter {
    return new AndFilter({ filters: clauses });
}

export function notFilter(filter: LdapFilter): LdapFilter {
    return new NotFilter({ filter });
}

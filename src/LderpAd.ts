// Copyright (c) 2014-2026 by Beardon Services, Inc.

import _ from 'lodash';
import { Lderp } from './Lderp.js';
import type { LderpHost, LderpOptions, Logger } from './Lderp.js';

export interface LderpAdOptions extends LderpOptions {
    domain?: string;
}

export class LderpAd extends Lderp {

    #zombie: { username: string; password: string };
    domain: string;

    constructor(host: LderpHost, options?: LderpAdOptions, logger?: Logger | null) {
        options = options || { };
        super(host, options, logger);
        this.name = 'lderp-ad';
        this.domain = options.domain ?? 'AD';
        this.usernameAttribute = options.usernameAttribute || 'sAMAccountName';
        this.#zombie = {
            username: options.zombieUsername || '',
            password: options.zombiePassword || '',
        };
    }

    async bindAsZombie(zombieUsername?: string, zombiePassword?: string) {
        return this.bindAsUser(this.buildDn((zombieUsername || this.#zombie.username)), zombiePassword || this.#zombie.password);
    }

    buildDn(samAccountName: string) {
        return this.domain ? `${ this.domain }\\${ samAccountName }` : samAccountName;
    }

    #fixFileTime(fileTime: unknown) {
        if (!_.isString(fileTime)) return fileTime;
        if (!/^\d+$/.test(fileTime)) return fileTime;
        const ticks = BigInt(fileTime);
        if (ticks === 0n) return null;
        const epoch = Date.UTC(1601, 0, 1);
        const result = new Date(epoch + Number(ticks / 10000n));
        return Number.isNaN(result.getTime()) ? fileTime : result;
    }

    _fixValue(type: string, value: unknown): unknown {
        value = super._fixValue(type, value);
        switch (type.toLowerCase()) {
            case 'lastlogon': return this.#fixFileTime(value);
            case 'whencreated': return this._fixGeneralizedTime(value);
        }
        return value;
    }

}

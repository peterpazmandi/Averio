/* tslint:disable */
/* eslint-disable */
export interface WebPushPublicKey {
    publicKey: string;
}

export function WebPushPublicKeyFromJSON(json: any): WebPushPublicKey {
    return WebPushPublicKeyFromJSONTyped(json, false);
}

export function WebPushPublicKeyFromJSONTyped(json: any, ignoreDiscriminator: boolean): WebPushPublicKey {
    if (json == null) return json;
    return { publicKey: json['publicKey'] };
}

export function WebPushPublicKeyToJSON(json: any): WebPushPublicKey {
    return WebPushPublicKeyToJSONTyped(json, false);
}

export function WebPushPublicKeyToJSONTyped(value?: WebPushPublicKey | null, ignoreDiscriminator: boolean = false): any {
    if (value == null) return value;
    return { publicKey: value['publicKey'] };
}


/* tslint:disable */
/* eslint-disable */
export interface WebPushSubscriptionRequest {
    endpoint: string;
    p256dh: string;
    auth: string;
}

export function WebPushSubscriptionRequestFromJSON(json: any): WebPushSubscriptionRequest {
    if (json == null) return json;
    return { endpoint: json['endpoint'], p256dh: json['p256dh'], auth: json['auth'] };
}

export function WebPushSubscriptionRequestToJSON(value?: WebPushSubscriptionRequest | null): any {
    if (value == null) return value;
    return { endpoint: value.endpoint, p256dh: value.p256dh, auth: value.auth };
}


/* tslint:disable */
/* eslint-disable */
export interface RemoveWebPushSubscriptionRequest {
    endpoint: string;
}

export function RemoveWebPushSubscriptionRequestFromJSON(json: any): RemoveWebPushSubscriptionRequest {
    if (json == null) return json;
    return { endpoint: json['endpoint'] };
}

export function RemoveWebPushSubscriptionRequestToJSON(value?: RemoveWebPushSubscriptionRequest | null): any {
    if (value == null) return value;
    return { endpoint: value.endpoint };
}


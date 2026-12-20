export const profileSections = ['personal', 'password', 'mfa', 'passkeys', 'sessions'] as const;
export type ProfileSection = typeof profileSections[number];

// review status:unreviewed

export const channelOrganizationId = (channel: { id: string; organizationId?: string | null }) => channel.organizationId ?? channel.id;

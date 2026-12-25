const grantId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const invitationId = (value) => typeof value === 'string' && grantId.test(value);

export function mailbox(value) {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s<>@]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value)) return;
  const split = value.indexOf('@');
  return value.slice(0, split) + value.slice(split).toLowerCase();
}

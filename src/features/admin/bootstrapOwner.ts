export const OLHAR_BOOTSTRAP_OWNER_EMAIL = 'kaluvih@gmail.com';
export const OLHAR_BOOTSTRAP_OWNER_ID = '14577edd-81f4-4851-9ee4-867a5ff67a3f';

export function isBootstrapOwner(userId?: string | null): boolean {
  return Boolean(userId && userId === OLHAR_BOOTSTRAP_OWNER_ID);
}

import { uuidPattern } from './domain';

export const chainLinkCookie = 'studio-chain-link';
export const chainLinkCookiePath = '/auth/callback';

export function parseChainLinkId(value: unknown): string | null {
  return typeof value === 'string' && uuidPattern.test(value) ? value.toLowerCase() : null;
}

export function chainLinkPath(
  path: '/' | '/login' | '/auth/login',
  chainId: string | null,
  error?: 'forbidden' | 'oauth',
): string {
  const query = new URLSearchParams();
  if (chainId) query.set('chain', chainId);
  if (error) query.set('error', error);
  return query.size ? `${path}?${query}` : path;
}

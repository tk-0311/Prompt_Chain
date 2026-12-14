import { redirect } from 'next/navigation';
import { chainLinkPath, parseChainLinkId } from '@/lib/chain-link';
import type { Chain } from '@/lib/domain';
import { getIdentity } from '@/lib/server';
import Studio from '@/components/studio';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: PageProps<'/'>) {
  const chainId = parseChainLinkId((await searchParams).chain);
  const identity = await getIdentity();
  if (!identity.user) redirect(chainLinkPath('/login', chainId));
  if (!identity.superadmin) redirect(chainLinkPath('/login', chainId, 'forbidden'));

  let initialChain: Chain | null = null;
  let initialChainError = '';
  if (chainId) {
    const { data, error } = await identity.client.from('prompt_chains')
      .select('*,prompt_chain_steps(*)')
      .eq('id', chainId)
      .maybeSingle();
    if (error) initialChainError = 'Could not open the linked chain. Refresh to try again.';
    else if (!data) initialChainError = 'The linked chain is no longer available.';
    else initialChain = data;
  }

  return <Studio key={chainId ?? 'workspace'} email={identity.user.email ?? 'Superadmin'}
    initialChain={initialChain} initialChainError={initialChainError} />;
}

import { chainLinkPath, parseChainLinkId } from '@/lib/chain-link';
import Login from './form';

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const query = await searchParams;
  const signInPath = chainLinkPath('/auth/login', parseChainLinkId(query.chain));
  const error = query.error === 'forbidden'
    ? 'This Google account does not have Prompt Studio access. Sign in with an authorized account.'
    : query.error === 'oauth' ? 'Sign-in could not be completed. Please try again.' : '';
  return <Login signInPath={signInPath} error={error} />;
}

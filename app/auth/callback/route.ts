import { cookies } from 'next/headers';
import { chainLinkCookie, chainLinkCookiePath, chainLinkPath, parseChainLinkId } from '@/lib/chain-link';
import { createClient } from '@/lib/supabase';
import { isSuperadmin } from '@/lib/domain';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = process.env.APP_URL ?? url.origin;
  const jar = await cookies();
  const chainId = parseChainLinkId(jar.get(chainLinkCookie)?.value);
  jar.set(chainLinkCookie, '', { path: chainLinkCookiePath, maxAge: 0 });
  const failure = new URL(chainLinkPath('/login', chainId, 'oauth'), origin);

  const code = url.searchParams.get('code');
  if (!code) return Response.redirect(failure);
  try {
    const client = await createClient();
    const result = await client.auth.exchangeCodeForSession(code);
    if (result.error) return Response.redirect(failure);
    const { data: { user } } = await client.auth.getUser();
    const profile = user ? await client.from('profiles').select('is_superadmin').eq('user_id', user.id).maybeSingle() : null;
    if (profile?.error || !isSuperadmin(profile?.data)) {
      await client.auth.signOut();
      return Response.redirect(new URL(chainLinkPath('/login', chainId, 'forbidden'), origin));
    }

    return Response.redirect(new URL(chainLinkPath('/', chainId), origin));
  } catch {
    return Response.redirect(failure);
  }
}

import { cookies } from 'next/headers';
import { chainLinkCookie, chainLinkCookiePath, chainLinkPath, parseChainLinkId } from '@/lib/chain-link';
import { createClient } from '@/lib/supabase';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = process.env.APP_URL ?? url.origin;
  const chainId = parseChainLinkId(url.searchParams.get('chain'));
  const failure = new URL(chainLinkPath('/login', chainId, 'oauth'), origin);

  try {
    const client = await createClient();
    const callback = new URL(chainLinkCookiePath, origin);
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: callback.toString() },
    });
    if (error || !data.url) return Response.redirect(failure);

    // Keep the existing OAuth callback URL and carry only a validated chain ID.
    const jar = await cookies();
    jar.set(chainLinkCookie, chainId ?? '', {
      path: chainLinkCookiePath,
      httpOnly: true,
      sameSite: 'lax',
      secure: callback.protocol === 'https:',
      maxAge: chainId ? 600 : 0,
    });
    return Response.redirect(data.url);
  } catch {
    return Response.redirect(failure);
  }
}

import { redirect } from 'next/navigation';
import { getIdentity } from '@/lib/server';
import Studio from '@/components/studio';
export const dynamic = 'force-dynamic';
export default async function Home() {
  const identity = await getIdentity();
  if (!identity.user) redirect('/login');
  if (!identity.superadmin) redirect('/login?error=forbidden');
  return <Studio email={identity.user.email ?? 'Superadmin'} />;
}

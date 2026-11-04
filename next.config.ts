import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { getSupabaseConfig } from './lib/supabase-config';

export default function nextConfig(phase: string): NextConfig {
  // Next loads .env* before evaluating this file. Vercel provides the selected
  // deployment environment here, so a broken configuration cannot deploy Ready.
  if (phase === PHASE_PRODUCTION_BUILD) getSupabaseConfig();

  return {
    poweredByHeader: false,
    async headers() { return [{source:'/:path*',headers:[{key:'X-Content-Type-Options',value:'nosniff'},{key:'Referrer-Policy',value:'same-origin'},{key:'X-Frame-Options',value:'DENY'}]}]; },
  };
}

import { uuidPattern } from './domain';

// Publishing uses the shared database. This URL only controls the link to the
// Personal app; a missing hosted URL must never undo a successful publication.
export function humorProjectCaptionUrl(id: string, requestUrl: string, configuredUrl?: string): string | null {
  if (!uuidPattern.test(id)) return null;
  try {
    let base: URL;
    if (configuredUrl?.trim()) {
      base = new URL(configuredUrl.trim());
      if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) return null;
    } else {
      const request = new URL(requestUrl);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(request.hostname)) return null;
      base = new URL('http://localhost:3000');
    }
    return new URL(`/captions/${id}`, base).href;
  } catch { return null; }
}

import type { CaptionMediaItem } from './caption-media';
import type { Output } from './domain';

export type StudioCaptionResult = {
  chain: { id: string; name: string; revision: number };
  draft: CaptionMediaItem;
  responses: Output[];
  publishedCaption?: string;
  publishedId?: string;
  publishedUrl?: string | null;
};

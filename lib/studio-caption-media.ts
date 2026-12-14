import type { CaptionMediaItem } from './caption-media';
import type { Output } from './domain';
import type { StepCost } from './run-cost';

export type StudioCaptionResult = {
  chain: { id: string; name: string; revision: number };
  draft: CaptionMediaItem;
  responses: Output[];
  costAttempts?: (StepCost | null)[][];
  publishedCaption?: string;
  publishedId?: string;
  publishedUrl?: string | null;
};

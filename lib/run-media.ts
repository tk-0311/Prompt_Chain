import type { Media, Run } from './domain';

export async function signRunMedia(run: Run, signPath: (path: string, bucket: string) => Promise<string>): Promise<Run> {
  const sign = (media: Media[]) => Promise.all(media.map(async item => {
    const saved = { ...item };
    delete saved.url;
    delete saved.unavailable;
    try {
      const url = await signPath(item.path, item.bucket ?? 'prompt-chain-media');
      if (!url) throw new Error('Media URL unavailable.');
      return { ...saved, url };
    } catch {
      // A missing image must not hide the prompts, text responses or other runs.
      return { ...saved, unavailable: true };
    }
  }));
  const [inputMedia, outputs] = await Promise.all([
    sign(run.input_media),
    Promise.all([...run.prompt_chain_run_steps].sort((a, b) => a.position - b.position).map(async step => ({ ...step, media: await sign(step.media) }))),
  ]);
  return { ...run, input_media: inputMedia, prompt_chain_run_steps: outputs };
}

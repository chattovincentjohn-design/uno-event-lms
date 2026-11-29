import { buildCurriculum } from './curriculum';

// Every .ino under /firmware is bundled as raw text: one source of truth for IDE + LMS.
const files = import.meta.glob('/firmware/**/*.ino', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export function readSketch(path: string): string {
  const src = files[`/firmware/${path}`];
  if (src === undefined) throw new Error(`Missing firmware file: firmware/${path}`);
  return src;
}

export const SEED = buildCurriculum(readSketch);

export const ALL_SKETCH_FILES = Object.keys(files)
  .map((k) => k.replace('/firmware/', ''))
  .sort();

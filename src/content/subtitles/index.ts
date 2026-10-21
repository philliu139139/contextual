import type { SubtitleAdapter } from './adapter';
import { genericAdapter } from './generic';
import { netflixAdapter } from './netflix';
import { youtubeAdapter } from './youtube';

export const subtitleAdapters: SubtitleAdapter[] = [
  youtubeAdapter,
  netflixAdapter,
  genericAdapter
];

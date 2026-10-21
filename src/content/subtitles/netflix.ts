import type { SubtitleAdapter } from './adapter';

// Page structure can change at any time. If these selectors stop matching,
// subtitle lookup degrades to doing nothing rather than throwing.
export const NETFLIX_CAPTION_SELECTOR =
  '.player-timedtext, .player-timedtext-text-container';

export const netflixAdapter: SubtitleAdapter = {
  id: 'netflix',

  matches(doc, location) {
    return location.hostname.includes('netflix.com') ||
      doc.querySelector(NETFLIX_CAPTION_SELECTOR) !== null;
  },

  getCaptionRoots(doc) {
    return Array.from(doc.querySelectorAll(NETFLIX_CAPTION_SELECTOR));
  },

  getVideo(doc) {
    return doc.querySelector<HTMLVideoElement>('video');
  }
};

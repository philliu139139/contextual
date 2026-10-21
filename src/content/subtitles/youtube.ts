import type { SubtitleAdapter } from './adapter';

// Page structure can change at any time. If these selectors stop matching,
// subtitle lookup degrades to doing nothing rather than throwing.
export const YOUTUBE_CAPTION_SELECTOR =
  '.ytp-caption-window-container, .ytp-caption-segment';

export const youtubeAdapter: SubtitleAdapter = {
  id: 'youtube',

  matches(doc, location) {
    return location.hostname.includes('youtube.com') ||
      doc.querySelector(YOUTUBE_CAPTION_SELECTOR) !== null;
  },

  getCaptionRoots(doc) {
    return Array.from(doc.querySelectorAll(YOUTUBE_CAPTION_SELECTOR));
  },

  getVideo(doc) {
    return doc.querySelector<HTMLVideoElement>('video');
  }
};

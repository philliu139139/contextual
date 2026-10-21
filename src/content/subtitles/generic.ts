import type { SubtitleAdapter } from './adapter';

// Page structure can change at any time. If these selectors stop matching,
// subtitle lookup degrades to doing nothing rather than throwing.
export const GENERIC_CAPTION_SELECTOR =
  '[class*="caption" i], [class*="subtitle" i]';

export const genericAdapter: SubtitleAdapter = {
  id: 'generic',

  matches(doc) {
    if (!doc.querySelector('video')) return false;
    return Array.from(doc.querySelectorAll(GENERIC_CAPTION_SELECTOR)).some((element) => {
      return element !== doc.querySelector('video') && (element.textContent?.trim().length ?? 0) > 0;
    });
  },

  getCaptionRoots(doc) {
    return Array.from(doc.querySelectorAll(GENERIC_CAPTION_SELECTOR));
  },

  getVideo(doc) {
    return doc.querySelector<HTMLVideoElement>('video');
  }
};

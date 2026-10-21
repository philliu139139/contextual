import type { SubtitleAdapter } from './adapter';
import { hitTestCaptionRoots, type SubtitleHit } from './hit-test';

export interface SubtitleControllerOptions {
  adapters: SubtitleAdapter[];
  isEnabled: () => boolean;
  shouldPause: () => boolean;
  isPopupTarget: (event: MouseEvent) => boolean;
  onShow: (hit: SubtitleHit, clientX: number, clientY: number) => void;
  onLeave: () => void;
}

export interface SubtitleController {
  hide: () => void;
  destroy: () => void;
}

const HOVER_THROTTLE_MS = 50;
const LEAVE_DELAY_MS = 100;

export function createSubtitleController(options: SubtitleControllerOptions): SubtitleController {
  let captionRoots: Element[] = [];
  let activeHit: SubtitleHit | null = null;
  let pausedVideo: HTMLVideoElement | null = null;
  let moveTimer: ReturnType<typeof setTimeout> | null = null;
  let leaveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastEvent: MouseEvent | null = null;

  function collectRoots(): Element[] {
    const roots = options.adapters
      .filter((adapter) => adapter.matches(document, window.location))
      .flatMap((adapter) => adapter.getCaptionRoots(document));
    return Array.from(new Set(roots)).filter((root) => root.isConnected);
  }

  function findVideo(): HTMLVideoElement | null {
    for (const adapter of options.adapters) {
      if (!adapter.matches(document, window.location)) continue;
      const video = adapter.getVideo(document);
      if (video) return video;
    }
    return null;
  }

  function resumeVideo(): void {
    if (pausedVideo && pausedVideo.paused) {
      void pausedVideo.play().catch(() => {});
    }
    pausedVideo = null;
  }

  function hide(): void {
    if (moveTimer) clearTimeout(moveTimer);
    if (leaveTimer) clearTimeout(leaveTimer);
    moveTimer = null;
    leaveTimer = null;
    lastEvent = null;
    const wasActive = activeHit !== null;
    activeHit = null;
    resumeVideo();
    if (wasActive) options.onLeave();
  }

  function scheduleLeave(): void {
    if (!activeHit || leaveTimer) return;
    leaveTimer = setTimeout(() => {
      leaveTimer = null;
      if (!activeHit) return;
      activeHit = null;
      resumeVideo();
      options.onLeave();
    }, LEAVE_DELAY_MS);
  }

  function processMove(event: MouseEvent): void {
    if (!options.isEnabled()) {
      hide();
      return;
    }
    if (options.isPopupTarget(event)) {
      if (leaveTimer) clearTimeout(leaveTimer);
      leaveTimer = null;
      return;
    }

    const hit = hitTestCaptionRoots(captionRoots, event.clientX, event.clientY);
    if (!hit) {
      scheduleLeave();
      return;
    }

    if (leaveTimer) clearTimeout(leaveTimer);
    leaveTimer = null;
    if (activeHit?.node === hit.node && activeHit.offset === hit.offset) return;

    if (!activeHit && options.shouldPause()) {
      const video = findVideo();
      if (video && !video.paused) {
        video.pause();
        pausedVideo = video;
      }
    }
    activeHit = hit;
    options.onShow(hit, event.clientX, event.clientY);
  }

  function onMouseMove(event: MouseEvent): void {
    lastEvent = event;
    if (moveTimer) return;
    moveTimer = setTimeout(() => {
      moveTimer = null;
      if (lastEvent) processMove(lastEvent);
    }, HOVER_THROTTLE_MS);
  }

  captionRoots = collectRoots();
  const observer = new MutationObserver(() => {
    captionRoots = collectRoots();
  });
  observer.observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true
  });

  document.addEventListener('mousemove', onMouseMove, true);
  document.addEventListener('mouseleave', hide);

  return {
    hide,
    destroy() {
      hide();
      observer.disconnect();
      document.removeEventListener('mousemove', onMouseMove, true);
      document.removeEventListener('mouseleave', hide);
    }
  };
}

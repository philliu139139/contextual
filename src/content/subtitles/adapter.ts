export interface SubtitleAdapter {
  id: string;
  matches(doc: Document, location: Location): boolean;
  getCaptionRoots(doc: Document): Element[];
  getVideo(doc: Document): HTMLVideoElement | null;
}

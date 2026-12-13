import { initializeVideoSubtitles } from "./video-subtitle-controller";

const scope = globalThis as typeof globalThis & { __pagelingoVideoSubtitlesLoaded?: boolean };

if (!scope.__pagelingoVideoSubtitlesLoaded) {
  scope.__pagelingoVideoSubtitlesLoaded = true;
  initializeVideoSubtitles();
}

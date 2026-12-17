/**
 * Loader and types for Spotify's Embed iFrame API.
 * https://developer.spotify.com/documentation/embeds/references/iframe-api
 */

export interface SpotifyPlaybackUpdate {
  isPaused: boolean;
  isBuffering: boolean;
  /** Milliseconds. */
  duration: number;
  position: number;
}

export interface SpotifyEmbedController {
  loadUri(uri: string, preferVideo?: boolean, startAt?: number): void;
  play(): void;
  pause(): void;
  resume(): void;
  /** Seconds. */
  seek(seconds: number): void;
  destroy(): void;
  addListener(event: 'ready', cb: () => void): void;
  addListener(event: 'playback_update', cb: (e: { data: SpotifyPlaybackUpdate }) => void): void;
}

export interface SpotifyIFrameApi {
  createController(
    element: HTMLElement,
    options: { uri: string; width?: string | number; height?: string | number },
    callback: (controller: SpotifyEmbedController) => void,
  ): void;
}

declare global {
  interface Window {
    onSpotifyIframeApiReady?: (api: SpotifyIFrameApi) => void;
  }
}

const SCRIPT_SRC = 'https://open.spotify.com/embed/iframe-api/v1';
let apiPromise: Promise<SpotifyIFrameApi> | null = null;

/** Loads the script once; resolves with the API. */
export function loadSpotifyIFrameApi(): Promise<SpotifyIFrameApi> {
  apiPromise ??= new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = resolve;
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      reject(new Error('Could not load the Spotify player'));
    };
    document.body.appendChild(script);
  });
  return apiPromise;
}

export const spotifyTrackUri = (id: string) => `spotify:track:${id}`;

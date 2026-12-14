/** The image services the app searches: Openverse and Wikimedia Commons. */
export type ImageSource = 'openverse' | 'commons';

/**
 * Where a file is fetched from: a direct file link, an Openverse result's file link, or a
 * Wikimedia Commons file by its title (`File:...`).
 */
export type FetchFrom =
  | { kind: 'link'; url: string }
  | { kind: 'openverse'; url: string }
  | { kind: 'commons'; title: string };

/** One image an image search found, as the Rust core describes it. */
export interface ImageResult {
  /** The service that found it. */
  source: ImageSource;
  /** Its id at that service. */
  id: string;
  /** Its title, as plain text. */
  title: string;
  /** Who made it, as plain text, or `null` when the service does not say. */
  creator: string | null;
  /** The licence's short name, for example `CC BY 2.0`. */
  licence: string;
  /** The short credit shown on screen, for example `Ann · CC BY 2.0`. */
  credit: string;
  /** The full credit line for the description: title, creator, licence and source. */
  attribution: string;
  /** The image's page at the service. */
  landingUrl: string;
  /** A small version of the image, for {@link MediaSources.thumbnail}. */
  thumbnailUrl: string;
  /** The full image's width in pixels. */
  width: number;
  /** The full image's height in pixels. */
  height: number;
  /** What to fetch to use the image. */
  pick: FetchFrom;
}

/** One page of an image search, over both services. */
export interface ImageSearchPage {
  /** The images found, the services' results interleaved. */
  results: ImageResult[];
  /** Whether a next page may have more. */
  more: boolean;
  /** A sentence for each service that could not answer; the other's results are still given. */
  problems: string[];
}

/** Where images are searched for. The app asks the Rust core; tests use memory. */
export interface MediaSources {
  /**
   * Searches both image services.
   *
   * @param query - What to search for.
   * @param page - The page, from 1.
   * @returns The page of results.
   */
  searchImages(query: string, page: number): Promise<ImageSearchPage>;
  /**
   * Fetches a search result's thumbnail.
   *
   * @param url - The result's `thumbnailUrl`.
   * @returns The image.
   */
  thumbnail(url: string): Promise<Blob>;
  /**
   * Asks for the automation origin the app was started with. It is `null` in ordinary use; it
   * exists so that scripts driving the built app can point the link pane at a local stand-in
   * server, `http://127.0.0.1:<port>`.
   *
   * @returns The origin, with nothing after the port, or `null`.
   */
  automationOrigin(): Promise<string | null>;
}

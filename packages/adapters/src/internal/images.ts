import type { ImageSource } from "@halo-sdk/core";

/**
 * Resolve an {@link ImageSource} to a URL string suitable for OpenAI-shaped
 * `image_url` parts and Gemini/Anthropic `url` sources.
 *
 * `file` sources cannot be resolved at the adapter layer (they require the
 * sandbox); callers must materialize them into `base64`/`url` before sending.
 */
export function imageUrl(image: ImageSource, mimeType?: string): string {
  switch (image.kind) {
    case "url":
      return image.url;
    case "base64":
      return `data:${mimeType ?? "image/png"};base64,${image.data}`;
    case "file":
      throw new Error(
        `Cannot send a 'file' image source ('${image.path}') directly to a provider. ` +
          `Resolve it to base64 or a URL first (e.g. via the sandbox).`,
      );
  }
}

/** Split an image into the `{ media_type, data }` shape Anthropic/Gemini base64 use. */
export function imageBase64(
  image: ImageSource,
  mimeType?: string,
): { mediaType: string; data: string } | { url: string } {
  switch (image.kind) {
    case "url":
      return { url: image.url };
    case "base64":
      return { mediaType: mimeType ?? "image/png", data: image.data };
    case "file":
      throw new Error(
        `Cannot send a 'file' image source ('${image.path}') directly to a provider. ` +
          `Resolve it to base64 or a URL first (e.g. via the sandbox).`,
      );
  }
}

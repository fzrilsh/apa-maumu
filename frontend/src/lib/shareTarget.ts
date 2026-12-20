const SHARE_CACHE_NAME = 'apa-maumu-share-target-v1';

export interface SharedPayload {
  files: File[];
  title: string;
  text: string;
  url: string;
}

interface SharedManifest {
  title?: string;
  text?: string;
  url?: string;
  files?: Array<{
    key: string;
    name: string;
    type: string;
    size: number;
  }>;
}

export async function consumeSharedTargetPayload(): Promise<SharedPayload | null> {
  const loc = window.location;
  const params = new URLSearchParams(loc.search);
  const isShareRoute =
    loc.pathname === '/share-target' || params.has('share-target');

  if (!isShareRoute) return null;

  let files: File[] = [];
  let title = params.get('title') || '';
  let text = params.get('text') || '';
  let url = params.get('url') || '';

  if ('caches' in window) {
    try {
      const cache = await caches.open(SHARE_CACHE_NAME);
      const manifestRes = await cache.match('/__shared-manifest.json');
      if (manifestRes) {
        const manifest = (await manifestRes.json()) as SharedManifest;
        title = manifest.title || title;
        text = manifest.text || text;
        url = manifest.url || url;

        if (Array.isArray(manifest.files)) {
          for (const entry of manifest.files) {
            const fileRes = await cache.match(entry.key);
            if (fileRes) {
              const blob = await fileRes.blob();
              files.push(
                new File([blob], entry.name, {
                  type: entry.type || blob.type || 'application/octet-stream'
                })
              );
            }
          }
        }
        await caches.delete(SHARE_CACHE_NAME);
      }
    } catch {
      // Ignore cache access errors
    }
  }

  // Clean URL back to root
  window.history.replaceState({}, '', '/');

  if (files.length === 0 && !title && !text && !url) {
    return null;
  }

  return { files, title, text, url };
}

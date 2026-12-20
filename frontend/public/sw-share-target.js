const SHARE_CACHE_NAME = 'apa-maumu-share-target-v1';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname === '/share-target' && event.request.method === 'POST') {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const files = formData.getAll('files').filter((item) => item instanceof File);
          const title = String(formData.get('title') || '');
          const text = String(formData.get('text') || '');
          const sharedUrl = String(formData.get('url') || '');

          const cache = await caches.open(SHARE_CACHE_NAME);
          const oldKeys = await cache.keys();
          await Promise.all(oldKeys.map((k) => cache.delete(k)));

          const manifest = {
            title,
            text,
            url: sharedUrl,
            files: []
          };

          for (let i = 0; i < files.length; i += 1) {
            const file = files[i];
            const key = `/__shared-file/${i}`;
            manifest.files.push({
              key,
              name: file.name || `file-${i + 1}`,
              type: file.type || 'application/octet-stream',
              size: file.size || 0
            });
            await cache.put(
              key,
              new Response(file, {
                headers: {
                  'Content-Type': file.type || 'application/octet-stream'
                }
              })
            );
          }

          await cache.put(
            '/__shared-manifest.json',
            new Response(JSON.stringify(manifest), {
              headers: { 'Content-Type': 'application/json' }
            })
          );

          return Response.redirect('/?share-target=1', 303);
        } catch {
          return Response.redirect('/?share-target=error', 303);
        }
      })()
    );
  }
});

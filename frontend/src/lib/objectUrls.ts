const trackedUrls = new Set<string>();

export function createTrackedObjectUrl(blobOrFile: Blob | File): string {
  const url = URL.createObjectURL(blobOrFile);
  trackedUrls.add(url);
  return url;
}

export function revokeTrackedObjectUrl(url?: string | null): void {
  if (url && trackedUrls.has(url)) {
    URL.revokeObjectURL(url);
    trackedUrls.delete(url);
  }
}

export function revokeAllTrackedObjectUrls(): void {
  trackedUrls.forEach((url) => URL.revokeObjectURL(url));
  trackedUrls.clear();
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

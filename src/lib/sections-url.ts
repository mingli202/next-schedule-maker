/** The path of the CDN-cached copy of a sections file, see routes/api/sections */
export function sectionsPath(storageId: string) {
  return `/api/sections/${encodeURIComponent(storageId)}`;
}

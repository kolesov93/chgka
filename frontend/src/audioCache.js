export async function createCachedAudioObjectUrl(
  source,
  fetchAudio = fetch,
  createObjectUrl = URL.createObjectURL,
) {
  const response = await fetchAudio(source, { cache: 'force-cache' });
  if (!response.ok) {
    throw new Error(`Audio preload failed with HTTP ${response.status}`);
  }
  return createObjectUrl(await response.blob());
}

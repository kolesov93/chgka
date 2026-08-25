import { backendHttpUrl } from './backendUrls.js';


const isDevelopment = Boolean(import.meta.env?.DEV);


export const mediaUrl = (mediaId) => backendHttpUrl(
  `media/${encodeURIComponent(mediaId)}`,
  { isDevelopment },
);


export const introAuthorPhotoUrl = (sector, slot) => (
  backendHttpUrl(
    `intro/author-photo/${encodeURIComponent(sector)}/${encodeURIComponent(slot)}`,
    { isDevelopment },
  )
);


export const authorPhotoAssetUrl = (assetId) => (
  backendHttpUrl(
    `author-assets/${encodeURIComponent(assetId)}`,
    { isDevelopment },
  )
);

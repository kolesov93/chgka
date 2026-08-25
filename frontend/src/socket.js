import io from 'socket.io-client';
import { DEVELOPMENT_BACKEND_ORIGIN, backendSocketPath } from './backendUrls.js';
export {
  authorPhotoAssetUrl,
  introAuthorPhotoUrl,
  mediaUrl,
} from './mediaUrls.js';

const isDevelopment = import.meta.env.DEV;
const backendOrigin = isDevelopment ? DEVELOPMENT_BACKEND_ORIGIN : '';

export const socket = io(backendOrigin || '/', {
  path: backendSocketPath({ isDevelopment }),
  transports: ['websocket'],
});

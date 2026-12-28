/**
 * Re-export shim for the WebDAV connect/forget helpers. The activation logic
 * lives in the services layer; the UI keeps its own narrow import surface.
 */
export {
  persistCloudProviderEnabled,
  forgetCloudProviderConnection,
} from '@/services/sync/cloudSyncActivation';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface PlaceResult {
  id: string;
  shortName: string;
  subtitle: string;
  displayName: string;
  lat: number;
  lng: number;
}

export type TravelMode = 'driving' | 'bike' | 'foot';

export type ViewMode = 'hybrid' | 'photo-only' | 'map3d';

export type ImageryProviderMode = 'free' | 'google';

export type BasemapStyle = 'satellite' | 'vector3d';

export interface RouteStep {
  index: number;
  maneuverType: string;
  modifier?: string;
  instruction: string;
  streetName: string;
  distanceMeters: number;
  durationSeconds: number;
  location: LatLng;
  startDistMeters: number;
  bearingAfter: number;
  isMajorTurn: boolean;
}

export interface SampledRoutePoint {
  index: number;
  lat: number;
  lng: number;
  distFromStart: number;
  bearing: number;
  lookAheadBearing: number;
  stepIndex: number;
  isNearTurn: boolean;
}

export interface ComputedRoute {
  id: string;
  index: number;
  summary: string;
  distanceMeters: number;
  durationSeconds: number;
  coordinates: [number, number][]; // [lng, lat]
  steps: RouteStep[];
  sampledPoints: SampledRoutePoint[];
}

export interface StreetPhoto {
  id: string;
  lat: number;
  lng: number;
  heading: number | null;
  projection: 'SPHERE' | 'PLANE';
  fieldOfView: number;
  imageUrl: string;
  thumbUrl: string;
  shotDate: string;
  sequenceId: string;
  sequenceIndex: number;
  provider: 'kartaview' | 'mapillary';
}

export interface GooglePanoInfo {
  panoId: string;
  lat: number;
  lng: number;
  shotDate: string;
}

export type FrameVisualMode = 'sphere360' | 'dashcam' | 'google-sv' | 'map3d';

export interface PlaybackFrame {
  index: number;
  routePoint: SampledRoutePoint;
  photo: StreetPhoto | null;
  googlePano?: GooglePanoInfo | null;
  mode: FrameVisualMode;
  resolved: boolean;
}

export interface ImageryResolutionStats {
  totalPoints: number;
  resolvedPoints: number;
  photoMatchedPoints: number;
  sphereCount: number;
  dashcamCount: number;
  googleCount?: number;
  coveragePercent: number;
  isResolving: boolean;
  progressPercent: number;
  statusMessage: string;
  apiCallsUsed: number;
}

export interface FavoriteRoute {
  id: string;
  name: string;
  origin: PlaceResult;
  destination: PlaceResult;
  mode: TravelMode;
  createdAt: number;
}

export type ImageQuality = 'fast' | 'hd';

export interface AppSettings {
  provider: ImageryProviderMode;
  googleMapsApiKey: string;
  mapillaryToken: string;
  prefer360: boolean;
  imageQuality: ImageQuality;
  fallbackBasemap: BasemapStyle;
}

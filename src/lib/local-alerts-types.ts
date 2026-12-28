// Public issuer data only. No account, coordinates, device data or user filter
// is part of this response. City selections are performed locally in the UI.
export type WeatherAlert = {
  id:string; zoneId:string; province:string; area:string; title:string;
  type:"warning"|"watch"|"advisory"|"statement"; colour:"red"|"orange"|"yellow"|null;
  issuedAt:string; expiresAt:string; sourceUrl:string;
};
export type RoadClosure = {
  id:string; road:string; district:string; startsAt:string; expiresAt:string;
};
export type AlertSource<T> = {
  items:T[]; checkedAt:string|null; state:"available"|"partial"|"unavailable"|"disabled";
};
export type LocalAlertsResult = {
  weather:AlertSource<WeatherAlert>; roads:AlertSource<RoadClosure>;
};
export const WEATHER_SOURCE="https://weather.gc.ca/";
export const WEATHER_LICENCE="https://open.canada.ca/data/dataset/79550951-6b17-49a6-9028-8ae1c21274cf";
export const ROAD_SOURCE="https://www.toronto.ca/services-payments/streets-parking-transportation/road-restrictions-closures/road-restrictions/";
export const ROAD_LICENCE="https://open.toronto.ca/open-data-licence/";
export const WEATHER_TTL_MS=5*60_000;
export const ROAD_TTL_MS=10*60_000;

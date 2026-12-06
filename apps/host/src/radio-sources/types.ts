export interface StationInput {
  externalId: string;
  name: string;
  streamUrl: string;
  urlResolved?: string;
  homepage?: string;
  faviconUrl?: string;
  codec?: string;
  bitrate?: number;
  hls?: boolean;
  country?: string;
  countrycode?: string;
  language?: string;
  tags?: string;
  votes?: number;
  lastCheckOk?: boolean;
}

export interface FetchContext {
  version: string;
  get(url: string): Promise<{ status: number; text: string; json: unknown }>;
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export function keepHttp(stations: StationInput[]): StationInput[] {
  return stations.filter((station) => isHttpUrl(station.streamUrl) && isHttpUrl(station.urlResolved || station.streamUrl));
}

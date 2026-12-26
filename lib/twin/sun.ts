/**
 * Sun position for the 3D twin, from the NOAA solar calculator's formulas
 * (Spencer's Fourier series for declination and the equation of time).
 * Good to a fraction of a degree, which is all a lighting model needs.
 *
 * The twin's clock runs in local solar time: a pinned site has a longitude
 * but no time zone, and solar noon is when the sun crosses its meridian.
 */
import type { V3 } from './types';

const RAD = Math.PI / 180;

/** Fractional year in radians for a day of the year (1–366) and a solar hour. */
function fractionalYear(dayOfYear: number, hour = 12): number {
  return ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hour - 12) / 24);
}

/** Solar declination in degrees: about +23.44 at the June solstice, −23.44 in December. */
export function solarDeclination(dayOfYear: number, hour = 12): number {
  const g = fractionalYear(dayOfYear, hour);
  return (
    (0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) -
      0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g)) / RAD
  );
}

/** Equation of time in minutes: how far solar noon runs ahead of clock noon. */
export function equationOfTime(dayOfYear: number, hour = 12): number {
  const g = fractionalYear(dayOfYear, hour);
  return 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
}

export interface SunPosition {
  /** Degrees above the horizon; negative at night */
  elevation: number;
  /** Degrees clockwise from north */
  azimuth: number;
}

/** Where the sun stands at a latitude, on a day of the year, at a local solar hour (12 = solar noon). */
export function sunPosition(latitude: number, dayOfYear: number, solarHour: number): SunPosition {
  const lat = latitude * RAD;
  const decl = solarDeclination(dayOfYear, solarHour) * RAD;
  const hourAngle = (solarHour - 12) * 15 * RAD;
  const sinElevation = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const elevation = Math.asin(Math.max(-1, Math.min(1, sinElevation)));
  // Azimuth from the sun's east and north components, so it never divides by zero at the zenith.
  const east = -Math.cos(decl) * Math.sin(hourAngle);
  const north = Math.sin(decl) * Math.cos(lat) - Math.cos(decl) * Math.sin(lat) * Math.cos(hourAngle);
  const azimuth = (Math.atan2(east, north) / RAD + 360) % 360;
  return { elevation: elevation / RAD, azimuth };
}

/** Unit vector towards the sun in compass axes: x east, y up, z south. */
export function sunDirection({ elevation, azimuth }: SunPosition): V3 {
  const el = elevation * RAD;
  const az = azimuth * RAD;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

/** Solar hours of sunrise and sunset, or null on a day the sun never crosses the horizon. */
export function daylight(latitude: number, dayOfYear: number): { sunrise: number; sunset: number } | null {
  const cosHourAngle = -Math.tan(latitude * RAD) * Math.tan(solarDeclination(dayOfYear) * RAD);
  if (cosHourAngle <= -1 || cosHourAngle >= 1) return null;
  const half = Math.acos(cosHourAngle) / RAD / 15;
  return { sunrise: 12 - half, sunset: 12 + half };
}

export function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  return Math.floor((date.getTime() - start) / 86_400_000);
}

/** The local solar day and hour at a longitude for an instant. */
export function solarClock(date: Date, longitude: number): { dayOfYear: number; solarHour: number } {
  const utcHour = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const day = dayOfYear(date);
  const raw = utcHour + longitude / 15 + equationOfTime(day, utcHour) / 60;
  const solarHour = ((raw % 24) + 24) % 24;
  const shift = Math.floor(raw / 24);
  return { dayOfYear: ((((day + shift - 1) % 365) + 365) % 365) + 1, solarHour };
}

/** Day of the year for the middle of a calendar month (0 = January). */
export function midMonthDay(month: number): number {
  return dayOfYear(new Date(Date.UTC(2025, month, 15)));
}

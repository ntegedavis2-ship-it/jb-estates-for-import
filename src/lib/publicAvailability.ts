import { format } from 'date-fns';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { db, FIREBASE_META } from './firebase';
import {
  ApartmentUnit,
  Booking,
  clampNum,
  clampStr,
  CurrencyCode,
  ISO_DATE_PATTERN,
} from '../types/visma';

export interface PublicAvailabilityRoom {
  code: string;
  name: string;
  unitType: 'serviced' | 'unfurnished';
  bedrooms: number;
  maxGuests: number;
  nightlyRate: number;
  availableForBooking: boolean;
}

export interface PublicBookedRange {
  unitCode: string;
  checkIn: string;
  checkOut: string;
}

export interface PublicAvailabilityPayload {
  docId: string;
  propertyId: string;
  property: string;
  version: 1;
  rooms: PublicAvailabilityRoom[];
  bookedRanges: PublicBookedRange[];
}

export interface PublicAvailabilitySnapshot extends PublicAvailabilityPayload {
  updatedAt?: Timestamp | string | null;
}

export interface BuiltPublicAvailability {
  payload: PublicAvailabilityPayload;
  fingerprint: string;
}

const cachedSyncedFingerprints = new Map<string, string>();
const inFlightSyncs = new Map<
  string,
  Promise<{ synced: boolean; roomCount: number; rangeCount: number }>
>();

export function getPublicAvailabilityEndpointUrl(propertyId: string): string {
  const projectId = FIREBASE_META.projectId;
  const databaseId = FIREBASE_META.firestoreDatabaseId || '(default)';
  const safeId = propertyId || 'terracourts';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/publicAvailability/${encodeURIComponent(safeId)}`;
}

export function buildPublicAvailabilityPayload(
  propertyId: string,
  propertyName: string,
  units: ApartmentUnit[],
  bookings: Booking[],
  todayIso?: string,
): BuiltPublicAvailability {
  const refToday = todayIso || format(new Date(), 'yyyy-MM-dd');

  const sortedUnits = [...units]
    .sort((a, b) =>
      (a.code || a.name || '').localeCompare(b.code || b.name || '', undefined, {
        numeric: true,
        sensitivity: 'base',
      }),
    )
    .slice(0, 100);

  const unitCodeById = new Map<string, string>();
  const rooms: PublicAvailabilityRoom[] = sortedUnits.map((u) => {
    const code = clampStr(u.code || u.name || 'UNIT', 20);
    unitCodeById.set(u.id, code);
    return {
      code,
      name: clampStr(u.name || code, 80),
      unitType: u.unitType === 'unfurnished' ? 'unfurnished' : 'serviced',
      bedrooms: Math.round(clampNum(Number(u.bedrooms) || 0, 0, 20)),
      maxGuests: Math.round(clampNum(Number(u.maxGuests) || 1, 1, 50)),
      nightlyRate: Math.round(clampNum(Number(u.nightlyRate) || 0, 0, 100_000_000)),
      availableForBooking: u.status !== 'maintenance',
    };
  });

  // Strictly anonymous date ranges only — zero guest names, phones, emails, prices, or booking IDs
  const seenRangeKeys = new Set<string>();
  const rawRanges: PublicBookedRange[] = [];

  for (const b of bookings) {
    if (b.isDeleted || b.status === 'cancelled') continue;
    if (!ISO_DATE_PATTERN.test(b.checkIn) || !ISO_DATE_PATTERN.test(b.checkOut)) continue;
    if (b.checkOut <= b.checkIn) continue;
    if (b.checkOut < refToday) continue;

    const unitCode = clampStr(unitCodeById.get(b.unitId) || b.unitName || '', 20);
    if (!unitCode) continue;

    const dedupeKey = `${unitCode}|${b.checkIn}|${b.checkOut}`;
    if (seenRangeKeys.has(dedupeKey)) continue;
    seenRangeKeys.add(dedupeKey);

    rawRanges.push({
      unitCode,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
    });
  }

  const bookedRanges = rawRanges
    .sort((a, b) => {
      const codeCmp = a.unitCode.localeCompare(b.unitCode, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      if (codeCmp !== 0) return codeCmp;
      const inCmp = a.checkIn.localeCompare(b.checkIn);
      if (inCmp !== 0) return inCmp;
      return a.checkOut.localeCompare(b.checkOut);
    })
    .slice(0, 500);

  const safePropId = clampStr(propertyId, 60);
  const safePropName = clampStr(propertyName || propertyId, 80);

  const payload: PublicAvailabilityPayload = {
    docId: safePropId,
    propertyId: safePropId,
    property: `JB Estates — ${safePropName}`,
    version: 1,
    rooms,
    bookedRanges,
  };

  const fingerprint = JSON.stringify({ property: payload.property, rooms, bookedRanges });
  return { payload, fingerprint };
}

export function getSnapshotFingerprint(snapshot: PublicAvailabilitySnapshot | null): string | null {
  if (!snapshot || !Array.isArray(snapshot.rooms) || !Array.isArray(snapshot.bookedRanges)) {
    return null;
  }
  return JSON.stringify({
    property: snapshot.property,
    rooms: snapshot.rooms,
    bookedRanges: snapshot.bookedRanges,
  });
}

export async function fetchPublicAvailabilitySnapshot(
  propertyId: string,
): Promise<PublicAvailabilitySnapshot | null> {
  if (!propertyId) return null;
  const snap = await getDoc(doc(db, 'publicAvailability', propertyId));
  if (!snap.exists()) return null;
  return snap.data() as PublicAvailabilitySnapshot;
}

export async function syncPublicAvailability(
  propertyId: string,
  propertyName: string,
  units: ApartmentUnit[],
  bookings: Booking[],
  options?: { force?: boolean },
): Promise<{ synced: boolean; roomCount: number; rangeCount: number }> {
  if (!propertyId) {
    return { synced: false, roomCount: 0, rangeCount: 0 };
  }
  const { payload, fingerprint } = buildPublicAvailabilityPayload(
    propertyId,
    propertyName,
    units,
    bookings,
  );
  const force = Boolean(options?.force);

  if (!force && cachedSyncedFingerprints.get(propertyId) === fingerprint) {
    return {
      synced: false,
      roomCount: payload.rooms.length,
      rangeCount: payload.bookedRanges.length,
    };
  }

  const existingFlight = inFlightSyncs.get(propertyId);
  if (existingFlight && !force) {
    return existingFlight;
  }

  const run = async () => {
    const ref = doc(db, 'publicAvailability', propertyId);

    if (!force && !cachedSyncedFingerprints.has(propertyId)) {
      try {
        const existing = await getDoc(ref);
        if (existing.exists()) {
          const existingFp = getSnapshotFingerprint(existing.data() as PublicAvailabilitySnapshot);
          if (existingFp === fingerprint) {
            cachedSyncedFingerprints.set(propertyId, fingerprint);
            return {
              synced: false,
              roomCount: payload.rooms.length,
              rangeCount: payload.bookedRanges.length,
            };
          }
        }
      } catch {
        // Proceed to write if initial read fails
      }
    }

    await setDoc(ref, {
      ...payload,
      updatedAt: serverTimestamp(),
    });
    cachedSyncedFingerprints.set(propertyId, fingerprint);

    return {
      synced: true,
      roomCount: payload.rooms.length,
      rangeCount: payload.bookedRanges.length,
    };
  };

  const promise = run().finally(() => {
    if (inFlightSyncs.get(propertyId) === promise) {
      inFlightSyncs.delete(propertyId);
    }
  });
  inFlightSyncs.set(propertyId, promise);
  return promise;
}

export function buildWebsiteIntegrationPrompt(
  propertyId: string,
  propertyName: string,
  currency: CurrencyCode = 'UGX',
): string {
  const feedUrl = getPublicAvailabilityEndpointUrl(propertyId);
  const label = propertyName || propertyId;

  return [
    `Connect your JB Estates website (${label}) to our live unit availability feed from JB Estates Manager so visitors always see real-time availability before inquiring or booking.`,
    '',
    '1. Live Public Read-Only Availability Endpoint (no API key or Firebase SDK required — plain fetch with CORS built in):',
    feedUrl,
    '',
    '2. Data Format (Firestore REST JSON):',
    'The response has `fields.rooms.arrayValue.values` and `fields.bookedRanges.arrayValue.values`.',
    `Each room has: \`code\` (string, e.g. "R1", "A1", "Unit 1"), \`name\` (string), \`unitType\` ("serviced" = Apartment | "unfurnished" = Rental), \`bedrooms\` (integer), \`maxGuests\` (integer), \`nightlyRate\` (integer, ${currency}), \`availableForBooking\` (boolean).`,
    'Each bookedRange has: `unitCode` (string), `checkIn` ("YYYY-MM-DD"), `checkOut` ("YYYY-MM-DD").',
    'Zero guest personal data is included in this feed.',
    '',
    '3. Parser & Availability Check Logic to Implement:',
    '```ts',
    'export interface LiveUnit { code: string; name: string; unitType: string; bedrooms: number; maxGuests: number; nightlyRate: number; availableForBooking: boolean; }',
    'export interface BookedRange { unitCode: string; checkIn: string; checkOut: string; }',
    '',
    'const FEED_URL =',
    `  '${feedUrl}';`,
    '',
    'export async function fetchJbEstatesAvailability(): Promise<{ rooms: LiveUnit[]; bookedRanges: BookedRange[]; updatedAt: string | null }> {',
    "  const res = await fetch(FEED_URL, { cache: 'no-store' });",
    "  if (!res.ok) throw new Error('Availability feed unavailable');",
    '  const doc = await res.json();',
    '  const fields = doc.fields || {};',
    '  const rawRooms = fields.rooms?.arrayValue?.values || [];',
    '  const rawRanges = fields.bookedRanges?.arrayValue?.values || [];',
    '  const rooms: LiveUnit[] = rawRooms.map((item: any) => {',
    '    const f = item.mapValue?.fields || {};',
    '    return {',
    "      code: f.code?.stringValue || '',",
    "      name: f.name?.stringValue || '',",
    "      unitType: f.unitType?.stringValue || 'serviced',",
    '      bedrooms: Number(f.bedrooms?.integerValue || f.bedrooms?.doubleValue || 0),',
    '      maxGuests: Number(f.maxGuests?.integerValue || f.maxGuests?.doubleValue || 1),',
    '      nightlyRate: Number(f.nightlyRate?.integerValue || f.nightlyRate?.doubleValue || 0),',
    '      availableForBooking: f.availableForBooking?.booleanValue !== false,',
    '    };',
    '  });',
    '  const bookedRanges: BookedRange[] = rawRanges.map((item: any) => {',
    '    const f = item.mapValue?.fields || {};',
    '    return {',
    "      unitCode: f.unitCode?.stringValue || '',",
    "      checkIn: f.checkIn?.stringValue || '',",
    "      checkOut: f.checkOut?.stringValue || '',",
    '    };',
    '  });',
    '  return { rooms, bookedRanges, updatedAt: fields.updatedAt?.timestampValue || null };',
    '}',
    '',
    '// Half-open date overlap: allows same-day check-out & check-in turnover',
    'export function isUnitAvailableForDates(unitCode: string, checkIn: string, checkOut: string, rooms: LiveUnit[], bookedRanges: BookedRange[]): boolean {',
    '  const norm = unitCode.trim().toUpperCase();',
    '  const room = rooms.find((r) => r.code.trim().toUpperCase() === norm);',
    '  if (room && !room.availableForBooking) return false;',
    '  return !bookedRanges.some((b) => b.unitCode.trim().toUpperCase() === norm && b.checkIn < checkOut && b.checkOut > checkIn);',
    '}',
    '```',
    '',
    `4. Required UX Behavior for ${label}:`,
    '- Fetch the live availability feed on page load and whenever visitors pick check-in and check-out dates.',
    '- Match website Apartments and Rentals to the feed using unit `code` (case-insensitive).',
    '- Show clear "Available" or "Booked for selected dates" status on each unit card and in the booking/inquiry form.',
    '- Prevent submitting a booking inquiry for a unit that is booked on those dates, and suggest other available units for those same dates.',
    '- If the feed fails to load (e.g. offline), fail gracefully without breaking the site and allow visitors to submit an availability inquiry as usual.',
  ].join('\n');
}

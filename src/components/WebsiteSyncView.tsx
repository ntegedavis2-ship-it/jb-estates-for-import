import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Globe,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useVismaData } from '../context/VismaDataContext';
import {
  buildPublicAvailabilityPayload,
  buildWebsiteIntegrationPrompt,
  fetchPublicAvailabilitySnapshot,
  getPublicAvailabilityEndpointUrl,
  getSnapshotFingerprint,
  PublicAvailabilitySnapshot,
  syncPublicAvailability,
} from '../lib/publicAvailability';
import { formatCurrency, formatFriendlySaveError, formatTimestamp } from '../types/visma';

function formatShortIso(iso: string): string {
  try {
    return format(parseISO(iso), 'd MMM yyyy');
  } catch {
    return iso;
  }
}

export function WebsiteSyncView() {
  const { activePropertyId, activeProperty, activeCurrency, units, bookings } = useVismaData();
  const propertyName = activeProperty?.name || 'Property';

  const [snapshot, setSnapshot] = useState<PublicAvailabilitySnapshot | null>(null);
  const [loadingSnapshot, setLoadingSnapshot] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  const feedUrl = useMemo(
    () => getPublicAvailabilityEndpointUrl(activePropertyId),
    [activePropertyId],
  );
  const integrationPrompt = useMemo(
    () => buildWebsiteIntegrationPrompt(activePropertyId, propertyName, activeCurrency),
    [activePropertyId, propertyName, activeCurrency],
  );

  const localComputed = useMemo(
    () => buildPublicAvailabilityPayload(activePropertyId, propertyName, units, bookings),
    [activePropertyId, propertyName, units, bookings],
  );

  const loadSnapshot = useCallback(async () => {
    if (!activePropertyId) {
      setSnapshot(null);
      setLoadingSnapshot(false);
      return;
    }
    setLoadingSnapshot(true);
    try {
      const snap = await fetchPublicAvailabilitySnapshot(activePropertyId);
      setSnapshot(snap);
    } catch {
      // Snapshot might not exist yet or rules might be pending deploy
    } finally {
      setLoadingSnapshot(false);
    }
  }, [activePropertyId]);

  useEffect(() => {
    setStatusMessage(null);
    setErrorMessage(null);
    loadSnapshot();
  }, [loadSnapshot]);

  const snapshotFingerprint = useMemo(() => getSnapshotFingerprint(snapshot), [snapshot]);
  const isUpToDate = Boolean(snapshot && snapshotFingerprint === localComputed.fingerprint);

  const handleSyncNow = async () => {
    if (!activePropertyId) return;
    setSyncing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await syncPublicAvailability(activePropertyId, propertyName, units, bookings, {
        force: true,
      });
      const fresh = await fetchPublicAvailabilitySnapshot(activePropertyId);
      setSnapshot(fresh);
      setStatusMessage(
        `Synced ${res.roomCount} ${res.roomCount === 1 ? 'unit' : 'units'} and ${res.rangeCount} upcoming booked ${res.rangeCount === 1 ? 'range' : 'ranges'} for ${propertyName}.`,
      );
    } catch (err) {
      setErrorMessage(formatFriendlySaveError(err));
    } finally {
      setSyncing(false);
    }
  };

  const copyText = async (text: string, onSuccess: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onSuccess();
    } catch {
      // Fallback for restricted clipboard contexts
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      onSuccess();
    }
  };

  const handleCopyPrompt = () => {
    copyText(integrationPrompt, () => {
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    });
  };

  const handleCopyUrl = () => {
    copyText(feedUrl, () => {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    });
  };

  const displayRooms = snapshot?.rooms ?? localComputed.payload.rooms;
  const displayRanges = snapshot?.bookedRanges ?? localComputed.payload.bookedRanges;

  return (
    <div className="space-y-5">
      {/* Live Sync Status Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-10 h-10 rounded-lg border border-slate-200 bg-slate-50 text-[#0E5A45] flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[#111827]">
                JB Estates — {propertyName} Availability Feed
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically publishes live unit availability for {propertyName} whenever bookings
                change.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSyncNow}
            disabled={syncing || units.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing…' : 'Sync Now'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
          <div className="bg-slate-50/70 border border-slate-100 rounded-lg p-3">
            <p className="text-[11px] font-medium text-slate-500">Feed Status</p>
            <p className="text-sm font-bold text-[#111827] mt-0.5">
              {loadingSnapshot
                ? 'Checking…'
                : !snapshot
                  ? 'Not published yet'
                  : isUpToDate
                    ? 'Live & up to date'
                    : 'Update pending'}
            </p>
          </div>
          <div className="bg-slate-50/70 border border-slate-100 rounded-lg p-3">
            <p className="text-[11px] font-medium text-slate-500">Published Data</p>
            <p className="text-sm font-bold text-[#111827] mt-0.5">
              {displayRooms.length} rooms · {displayRanges.length} booked{' '}
              {displayRanges.length === 1 ? 'stay' : 'stays'}
            </p>
          </div>
          <div className="bg-slate-50/70 border border-slate-100 rounded-lg p-3">
            <p className="text-[11px] font-medium text-slate-500">Last Updated</p>
            <p className="text-sm font-bold text-[#111827] mt-0.5 truncate">
              {snapshot?.updatedAt ? formatTimestamp(snapshot.updatedAt) : 'Not synced yet'}
            </p>
          </div>
        </div>

        {statusMessage && (
          <p className="text-xs font-medium text-[#0E5A45] bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            {statusMessage}
          </p>
        )}
        {errorMessage && (
          <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {errorMessage}
          </p>
        )}
      </div>

      {/* Connect to your JB Estates website */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[#111827]">
            Connect {propertyName} to Your JB Estates Website
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            No API keys or Firebase setup needed on your website. Copy the ready-made prompt below
            and paste it directly into your JB Estates website project.
          </p>
        </div>

        <ol className="text-xs text-slate-700 space-y-1.5 list-decimal list-inside">
          <li>
            Tap <strong className="font-semibold text-[#111827]">Copy Integration Prompt</strong>{' '}
            below.
          </li>
          <li>
            Open your <strong className="font-semibold text-[#111827]">JB Estates website</strong>{' '}
            project and paste it in.
          </li>
          <li>
            Your website will read live availability directly from this feed whenever visitors pick
            dates for {propertyName}.
          </li>
        </ol>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleCopyPrompt}
            className="inline-flex items-center gap-1.5 px-4 min-h-[40px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
          >
            {copiedPrompt ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Prompt Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Integration Prompt</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleCopyUrl}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] bg-white border border-slate-200 hover:bg-slate-50 text-[#111827] text-xs font-semibold rounded-lg"
          >
            {copiedUrl ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#0E5A45]" />
                <span>Feed URL Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-slate-500" />
                <span>Copy Live Feed URL</span>
              </>
            )}
          </button>
        </div>

        <div className="space-y-1.5 pt-1">
          <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
            Public Read-Only Feed URL
          </p>
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-mono text-[11px] text-slate-700 break-all select-all">
            {feedUrl}
          </div>
        </div>

        <div className="pt-1 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setShowPromptPreview((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#111827]"
          >
            {showPromptPreview ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            <span>{showPromptPreview ? 'Hide prompt preview' : 'Preview prompt text'}</span>
          </button>

          {showPromptPreview && (
            <pre className="mt-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px] leading-relaxed text-slate-700 whitespace-pre-wrap break-words max-h-72 overflow-y-auto font-mono">
              {integrationPrompt}
            </pre>
          )}
        </div>
      </div>

      {/* Privacy & Published Preview Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#0E5A45] shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-[#111827]">
              What&apos;s Shared Publicly (Zero Guest Info)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Only room codes, rates, and anonymous booked date ranges are published. Guest names,
              phone numbers, emails, payment amounts, and notes remain strictly private.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          {/* Rooms list */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Rooms ({displayRooms.length})
            </p>
            {displayRooms.length === 0 ? (
              <p className="text-xs text-slate-500">No rooms available yet.</p>
            ) : (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {displayRooms.map((room) => (
                  <div
                    key={room.code}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-[#111827]">{room.code}</span>
                      <span className="text-slate-500"> · {room.name}</span>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-semibold text-[#111827]">
                        {room.nightlyRate > 0 ? (
                          <>
                            {formatCurrency(room.nightlyRate)}
                            <span className="text-[10px] font-normal text-slate-500">
                              {room.unitType === 'unfurnished' ? '/mo' : '/night'}
                            </span>
                          </>
                        ) : (
                          <span className="text-slate-500 font-medium">Custom rate</span>
                        )}
                      </p>
                      <p
                        className={`text-[10px] font-medium ${
                          room.availableForBooking ? 'text-[#0E5A45]' : 'text-amber-700'
                        }`}
                      >
                        {room.availableForBooking ? 'Bookable' : 'Maintenance'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Upcoming Booked Ranges list */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Active &amp; Upcoming Blocked Dates ({displayRanges.length})
            </p>
            {displayRanges.length === 0 ? (
              <p className="text-xs text-slate-500">
                No active or upcoming bookings right now — all bookable rooms show as available.
              </p>
            ) : (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {displayRanges.map((range) => (
                  <div
                    key={`${range.unitCode}-${range.checkIn}-${range.checkOut}`}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-bold text-[#111827]">{range.unitCode}</span>
                    <span className="text-slate-600 tabular-nums">
                      {formatShortIso(range.checkIn)} &rarr; {formatShortIso(range.checkOut)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

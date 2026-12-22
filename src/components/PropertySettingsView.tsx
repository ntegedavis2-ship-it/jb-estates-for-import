import React, { useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Loader2,
  Pencil,
  Sparkles,
  Waves,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  initializeStarterPropertiesAndUnits,
  updatePropertySettings,
} from '../lib/vismaService';
import {
  formatFriendlySaveError,
  getCurrencyLabel,
  getPropertyCurrency,
  isAdminProfile,
  STARTER_PROPERTIES,
  TOTAL_STARTER_UNITS_COUNT,
} from '../types/visma';

export function PropertySettingsView() {
  const { staffProfile } = useAuth();
  const {
    properties,
    activePropertyId,
    setActivePropertyId,
    units,
    loading,
  } = useVismaData();

  const isAdmin = isAdminProfile(staffProfile);

  const [initializing, setInitializing] = useState(false);
  const [initResult, setInitResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [savingName, setSavingName] = useState(false);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
        Only Admins can manage properties and module settings.
      </div>
    );
  }

  const handleInitializeStarter = async () => {
    if (initializing) return;
    setInitializing(true);
    setError(null);
    setInitResult(null);
    try {
      const res = await initializeStarterPropertiesAndUnits();
      if (res.propertiesCreated === 0 && res.unitsCreated === 0) {
        setInitResult(
          `All ${STARTER_PROPERTIES.length} properties and ${TOTAL_STARTER_UNITS_COUNT} starter units are already set up. Existing rates and bookings were untouched.`,
        );
      } else {
        setInitResult(
          `Setup complete: created ${res.propertiesCreated} ${res.propertiesCreated === 1 ? 'property' : 'properties'} and ${res.unitsCreated} ${res.unitsCreated === 1 ? 'unit' : 'units'}.`,
        );
      }
    } catch (err) {
      setError(formatFriendlySaveError(err));
    } finally {
      setInitializing(false);
    }
  };

  const handleToggleJacuzzi = async (propertyId: string, nextValue: boolean) => {
    setTogglingId(propertyId);
    setError(null);
    try {
      await updatePropertySettings(propertyId, { jacuzziEnabled: nextValue });
    } catch (err) {
      setError(formatFriendlySaveError(err));
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveName = async (e: React.FormEvent, propertyId: string) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    setSavingName(true);
    setError(null);
    try {
      await updatePropertySettings(propertyId, { name: trimmed });
      setEditingId(null);
    } catch (err) {
      setError(formatFriendlySaveError(err));
    } finally {
      setSavingName(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-[#111827]">Property Settings</h2>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
          Manage JB Estates properties, starter units, and optional modules like Jacuzzi.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm font-medium text-red-800">
          {error}
        </div>
      )}

      {initResult && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm font-medium text-emerald-900 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-[#0E5A45] shrink-0 mt-0.5" />
          <span>{initResult}</span>
        </div>
      )}

      {/* One-Click Starter Setup */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E5A45]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>One-Click Starter Setup</span>
            </div>
            <h3 className="text-base font-bold text-[#111827]">
              Initialize JB Estates ({STARTER_PROPERTIES.length} Properties · {TOTAL_STARTER_UNITS_COUNT} Units)
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Creates any missing starter properties and exact Apartment &amp; Rental units in one
              step. Safe to run anytime — existing units, rates, and bookings are never overwritten.
            </p>
          </div>
          <button
            type="button"
            onClick={handleInitializeStarter}
            disabled={initializing}
            className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] bg-[#0E5A45] hover:bg-[#094434] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold rounded-lg shrink-0"
          >
            {initializing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Building2 className="w-4 h-4" />
            )}
            <span>
              {initializing
                ? 'Setting up…'
                : properties.length >= STARTER_PROPERTIES.length
                  ? `Verify / Sync All ${TOTAL_STARTER_UNITS_COUNT} Starter Units`
                  : `Initialize All ${STARTER_PROPERTIES.length} Properties & ${TOTAL_STARTER_UNITS_COUNT} Units`}
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          {STARTER_PROPERTIES.map((sp) => {
            const rentalsCount = sp.units.filter((u) => u.unitType === 'unfurnished').length;
            const apartmentsCount = sp.units.filter((u) => u.unitType === 'serviced').length;
            const isCreated = properties.some((p) => p.id === sp.id);
            const parts: string[] = [];
            if (apartmentsCount > 0) {
              parts.push(`${apartmentsCount} ${apartmentsCount === 1 ? 'Apartment' : 'Apartments'}`);
            }
            if (rentalsCount > 0) {
              parts.push(`${rentalsCount} ${rentalsCount === 1 ? 'Rental' : 'Rentals'}`);
            }
            return (
              <div
                key={sp.id}
                className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-[#111827]">{sp.name}</p>
                  {isCreated && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E5A45]">
                      <Check className="w-3 h-3" />
                      Active
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 tabular-nums">
                  {sp.units.length} units · {parts.join(' · ')}
                </p>
                <p className="text-[11px] font-semibold text-slate-500">
                  Currency: {sp.currency}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Active Properties List & Jacuzzi Module Toggles */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#111827]">
            Configured Properties ({properties.length})
          </h3>
          <span className="text-xs text-slate-500">
            Free-tier mode: only 1 property listens at a time
          </span>
        </div>

        {loading && properties.length === 0 ? (
          <div className="py-12 flex items-center justify-center text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : properties.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-sm text-slate-500">
            No properties initialized yet. Use the button above to create Terracourts, Josen Bunga,
            Hillcrest, and Pretoria West.
          </div>
        ) : (
          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white overflow-hidden">
            {properties.map((prop) => {
              const isSelected = prop.id === activePropertyId;
              const starterDef = STARTER_PROPERTIES.find((s) => s.id === prop.id);
              const isEditing = editingId === prop.id;
              const toggling = togglingId === prop.id;
              const propCurrency = getPropertyCurrency(prop);

              return (
                <div key={prop.id} className="p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-base font-bold text-[#111827]">{prop.name}</h4>
                        <span className="px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-700 rounded-md">
                          {propCurrency}
                        </span>
                        {isSelected && (
                          <span className="px-2 py-0.5 text-[11px] font-semibold bg-[#111827] text-white rounded-md">
                            Currently Selected
                          </span>
                        )}
                        {!isEditing && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(prop.id);
                              setNameInput(prop.name);
                            }}
                            className="inline-flex items-center gap-1 px-2 min-h-[26px] text-xs font-semibold text-slate-600 hover:text-[#111827] border border-slate-200 rounded-md"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Rename</span>
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        ID: <span className="font-mono">{prop.id}</span>
                        {' · '}
                        {getCurrencyLabel(propCurrency)}
                        {isSelected
                          ? ` · ${units.length} loaded ${units.length === 1 ? 'unit' : 'units'}`
                          : starterDef
                            ? ` · ${starterDef.units.length} starter units`
                            : ''}
                      </p>
                    </div>

                    {!isSelected && (
                      <button
                        type="button"
                        onClick={() => setActivePropertyId(prop.id)}
                        className="px-3.5 min-h-[36px] text-xs font-semibold text-[#111827] bg-white border border-slate-200 hover:bg-slate-50 rounded-lg shrink-0"
                      >
                        Switch to {prop.name}
                      </button>
                    )}
                  </div>

                  {isEditing && (
                    <form
                      onSubmit={(e) => handleSaveName(e, prop.id)}
                      className="flex flex-wrap items-center gap-2 pt-1"
                    >
                      <input
                        type="text"
                        required
                        autoFocus
                        maxLength={80}
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        className="flex-1 min-w-[180px] min-h-[38px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                      />
                      <button
                        type="submit"
                        disabled={savingName || !nameInput.trim()}
                        className="px-3.5 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
                      >
                        {savingName ? 'Saving…' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-3 min-h-[38px] bg-white border border-slate-200 text-slate-600 text-xs font-semibold rounded-lg"
                      >
                        Cancel
                      </button>
                    </form>
                  )}

                  {/* Jacuzzi Module Toggle */}
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Waves className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-semibold text-[#111827]">
                          Jacuzzi Module
                        </p>
                        <p className="text-xs text-slate-500">
                          {prop.jacuzziEnabled
                            ? 'Enabled — Jacuzzi bookings, checklist check, and sales tracking are active for this property.'
                            : 'Off by default — Jacuzzi UI and Firestore listener are disabled to save free-tier reads.'}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={toggling}
                      onClick={() => handleToggleJacuzzi(prop.id, !prop.jacuzziEnabled)}
                      className={`px-3.5 min-h-[36px] text-xs font-semibold rounded-lg border shrink-0 transition-colors disabled:opacity-60 ${
                        prop.jacuzziEnabled
                          ? 'bg-[#0E5A45] border-[#0E5A45] text-white hover:bg-[#094434]'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {toggling
                        ? 'Updating…'
                        : prop.jacuzziEnabled
                          ? 'Jacuzzi: ON'
                          : 'Jacuzzi: OFF'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

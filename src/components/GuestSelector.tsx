import React, { useMemo, useState } from 'react';
import { Customer } from '../types/visma';

export type GuestEntryMode = 'new' | 'returning';

interface GuestSelectorProps {
  customers: Customer[];
  mode: GuestEntryMode;
  onModeChange: (mode: GuestEntryMode) => void;
  selectedCustomerId: string;
  guestName: string;
  guestPhone: string;
  onSelectReturning: (customer: Customer) => void;
  onClearSelectedCustomer: () => void;
  onGuestNameChange: (name: string) => void;
  onGuestPhoneChange: (phone: string) => void;
}

/**
 * Clean New Guest / Returning Guest toggle + searchable Guest Name input
 * where saved guests appear right beneath Guest Name as you type or focus.
 */
export function GuestSelector({
  customers,
  mode,
  onModeChange,
  selectedCustomerId,
  guestName,
  guestPhone,
  onSelectReturning,
  onClearSelectedCustomer,
  onGuestNameChange,
  onGuestPhoneChange,
}: GuestSelectorProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const sortedCustomers = useMemo(
    () => [...customers].sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [customers],
  );

  const matchingCustomers = useMemo(() => {
    const q = guestName.trim().toLowerCase();
    if (!q) return sortedCustomers;
    return sortedCustomers.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q),
    );
  }, [sortedCustomers, guestName]);

  return (
    <div className="space-y-3 min-w-0">
      {/* New Guest / Returning Guest Toggle */}
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1.5">Guest Type</label>
        <div className="grid grid-cols-2 gap-1.5 bg-white border border-slate-200 rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => {
              onModeChange('new');
              onClearSelectedCustomer();
              setDropdownOpen(false);
            }}
            className={`min-h-[38px] text-xs font-semibold rounded-md transition-colors ${
              mode === 'new'
                ? 'bg-[#111827] text-white'
                : 'text-slate-600 hover:text-[#111827]'
            }`}
          >
            New Guest
          </button>
          <button
            type="button"
            onClick={() => {
              onModeChange('returning');
              setDropdownOpen(true);
            }}
            className={`min-h-[38px] text-xs font-semibold rounded-md transition-colors ${
              mode === 'returning'
                ? 'bg-[#111827] text-white'
                : 'text-slate-600 hover:text-[#111827]'
            }`}
          >
            Returning Guest
          </button>
        </div>
      </div>

      {/* Guest Name (with searchable guest list underneath in Returning Guest mode) + Phone */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="min-w-0 relative">
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Guest Name
          </label>
          <input
            type="text"
            required
            autoComplete="off"
            placeholder={
              mode === 'returning'
                ? 'Type to search saved guests…'
                : 'Type guest full name'
            }
            value={guestName}
            onFocus={() => {
              if (mode === 'returning') setDropdownOpen(true);
            }}
            onBlur={() => {
              // Allow tap on dropdown row to register before closing
              window.setTimeout(() => setDropdownOpen(false), 160);
            }}
            onChange={(e) => {
              onGuestNameChange(e.target.value);
              if (selectedCustomerId) {
                onClearSelectedCustomer();
              }
              if (mode === 'returning') {
                setDropdownOpen(true);
              }
            }}
            className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-base sm:text-sm bg-white border border-slate-200 rounded-lg text-[#111827] focus:border-[#111827]"
          />

          {mode === 'returning' && dropdownOpen && (
            <div className="mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-md max-h-48 overflow-y-auto divide-y divide-slate-100 z-20">
              {matchingCustomers.length === 0 ? (
                <div className="px-3 py-3 text-xs text-slate-500">
                  {sortedCustomers.length === 0
                    ? 'No saved guests yet. Switch to New Guest to add one.'
                    : 'No saved guest matches that name.'}
                </div>
              ) : (
                matchingCustomers.map((c) => {
                  const isSelected = c.id === selectedCustomerId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onSelectReturning(c);
                        setDropdownOpen(false);
                      }}
                      onClick={() => {
                        onSelectReturning(c);
                        setDropdownOpen(false);
                      }}
                      className={`w-full px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'bg-slate-100 text-[#111827]'
                          : 'bg-white hover:bg-slate-50 text-[#111827]'
                      }`}
                    >
                      <p className="text-sm font-semibold leading-snug break-words">
                        {c.fullName}
                      </p>
                      {(c.phone || c.email) && (
                        <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                          {c.phone || c.email}
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        <div className="min-w-0">
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Phone Number (Optional)
          </label>
          <input
            type="tel"
            placeholder="e.g. 0772 123 456"
            value={guestPhone}
            onChange={(e) => onGuestPhoneChange(e.target.value)}
            className="w-full max-w-full min-w-0 min-h-[44px] px-3 text-base sm:text-sm bg-white border border-slate-200 rounded-lg text-[#111827] focus:border-[#111827]"
          />
        </div>
      </div>
    </div>
  );
}

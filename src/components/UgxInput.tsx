import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { CurrencyCode, getActiveCurrencyCode } from '../types/visma';

interface UgxInputProps {
  id?: string;
  value: number;
  onChange: (next: number) => void;
  step?: number;
  min?: number;
  max?: number;
  required?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  currency?: CurrencyCode;
}

/**
 * Currency input with live comma formatting (e.g. 250,000 or 4,500),
 * 16px font size (prevents mobile zoom), and mobile-friendly
 * down/up stepper buttons (10,000 for UGX, 100 for ZAR).
 */
export function UgxInput({
  id,
  value,
  onChange,
  step,
  min = 0,
  max = 10_000_000_000,
  required,
  placeholder,
  ariaLabel,
  currency,
}: UgxInputProps) {
  const activeCurrency = currency || getActiveCurrencyCode();
  const effectiveStep = step ?? (activeCurrency === 'ZAR' ? 100 : 10000);
  const safeVal = Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  const displayValue = safeVal === 0 ? '' : safeVal.toLocaleString('en-US');

  const adjust = (delta: number) => {
    const next = Math.min(max, Math.max(min, Math.round(safeVal + delta)));
    onChange(next);
  };

  return (
    <div className="flex items-stretch w-full max-w-full min-w-0 bg-white border border-slate-200 rounded-lg overflow-hidden focus-within:border-[#111827] transition-colors">
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        required={required}
        placeholder={placeholder || '0'}
        aria-label={ariaLabel}
        value={displayValue}
        onChange={(e) => {
          const digitsOnly = e.target.value.replace(/[^\d]/g, '');
          if (!digitsOnly) {
            onChange(0);
            return;
          }
          const parsed = Number(digitsOnly);
          if (Number.isFinite(parsed)) {
            onChange(Math.min(max, Math.max(0, parsed)));
          }
        }}
        onBlur={() => {
          if (min > 0 && safeVal < min) {
            onChange(min);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            adjust(effectiveStep);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            adjust(-effectiveStep);
          }
        }}
        className="flex-1 min-w-0 min-h-[46px] px-3 text-base sm:text-[15px] font-semibold tabular-nums bg-transparent text-[#111827] placeholder:text-slate-400 focus:outline-none"
      />

      <button
        type="button"
        tabIndex={-1}
        disabled={safeVal <= min}
        onClick={() => adjust(-effectiveStep)}
        aria-label={`Decrease by ${effectiveStep.toLocaleString()} ${activeCurrency}`}
        className="min-w-[46px] min-h-[46px] flex items-center justify-center border-l border-slate-200 text-slate-600 hover:text-[#111827] hover:bg-slate-50 active:bg-slate-100 disabled:opacity-30 shrink-0 select-none touch-manipulation transition-colors"
      >
        <ChevronDown className="w-5 h-5" />
      </button>

      <button
        type="button"
        tabIndex={-1}
        onClick={() => adjust(effectiveStep)}
        aria-label={`Increase by ${effectiveStep.toLocaleString()} ${activeCurrency}`}
        className="min-w-[46px] min-h-[46px] flex items-center justify-center border-l border-slate-200 text-slate-600 hover:text-[#111827] hover:bg-slate-50 active:bg-slate-100 shrink-0 select-none touch-manipulation transition-colors"
      >
        <ChevronUp className="w-5 h-5" />
      </button>
    </div>
  );
}

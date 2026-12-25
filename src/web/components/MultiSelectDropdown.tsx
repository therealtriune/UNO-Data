import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface MultiSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  icon?: React.ReactNode;
}

interface MultiSelectDropdownProps {
  id: string;
  ariaLabel: string;
  allLabel: string;
  selectedUnitLabel?: string;
  options: MultiSelectOption[];
  selectedValues: string[];
  onChange: (nextValues: string[]) => void;
  minWidth?: number;
  maxWidth?: number;
  searchPlaceholder?: string;
}

export const MultiSelectDropdown: React.FC<MultiSelectDropdownProps> = ({
  id,
  ariaLabel,
  allLabel,
  selectedUnitLabel = 'selected',
  options,
  selectedValues,
  onChange,
  minWidth = 170,
  maxWidth = 300,
  searchPlaceholder = 'Search...',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selectedSet = useMemo(() => new Set(selectedValues), [selectedValues]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.sublabel || '').toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q)
    );
  }, [options, query]);

  const buttonLabel = useMemo(() => {
    if (selectedValues.length === 0) return allLabel;
    if (selectedValues.length === 1) {
      const match = options.find((o) => o.value === selectedValues[0]);
      return match ? match.label : selectedValues[0];
    }
    return `${selectedValues.length} ${selectedUnitLabel}`;
  }, [selectedValues, options, allLabel, selectedUnitLabel]);

  const toggleValue = (value: string) => {
    if (selectedSet.has(value)) {
      onChange(selectedValues.filter((v) => v !== value));
    } else {
      onChange([...selectedValues, value]);
    }
  };

  const handleSelectVisible = () => {
    const next = new Set(selectedValues);
    for (const opt of filteredOptions) next.add(opt.value);
    // Keep canonical order of options where possible
    const allOrdered = options.map((o) => o.value).filter((v) => next.has(v));
    if (allOrdered.length === options.length) {
      onChange([]);
    } else {
      onChange(allOrdered);
    }
  };

  const showSearch = options.length > 6;

  return (
    <div
      ref={wrapRef}
      style={{
        position: 'relative',
        display: 'inline-flex',
        minWidth,
        maxWidth,
      }}
    >
      <button
        type="button"
        id={id}
        className="select select-inline"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          width: '100%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          cursor: 'pointer',
          paddingRight: 10,
          textAlign: 'left',
          borderColor: selectedValues.length > 0 ? '#FA6F6180' : undefined,
          backgroundColor: selectedValues.length > 0 ? '#FFFCF8' : undefined,
        }}
      >
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontWeight: selectedValues.length > 0 ? 600 : 500,
          }}
        >
          {buttonLabel}
        </span>
        <ChevronDown
          size={14}
          style={{
            flexShrink: 0,
            color: '#6E625A',
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 140ms ease',
          }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label={ariaLabel}
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            zIndex: 60,
            minWidth: Math.max(minWidth, 250),
            maxWidth: 360,
            background: '#FFFCF8',
            border: '1px solid #E2D5C8',
            borderRadius: 12,
            boxShadow: '0 12px 32px -12px #1C16133D, 0 2px 6px #1C161314',
            overflow: 'hidden',
          }}
        >
          {showSearch && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '9px 12px',
                borderBottom: '1px solid #EFE5DA',
                background: '#FAF5EE',
              }}
            >
              <Search size={13} style={{ color: '#8A7D75', flexShrink: 0 }} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                autoFocus
                style={{
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  fontSize: 13,
                  color: '#1C1613',
                  width: '100%',
                }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    cursor: 'pointer',
                    color: '#8A7D75',
                    display: 'inline-flex',
                  }}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '7px 12px',
              borderBottom: '1px solid #EFE5DA',
              fontSize: 11.5,
              color: '#6E625A',
            }}
          >
            <span>
              {selectedValues.length === 0 ? 'All included' : `${selectedValues.length} selected`}
            </span>
            <div style={{ display: 'inline-flex', gap: 10 }}>
              {filteredOptions.length > 1 && (
                <button
                  type="button"
                  onClick={handleSelectVisible}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    cursor: 'pointer',
                    color: '#1F6B5C',
                    fontWeight: 600,
                    fontSize: 11.5,
                  }}
                >
                  {query.trim() ? 'Select matches' : 'Select all'}
                </button>
              )}
              {selectedValues.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    cursor: 'pointer',
                    color: '#B44438',
                    fontWeight: 600,
                    fontSize: 11.5,
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div style={{ maxHeight: 280, overflowY: 'auto', padding: '5px 0' }}>
            <button
              type="button"
              role="option"
              aria-selected={selectedValues.length === 0}
              onClick={() => onChange([])}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                padding: '8px 12px',
                border: 'none',
                background: selectedValues.length === 0 ? '#FA6F6114' : 'transparent',
                color: '#1C1613',
                cursor: 'pointer',
                fontSize: 13,
                textAlign: 'left',
              }}
            >
              <span
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 4,
                  flexShrink: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: selectedValues.length === 0 ? '1px solid #FA6F61' : '1px solid #CFC1B4',
                  background: selectedValues.length === 0 ? '#FA6F61' : '#FFFFFF',
                  color: '#FFFFFF',
                }}
              >
                {selectedValues.length === 0 && <Check size={11} strokeWidth={3} />}
              </span>
              <span style={{ fontWeight: selectedValues.length === 0 ? 600 : 500 }}>{allLabel}</span>
            </button>

            {filteredOptions.map((opt) => {
              const checked = selectedSet.has(opt.value);
              return (
                <button
                  key={`${opt.value}-${opt.sublabel || ''}`}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  onClick={() => toggleValue(opt.value)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 9,
                    padding: '8px 12px',
                    border: 'none',
                    background: checked ? '#FA6F6114' : 'transparent',
                    color: '#1C1613',
                    cursor: 'pointer',
                    fontSize: 13,
                    textAlign: 'left',
                  }}
                >
                  <span
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 4,
                      flexShrink: 0,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      border: checked ? '1px solid #FA6F61' : '1px solid #CFC1B4',
                      background: checked ? '#FA6F61' : '#FFFFFF',
                      color: '#FFFFFF',
                    }}
                  >
                    {checked && <Check size={11} strokeWidth={3} />}
                  </span>
                  {opt.icon && (
                    <span style={{ display: 'inline-flex', flexShrink: 0 }}>{opt.icon}</span>
                  )}
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span
                      style={{
                        display: 'block',
                        fontWeight: checked ? 600 : 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {opt.label}
                    </span>
                    {opt.sublabel && (
                      <span
                        style={{
                          display: 'block',
                          fontSize: 11,
                          color: '#7A6D65',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {opt.sublabel}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}

            {filteredOptions.length === 0 && (
              <div style={{ padding: '16px 12px', fontSize: 12.5, color: '#7A6D65', textAlign: 'center' }}>
                No matching options.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, MapPin, Search, X } from 'lucide-react';
import { NeighborhoodFeeRule, StructuredAddress } from '../types';
import {
  ALL_CRICIUMA_NEIGHBORHOODS,
  CRICIUMA_NEIGHBORHOOD_GROUPS,
  findCanonicalCriciumaNeighborhood,
  normalizeNeighborhoodKey,
} from '../data/criciumaNeighborhoods';

interface AddressInputWithGpsProps {
  label: string;
  value: string;
  onChange: (nextAddress: string) => void;
  required?: boolean;
  placeholder?: string;
  neighborhoodFees?: NeighborhoodFeeRule[];
}

interface SearchableNeighborhoodPickerProps {
  value: string;
  required?: boolean;
  customNeighborhoods: string[];
  onSelect: (nextBairro: string) => void;
}

const SearchableNeighborhoodPicker: React.FC<SearchableNeighborhoodPickerProps> = ({
  value,
  required = false,
  customNeighborhoods,
  onSelect,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [filterActive, setFilterActive] = useState(false);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
        setFilterActive(false);
        setQuery(value);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen, value]);

  const activeQueryNorm = filterActive ? normalizeNeighborhoodKey(query) : '';

  const filteredSections = useMemo(() => {
    const sections = [
      ...CRICIUMA_NEIGHBORHOOD_GROUPS.map((g) => ({
        regionId: g.regionId,
        regionLabel: g.regionLabel,
        items: g.neighborhoods.filter((name) => {
          if (!activeQueryNorm) return true;
          return (
            normalizeNeighborhoodKey(name).includes(activeQueryNorm) ||
            normalizeNeighborhoodKey(g.regionLabel).includes(activeQueryNorm)
          );
        }),
      })),
      ...(customNeighborhoods.length > 0
        ? [
            {
              regionId: 'custom',
              regionLabel: 'Outros Bairros Cadastrados pela Loja',
              items: customNeighborhoods.filter((name) => {
                if (!activeQueryNorm) return true;
                return normalizeNeighborhoodKey(name).includes(activeQueryNorm);
              }),
            },
          ]
        : []),
    ];
    return sections.filter((s) => s.items.length > 0);
  }, [activeQueryNorm, customNeighborhoods]);

  const flatMatches = useMemo(
    () => filteredSections.flatMap((s) => s.items),
    [filteredSections]
  );

  const trimmedQuery = query.trim();
  const hasExactMatch = useMemo(() => {
    const qNorm = normalizeNeighborhoodKey(trimmedQuery);
    if (!qNorm) return false;
    return flatMatches.some((m) => normalizeNeighborhoodKey(m) === qNorm);
  }, [flatMatches, trimmedQuery]);

  const commitSelection = (nextName: string) => {
    const clean = nextName.trim();
    setQuery(clean);
    setIsOpen(false);
    setFilterActive(false);
    onSelect(clean);
  };

  const selectedNorm = normalizeNeighborhoodKey(value);

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          required={required}
          value={query}
          onFocus={() => {
            setIsOpen(true);
            setFilterActive(false);
          }}
          onClick={() => {
            setIsOpen(true);
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            setQuery(nextVal);
            setFilterActive(true);
            setIsOpen(true);
            if (!nextVal.trim()) {
              onSelect('');
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setIsOpen(false);
              setFilterActive(false);
              setQuery(value);
              return;
            }
            if (e.key === 'Enter' && isOpen) {
              e.preventDefault();
              if (flatMatches.length === 1) {
                commitSelection(flatMatches[0]);
              } else if (trimmedQuery) {
                const exact = flatMatches.find(
                  (m) =>
                    normalizeNeighborhoodKey(m) ===
                    normalizeNeighborhoodKey(trimmedQuery)
                );
                commitSelection(exact || trimmedQuery);
              }
            }
          }}
          placeholder="Digite para localizar ou selecione o bairro..."
          autoComplete="off"
          className={`w-full pl-8 pr-14 py-2 rounded-lg border bg-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F] ${
            required && !value.trim()
              ? 'border-red-300 ring-1 ring-red-200'
              : 'border-slate-300'
          }`}
        />
        <div className="absolute right-2 flex items-center gap-0.5">
          {(query || value) && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFilterActive(false);
                onSelect('');
                setIsOpen(true);
                inputRef.current?.focus();
              }}
              aria-label="Limpar bairro"
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setIsOpen((prev) => !prev);
              setFilterActive(false);
            }}
            aria-label={isOpen ? 'Fechar lista de bairros' : 'Abrir lista de bairros'}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-xl max-h-64 overflow-y-auto py-1">
          {filteredSections.map((section) => (
            <div key={section.regionId} className="py-1">
              <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[#23388F] bg-slate-50/90 sticky top-0">
                {section.regionLabel}
              </div>
              {section.items.map((name) => {
                const isSelected =
                  selectedNorm !== '' &&
                  normalizeNeighborhoodKey(name) === selectedNorm;
                return (
                  <button
                    key={name}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commitSelection(name);
                    }}
                    className={`w-full text-left px-3.5 py-2 text-xs sm:text-sm flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50 text-[#23388F] font-bold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{name}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#23388F] shrink-0" />}
                  </button>
                );
              })}
            </div>
          ))}

          {trimmedQuery && !hasExactMatch && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                commitSelection(trimmedQuery);
              }}
              className="w-full text-left px-3.5 py-2.5 text-xs font-bold text-[#E11D23] bg-red-50/70 hover:bg-red-50 border-t border-slate-100 cursor-pointer"
            >
              Usar &ldquo;{trimmedQuery}&rdquo; como bairro
            </button>
          )}

          {filteredSections.length === 0 && !trimmedQuery && (
            <p className="px-3.5 py-3 text-xs text-slate-500 text-center">
              Nenhum bairro encontrado.
            </p>
          )}
        </div>
      )}
    </div>
  );
};

function formatCep(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function formatStructuredAddress(fields: StructuredAddress): string {
  const line1 = [fields.logradouro.trim(), fields.numero.trim()]
    .filter(Boolean)
    .join(', ');
  const parts = [line1, fields.bairro.trim(), fields.cidadeUf.trim()].filter(Boolean);
  let formatted = parts.join(' - ');
  if (fields.cep.trim()) {
    formatted += `${formatted ? ' - ' : ''}${formatCep(fields.cep.trim())}`;
  }
  if (fields.referencia.trim()) {
    formatted += `${formatted ? ' / ' : ''}Ref: ${fields.referencia.trim()}`;
  }
  return formatted.slice(0, 238);
}

export function parseStructuredAddress(raw: string): StructuredAddress {
  const result: StructuredAddress = {
    logradouro: '',
    numero: '',
    bairro: '',
    cidadeUf: '',
    cep: '',
    referencia: '',
  };
  let working = (raw || '').trim();
  if (!working) return result;

  // Extract Ref: ... or (Ref: ...)
  const slashRefMatch = working.match(/\s*\/\s*Ref:\s*(.+)$/i);
  const parenRefMatch = working.match(/\s*\(Ref:\s*([^)]+)\)\s*$/i);
  if (parenRefMatch) {
    result.referencia = parenRefMatch[1].trim();
    working = working.slice(0, parenRefMatch.index).trim();
  } else if (slashRefMatch) {
    result.referencia = slashRefMatch[1].trim();
    working = working.slice(0, slashRefMatch.index).trim();
  }

  // Extract CEP (8 digits or 00000-000)
  const cepMatch = working.match(/(?:CEP\s*)?(\d{5}-\d{3})/i);
  if (cepMatch) {
    result.cep = cepMatch[1];
    working = working
      .replace(cepMatch[0], '')
      .replace(/[,-]\s*Brazil\b/i, '')
      .replace(/[,-]\s*Brasil\b/i, '')
      .replace(/\s*[-,]\s*$/g, '')
      .trim();
  }

  // Remove trailing country
  working = working.replace(/,\s*(?:Brazil|Brasil)\s*$/i, '').trim();

  // Split by " - "
  const segments = working
    .split(/\s+-\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length >= 1) {
    const first = segments[0];
    const commaMatch = first.match(/^(.+?),\s*([^,]+)$/);
    if (commaMatch) {
      const partA = commaMatch[1].trim();
      const partB = commaMatch[2].trim();
      if (/^(?:n[º°o]\.?\s*)?\d+[A-Za-z]?$/i.test(partA) && !/^\d+$/.test(partB)) {
        result.numero = partA.replace(/^(?:n[º°o]\.?|num\.?)\s*/i, '').trim();
        result.logradouro = partB;
      } else {
        result.logradouro = partA;
        result.numero = partB.replace(/^(?:n[º°o]\.?|num\.?)\s*/i, '').trim();
      }
    } else {
      const numMatch = first.match(/^(.+?)\s+(?:n[º°o]\.?|num\.?)\s*([0-9A-Za-z/-]+)$/i);
      if (numMatch) {
        result.logradouro = numMatch[1].trim();
        result.numero = numMatch[2].trim();
      } else {
        result.logradouro = first;
      }
    }
  }
  if (segments.length >= 2) {
    const seg1 = segments[1];
    const bairroCidadeMatch = seg1.match(/^(.+?),\s*([^,]+)$/);
    if (bairroCidadeMatch && segments.length >= 3 && /^[A-Z]{2}$/.test(segments[2])) {
      result.bairro = bairroCidadeMatch[1].trim();
      result.cidadeUf = `${bairroCidadeMatch[2].trim()}/${segments[2].trim()}`;
    } else {
      result.bairro = seg1;
    }
  }
  if (segments.length >= 3 && !result.cidadeUf) {
    if (segments.length >= 4 && /^[A-Z]{2}$/.test(segments[3])) {
      result.cidadeUf = `${segments[2]}/${segments[3]}`;
    } else {
      result.cidadeUf = segments[2];
    }
  }

  return result;
}

export function hasHouseNumber(address: string): boolean {
  const trimmed = (address || '').trim();
  if (!trimmed) return false;
  const parsed = parseStructuredAddress(trimmed);
  if (parsed.numero.trim().length > 0) return true;
  const firstSegment = trimmed.split(/\s+-\s+/)[0] || trimmed;
  return /\b(?:s\/?n|km\s*\d+)\b/i.test(firstSegment) || /[,\s]\d+[A-Za-z]?\b/.test(firstSegment);
}

export function hasRequiredAddressParts(address: string): {
  valid: boolean;
  missing: string[];
} {
  const parsed = parseStructuredAddress(address);
  const missing: string[] = [];
  if (!parsed.logradouro.trim()) missing.push('Logradouro (Rua / Av.)');
  if (!parsed.numero.trim() && !hasHouseNumber(address)) missing.push('Número');
  if (!parsed.bairro.trim()) missing.push('Bairro');
  if (!parsed.cidadeUf.trim()) missing.push('Cidade / UF');
  return { valid: missing.length === 0, missing };
}

export const AddressInputWithGps: React.FC<AddressInputWithGpsProps> = ({
  label,
  value,
  onChange,
  required = false,
  placeholder = 'Ex: Av. Santos Dumont, 120 - São Luiz - Criciúma/SC',
  neighborhoodFees = [],
}) => {
  const [manualFieldsOpen, setManualFieldsOpen] = useState(
    () => Boolean(required && !hasRequiredAddressParts(value).valid)
  );
  const [logradouro, setLogradouro] = useState('');
  const [numero, setNumero] = useState('');
  const [bairro, setBairro] = useState('');
  const [cidadeUf, setCidadeUf] = useState('');
  const [cep, setCep] = useState('');
  const [referencia, setReferencia] = useState('');
  const lastEmittedRef = useRef<string>('');

  const customNeighborhoods = useMemo(() => {
    const canonicalSet = new Set(
      ALL_CRICIUMA_NEIGHBORHOODS.map((n) => normalizeNeighborhoodKey(n))
    );
    const seen = new Set<string>();
    const customList: string[] = [];

    for (const rule of neighborhoodFees) {
      if (!rule || !rule.neighborhood.trim()) continue;
      const cleanName = rule.neighborhood.trim();
      const norm = normalizeNeighborhoodKey(cleanName);
      const canonical = findCanonicalCriciumaNeighborhood(cleanName);

      if (!canonical && !canonicalSet.has(norm) && !seen.has(norm)) {
        seen.add(norm);
        customList.push(cleanName);
      }
    }

    return customList;
  }, [neighborhoodFees]);

  // Sync structured fields whenever external value changes (e.g. saved profile address)
  useEffect(() => {
    if (value === lastEmittedRef.current) return;
    const parsed = parseStructuredAddress(value);
    setLogradouro(parsed.logradouro);
    setNumero(parsed.numero);
    const canonical = parsed.bairro
      ? findCanonicalCriciumaNeighborhood(parsed.bairro) || parsed.bairro
      : '';
    setBairro(canonical);
    setCidadeUf(parsed.cidadeUf);
    setCep(parsed.cep);
    setReferencia(parsed.referencia);
  }, [value]);

  const handleFieldChange = (
    field: 'logradouro' | 'numero' | 'bairro' | 'cidadeUf' | 'cep' | 'referencia',
    rawVal: string,
    autoFillCityIfEmpty = false
  ) => {
    const val = field === 'cep' ? formatCep(rawVal) : rawVal;
    const nextCidadeUf =
      autoFillCityIfEmpty && !cidadeUf.trim() ? 'Criciúma/SC' : cidadeUf;
    const next: StructuredAddress = {
      logradouro,
      numero,
      bairro,
      cidadeUf: field === 'cidadeUf' ? val : nextCidadeUf,
      cep,
      referencia,
      [field]: val,
    };
    if (field === 'logradouro') setLogradouro(val);
    if (field === 'numero') setNumero(val);
    if (field === 'bairro') setBairro(val);
    if (field === 'cidadeUf') {
      setCidadeUf(val);
    } else if (autoFillCityIfEmpty && !cidadeUf.trim()) {
      setCidadeUf('Criciúma/SC');
    }
    if (field === 'cep') setCep(val);
    if (field === 'referencia') setReferencia(val);

    const formatted = formatStructuredAddress(next);
    lastEmittedRef.current = formatted;
    onChange(formatted);
  };

  const handleNeighborhoodSelect = (selected: string) => {
    const isKnown = Boolean(
      findCanonicalCriciumaNeighborhood(selected) ||
        customNeighborhoods.some(
          (c) => normalizeNeighborhoodKey(c) === normalizeNeighborhoodKey(selected)
        )
    );
    handleFieldChange('bairro', selected, Boolean(selected && isKnown));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-bold text-slate-700">{label}</label>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setManualFieldsOpen((prev) => !prev)}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5" />
            {manualFieldsOpen ? 'Ocultar campos' : 'Editar campos'}
          </button>
        </div>
      </div>

      <input
        type="text"
        required={required}
        value={value}
        onChange={(e) => {
          lastEmittedRef.current = '';
          onChange(e.target.value);
        }}
        placeholder={placeholder}
        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
      />

      {!manualFieldsOpen && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <span className="text-[11px] font-bold text-slate-700 whitespace-nowrap">
            Selecionar Bairro:
          </span>
          <div className="flex-1 min-w-0">
            <SearchableNeighborhoodPicker
              value={bairro}
              required={required}
              customNeighborhoods={customNeighborhoods}
              onSelect={handleNeighborhoodSelect}
            />
          </div>
        </div>
      )}

      {manualFieldsOpen && (
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
          <p className="text-[11px] font-bold text-[#23388F]">
            Logradouro, Número - Bairro - Cidade/UF - CEP / Ponto de referência
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-8">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Logradouro (Rua / Av.) {required ? <span className="text-[#E11D23]">*</span> : ''}
              </label>
              <input
                type="text"
                required={required}
                value={logradouro}
                onChange={(e) => handleFieldChange('logradouro', e.target.value)}
                placeholder="Ex: Av. Santos Dumont"
                className={`w-full px-3 py-2 rounded-lg border bg-white text-xs sm:text-sm ${
                  required && !logradouro.trim()
                    ? 'border-red-300 ring-1 ring-red-200'
                    : 'border-slate-300'
                }`}
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Número {required ? <span className="text-[#E11D23]">*</span> : ''}
              </label>
              <input
                type="text"
                required={required}
                value={numero}
                onChange={(e) => handleFieldChange('numero', e.target.value)}
                placeholder="Ex: 120"
                className={`w-full px-3 py-2 rounded-lg border bg-white text-xs sm:text-sm ${
                  required && !numero.trim()
                    ? 'border-red-300 ring-1 ring-red-200'
                    : 'border-slate-300'
                }`}
              />
            </div>
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Bairro {required ? <span className="text-[#E11D23]">*</span> : ''}
              </label>
              <SearchableNeighborhoodPicker
                value={bairro}
                required={required}
                customNeighborhoods={customNeighborhoods}
                onSelect={handleNeighborhoodSelect}
              />
            </div>
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Cidade / UF {required ? <span className="text-[#E11D23]">*</span> : ''}
              </label>
              <input
                type="text"
                required={required}
                value={cidadeUf}
                onChange={(e) => handleFieldChange('cidadeUf', e.target.value)}
                placeholder="Ex: Criciúma/SC"
                className={`w-full px-3 py-2 rounded-lg border bg-white text-xs sm:text-sm ${
                  required && !cidadeUf.trim()
                    ? 'border-red-300 ring-1 ring-red-200'
                    : 'border-slate-300'
                }`}
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                CEP (opcional)
              </label>
              <input
                type="text"
                value={cep}
                onChange={(e) => handleFieldChange('cep', e.target.value)}
                placeholder="Ex: 88800-000"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-mono-num"
              />
            </div>
            <div className="sm:col-span-8">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Ponto de referência (opcional)
              </label>
              <input
                type="text"
                value={referencia}
                onChange={(e) => handleFieldChange('referencia', e.target.value)}
                placeholder="Ex: Próximo à praça / portão azul"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

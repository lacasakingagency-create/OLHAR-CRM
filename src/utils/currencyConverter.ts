export interface CurrencyOption {
  symbol: string;
  isoCode: 'AOA' | 'EUR' | 'BRL' | 'USD' | 'GBP';
  label: string;
}

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  { symbol: 'Kz', isoCode: 'AOA', label: 'Kz (Kwanza)' },
  { symbol: '€', isoCode: 'EUR', label: '€ (Euro)' },
  { symbol: 'R$', isoCode: 'BRL', label: 'R$ (Real)' },
  { symbol: 'USD', isoCode: 'USD', label: 'USD (Dólar)' },
  { symbol: '£', isoCode: 'GBP', label: '£ (Libra)' },
];

export interface ExchangeRatesSnapshot {
  base: 'USD';
  rates: Record<'AOA' | 'EUR' | 'BRL' | 'USD' | 'GBP', number>;
  updatedAt: number;
  source: 'live' | 'cached' | 'reference';
  providerName: string;
}

const RATES_STORAGE_KEY = 'olhar_crm_fx_rates_v1';

const REFERENCE_RATES_USD: ExchangeRatesSnapshot['rates'] = {
  USD: 1,
  AOA: 915,
  EUR: 0.92,
  BRL: 5.75,
  GBP: 0.79,
};

export function currencySymbolToIso(
  symbol: string,
): 'AOA' | 'EUR' | 'BRL' | 'USD' | 'GBP' {
  const s = (symbol || '').trim().toUpperCase();
  if (s === '€' || s === 'EUR') return 'EUR';
  if (s === 'R$' || s === 'BRL') return 'BRL';
  if (s === 'USD' || s === '$') return 'USD';
  if (s === '£' || s === 'GBP') return 'GBP';
  return 'AOA';
}

export function loadCachedExchangeRates(): ExchangeRatesSnapshot {
  try {
    const raw = localStorage.getItem(RATES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ExchangeRatesSnapshot;
      if (
        parsed &&
        parsed.rates &&
        typeof parsed.rates.AOA === 'number' &&
        typeof parsed.rates.EUR === 'number' &&
        typeof parsed.rates.BRL === 'number' &&
        typeof parsed.rates.GBP === 'number'
      ) {
        return {
          ...parsed,
          source: 'cached',
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }

  return {
    base: 'USD',
    rates: { ...REFERENCE_RATES_USD },
    updatedAt: Date.now(),
    source: 'reference',
    providerName: 'Taxa de referência local',
  };
}

function saveCachedRates(snapshot: ExchangeRatesSnapshot): void {
  try {
    localStorage.setItem(RATES_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchLiveExchangeRates(): Promise<ExchangeRatesSnapshot> {
  // 1. Primary live provider (supports AOA, EUR, BRL, USD, GBP with CORS and no API key)
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: controller.signal,
    });
    window.clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json()) as {
        result?: string;
        rates?: Record<string, number>;
      };
      if (
        data?.result === 'success' &&
        data.rates &&
        typeof data.rates.AOA === 'number' &&
        typeof data.rates.EUR === 'number' &&
        typeof data.rates.BRL === 'number' &&
        typeof data.rates.GBP === 'number'
      ) {
        const snapshot: ExchangeRatesSnapshot = {
          base: 'USD',
          rates: {
            USD: 1,
            AOA: data.rates.AOA,
            EUR: data.rates.EUR,
            BRL: data.rates.BRL,
            GBP: data.rates.GBP,
          },
          updatedAt: Date.now(),
          source: 'live',
          providerName: 'ExchangeRate-API (Tempo Real)',
        };
        saveCachedRates(snapshot);
        return snapshot;
      }
    }
  } catch {
    // Try secondary live provider
  }

  // 2. Secondary live provider
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
      { signal: controller.signal },
    );
    clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json()) as { usd?: Record<string, number> };
      const u = data?.usd;
      if (
        u &&
        typeof u.aoa === 'number' &&
        typeof u.eur === 'number' &&
        typeof u.brl === 'number' &&
        typeof u.gbp === 'number'
      ) {
        const snapshot: ExchangeRatesSnapshot = {
          base: 'USD',
          rates: {
            USD: 1,
            AOA: u.aoa,
            EUR: u.eur,
            BRL: u.brl,
            GBP: u.gbp,
          },
          updatedAt: Date.now(),
          source: 'live',
          providerName: 'Currency-API (Tempo Real)',
        };
        saveCachedRates(snapshot);
        return snapshot;
      }
    }
  } catch {
    // Fallback to cached or reference rates
  }

  return loadCachedExchangeRates();
}

export function getConversionRate(
  fromSymbol: string,
  toSymbol: string,
  snapshot: ExchangeRatesSnapshot,
): number {
  const fromIso = currencySymbolToIso(fromSymbol);
  const toIso = currencySymbolToIso(toSymbol);
  if (fromIso === toIso) return 1;
  const fromRate = snapshot.rates[fromIso] || REFERENCE_RATES_USD[fromIso];
  const toRate = snapshot.rates[toIso] || REFERENCE_RATES_USD[toIso];
  if (!fromRate || !toRate) return 1;
  return toRate / fromRate;
}

export function convertCurrencyValue(
  amount: number | undefined,
  fromSymbol: string,
  toSymbol: string,
  snapshot: ExchangeRatesSnapshot,
): number | undefined {
  if (amount === undefined || amount === null || Number.isNaN(amount)) {
    return undefined;
  }
  if (amount <= 0) return amount;
  const rate = getConversionRate(fromSymbol, toSymbol, snapshot);
  if (rate === 1) return amount;
  const converted = amount * rate;
  // Preserve 2 decimals for major currencies; clean rounding for high-nominal currencies like AOA
  if (currencySymbolToIso(toSymbol) === 'AOA' && converted >= 100) {
    return Math.round(converted);
  }
  return Math.round(converted * 100) / 100;
}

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

export type SupportedIsoCurrency = 'AOA' | 'EUR' | 'BRL' | 'USD' | 'GBP';

export interface DetectedLocaleCurrency {
  countryCode: string;
  countryName: string;
  currencyCode: SupportedIsoCurrency;
  currencySymbol: string;
  source: 'geo-ip' | 'timezone' | 'locale' | 'default';
}

const EUROZONE_COUNTRIES = new Set([
  'PT', 'ES', 'FR', 'DE', 'IT', 'NL', 'BE', 'IE', 'AT', 'FI',
  'GR', 'LU', 'SK', 'SI', 'EE', 'LV', 'LT', 'CY', 'MT', 'HR',
]);

const COUNTRY_NAMES_PT: Record<string, string> = {
  AO: 'Angola',
  BR: 'Brasil',
  PT: 'Portugal',
  ES: 'Espanha',
  FR: 'França',
  DE: 'Alemanha',
  IT: 'Itália',
  NL: 'Países Baixos',
  BE: 'Bélgica',
  IE: 'Irlanda',
  AT: 'Áustria',
  FI: 'Finlândia',
  GR: 'Grécia',
  LU: 'Luxemburgo',
  GB: 'Reino Unido',
  UK: 'Reino Unido',
  US: 'Estados Unidos',
  CA: 'Canadá',
  MZ: 'Moçambique',
  CV: 'Cabo Verde',
  ST: 'São Tomé e Príncipe',
  GW: 'Guiné-Bissau',
};

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  'Africa/Luanda': 'AO',
  'Europe/Lisbon': 'PT',
  'Atlantic/Madeira': 'PT',
  'Atlantic/Azores': 'PT',
  'Europe/Madrid': 'ES',
  'Atlantic/Canary': 'ES',
  'Europe/Paris': 'FR',
  'Europe/Berlin': 'DE',
  'Europe/Rome': 'IT',
  'Europe/Amsterdam': 'NL',
  'Europe/Brussels': 'BE',
  'Europe/Dublin': 'IE',
  'Europe/Vienna': 'AT',
  'Europe/Helsinki': 'FI',
  'Europe/Athens': 'GR',
  'Europe/Luxembourg': 'LU',
  'Europe/London': 'GB',
  'America/Sao_Paulo': 'BR',
  'America/Fortaleza': 'BR',
  'America/Manaus': 'BR',
  'America/Belem': 'BR',
  'America/Recife': 'BR',
  'America/Bahia': 'BR',
  'America/Cuiaba': 'BR',
  'America/Porto_Velho': 'BR',
  'America/Rio_Branco': 'BR',
  'America/Boa_Vista': 'BR',
  'America/Noronha': 'BR',
  'America/Maceio': 'BR',
  'America/Campo_Grande': 'BR',
  'America/New_York': 'US',
  'America/Chicago': 'US',
  'America/Denver': 'US',
  'America/Los_Angeles': 'US',
  'America/Phoenix': 'US',
  'America/Anchorage': 'US',
  'Pacific/Honolulu': 'US',
};

export function currencySymbolToIso(symbol: string): SupportedIsoCurrency {
  const s = (symbol || '').trim().toUpperCase();
  if (s === '€' || s === 'EUR') return 'EUR';
  if (s === 'R$' || s === 'BRL') return 'BRL';
  if (s === 'USD' || s === '$') return 'USD';
  if (s === '£' || s === 'GBP') return 'GBP';
  return 'AOA';
}

export function currencyIsoToSymbol(isoCode: string): string {
  const iso = (isoCode || '').trim().toUpperCase();
  if (iso === 'EUR' || iso === '€') return '€';
  if (iso === 'BRL' || iso === 'R$') return 'R$';
  if (iso === 'USD' || iso === '$') return 'USD';
  if (iso === 'GBP' || iso === '£') return '£';
  return 'Kz';
}

export function countryCodeToCurrency(countryCode?: string): SupportedIsoCurrency {
  const code = (countryCode || '').trim().toUpperCase();
  if (code === 'AO') return 'AOA';
  if (code === 'BR') return 'BRL';
  if (code === 'GB' || code === 'UK') return 'GBP';
  if (EUROZONE_COUNTRIES.has(code)) return 'EUR';
  return 'USD';
}

export function getCountryNamePt(countryCode?: string): string {
  const code = (countryCode || '').trim().toUpperCase();
  return COUNTRY_NAMES_PT[code] || code || 'Internacional';
}

export function detectLocalCurrencySync(): DetectedLocaleCurrency {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const tzCountry = TIMEZONE_TO_COUNTRY[tz];
    if (tzCountry) {
      const currencyCode = countryCodeToCurrency(tzCountry);
      return {
        countryCode: tzCountry,
        countryName: getCountryNamePt(tzCountry),
        currencyCode,
        currencySymbol: currencyIsoToSymbol(currencyCode),
        source: 'timezone',
      };
    }

    if (typeof navigator !== 'undefined') {
      const candidates = [
        ...(Array.isArray(navigator.languages) ? navigator.languages : []),
        navigator.language,
      ].filter(Boolean);
      for (const lang of candidates) {
        const parts = lang.split(/[-_]/);
        const region = parts.length >= 2 ? parts[1].toUpperCase() : '';
        if (region && region.length === 2) {
          const currencyCode = countryCodeToCurrency(region);
          return {
            countryCode: region,
            countryName: getCountryNamePt(region),
            currencyCode,
            currencySymbol: currencyIsoToSymbol(currencyCode),
            source: 'locale',
          };
        }
      }
    }
  } catch {
    // Fallback below
  }

  return {
    countryCode: 'US',
    countryName: 'Internacional',
    currencyCode: 'USD',
    currencySymbol: 'USD',
    source: 'default',
  };
}

export async function detectCountryAndCurrency(): Promise<DetectedLocaleCurrency> {
  const fallback = detectLocalCurrencySync();
  if (typeof fetch !== 'function') return fallback;

  // 1. Primary public geo-IP lookup (no API key required, HTTPS + CORS)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('https://ipwho.is/', { signal: controller.signal });
    clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json()) as {
        success?: boolean;
        country_code?: string;
        country?: string;
      };
      const code = (data?.country_code || '').trim().toUpperCase();
      if (data?.success !== false && /^[A-Z]{2}$/.test(code)) {
        const currencyCode = countryCodeToCurrency(code);
        return {
          countryCode: code,
          countryName: COUNTRY_NAMES_PT[code] || data?.country || code,
          currencyCode,
          currencySymbol: currencyIsoToSymbol(currencyCode),
          source: 'geo-ip',
        };
      }
    }
  } catch {
    // Try secondary provider
  }

  // 2. Secondary public geo-IP lookup
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('https://ipapi.co/json/', { signal: controller.signal });
    clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json()) as {
        country_code?: string;
        country_name?: string;
      };
      const code = (data?.country_code || '').trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(code)) {
        const currencyCode = countryCodeToCurrency(code);
        return {
          countryCode: code,
          countryName: COUNTRY_NAMES_PT[code] || data?.country_name || code,
          currencyCode,
          currencySymbol: currencyIsoToSymbol(currencyCode),
          source: 'geo-ip',
        };
      }
    }
  } catch {
    // Fallback to timezone/locale detection
  }

  return fallback;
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

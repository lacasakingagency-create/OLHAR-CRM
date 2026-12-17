import { Channel, ContactResult, CrmSettings, Lead, Stage } from '../types/crm';

export const STAGES: Stage[] = [
  'Novo lead',
  'Contactado',
  'Visita agendada',
  'Proposta',
  'Negociação',
  'Ganho',
  'Perdido',
];

export const ACTIVE_STAGES: Stage[] = [
  'Novo lead',
  'Contactado',
  'Visita agendada',
  'Proposta',
  'Negociação',
];

export const CHANNELS: Channel[] = ['Chamada', 'WhatsApp', 'Visita', 'Email'];

export const CONTACT_RESULTS: ContactResult[] = [
  'Atendeu',
  'Não atendeu',
  'Respondeu',
  'Visto sem resposta',
  'Marcou',
  'Recusou',
];

export const DEFAULT_PRODUCTS: string[] = [
  'Serviço Principal',
  'Consultoria',
  'Plano Empresarial',
];

export const DEFAULT_SOURCES: string[] = [
  'Visita',
  'Google Maps',
  'Indicação',
  'Redes sociais',
  'Chamada fria',
  'Website',
];

export const DEFAULT_SETTINGS: CrmSettings = {
  sellerName: '',
  whatsappTemplate:
    'Olá! Fala {vendedor}. Posso apresentar-lhe a nossa solução {produto} para a {empresa}?',
  currencySymbol: 'Kz',
  products: DEFAULT_PRODUCTS,
  sources: DEFAULT_SOURCES,
  theme: 'light',
};

export function createInitialLeads(_now = Date.now()): Lead[] {
  return [];
}

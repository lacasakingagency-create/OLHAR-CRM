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
  'RedeAula',
  'Resolve Express',
  'Gestão Pro',
  'Consultoria Comercial',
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
  sellerName: 'Abismar',
  whatsappTemplate:
    'Olá! Fala o {vendedor}. Posso apresentar-lhe a nossa solução {produto} para a {empresa}?',
  currencySymbol: 'Kz',
  products: DEFAULT_PRODUCTS,
  sources: DEFAULT_SOURCES,
  theme: 'light',
};

const HOUR_MS = 3600 * 1000;

export function createInitialLeads(now = Date.now()): Lead[] {
  const ev = (
    offsetHours: number,
    type: Channel,
    res: ContactResult,
    note = '',
    apptOffsetHours: number | null = null,
  ) => ({
    id: `ev-${Math.abs(offsetHours)}-${Math.random().toString(36).slice(2, 7)}`,
    t: now + offsetHours * HOUR_MS,
    type,
    res,
    note,
    appt: apptOffsetHours !== null ? now + apptOffsetHours * HOUR_MS : null,
  });

  return [
    {
      id: 'lead-1',
      name: 'Colégio Johutaya',
      contact: 'Direção',
      phone: '244900000001',
      email: 'direcao@johutaya.ao',
      product: 'RedeAula',
      stage: 'Visita agendada',
      source: 'Visita',
      estimatedValue: 450000,
      generalNotes: 'Instituição com ~600 alunos, interesse na gestão de propinas e pautas.',
      createdAt: now - 96 * HOUR_MS,
      updatedAt: now - 48 * HOUR_MS,
      events: [
        ev(-48, 'Chamada', 'Atendeu', 'Interessados na gestão escolar. Visita marcada.', 50),
        ev(-72, 'WhatsApp', 'Respondeu', 'Pediu apresentação.'),
      ],
      next: { t: now + 50 * HOUR_MS, label: 'Visita ao colégio' },
    },
    {
      id: 'lead-2',
      name: 'Colégio Twapandula',
      contact: 'Secretaria',
      phone: '244900000002',
      product: 'RedeAula',
      stage: 'Contactado',
      source: 'Google Maps',
      estimatedValue: 320000,
      createdAt: now - 72 * HOUR_MS,
      updatedAt: now - 20 * HOUR_MS,
      events: [
        ev(-20, 'Chamada', 'Não atendeu'),
        ev(-44, 'WhatsApp', 'Visto sem resposta'),
      ],
      next: { t: now + 4 * HOUR_MS, label: 'Tentar de novo' },
    },
    {
      id: 'lead-3',
      name: 'Clínica Vida',
      contact: 'Dra. Marta',
      phone: '244900000003',
      email: 'marta@clinicavida.ao',
      product: 'Resolve Express',
      stage: 'Proposta',
      source: 'Indicação',
      estimatedValue: 280000,
      generalNotes: 'Aguarda validação do sócio para fechar pacote anual.',
      createdAt: now - 168 * HOUR_MS,
      updatedAt: now - 24 * HOUR_MS,
      events: [
        ev(-24, 'Visita', 'Atendeu', 'Proposta enviada por email.'),
        ev(-120, 'Chamada', 'Atendeu', 'Marcou visita.'),
      ],
      next: { t: now + 24 * HOUR_MS, label: 'Follow-up da proposta' },
    },
    {
      id: 'lead-4',
      name: 'Escola Horizonte',
      contact: '',
      phone: '244900000004',
      product: 'RedeAula',
      stage: 'Novo lead',
      source: 'Redes sociais',
      estimatedValue: 350000,
      createdAt: now - 10 * HOUR_MS,
      updatedAt: now - 10 * HOUR_MS,
      events: [],
      next: null,
    },
    {
      id: 'lead-5',
      name: 'Loja Mwangolé',
      contact: 'Sr. Paulo',
      phone: '244900000005',
      product: 'Resolve Express',
      stage: 'Contactado',
      source: 'Visita',
      estimatedValue: 180000,
      createdAt: now - 200 * HOUR_MS,
      updatedAt: now - 122 * HOUR_MS,
      events: [
        ev(-170, 'Chamada', 'Não atendeu'),
        ev(-146, 'Chamada', 'Não atendeu'),
        ev(-122, 'WhatsApp', 'Visto sem resposta'),
      ],
      next: null,
    },
  ];
}

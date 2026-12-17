export type Stage =
  | 'Novo lead'
  | 'Contactado'
  | 'Visita agendada'
  | 'Proposta'
  | 'Negociação'
  | 'Ganho'
  | 'Perdido';

export type Channel = 'Chamada' | 'WhatsApp' | 'Visita' | 'Email' | 'Nota';

export type ContactResult =
  | 'Atendeu'
  | 'Não atendeu'
  | 'Respondeu'
  | 'Visto sem resposta'
  | 'Marcou'
  | 'Recusou'
  | 'Nota guardada';

export interface AuthUser {
  id: string;
  name: string;
  identifier: string;
  createdAt: number;
}

export type ViewMode =
  | 'funil'
  | 'hoje'
  | 'agenda'
  | 'lista'
  | 'comunicacao'
  | 'ai';

export type ThemePreference = 'light' | 'dark';

export interface ClientContact {
  id: string;
  name: string;
  phone: string;
  email?: string;
  role?: string;
  preferredChannel: Channel;
  createdAt: number;
}

export interface LeadEvent {
  id: string;
  t: number;
  type: Channel;
  res: ContactResult;
  note: string;
  appt: number | null;
}

export interface NextAction {
  t: number;
  label: string;
  topic?: string;
}

export interface Lead {
  id: string;
  name: string;
  contact: string;
  phone: string;
  email?: string;
  contacts?: ClientContact[];
  product: string;
  stage: Stage;
  source: string;
  estimatedValue?: number;
  generalNotes?: string;
  createdAt: number;
  updatedAt: number;
  events: LeadEvent[];
  next: NextAction | null;
}

export interface CrmSettings {
  sellerName: string;
  whatsappTemplate: string;
  currencySymbol: string;
  products: string[];
  sources: string[];
  theme: ThemePreference;
}

export interface CrmFilters {
  search: string;
  product: string;
  source: string;
  onlyUrgent: boolean;
}

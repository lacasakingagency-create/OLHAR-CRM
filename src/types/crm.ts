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

export type OrgRole = 'owner' | 'admin' | 'manager' | 'agent' | 'viewer';

export interface AuthUser {
  id: string;
  name: string;
  identifier: string;
  avatarUrl?: string;
  createdAt: number;
  activeOrganizationId?: string;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  slug?: string;
  role: OrgRole;
  isPersonal?: boolean;
}

export interface OrganizationMemberRecord {
  id: string;
  organizationId: string;
  userId: string;
  role: OrgRole;
  status: 'active' | 'invited' | 'suspended' | 'removed';
  displayName: string;
  email?: string;
  joinedAt: number;
}

export interface UserProfile {
  id: string;
  email?: string;
  fullName: string;
  avatarUrl?: string;
  phone?: string;
  defaultOrganizationId?: string;
  preferredLanguage?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ClientRecord {
  id: string;
  organizationId: string;
  createdByUserId?: string;
  name: string;
  industry?: string;
  taxId?: string;
  primaryContactName?: string;
  phone: string;
  email?: string;
  status: 'prospect' | 'active' | 'inactive' | 'archived';
  companyId?: string | null;
  branchId?: string | null;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CrmActivity {
  id: string;
  organizationId: string;
  leadId?: string;
  clientId?: string;
  assignedUserId?: string;
  type: 'task' | 'call' | 'whatsapp' | 'email' | 'visit' | 'note' | 'follow_up';
  title: string;
  description?: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  dueAt?: number | null;
  completedAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CrmAppointment {
  id: string;
  organizationId: string;
  leadId?: string;
  clientId?: string;
  organizerUserId?: string;
  title: string;
  description?: string;
  channel: Channel;
  locationOrLink?: string;
  startsAt: number;
  endsAt?: number | null;
  status: 'scheduled' | 'confirmed' | 'completed' | 'cancelled' | 'no_show';
  reminderSent?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type ViewMode =
  | 'dashboard'
  | 'brain'
  | 'funil'
  | 'hoje'
  | 'agenda'
  | 'lista'
  | 'campanhas'
  | 'empresas'
  | 'comunicacao'
  | 'ai'
  | 'metas'
  | 'relatorios'
  | 'portal';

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
  organizationId?: string;
  clientId?: string;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  assignedTo?: string | null;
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

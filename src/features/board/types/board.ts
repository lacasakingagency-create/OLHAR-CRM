export type BoardToolId =
  | 'select'
  | 'pan'
  | 'sticky'
  | 'mindmap'
  | 'flowchart'
  | 'orgnode'
  | 'kanban'
  | 'table'
  | 'timeline'
  | 'goal'
  | 'text'
  | 'frame'
  | 'connect';

export type BoardElementType =
  | 'sticky'
  | 'mindmap'
  | 'flowchart'
  | 'orgnode'
  | 'kanban'
  | 'table'
  | 'timeline'
  | 'goal'
  | 'text'
  | 'frame';

export type FlowchartShape =
  | 'rect'
  | 'rounded'
  | 'diamond'
  | 'pill'
  | 'parallelogram';

export type BoardVisibility = 'private' | 'organization' | 'shared';

export type BoardCategory =
  | 'Estratégia'
  | 'Vendas'
  | 'Marketing'
  | 'Gestão'
  | 'Processos'
  | 'Planeamento';

export interface KanbanCardItem {
  id: string;
  title: string;
  assignee?: string;
  tag?: string;
  dueDate?: string;
  crmLeadId?: string;
  value?: number;
}

export interface KanbanColumnItem {
  id: string;
  title: string;
  color: string;
  cards: KanbanCardItem[];
}

export interface TimelineBarItem {
  id: string;
  title: string;
  owner?: string;
  startPct: number; // 0..100
  durationPct: number; // 5..100
  progress: number; // 0..100
  color: string;
  phase?: string;
}

export interface BoardElementMeta {
  // Flowchart
  shape?: FlowchartShape;
  // Mindmap
  level?: number;
  parentId?: string;
  // Org node
  role?: string;
  person?: string;
  department?: string;
  email?: string;
  unitId?: string;
  // Kanban
  columns?: KanbanColumnItem[];
  // Table
  headers?: string[];
  rows?: string[][];
  // Timeline
  milestones?: TimelineBarItem[];
  periodLabel?: string;
  // Goal
  targetAmount?: number;
  currencyCode?: string;
  goalKind?: 'financial' | 'commercial';
  periodicity?: 'monthly' | 'quarterly' | 'annual' | 'weekly';
  startDate?: string;
  endDate?: string;
  // CRM link once converted
  crmEntityType?: 'lead' | 'activity' | 'goal' | 'stage_sync';
  crmEntityId?: string;
  convertedAt?: number;
  // Tag / label
  tag?: string;
  assignee?: string;
}

export interface BoardElement {
  id: string;
  type: BoardElementType;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  content: string;
  color: string;
  textColor?: string;
  borderColor?: string;
  fontSize?: number;
  zIndex: number;
  groupId?: string | null;
  locked?: boolean;
  meta?: BoardElementMeta;
  updatedAt: number;
  updatedBy?: string;
}

export type ConnectorStyle = 'bezier' | 'straight' | 'orthogonal';
export type AnchorSide = 'top' | 'right' | 'bottom' | 'left';

export interface BoardConnector {
  id: string;
  fromId: string;
  toId: string;
  fromSide?: AnchorSide;
  toSide?: AnchorSide;
  label?: string;
  color?: string;
  style?: ConnectorStyle;
  dashed?: boolean;
  arrowEnd?: boolean;
  updatedAt: number;
}

export interface BoardCommentReply {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: number;
}

export interface BoardComment {
  id: string;
  elementId: string;
  authorId: string;
  authorName: string;
  text: string;
  resolved: boolean;
  createdAt: number;
  replies?: BoardCommentReply[];
}

export interface BoardViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface BoardDocument {
  id: string;
  organizationId: string;
  title: string;
  description: string;
  category: BoardCategory;
  visibility: BoardVisibility;
  sharedUserIds: string[];
  elements: BoardElement[];
  connectors: BoardConnector[];
  comments: BoardComment[];
  viewport: BoardViewport;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface BoardPresenceUser {
  userId: string;
  name: string;
  color: string;
  cursorX: number;
  cursorY: number;
  activeElementId?: string | null;
  lastSeenAt: number;
}

export interface BoardPaletteSwatch {
  id: string;
  label: string;
  bg: string;
  border: string;
  text: string;
}

export const BOARD_PALETTE_SWATCHES: BoardPaletteSwatch[] = [
  { id: 'cream', label: 'Creme', bg: '#FFFFB3', border: '#C9B458', text: '#3D2212' },
  { id: 'amber', label: 'Âmbar', bg: '#FDE68A', border: '#D97706', text: '#451A03' },
  { id: 'peach', label: 'Pêssego', bg: '#FED7AA', border: '#EA580C', text: '#431407' },
  { id: 'mint', label: 'Menta', bg: '#BBF7D0', border: '#16A34A', text: '#14532D' },
  { id: 'sky', label: 'Azul', bg: '#BAE6FD', border: '#0284C7', text: '#0C4A6E' },
  { id: 'stone', label: 'Areia', bg: '#F5EFE6', border: '#8C6D58', text: '#2D1A0E' },
  { id: 'espresso', label: 'Abizmar', bg: '#6A381F', border: '#4A2614', text: '#FFFFB3' },
  { id: 'white', label: 'Branco', bg: '#FFFFFF', border: '#D6CFC7', text: '#1F1611' },
];

export const BOARD_CATEGORIES: BoardCategory[] = [
  'Estratégia',
  'Vendas',
  'Marketing',
  'Gestão',
  'Processos',
  'Planeamento',
];

export type BoardRealtimeEvent =
  | { kind: 'element:upsert'; clientId: string; element: BoardElement }
  | { kind: 'element:delete'; clientId: string; elementIds: string[] }
  | { kind: 'connector:upsert'; clientId: string; connector: BoardConnector }
  | { kind: 'connector:delete'; clientId: string; connectorId: string }
  | { kind: 'comment:upsert'; clientId: string; comment: BoardComment }
  | { kind: 'board:sync'; clientId: string; board: BoardDocument }
  | { kind: 'cursor:moved'; clientId: string; presence: BoardPresenceUser };

export type BoardConversionKind =
  | 'task'
  | 'lead'
  | 'project_activity'
  | 'team_assignment'
  | 'goal'
  | 'kanban_stage_sync';

export type UserRole = 'administrator' | 'leader_team' | 'presales' | 'postsales' | 'hybrid_se';
export type ProjectTrack = 'presales' | 'postsales';
export type PresalesStage = 'discovery' | 'demo_sizing' | 'pov_proposal' | 'rfp_negotiation' | 'won_handover' | 'lost_dropped';
export type PostsalesStage = 'kickoff_handover' | 'staging_transit' | 'implementation' | 'uat_bast' | 'support_done';
export type ProjectStage = PresalesStage | PostsalesStage;
export type ProjectPhase = 'presales' | 'handover' | 'postsales' | 'support';
export type ProjectStatus = 'planned' | 'in_progress' | 'blocked' | 'on_hold' | 'done' | 'cancelled';
export type ProjectPriority = 'low' | 'medium' | 'high' | 'critical';
export type AssignmentRole = 'pic' | 'sub_pic';
export type DocCategory = 'proposal' | 'boq' | 'topologi' | 'sow' | 'bast' | 'lainnya';
export type AiProvider = 'cloudflare' | 'ollama' | 'openai_compat' | 'local_summary';
export type WebhookType = 'generic' | 'slack' | 'teams' | 'telegram';
export type WaProvider = 'waha' | 'fonnte' | 'meta_cloud';
export type BriefingKind = 'daily_personal' | 'daily_manager' | 'monday_weekly';
export type LoadLevel = 'light' | 'optimal' | 'high' | 'overload';
export type CoverageRisk = 'healthy' | 'single_se' | 'all_busy' | 'no_se';

export interface ProductRef {
  id: string;
  name: string;
  vendor: string;
  category: string;
}

export interface UserProduct {
  productId: string;
  name: string;
  vendor: string;
  category: string;
  proficiency: 'primary' | 'secondary';
}

export type RequestCategory = 'resource_backup' | 'escalation' | 'technical_review' | 'approval_budget' | 'tooling_access' | 'lainnya';
export type RequestStatus = 'open' | 'in_progress' | 'delegated' | 'done' | 'deferred' | 'declined';
export type MatrixLevel = 'high' | 'low';
export type MatrixQuadrant = 'Q1' | 'Q2' | 'Q3' | 'Q4';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  secondaryRole: UserRole | null;
  isActive: boolean;
  maxLoadCapacity: number;
  hasWhatsapp?: boolean;
  whatsappPhone?: string;
  createdAt: string;
  updatedAt: string;
  picActiveCount?: number;
  subPicActiveCount?: number;
  blockedCount?: number;
  products?: UserProduct[];
}

export interface TeamRequestItem {
  id: string;
  code: string;
  title: string;
  description: string;
  category: RequestCategory;
  urgency: MatrixLevel;
  impact: MatrixLevel;
  quadrant: MatrixQuadrant;
  status: RequestStatus;
  projectId: string | null;
  projectCode: string | null;
  projectTitle: string | null;
  productId: string | null;
  productName: string | null;
  requesterId: string;
  requesterName: string;
  updatedByName?: string;
  assignedTo: string | null;
  assignedToName: string | null;
  leaderResponse: string;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RequestsResponse {
  requests: TeamRequestItem[];
  summary: {
    openTotal: number;
    q1Open: number;
    q2Open: number;
    q3Open: number;
    q4Open: number;
    inProgressTotal: number;
    delegatedTotal: number;
    doneTotal: number;
  };
}

export type ContactRoleType = 'pm' | 'principal_se' | 'principal_sales';

export const CONTACT_ROLE_LABELS: Record<ContactRoleType, string> = {
  pm: 'Product Manager (PM)',
  principal_se: 'Principal SE',
  principal_sales: 'Principal Sales',
};

export interface StakeholderContact {
  id: string;
  name: string;
  roleType: ContactRoleType;
  company: string;
  productId: string | null;
  productName: string | null;
  email: string;
  phone: string;
  notes?: string;
  isActive?: boolean;
  createdByName?: string;
  updatedByName?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProjectMember {
  userId: string;
  name: string;
  email: string;
  userRole: UserRole;
  assignmentRole: AssignmentRole;
  approvalStatus?: 'approved' | 'pending';
  addedBy?: string | null;
  addedByName?: string;
  approvedByName?: string;
  approvalNote?: string;
  createdAt: string;
}

export interface LatestUpdate {
  note: string;
  isBlocker: boolean;
  createdAt: string;
  authorName: string;
}

export interface AuditChange {
  field: string;
  label: string;
  from: string;
  to: string;
}

export interface AuditLogItem {
  id: string;
  entityType: string;
  entityId: string;
  entityLabel: string;
  action: string;
  actorId: string | null;
  actorName: string;
  changes: AuditChange[];
  summary: string;
  createdAt: string;
}

export interface ProjectCriterion {
  id: string;
  projectId: string;
  title: string;
  status: CriteriaStatus;
  notes: string;
  createdByName: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface LinkedPovRef {
  id: string;
  code: string;
  stage: string;
  customStage: string;
  status: string;
  licenseExpiry: string | null;
  demoUnitName: string | null;
}

export interface Project {
  id: string;
  code: string;
  title: string;
  clientName: string;
  partnerName: string;
  description: string;
  track: ProjectTrack;
  stage: ProjectStage;
  customStage?: string;
  phase: ProjectPhase;
  status: ProjectStatus;
  priority: ProjectPriority;
  progress: number;
  nextAction: string;
  challenges: string;
  noCurrentActivity: boolean;
  lastActivityAt: string;
  handedOverAt: string | null;
  daysIdle: number;
  startDate: string | null;
  targetDate: string | null;
  createdBy: string;
  createdByName: string;
  updatedBy?: string | null;
  updatedByName?: string;
  createdAt: string;
  updatedAt: string;
  members: ProjectMember[];
  pendingMembers?: ProjectMember[];
  products: ProductRef[];
  pmContactId?: string | null;
  pmContact?: StakeholderContact | null;
  principals?: StakeholderContact[];
  myAssignmentRole: AssignmentRole | null;
  documentCount: number;
  documentBytes: number;
  latestUpdate: LatestUpdate | null;
  linkedPov?: LinkedPovRef | null;
}

export interface ProjectUpdate {
  id: string;
  projectId: string;
  userId: string;
  authorName: string;
  authorRole: UserRole;
  note: string;
  isBlocker: boolean;
  phaseSnapshot: ProjectPhase;
  statusSnapshot: ProjectStatus;
  progressSnapshot: number;
  stageLabel?: string;
  nextActionSnapshot?: string;
  createdAt: string;
}

export interface ProjectDocument {
  id: string;
  projectId: string;
  uploadedBy: string;
  uploaderName: string;
  category: DocCategory;
  versionNote: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ProjectDetail {
  project: Project;
  updates: ProjectUpdate[];
  documents: ProjectDocument[];
  criteria?: ProjectCriterion[];
  auditLogs?: AuditLogItem[];
}

export interface WorkloadAssignment {
  projectId: string;
  code: string;
  title: string;
  clientName: string;
  partnerName: string;
  track: ProjectTrack;
  stage: ProjectStage;
  status: ProjectStatus;
  priority: ProjectPriority;
  progress: number;
  assignmentRole: AssignmentRole;
  roleWeight: number;
  multiplier: number;
  points: number;
  daysIdle: number;
  targetDate: string | null;
  products: ProductRef[];
}

export interface WorkloadMember {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  secondaryRole: UserRole | null;
  maxLoadCapacity: number;
  presalesLoad: number;
  presalesCount: number;
  postsalesLoad: number;
  postsalesCount: number;
  totalLoad: number;
  utilizationPct: number;
  loadLevel: LoadLevel;
  blockedCount: number;
  staleCount: number;
  products: UserProduct[];
  assignments: WorkloadAssignment[];
}

export interface UnassignedProject {
  id: string;
  code: string;
  title: string;
  clientName: string;
  partnerName: string;
  track: ProjectTrack;
  stage: ProjectStage;
  status: ProjectStatus;
  priority: ProjectPriority;
  daysIdle: number;
  products: ProductRef[];
}

export interface WorkloadResponse {
  summary: {
    avgUtilizationPct: number;
    overloadCount: number;
    highCount: number;
    optimalCount: number;
    lightCount: number;
    unassignedCount: number;
  };
  members: WorkloadMember[];
  unassignedProjects: UnassignedProject[];
}

export interface ProductSpecialist {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  proficiency: 'primary' | 'secondary';
  totalLoad: number;
  maxLoadCapacity: number;
  utilizationPct: number;
  loadLevel: LoadLevel;
}

export interface ProductProjectRow {
  id: string;
  code: string;
  title: string;
  clientName: string;
  partnerName: string;
  track: ProjectTrack;
  stage: ProjectStage;
  status: ProjectStatus;
  priority: ProjectPriority;
  progress: number;
  targetDate: string | null;
  noCurrentActivity: boolean;
  daysIdle: number;
  members: Array<{ userId: string; name: string; assignmentRole: AssignmentRole }>;
}

export interface ProductItem {
  id: string;
  name: string;
  vendor: string;
  category: string;
  description: string;
  isActive: boolean;
  createdByName?: string;
  updatedByName?: string;
  specialists: ProductSpecialist[];
  projects: ProductProjectRow[];
  activeProjectCount: number;
  presalesCount: number;
  postsalesCount: number;
  coverageRisk: CoverageRisk;
}

export interface BriefingItem {
  id: string;
  text: string;
  projectCode: string | null;
  priority: 'high' | 'medium' | 'low';
  done: boolean;
}

export interface AiBriefing {
  id: string;
  kind: BriefingKind;
  scopeKey: string;
  periodKey: string;
  title: string;
  summary: string;
  items: BriefingItem[];
  providerUsed: string;
  createdAt: string;
}

export interface DashboardAiResponse {
  dailyPersonal: AiBriefing | null;
  dailyManager: AiBriefing | null;
  mondayWeekly: AiBriefing | null;
  schedule?: {
    timezone: string;
    dailyHour: string;
    mondayHour: string;
    strictManualLock: boolean;
  };
}

export interface StorageInfo {
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  uploadsBytes?: number;
}

export interface AppSettings {
  limited?: boolean;
  aiProvider: AiProvider;
  cfAccountId?: string;
  hasCfApiToken?: boolean;
  cfApiTokenMasked?: string;
  cfModel?: string;
  customAiUrl?: string;
  hasCustomAiKey?: boolean;
  customAiKeyMasked?: string;
  customAiModel?: string;
  scheduleTimezone: string;
  dailyHour: string;
  mondayHour: string;
  hasWebhookUrl?: boolean;
  webhookUrlMasked?: string;
  webhookType?: WebhookType;
  webhookChatId?: string;
  webhookEnabled?: boolean;
  waEnabled?: boolean;
  waProvider?: WaProvider;
  waApiUrl?: string;
  hasWaApiToken?: boolean;
  waApiTokenMasked?: string;
  waSession?: string;
  waPhoneNumberId?: string;
  waGroupId?: string;
  waLeaderPhone?: string;
  waNotifyDaily?: boolean;
  waNotifyMonday?: boolean;
  waNotifyRequests?: boolean;
  pqc?: {
    enabled: boolean;
    algorithm: string;
    nistStandard: string;
    keyId: string;
    encryptedUsers: number;
    encryptedProjects: number;
    encryptedPovs: number;
    encryptedVaultEntries?: number;
  };
  storage: StorageInfo;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  administrator: 'Administrator',
  leader_team: 'Leader Team',
  presales: 'Presales',
  postsales: 'Post-Sales',
  hybrid_se: 'Hybrid SE',
};

export const PRESALES_STAGES: PresalesStage[] = [
  'discovery',
  'demo_sizing',
  'pov_proposal',
  'rfp_negotiation',
  'won_handover',
  'lost_dropped',
];

export const POSTSALES_STAGES: PostsalesStage[] = [
  'kickoff_handover',
  'staging_transit',
  'implementation',
  'uat_bast',
  'support_done',
];

export const STAGE_LABELS: Record<ProjectStage, string> = {
  discovery: 'Discovery',
  demo_sizing: 'Demo / Sizing',
  pov_proposal: 'PoV / Proposal',
  rfp_negotiation: 'RFP / Negosiasi',
  won_handover: 'Won / Handover',
  lost_dropped: 'Lost / Dropped',
  kickoff_handover: 'Kickoff / Handover',
  staging_transit: 'Staging / Transit',
  implementation: 'Implementation',
  uat_bast: 'UAT / BAST',
  support_done: 'Support / Done',
};

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  planned: 'Planned',
  in_progress: 'In Progress',
  blocked: 'Blocked',
  on_hold: 'On Hold',
  done: 'Done',
  cancelled: 'Cancelled',
};

export const PRIORITY_LABELS: Record<ProjectPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const LOAD_LEVEL_LABELS: Record<LoadLevel, string> = {
  light: 'Ringan',
  optimal: 'Optimal',
  high: 'High',
  overload: 'Overload',
};

export const COVERAGE_RISK_LABELS: Record<CoverageRisk, string> = {
  healthy: 'Coverage Aman',
  single_se: '1 SE Saja',
  all_busy: 'Semua SE Sibuk',
  no_se: 'Belum Ada SE',
};

export const PRODUCT_CATEGORIES = ['Security', 'Network', 'Cloud / Infra', 'Observability', 'Backup / Storage', 'Lainnya'];

export const DOC_CATEGORY_LABELS: Record<DocCategory, string> = {
  proposal: 'Proposal',
  boq: 'BoQ',
  topologi: 'Topologi',
  sow: 'SoW / Kontrak',
  bast: 'BAST',
  lainnya: 'Lainnya',
};

export const STATUSES: ProjectStatus[] = ['planned', 'in_progress', 'blocked', 'on_hold', 'done', 'cancelled'];
export const PRIORITIES: ProjectPriority[] = ['low', 'medium', 'high', 'critical'];
export const DOC_CATEGORIES: DocCategory[] = ['proposal', 'boq', 'topologi', 'sow', 'bast', 'lainnya'];

export function stagesForTrack(track: ProjectTrack): ProjectStage[] {
  return track === 'postsales' ? POSTSALES_STAGES : PRESALES_STAGES;
}

export function loadBadgeClass(level: LoadLevel): string {
  if (level === 'overload') return 'badge badge-danger';
  if (level === 'high') return 'badge badge-warn';
  if (level === 'optimal') return 'badge badge-ok';
  return 'badge badge-neutral';
}

export function maskCustomerName(name: string, enabled: boolean): string {
  if (!enabled || !name) return name;
  return name.split(' ').map((word) => {
    if (word.length <= 2) return word;
    if (/^(pt|cv|tbk|inc|ltd)\.?$/i.test(word)) return word;
    return `${word.slice(0, 2)}${'*'.repeat(Math.min(4, word.length - 3))}${word.slice(-1)}`;
  }).join(' ');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatShortDate(value: string | null): string {
  if (!value) return '—';
  const dt = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(dt.getTime())) return value;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}

export function formatDateTime(value: string): string {
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export function formatDateTimeWib(value: string): string {
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  const datePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dt);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
  return `${datePart}, ${timePart} WIB`;
}

export const AUDIT_ACTION_LABELS: Record<string, { label: string; cls: string }> = {
  created: { label: 'Dibuat', cls: 'badge badge-ok' },
  updated: { label: 'Diubah', cls: 'badge badge-accent' },
  deleted: { label: 'Dihapus', cls: 'badge badge-danger' },
  logged: { label: 'Update Feed', cls: 'badge badge-blue' },
  handover: { label: 'Handover', cls: 'badge badge-ok' },
  member_added: { label: 'Tim Ditambah', cls: 'badge badge-accent' },
  member_removed: { label: 'Tim Dilepas', cls: 'badge badge-neutral' },
  document_added: { label: 'Upload Dok', cls: 'badge badge-blue' },
  document_deleted: { label: 'Hapus Dok', cls: 'badge badge-danger' },
  criteria_updated: { label: 'Use Case', cls: 'badge badge-warn' },
  touched: { label: 'No Change', cls: 'badge badge-neutral' },
  sent: { label: 'Terkirim', cls: 'badge badge-ok' },
  failed: { label: 'Gagal', cls: 'badge badge-danger' },
};

export const AUDIT_ENTITY_LABELS: Record<string, string> = {
  project: 'Project',
  pov: 'PoV',
  demo_unit: 'Demo Unit',
  product: 'Produk',
  module: 'Module Katalog',
  sizing_quote: 'BOM Quote',
  request: 'Request Matrix',
  showcase: 'Showcase',
  sync_meeting: 'Sync Meeting',
  whatsapp: 'WhatsApp',
};

export function hasRole(user: User, role: UserRole): boolean {
  return user.role === role || user.secondaryRole === role;
}

export function isAdmin(user: User): boolean {
  return hasRole(user, 'administrator');
}

export function isLeaderOrAdmin(user: User): boolean {
  return hasRole(user, 'administrator') || hasRole(user, 'leader_team');
}

export const REQUEST_CATEGORY_LABELS: Record<RequestCategory, string> = {
  resource_backup: 'Backup SE / Resource',
  escalation: 'Eskalasi Client / Blocker',
  technical_review: 'Review Teknis / Sizing',
  approval_budget: 'Approval / Harga / PoV',
  tooling_access: 'Akses / Tooling / Lab',
  lainnya: 'Lainnya',
};

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  open: 'Menunggu Triage',
  in_progress: 'Sedang Dikerjakan',
  delegated: 'Didelegasikan',
  done: 'Selesai',
  deferred: 'Ditunda',
  declined: 'Tidak Dikerjakan',
};

export const MATRIX_QUADRANT_META: Record<MatrixQuadrant, { title: string; subtitle: string; action: string; cls: string }> = {
  Q1: {
    title: 'Q1 · Kerjakan Sekarang',
    subtitle: 'High Impact · High Urgency',
    action: 'Wajib diprioritaskan Leader segera',
    cls: 'badge badge-danger',
  },
  Q2: {
    title: 'Q2 · Jadwalkan',
    subtitle: 'High Impact · Low Urgency',
    action: 'Penting strategis — tentukan jadwal',
    cls: 'badge badge-accent',
  },
  Q3: {
    title: 'Q3 · Delegasikan',
    subtitle: 'Low Impact · High Urgency',
    action: 'Delegasikan ke SE lain yang tersedia',
    cls: 'badge badge-warn',
  },
  Q4: {
    title: 'Q4 · Tunda / Jangan Dulu',
    subtitle: 'Low Impact · Low Urgency',
    action: 'Tunda atau tolak agar fokus terjaga',
    cls: 'badge badge-neutral',
  },
};

export function computeQuadrantClient(urgency: MatrixLevel, impact: MatrixLevel): MatrixQuadrant {
  if (urgency === 'high' && impact === 'high') return 'Q1';
  if (urgency === 'low' && impact === 'high') return 'Q2';
  if (urgency === 'high' && impact === 'low') return 'Q3';
  return 'Q4';
}

export function canEditProjectClient(project: Project, user: User): boolean {
  return isLeaderOrAdmin(user) || project.createdBy === user.id || Boolean(project.myAssignmentRole);
}

export type DemoUnitStatus = 'ready' | 'on_pov' | 'booked' | 'maintenance';
export type PovStatus = 'active' | 'won' | 'lost' | 'cancelled';
export type PovLeadBy = 'joint' | 'disti' | 'vendor';
export type PovEngagement = 'high' | 'waiting_customer' | 'low_at_risk' | 'other';
export type CriteriaStatus = 'in_progress' | 'passed' | 'failed' | 'blocked';
export type QuoteType = 'bom' | 'vm_sizing' | 'combined';

export interface DemoUnitHistory {
  id: string;
  action: string;
  statusSnapshot: DemoUnitStatus;
  customerName: string;
  notes: string;
  actorName: string;
  createdAt: string;
}

export interface DemoUnit {
  id: string;
  name: string;
  model: string;
  serialNumber: string;
  productId: string | null;
  productName: string | null;
  owner: string;
  status: DemoUnitStatus;
  projectId: string | null;
  projectCode: string | null;
  customerName: string;
  picUserId: string | null;
  picName: string | null;
  location: string;
  notes: string;
  createdByName?: string;
  updatedByName?: string;
  history: DemoUnitHistory[];
}

export interface DemoUnitsResponse {
  units: DemoUnit[];
  summary: { total: number; ready: number; onPov: number; booked: number; maintenance: number; utilizationPct: number };
}

export interface PovCriteria {
  id: string;
  povId: string;
  title: string;
  status: CriteriaStatus;
  notes: string;
}

export interface PovLogEntry {
  id: string;
  povId: string;
  authorName: string;
  stageLabel: string;
  note: string;
  nextAction: string;
  createdAt: string;
}

export type VaultEntryType = 'credential' | 'license' | 'ssh_cli' | 'console_url' | 'other';
export type AccessoryCategory = 'sfp' | 'fiber_cable' | 'copper_cable' | 'tap_splitter' | 'power_adapter' | 'console_cable' | 'other';

export const VAULT_TYPE_LABELS: Record<VaultEntryType, string> = {
  credential: 'Web / Sensor Login',
  license: 'License Code',
  ssh_cli: 'SSH / CLI Access',
  console_url: 'Console / Management URL',
  other: 'Lainnya',
};

export const ACCESSORY_CATEGORY_LABELS: Record<AccessoryCategory, string> = {
  sfp: 'SFP / Transceiver',
  fiber_cable: 'Kabel Fiber',
  copper_cable: 'Kabel LAN / Copper',
  tap_splitter: 'Network TAP',
  power_adapter: 'Power / Adapter',
  console_cable: 'Kabel Console',
  other: 'Lainnya',
};

export interface PovVaultEntry {
  id: string;
  povId: string;
  entryType: VaultEntryType;
  label: string;
  hostUrl: string;
  username: string;
  secretValue: string;
  notes: string;
  createdByName: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccessoryLoan {
  linkId: string;
  povId: string;
  povCode: string;
  customerName: string;
  qty: number;
  notes: string;
}

export interface InventoryAccessory {
  id: string;
  name: string;
  category: AccessoryCategory;
  spec: string;
  serialOrAsset: string;
  totalQty: number;
  loanedQty: number;
  availableQty: number;
  location: string;
  notes: string;
  activeLoans: AccessoryLoan[];
  createdByName: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccessoriesResponse {
  accessories: InventoryAccessory[];
  summary: {
    totalTypes: number;
    totalQty: number;
    loanedQty: number;
    availableQty: number;
  };
}

export interface PovAccessoryLink {
  id: string;
  accessoryId: string;
  name: string;
  category: AccessoryCategory;
  spec: string;
  serialOrAsset: string;
  qty: number;
  notes: string;
}

export interface PovBackupPic {
  userId: string;
  name: string;
  approvalStatus?: 'approved' | 'pending';
  requestedBy?: string | null;
  requestedByName?: string;
  approvedByName?: string;
  approvalNote?: string;
  createdAt: string;
}

export interface BackupApprovalItem {
  kind: 'project' | 'pov';
  entityId: string;
  entityCode: string;
  entityLabel: string;
  customerName: string;
  userId: string;
  userName: string;
  requestedBy: string | null;
  requestedByName: string;
  reason: string;
  createdAt: string;
}

export interface PovItem {
  id: string;
  code: string;
  projectId: string | null;
  projectCode: string | null;
  productId: string | null;
  productName: string | null;
  customerName: string;
  partnerName: string;
  platform: string;
  modules: string[];
  stage: string;
  customStage?: string;
  status: PovStatus;
  leadBy: PovLeadBy;
  engagement: PovEngagement;
  mainPicId: string | null;
  mainPicName: string | null;
  backupPicId: string | null;
  backupPicName: string | null;
  backupPics?: PovBackupPic[];
  pendingBackupPics?: PovBackupPic[];
  demoUnitId: string | null;
  demoUnitName: string | null;
  demoUnitSerial: string | null;
  competition: string;
  licenseExpiry: string | null;
  daysToExpiry: number | null;
  resultNotes: string;
  architectureNotes: string;
  docsLinks: Record<string, string>;
  criteria: PovCriteria[];
  criteriaSummary: { passed: number; total: number };
  logs?: PovLogEntry[];
  vaultCount?: number;
  canAccessVault?: boolean;
  accessories?: PovAccessoryLink[];
  createdByName?: string;
  updatedByName?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProductModuleRef {
  id: string;
  code: string;
  name: string;
  category: string;
}

export interface ProductModule {
  id: string;
  productId: string | null;
  productName: string | null;
  vendor: string;
  code: string;
  name: string;
  category: string;
  description: string;
  dependencyIds: string[];
  dependsOn: ProductModuleRef[];
  requiredBy: ProductModuleRef[];
  defaultQty: number;
  defaultTerm: string;
  defaultNotes: string;
  sortOrder: number;
  createdByName?: string;
  updatedByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BomModuleItem {
  sku: string;
  description: string;
  vendor: string;
  category: string;
  qty: number;
  term: string;
  notes: string;
}

export type BomSkuItem = BomModuleItem;

export interface VmRow {
  name: string;
  vcpu: number;
  ramGb: number;
  diskGb: number;
  qty: number;
}

export interface VmSpecs {
  overhead10: boolean;
  hostVcpu: number;
  hostRamGb: number;
  hostDiskGb: number;
  rows: VmRow[];
}

export interface SizingQuote {
  id: string;
  code: string;
  projectId: string | null;
  projectCode: string | null;
  projectTitle: string | null;
  clientName: string | null;
  productId: string | null;
  productName: string | null;
  title: string;
  quoteType: QuoteType;
  versionNum: number;
  isPrimary: boolean;
  bomItems: BomSkuItem[];
  vmSpecs: Partial<VmSpecs>;
  notes: string;
  creatorName: string;
  updatedByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShowcaseItem {
  id: string;
  title: string;
  description: string;
  kind: 'file' | 'link';
  productId: string | null;
  productName: string | null;
  tags: string;
  externalUrl: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  uploaderName: string;
  createdAt: string;
}

export interface SyncActionItem {
  id: string;
  meetingId: string;
  title: string;
  ownerId: string | null;
  ownerName: string | null;
  customerName: string;
  projectId: string | null;
  projectCode: string | null;
  dueDate: string | null;
  isDone: boolean;
  isOverdue: boolean;
}

export interface SyncMeeting {
  id: string;
  title: string;
  meetingDate: string;
  deckUrl: string;
  summary: string;
  createdBy: string;
  creatorName: string;
  updatedByName?: string;
  items: SyncActionItem[];
  openCount: number;
  doneCount: number;
}

export const POV_STAGES = [
  { key: 'pre_pov', label: 'Pre-PoV' },
  { key: 'deployment', label: 'Deployment Unit' },
  { key: 'data_feed', label: 'Data Feed Validation' },
  { key: 'w1_workshop', label: 'W1 Workshop' },
  { key: 'w2_workshop', label: 'W2 Workshop' },
  { key: 'wrap_up', label: 'Wrap Up' },
];

export const POV_STAGE_LABELS: Record<string, string> = Object.fromEntries(POV_STAGES.map((s) => [s.key, s.label]));

export const UNIT_STATUS_LABELS: Record<DemoUnitStatus, string> = {
  ready: 'Ready',
  on_pov: 'On PoV',
  booked: 'Booked',
  maintenance: 'Maintenance',
};

export const CRITERIA_STATUS_LABELS: Record<CriteriaStatus, string> = {
  in_progress: 'In Progress',
  passed: 'Passed',
  failed: 'Failed',
  blocked: 'Blocked',
};

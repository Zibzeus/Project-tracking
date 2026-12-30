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

export interface ProjectMember {
  userId: string;
  name: string;
  email: string;
  userRole: UserRole;
  assignmentRole: AssignmentRole;
  createdAt: string;
}

export interface LatestUpdate {
  note: string;
  isBlocker: boolean;
  createdAt: string;
  authorName: string;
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
  createdAt: string;
  updatedAt: string;
  members: ProjectMember[];
  products: ProductRef[];
  myAssignmentRole: AssignmentRole | null;
  documentCount: number;
  documentBytes: number;
  latestUpdate: LatestUpdate | null;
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
  status: PovStatus;
  leadBy: PovLeadBy;
  engagement: PovEngagement;
  mainPicId: string | null;
  mainPicName: string | null;
  backupPicId: string | null;
  backupPicName: string | null;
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
}

export interface BomSkuItem {
  sku: string;
  description: string;
  vendor: string;
  category: string;
  qty: number;
  term: string;
  notes: string;
}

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

export const VENDOR_SKU_PRESETS: Record<string, BomSkuItem[]> = {
  ExtraHop: [
    { sku: 'EH-RX360-NDR', description: 'Reveal(x) 360 NDR Module', vendor: 'ExtraHop', category: 'NDR', qty: 1, term: '12 bulan', notes: '' },
    { sku: 'EH-RX360-NPM', description: 'Reveal(x) 360 NPM Module', vendor: 'ExtraHop', category: 'NPM', qty: 1, term: '12 bulan', notes: '' },
    { sku: 'EH-RX360-IDS', description: 'Reveal(x) 360 IDS Module', vendor: 'ExtraHop', category: 'IDS', qty: 1, term: '12 bulan', notes: '' },
    { sku: 'EH-EDA-SENSOR', description: 'EDA Sensor (Hardware / Virtual)', vendor: 'ExtraHop', category: 'Sensor', qty: 1, term: '12 bulan', notes: '' },
    { sku: 'EH-EXA-REC', description: 'Recordstore (EXA / Cloud)', vendor: 'ExtraHop', category: 'Recordstore', qty: 1, term: '12 bulan', notes: '' },
    { sku: 'EH-FORENSICS', description: 'Packet Forensics / ETA', vendor: 'ExtraHop', category: 'Forensics', qty: 1, term: '12 bulan', notes: '' },
  ],
  CrowdStrike: [
    { sku: 'CS-FALCON-PREV', description: 'Falcon Prevent (NGAV)', vendor: 'CrowdStrike', category: 'Endpoint', qty: 100, term: '12 bulan', notes: 'per endpoint' },
    { sku: 'CS-FALCON-XDR', description: 'Falcon Insight XDR (EDR)', vendor: 'CrowdStrike', category: 'XDR', qty: 100, term: '12 bulan', notes: 'per endpoint' },
    { sku: 'CS-FALCON-IDP', description: 'Falcon Identity Protection', vendor: 'CrowdStrike', category: 'Identity', qty: 100, term: '12 bulan', notes: 'per user/identity' },
    { sku: 'CS-FALCON-CLD', description: 'Falcon Cloud Security', vendor: 'CrowdStrike', category: 'Cloud', qty: 50, term: '12 bulan', notes: 'per workload' },
    { sku: 'CS-NG-SIEM', description: 'Falcon Next-Gen SIEM (GB/day)', vendor: 'CrowdStrike', category: 'SIEM', qty: 10, term: '12 bulan', notes: 'GB/day ingest' },
    { sku: 'CS-OVERWATCH', description: 'Falcon OverWatch Managed Hunting', vendor: 'CrowdStrike', category: 'MDR', qty: 100, term: '12 bulan', notes: 'add-on' },
  ],
};

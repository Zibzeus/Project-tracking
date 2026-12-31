import type {
  AiBriefing,
  AppSettings,
  AssignmentRole,
  AuditLogItem,
  BriefingKind,
  DashboardAiResponse,
  DocCategory,
  ProductItem,
  ProductModule,
  Project,
  ProjectDetail,
  ProjectDocument,
  ProjectPriority,
  ProjectStage,
  ProjectStatus,
  CriteriaStatus,
  DemoUnit,
  DemoUnitsResponse,
  MatrixLevel,
  PovItem,
  ProjectTrack,
  QuoteType,
  RequestCategory,
  RequestStatus,
  RequestsResponse,
  ShowcaseItem,
  SizingQuote,
  SyncActionItem,
  SyncMeeting,
  TeamRequestItem,
  User,
  BomModuleItem,
  VmSpecs,
  UserRole,
  WorkloadResponse,
} from './types';

const TOKEN_STORAGE_KEY = 'it_pm_token';
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const CHUNK_SIZE_BYTES = 16 * 1024 * 1024;

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function buildApiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(buildApiUrl(path), {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    throw new Error(data?.error || `Permintaan gagal (HTTP ${res.status}).`);
  }
  return data as T;
}

export const api = {
  authStatus: (signal?: AbortSignal) =>
    request<{ needsSetup: boolean; user: User | null }>('/api/auth/status', { signal }),

  setupManager: (payload: { name: string; email: string; password: string }) =>
    request<{ token: string; user: User }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  updateProfile: (payload: { name?: string; whatsappPhone?: string; currentPassword?: string; newPassword?: string }) =>
    request<{ user: User }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  listUsers: (signal?: AbortSignal) =>
    request<{ users: User[] }>('/api/users', { signal }),

  createUser: (payload: {
    name: string;
    email: string;
    whatsappPhone?: string;
    role: UserRole;
    secondaryRole?: UserRole | null;
    password: string;
    maxLoadCapacity?: number;
    products?: Array<{ productId: string; proficiency: 'primary' | 'secondary' }>;
  }) =>
    request<{ user: User }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUser: (
    userId: string,
    payload: {
      name?: string;
      whatsappPhone?: string;
      role?: UserRole;
      secondaryRole?: UserRole | null;
      isActive?: boolean;
      maxLoadCapacity?: number;
      resetPassword?: string;
      products?: Array<{ productId: string; proficiency: 'primary' | 'secondary' }>;
    }
  ) =>
    request<{ user: User }>(`/api/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  listRequests: (signal?: AbortSignal) =>
    request<RequestsResponse>('/api/requests', { signal }),

  createRequest: (payload: {
    title: string;
    description?: string;
    category: RequestCategory;
    urgency: MatrixLevel;
    impact: MatrixLevel;
    projectId?: string | null;
    productId?: string | null;
    dueDate?: string | null;
  }) =>
    request<{ request: TeamRequestItem }>('/api/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateRequest: (
    requestId: string,
    payload: Partial<{
      title: string;
      description: string;
      category: RequestCategory;
      urgency: MatrixLevel;
      impact: MatrixLevel;
      status: RequestStatus;
      assignedTo: string | null;
      leaderResponse: string;
      projectId: string | null;
      productId: string | null;
      dueDate: string | null;
    }>
  ) =>
    request<{ request: TeamRequestItem }>(`/api/requests/${encodeURIComponent(requestId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteRequest: (requestId: string) =>
    request<{ ok: boolean }>(`/api/requests/${encodeURIComponent(requestId)}`, {
      method: 'DELETE',
    }),

  getWorkload: (signal?: AbortSignal) =>
    request<WorkloadResponse>('/api/workload', { signal }),

  listProducts: (signal?: AbortSignal) =>
    request<{ products: ProductItem[] }>('/api/products', { signal }),

  listContacts: (signal?: AbortSignal) =>
    request<{ contacts: import('./types').StakeholderContact[] }>('/api/contacts', { signal }),

  createContact: (payload: Record<string, unknown>) =>
    request<{ contact: import('./types').StakeholderContact }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateContact: (id: string, payload: Record<string, unknown>) =>
    request<{ contact: import('./types').StakeholderContact }>(`/api/contacts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteContact: (id: string) =>
    request<{ ok: boolean }>(`/api/contacts/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createProduct: (payload: {
    name: string;
    vendor: string;
    category: string;
    description: string;
    specialists: Array<{ userId: string; proficiency: 'primary' | 'secondary' }>;
  }) =>
    request<{ product: ProductItem }>('/api/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProduct: (
    productId: string,
    payload: Partial<{
      name: string;
      vendor: string;
      category: string;
      description: string;
      specialists: Array<{ userId: string; proficiency: 'primary' | 'secondary' }>;
    }>
  ) =>
    request<{ product: ProductItem }>(`/api/products/${encodeURIComponent(productId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteProduct: (productId: string) =>
    request<{ ok: boolean }>(`/api/products/${encodeURIComponent(productId)}`, {
      method: 'DELETE',
    }),

  listProjects: (
    params: {
      scope?: 'mine' | 'all';
      track?: ProjectTrack;
      stage?: string;
      status?: string;
      productId?: string;
      staleOnly?: boolean;
      unassignedOnly?: boolean;
      noActivity?: '0' | '1';
      q?: string;
    },
    signal?: AbortSignal
  ) => {
    const search = new URLSearchParams();
    if (params.scope) search.set('scope', params.scope);
    if (params.track) search.set('track', params.track);
    if (params.stage) search.set('stage', params.stage);
    if (params.status) search.set('status', params.status);
    if (params.productId) search.set('productId', params.productId);
    if (params.staleOnly) search.set('staleOnly', '1');
    if (params.unassignedOnly) search.set('unassignedOnly', '1');
    if (params.noActivity) search.set('noActivity', params.noActivity);
    if (params.q) search.set('q', params.q);
    return request<{ projects: Project[] }>(`/api/projects?${search.toString()}`, { signal });
  },

  listAuditLogs: (
    params: { entityType?: string; entityId?: string; actorId?: string; action?: string; q?: string; limit?: number },
    signal?: AbortSignal
  ) => {
    const search = new URLSearchParams();
    if (params.entityType) search.set('entityType', params.entityType);
    if (params.entityId) search.set('entityId', params.entityId);
    if (params.actorId) search.set('actorId', params.actorId);
    if (params.action) search.set('action', params.action);
    if (params.q) search.set('q', params.q);
    if (params.limit) search.set('limit', String(params.limit));
    return request<{ logs: AuditLogItem[]; total: number }>(`/api/audit?${search.toString()}`, { signal });
  },

  getProject: (projectId: string, signal?: AbortSignal) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}`, { signal }),

  createProject: (payload: {
    title: string;
    clientName: string;
    partnerName?: string;
    description?: string;
    track: ProjectTrack;
    stage: ProjectStage;
    status: ProjectStatus;
    priority: ProjectPriority;
    progress: number;
    nextAction?: string;
    challenges?: string;
    noCurrentActivity?: boolean;
    productIds?: string[];
    pmContactId?: string | null;
    principalIds?: string[];
    startDate?: string | null;
    targetDate?: string | null;
    members?: Array<{ userId: string; assignmentRole: AssignmentRole }>;
    assignSelf?: boolean;
  }) =>
    request<ProjectDetail>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProject: (
    projectId: string,
    payload: Partial<{
      title: string;
      clientName: string;
      partnerName: string;
      description: string;
      track: ProjectTrack;
      stage: ProjectStage;
      customStage: string;
      status: ProjectStatus;
      priority: ProjectPriority;
      progress: number;
      nextAction: string;
      challenges: string;
      noCurrentActivity: boolean;
      productIds: string[];
      pmContactId: string | null;
      principalIds: string[];
      startDate: string | null;
      targetDate: string | null;
    }>
  ) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  handoverProject: (
    projectId: string,
    payload: { note?: string; newMembers?: Array<{ userId: string; assignmentRole: AssignmentRole }> }
  ) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/handover`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  touchProject: (projectId: string, note?: string) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/touch`, {
      method: 'POST',
      body: JSON.stringify({ note: note || '', silent: !note }),
    }),

  deleteProject: (projectId: string) =>
    request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    }),

  assignMember: (projectId: string, payload: { userId: string; assignmentRole: AssignmentRole; reason?: string }) =>
    request<ProjectDetail & { pendingApproval?: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  approveProjectMember: (projectId: string, userId: string, decision: 'approve' | 'reject', note?: string) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decision, note: note || '' }),
    }),

  removeMember: (projectId: string, userId: string) =>
    request<ProjectDetail>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    ),

  addProjectUpdate: (
    projectId: string,
    payload: {
      note: string;
      isBlocker: boolean;
      nextAction?: string;
      stage?: ProjectStage;
      customStage?: string;
      status?: ProjectStatus;
      progress?: number;
    }
  ) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/updates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  addProjectCriterion: (projectId: string, payload: { title: string; status?: CriteriaStatus; notes?: string }) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/criteria`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProjectCriterion: (projectId: string, cid: string, payload: Partial<{ title: string; status: CriteriaStatus; notes: string }>) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/criteria/${encodeURIComponent(cid)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteProjectCriterion: (projectId: string, cid: string) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/criteria/${encodeURIComponent(cid)}`, {
      method: 'DELETE',
    }),

  deleteDocument: (docId: string) =>
    request<{ ok: boolean }>(`/api/documents/${encodeURIComponent(docId)}`, { method: 'DELETE' }),

  uploadDocumentChunked: async (
    projectId: string,
    file: File,
    category: DocCategory,
    versionNote: string,
    onProgress?: (percent: number, chunkIndex: number, totalChunks: number) => void
  ): Promise<ProjectDocument> => {
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));
    const init = await request<{ uploadId: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/documents/init`,
      {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          category,
          versionNote,
          mimeType: file.type || 'application/octet-stream',
          totalSize: file.size,
          totalChunks,
        }),
      }
    );

    const token = getStoredToken();
    for (let i = 0; i < totalChunks; i += 1) {
      const start = i * CHUNK_SIZE_BYTES;
      const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
      const blob = file.slice(start, end);
      const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
      if (token) headers.set('Authorization', `Bearer ${token}`);

      const res = await fetch(
        buildApiUrl(`/api/projects/${encodeURIComponent(projectId)}/documents/chunk/${encodeURIComponent(init.uploadId)}/${i}`),
        { method: 'PUT', headers, body: blob, credentials: 'include' }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || `Gagal unggah bagian ${i + 1}/${totalChunks}.`);
      }
      onProgress?.(Math.round(((i + 1) / totalChunks) * 100), i + 1, totalChunks);
    }

    const done = await request<{ document: ProjectDocument }>(
      `/api/projects/${encodeURIComponent(projectId)}/documents/complete/${encodeURIComponent(init.uploadId)}`,
      { method: 'POST' }
    );
    return done.document;
  },

  fetchDocumentBlobUrl: async (docId: string, inline: boolean): Promise<string> => {
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(buildApiUrl(`/api/documents/${encodeURIComponent(docId)}/download${inline ? '?inline=1' : ''}`), {
      headers,
      credentials: 'include',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.error || 'Gagal mengunduh dokumen.');
    }
    return URL.createObjectURL(await res.blob());
  },

  getAiDashboard: (signal?: AbortSignal) =>
    request<DashboardAiResponse>('/api/ai/dashboard', { signal }),

  generateBriefing: (kind: BriefingKind, pushWebhook = false) =>
    request<{ briefing: AiBriefing; warning: string | null }>('/api/ai/generate', {
      method: 'POST',
      body: JSON.stringify({ kind, pushWebhook }),
    }),

  toggleBriefingItem: (briefingId: string, itemId: string, done: boolean) =>
    request<{ briefing: AiBriefing }>(
      `/api/ai/briefings/${encodeURIComponent(briefingId)}/items/${encodeURIComponent(itemId)}`,
      { method: 'PATCH', body: JSON.stringify({ done }) }
    ),

  getSettings: (signal?: AbortSignal) => request<AppSettings>('/api/settings', { signal }),

  updateSettings: (payload: Record<string, unknown>) =>
    request<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),

  testAi: () =>
    request<{ ok: boolean; providerUsed: string; sample: string; warning: string | null }>(
      '/api/settings/test-ai',
      { method: 'POST' }
    ),

  testWebhook: () => request<{ ok: boolean }>('/api/settings/test-webhook', { method: 'POST' }),

  testWhatsApp: (target?: string) =>
    request<{ ok: boolean; provider: string; targetMasked: string }>('/api/settings/test-whatsapp', {
      method: 'POST',
      body: JSON.stringify({ target: target || '' }),
    }),

  getWahaStatus: (autoStart = false) =>
    request<{
      ok: boolean;
      session: string;
      status: string;
      engine: string | null;
      me: { id: string; pushName: string } | null;
      qrDataUrl: string | null;
    }>(`/api/settings/waha-status${autoStart ? '?start=1' : ''}`),

  listWahaGroups: () =>
    request<{ groups: Array<{ id: string; name: string }> }>('/api/settings/waha-groups'),

  listDemoUnits: (signal?: AbortSignal) => request<DemoUnitsResponse>('/api/demo-units', { signal }),
  createDemoUnit: (payload: Record<string, unknown>) => request<{ unit: DemoUnit }>('/api/demo-units', { method: 'POST', body: JSON.stringify(payload) }),
  updateDemoUnit: (id: string, payload: Record<string, unknown>) => request<{ unit: DemoUnit }>(`/api/demo-units/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteDemoUnit: (id: string) => request<{ ok: boolean }>(`/api/demo-units/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listAccessories: (signal?: AbortSignal) => request<import('./types').AccessoriesResponse>('/api/accessories', { signal }),
  createAccessory: (payload: Record<string, unknown>) => request<{ accessory: import('./types').InventoryAccessory }>('/api/accessories', { method: 'POST', body: JSON.stringify(payload) }),
  updateAccessory: (id: string, payload: Record<string, unknown>) => request<{ accessory: import('./types').InventoryAccessory }>(`/api/accessories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteAccessory: (id: string) => request<{ ok: boolean }>(`/api/accessories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listPovs: (signal?: AbortSignal) => request<{ povs: PovItem[] }>('/api/povs', { signal }),
  createPov: (payload: Record<string, unknown>) => request<{ pov: PovItem }>('/api/povs', { method: 'POST', body: JSON.stringify(payload) }),
  updatePov: (id: string, payload: Record<string, unknown>) => request<{ pov: PovItem }>(`/api/povs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deletePov: (id: string) => request<{ ok: boolean }>(`/api/povs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addPovCriteria: (povId: string, payload: { title: string; status?: CriteriaStatus }) =>
    request<{ pov: PovItem }>(`/api/povs/${encodeURIComponent(povId)}/criteria`, { method: 'POST', body: JSON.stringify(payload) }),
  updatePovCriteria: (povId: string, cid: string, payload: { status?: CriteriaStatus; title?: string; notes?: string }) =>
    request<{ pov: PovItem }>(`/api/povs/${encodeURIComponent(povId)}/criteria/${encodeURIComponent(cid)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deletePovCriteria: (povId: string, cid: string) =>
    request<{ pov: PovItem }>(`/api/povs/${encodeURIComponent(povId)}/criteria/${encodeURIComponent(cid)}`, { method: 'DELETE' }),
  logPovUpdate: (povId: string, payload: { note: string; nextAction?: string; stage?: string; customStage?: string }) =>
    request<{ pov: PovItem; syncedToProject: boolean }>(`/api/povs/${encodeURIComponent(povId)}/log`, { method: 'POST', body: JSON.stringify(payload) }),
  linkPovAccessory: (povId: string, payload: { accessoryId: string; qty: number; notes?: string }) =>
    request<{ pov: PovItem }>(`/api/povs/${encodeURIComponent(povId)}/accessories`, { method: 'POST', body: JSON.stringify(payload) }),
  unlinkPovAccessory: (povId: string, linkId: string) =>
    request<{ pov: PovItem }>(`/api/povs/${encodeURIComponent(povId)}/accessories/${encodeURIComponent(linkId)}`, { method: 'DELETE' }),
  addPovBackup: (povId: string, userId: string, reason?: string) =>
    request<{ pov: PovItem; pendingApproval?: boolean }>(`/api/povs/${encodeURIComponent(povId)}/backups`, {
      method: 'POST',
      body: JSON.stringify({ userId, reason: reason || '' }),
    }),
  approvePovBackup: (povId: string, userId: string, decision: 'approve' | 'reject', note?: string) =>
    request<{ pov: PovItem }>(`/api/povs/${encodeURIComponent(povId)}/backups/${encodeURIComponent(userId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decision, note: note || '' }),
    }),
  removePovBackup: (povId: string, userId: string) =>
    request<{ pov: PovItem }>(`/api/povs/${encodeURIComponent(povId)}/backups/${encodeURIComponent(userId)}`, { method: 'DELETE' }),
  listBackupApprovals: (signal?: AbortSignal) =>
    request<{ items: import('./types').BackupApprovalItem[] }>('/api/approvals/backup-pic', { signal }),
  listPovVault: (povId: string) =>
    request<{ entries: import('./types').PovVaultEntry[] }>(`/api/povs/${encodeURIComponent(povId)}/vault`),
  createPovVaultEntry: (povId: string, payload: Record<string, unknown>) =>
    request<{ entry: import('./types').PovVaultEntry; entries: import('./types').PovVaultEntry[] }>(`/api/povs/${encodeURIComponent(povId)}/vault`, { method: 'POST', body: JSON.stringify(payload) }),
  updatePovVaultEntry: (povId: string, entryId: string, payload: Record<string, unknown>) =>
    request<{ entry: import('./types').PovVaultEntry; entries: import('./types').PovVaultEntry[] }>(`/api/povs/${encodeURIComponent(povId)}/vault/${encodeURIComponent(entryId)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deletePovVaultEntry: (povId: string, entryId: string) =>
    request<{ ok: boolean; entries: import('./types').PovVaultEntry[] }>(`/api/povs/${encodeURIComponent(povId)}/vault/${encodeURIComponent(entryId)}`, { method: 'DELETE' }),

  listSizingModules: (signal?: AbortSignal) =>
    request<{ modules: ProductModule[] }>('/api/sizing/modules', { signal }),
  createSizingModule: (payload: {
    productId?: string | null;
    vendor?: string;
    code: string;
    name: string;
    category?: string;
    description?: string;
    dependencyIds?: string[];
    defaultQty?: number;
    defaultTerm?: string;
    defaultNotes?: string;
    sortOrder?: number;
  }) => request<{ module: ProductModule }>('/api/sizing/modules', { method: 'POST', body: JSON.stringify(payload) }),
  updateSizingModule: (
    id: string,
    payload: Partial<{
      productId: string | null;
      vendor: string;
      code: string;
      name: string;
      category: string;
      description: string;
      dependencyIds: string[];
      defaultQty: number;
      defaultTerm: string;
      defaultNotes: string;
      sortOrder: number;
    }>
  ) => request<{ module: ProductModule }>(`/api/sizing/modules/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteSizingModule: (id: string) =>
    request<{ ok: boolean }>(`/api/sizing/modules/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listSizingQuotes: (projectId?: string, signal?: AbortSignal) =>
    request<{ quotes: SizingQuote[] }>(`/api/sizing${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`, { signal }),
  createSizingQuote: (payload: {
    projectId?: string | null;
    productId?: string | null;
    title: string;
    quoteType: QuoteType;
    isPrimary?: boolean;
    bomItems: BomModuleItem[];
    vmSpecs: VmSpecs;
    notes?: string;
  }) => request<{ quote: SizingQuote }>('/api/sizing', { method: 'POST', body: JSON.stringify(payload) }),
  updateSizingQuote: (id: string, payload: Record<string, unknown>) =>
    request<{ quote: SizingQuote }>(`/api/sizing/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteSizingQuote: (id: string) => request<{ ok: boolean }>(`/api/sizing/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listShowcase: (signal?: AbortSignal) => request<{ items: ShowcaseItem[] }>('/api/showcase', { signal }),
  createShowcaseLink: (payload: { title: string; description?: string; productId?: string | null; tags?: string; externalUrl: string }) =>
    request<{ item: ShowcaseItem }>('/api/showcase/link', { method: 'POST', body: JSON.stringify(payload) }),
  uploadShowcaseChunked: async (
    file: File,
    meta: { title: string; description?: string; productId?: string | null; tags?: string },
    onProgress?: (pct: number) => void
  ): Promise<ShowcaseItem> => {
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));
    const init = await request<{ uploadId: string }>('/api/showcase/upload/init', {
      method: 'POST',
      body: JSON.stringify({ ...meta, fileName: file.name, mimeType: file.type || 'application/octet-stream', totalSize: file.size, totalChunks }),
    });
    const token = getStoredToken();
    for (let i = 0; i < totalChunks; i += 1) {
      const start = i * CHUNK_SIZE_BYTES;
      const blob = file.slice(start, Math.min(file.size, start + CHUNK_SIZE_BYTES));
      const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(buildApiUrl(`/api/showcase/upload/chunk/${encodeURIComponent(init.uploadId)}/${i}`), {
        method: 'PUT', headers, body: blob, credentials: 'include',
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        throw new Error(d?.error || `Gagal upload chunk ${i + 1}.`);
      }
      onProgress?.(Math.round(((i + 1) / totalChunks) * 100));
    }
    const done = await request<{ item: ShowcaseItem }>(`/api/showcase/upload/complete/${encodeURIComponent(init.uploadId)}`, { method: 'POST' });
    return done.item;
  },
  fetchShowcaseBlob: async (id: string, inline: boolean): Promise<Blob> => {
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(buildApiUrl(`/api/showcase/${encodeURIComponent(id)}/download${inline ? '?inline=1' : ''}`), { headers, credentials: 'include' });
    if (!res.ok) throw new Error('Gagal mengunduh file showcase.');
    return res.blob();
  },
  deleteShowcase: (id: string) => request<{ ok: boolean }>(`/api/showcase/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listSyncMeetings: (signal?: AbortSignal) => request<{ meetings: SyncMeeting[] }>('/api/sync-meetings', { signal }),
  createSyncMeeting: (payload: { title: string; meetingDate: string; deckUrl?: string; summary?: string }) =>
    request<{ meeting: SyncMeeting }>('/api/sync-meetings', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSyncMeeting: (id: string) => request<{ ok: boolean }>(`/api/sync-meetings/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addSyncItem: (meetingId: string, payload: { title: string; ownerId?: string | null; customerName?: string; projectId?: string | null; dueDate?: string | null }) =>
    request<{ meeting: SyncMeeting }>(`/api/sync-meetings/${encodeURIComponent(meetingId)}/items`, { method: 'POST', body: JSON.stringify(payload) }),
  updateSyncItem: (meetingId: string, itemId: string, payload: Partial<Pick<SyncActionItem, 'title' | 'isDone'>>) =>
    request<{ meeting: SyncMeeting }>(`/api/sync-meetings/${encodeURIComponent(meetingId)}/items/${encodeURIComponent(itemId)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteSyncItem: (meetingId: string, itemId: string) =>
    request<{ meeting: SyncMeeting }>(`/api/sync-meetings/${encodeURIComponent(meetingId)}/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' }),
  importMondayToMeeting: (meetingId: string) =>
    request<{ importedCount: number; meeting: SyncMeeting }>(`/api/sync-meetings/${encodeURIComponent(meetingId)}/import-monday`, { method: 'POST' }),
};

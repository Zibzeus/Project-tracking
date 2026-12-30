import type {
  AiBriefing,
  AppSettings,
  AssignmentRole,
  BriefingKind,
  DashboardAiResponse,
  DocCategory,
  ProductItem,
  Project,
  ProjectDetail,
  ProjectDocument,
  ProjectPriority,
  ProjectStage,
  ProjectStatus,
  ProjectTrack,
  RequestCategory,
  RequestStatus,
  RequestsResponse,
  MatrixLevel,
  TeamRequestItem,
  User,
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

  updateProfile: (payload: { name?: string; currentPassword?: string; newPassword?: string }) =>
    request<{ user: User }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  listUsers: (signal?: AbortSignal) =>
    request<{ users: User[] }>('/api/users', { signal }),

  createUser: (payload: {
    name: string;
    email: string;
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
      status: ProjectStatus;
      priority: ProjectPriority;
      progress: number;
      nextAction: string;
      challenges: string;
      noCurrentActivity: boolean;
      productIds: string[];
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

  assignMember: (projectId: string, payload: { userId: string; assignmentRole: AssignmentRole }) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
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
      status?: ProjectStatus;
      progress?: number;
    }
  ) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}/updates`, {
      method: 'POST',
      body: JSON.stringify(payload),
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
};

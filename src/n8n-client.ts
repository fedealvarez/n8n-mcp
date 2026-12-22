/**
 * Lightweight n8n REST API client, targeting the public API of n8n 2.50.12
 * limited to what works on Community Edition (no license).
 * All methods return the parsed JSON response or throw on HTTP errors.
 */

export type Query = Record<string, string | number | boolean | undefined>;
type Obj = Record<string, unknown>;

const enc = encodeURIComponent;

/** Drop undefined values so they are not sent in JSON bodies. */
function compact<T extends Obj>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/**
 * The API expects ISO date-times. Keep accepting bare YYYY-MM-DD dates:
 * the start of the day for lower bounds, the end of the day for upper bounds.
 */
function toDateTime(value: string | undefined, bound: "start" | "end"): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return bound === "start" ? `${value}T00:00:00.000Z` : `${value}T23:59:59.999Z`;
}

export class N8nClient {
  private baseUrl: string;
  private apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
  }

  // ── Generic request helper ────────────────────────────────────────

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    query?: Query,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const url = new URL(`${this.baseUrl}/api/v1${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }

    const headers: Record<string, string> = {
      "X-N8N-API-KEY": this.apiKey,
      Accept: "application/json",
      ...extraHeaders,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const res = await fetch(url.toString(), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`n8n API ${method} ${path} → ${res.status}: ${text}`);
    }

    // Handle 204 No Content
    if (res.status === 204) {
      return { success: true } as unknown as T;
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      return (await res.json()) as T;
    }
    return (await res.text()) as unknown as T;
  }

  // ── Workflows ─────────────────────────────────────────────────────

  async listWorkflows(opts?: {
    limit?: number;
    cursor?: string;
    tags?: string;
    name?: string;
    active?: boolean;
    projectId?: string;
    excludePinnedData?: boolean;
    includeParentFolder?: boolean;
  }) {
    return this.request("GET", "/workflows", undefined, opts);
  }

  async getWorkflow(id: string, opts?: { excludePinnedData?: boolean }) {
    return this.request("GET", `/workflows/${enc(id)}`, undefined, opts);
  }

  async createWorkflow(body: Obj) {
    return this.request("POST", "/workflows", compact(body));
  }

  async updateWorkflow(id: string, body: Obj, opts?: { publishIfActive?: boolean }) {
    return this.request("PUT", `/workflows/${enc(id)}`, compact(body), opts);
  }

  async deleteWorkflow(id: string) {
    return this.request("DELETE", `/workflows/${enc(id)}`);
  }

  async archiveWorkflow(id: string) {
    return this.request("POST", `/workflows/${enc(id)}/archive`);
  }

  async unarchiveWorkflow(id: string) {
    return this.request("POST", `/workflows/${enc(id)}/unarchive`);
  }

  /** Replaces the deprecated POST /workflows/{id}/activate. */
  async publishWorkflow(id: string, body?: { versionId?: string; name?: string; description?: string }) {
    return this.request("POST", `/workflows/${enc(id)}/publish`, compact(body ?? {}));
  }

  /** Replaces the deprecated POST /workflows/{id}/deactivate. */
  async unpublishWorkflow(id: string) {
    return this.request("POST", `/workflows/${enc(id)}/unpublish`);
  }

  async getWorkflowHistory(id: string, opts?: { limit?: number; cursor?: string }) {
    return this.request("GET", `/workflows/${enc(id)}/history`, undefined, opts);
  }

  async getWorkflowVersion(id: string, versionId: string) {
    return this.request("GET", `/workflows/${enc(id)}/versions/${enc(versionId)}`);
  }

  async getWorkflowDependencies(id: string, opts?: { limit?: number; cursor?: string }) {
    return this.request("GET", `/workflows/${enc(id)}/dependencies`, undefined, opts);
  }

  async runWorkflow(id: string, body: {
    runData: Obj;
    destinationNode: { nodeName: string; mode: "inclusive" | "exclusive" };
    dirtyNodeNames?: string[];
  }) {
    return this.request("POST", `/workflows/${enc(id)}/run`, compact(body));
  }

  async getWorkflowTags(id: string) {
    return this.request("GET", `/workflows/${enc(id)}/tags`);
  }

  async updateWorkflowTags(id: string, tagIds: Array<{ id: string }>) {
    return this.request("PUT", `/workflows/${enc(id)}/tags`, tagIds);
  }

  async transferWorkflow(id: string, destinationProjectId: string) {
    return this.request("PUT", `/workflows/${enc(id)}/transfer`, { destinationProjectId });
  }

  // ── Executions ────────────────────────────────────────────────────

  async listExecutions(opts?: {
    limit?: number;
    cursor?: string;
    status?: string;
    workflowId?: string;
    projectId?: string;
    includeData?: boolean;
    ignoreDataSizeLimit?: boolean;
    redactExecutionData?: boolean;
    startedAfter?: string;
    startedBefore?: string;
  }) {
    const { startedAfter, startedBefore, ...rest } = opts ?? {};
    return this.request("GET", "/executions", undefined, {
      ...rest,
      startedAfter: toDateTime(startedAfter, "start"),
      startedBefore: toDateTime(startedBefore, "end"),
    });
  }

  async getExecution(id: string, opts?: {
    includeData?: boolean;
    ignoreDataSizeLimit?: boolean;
    redactExecutionData?: boolean;
    nodeNames?: string[];
    truncateData?: boolean;
  }) {
    const { includeData, ignoreDataSizeLimit, redactExecutionData, nodeNames, truncateData } = opts ?? {};
    const result = await this.request<Obj>(
      "GET", `/executions/${enc(id)}`,
      undefined,
      { includeData, ignoreDataSizeLimit, redactExecutionData },
    );

    // Client-side filtering when includeData is true
    if (includeData && result.data && typeof result.data === "object") {
      const data = result.data as Obj;
      const resultData = data.resultData as Obj | undefined;
      const runData = resultData?.runData as Record<string, unknown[]> | undefined;

      if (runData) {
        // Filter to specific nodes if requested
        if (nodeNames && nodeNames.length > 0) {
          const nameSet = new Set(nodeNames);
          for (const key of Object.keys(runData)) {
            if (!nameSet.has(key)) delete runData[key];
          }
        }

        // Truncate items per node to prevent context overflow
        if (truncateData) {
          const MAX_ITEMS_PER_NODE = 5;
          for (const [, runs] of Object.entries(runData)) {
            if (!Array.isArray(runs)) continue;
            for (const run of runs as Array<Obj>) {
              const nodeData = run.data as Record<string, unknown[]> | undefined;
              if (!nodeData) continue;
              for (const connType of Object.keys(nodeData)) {
                const outputs = nodeData[connType];
                if (!Array.isArray(outputs)) continue;
                for (let i = 0; i < outputs.length; i++) {
                  const items = outputs[i];
                  if (Array.isArray(items) && items.length > MAX_ITEMS_PER_NODE) {
                    const total = items.length;
                    outputs[i] = items.slice(0, MAX_ITEMS_PER_NODE);
                    (outputs[i] as unknown[]).push({ __truncated: true, totalItems: total, showing: MAX_ITEMS_PER_NODE });
                  }
                }
              }
            }
          }
        }
      }
    }

    return result;
  }

  async getExecutionTags(id: string) {
    return this.request("GET", `/executions/${enc(id)}/tags`);
  }

  async updateExecutionTags(id: string, tagIds: Array<{ id: string }>) {
    return this.request("PUT", `/executions/${enc(id)}/tags`, tagIds);
  }

  async deleteExecution(id: string) {
    return this.request("DELETE", `/executions/${enc(id)}`);
  }

  async retryExecution(id: string, opts?: { loadWorkflow?: boolean }) {
    return this.request("POST", `/executions/${enc(id)}/retry`, compact(opts ?? {}));
  }

  async stopExecution(id: string) {
    return this.request("POST", `/executions/${enc(id)}/stop`);
  }

  async stopManyExecutions(body: { status: string[]; workflowId?: string; startedAfter?: string; startedBefore?: string }) {
    return this.request("POST", "/executions/stop", compact({
      ...body,
      startedAfter: toDateTime(body.startedAfter, "start"),
      startedBefore: toDateTime(body.startedBefore, "end"),
    }));
  }

  // ── Credentials ───────────────────────────────────────────────────

  async listCredentials(opts?: { limit?: number; cursor?: string }) {
    return this.request("GET", "/credentials", undefined, opts);
  }

  async getCredential(id: string) {
    return this.request("GET", `/credentials/${enc(id)}`);
  }

  async createCredential(body: {
    name: string;
    type: string;
    data: Obj;
    description?: string;
    projectId?: string;
    isResolvable?: boolean;
  }) {
    return this.request("POST", "/credentials", compact(body));
  }

  async updateCredential(id: string, body: {
    name?: string;
    description?: string;
    type?: string;
    data?: Obj;
    isResolvable?: boolean;
    isPartialData?: boolean;
  }) {
    return this.request("PATCH", `/credentials/${enc(id)}`, compact(body));
  }

  async deleteCredential(id: string) {
    return this.request("DELETE", `/credentials/${enc(id)}`);
  }

  async transferCredential(id: string, destinationProjectId: string) {
    return this.request("PUT", `/credentials/${enc(id)}/transfer`, { destinationProjectId });
  }

  async testCredential(id: string) {
    return this.request("POST", `/credentials/${enc(id)}/test`);
  }

  async getCredentialDependencies(id: string, opts?: { limit?: number; cursor?: string }) {
    return this.request("GET", `/credentials/${enc(id)}/dependencies`, undefined, opts);
  }

  async getCredentialSchema(typeName: string) {
    return this.request("GET", `/credentials/schema/${enc(typeName)}`);
  }

  // ── Tags ──────────────────────────────────────────────────────────

  async listTags(opts?: { limit?: number; cursor?: string }) {
    return this.request("GET", "/tags", undefined, opts);
  }

  async getTag(id: string) {
    return this.request("GET", `/tags/${enc(id)}`);
  }

  async createTag(name: string) {
    return this.request("POST", "/tags", { name });
  }

  async updateTag(id: string, name: string) {
    return this.request("PUT", `/tags/${enc(id)}`, { name });
  }

  async deleteTag(id: string) {
    return this.request("DELETE", `/tags/${enc(id)}`);
  }

  // ── Users ─────────────────────────────────────────────────────────

  async listUsers(opts?: { limit?: number; cursor?: string; includeRole?: boolean; projectId?: string }) {
    return this.request("GET", "/users", undefined, opts);
  }

  async getUser(idOrEmail: string, opts?: { includeRole?: boolean }) {
    return this.request("GET", `/users/${enc(idOrEmail)}`, undefined, opts);
  }

  async createUsers(users: Array<{ email: string; role?: string }>) {
    return this.request("POST", "/users", users);
  }

  async deleteUser(id: string, opts?: { transferId?: string }) {
    return this.request("DELETE", `/users/${enc(id)}`, undefined, opts);
  }


  // ── Roles (custom roles need a license; built-in ones can be read) ──

  async listRoles(opts?: { withUsageCount?: boolean }) {
    return this.request("GET", "/roles", undefined, opts);
  }

  async getRole(slug: string, opts?: { withUsageCount?: boolean }) {
    return this.request("GET", `/roles/${enc(slug)}`, undefined, opts);
  }

  // ── Community packages ────────────────────────────────────────────

  async listCommunityPackages() {
    return this.request("GET", "/community-packages");
  }

  async installCommunityPackage(name: string, version?: string) {
    return this.request("POST", "/community-packages", compact({ name, version }));
  }

  async updateCommunityPackage(name: string, version?: string) {
    return this.request("PATCH", `/community-packages/${enc(name)}`, compact({ version }));
  }

  async uninstallCommunityPackage(name: string) {
    return this.request("DELETE", `/community-packages/${enc(name)}`);
  }

  // ── Instance settings: OpenTelemetry and API rate limits ─────────

  async getOtelSettings() {
    return this.request<Obj>("GET", "/settings/otel");
  }

  /** The API replaces the whole config; merge the changes into the current settings first. */
  async updateOtelSettings(changes: Obj) {
    const current = await this.getOtelSettings();
    const allowed = [
      "enabled", "exporterProtocol", "exporterEndpoint", "exporterTracingPath", "exporterServiceName",
      "exporterHeaders", "tracesSampleRate", "startupConnectivityTimeoutMs", "includeNodeSpans",
      "emitWorkflowStartSpan", "emitNodeStartSpan", "injectOutbound", "productionExecutionsOnly",
    ];
    const body = Object.fromEntries(allowed.map((k) => [k, changes[k] ?? current[k]]).filter(([, v]) => v !== undefined));
    return this.request("PUT", "/settings/otel", body);
  }

  /** Sends one test span. Connection fields not given are taken from the current settings. */
  async testOtelTrace(overrides: Obj) {
    const current = await this.getOtelSettings();
    const fields = [
      "exporterProtocol", "exporterEndpoint", "exporterTracingPath", "exporterServiceName",
      "exporterHeaders", "startupConnectivityTimeoutMs",
    ];
    const body = Object.fromEntries(fields.map((k) => [k, overrides[k] ?? current[k]]).filter(([, v]) => v !== undefined));
    return this.request("POST", "/settings/otel/test-trace", body);
  }

  async getRateLimitSettings() {
    return this.request<Obj>("GET", "/settings/rate-limits");
  }

  /** The API replaces the whole config; merge the changes into the current settings first. */
  async updateRateLimitSettings(changes: Obj) {
    const current = await this.getRateLimitSettings();
    const { envManagedFields: _ignored, ...rest } = current;
    return this.request("PUT", "/settings/rate-limits", { ...rest, ...compact(changes) });
  }

  // ── Insights ──────────────────────────────────────────────────────

  async getInsightsSummary(opts?: { startDate?: string; endDate?: string; projectId?: string }) {
    return this.request("GET", "/insights/summary", undefined, opts);
  }

  // ── Discover ──────────────────────────────────────────────────────

  async discover(opts?: { include?: string; resource?: string; operation?: string }) {
    return this.request("GET", "/discover", undefined, opts);
  }

  // ── Audit ─────────────────────────────────────────────────────────

  async generateAudit(opts?: { daysAbandonedWorkflow?: number; categories?: string[] }) {
    const additionalOptions = compact(opts ?? {});
    return this.request("POST", "/audit", Object.keys(additionalOptions).length ? { additionalOptions } : undefined);
  }

  // ── Data Tables ───────────────────────────────────────────────────

  async listDataTables(opts?: { limit?: number; cursor?: string; filter?: string; sortBy?: string }) {
    return this.request("GET", "/data-tables", undefined, opts);
  }

  async getDataTable(id: string) {
    return this.request("GET", `/data-tables/${enc(id)}`);
  }

  async createDataTable(body: { name: string; columns: Array<{ name: string; type: string }>; projectId?: string }) {
    return this.request("POST", "/data-tables", compact(body));
  }

  async updateDataTable(id: string, name: string) {
    return this.request("PATCH", `/data-tables/${enc(id)}`, { name });
  }

  async deleteDataTable(id: string) {
    return this.request("DELETE", `/data-tables/${enc(id)}`);
  }

  async getDataTableDependencies(id: string, opts?: { limit?: number; cursor?: string }) {
    return this.request("GET", `/data-tables/${enc(id)}/dependencies`, undefined, opts);
  }

  async listDataTableColumns(id: string) {
    return this.request("GET", `/data-tables/${enc(id)}/columns`);
  }

  async createDataTableColumn(id: string, body: { name: string; type: string; index?: number }) {
    return this.request("POST", `/data-tables/${enc(id)}/columns`, compact(body));
  }

  async updateDataTableColumn(id: string, columnId: string, body: { name?: string; index?: number }) {
    return this.request("PATCH", `/data-tables/${enc(id)}/columns/${enc(columnId)}`, compact(body));
  }

  async deleteDataTableColumn(id: string, columnId: string) {
    return this.request("DELETE", `/data-tables/${enc(id)}/columns/${enc(columnId)}`);
  }

  async getDataTableRows(id: string, opts?: { limit?: number; cursor?: string; filter?: string; sortBy?: string; search?: string }) {
    return this.request("GET", `/data-tables/${enc(id)}/rows`, undefined, opts);
  }

  async insertDataTableRows(id: string, data: Array<Obj>, returnType?: string) {
    return this.request("POST", `/data-tables/${enc(id)}/rows`, compact({ data, returnType }));
  }

  async updateDataTableRows(id: string, filter: unknown, data: Obj, opts?: { returnData?: boolean; dryRun?: boolean }) {
    return this.request("PATCH", `/data-tables/${enc(id)}/rows/update`, compact({ filter, data, ...opts }));
  }

  async deleteDataTableRows(id: string, filter: string, opts?: { returnData?: boolean; dryRun?: boolean }) {
    return this.request("DELETE", `/data-tables/${enc(id)}/rows/delete`, undefined, { filter, ...opts });
  }

  async clearDataTableRows(id: string) {
    return this.request("DELETE", `/data-tables/${enc(id)}/rows/clear`);
  }

  async upsertDataTableRow(id: string, filter: unknown, data: Obj, opts?: { returnData?: boolean; dryRun?: boolean }) {
    return this.request("POST", `/data-tables/${enc(id)}/rows/upsert`, compact({ filter, data, ...opts }));
  }
}

import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { N8nClient } from "./n8n-client.js";

// ── Validate env ──────────────────────────────────────────────────────

const N8N_BASE_URL = process.env.N8N_BASE_URL;
const N8N_API_KEY = process.env.N8N_API_KEY;

if (!N8N_BASE_URL || !N8N_API_KEY) {
  console.error("Missing required env vars: N8N_BASE_URL and N8N_API_KEY");
  process.exit(1);
}

const client = new N8nClient(N8N_BASE_URL, N8N_API_KEY);

// ── MCP Server ────────────────────────────────────────────────────────

const server = new McpServer({
  name: "n8n",
  version: "2.0.0",
});

// Helper: wrap tool handlers so they return JSON text content
function jsonResult(data: unknown) {
  // Use compact JSON for arrays/lists to reduce response size; pretty-print single objects
  const isCollection = Array.isArray(data) || (data != null && typeof data === "object" && "data" in (data as Record<string, unknown>));
  const text = isCollection ? JSON.stringify(data) : JSON.stringify(data, null, 2);
  return { content: [{ type: "text" as const, text }] };
}

async function handleError(fn: () => Promise<unknown>) {
  try {
    return jsonResult(await fn());
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
  }
}

// Shared schema fragments
const limit = z.number().optional().describe("Max results per page (default 100, max 250)");
const cursor = z.string().optional().describe("Pagination cursor from the previous response's nextCursor");
const tagIds = z.array(z.object({ id: z.string() })).describe("Array of tag ID objects, e.g. [{id: 'abc'}, {id: 'def'}]");
const rowFilter = z.record(z.string(), z.unknown()).describe(
  "Filter object: {type:'and'|'or', filters:[{columnName, condition, value}]}. Conditions: eq, neq, like, ilike, gt, gte, lt, lte",
);
const columnType = z.enum(["string", "number", "boolean", "date"]);

// ── Workflow tools ────────────────────────────────────────────────────

const workflowBody = {
  name: z.string().describe("Workflow name"),
  nodes: z.array(z.record(z.string(), z.unknown())).describe("Array of node objects"),
  connections: z.record(z.string(), z.unknown()).describe("Connections object, keyed by source node name"),
  settings: z.record(z.string(), z.unknown()).describe("Workflow settings (e.g. errorWorkflow, timezone, executionOrder)"),
  description: z.string().optional().describe("Workflow description"),
  pinData: z.record(z.string(), z.unknown()).optional().describe("Pinned sample data for nodes, keyed by node name"),
  staticData: z.record(z.string(), z.unknown()).optional().describe("Data the workflow keeps between executions"),
  nodeGroups: z.array(z.record(z.string(), z.unknown())).optional().describe("Visual groupings of nodes shown as frames on the canvas"),
};

server.tool(
  "list_workflows",
  "List workflows in the n8n instance. Supports filtering by name, active status, tags, and project.",
  {
    limit,
    cursor,
    name: z.string().optional().describe("Filter by workflow name"),
    active: z.boolean().optional().describe("Filter by published (active) status"),
    tags: z.string().optional().describe("Comma-separated tag names to filter by"),
    projectId: z.string().optional().describe("Filter by project ID"),
    excludePinnedData: z.boolean().optional().describe("Omit pinned data from the response"),
  },
  async (params) => handleError(() => client.listWorkflows(params)),
);

server.tool(
  "get_workflow",
  "Get full details of a specific workflow by ID, including its nodes and connections.",
  {
    id: z.string().describe("Workflow ID"),
    excludePinnedData: z.boolean().optional().describe("Omit pinned data from the response"),
  },
  async ({ id, ...opts }) => handleError(() => client.getWorkflow(id, opts)),
);

server.tool(
  "create_workflow",
  "Create a new workflow. Requires name, nodes array, connections object, and settings object.",
  {
    ...workflowBody,
    projectId: z.string().optional().describe("Personal project to create the workflow in (defaults to the API key owner's)"),
  },
  async (params) => handleError(() => client.createWorkflow(params)),
);

server.tool(
  "update_workflow",
  "Update an existing workflow. Requires the full workflow definition (name, nodes, connections, settings). Saving a published workflow does not republish it unless publishIfActive is true.",
  {
    id: z.string().describe("Workflow ID to update"),
    ...workflowBody,
    publishIfActive: z.boolean().optional().describe("If the workflow is published, also publish this new version"),
  },
  async ({ id, publishIfActive, ...body }) => handleError(() => client.updateWorkflow(id, body, { publishIfActive })),
);

server.tool(
  "delete_workflow",
  "Delete a workflow by ID. This also deletes its execution history. Consider archive_workflow instead.",
  {
    id: z.string().describe("Workflow ID to delete"),
  },
  async ({ id }) => handleError(() => client.deleteWorkflow(id)),
);

server.tool(
  "archive_workflow",
  "Archive a workflow (unpublishes it and hides it from the default list; reversible with unarchive_workflow).",
  {
    id: z.string().describe("Workflow ID to archive"),
  },
  async ({ id }) => handleError(() => client.archiveWorkflow(id)),
);

server.tool(
  "unarchive_workflow",
  "Restore an archived workflow.",
  {
    id: z.string().describe("Workflow ID to unarchive"),
  },
  async ({ id }) => handleError(() => client.unarchiveWorkflow(id)),
);

server.tool(
  "publish_workflow",
  "Publish a workflow so its triggers go live (formerly called 'activate'). Publishes the latest version unless versionId is given.",
  {
    id: z.string().describe("Workflow ID to publish"),
    versionId: z.string().optional().describe("Specific workflow version ID to publish (see get_workflow_history)"),
    name: z.string().optional().describe("Name for the published version"),
    description: z.string().optional().describe("Description for the published version"),
  },
  async ({ id, ...body }) => handleError(() => client.publishWorkflow(id, body)),
);

server.tool(
  "unpublish_workflow",
  "Unpublish a workflow so its triggers stop listening (formerly called 'deactivate').",
  {
    id: z.string().describe("Workflow ID to unpublish"),
  },
  async ({ id }) => handleError(() => client.unpublishWorkflow(id)),
);

server.tool(
  "get_workflow_history",
  "List the saved versions of a workflow (version IDs and metadata).",
  {
    id: z.string().describe("Workflow ID"),
    limit,
    cursor,
  },
  async ({ id, ...opts }) => handleError(() => client.getWorkflowHistory(id, opts)),
);

server.tool(
  "get_workflow_version",
  "Get a specific saved version of a workflow, including its nodes and connections.",
  {
    id: z.string().describe("Workflow ID"),
    versionId: z.string().describe("Workflow version ID (from get_workflow_history)"),
  },
  async ({ id, versionId }) => handleError(() => client.getWorkflowVersion(id, versionId)),
);

server.tool(
  "get_workflow_dependencies",
  "List what a workflow depends on (credentials, data tables, sub-workflows, etc.).",
  {
    id: z.string().describe("Workflow ID"),
    limit,
    cursor,
  },
  async ({ id, ...opts }) => handleError(() => client.getWorkflowDependencies(id, opts)),
);

server.tool(
  "run_workflow",
  "Start a manual execution of the latest saved version of a workflow, reusing existing run data and running up to a destination node. Returns when the execution starts, not when it finishes. Get runData from get_execution (includeData=true) at data.resultData.runData.",
  {
    id: z.string().describe("Workflow ID"),
    runData: z.record(z.string(), z.unknown()).describe("Run data to reuse, keyed by node name"),
    destinationNodeName: z.string().describe("Name of the node to run to"),
    destinationMode: z.enum(["inclusive", "exclusive"]).optional().describe("'inclusive' (default) runs the destination node; 'exclusive' stops before it"),
    dirtyNodeNames: z.array(z.string()).optional().describe("Nodes whose reused run data should be discarded and re-run"),
  },
  async ({ id, runData, destinationNodeName, destinationMode, dirtyNodeNames }) => handleError(() =>
    client.runWorkflow(id, {
      runData,
      destinationNode: { nodeName: destinationNodeName, mode: destinationMode ?? "inclusive" },
      dirtyNodeNames,
    }),
  ),
);

server.tool(
  "get_workflow_tags",
  "Get all tags assigned to a specific workflow.",
  {
    id: z.string().describe("Workflow ID"),
  },
  async ({ id }) => handleError(() => client.getWorkflowTags(id)),
);

server.tool(
  "update_workflow_tags",
  "Replace all tags on a workflow with the given tag IDs.",
  {
    id: z.string().describe("Workflow ID"),
    tagIds,
  },
  async ({ id, tagIds }) => handleError(() => client.updateWorkflowTags(id, tagIds)),
);

server.tool(
  "transfer_workflow",
  "Transfer a workflow to another user's personal project.",
  {
    id: z.string().describe("Workflow ID to transfer"),
    destinationProjectId: z.string().describe("Target project ID"),
  },
  async ({ id, destinationProjectId }) => handleError(() => client.transferWorkflow(id, destinationProjectId)),
);

// ── Execution tools ──────────────────────────────────────────────────

const executionDataOpts = {
  includeData: z.boolean().optional().describe("Include full execution data with node-level results (default false). WARNING: can produce very large responses"),
  ignoreDataSizeLimit: z.boolean().optional().describe("Return execution data even when it exceeds the instance's display size limit"),
  redactExecutionData: z.boolean().optional().describe("true always redacts output data; false requests unredacted data (needs execution:reveal scope); omit to follow the workflow's policy"),
};

server.tool(
  "list_executions",
  "List workflow executions. Filter by status, workflow, project, or start time (startedAfter/startedBefore accept ISO 8601 or YYYY-MM-DD).",
  {
    limit,
    cursor,
    status: z.enum(["canceled", "crashed", "error", "new", "running", "success", "unknown", "waiting"]).optional().describe("Filter by status"),
    workflowId: z.string().optional().describe("Filter by workflow ID"),
    projectId: z.string().optional().describe("Filter by project ID"),
    startedAfter: z.string().optional().describe("Only executions started after this time (ISO 8601, or YYYY-MM-DD = start of that day UTC)"),
    startedBefore: z.string().optional().describe("Only executions started before this time (ISO 8601, or YYYY-MM-DD = end of that day UTC)"),
    ...executionDataOpts,
  },
  async (params) => handleError(() => client.listExecutions(params)),
);

server.tool(
  "get_execution",
  "Get information about a specific execution. By default returns metadata only. Use includeData=true for node-level results, with optional filtering via nodeNames and truncateData to manage response size.",
  {
    id: z.string().describe("Execution ID"),
    ...executionDataOpts,
    nodeNames: z.array(z.string()).optional().describe("When includeData is true, only return data for these specific node names"),
    truncateData: z.boolean().optional().describe("When includeData is true, limit to 5 items per node output to prevent context overflow"),
  },
  async ({ id, ...opts }) => handleError(() => client.getExecution(id, opts)),
);

server.tool(
  "get_execution_tags",
  "Get annotation tags for a specific execution.",
  {
    id: z.string().describe("Execution ID"),
  },
  async ({ id }) => handleError(() => client.getExecutionTags(id)),
);

server.tool(
  "update_execution_tags",
  "Replace all annotation tags on an execution with the given tag IDs.",
  {
    id: z.string().describe("Execution ID"),
    tagIds,
  },
  async ({ id, tagIds }) => handleError(() => client.updateExecutionTags(id, tagIds)),
);

server.tool(
  "delete_execution",
  "Delete a specific execution by ID.",
  {
    id: z.string().describe("Execution ID to delete"),
  },
  async ({ id }) => handleError(() => client.deleteExecution(id)),
);

server.tool(
  "retry_execution",
  "Retry a failed execution.",
  {
    id: z.string().describe("Execution ID to retry"),
    loadWorkflow: z.boolean().optional().describe("Retry with the currently saved workflow instead of the version that originally ran"),
  },
  async ({ id, ...opts }) => handleError(() => client.retryExecution(id, opts)),
);

server.tool(
  "stop_execution",
  "Stop a currently running execution.",
  {
    id: z.string().describe("Execution ID to stop"),
  },
  async ({ id }) => handleError(() => client.stopExecution(id)),
);

server.tool(
  "stop_executions",
  "Stop many executions at once by status, optionally limited to one workflow and a start-time window. Without workflowId this affects every workflow the key can access.",
  {
    status: z.array(z.enum(["queued", "running", "waiting"])).min(1).describe("Statuses to stop"),
    workflowId: z.string().optional().describe("Only stop executions of this workflow"),
    startedAfter: z.string().optional().describe("Only executions started after this time (ISO 8601 or YYYY-MM-DD)"),
    startedBefore: z.string().optional().describe("Only executions started before this time (ISO 8601 or YYYY-MM-DD)"),
  },
  async (params) => handleError(() => client.stopManyExecutions(params)),
);

// ── Credential tools ────────────────────────────────────────────────

server.tool(
  "list_credentials",
  "List all credentials stored in n8n (returns metadata only, not secret values).",
  {
    limit,
    cursor,
  },
  async (params) => handleError(() => client.listCredentials(params)),
);

server.tool(
  "get_credential",
  "Get a credential's metadata by ID (no secret values).",
  {
    id: z.string().describe("Credential ID"),
  },
  async ({ id }) => handleError(() => client.getCredential(id)),
);

server.tool(
  "create_credential",
  "Create a new credential. Use get_credential_schema first to see required fields for the credential type.",
  {
    name: z.string().describe("Credential name"),
    type: z.string().describe("Credential type (e.g. 'slackApi', 'githubApi')"),
    data: z.record(z.string(), z.unknown()).describe("Credential data object with the required fields for this type"),
    description: z.string().optional().describe("Credential description"),
    projectId: z.string().optional().describe("Personal project to create the credential in (defaults to the API key owner's)"),
    isResolvable: z.boolean().optional().describe("Whether the credential is resolvable"),
  },
  async (params) => handleError(() => client.createCredential(params)),
);

server.tool(
  "update_credential",
  "Update an existing credential. All fields are optional.",
  {
    id: z.string().describe("Credential ID to update"),
    name: z.string().optional().describe("New credential name"),
    description: z.string().optional().describe("New description"),
    type: z.string().optional().describe("New credential type (requires data to also be provided)"),
    data: z.record(z.string(), z.unknown()).optional().describe("New credential data"),
    isPartialData: z.boolean().optional().describe("Merge data into the existing data instead of replacing it"),
    isResolvable: z.boolean().optional().describe("Whether the credential is resolvable"),
  },
  async ({ id, ...body }) => handleError(() => client.updateCredential(id, body)),
);

server.tool(
  "delete_credential",
  "Delete a credential by ID.",
  {
    id: z.string().describe("Credential ID to delete"),
  },
  async ({ id }) => handleError(() => client.deleteCredential(id)),
);

server.tool(
  "transfer_credential",
  "Transfer a credential to another user's personal project.",
  {
    id: z.string().describe("Credential ID to transfer"),
    destinationProjectId: z.string().describe("Target project ID"),
  },
  async ({ id, destinationProjectId }) => handleError(() => client.transferCredential(id, destinationProjectId)),
);

server.tool(
  "test_credential",
  "Test a stored credential against its service and report whether it works.",
  {
    id: z.string().describe("Credential ID to test"),
  },
  async ({ id }) => handleError(() => client.testCredential(id)),
);

server.tool(
  "get_credential_dependencies",
  "List the workflows and other resources that use a credential.",
  {
    id: z.string().describe("Credential ID"),
    limit,
    cursor,
  },
  async ({ id, ...opts }) => handleError(() => client.getCredentialDependencies(id, opts)),
);

server.tool(
  "get_credential_schema",
  "Get the schema/field definition for a specific credential type (e.g. 'slackApi', 'githubApi').",
  {
    typeName: z.string().describe("Credential type name"),
  },
  async ({ typeName }) => handleError(() => client.getCredentialSchema(typeName)),
);

// ── Tag tools ───────────────────────────────────────────────────────

server.tool(
  "list_tags",
  "List all tags used to organize workflows.",
  {
    limit,
    cursor,
  },
  async (params) => handleError(() => client.listTags(params)),
);

server.tool(
  "get_tag",
  "Get a tag by ID.",
  {
    id: z.string().describe("Tag ID"),
  },
  async ({ id }) => handleError(() => client.getTag(id)),
);

server.tool(
  "create_tag",
  "Create a new tag.",
  {
    name: z.string().describe("Tag name"),
  },
  async ({ name }) => handleError(() => client.createTag(name)),
);

server.tool(
  "update_tag",
  "Rename an existing tag.",
  {
    id: z.string().describe("Tag ID to update"),
    name: z.string().describe("New tag name"),
  },
  async ({ id, name }) => handleError(() => client.updateTag(id, name)),
);

server.tool(
  "delete_tag",
  "Delete a tag by ID.",
  {
    id: z.string().describe("Tag ID to delete"),
  },
  async ({ id }) => handleError(() => client.deleteTag(id)),
);

// ── User tools ──────────────────────────────────────────────────────

const globalRole = z.string().describe("Global role, usually 'global:member' (admin and custom roles need a license)");

server.tool(
  "list_users",
  "List all users in the n8n instance. Can filter by project to see project members.",
  {
    limit,
    cursor,
    includeRole: z.boolean().optional().describe("Include user role in response"),
    projectId: z.string().optional().describe("Filter users by project ID"),
  },
  async (params) => handleError(() => client.listUsers(params)),
);

server.tool(
  "get_user",
  "Get details of a specific user by ID or email.",
  {
    id: z.string().describe("User ID or email"),
    includeRole: z.boolean().optional().describe("Include user role in response"),
  },
  async ({ id, ...opts }) => handleError(() => client.getUser(id, opts)),
);

server.tool(
  "create_users",
  "Invite one or more users by email.",
  {
    users: z.array(z.object({
      email: z.string().describe("Email address"),
      role: globalRole.optional(),
    })).min(1).describe("Users to invite"),
  },
  async ({ users }) => handleError(() => client.createUsers(users)),
);

server.tool(
  "delete_user",
  "Delete a user. Optionally transfer their workflows and credentials to another user.",
  {
    id: z.string().describe("User ID or email to delete"),
    transferId: z.string().optional().describe("ID of the user who should receive the deleted user's resources"),
  },
  async ({ id, ...opts }) => handleError(() => client.deleteUser(id, opts)),
);

// ── Role tools ──────────────────────────────────────────────────────

server.tool(
  "list_roles",
  "List the built-in global and project roles and their scopes.",
  {
    withUsageCount: z.boolean().optional().describe("Include how many users/assignments use each role"),
  },
  async (params) => handleError(() => client.listRoles(params)),
);

server.tool(
  "get_role",
  "Get a role by slug, including its scopes.",
  {
    slug: z.string().describe("Role slug (e.g. 'project:editor' or a custom role slug)"),
    withUsageCount: z.boolean().optional().describe("Include usage count"),
  },
  async ({ slug, ...opts }) => handleError(() => client.getRole(slug, opts)),
);

// ── Insights tool ───────────────────────────────────────────────────

server.tool(
  "get_insights_summary",
  "Get the insights summary (executions, failure rate, time saved, run time). Without a license n8n only allows the last 7 days; omit dates for the default range.",
  {
    startDate: z.string().optional().describe("Start of the range (ISO 8601)"),
    endDate: z.string().optional().describe("End of the range (ISO 8601)"),
    projectId: z.string().optional().describe("Limit to a project"),
  },
  async (params) => handleError(() => client.getInsightsSummary(params)),
);

// ── Discover tool ───────────────────────────────────────────────────

server.tool(
  "discover",
  "Discover available API capabilities based on the current API key's scopes. Returns resources, endpoints, and operations accessible to this key.",
  {
    include: z.enum(["schemas"]).optional().describe("'schemas' inlines request body schemas"),
    resource: z.string().optional().describe("Filter to a specific resource (e.g. 'workflow', 'tags', 'credential')"),
    operation: z.string().optional().describe("Filter to a specific operation (e.g. 'read', 'create', 'list')"),
  },
  async (params) => handleError(() => client.discover(params)),
);

// ── Audit tool ──────────────────────────────────────────────────────

server.tool(
  "generate_audit",
  "Run a security audit on the n8n instance and return the findings.",
  {
    categories: z.array(z.enum(["credentials", "database", "nodes", "filesystem", "instance"])).optional().describe("Risk categories to audit (default all)"),
    daysAbandonedWorkflow: z.number().optional().describe("Days without executions after which a workflow counts as abandoned"),
  },
  async (params) => handleError(() => client.generateAudit(params)),
);

// ── Data Table tools ────────────────────────────────────────────────

server.tool(
  "list_data_tables",
  "List all data tables with optional filtering and sorting.",
  {
    limit,
    cursor,
    filter: z.string().optional().describe("JSON string of filter conditions"),
    sortBy: z.enum(["name:asc", "name:desc", "createdAt:asc", "createdAt:desc", "updatedAt:asc", "updatedAt:desc", "size:asc", "size:desc"]).optional(),
  },
  async (params) => handleError(() => client.listDataTables(params)),
);

server.tool(
  "get_data_table",
  "Get a data table's details.",
  {
    id: z.string().describe("Data table ID"),
  },
  async ({ id }) => handleError(() => client.getDataTable(id)),
);

server.tool(
  "create_data_table",
  "Create a new data table with defined columns.",
  {
    name: z.string().describe("Table name"),
    columns: z.array(z.object({
      name: z.string().describe("Column name"),
      type: columnType.describe("Column type"),
    })).describe("Column definitions"),
    projectId: z.string().optional().describe("Personal project to create the table in (defaults to the API key owner's)"),
  },
  async (params) => handleError(() => client.createDataTable(params)),
);

server.tool(
  "update_data_table",
  "Rename a data table.",
  {
    id: z.string().describe("Data table ID"),
    name: z.string().describe("New table name"),
  },
  async ({ id, name }) => handleError(() => client.updateDataTable(id, name)),
);

server.tool(
  "delete_data_table",
  "Delete a data table and all its rows.",
  {
    id: z.string().describe("Data table ID to delete"),
  },
  async ({ id }) => handleError(() => client.deleteDataTable(id)),
);

server.tool(
  "get_data_table_dependencies",
  "List the workflows that use a data table.",
  {
    id: z.string().describe("Data table ID"),
    limit,
    cursor,
  },
  async ({ id, ...opts }) => handleError(() => client.getDataTableDependencies(id, opts)),
);

server.tool(
  "list_data_table_columns",
  "List the columns of a data table.",
  {
    id: z.string().describe("Data table ID"),
  },
  async ({ id }) => handleError(() => client.listDataTableColumns(id)),
);

server.tool(
  "create_data_table_column",
  "Add a column to a data table.",
  {
    id: z.string().describe("Data table ID"),
    name: z.string().describe("Column name"),
    type: columnType.describe("Column type"),
    index: z.number().optional().describe("Position of the column"),
  },
  async ({ id, ...body }) => handleError(() => client.createDataTableColumn(id, body)),
);

server.tool(
  "update_data_table_column",
  "Rename or reorder a data table column.",
  {
    id: z.string().describe("Data table ID"),
    columnId: z.string().describe("Column ID"),
    name: z.string().optional().describe("New column name"),
    index: z.number().optional().describe("New position"),
  },
  async ({ id, columnId, ...body }) => handleError(() => client.updateDataTableColumn(id, columnId, body)),
);

server.tool(
  "delete_data_table_column",
  "Delete a column (and its values) from a data table.",
  {
    id: z.string().describe("Data table ID"),
    columnId: z.string().describe("Column ID"),
  },
  async ({ id, columnId }) => handleError(() => client.deleteDataTableColumn(id, columnId)),
);

server.tool(
  "get_data_table_rows",
  "Query and retrieve rows from a data table with optional filtering, sorting, search, and pagination.",
  {
    dataTableId: z.string().describe("Data table ID"),
    limit,
    cursor,
    filter: z.string().optional().describe("JSON filter: {type:'and'|'or', filters:[{columnName,condition,value}]}. Conditions: eq, neq, like, ilike, gt, gte, lt, lte"),
    sortBy: z.string().optional().describe("Sort format: columnName:asc or columnName:desc"),
    search: z.string().optional().describe("Search text across all string columns"),
  },
  async ({ dataTableId, ...opts }) => handleError(() => client.getDataTableRows(dataTableId, opts)),
);

server.tool(
  "insert_data_table_rows",
  "Insert one or more rows into a data table.",
  {
    dataTableId: z.string().describe("Data table ID"),
    data: z.array(z.record(z.string(), z.unknown())).describe("Array of row objects with column names as keys"),
    returnType: z.enum(["count", "id", "all"]).optional().describe("What to return: 'count' (default), 'id' (array of IDs), or 'all' (full row data)"),
  },
  async ({ dataTableId, data, returnType }) => handleError(() => client.insertDataTableRows(dataTableId, data, returnType)),
);

server.tool(
  "update_data_table_rows",
  "Update rows matching filter conditions in a data table.",
  {
    dataTableId: z.string().describe("Data table ID"),
    filter: rowFilter,
    data: z.record(z.string(), z.unknown()).describe("Column values to update"),
    returnData: z.boolean().optional().describe("Return the updated rows (default false)"),
    dryRun: z.boolean().optional().describe("Preview changes without persisting (default false)"),
  },
  async ({ dataTableId, filter, data, ...opts }) => handleError(() => client.updateDataTableRows(dataTableId, filter, data, opts)),
);

server.tool(
  "delete_data_table_rows",
  "Delete rows matching filter conditions from a data table.",
  {
    dataTableId: z.string().describe("Data table ID"),
    filter: z.string().describe("JSON string of filter conditions (required to prevent accidental deletion of all data)"),
    returnData: z.boolean().optional().describe("Return the deleted rows (default false)"),
    dryRun: z.boolean().optional().describe("Preview which rows would be deleted without deleting (default false)"),
  },
  async ({ dataTableId, filter, ...opts }) => handleError(() => client.deleteDataTableRows(dataTableId, filter, opts)),
);

server.tool(
  "clear_data_table_rows",
  "Delete ALL rows from a data table, keeping its columns.",
  {
    dataTableId: z.string().describe("Data table ID"),
  },
  async ({ dataTableId }) => handleError(() => client.clearDataTableRows(dataTableId)),
);

server.tool(
  "upsert_data_table_row",
  "Update a row if it matches filter conditions, or insert a new one if no match is found.",
  {
    dataTableId: z.string().describe("Data table ID"),
    filter: rowFilter,
    data: z.record(z.string(), z.unknown()).describe("Column values for the row"),
    returnData: z.boolean().optional().describe("Return the upserted row (default false)"),
    dryRun: z.boolean().optional().describe("Preview changes without persisting (default false)"),
  },
  async ({ dataTableId, filter, data, ...opts }) => handleError(() => client.upsertDataTableRow(dataTableId, filter, data, opts)),
);

// ── Community package tools ─────────────────────────────────────────

server.tool(
  "list_community_packages",
  "List installed community node packages.",
  {},
  async () => handleError(() => client.listCommunityPackages()),
);

server.tool(
  "install_community_package",
  "Install a community node package from npm.",
  {
    name: z.string().describe("npm package name, e.g. 'n8n-nodes-foo' or '@author/n8n-nodes-foo'"),
    version: z.string().optional().describe("Semver version or dist-tag (default latest)"),
  },
  async ({ name, version }) => handleError(() => client.installCommunityPackage(name, version)),
);

server.tool(
  "update_community_package",
  "Update an installed community node package.",
  {
    name: z.string().describe("Installed package name"),
    version: z.string().optional().describe("Semver version or dist-tag to update to (default latest)"),
  },
  async ({ name, version }) => handleError(() => client.updateCommunityPackage(name, version)),
);

server.tool(
  "uninstall_community_package",
  "Uninstall a community node package. Workflows that use its nodes will stop working.",
  {
    name: z.string().describe("Installed package name"),
  },
  async ({ name }) => handleError(() => client.uninstallCommunityPackage(name)),
);

// ── Instance settings tools ─────────────────────────────────────────

const otelConnection = {
  exporterProtocol: z.enum(["http/protobuf", "grpc"]).optional().describe("OTLP wire protocol"),
  exporterEndpoint: z.string().optional().describe("Collector base URL (http:// or https://)"),
  exporterTracingPath: z.string().optional().describe("Traces path appended to the endpoint (ignored for grpc)"),
  exporterServiceName: z.string().optional().describe("service.name reported on spans"),
  exporterHeaders: z.string().optional().describe("Extra headers as 'key=value,key2=value2'"),
  startupConnectivityTimeoutMs: z.number().int().optional().describe("Collector connectivity timeout in ms"),
};

server.tool(
  "get_otel_settings",
  "Get the OpenTelemetry tracing configuration.",
  {},
  async () => handleError(() => client.getOtelSettings()),
);

server.tool(
  "update_otel_settings",
  "Change the OpenTelemetry tracing configuration. Only the fields given change; the rest keep their current values. Applies to the running instance immediately.",
  {
    enabled: z.boolean().optional().describe("Enable or disable tracing"),
    ...otelConnection,
    tracesSampleRate: z.number().min(0).max(1).optional().describe("Ratio of traces to sample, 0 to 1"),
    includeNodeSpans: z.boolean().optional().describe("Emit a span per node execution"),
    emitWorkflowStartSpan: z.boolean().optional().describe("Emit a zero-length span when each execution starts"),
    emitNodeStartSpan: z.boolean().optional().describe("Emit a zero-length span when each node starts"),
    injectOutbound: z.boolean().optional().describe("Inject trace context headers into outbound HTTP requests"),
    productionExecutionsOnly: z.boolean().optional().describe("Only trace production executions of published workflows"),
  },
  async (changes) => handleError(() => client.updateOtelSettings(changes)),
);

server.tool(
  "test_otel_trace",
  "Send one test span to an OTLP collector without changing the stored settings. Fields not given come from the current settings.",
  otelConnection,
  async (overrides) => handleError(() => client.testOtelTrace(overrides)),
);

const rateLimitFields = {
  enabled: z.boolean().optional().describe("Enable Public API rate limiting"),
  globalReadLimit: z.number().int().optional().describe("Reads per API key across all endpoints (0 = no limit)"),
  globalReadWindowSeconds: z.number().int().optional(),
  globalWriteLimit: z.number().int().optional().describe("Writes per API key across all endpoints (0 = no limit)"),
  globalWriteWindowSeconds: z.number().int().optional(),
  endpointReadLimit: z.number().int().optional().describe("Reads per API key on one endpoint (0 = no limit)"),
  endpointReadWindowSeconds: z.number().int().optional(),
  endpointWriteLimit: z.number().int().optional().describe("Writes per API key on one endpoint (0 = no limit)"),
  endpointWriteWindowSeconds: z.number().int().optional(),
};

server.tool(
  "get_rate_limit_settings",
  "Get the Public API rate-limit settings.",
  {},
  async () => handleError(() => client.getRateLimitSettings()),
);

server.tool(
  "update_rate_limit_settings",
  "Change the Public API rate-limit settings. Only the fields given change. Careful: tight limits also throttle this MCP.",
  rateLimitFields,
  async (changes) => handleError(() => client.updateRateLimitSettings(changes)),
);

// ── Start server ────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});

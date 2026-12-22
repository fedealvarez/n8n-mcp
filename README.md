# n8n MCP Server

An [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) server that lets AI assistants query and manage [n8n](https://n8n.io/) workflow automation instances via the n8n REST API.

## Features

Targets the public API of **n8n 2.50.12** (`/api/v1`), limited to what works on
**Community Edition** (no license).

- **Workflows** -- list, inspect, create, update, delete, archive/unarchive, publish/unpublish, version history, dependencies, partial runs (`run_workflow`), tags, transfer to another user
- **Executions** -- list (status, workflow, date range), inspect with node filtering/truncation and redaction control, retry, stop one or many, tags
- **Credentials** -- list, get, create, update, delete, test, dependencies, transfer, type schemas
- **Data tables** -- tables, columns, and rows (query, insert, update, upsert, delete, clear), dependencies
- **Users & roles** -- list/get/invite/delete users, list built-in roles
- **Tags**, **insights summary** (last 7 days), **security audit**, **discover**
- **Instance admin** -- community node packages, OpenTelemetry settings, Public API rate limits

### Not included (needs an n8n license)

These 2.50.12 endpoints return 403 on Community Edition, so the server leaves them out:
projects and project members (`feat:projectRole:admin`), folders (`feat:folders`),
variables (`feat:variables`), source control (`feat:sourceControl`), custom roles
(`feat:customRoles`), changing a user's global role and sharing credentials globally
(`feat:advancedPermissions`, sharing), evaluations/test runs (evaluations quota),
LDAP, SAML, OIDC, log streaming, security policy, role-mapping rules, promotions, and
node/credential type policies. Agents and AI preferences are also refused on our
instance, and n8n packages (beta) are not verified on CE. Insights only cover the last
7 days without a license.

## Prerequisites

- Node.js >= 18
- An n8n instance with the [REST API enabled](https://docs.n8n.io/api/)
- An API key generated in **n8n Settings > n8n API**

## Setup

1. Clone the repository:

   ```bash
   git clone https://github.com/<your-org>/n8n-mcp.git
   cd n8n-mcp
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Configure environment variables:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` and fill in your n8n instance URL and API key.

4. Build:

   ```bash
   npm run build
   ```

## Usage

### With Claude Code

Add the server to your Claude Code MCP configuration (`~/.claude.json` or project-level):

```json
{
  "mcpServers": {
    "n8nApi": {
      "command": "node",
      "args": ["/absolute/path/to/n8n-mcp/dist/index.js"],
      "env": {
        "N8N_STAGING_BASE_URL": "https://your-staging-n8n-instance.com",
        "N8N_STAGING_API_KEY": "your-staging-api-key",
        "N8N_PROD_BASE_URL": "https://your-prod-n8n-instance.com",
        "N8N_PROD_API_KEY": "your-prod-api-key"
      }
    }
  }
}
```

### Environments

The server can talk to a staging and a prod instance at once. Configure either or both
with `N8N_<ENV>_BASE_URL` and `N8N_<ENV>_API_KEY`. Every tool takes a required
`environment` argument (`"staging"` or `"prod"`); there is no default, so each call says
which instance it targets. Only configured environments are accepted, and errors are
prefixed with the environment, e.g. `[staging] Error: ...`.

The older `N8N_BASE_URL` / `N8N_API_KEY` pair still works and is treated as prod.

### With other MCP clients

Run the server over stdio:

```bash
npm start
```

The server communicates via the MCP stdio transport, so it works with any MCP-compatible client.

## Available Tools

| Tool | Description |
|------|-------------|
| `list_workflows` | List workflows with optional name/tag/status filters |
| `get_workflow` | Get full workflow details including nodes and connections |
| `activate_workflow` | Activate a workflow |
| `deactivate_workflow` | Deactivate a workflow |
| `get_workflow_tags` | Get tags for a workflow |
| `list_executions` | List executions with status and date-range filters |
| `get_execution` | Get execution details including node-level data |
| `retry_execution` | Retry a failed execution |
| `stop_execution` | Stop a running execution |
| `list_credentials` | List stored credentials (metadata only) |
| `get_credential_schema` | Get field definitions for a credential type |
| `list_tags` | List all tags |
| `list_users` | List all users |
| `get_user` | Get user details |
| `list_variables` | List environment variables |
| `list_projects` | List all projects |
| `get_project` | Get project details |
| `generate_audit` | Run a security audit |

## Development

```bash
# Build
npm run build

# Run directly
npm start
```

## License

ISC

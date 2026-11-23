export type BotChannelProvider = 'github' | 'slack'

export type BotMcpConnection = {
  id: string
  name: string
  url: string
  credentialHeader: string
  hasCredential: boolean
  checkedAt?: number
  toolCount?: number
}

export type BotEventChannel = {
  provider: BotChannelProvider
  eventType: string
  scope: string
  instruction: string
}

export type BotConnectorSettings = {
  mcp: BotMcpConnection[]
  channels: BotEventChannel[]
}

export type McpPreset = { name: string; url: string; docs: string }

const googleWorkspaceDocs = 'https://developers.google.com/workspace/guides/configure-mcp-servers'

export const BOT_MCP_CATALOG: readonly McpPreset[] = [
  { name: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', docs: 'https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md' },
  { name: 'Slack', url: 'https://mcp.slack.com/mcp', docs: 'https://docs.slack.dev/ai/slack-mcp-server/' },
  { name: 'Aleph', url: 'https://mcp.getaleph.com/mcp', docs: 'https://www.getaleph.com/answers/fpa-platforms-claude' },
  { name: 'Airwallex Sandbox', url: 'https://mcp.sandbox.airwallex.com/developer', docs: 'https://www.airwallex.com/docs/developer-tools/ai/developer-mcp' },
  { name: 'Allo', url: 'https://mcp.withallo.com/mcp', docs: 'https://www.withallo.com/mcp' },
  { name: 'Asana', url: 'https://mcp.asana.com/v2/mcp', docs: 'https://developers.asana.com/docs/integrating-with-asanas-mcp-server' },
  { name: 'BigQuery', url: 'https://bigquery.googleapis.com/mcp', docs: 'https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp' },
  { name: 'Box', url: 'https://mcp.box.com/', docs: 'https://support.box.com/hc/en-us/articles/43847256139923-Managing-Box-MCP-Servers' },
  { name: 'Cloudflare', url: 'https://mcp.cloudflare.com/mcp', docs: 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/' },
  { name: 'Cloudflare Docs', url: 'https://docs.mcp.cloudflare.com/mcp', docs: 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/' },
  { name: 'Cloudinary Asset Management', url: 'https://asset-management.mcp.cloudinary.com/mcp', docs: 'https://cloudinary.com/guides/agents/cloudinary-for-ai-agents' },
  { name: 'Crustdata', url: 'https://install.crustdata.com/mcp', docs: 'https://crustdata.com/solutions/claude-for-recruiting' },
  { name: 'Dealroom', url: 'https://mcp.dealroom.co/mcp', docs: 'https://dealroom.co/mcp/' },
  { name: 'ElevenLabs US', url: 'https://api.us.elevenlabs.io/v1/mcp', docs: 'https://elevenlabs.io/mcp' },
  { name: 'eToro API Docs', url: 'https://mcp.public-api.etoro.com/', docs: 'https://builders.etoro.com/tools/mcp' },
  { name: 'Futu', url: 'https://mcp.futunn.com/mcp', docs: 'https://open.futunn.com/mcp-docs/quick-start' },
  { name: 'Gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1', docs: googleWorkspaceDocs },
  { name: 'Google Calendar', url: 'https://calendarmcp.googleapis.com/mcp/v1', docs: googleWorkspaceDocs },
  { name: 'Google Chat', url: 'https://chatmcp.googleapis.com/mcp/v1', docs: googleWorkspaceDocs },
  { name: 'Google Docs', url: 'https://docsmcp.googleapis.com/mcp/v1', docs: googleWorkspaceDocs },
  { name: 'Google Drive', url: 'https://drivemcp.googleapis.com/mcp/v1', docs: googleWorkspaceDocs },
  { name: 'Google Sheets', url: 'https://sheetsmcp.googleapis.com/mcp/v1', docs: googleWorkspaceDocs },
  { name: 'Google Slides', url: 'https://slidesmcp.googleapis.com/mcp/v1', docs: googleWorkspaceDocs },
  { name: 'Guru', url: 'https://mcp.api.getguru.com/mcp', docs: 'https://developer.getguru.com/docs/authentication-connection-setup' },
  { name: 'Harmonic', url: 'https://mcp.api.harmonic.ai/', docs: 'https://support.harmonic.ai/en/articles/12785899-harmonic-mcp-server-getting-started-guide' },
  { name: 'HubSpot', url: 'https://mcp.hubspot.com/', docs: 'https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server' },
  { name: 'incident.io', url: 'https://mcp.incident.io/mcp', docs: 'https://docs.incident.io/ai/remote-mcp' },
  { name: 'Kalshi', url: 'https://api.elections.kalshi.com/mcp', docs: 'https://alpha.kalshi.com/pro/updates/kalshi-mcp-server' },
  { name: 'Kensho', url: 'https://kfinance.kensho.com/integrations/mcp', docs: 'https://docs.kensho.com/llmreadyapi/mcp/custom/oauth-authorization-code' },
  { name: 'Kit', url: 'https://app.kit.com/mcp', docs: 'https://help.kit.com/en/articles/14827557-how-to-connect-the-ai-connectors-to-your-ai-tools' },
  { name: 'Knowify', url: 'https://assistant.knowify.com/api/v2/mcp', docs: 'https://developers-v2.knowify.com/docs/guide/mcp-authentication.html' },
  { name: 'Local MCP', url: 'https://www.local-mcp.com/mcp', docs: 'https://www.local-mcp.com/setup' },
  { name: 'Mural', url: 'https://mcp-canvas.mural.co/mcp', docs: 'https://support.mural.co/s/article/Mural-MCP-setup-guide' },
  { name: 'OpusClip', url: 'https://mcp.opus.pro/mcp', docs: 'https://www.opus.pro/mcp' },
  { name: 'PlanetScale Insights', url: 'https://mcp.pscale.dev/mcp/planetscale-insights-only', docs: 'https://planetscale.com/changelog/insights-only-mcp-server' },
  { name: 'Profound', url: 'https://mcp.tryprofound.com/mcp', docs: 'https://www.tryprofound.com/features/mcp' },
  { name: 'QuickBooks Pilot', url: 'https://mcp.quickbooks.intuit.com/mcp', docs: 'https://github.com/IntuitDeveloper/intuit-3p-ai-pilot' },
  { name: 'Read AI', url: 'https://api.read.ai/mcp', docs: 'https://support.read.ai/hc/en-us/articles/49381158409491-MCP-Server' },
  { name: 'Readwise', url: 'https://mcp2.readwise.io/mcp', docs: 'https://docs.readwise.io/tools/mcp' },
  { name: 'Runway', url: 'https://mcp.runwayml.com/mcp', docs: 'https://help.runwayml.com/hc/en-us/articles/51931843164691-Connecting-to-Runway-MCP' },
  { name: 'Ryze', url: 'https://connector.get-ryze.ai/mcp', docs: 'https://www.get-ryze.ai/developers' },
  { name: 'Shop', url: 'https://mcp.shop.com/', docs: 'https://shopify.dev/docs/agents/shop-mcp' },
  { name: 'Slides.com', url: 'https://mcp.slides.com/', docs: 'https://slides.com/docs/mcp' },
  { name: 'Sonos', url: 'https://mcp.ws.sonos.com/mcp', docs: 'https://tech-blog.sonos.com/posts/sonos-27mcp/' },
  { name: 'Squarespace', url: 'https://mcp.squarespace.com/mcp', docs: 'https://developers.squarespace.com/mcp/overview' },
  { name: 'Superhuman Docs', url: 'https://docs.superhuman.com/apis/mcp', docs: 'https://help.superhuman.com/hc/en-us/articles/46210076980365-Connect-to-the-Superhuman-Docs-MCP' },
  { name: 'Superhuman Mail', url: 'https://mcp.mail.superhuman.com/mcp', docs: 'https://help.superhuman.com/hc/en-us/articles/46005696690317-Superhuman-Mail-MCP-Server' },
  { name: 'TubeAlfred', url: 'https://mcp.tubealfred.com/', docs: 'https://mcp.tubealfred.com/mcp' },
  { name: 'UserTesting', url: 'https://ai.usertesting.com/mcp', docs: 'https://help.usertesting.com/hc/en-us/articles/38351574748573-Introducing-the-UserTesting-MCP-Open-beta' },
  { name: 'WordPress.com', url: 'https://public-api.wordpress.com/wpcom/v2/mcp/v1', docs: 'https://developer.wordpress.com/docs/mcp/' },
]

export const BOT_EVENT_CHANNELS = [
  { provider: 'github', name: 'GitHub', docs: 'https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks', events: [
    { id: 'pull_request', label: '拉取请求' }, { id: 'issues', label: '议题' },
  ] },
  { provider: 'slack', name: 'Slack', docs: 'https://docs.slack.dev/apis/events-api/using-http-request-urls/', events: [
    { id: 'app_mention', label: '提及应用' }, { id: 'message', label: '频道消息' },
  ] },
] as const

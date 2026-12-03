// Provider registry metadata: ordered display/settings/credential-field info
// for each provider type. Pure module: no GI imports, safe to load anywhere.
//
// credentialFields describe the JSON keys under each provider object in
// credentials.json. Fields with `options` are enum fields rendered as a
// dropdown; fields with `secret: true` are rendered masked.
//
// `abbreviationDefault` is the single source for panel-format.js
// ABBREVIATION_DEFAULTS; the gschema defaults for the matching
// <prefix>-abbreviation keys are kept in sync manually.
//
// Order must match service.js PROVIDER_DEFINITIONS.

export const PROVIDER_META = [
    {
        id: 'opencodeGo',
        settingsPrefix: 'opencode-go',
        defaultName: 'OpenCode Go',
        abbreviationDefault: 'OC',
        credentialFields: [
            {key: 'apiKey', label: 'Go API Key', secret: true},
        ],
    },
    {
        id: 'volcengineAgentPlan',
        settingsPrefix: 'volcengine-agent-plan',
        defaultName: 'Volcengine AgentPlan',
        abbreviationDefault: 'VE',
        credentialFields: [
            {key: 'accessKeyId', label: 'Access Key ID', secret: true},
            {key: 'secretAccessKey', label: 'Secret Access Key', secret: true},
        ],
    },
];

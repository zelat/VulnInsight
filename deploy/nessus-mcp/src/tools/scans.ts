/**
 * Scan-related tools for the Nessus MCP server
 */

import { z } from 'zod';
import {
  getScanTemplates,
  listPolicies,
  startScan,
  getScanStatus,
  getScanResults,
  listScans
} from '../nessus-api.js';
import {
  validateScanId,
  validateTarget,
  validateScanType,
  handleNessusApiError
} from '../utils/error-handling.js';

/**
 * Tool to list available scan templates
 */
export const listScanTemplatesToolSchema = {
  name: 'list_scan_templates',
  description: 'List available Nessus scan templates',
  inputSchema: {
    type: 'object',
    properties: {}
  },
  outputSchema: {
    type: 'object',
    properties: {
      templates: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            capabilities: { type: 'array', items: { type: 'string' } }
          },
          required: ['id', 'name']
        }
      }
    },
    required: ['templates']
  },
  annotations: {
    title: 'List Scan Templates',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  }
};

export const listScanTemplatesToolHandler = async () => {
  try {
    const templates = await getScanTemplates();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(templates, null, 2)
        }
      ],
      structuredContent: templates
    };
  } catch (error) {
    const mcpError = handleNessusApiError(error);
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${mcpError.message}`
        }
      ],
      isError: true
    };
  }
};

/**
 * Tool to list user-defined Nessus policies
 */
export const listPoliciesToolSchema = {
  name: 'list_policies',
  description: 'List user-defined Nessus scan policies (including custom compliance policies) with their id and name, for use with start_scan policy_id/policy_name',
  inputSchema: {
    type: 'object',
    properties: {}
  },
  outputSchema: {
    type: 'object',
    properties: {
      policies: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' }
          },
          required: ['id', 'name']
        }
      }
    },
    required: ['policies']
  },
  annotations: {
    title: 'List Policies',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  }
};

export const listPoliciesToolHandler = async () => {
  try {
    const policies = await listPolicies();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(policies, null, 2)
        }
      ],
      structuredContent: policies
    };
  } catch (error) {
    const mcpError = handleNessusApiError(error);
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${mcpError.message}`
        }
      ],
      isError: true
    };
  }
};

/**
 * Tool to start a new scan
 */
export const startScanToolSchema = {
  name: 'start_scan',
  description: 'Start a new vulnerability scan against a target. Either specify a built-in scan_type, or use policy_id/policy_name to run a user-defined Nessus policy (see list_policies). The Nessus scan name is always generated strictly as product_name + version.',
  inputSchema: {
    type: 'object',
    properties: {
      target: {
        type: 'string',
        description: 'Target IP address or hostname to scan'
      },
      scan_type: {
        type: 'string',
        description: 'Built-in type of scan to run (basic-network-scan, web-app-scan, compliance-scan). Required unless policy_id or policy_name is provided.'
      },
      policy_id: {
        type: ['string', 'number'],
        description: 'ID of a user-defined Nessus policy to run (from list_policies). Overrides scan_type.'
      },
      policy_name: {
        type: 'string',
        description: 'Name of a user-defined Nessus policy to run (from list_policies). Overrides scan_type.'
      },
      product_name: {
        type: 'string',
        description: 'Product name from the current project data (project.product). Used verbatim as the scan name prefix; no extra characters are added.'
      },
      version: {
        type: 'string',
        description: 'Version number from the current project version (currentVersion.number). Concatenated directly after product_name to form the scan name.'
      }
    },
    required: ['target', 'product_name', 'version']
  },
  outputSchema: {
    type: 'object',
    properties: {
      scan_id: { type: 'string' },
      status: { type: 'string' },
      scan_name: { type: 'string' },
      message: { type: 'string' }
    },
    required: ['scan_id', 'status', 'message']
  },
  annotations: {
    title: 'Start Scan',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  }
};

const requireScanNamingPart = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required and must be a non-empty string`);
  }
  return value.trim();
};

export const startScanToolHandler = async (args: Record<string, unknown>) => {
  try {
    // Validate arguments
    const target = validateTarget(args.target);
    const productName = requireScanNamingPart(args.product_name, 'product_name');
    const version = requireScanNamingPart(args.version, 'version');

    let policyId: string | number | undefined;
    if (args.policy_id !== undefined && args.policy_id !== null && args.policy_id !== '') {
      if (typeof args.policy_id !== 'string' && typeof args.policy_id !== 'number') {
        throw new Error('policy_id must be a string or number');
      }
      policyId = args.policy_id;
    }

    let policyName: string | undefined;
    if (args.policy_name !== undefined && args.policy_name !== null && args.policy_name !== '') {
      if (typeof args.policy_name !== 'string') {
        throw new Error('policy_name must be a string');
      }
      policyName = args.policy_name.trim();
      if (!policyName) policyName = undefined;
    }

    let scanType: string | undefined;
    if (policyId === undefined && !policyName) {
      scanType = validateScanType(args.scan_type);
    }

    // Start the scan
    const result = await startScan(
      target,
      scanType ?? '',
      { id: policyId, name: policyName },
      { productName, version },
    );

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(result, null, 2)
        }
      ],
      structuredContent: result
    };
  } catch (error) {
    const mcpError = handleNessusApiError(error);
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${mcpError.message}`
        }
      ],
      isError: true
    };
  }
};

/**
 * Tool to get scan status
 */
export const getScanStatusToolSchema = {
  name: 'get_scan_status',
  description: 'Check the status of a running scan',
  inputSchema: {
    type: 'object',
    properties: {
      scan_id: {
        type: 'string',
        description: 'ID of the scan to check'
      }
    },
    required: ['scan_id']
  },
  outputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      status: { type: 'string' },
      target: {},
      name: { type: 'string' },
      type: { type: 'string' },
      created: { type: 'string' },
      error: { type: 'string' }
    }
  },
  annotations: {
    title: 'Get Scan Status',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  }
};

export const getScanStatusToolHandler = async (args: Record<string, unknown>) => {
  try {
    // Validate arguments
    const scanId = validateScanId(args.scan_id);

    // Get scan status
    const status = await getScanStatus(scanId);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(status, null, 2)
        }
      ],
      structuredContent: status
    };
  } catch (error) {
    const mcpError = handleNessusApiError(error);
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${mcpError.message}`
        }
      ],
      isError: true
    };
  }
};

/**
 * Tool to get scan results
 */
export const getScanResultsToolSchema = {
  name: 'get_scan_results',
  description: 'Get the results of a completed scan',
  inputSchema: {
    type: 'object',
    properties: {
      include_evidence: { type: 'boolean', description: 'Include credential check, paths and fix data for a single host.' },
      scan_id: {
        type: 'string',
        description: 'ID of the scan to get results for'
      }
    },
    required: ['scan_id']
  },
  outputSchema: {
    type: 'object',
    properties: {
      simulated: { type: 'boolean' },
      complete: { type: 'boolean' },
      hosts: { type: 'array', items: { type: 'object' } },
      evidence_missing: { type: 'array', items: { type: 'integer' } },
      policy_id: {},
      error: { type: 'string' },
      scan_id: { type: 'string' },
      scan_type: { type: 'string' },
      target: {},
      start_time: { type: 'string' },
      end_time: { type: 'string' },
      status: { type: 'string' },
      summary: {
        type: 'object',
        properties: {
          total_hosts: { type: 'integer' },
          total_vulnerabilities: { type: 'integer' },
          critical: { type: 'integer' },
          high: { type: 'integer' },
          medium: { type: 'integer' },
          low: { type: 'integer' },
          info: { type: 'integer' }
        }
      },
      vulnerabilities: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            plugin_id: {},
            name: { type: 'string' },
            severity: { type: 'string' },
            cvss_score: {},
            count: {},
            plugin_output: { type: 'string' },
            plugin_family: { type: 'string' },
            description: { type: 'string' },
            affected_systems: { type: 'array', items: { type: 'string' } },
            remediation: { type: 'string' },
            references: { type: 'array', items: { type: 'string' } }
          }
        }
      }
    }
  },
  annotations: {
    title: 'Get Scan Results',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  }
};

export const getScanResultsToolHandler = async (args: Record<string, unknown>) => {
  try {
    // Validate arguments
    const scanId = validateScanId(args.scan_id);

    // Get scan results
    const results = await getScanResults(scanId, args.include_evidence === true);

    // Check if there was an error
    if ('error' in results) {
      return {
        content: [
          {
            type: 'text',
            text: `Error: ${results.error}`
          }
        ],
        isError: true,
        structuredContent: results
      };
    }

    // Format the results
    const formattedResults = formatScanResults(results);

    return {
      content: [
        {
          type: 'text',
          text: formattedResults
        }
      ],
      structuredContent: results
    };
  } catch (error) {
    const mcpError = handleNessusApiError(error);
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${mcpError.message}`
        }
      ],
      isError: true
    };
  }
};

/**
 * Tool to list all scans
 */
export const listScansToolSchema = {
  name: 'list_scans',
  description: 'List all scans and their status',
  inputSchema: {
    type: 'object',
    properties: {}
  },
  outputSchema: {
    type: 'object',
    properties: {
      scans: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            target: { type: 'string' },
            type: { type: 'string' },
            status: { type: 'string' },
            created: { type: 'string' }
          },
          required: ['id', 'status']
        }
      }
    },
    required: ['scans']
  },
  annotations: {
    title: 'List Scans',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  }
};

export const listScansToolHandler = async () => {
  try {
    // Get all scans
    const scans = await listScans();

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(scans, null, 2)
        }
      ],
      structuredContent: scans
    };
  } catch (error) {
    const mcpError = handleNessusApiError(error);
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${mcpError.message}`
        }
      ],
      isError: true
    };
  }
};

/**
 * Format scan results for better readability
 * @param results Scan results to format
 */
const formatScanResults = (results: any): string => {
  if (!results || !results.vulnerabilities) {
    return JSON.stringify(results, null, 2);
  }

  // Create a summary section
  const summary = results.summary || {};
  let formattedResults = `# Scan Results for ${results.target || 'Unknown Target'}\n\n`;
  formattedResults += `Scan ID: ${results.scan_id || 'Unknown'}\n`;
  formattedResults += `Scan Type: ${results.scan_type || 'Unknown'}\n`;
  formattedResults += `Start Time: ${results.start_time || 'Unknown'}\n`;
  formattedResults += `End Time: ${results.end_time || 'Unknown'}\n`;
  formattedResults += `Status: ${results.status || 'Unknown'}\n\n`;

  // Add vulnerability summary
  formattedResults += `## Vulnerability Summary\n\n`;
  formattedResults += `Total Vulnerabilities: ${summary.total_vulnerabilities || 0}\n`;
  formattedResults += `Critical: ${summary.critical || 0}\n`;
  formattedResults += `High: ${summary.high || 0}\n`;
  formattedResults += `Medium: ${summary.medium || 0}\n`;
  formattedResults += `Low: ${summary.low || 0}\n`;
  formattedResults += `Info: ${summary.info || 0}\n\n`;

  // Add detailed vulnerability information
  formattedResults += `## Vulnerabilities\n\n`;

  // Sort vulnerabilities by severity
  const sortOrder = { 'critical': 0, 'high': 1, 'medium': 2, 'low': 3, 'info': 4 };
  const sortedVulns = [...results.vulnerabilities].sort((a, b) => {
    return (sortOrder[a.severity as keyof typeof sortOrder] || 999) -
           (sortOrder[b.severity as keyof typeof sortOrder] || 999);
  });

  // Format each vulnerability
  sortedVulns.forEach((vuln, index) => {
    formattedResults += `### ${index + 1}. ${vuln.name} (${vuln.id})\n\n`;
    formattedResults += `Severity: ${(vuln.severity || 'unknown').toString().toUpperCase()}\n`;
    formattedResults += `CVSS Score: ${vuln.cvss_score ?? 'N/A'}\n\n`;
    if (vuln.description) {
      formattedResults += `${vuln.description}\n\n`;
    }

    if (vuln.affected_systems && vuln.affected_systems.length > 0) {
      formattedResults += `Affected Systems:\n`;
      vuln.affected_systems.forEach((system: string) => {
        formattedResults += `- ${system}\n`;
      });
      formattedResults += '\n';
    }

    if (vuln.remediation) {
      formattedResults += `Remediation: ${vuln.remediation}\n\n`;
    }

    if (vuln.references && vuln.references.length > 0) {
      formattedResults += `References:\n`;
      vuln.references.forEach((ref: string) => {
        formattedResults += `- ${ref}\n`;
      });
      formattedResults += '\n';
    }
  });

  return formattedResults;
};

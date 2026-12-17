/**
 * MCP tools for inspecting, modifying, and validating local Nessus policy files.
 */

import { inspectPolicyFiles, modifyPolicyFiles, validatePolicyFiles } from '../policy-files.js';

const policyPathInputProperties = {
  policy_paths: {
    type: 'array',
    items: { type: 'string' },
    description: 'One or more Nessus policy files (.nessus/.xml/.policy) or directories. Directories are scanned recursively. When omitted, NESSUS_POLICY_DIR (default /app/policies in Docker) is used.'
  },
  policy_dir: {
    type: 'string',
    description: 'Directory containing Nessus policy files. Overrides NESSUS_POLICY_DIR when policy_paths is omitted.'
  }
};

const stringArray = (value: unknown, fieldName: string): string[] | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`${fieldName} must be an array of strings`);
  }
  return value as string[];
};

const optionalString = (value: unknown, fieldName: string): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error(`${fieldName} must be a string`);
  return value;
};

const optionalBoolean = (value: unknown, fieldName: string): boolean | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new Error(`${fieldName} must be a boolean`);
  return value;
};

const asTextResult = (result: unknown) => ({
  content: [
    {
      type: 'text',
      text: JSON.stringify(result, null, 2)
    }
  ],
  structuredContent: result
});

export const inspectNessusPolicyToolSchema = {
  name: 'inspect_nessus_policy',
  description: 'Locate local Nessus policy files and read their configuration structure, including SSH credential nodes (PluginsPreferences / ServerPreferences) and vulnerability publication date filter settings. Never returns plaintext passwords.',
  inputSchema: {
    type: 'object',
    properties: {
      ...policyPathInputProperties
    }
  },
  outputSchema: {
    type: 'object'
  },
  annotations: {
    title: 'Inspect Nessus Policy Files',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  }
};

export const inspectNessusPolicyToolHandler = async (args: Record<string, unknown>) => {
  try {
    const policyPaths = stringArray(args.policy_paths, 'policy_paths');
    const policyDir = optionalString(args.policy_dir, 'policy_dir');
    const result = await inspectPolicyFiles(policyPaths, policyDir);
    return asTextResult(result);
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${error instanceof Error ? error.message : String(error)}`
        }
      ],
      isError: true
    };
  }
};

export const modifyNessusPolicyToolSchema = {
  name: 'modify_nessus_policy',
  description: 'Modify SSH username/password and vulnerability publication date range in one or more local Nessus policy (.nessus) files. Supports batch updates, creates timestamped backups of original files, validates the modified XML, and returns a detailed change report. When ssh_password is set, stores it in official Nessus cleartext policy format (Policy passwordsType="Clear Text"). Date ranges are written as official Dynamic Plugins filters on vuln_publication_date.',
  inputSchema: {
    type: 'object',
    properties: {
      ...policyPathInputProperties,
      ssh_username: {
        type: 'string',
        description: 'New SSH username to write into the policy SSH settings node.'
      },
      ssh_password: {
        type: 'string',
        description: 'New SSH password to write into the policy SSH settings node. Password values are masked in reports.'
      },
      vuln_publication_date_start: {
        type: 'string',
        description: 'Start of vulnerability publication date range (inclusive), format YYYY-MM-DD.'
      },
      vuln_publication_date_end: {
        type: 'string',
        description: 'End of vulnerability publication date range (inclusive), format YYYY-MM-DD. Must be provided together with vuln_publication_date_start.'
      },
      backup: {
        type: 'boolean',
        description: 'Create a timestamped backup next to each modified policy before writing (default true).'
      },
      dry_run: {
        type: 'boolean',
        description: 'Validate and report planned changes without writing files or creating backups (default false).'
      }
    }
  },
  outputSchema: {
    type: 'object'
  },
  annotations: {
    title: 'Modify Nessus Policy Files',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false
  }
};

export const modifyNessusPolicyToolHandler = async (args: Record<string, unknown>) => {
  try {
    const policyPaths = stringArray(args.policy_paths, 'policy_paths');
    const policyDir = optionalString(args.policy_dir, 'policy_dir');
    const sshUsername = optionalString(args.ssh_username, 'ssh_username');
    const sshPassword = optionalString(args.ssh_password, 'ssh_password');
    const start = optionalString(
      args.vuln_publication_date_start ?? args.vuln_pub_date_start ?? args.start_date,
      'vuln_publication_date_start'
    );
    const end = optionalString(
      args.vuln_publication_date_end ?? args.vuln_pub_date_end ?? args.end_date,
      'vuln_publication_date_end'
    );
    const backup = optionalBoolean(args.backup, 'backup');
    const dryRun = optionalBoolean(args.dry_run, 'dry_run');

    const result = await modifyPolicyFiles({
      policy_paths: policyPaths,
      policy_dir: policyDir,
      ssh_username: sshUsername,
      ssh_password: sshPassword,
      vuln_publication_date_start: start,
      vuln_publication_date_end: end,
      backup,
      dry_run: dryRun
    });
    return asTextResult(result);
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${error instanceof Error ? error.message : String(error)}`
        }
      ],
      isError: true
    };
  }
};

export const validateNessusPolicyToolSchema = {
  name: 'validate_nessus_policy',
  description: 'Validate local Nessus policy files: XML well-formedness, NessusClientData_v2/Policy schema, SSH credential structure, vulnerability publication date filter range, and consistency with optional expected values.',
  inputSchema: {
    type: 'object',
    properties: {
      ...policyPathInputProperties,
      ssh_username: {
        type: 'string',
        description: 'Expected SSH username to verify.'
      },
      ssh_password: {
        type: 'string',
        description: 'Expected SSH password presence to verify (value is never echoed).'
      },
      vuln_publication_date_start: {
        type: 'string',
        description: 'Expected vulnerability publication range start (YYYY-MM-DD).'
      },
      vuln_publication_date_end: {
        type: 'string',
        description: 'Expected vulnerability publication range end (YYYY-MM-DD).'
      }
    }
  },
  outputSchema: {
    type: 'object'
  },
  annotations: {
    title: 'Validate Nessus Policy Files',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  }
};

export const validateNessusPolicyToolHandler = async (args: Record<string, unknown>) => {
  try {
    const policyPaths = stringArray(args.policy_paths, 'policy_paths');
    const policyDir = optionalString(args.policy_dir, 'policy_dir');
    const sshUsername = optionalString(args.ssh_username, 'ssh_username');
    const sshPassword = optionalString(args.ssh_password, 'ssh_password');
    const start = optionalString(
      args.vuln_publication_date_start ?? args.vuln_pub_date_start ?? args.start_date,
      'vuln_publication_date_start'
    );
    const end = optionalString(
      args.vuln_publication_date_end ?? args.vuln_pub_date_end ?? args.end_date,
      'vuln_publication_date_end'
    );

    const result = await validatePolicyFiles(policyPaths, policyDir, {
      ssh_username: sshUsername,
      ssh_password: sshPassword,
      vuln_publication_date_start: start,
      vuln_publication_date_end: end
    });
    return asTextResult(result);
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${error instanceof Error ? error.message : String(error)}`
        }
      ],
      isError: true
    };
  }
};

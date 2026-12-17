import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ChangeRecord,
  PolicyInspection,
  ValidationResult,
  inspectPolicyDocument,
  mutatePolicyDocument,
  normalizeDate,
  parsePolicyXml,
  serializePolicyXml,
  validatePolicyXml
} from './policy-xml.js';

export interface PolicyPathError {
  path: string;
  error: string;
}

export interface PolicyUpdateOptions {
  policy_paths?: string[];
  policy_dir?: string;
  ssh_username?: string;
  ssh_password?: string;
  vuln_publication_date_start?: string;
  vuln_publication_date_end?: string;
  backup?: boolean;
  dry_run?: boolean;
}

export interface PolicyInspectFileReport {
  path: string;
  policy_name: string | null;
  policy_count: number | null;
  valid: boolean;
  errors: string[];
  inspection: PolicyInspection | null;
}

export interface PolicyInspectReport {
  operation: 'inspect_nessus_policy';
  timestamp: string;
  summary: {
    total: number;
    succeeded: number;
    failed: number;
  };
  files: PolicyInspectFileReport[];
  path_errors: PolicyPathError[];
}

export interface PolicyValidateFileReport {
  path: string;
  policy_name: string | null;
  policy_count: number | null;
  valid: boolean;
  validation: ValidationResult;
  error: string | null;
}

export interface PolicyValidateReport {
  operation: 'validate_nessus_policy';
  timestamp: string;
  summary: {
    total: number;
    valid: number;
    invalid: number;
  };
  files: PolicyValidateFileReport[];
  path_errors: PolicyPathError[];
}

export interface PolicyFileChangeReport {
  path: string;
  policy_name: string | null;
  policy_count: number | null;
  status: 'modified' | 'unchanged' | 'dry_run' | 'failed';
  backup_path: string | null;
  backup_enabled: boolean;
  rolled_back: boolean;
  changed_items: ChangeRecord[];
  date_filter_format: string | null;
  validation: ValidationResult | null;
  error: string | null;
}

export interface PolicyBatchReport {
  operation: 'modify_nessus_policy';
  timestamp: string;
  status: 'success' | 'partial_failure' | 'failed';
  requested_changes: {
    ssh_username: string | null;
    ssh_password: string | null;
    vuln_publication_date_start: string | null;
    vuln_publication_date_end: string | null;
    backup: boolean;
    dry_run: boolean;
  };
  summary: {
    total: number;
    modified: number;
    unchanged: number;
    dry_run: number;
    failed: number;
    backups_created: number;
  };
  files: PolicyFileChangeReport[];
  path_errors: PolicyPathError[];
}

const POLICY_EXTENSIONS = new Set(['.nessus', '.xml', '.policy']);

const isPolicyFilename = (name: string): boolean => POLICY_EXTENSIONS.has(path.extname(name).toLowerCase());

const walkDirectory = async (dir: string, out: string[]): Promise<void> => {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkDirectory(fullPath, out);
    } else if (entry.isFile() && isPolicyFilename(entry.name)) {
      out.push(path.resolve(fullPath));
    }
  }
};

export const expandPolicyPaths = async (
  inputPaths: string[] | undefined,
  policyDir: string | undefined
): Promise<{ files: string[]; errors: PolicyPathError[] }> => {
  const errors: PolicyPathError[] = [];
  const files = new Set<string>();
  let requested = (inputPaths ?? []).map((entry) => String(entry).trim()).filter(Boolean);
  if (!requested.length) {
    const fallbackDir = policyDir?.trim() || process.env.NESSUS_POLICY_DIR?.trim() || '';
    if (!fallbackDir) {
      throw new Error('No policy_paths provided and NESSUS_POLICY_DIR/policy_dir is not configured');
    }
    requested = [fallbackDir];
  }

  for (const rawPath of requested) {
    const resolved = path.resolve(rawPath);
    try {
      const stat = await fs.stat(resolved);
      if (stat.isDirectory()) {
        const found: string[] = [];
        await walkDirectory(resolved, found);
        if (!found.length) {
          errors.push({ path: resolved, error: 'No .nessus, .policy, or .xml policy files found in directory' });
        }
        for (const file of found) files.add(file);
      } else if (stat.isFile()) {
        files.add(resolved);
      } else {
        errors.push({ path: resolved, error: 'Path is neither a regular file nor a directory' });
      }
    } catch (error) {
      errors.push({
        path: resolved,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  return {
    files: Array.from(files).sort(),
    errors
  };
};

const readPolicyFile = async (filePath: string): Promise<{ content: string; stat: Awaited<ReturnType<typeof fs.stat>> }> => {
  const [content, stat] = await Promise.all([
    fs.readFile(filePath, 'utf8'),
    fs.stat(filePath)
  ]);
  return { content, stat };
};

export const inspectPolicyFiles = async (inputPaths?: string[], policyDir?: string): Promise<PolicyInspectReport> => {
  const { files, errors: pathErrors } = await expandPolicyPaths(inputPaths, policyDir);
  const reports: PolicyInspectFileReport[] = [];

  for (const filePath of files) {
    try {
      const { content } = await readPolicyFile(filePath);
      const parsed = parsePolicyXml(content);
      if (!parsed.doc) {
        reports.push({
          path: filePath,
          policy_name: null,
          policy_count: null,
          valid: false,
          errors: parsed.errors,
          inspection: null
        });
        continue;
      }
      const inspection = inspectPolicyDocument(parsed.doc);
      reports.push({
        path: filePath,
        policy_name: inspection.policyName,
        policy_count: inspection.policyCount,
        valid: true,
        errors: [],
        inspection
      });
    } catch (error) {
      reports.push({
        path: filePath,
        policy_name: null,
        policy_count: null,
        valid: false,
        errors: [error instanceof Error ? error.message : String(error)],
        inspection: null
      });
    }
  }

  const failed = reports.filter((report) => !report.valid).length + pathErrors.length;
  return {
    operation: 'inspect_nessus_policy',
    timestamp: new Date().toISOString(),
    summary: {
      total: reports.length + pathErrors.length,
      succeeded: reports.length - reports.filter((report) => !report.valid).length,
      failed
    },
    files: reports,
    path_errors: pathErrors
  };
};

export const validatePolicyFiles = async (
  inputPaths: string[] | undefined,
  policyDir: string | undefined,
  expectations: {
    ssh_username?: string;
    ssh_password?: string;
    vuln_publication_date_start?: string;
    vuln_publication_date_end?: string;
  } = {}
): Promise<PolicyValidateReport> => {
  const { files, errors: pathErrors } = await expandPolicyPaths(inputPaths, policyDir);
  const expectedStart = expectations.vuln_publication_date_start
    ? normalizeDate(expectations.vuln_publication_date_start, 'vuln_publication_date_start')
    : undefined;
  const expectedEnd = expectations.vuln_publication_date_end
    ? normalizeDate(expectations.vuln_publication_date_end, 'vuln_publication_date_end')
    : undefined;
  const reports: PolicyValidateFileReport[] = [];

  for (const filePath of files) {
    try {
      const { content } = await readPolicyFile(filePath);
      const parsed = parsePolicyXml(content);
      let policyName: string | null = null;
      let policyCount: number | null = null;
      if (parsed.doc) {
        try {
          const inspection = inspectPolicyDocument(parsed.doc);
          policyName = inspection.policyName;
          policyCount = inspection.policyCount;
        } catch {
          policyName = null;
        }
      }
      const validation = validatePolicyXml(content, {
        ssh_username: expectations.ssh_username,
        ssh_password: expectations.ssh_password,
        vuln_publication_date_start: expectedStart,
        vuln_publication_date_end: expectedEnd,
        requireSsh: expectations.ssh_username !== undefined || expectations.ssh_password !== undefined,
        requireDateFilter: Boolean(expectedStart && expectedEnd)
      });
      reports.push({
        path: filePath,
        policy_name: policyName,
        policy_count: policyCount,
        valid: validation.valid,
        validation,
        error: null
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      reports.push({
        path: filePath,
        policy_name: null,
        policy_count: null,
        valid: false,
        validation: {
          valid: false,
          checks: [],
          errors: [message],
          warnings: []
        },
        error: message
      });
    }
  }

  const invalid = reports.filter((report) => !report.valid).length + pathErrors.length;
  return {
    operation: 'validate_nessus_policy',
    timestamp: new Date().toISOString(),
    summary: {
      total: reports.length + pathErrors.length,
      valid: reports.length - reports.filter((report) => !report.valid).length,
      invalid
    },
    files: reports,
    path_errors: pathErrors
  };
};

const backupPathFor = async (filePath: string, timestamp: string): Promise<string> => {
  let candidate = `${filePath}.${timestamp}.bak`;
  let counter = 1;
  while (true) {
    try {
      await fs.access(candidate);
      candidate = `${filePath}.${timestamp}.${counter}.bak`;
      counter += 1;
    } catch {
      return candidate;
    }
  }
};

const hasRequestedMutation = (options: PolicyUpdateOptions): boolean =>
  [options.ssh_username, options.ssh_password, options.vuln_publication_date_start, options.vuln_publication_date_end]
    .some((value) => value !== undefined && value !== '');

export const modifyPolicyFiles = async (options: PolicyUpdateOptions): Promise<PolicyBatchReport> => {
  if (typeof options.ssh_username === 'string' && !options.ssh_username.trim()) {
    throw new Error('ssh_username must not be empty when provided');
  }
  if (typeof options.ssh_password === 'string' && !options.ssh_password) {
    throw new Error('ssh_password must not be empty when provided');
  }
  if (!hasRequestedMutation(options)) {
    throw new Error('At least one of ssh_username, ssh_password, vuln_publication_date_start, vuln_publication_date_end must be provided');
  }
  const hasStart = typeof options.vuln_publication_date_start === 'string' && options.vuln_publication_date_start !== '';
  const hasEnd = typeof options.vuln_publication_date_end === 'string' && options.vuln_publication_date_end !== '';
  if (hasStart !== hasEnd) {
    throw new Error('vuln_publication_date_start and vuln_publication_date_end must be provided together');
  }
  const start = hasStart ? normalizeDate(options.vuln_publication_date_start, 'vuln_publication_date_start') : undefined;
  const end = hasEnd ? normalizeDate(options.vuln_publication_date_end, 'vuln_publication_date_end') : undefined;
  if (start && end && start > end) {
    throw new Error(`vuln_publication_date_start (${start}) must not be later than vuln_publication_date_end (${end})`);
  }

  const backupEnabled = options.backup !== false;
  const dryRun = options.dry_run === true;
  const timestamp = new Date();
  const backupTimestamp = timestamp.toISOString().replace(/[-:.]/g, '');
  const { files, errors: pathErrors } = await expandPolicyPaths(options.policy_paths, options.policy_dir);
  const reports: PolicyFileChangeReport[] = [];
  const expectedRanges = {
    ssh_username: options.ssh_username?.trim(),
    ssh_password: options.ssh_password,
    vuln_publication_date_start: start,
    vuln_publication_date_end: end
  };

  for (const filePath of files) {
    let backupPath: string | null = null;
    let tmpPath: string | null = null;
    const report: PolicyFileChangeReport = {
      path: filePath,
      policy_name: null,
      policy_count: null,
      status: 'failed',
      backup_path: null,
      backup_enabled: backupEnabled,
      rolled_back: false,
      changed_items: [],
      date_filter_format: null,
      validation: null,
      error: null
    };

    try {
      const { content: originalContent, stat } = await readPolicyFile(filePath);
      const parsed = parsePolicyXml(originalContent);
      if (!parsed.doc) {
        report.error = `Invalid XML: ${parsed.errors.join('; ')}`;
        report.validation = validatePolicyXml(originalContent);
        reports.push(report);
        continue;
      }
      const originalInspection = inspectPolicyDocument(parsed.doc);
      report.policy_name = originalInspection.policyName;
      report.policy_count = originalInspection.policyCount;

      const mutation = mutatePolicyDocument(parsed.doc, {
        ssh_username: expectedRanges.ssh_username,
        ssh_password: expectedRanges.ssh_password,
        vuln_publication_date_start: expectedRanges.vuln_publication_date_start,
        vuln_publication_date_end: expectedRanges.vuln_publication_date_end
      });
      report.changed_items = mutation.changes;
      report.date_filter_format = mutation.dateFormatUsed;

      const validationExpectations = {
        ssh_username: expectedRanges.ssh_username,
        ssh_password: expectedRanges.ssh_password,
        vuln_publication_date_start: expectedRanges.vuln_publication_date_start,
        vuln_publication_date_end: expectedRanges.vuln_publication_date_end,
        requireSsh: expectedRanges.ssh_username !== undefined || expectedRanges.ssh_password !== undefined,
        requireDateFilter: Boolean(expectedRanges.vuln_publication_date_start && expectedRanges.vuln_publication_date_end)
      };

      const addIntegrityResult = (validation: ValidationResult): ValidationResult => {
        validation.checks.push({
          name: 'other_configuration_preserved',
          passed: mutation.otherConfigPreserved,
          detail: mutation.otherConfigPreserved
            ? 'All non-target policy settings, plugin selections, and families are unchanged'
            : 'Non-target policy configuration changed unexpectedly'
        });
        if (!mutation.otherConfigPreserved) {
          validation.errors.push('Non-target policy configuration changed unexpectedly');
        }
        validation.valid = validation.errors.length === 0;
        return validation;
      };

      if (!mutation.changes.length) {
        report.status = 'unchanged';
        report.validation = addIntegrityResult(validatePolicyXml(originalContent, validationExpectations));
        reports.push(report);
        continue;
      }

      const modifiedContent = serializePolicyXml(parsed.doc, originalContent);
      const modifiedValidation = addIntegrityResult(validatePolicyXml(modifiedContent, validationExpectations));
      report.validation = modifiedValidation;

      if (!modifiedValidation.valid) {
        report.error = `Validation failed: ${modifiedValidation.errors.join('; ')}`;
        reports.push(report);
        continue;
      }

      if (dryRun) {
        report.status = 'dry_run';
        reports.push(report);
        continue;
      }

      if (backupEnabled) {
        backupPath = await backupPathFor(filePath, backupTimestamp);
        await fs.copyFile(filePath, backupPath);
        report.backup_path = backupPath;
      }

      tmpPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}`);
      await fs.writeFile(tmpPath, modifiedContent, { encoding: 'utf8', mode: Number(stat.mode) });
      const persistedContent = await fs.readFile(tmpPath, 'utf8');
      const persistedValidation = addIntegrityResult(validatePolicyXml(persistedContent, validationExpectations));
      if (!persistedValidation.valid) {
        await fs.unlink(tmpPath).catch(() => undefined);
        tmpPath = null;
        report.error = `Persisted file validation failed: ${persistedValidation.errors.join('; ')}`;
        report.validation = persistedValidation;
        reports.push(report);
        continue;
      }
      await fs.rename(tmpPath, filePath);
      tmpPath = null;

      const finalContent = await fs.readFile(filePath, 'utf8');
      const finalValidation = addIntegrityResult(validatePolicyXml(finalContent, validationExpectations));
      report.validation = finalValidation;
      if (!finalValidation.valid) {
        if (backupPath) {
          await fs.copyFile(backupPath, filePath);
          report.rolled_back = true;
        }
        report.error = `Final validation failed: ${finalValidation.errors.join('; ')}`;
        reports.push(report);
        continue;
      }
      report.status = 'modified';
      reports.push(report);
    } catch (error) {
      if (tmpPath) await fs.unlink(tmpPath).catch(() => undefined);
      report.error = error instanceof Error ? error.message : String(error);
      reports.push(report);
    }
  }

  const modified = reports.filter((report) => report.status === 'modified').length;
  const unchanged = reports.filter((report) => report.status === 'unchanged').length;
  const dryRunCount = reports.filter((report) => report.status === 'dry_run').length;
  const failed = reports.filter((report) => report.status === 'failed').length + pathErrors.length;
  const backupsCreated = reports.filter((report) => report.backup_path !== null).length;
  const status: PolicyBatchReport['status'] =
    failed === 0 ? 'success' : (modified + unchanged + dryRunCount === 0 ? 'failed' : 'partial_failure');

  return {
    operation: 'modify_nessus_policy',
    timestamp: timestamp.toISOString(),
    status,
    requested_changes: {
      ssh_username: expectedRanges.ssh_username ?? null,
      ssh_password: expectedRanges.ssh_password !== undefined ? '*** (masked)' : null,
      vuln_publication_date_start: start ?? null,
      vuln_publication_date_end: end ?? null,
      backup: backupEnabled,
      dry_run: dryRun
    },
    summary: {
      total: reports.length + pathErrors.length,
      modified,
      unchanged,
      dry_run: dryRunCount,
      failed,
      backups_created: backupsCreated
    },
    files: reports,
    path_errors: pathErrors
  };
};

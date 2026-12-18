/**
 * XML helpers for inspecting and updating Tenable Nessus policy files (.nessus).
 *
 * Policy files follow the official NessusClientData_v2 format:
 * - SSH credentials live under Policy/Preferences/PluginsPreferences/item,
 *   identified by fullName / preferenceName ("SSH settings[entry]:SSH user name :"
 *   and "SSH settings[password]:SSH password (unsafe!) :"). Plaintext passwords
 *   require the Policy attribute passwordsType="Clear Text".
 * - Vulnerability publication date filtering is stored as Dynamic Plugins
 *   filters using the official plugin attribute `vuln_publication_date`.
 */

import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import type { Document, Element } from '@xmldom/xmldom';

export const DATE_FILTER_ATTRIBUTE = 'vuln_publication_date';
const SSH_USER_FULLNAME = 'SSH settings[entry]:SSH user name :';
const SSH_PASS_FULLNAME = 'SSH settings[password]:SSH password (unsafe!) :';

export interface ChangeRecord {
  item: string;
  path: string;
  before: string | null;
  after: string;
}

export interface SshInspection {
  found: boolean;
  format: 'PluginsPreferences' | 'ServerPreferences' | 'none';
  username: { found: boolean; value: string | null; path: string | null };
  password: { found: boolean; present: boolean; masked: string | null; path: string | null; preferenceType: string | null };
  passwordsType: string | null;
}

export interface DateFilterRule {
  attribute: string;
  operator: string;
  value: string;
}

export interface DateFilterInspection {
  found: boolean;
  format: 'dynamic_plugins' | 'preference_json' | 'start_end_elements' | 'preferences' | 'none';
  path: string | null;
  match: string | null;
  start: string | null;
  end: string | null;
  filters: DateFilterRule[];
}

export interface PolicyInspection {
  policyName: string;
  policyCount: number;
  root: string;
  structure: {
    serverPreferences: number;
    pluginsPreferences: number;
    familySelections: number;
    individualPlugins: number;
    policyAttributes: Record<string, string>;
  };
  ssh: SshInspection;
  vulnerabilityPublicationDate: DateFilterInspection;
}

interface DateFilterRefs {
  format: DateFilterInspection['format'];
  container?: Element;
  preferenceItem?: Element;
  jsonPreference?: Element;
  startNode?: Element;
  endNode?: Element;
  startPreference?: Element;
  endPreference?: Element;
  startChild?: Element;
  endChild?: Element;
  filterElements: Element[];
  filterTagName?: string;
  attributeTag?: string;
  operatorTag?: string;
  valueTag?: string;
  matchNode?: Element;
}

const ELEMENT_NODE = 1;

export const localName = (el: Element): string => {
  const name = String(el.localName || el.tagName || el.nodeName || '').trim();
  const idx = name.indexOf(':');
  return idx >= 0 ? name.slice(idx + 1) : name;
};

export const childElements = (parent: Element): Element[] => {
  const out: Element[] = [];
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === ELEMENT_NODE) out.push(node as Element);
  }
  return out;
};

const isElement = (node: unknown): node is Element =>
  Boolean(node && typeof node === 'object' && (node as Element).nodeType === ELEMENT_NODE);

export const findChild = (parent: Element, name: string): Element | null => {
  const target = name.toLowerCase();
  return childElements(parent).find((child) => localName(child).toLowerCase() === target) ?? null;
};

export const textOf = (node: Element | null | undefined): string =>
  node ? String(node.textContent ?? '').trim() : '';

const descendants = (root: Element, out: Element[] = []): Element[] => {
  for (const child of childElements(root)) {
    out.push(child);
    descendants(child, out);
  }
  return out;
};

export const setElementText = (doc: Document, el: Element, value: string): void => {
  while (el.firstChild) el.removeChild(el.firstChild);
  el.appendChild(doc.createTextNode(value));
};

const appendTextChild = (doc: Document, parent: Element, name: string, value: string): Element => {
  const el = doc.createElement(name);
  setElementText(doc, el, value);
  parent.appendChild(el);
  return el;
};

const elementPath = (el: Element): string => {
  const parts: string[] = [];
  let current: Element | null = el;
  while (current && isElement(current)) {
    const name = localName(current);
    const parentNode: unknown = current.parentNode;
    const parent: Element | null = isElement(parentNode) ? (parentNode as Element) : null;
    let label = name;
    if (parent) {
      const same = childElements(parent).filter((child) => localName(child) === name);
      if (same.length > 1) label += `[${same.indexOf(current) + 1}]`;
    }
    parts.unshift(label);
    current = parent;
  }
  return parts.join('/');
};

const maskSecret = (value: string): string => (value ? '*'.repeat(Math.min(value.length, 12)) : '');

export const parsePolicyXml = (content: string): { doc: Document | null; errors: string[] } => {
  const errors: string[] = [];
  let doc: Document | null = null;
  try {
    const parser = new DOMParser({
      onError: (level: 'warning' | 'error' | 'fatalError', message: string) => {
        if (level !== 'warning') errors.push(`${level}: ${message}`);
      }
    });
    doc = parser.parseFromString(content, 'application/xml') as Document;
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  if (doc && !doc.documentElement) {
    errors.push('Missing XML document element');
  }
  return { doc: errors.length ? null : doc, errors };
};

export const serializePolicyXml = (doc: Document, originalContent: string): string => {
  const serialized = new XMLSerializer().serializeToString(doc);
  if (originalContent.endsWith('\n') && !serialized.endsWith('\n')) {
    return `${serialized}\n`;
  }
  return serialized;
};

export const findPolicies = (doc: Document): Element[] => {
  const root = doc.documentElement;
  if (!root) return [];
  const result: Element[] = [];
  if (localName(root).toLowerCase() === 'policy') result.push(root);
  for (const el of descendants(root)) {
    if (localName(el).toLowerCase() === 'policy') result.push(el);
  }
  return result;
};

const policyNameOf = (policy: Element): string => {
  const named = textOf(findChild(policy, 'policyName') || findChild(policy, 'name'));
  return named || policy.getAttribute('name') || '(unnamed policy)';
};

// ---------------------------------------------------------------------------
// SSH credential detection
// ---------------------------------------------------------------------------

interface SshNodeRefs {
  format: SshInspection['format'];
  usernameItem?: Element | null;
  passwordItem?: Element | null;
  usernameNode?: Element | null;
  passwordNode?: Element | null;
  usernameValueNode?: Element | null;
  passwordValueNode?: Element | null;
}

const matchesSshUsername = (fullName: string, preferenceName: string, pluginName: string): boolean => {
  const haystack = `${pluginName} ${fullName} ${preferenceName}`;
  if (/passphrase|private\s*key|public\s*key/i.test(haystack)) return false;
  return /ssh\s*user\s*name|ssh\s*username|^ssh\s*user$/i.test(fullName) ||
    /ssh\s*user\s*name|ssh\s*username/i.test(preferenceName) ||
    /^ssh[._ ]?(user|username|user[._ ]?name)$/i.test(preferenceName);
};

const matchesSshPassword = (fullName: string, preferenceName: string, pluginName: string): boolean => {
  const haystack = `${pluginName} ${fullName} ${preferenceName}`;
  if (/passphrase|private\s*key|public\s*key|known_hosts/i.test(haystack)) return false;
  return /ssh\s*password/i.test(fullName) || /^ssh\s*password/i.test(preferenceName) ||
    /^ssh[._ ]?password$/i.test(preferenceName);
};

const collectSshRefs = (policy: Element): SshNodeRefs => {
  const refs: SshNodeRefs = { format: 'none' };
  const prefs = findChild(policy, 'Preferences');
  if (!prefs) return refs;
  const pluginsPrefs = findChild(prefs, 'PluginsPreferences');
  if (pluginsPrefs) {
    for (const item of childElements(pluginsPrefs)) {
      if (localName(item).toLowerCase() !== 'item') continue;
      const fullName = textOf(findChild(item, 'fullName'));
      const preferenceName = textOf(findChild(item, 'preferenceName'));
      const pluginName = textOf(findChild(item, 'pluginName'));
      if (!fullName && !preferenceName) continue;
      if (!refs.usernameItem && matchesSshUsername(fullName, preferenceName, pluginName)) {
        refs.usernameItem = item;
        refs.usernameValueNode = findChild(item, 'selectedValue');
      }
      if (!refs.passwordItem && matchesSshPassword(fullName, preferenceName, pluginName)) {
        refs.passwordItem = item;
        refs.passwordValueNode = findChild(item, 'selectedValue');
      }
    }
  }
  if (refs.usernameItem || refs.passwordItem) {
    refs.format = 'PluginsPreferences';
    return refs;
  }
  const serverPrefs = findChild(prefs, 'ServerPreferences');
  if (serverPrefs) {
    for (const preference of childElements(serverPrefs)) {
      if (localName(preference).toLowerCase() !== 'preference') continue;
      const name = textOf(findChild(preference, 'name'));
      const lowerName = name.toLowerCase();
      if (!refs.usernameItem && /^ssh[._ ]?(user|username|user[._ ]?name)$/i.test(lowerName)) {
        refs.usernameItem = preference;
        refs.usernameValueNode = findChild(preference, 'value');
      }
      if (!refs.passwordItem && /^ssh[._ ]?password$/i.test(lowerName)) {
        refs.passwordItem = preference;
        refs.passwordValueNode = findChild(preference, 'value');
      }
    }
  }
  if (refs.usernameItem || refs.passwordItem) refs.format = 'ServerPreferences';
  return refs;
};

const inspectSsh = (policy: Element): SshInspection => {
  const refs = collectSshRefs(policy);
  const passwordsType = policy.getAttribute('passwordsType') || policy.getAttribute('passwordsTypes') || null;
  const usernameValue = refs.usernameValueNode ? textOf(refs.usernameValueNode) : null;
  const passwordValue = refs.passwordValueNode ? textOf(refs.passwordValueNode) : null;
  return {
    found: refs.format !== 'none',
    format: refs.format,
    username: {
      found: Boolean(refs.usernameItem),
      value: usernameValue,
      path: refs.usernameItem ? elementPath(refs.usernameItem) : null
    },
    password: {
      found: Boolean(refs.passwordItem),
      present: Boolean(passwordValue),
      masked: passwordValue === null ? null : (passwordValue ? maskSecret(passwordValue) : ''),
      path: refs.passwordItem ? elementPath(refs.passwordItem) : null,
      preferenceType: refs.passwordItem
        ? (textOf(findChild(refs.passwordItem, 'preferenceType')) || (refs.format === 'ServerPreferences' ? 'password' : null))
        : null
    },
    passwordsType
  };
};

// ---------------------------------------------------------------------------
// Vulnerability publication date filter detection
// ---------------------------------------------------------------------------

const dateAttributeMatches = (value: string): boolean => {
  const lowerValue = value.toLowerCase();
  return lowerValue === DATE_FILTER_ATTRIBUTE ||
    lowerValue === 'vulnerability_publication_date' ||
    /(^|[^a-z])vuln(erability)?[._ ]?pub(lication)?[._ ]?date([^a-z]|$)/i.test(value);
};

const isStartKey = (value: string): boolean => /(start|begin|from|after|min|earliest|gte?)/i.test(value);
const isEndKey = (value: string): boolean => /(end|finish|to|before|max|latest|lte?)/i.test(value);

const extractFilter = (el: Element): DateFilterRule => {
  const attrFromChild = findChild(el, 'Attribute') || findChild(el, 'attribute') ||
    findChild(el, 'Field') || findChild(el, 'field') || findChild(el, 'PluginAttribute');
  const opFromChild = findChild(el, 'Operator') || findChild(el, 'operator') ||
    findChild(el, 'FilterArgument') || findChild(el, 'Comparison') || findChild(el, 'op');
  const valFromChild = findChild(el, 'Value') || findChild(el, 'value') ||
    findChild(el, 'FilterValue') || findChild(el, 'argument');
  const attribute = attrFromChild ? textOf(attrFromChild) : (el.getAttribute('attribute') || el.getAttribute('field') || el.getAttribute('name') || '');
  const operator = opFromChild ? textOf(opFromChild) : (el.getAttribute('operator') || el.getAttribute('comparison') || el.getAttribute('op') || '');
  const value = valFromChild ? textOf(valFromChild) : (el.getAttribute('value') || '');
  return { attribute, operator, value };
};

const isFilterElement = (el: Element): boolean => {
  const name = localName(el).toLowerCase();
  if (['filter', 'dynamicfilter', 'pluginfilter', 'rule'].includes(name)) return true;
  if (name === 'item') return Boolean(findChild(el, 'Attribute') || findChild(el, 'attribute') || findChild(el, 'Value') || findChild(el, 'value'));
  return Boolean(findChild(el, 'Attribute') || findChild(el, 'attribute')) && Boolean(findChild(el, 'Value') || findChild(el, 'value'));
};

const findDynamicContainer = (policy: Element): Element | null => {
  const candidates = descendants(policy).filter((el) => {
    const name = localName(el).toLowerCase();
    return ['dynamicplugins', 'dynamicpluginfilters', 'pluginfilters', 'dynamicfilters'].includes(name);
  });
  if (candidates.length) return candidates[0];
  const prefs = findChild(policy, 'Preferences');
  if (!prefs) return null;
  const serverPrefs = findChild(prefs, 'ServerPreferences');
  if (serverPrefs) {
    for (const pref of childElements(serverPrefs)) {
      if (localName(pref).toLowerCase() !== 'preference') continue;
      const name = textOf(findChild(pref, 'name')).toLowerCase();
      const value = textOf(findChild(pref, 'value'));
      if (/dynamic.*filter|plugin.*filter|dynamicplugin/.test(name) && /^[[{]/.test(value.trim())) {
        return pref;
      }
    }
  }
  return null;
};

const parseJsonFilters = (raw: string): { ok: boolean; data?: any } => {
  try {
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
};

const inspectDateFilter = (policy: Element): { info: DateFilterInspection; refs: DateFilterRefs } => {
  const refs: DateFilterRefs = { format: 'none', filterElements: [] };
  const container = findDynamicContainer(policy);
  if (container) {
    const containerName = localName(container).toLowerCase();
    const isPreference = containerName === 'preference' || containerName === 'item';
    if (isPreference) {
      const valueEl = findChild(container, 'value') || findChild(container, 'selectedValue');
      const parsed = parseJsonFilters(textOf(valueEl));
      if (parsed.ok && parsed.data) {
        const data = parsed.data;
        const list: any[] = Array.isArray(data) ? data : Array.isArray(data.filters) ? data.filters : [];
        const filters: DateFilterRule[] = list.map((entry) => ({
          attribute: String(entry.attribute ?? entry.field ?? entry.name ?? entry.key ?? ''),
          operator: String(entry.operator ?? entry.comparison ?? entry.op ?? entry.argument ?? ''),
          value: String(entry.value ?? entry.argumentValue ?? '')
        }));
        let start: string | null = null;
        let end: string | null = null;
        for (const rule of filters) {
          if (!dateAttributeMatches(rule.attribute)) continue;
          if (isStartKey(rule.operator) || /greater|after|>=|>/.test(rule.operator.toLowerCase())) start = rule.value;
          if (isEndKey(rule.operator) || /less|before|<=|</.test(rule.operator.toLowerCase())) end = rule.value;
        }
        refs.format = 'preference_json';
        refs.jsonPreference = container;
        const info: DateFilterInspection = {
          found: true,
          format: 'preference_json',
          path: elementPath(container),
          match: Array.isArray(data) ? 'all' : (data.match ?? data.matchType ?? null),
          start,
          end,
          filters
        };
        return { info, refs };
      }
    }
    const officialRuleEls = childElements(container).filter((c) => {
      const name = localName(c).toLowerCase();
      return ['filters', 'filterrule', 'rule'].includes(name) &&
        Boolean(findChild(c, 'filter')) && Boolean(findChild(c, 'quality')) && Boolean(findChild(c, 'value'));
    });
    const filtersEls = childElements(container).filter(isFilterElement);
    const filters: DateFilterRule[] = officialRuleEls.length
      ? officialRuleEls.map((el) => ({
          attribute: textOf(findChild(el, 'filter')),
          operator: textOf(findChild(el, 'quality')),
          value: textOf(findChild(el, 'value'))
        }))
      : filtersEls.map(extractFilter);
    let start: string | null = null;
    let end: string | null = null;
    for (const rule of filters) {
      if (!dateAttributeMatches(rule.attribute)) continue;
      const op = rule.operator.toLowerCase();
      if (isStartKey(op) || op.includes('greater') || op.includes('after') || op.includes('>')) start = rule.value;
      if (isEndKey(op) || op.includes('less') || op.includes('before') || op.includes('<')) end = rule.value;
    }
    const matchNode = findChild(container, 'Match') || findChild(container, 'match') || findChild(container, 'MatchType') ||
      findChild(container, 'joinOperator') || findChild(container, 'JoinOperator');
    if (!start && !end) {
      const directStart = childElements(container).find((c) => /^(start|begin|from|after|min)/i.test(localName(c)));
      const directEnd = childElements(container).find((c) => /^(end|finish|to|before|max)/i.test(localName(c)));
      if (directStart || directEnd) {
        refs.startChild = directStart ?? undefined;
        refs.endChild = directEnd ?? undefined;
        refs.format = 'start_end_elements';
        const info: DateFilterInspection = {
          found: true,
          format: 'start_end_elements',
          path: elementPath(container),
          match: matchNode ? textOf(matchNode) : null,
          start: directStart ? textOf(directStart) : null,
          end: directEnd ? textOf(directEnd) : null,
          filters
        };
        return { info, refs };
      }
    }
    refs.format = 'dynamic_plugins';
    refs.container = container;
    refs.filterElements = filtersEls;
    refs.matchNode = matchNode ?? undefined;
    const firstFilter = filtersEls[0];
    if (firstFilter) {
      refs.filterTagName = localName(firstFilter);
      const attrChild = findChild(firstFilter, 'Attribute') || findChild(firstFilter, 'attribute') || findChild(firstFilter, 'Field') || findChild(firstFilter, 'field');
      const opChild = findChild(firstFilter, 'Operator') || findChild(firstFilter, 'operator') || findChild(firstFilter, 'FilterArgument') || findChild(firstFilter, 'Comparison');
      const valChild = findChild(firstFilter, 'Value') || findChild(firstFilter, 'value') || findChild(firstFilter, 'FilterValue');
      if (attrChild) refs.attributeTag = localName(attrChild);
      if (opChild) refs.operatorTag = localName(opChild);
      if (valChild) refs.valueTag = localName(valChild);
    }
    const info: DateFilterInspection = {
      found: Boolean(filters.length),
      format: 'dynamic_plugins',
      path: elementPath(container),
      match: matchNode ? textOf(matchNode) : null,
      start,
      end,
      filters
    };
    return { info, refs };
  }

  // Explicit date container or preference pair (e.g. VulnerabilityPublicationDate/StartDate/EndDate)
  const all = descendants(policy);
  for (const el of all) {
    const elName = localName(el);
    if (!/pub/i.test(elName) || !/date/i.test(elName) || !/vuln/i.test(elName)) continue;
    const children = childElements(el);
    const startChild = children.find((c) => isStartKey(localName(c)) || /(start|begin|from|after|min)/i.test(textOf(findChild(c, 'name'))));
    const endChild = children.find((c) => isEndKey(localName(c)) || /(end|finish|to|before|max)/i.test(textOf(findChild(c, 'name'))));
    if (startChild || endChild) {
      refs.format = 'start_end_elements';
      refs.startChild = startChild ?? undefined;
      refs.endChild = endChild ?? undefined;
      return {
        info: {
          found: true,
          format: 'start_end_elements',
          path: elementPath(el),
          match: null,
          start: startChild ? textOf(startChild) : null,
          end: endChild ? textOf(endChild) : null,
          filters: []
        },
        refs
      };
    }
  }

  for (const pref of all) {
    if (!['preference', 'item'].includes(localName(pref).toLowerCase())) continue;
    const name = `${textOf(findChild(pref, 'name'))} ${textOf(findChild(pref, 'preferenceName'))} ${textOf(findChild(pref, 'fullName'))}`;
    if (!/pub/i.test(name) || !/date/i.test(name) || !/vuln/i.test(name)) continue;
    const startNode = findChild(pref, 'value') || findChild(pref, 'selectedValue');
    if (!startNode) continue;
    if (isStartKey(name)) {
      refs.format = 'preferences';
      refs.startPreference = pref;
      refs.startChild = startNode;
    } else if (isEndKey(name)) {
      refs.format = 'preferences';
      refs.endPreference = pref;
      refs.endChild = startNode;
    }
    if (refs.startPreference && refs.endPreference) break;
  }
  if (refs.format === 'preferences') {
    return {
      info: {
        found: true,
        format: 'preferences',
        path: refs.startPreference ? elementPath(refs.startPreference) : (refs.endPreference ? elementPath(refs.endPreference) : null),
        match: null,
        start: refs.startChild ? textOf(refs.startChild) : null,
        end: refs.endChild ? textOf(refs.endChild) : null,
        filters: []
      },
      refs
    };
  }

  return {
    info: { found: false, format: 'none', path: null, match: null, start: null, end: null, filters: [] },
    refs
  };
};

// ---------------------------------------------------------------------------
// Public inspection
// ---------------------------------------------------------------------------

export const inspectPolicyDocument = (doc: Document): PolicyInspection => {
  const policies = findPolicies(doc);
  const first = policies[0] ?? doc.documentElement;
  if (!first) {
    throw new Error('XML document has no Policy element');
  }
  const prefs = findChild(first, 'Preferences');
  const pluginsPrefs = prefs ? findChild(prefs, 'PluginsPreferences') : null;
  const serverPrefs = prefs ? findChild(prefs, 'ServerPreferences') : null;
  const familySelection = findChild(first, 'FamilySelection');
  const individual = findChild(first, 'IndividualPluginSelection');
  const attributes: Record<string, string> = {};
  if (first.attributes) {
    for (let i = 0; i < first.attributes.length; i += 1) {
      const attr = first.attributes.item(i);
      if (attr) attributes[attr.name] = attr.value;
    }
  }
  return {
    policyName: policyNameOf(first),
    policyCount: policies.length,
    root: localName(doc.documentElement as Element),
    structure: {
      serverPreferences: serverPrefs ? childElements(serverPrefs).filter((c) => localName(c).toLowerCase() === 'preference').length : 0,
      pluginsPreferences: pluginsPrefs ? childElements(pluginsPrefs).filter((c) => localName(c).toLowerCase() === 'item').length : 0,
      familySelections: familySelection ? childElements(familySelection).length : 0,
      individualPlugins: individual ? childElements(individual).length : 0,
      policyAttributes: attributes
    },
    ssh: inspectSsh(first),
    vulnerabilityPublicationDate: inspectDateFilter(first).info
  };
};

// ---------------------------------------------------------------------------
// Date parsing helpers
// ---------------------------------------------------------------------------

export const normalizeDate = (value: unknown, fieldName: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${fieldName} must be a non-empty date string (YYYY-MM-DD)`);
  }
  const raw = value.trim();
  const match = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(raw);
  if (!match) {
    throw new Error(`${fieldName} must use YYYY-MM-DD or YYYY/MM/DD format, got "${raw}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`${fieldName} is not a valid calendar date: "${raw}"`);
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
};

// ---------------------------------------------------------------------------
// Policy mutation
// ---------------------------------------------------------------------------

interface MutationOptions {
  ssh_username?: string;
  ssh_password?: string;
  vuln_publication_date_start?: string;
  vuln_publication_date_end?: string;
}

interface MutationOutcome {
  changes: ChangeRecord[];
  targetNodes: Set<Element>;
  ignoredAttrs: Set<string>;
  passwordsTypeChanged: boolean;
  dateFormatUsed: string | null;
  otherConfigPreserved: boolean;
}

const ensureChild = (doc: Document, parent: Element, name: string): Element => {
  const existing = findChild(parent, name);
  if (existing) return existing;
  const child = doc.createElement(name);
  parent.appendChild(child);
  return child;
};

const updateSshItem = (
  doc: Document,
  policy: Element,
  refs: SshNodeRefs,
  kind: 'username' | 'password',
  value: string,
  changes: ChangeRecord[],
  targetNodes: Set<Element>
): void => {
  const isUsername = kind === 'username';
  let item = isUsername ? refs.usernameItem : refs.passwordItem;
  let existingValueNode = isUsername ? refs.usernameValueNode : refs.passwordValueNode;
  if (!item) {
    const hadPrefs = Boolean(findChild(policy, 'Preferences'));
    const prefs = ensureChild(doc, policy, 'Preferences');
    const existingPluginsPrefs = findChild(prefs, 'PluginsPreferences');
    const pluginsPrefs = ensureChild(doc, prefs, 'PluginsPreferences');
    if (!hadPrefs) targetNodes.add(prefs);
    if (!existingPluginsPrefs) targetNodes.add(pluginsPrefs);
    item = doc.createElement('item');
    appendTextChild(doc, item, 'pluginName', 'SSH settings');
    appendTextChild(doc, item, 'pluginId', '-1');
    appendTextChild(doc, item, 'fullName', isUsername ? SSH_USER_FULLNAME : SSH_PASS_FULLNAME);
    appendTextChild(doc, item, 'preferenceName', isUsername ? 'SSH user name :' : 'SSH password (unsafe!) :');
    appendTextChild(doc, item, 'preferenceType', isUsername ? 'entry' : 'password');
    appendTextChild(doc, item, 'preferenceValues', '');
    const initialValue = appendTextChild(doc, item, 'selectedValue', '');
    pluginsPrefs.appendChild(item);
    targetNodes.add(item);
    existingValueNode = initialValue;
    if (isUsername) refs.usernameItem = item; else refs.passwordItem = item;
  }
  const valueTag = localName(item).toLowerCase() === 'preference' ? 'value' : 'selectedValue';
  const valueNode = existingValueNode || findChild(item, valueTag) || ensureChild(doc, item, valueTag);
  const beforeValue = textOf(valueNode);
  targetNodes.add(item);
  targetNodes.add(valueNode);
  if (isUsername) {
    if (beforeValue === value) return;
    setElementText(doc, valueNode, value);
    changes.push({
      item: 'ssh_username',
      path: `${elementPath(valueNode)} (${textOf(findChild(item, 'fullName')) || 'SSH user name'})`,
      before: beforeValue,
      after: value
    });
  } else {
    if (beforeValue === value) return;
    setElementText(doc, valueNode, value);
    changes.push({
      item: 'ssh_password',
      path: `${elementPath(valueNode)} (${textOf(findChild(item, 'fullName')) || 'SSH password'})`,
      before: beforeValue ? maskSecret(beforeValue) : '',
      after: maskSecret(value)
    });
  }
};

const makeFilterElement = (
  doc: Document,
  tagName: string,
  attributeTag: string,
  operatorTag: string,
  valueTag: string,
  operator: string,
  value: string
): Element => {
  const filter = doc.createElement(tagName);
  appendTextChild(doc, filter, attributeTag, DATE_FILTER_ATTRIBUTE);
  appendTextChild(doc, filter, operatorTag, operator);
  appendTextChild(doc, filter, valueTag, value);
  return filter;
};

const updateDateFilter = (
  doc: Document,
  policy: Element,
  start: string,
  end: string,
  changes: ChangeRecord[],
  targetNodes: Set<Element>
): string => {
  const { info, refs } = inspectDateFilter(policy);

  if (refs.format === 'preference_json' && refs.jsonPreference) {
    const valueEl = findChild(refs.jsonPreference, 'value') || findChild(refs.jsonPreference, 'selectedValue');
    if (valueEl) {
      const parsed = parseJsonFilters(textOf(valueEl));
      if (parsed.ok && parsed.data) {
        const data = parsed.data;
        const isArray = Array.isArray(data);
        const obj = isArray ? {} : data;
        const list: any[] = isArray ? data : (Array.isArray(data.filters) ? data.filters : []);
        const kept = list.filter((entry) => !dateAttributeMatches(String(entry.attribute ?? entry.field ?? entry.name ?? '')));
        const attributeKey = list.find((e) => e.attribute) ? 'attribute' : list.find((e) => e.field) ? 'field' : 'attribute';
        const operatorKey = list.find((e) => e.operator) ? 'operator' : list.find((e) => e.comparison) ? 'comparison' : 'operator';
        const valueKey = list.find((e) => e.value !== undefined) ? 'value' : 'value';
        const newFilters = [
          { [attributeKey]: DATE_FILTER_ATTRIBUTE, [operatorKey]: 'greater than', [valueKey]: start },
          { [attributeKey]: DATE_FILTER_ATTRIBUTE, [operatorKey]: 'less than', [valueKey]: end }
        ];
        const output = isArray
          ? [...kept, ...newFilters]
          : { ...obj, match: 'all', filters: [...kept, ...newFilters] };
        const before = textOf(valueEl);
        const after = JSON.stringify(output);
        setElementText(doc, valueEl, after);
        targetNodes.add(refs.jsonPreference);
        targetNodes.add(valueEl);
        changes.push({
          item: 'vuln_publication_date',
          path: elementPath(valueEl),
          before,
          after
        });
        return 'preference_json';
      }
    }
  }

  if (refs.format === 'start_end_elements') {
    const startEl = refs.startChild;
    const endEl = refs.endChild;
    if (startEl) {
      const before = textOf(startEl);
      setElementText(doc, startEl, start);
      targetNodes.add(startEl);
      if (before !== start) {
        changes.push({ item: 'vuln_publication_date.start', path: elementPath(startEl), before, after: start });
      }
    }
    if (endEl) {
      const before = textOf(endEl);
      setElementText(doc, endEl, end);
      targetNodes.add(endEl);
      if (before !== end) {
        changes.push({ item: 'vuln_publication_date.end', path: elementPath(endEl), before, after: end });
      }
    }
    if (startEl || endEl) return 'start_end_elements';
  }

  if (refs.format === 'preferences') {
    if (refs.startChild) {
      const before = textOf(refs.startChild);
      setElementText(doc, refs.startChild, start);
      targetNodes.add(refs.startPreference as Element);
      targetNodes.add(refs.startChild);
      if (before !== start) {
        changes.push({ item: 'vuln_publication_date.start', path: elementPath(refs.startChild), before, after: start });
      }
    } else if (refs.endChild) {
      // No start preference exists; nothing else to do for start here.
    }
    if (refs.endChild) {
      const before = textOf(refs.endChild);
      setElementText(doc, refs.endChild, end);
      targetNodes.add(refs.endPreference as Element);
      targetNodes.add(refs.endChild);
      if (before !== end) {
        changes.push({ item: 'vuln_publication_date.end', path: elementPath(refs.endChild), before, after: end });
      }
    }
    return 'preferences';
  }

  if (refs.format === 'dynamic_plugins' && refs.container) {
    const container = refs.container;
    const matchNode = refs.matchNode || ensureChild(doc, container, 'Match');
    const beforeMatch = textOf(matchNode);
    if (beforeMatch.toLowerCase() !== 'all') {
      setElementText(doc, matchNode, 'all');
      changes.push({ item: 'vuln_publication_date.match', path: elementPath(matchNode), before: beforeMatch, after: 'all' });
    }
    targetNodes.add(matchNode);
    const oldVulnFilters = refs.filterElements.filter((el) => {
      const rule = extractFilter(el);
      return dateAttributeMatches(rule.attribute);
    });
    const oldStart = oldVulnFilters.map(extractFilter).find((r) => isStartKey(r.operator) || /greater|after|>=|>/.test(r.operator.toLowerCase()))?.value ?? null;
    const oldEnd = oldVulnFilters.map(extractFilter).find((r) => isEndKey(r.operator) || /less|before|<=|</.test(r.operator.toLowerCase()))?.value ?? null;
    const filterTag = refs.filterTagName || 'Filter';
    const attributeTag = refs.attributeTag || 'Attribute';
    const operatorTag = refs.operatorTag || 'Operator';
    const valueTag = refs.valueTag || 'Value';

    const firstReusable = oldVulnFilters[0];
    const secondReusable = oldVulnFilters[1];
    for (const extra of oldVulnFilters.slice(2)) {
      container.removeChild(extra);
      targetNodes.add(extra);
    }
    const buildOrReuse = (reusable: Element | undefined, operator: string, value: string): Element => {
      if (reusable) {
        let attrEl = findChild(reusable, attributeTag) || childElements(reusable)[0];
        let opEl = findChild(reusable, operatorTag) || childElements(reusable)[1];
        let valEl = findChild(reusable, valueTag) || childElements(reusable)[2];
        if (!attrEl || !opEl || !valEl) {
          const fresh = makeFilterElement(doc, localName(reusable), attributeTag, operatorTag, valueTag, operator, value);
          container.replaceChild(fresh, reusable);
          targetNodes.add(fresh);
          return fresh;
        }
        setElementText(doc, attrEl, DATE_FILTER_ATTRIBUTE);
        setElementText(doc, opEl, operator);
        setElementText(doc, valEl, value);
        targetNodes.add(reusable);
        return reusable;
      }
      const fresh = makeFilterElement(doc, filterTag, attributeTag, operatorTag, valueTag, operator, value);
      container.appendChild(fresh);
      targetNodes.add(fresh);
      return fresh;
    };
    const startEl = buildOrReuse(firstReusable, 'greater than', start);
    const endEl = buildOrReuse(secondReusable, 'less than', end);
    targetNodes.add(startEl);
    targetNodes.add(endEl);

    if (!oldVulnFilters.length) {
      changes.push({
        item: 'vuln_publication_date',
        path: elementPath(container),
        before: null,
        after: `vuln_publication_date greater than ${start}; less than ${end} (match=all)`
      });
    } else {
      if (oldStart !== start) {
        changes.push({
          item: 'vuln_publication_date.start',
          path: elementPath(startEl),
          before: oldStart,
          after: start
        });
      }
      if (oldEnd !== end) {
        changes.push({
          item: 'vuln_publication_date.end',
          path: elementPath(endEl),
          before: oldEnd,
          after: end
        });
      }
    }
    return 'dynamic_plugins';
  }

  // No existing date filter configuration: add an official Dynamic Plugins block.
  const container = doc.createElement('DynamicPlugins');
  appendTextChild(doc, container, 'Match', 'all');
  const startFilter = makeFilterElement(doc, 'Filter', 'Attribute', 'Operator', 'Value', 'greater than', start);
  const endFilter = makeFilterElement(doc, 'Filter', 'Attribute', 'Operator', 'Value', 'less than', end);
  container.appendChild(startFilter);
  container.appendChild(endFilter);
  policy.appendChild(container);
  targetNodes.add(container);
  targetNodes.add(startFilter);
  targetNodes.add(endFilter);
  changes.push({
    item: 'vuln_publication_date',
    path: elementPath(container),
    before: null,
    after: `vuln_publication_date greater than ${start}; less than ${end} (match=all)`
  });
  return 'dynamic_plugins';
};

export const mutatePolicyDocument = (
  doc: Document,
  options: MutationOptions
): MutationOutcome => {
  const policies = findPolicies(doc);
  if (!policies.length) throw new Error('XML document does not contain a Policy element');
  const changes: ChangeRecord[] = [];
  const targetNodes = new Set<Element>();
  const ignoredAttrs = new Set<string>();
  let passwordsTypeChanged = false;
  let dateFormatUsed: string | null = null;

  const hasUsername = typeof options.ssh_username === 'string';
  const hasPassword = typeof options.ssh_password === 'string';
  const hasDates = typeof options.vuln_publication_date_start === 'string' || typeof options.vuln_publication_date_end === 'string';
  if (hasPassword) {
    ignoredAttrs.add('passwordsType');
    ignoredAttrs.add('passwordsTypes');
  }
  const beforeSnapshots: string[] = [];
  for (const policy of policies) {
    const initialTargets = new Set<Element>();
    if (hasUsername || hasPassword) {
      const sshRefsBefore = collectSshRefs(policy);
      if (hasUsername && sshRefsBefore.usernameItem) initialTargets.add(sshRefsBefore.usernameItem);
      if (hasPassword && sshRefsBefore.passwordItem) initialTargets.add(sshRefsBefore.passwordItem);
    }
    if (hasDates) {
      const dateRefsBefore = inspectDateFilter(policy).refs;
      if (dateRefsBefore.jsonPreference) initialTargets.add(dateRefsBefore.jsonPreference);
      if (dateRefsBefore.startPreference) initialTargets.add(dateRefsBefore.startPreference);
      if (dateRefsBefore.endPreference) initialTargets.add(dateRefsBefore.endPreference);
      if (dateRefsBefore.startChild) initialTargets.add(dateRefsBefore.startChild);
      if (dateRefsBefore.endChild) initialTargets.add(dateRefsBefore.endChild);
      if (dateRefsBefore.matchNode) initialTargets.add(dateRefsBefore.matchNode);
      for (const filterEl of dateRefsBefore.filterElements) {
        if (dateAttributeMatches(extractFilter(filterEl).attribute)) initialTargets.add(filterEl);
      }
    }
    beforeSnapshots.push(snapshotUnrelatedConfig(policy, initialTargets, ignoredAttrs));
  }
  const start = options.vuln_publication_date_start ? normalizeDate(options.vuln_publication_date_start, 'vuln_publication_date_start') : null;
  const end = options.vuln_publication_date_end ? normalizeDate(options.vuln_publication_date_end, 'vuln_publication_date_end') : null;
  if (hasDates) {
    if (!start || !end) {
      throw new Error('Both vuln_publication_date_start and vuln_publication_date_end are required to set the date range');
    }
    if (start > end) {
      throw new Error(`vuln_publication_date_start (${start}) must not be later than vuln_publication_date_end (${end})`);
    }
  }

  for (const policy of policies) {
    const sshRefs = collectSshRefs(policy);
    if (hasUsername) {
      updateSshItem(doc, policy, sshRefs, 'username', options.ssh_username as string, changes, targetNodes);
    }
    if (hasPassword) {
      updateSshItem(doc, policy, sshRefs, 'password', options.ssh_password as string, changes, targetNodes);
      const existingAttrName = policy.getAttribute('passwordsType') !== '' || policy.hasAttribute('passwordsType')
        ? 'passwordsType'
        : (policy.hasAttribute('passwordsTypes') ? 'passwordsTypes' : 'passwordsType');
      const before = policy.getAttribute(existingAttrName) || null;
      if (before !== 'Clear Text') {
        policy.setAttribute(existingAttrName, 'Clear Text');
        ignoredAttrs.add(existingAttrName);
        passwordsTypeChanged = true;
        changes.push({
          item: 'passwordsType',
          path: `${elementPath(policy)}/@${existingAttrName}`,
          before,
          after: 'Clear Text'
        });
      }
    }
    if (start && end) {
      dateFormatUsed = updateDateFilter(doc, policy, start, end, changes, targetNodes);
    }
  }

  const afterSnapshots = policies.map((policy) => snapshotUnrelatedConfig(policy, targetNodes, ignoredAttrs));
  const otherConfigPreserved = beforeSnapshots.length === afterSnapshots.length &&
    beforeSnapshots.every((snapshot, index) => snapshot === afterSnapshots[index]);

  return { changes, targetNodes, ignoredAttrs, passwordsTypeChanged, dateFormatUsed, otherConfigPreserved };
};

// ---------------------------------------------------------------------------
// Integrity snapshot & validation
// ---------------------------------------------------------------------------

export const snapshotUnrelatedConfig = (
  policy: Element,
  targetNodes: Set<Element>,
  ignoredAttrs: Set<string>
): string => {
  const lines: string[] = [];
  const walk = (el: Element): void => {
    if (targetNodes.has(el)) return;
    const attrs: string[] = [];
    if (el.attributes) {
      for (let i = 0; i < el.attributes.length; i += 1) {
        const attr = el.attributes.item(i);
        if (!attr) continue;
        if (localName(el).toLowerCase() === 'policy' && ignoredAttrs.has(attr.name)) continue;
        attrs.push(`${attr.name}=${attr.value}`);
      }
    }
    attrs.sort();
    const children = childElements(el);
    const text = children.length ? '' : textOf(el);
    lines.push(`<${localName(el)} ${attrs.join(' ')}>${text}`);
    for (const child of children) walk(child);
    lines.push(`</${localName(el)}>`);
  };
  walk(policy);
  return lines.join('\n');
};

export interface ValidationCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ValidationResult {
  valid: boolean;
  checks: ValidationCheck[];
  errors: string[];
  warnings: string[];
}

export interface ValidationExpectations {
  ssh_username?: string;
  ssh_password?: string;
  vuln_publication_date_start?: string;
  vuln_publication_date_end?: string;
  requireSsh?: boolean;
  requireDateFilter?: boolean;
}

export const validatePolicyXml = (content: string, expectations: ValidationExpectations = {}): ValidationResult => {
  const checks: ValidationCheck[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  const parsed = parsePolicyXml(content);
  checks.push({
    name: 'xml_well_formed',
    passed: Boolean(parsed.doc) && parsed.errors.length === 0,
    detail: parsed.errors.length ? parsed.errors.join('; ') : 'XML parsed successfully'
  });
  if (!parsed.doc) {
    return { valid: false, checks, errors: parsed.errors, warnings };
  }
  const doc = parsed.doc;
  const root = doc.documentElement as Element;
  const rootName = localName(root);
  const rootOk = rootName === 'NessusClientData_v2' || rootName === 'NessusClientData' || rootName.toLowerCase() === 'policy';
  checks.push({
    name: 'nessus_root_element',
    passed: rootOk,
    detail: rootOk ? `Root element is ${rootName}` : `Unexpected root element: ${rootName}`
  });
  if (!rootOk) errors.push(`Unexpected root element: ${rootName}`);

  const policies = findPolicies(doc);
  checks.push({
    name: 'policy_element',
    passed: policies.length > 0,
    detail: policies.length ? `Found ${policies.length} Policy element(s)` : 'No Policy element found'
  });
  if (!policies.length) errors.push('No Policy element found');

  for (const policy of policies) {
    const name = policyNameOf(policy);
    const ssh = inspectSsh(policy);
    const date = inspectDateFilter(policy).info;

    if (expectations.ssh_username !== undefined) {
      const passed = ssh.username.found && ssh.username.value === expectations.ssh_username;
      checks.push({
        name: 'ssh_username',
        passed,
        detail: passed
          ? `SSH username for "${name}" is "${expectations.ssh_username}"`
          : `SSH username for "${name}" was not written as expected (found: ${ssh.username.value ?? 'missing'})`
      });
      if (!passed) errors.push(`SSH username check failed for policy "${name}"`);
    } else if (ssh.username.found) {
      checks.push({
        name: 'ssh_username_structure',
        passed: Boolean(ssh.username.path),
        detail: `SSH username present at ${ssh.username.path}`
      });
    }

    if (expectations.ssh_password !== undefined) {
      const passwordRefs = collectSshRefs(policy);
      const actualPassword = passwordRefs.passwordValueNode ? textOf(passwordRefs.passwordValueNode) : null;
      const passwordMatches = actualPassword === expectations.ssh_password;
      const passed = ssh.password.found && ssh.password.present && passwordMatches;
      checks.push({
        name: 'ssh_password',
        passed,
        detail: passed
          ? `SSH password for "${name}" matches expected value (masked)`
          : ssh.password.found && ssh.password.present
            ? `SSH password for "${name}" does not match expected value (masked)`
            : `SSH password for "${name}" is missing`
      });
      if (!passed) errors.push(`SSH password check failed for policy "${name}"`);
      const type = ssh.password.preferenceType;
      const typeOk = type === null || type.toLowerCase() === 'password';
      checks.push({
        name: 'ssh_password_preference_type',
        passed: typeOk,
        detail: typeOk ? `Password preference type is ${type ?? 'password'}` : `Expected preferenceType=password, got ${type}`
      });
      if (!typeOk) errors.push(`SSH password preferenceType must be "password" for policy "${name}"`);
      const clearText = ssh.passwordsType === 'Clear Text';
      checks.push({
        name: 'passwords_type_clear_text',
        passed: clearText,
        detail: clearText
          ? 'Policy passwordsType="Clear Text" allows Nessus to read the password'
          : `Policy passwordsType is ${ssh.passwordsType ?? 'unset'}; plaintext password may not load in Nessus`
      });
      if (!clearText) {
        errors.push(`Policy "${name}" does not set passwordsType="Clear Text" for plaintext password`);
      }
    }

    const expectedStart = expectations.vuln_publication_date_start;
    const expectedEnd = expectations.vuln_publication_date_end;
    if (expectedStart !== undefined || expectedEnd !== undefined) {
      const startOk = expectedStart === undefined || date.start === expectedStart;
      const endOk = expectedEnd === undefined || date.end === expectedEnd;
      const foundOk = date.found && Boolean(date.start) && Boolean(date.end);
      const passed = foundOk && startOk && endOk;
      checks.push({
        name: 'vuln_publication_date_range',
        passed,
        detail: passed
          ? `Vulnerability publication date range for "${name}" is ${date.start} to ${date.end} at ${date.path}`
          : `Date range mismatch for "${name}" (found: ${date.start ?? 'missing'} to ${date.end ?? 'missing'}, format: ${date.format})`
      });
      if (!passed) errors.push(`Vulnerability publication date range check failed for policy "${name}"`);
      if (date.start && date.end) {
        try {
          const normalizedStart = normalizeDate(date.start, 'stored start date');
          const normalizedEnd = normalizeDate(date.end, 'stored end date');
          const orderOk = normalizedStart <= normalizedEnd;
          checks.push({
            name: 'vuln_publication_date_order',
            passed: orderOk,
            detail: orderOk ? `Start date ${normalizedStart} <= end date ${normalizedEnd}` : `Start date ${normalizedStart} is later than end date ${normalizedEnd}`
          });
          if (!orderOk) errors.push(`Invalid date range order for policy "${name}"`);
        } catch (error) {
          checks.push({
            name: 'vuln_publication_date_format',
            passed: false,
            detail: error instanceof Error ? error.message : String(error)
          });
          errors.push(`Invalid stored date format for policy "${name}"`);
        }
      }
    } else if (date.found) {
      checks.push({
        name: 'vuln_publication_date_structure',
        passed: Boolean(date.start && date.end),
        detail: date.start && date.end
          ? `Date filter present at ${date.path}: ${date.start} to ${date.end}`
          : `Date filter node found at ${date.path}, but start/end not both detected`
      });
      if (!(date.start && date.end)) warnings.push(`Policy "${name}" date filter is incomplete`);
    }

    if (expectations.requireSsh) {
      const passed = ssh.found && ssh.username.found;
      checks.push({
        name: 'ssh_configuration_present',
        passed,
        detail: passed ? `SSH settings found (${ssh.format})` : 'SSH settings not found in policy'
      });
      if (!passed) errors.push(`SSH settings missing for policy "${name}"`);
    }
    if (expectations.requireDateFilter) {
      const passed = date.found && Boolean(date.start && date.end);
      checks.push({
        name: 'date_filter_present',
        passed,
        detail: passed ? `Vulnerability publication date filter found at ${date.path}` : 'Vulnerability publication date filter missing'
      });
      if (!passed) errors.push(`Vulnerability publication date filter missing for policy "${name}"`);
    }

  }

  const valid = errors.length === 0;
  return { valid, checks, errors, warnings };
};

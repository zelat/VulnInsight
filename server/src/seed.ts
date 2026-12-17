import { randomUUID } from 'node:crypto';
import { hashPassword } from './auth.js';
import type { Store } from './db.js';
import { addDays, toUtcDate } from './metrics.js';
import { createDemoArtifacts, syncScanRecords } from './workspace.js';

const DAY_MS = 86_400_000;

const TEAMS = ['安全研发组', '红队运营组', '平台工程组', '漏洞治理组', '攻防实验室', '应急响应组'];
const OWNERS = ['张明', '李静', '王浩', '陈雪', '刘洋', '赵琳', '周凯', '孙婷'];
const PRODUCTS = [
  'VulnSight 扫描引擎',
  '资产测绘平台',
  '漏洞情报中心',
  '自动化渗透平台',
  '固件安全分析',
  '云安全基线',
];
const PHASES = ['灰度验证', '能力升级', '规则治理', '性能专项', '接口重构', '基线建设', '数据治理'];
const BLOCKERS = [
  '等待测试环境就绪',
  '依赖上游接口联调',
  '核心开发资源不足',
  '安全评审未通过，需整改',
  '第三方组件升级受阻',
  '需求范围变更待确认',
  '压测环境资源紧张',
];
const TEAM_FALLBACK_OWNER = '张明';

/** Small deterministic PRNG so demo data is stable across restarts. */
function mulberry32(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: T[], rnd: () => number): T {
  return items[Math.floor(rnd() * items.length)]!;
}

export interface SeedResult {
  adminSeeded: boolean;
  projectsSeeded: number;
  adminUserId: number;
}

export function seedStore(store: Store, now: Date = new Date()): SeedResult {
  let adminSeeded = false;
  let adminUserId = 1;

  if (store.countUsers() === 0) {
    const admin = store.createUser('admin', hashPassword('Admin@12345'), true, now.toISOString());
    adminUserId = admin.id;
    adminSeeded = true;
  } else {
    const earliest = store.findUserByUsername('admin') ?? store.findUserById(1);
    adminUserId = earliest?.id ?? 1;
  }

  let projectsSeeded = 0;
  if (adminSeeded && store.countProjects() === 0) {
    const rnd = mulberry32(20261215);
    const today = toUtcDate(now);
    const total = 128;

    store.transaction(() => {
      for (let index = 0; index < total; index += 1) {
        const product = pick(PRODUCTS, rnd);
        const phase = pick(PHASES, rnd);
        const version = `v${1 + Math.floor(rnd() * 4)}.${Math.floor(rnd() * 10)}`;
        const name = `${product} · ${phase}`;

        const roll = rnd();
        let lifecycle: 'not_started' | 'in_progress' | 'delayed' | 'completed' | 'terminated';
        if (roll < 0.05) lifecycle = 'not_started';
        else if (roll < 0.4) lifecycle = 'in_progress';
        else if (roll < 0.58) lifecycle = 'delayed';
        else if (roll < 0.9) lifecycle = 'completed';
        else lifecycle = 'terminated';

        // Creation date: mostly within the last 90 days so trends are rich.
        const daysAgo = Math.floor(rnd() * 100);
        const hoursAgo = Math.floor(rnd() * 24);
        const createdAtMs = now.getTime() - daysAgo * DAY_MS - hoursAgo * 3_600_000;
        const createdAt = new Date(Math.min(createdAtMs, now.getTime())).toISOString();

        let planDueAt = '';
        let completedAt: string | null = null;
        let status = 'in_progress';
        let lifecycleStatus: string = lifecycle;
        let blockerReason = '';

        if (lifecycle === 'in_progress') {
          const near = rnd() < 0.22;
          const dueOffset = near
            ? Math.floor(rnd() * 8)
            : 9 + Math.floor(rnd() * 38);
          planDueAt = addDays(today, dueOffset);
          status = rnd() < 0.5 ? 'scanning' : 'in_progress';
        } else if (lifecycle === 'not_started') {
          planDueAt = addDays(today, 12 + Math.floor(rnd() * 50));
          status = 'not_started';
        } else if (lifecycle === 'delayed') {
          planDueAt = addDays(today, -(1 + Math.floor(rnd() * 27)));
          // Some delayed items rely on the date rule instead of an explicit flag.
          lifecycleStatus = rnd() < 0.75 ? 'delayed' : 'in_progress';
          status = 'in_progress';
          blockerReason = pick(BLOCKERS, rnd);
        } else if (lifecycle === 'completed') {
          const span = Math.max(60_000, now.getTime() - createdAtMs);
          completedAt = new Date(createdAtMs + rnd() * span).toISOString();
          planDueAt = addDays(today, Math.floor(rnd() * 30) - 20);
          const viaPatch = rnd() < 0.3;
          if (viaPatch) {
            status = 'patch_released';
            lifecycleStatus = rnd() < 0.5 ? 'in_progress' : 'completed';
          } else {
            status = 'completed';
            lifecycleStatus = 'completed';
          }
        } else {
          status = 'cancelled';
          lifecycleStatus = 'terminated';
          planDueAt = addDays(today, Math.floor(rnd() * 40) - 15);
        }

        const team = rnd() < 0.06 ? '' : pick(TEAMS, rnd);
        let owner = team === '' ? (rnd() < 0.2 ? '' : TEAM_FALLBACK_OWNER) : pick(OWNERS, rnd);
        if (team !== '' && index % 53 === 0) owner = '';

        const active = lifecycle === 'in_progress' || lifecycle === 'delayed';
        const pendingTasks = active ? Math.floor(rnd() * 41) : 0;
        let lastRemindedAt: string | null = null;
        if (lifecycle === 'delayed' && rnd() < 0.35) {
          lastRemindedAt = new Date(now.getTime() - Math.floor(rnd() * 3 * DAY_MS)).toISOString();
        }

        const suffix = index % 17 === 0 ? ` #${index + 1}` : '';
        const pipelineStage =
          lifecycle === 'completed' || status === 'patch_released'
            ? 'release'
            : lifecycle === 'not_started'
              ? 'vuln_scan'
              : lifecycle === 'delayed'
                ? index % 2 === 0
                  ? 'vuln_verify'
                  : 'patch_dev'
                : (['vuln_scan', 'patch_dev', 'vuln_verify'] as const)[index % 3]!;
        const hasEnv = index % 3 === 0;
        store.insertProject({
          id: randomUUID(),
          userId: adminUserId,
          name: `${name}${suffix}`,
          product,
          version,
          status,
          team,
          owner,
          planDueAt,
          blockerReason,
          lifecycleStatus,
          completedAt,
          pendingTasks,
          description: `${product} ${phase} 项目，覆盖漏洞扫描、补丁制作、验证与发布全流程。`,
          pipelineStage,
          stageUpdatedAt: completedAt ?? createdAt,
          envName: hasEnv ? `${product} 测试环境` : '',
          envUrl: hasEnv ? `https://env-${index + 1}.internal.example` : '',
          sshUsername: hasEnv ? 'vulnops' : '',
          sshPassword: hasEnv ? 'Demo@12345' : '',
          envRemark: hasEnv ? '演示测试环境，可在项目编辑中修改。' : '',
          createdAt,
          updatedAt: completedAt ?? createdAt,
        });
      }
    });
    projectsSeeded = total;
  }

  return { adminSeeded, projectsSeeded, adminUserId };
}

/**
 * Ensure demo projects have workspace report/patch files so detailed pages show
 * scan records, artifacts and patch links out of the box. Safe to call repeatedly.
 */
export function seedDemoWorkspace(store: Store, workspaceRoot: string, now: Date = new Date()): void {
  const projects = store.listAllProjects().slice(0, 6);
  if (projects.length === 0) return;
  projects.forEach((project, index) => {
    try {
      const { reportName, patchName } = createDemoArtifacts(workspaceRoot, project, index);
      syncScanRecords(store, workspaceRoot, project, now);
      store.addPatchLink(project.id, patchName, reportName, now.toISOString());
      if (store.listVersions(project.id).length === 0) {
        store.addVersion(project.id, project.user_id, {
          action: 'create',
          stage: project.pipeline_stage || 'vuln_scan',
          status: project.status,
          note: '演示项目初始版本',
          createdAt: project.created_at,
        });
      }
    } catch (error) {
      console.warn('[seed] demo workspace failed for project', project.id, error);
    }
  });
}

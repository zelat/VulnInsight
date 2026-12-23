import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  REMEDIATION_SEVERITY_META,
  REMEDIATION_SEVERITY_ORDER,
  RemediationDashboard,
} from './remediation-dashboard';
import type {
  ProductVersionDto,
  ProjectDetailDto,
  RemediationScanDto,
  RemediationSeverityKey,
  RemediationSnapshotDto,
  RemediationVulnerabilityDto,
  SeverityCounts,
} from '../../lib/types';

const SEVERITY_LABELS: Record<RemediationSeverityKey, string> = {
  critical: '严重',
  high: '高危',
  medium: '中危',
  low: '低危',
  info: '信息泄露',
};

const VERSION: ProductVersionDto = {
  id: 'ver1',
  projectId: 'p1',
  number: 'v2.1',
  description: '',
  pipelineStage: 'vuln_verify',
  stageUpdatedAt: '2026-12-20T00:00:00Z',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
};

function vulnerability(
  pluginId: string,
  name: string,
  severity: RemediationSeverityKey,
  cvssScore: number | null,
  count: number,
  extra: Partial<RemediationVulnerabilityDto> = {},
): RemediationVulnerabilityDto {
  return {
    id: `plugin-${pluginId}`,
    pluginId,
    name,
    severity,
    cvssScore,
    count,
    pluginFamily: 'Web Servers',
    affectedSystems: ['web-01'],
    affectedAsset: 'web-01',
    paths: [`/opt/${pluginId}.jar`],
    pluginOutput: `Path : /opt/${pluginId}.jar`,
    description: `${name} 详细描述`,
    remediation: `修复 ${name}`,
    references: [`https://example.test/${pluginId}`],
    ...extra,
  };
}

const BASE_VULNERABILITIES: RemediationVulnerabilityDto[] = [
  vulnerability('1001', 'Apache Log4j2 RCE', 'critical', 9.8, 4, {
    pluginFamily: 'Web Servers',
    affectedSystems: ['web-01', 'web-02'],
    affectedAsset: 'web-01, web-02',
    paths: ['/opt/log4j.jar'],
    pluginOutput: 'Path : /opt/log4j.jar\n更多插件输出细节',
    description: '日志组件存在远程代码执行漏洞',
    remediation: '升级 Log4j2 至 2.17.1',
    references: ['https://example.test/log4j', 'https://example.test/cve-2021-44228'],
  }),
  vulnerability('1002', 'OpenSSL Heartbleed', 'high', 7.5, 3, {
    pluginFamily: 'SSL',
    affectedSystems: ['web-02'],
    affectedAsset: 'web-02',
  }),
  vulnerability('1003', 'Nginx Misconfiguration', 'high', 6.1, 1, {
    pluginFamily: 'Web Servers',
    affectedSystems: ['web-03'],
    affectedAsset: 'web-03',
  }),
  vulnerability('1004', 'SSH Weak Cipher', 'medium', null, 4, {
    pluginFamily: 'SSH',
    affectedSystems: ['web-01'],
    affectedAsset: 'web-01',
  }),
  vulnerability('1005', 'TLS Weak Protocol', 'low', 3.1, 3, {
    pluginFamily: 'TLS',
    affectedSystems: ['web-02'],
    affectedAsset: 'web-02',
  }),
  vulnerability('1006', 'Version Disclosure', 'info', 0, 5, {
    pluginFamily: 'General',
    affectedSystems: ['web-03'],
    affectedAsset: 'web-03',
  }),
];

function scan(
  phase: RemediationScanDto['phase'],
  phaseLabel: string,
  scanId: string,
  vulnerabilities: RemediationVulnerabilityDto[],
): RemediationScanDto {
  const severity: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  let total = 0;
  for (const item of vulnerabilities) {
    severity[item.severity] += item.count;
    total += item.count;
  }
  return {
    phase,
    phaseLabel,
    scanId,
    fileName: `Nessus-${phase}-${scanId}.html`,
    target: 'https://demo.internal',
    startedAt: '2026-12-20T01:00:00Z',
    finishedAt: '2026-12-20T01:30:00Z',
    valid: true,
    total,
    severity,
    vulnerabilities,
  };
}

function makeSnapshot(overrides: Partial<RemediationSnapshotDto> = {}): RemediationSnapshotDto {
  const baseline = scan('baseline', '初次扫描', '10', [
    BASE_VULNERABILITIES[0]!,
    BASE_VULNERABILITIES[1]!,
    BASE_VULNERABILITIES[3]!,
    BASE_VULNERABILITIES[4]!,
    BASE_VULNERABILITIES[5]!,
  ]);
  const first = scan('first', '首次复扫', '11', [
    { ...BASE_VULNERABILITIES[0]!, count: 3 },
    { ...BASE_VULNERABILITIES[1]!, count: 2 },
    BASE_VULNERABILITIES[2]!,
    BASE_VULNERABILITIES[3]!,
    BASE_VULNERABILITIES[4]!,
    BASE_VULNERABILITIES[5]!,
  ]);
  const second = scan('second', '恢复重装后复扫', '12', [
    { ...BASE_VULNERABILITIES[0]!, count: 2 },
    { ...BASE_VULNERABILITIES[1]!, count: 1 },
    BASE_VULNERABILITIES[2]!,
    BASE_VULNERABILITIES[3]!,
    BASE_VULNERABILITIES[4]!,
    BASE_VULNERABILITIES[5]!,
  ]);
  return {
    versionId: 'ver1',
    available: true,
    baseline,
    rescans: [first, second],
    latestRescan: second,
    chart: REMEDIATION_SEVERITY_ORDER.map(key => ({
      key,
      label: SEVERITY_LABELS[key],
      initial: baseline.severity[key],
      rescan: second.severity[key],
    })),
    coverage: { fixed: 4, unfixed: 16, total: 20, ratio: 0.2, patchName: 'fix-demo.tar.gz' },
    unfixed: [],
    ...overrides,
  };
}

function renderDashboard(snapshot: RemediationSnapshotDto = makeSnapshot(), version: ProductVersionDto = VERSION) {
  const detail = { remediation: snapshot } as unknown as ProjectDetailDto;
  return render(<RemediationDashboard version={version} detail={detail} />);
}

function coverageStats() {
  const container = screen.getByLabelText('补丁覆盖统计');
  const valueOf = (label: string) => within(container).getByText(label).nextElementSibling?.textContent;
  return {
    container,
    fixed: valueOf('已修复漏洞数量'),
    unfixed: valueOf('未修复漏洞数量'),
    total: valueOf('总漏洞数'),
  };
}

afterEach(() => cleanup());

describe('RemediationDashboard', () => {
  it('renders only the consistent chart and coverage modules without removed tables', () => {
    const snapshot = makeSnapshot();
    renderDashboard(snapshot);

    expect(screen.getByRole('heading', { name: '漏洞修复看板' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '严重等级分组柱状图' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '补丁覆盖比例' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '原始扫描数据' })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByTestId(/raw-scan-scroll/)).toBeNull();
    expect(screen.queryByRole('heading', { name: '未修复漏洞明细' })).toBeNull();
    expect(screen.queryByRole('table', { name: '未修复漏洞明细' })).toBeNull();
    expect(screen.queryByTestId('unfixed-vulnerabilities')).toBeNull();
    expect(screen.queryByTestId('unfixed-table-scroll')).toBeNull();
    expect(screen.queryByLabelText('严重等级筛选')).toBeNull();
    expect(screen.queryByRole('button', { name: /排序/ })).toBeNull();
    expect(screen.getByText('版本 v2.1 · 初次扫描与漏洞复扫统计对比')).toBeTruthy();

    const stats = coverageStats();
    expect(stats.fixed).toBe('4');
    expect(stats.unfixed).toBe('16');
    expect(stats.total).toBe('20');
    expect(screen.getByText('20.0%')).toBeTruthy();

    const colors = REMEDIATION_SEVERITY_ORDER.map(key => REMEDIATION_SEVERITY_META[key].color);
    expect(new Set(colors).size).toBe(5);
    for (const category of snapshot.chart) {
      expect(screen.getByTestId(`bar-initial-${category.key}`).getAttribute('fill'))
        .toBe(REMEDIATION_SEVERITY_META[category.key].color);
      expect(screen.getByTestId(`bar-rescan-${category.key}`).getAttribute('fill'))
        .toBe(REMEDIATION_SEVERITY_META[category.key].rescanColor);
    }
    expect(snapshot.chart.reduce((sum, category) => sum + category.initial, 0)).toBe(snapshot.baseline!.total);
    expect(snapshot.chart.reduce((sum, category) => sum + category.rescan, 0)).toBe(snapshot.latestRescan!.total);
  });

  it('shows an empty state for the coverage chart when there is no data and renders normally once data arrives', () => {
    const { unmount } = renderDashboard(makeSnapshot({
      coverage: { fixed: 0, unfixed: 0, total: 0, ratio: 0 },
    }));

    expect(screen.getByRole('heading', { name: '补丁覆盖比例' })).toBeTruthy();
    expect(screen.getByTestId('patch-coverage').className).toContain('border-border');
    expect(screen.getByTestId('patch-coverage-empty').textContent).toContain('暂无补丁覆盖数据');
    expect(screen.getByTestId('patch-coverage-empty').textContent).toContain('完成初次扫描或漏洞复扫后');
    expect(screen.getByTestId('patch-coverage-empty').querySelector('svg')).toBeTruthy();
    expect(screen.queryByTestId('coverage-ring')).toBeNull();
    expect(screen.queryByLabelText('补丁覆盖统计')).toBeNull();
    unmount();

    renderDashboard(makeSnapshot());
    expect(screen.getByRole('heading', { name: '补丁覆盖比例' })).toBeTruthy();
    expect(screen.queryByTestId('patch-coverage-empty')).toBeNull();
    expect(screen.getByTestId('coverage-ring')).toBeTruthy();
    expect(screen.getByLabelText('补丁覆盖统计')).toBeTruthy();
  });

  it('shows tooltips for chart groups and coverage', () => {
    renderDashboard();

    expect(screen.queryByRole('button', { name: /筛选严重等级/ })).toBeNull();
    const highGroup = screen.getByText('高危', { selector: 'text' }).closest('g')!;
    expect(highGroup.querySelector('title')?.textContent).toContain('严重等级：高危');
    fireEvent.mouseEnter(highGroup);
    const barTooltip = screen.getByTestId('bar-chart-tooltip');
    expect(barTooltip.textContent).toContain('高危');
    expect(barTooltip.textContent).toContain('初次扫描：3 个实例');
    expect(barTooltip.textContent).toContain('漏洞复扫：2 个实例');
    expect(barTooltip.textContent).toContain('变化：-1');
    expect(barTooltip.textContent).not.toContain('点击筛选明细');
    fireEvent.mouseLeave(screen.getByRole('img', { name: '漏洞严重等级分组柱状图' }));
    expect(screen.queryByTestId('bar-chart-tooltip')).toBeNull();

    const ring = screen.getByRole('img', { name: /补丁覆盖比例环形图/ });
    expect(ring.getAttribute('title')).toContain('补丁覆盖率：20.0%');
    fireEvent.mouseEnter(ring);
    const coverageTooltip = screen.getByTestId('coverage-tooltip');
    expect(coverageTooltip.textContent).toContain('补丁覆盖率 20.0%');
    expect(coverageTooltip.textContent).toContain('已修复漏洞数量：4');
    expect(coverageTooltip.textContent).toContain('未修复漏洞数量：16');
    expect(coverageTooltip.textContent).toContain('总漏洞数：20');
    expect(coverageTooltip.textContent).toContain('补丁：fix-demo.tar.gz');
    fireEvent.mouseLeave(ring);
    expect(screen.queryByTestId('coverage-tooltip')).toBeNull();
  });

  it('keeps responsive container-query layout and horizontal scrolling wrappers', () => {
    renderDashboard();

    const dashboard = screen.getByLabelText('漏洞修复看板');
    expect(dashboard.className).toContain('@container');
    expect(dashboard.className).toContain('min-w-0');
    expect(dashboard.className).toContain('overflow-hidden');

    const chartPanel = screen.getByTestId('remediation-bar-chart');
    const topGrid = chartPanel.parentElement!;
    expect(topGrid.className).toContain('grid');
    expect(topGrid.className).toContain('min-w-0');
    expect(topGrid.className).toContain('@min-[880px]:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)]');
    const chartSvg = screen.getByRole('img', { name: '漏洞严重等级分组柱状图' });
    expect(chartSvg.getAttribute('viewBox')).toBe('0 0 640 286');
    expect(chartSvg.getAttribute('class')).toContain('w-full');
    expect(screen.getByLabelText('柱状图图例').className).toContain('flex-wrap');

    const stats = screen.getByLabelText('补丁覆盖统计');
    expect(stats.className).toContain('grid-cols-3');
    expect(stats.className).toContain('min-w-0');
    expect(stats.parentElement!.className).toContain('@min-[420px]:flex-row');

    expect(screen.queryByTestId('unfixed-table-scroll')).toBeNull();
    expect(screen.queryByRole('heading', { name: '原始扫描数据' })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByTestId(/raw-scan-scroll/)).toBeNull();
  });

  it('does not render a snapshot belonging to another version or a missing snapshot', () => {
    const { unmount } = renderDashboard(makeSnapshot({ versionId: 'ver2' }));
    expect(screen.getByText(/当前版本暂无可用扫描数据/)).toBeTruthy();
    expect(screen.queryByTestId('remediation-bar-chart')).toBeNull();
    expect(screen.queryByTestId('patch-coverage')).toBeNull();
    unmount();

    const snapshot = makeSnapshot({ versionId: 'ver2', available: false, message: '版本 2.2.0 暂无原始扫描数据' });
    renderDashboard(snapshot, { ...VERSION, id: 'ver2', number: '2.2.0' });
    expect(screen.getByText('版本 2.2.0 暂无原始扫描数据')).toBeTruthy();
  });
});

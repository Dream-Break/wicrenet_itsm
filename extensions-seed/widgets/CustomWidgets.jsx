/**
 * Custom UI Widgets (Compiled live by esbuild & hot-loaded into Console and Portal)
 */

export function ConsoleDashboardBanner({ stats }) {
  const React = window.React;
  if (!stats || !stats.slaBreachedCount) return null;
  return React.createElement(
    'div',
    {
      style: {
        background: '#fff1f2',
        border: '1px solid #fecdd3',
        borderLeft: '3px solid #e11d48',
        borderRadius: '6px',
        padding: '10px 14px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '16px',
        marginBottom: '16px',
      },
    },
    React.createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '10px', color: '#881337', fontSize: '12.5px', fontWeight: 500 } },
      React.createElement('span', { style: { display: 'inline-block', width: '7px', height: '7px', borderRadius: '999px', background: '#e11d48', flexShrink: 0 } }),
      `SLA 风险提示：当前共有 ${stats.slaBreachedCount} 条工单已超过解决时限，${stats.slaAtRiskCount || 0} 条处于预警窗口，建议优先调度处理。`
    ),
    React.createElement(
      'span',
      { style: { fontSize: '11px', color: '#9f1239', fontWeight: 600, whiteSpace: 'nowrap' } },
      '实时巡检'
    )
  );
}

export function IncidentDetailSideWidget({ incident }) {
  const React = window.React;
  if (!incident || incident.priority !== 'P1') return null;
  return React.createElement(
    'div',
    {
      style: {
        background: '#ffffff',
        border: '1px solid #fecdd3',
        borderTop: '2px solid #e11d48',
        borderRadius: '6px',
        padding: '12px',
        fontSize: '12px',
        color: '#334155',
      },
    },
    React.createElement('div', { style: { fontWeight: 600, color: '#9f1239', marginBottom: '6px', fontSize: '12px' } }, 'P1 重大事件标准处置手册 (Playbook)'),
    React.createElement(
      'ol',
      { style: { margin: 0, paddingLeft: '16px', lineHeight: 1.7, color: '#475569' } },
      React.createElement('li', null, '15 分钟内完成首次响应并建应急协同群'),
      React.createElement('li', null, '每 30 分钟在工作日志向干系人同步进展'),
      React.createElement('li', null, '业务恢复后关联问题单（PRB）启动根因复盘')
    )
  );
}

export function PortalHomeExtraSection() {
  return null;
}

export default {
  ConsoleDashboardBanner,
  IncidentDetailSideWidget,
  PortalHomeExtraSection,
};

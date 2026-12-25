import { stillUrl } from './stills';
import { getInteractiveStudioCopy } from './i18n/studio';
import type { InteractiveTemplateMeta, InteractiveTemplateTopology } from './types';

const fork: InteractiveTemplateTopology = {
  nodes: [
    { id: 'start', x: 18, y: 50, role: 'main', hasChoice: true },
    { id: 'a', x: 82, y: 20, role: 'ending' },
    { id: 'b', x: 82, y: 80, role: 'ending' },
  ],
  edges: [{ from: 'start', to: 'a' }, { from: 'start', to: 'b' }],
};

const TEMPLATE_BACKDROPS: Record<string, { name: string; focus: string }> = {
  'midnight-station': { name: 'midnight-station', focus: '50% 28%' },
  'palace-reborn-vertical': { name: 'palace-reborn', focus: '50% 26%' },
  'neon-rain-drama': { name: 'neon-rain', focus: '50% 28%' },
  'fork-road': { name: 'game-fantasy-fork', focus: '50% 34%' },
  'quiz-gauntlet': { name: 'game-cyber-boss', focus: '50% 34%' },
  'personality-test': { name: 'game-anime-mystery', focus: '50% 24%' },
  'unboxing-showcase': { name: 'game-pixel-dungeon', focus: '50% 48%' },
};

export function difficultyLabels(zh: boolean) {
  return { ...getInteractiveStudioCopy(zh).topology.difficulty };
}

const pill = { background: 'var(--otv-stage-hud-bg)', color: 'var(--otv-stage-hud-text)', border: '1px solid var(--otv-stage-hud-border)' };

export function TemplateTopologyPreview({ template, zh }: { template: InteractiveTemplateMeta; zh: boolean }) {
  const copy = getInteractiveStudioCopy(zh).topology;
  const { nodes, edges } = template.topology?.nodes.length ? template.topology : fork;
  const points = new Map(nodes.map(node => [node.id, { ...node, x: node.x * 2.8 }]));
  const kind = template.kind === 'skeleton' ? copy.template : copy.sample;
  const backdrop = TEMPLATE_BACKDROPS[template.id];
  return <div className="otv-ig-topology-card">
    {backdrop && (
      <img
        className="otv-ig-topology-bg"
        src={stillUrl(backdrop.name)}
        style={{ objectPosition: backdrop.focus }}
        alt=""
        loading="lazy"
        decoding="async"
      />
    )}
    <div className="otv-ig-topology-scrim" aria-hidden />
    <div className="otv-ig-topology-content">
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span className="otv-ig-chip" style={pill}>{copy.difficulty[template.difficulty ?? 'beginner']} · {kind}</span>
        <span className="otv-ig-chip" style={pill}>{template.aspectRatio}</span>
      </div>
      <svg aria-hidden viewBox="-12 -12 304 124" width="100%" style={{ display: 'block', maxHeight: 148 }}>
        <g fill="none" strokeWidth="1.8" strokeLinecap="round" opacity=".82">
          {edges.map(({ from, to, dashed }, index) => {
            const a = points.get(from);
            const b = points.get(to);
            if (!a || !b) return null;
            const mid = (a.x + b.x) / 2;
            return <path key={index} d={`M${a.x} ${a.y} C${mid} ${a.y}, ${mid} ${b.y}, ${b.x} ${b.y}`}
              stroke={dashed ? 'var(--otv-cyan)' : 'var(--otv-stage-hud-text)'} strokeDasharray={dashed ? '4 4' : undefined} />;
          })}
        </g>
        {Array.from(points.values(), node => <g key={node.id} transform={`translate(${node.x} ${node.y})`} strokeWidth="2">
          {node.role === 'ending' ? <g fill="var(--otv-gold)">
            <circle r="11" opacity=".22" /><circle r="6" style={{ filter: 'drop-shadow(0 0 4px var(--otv-gold))' }} />
          </g> : node.hasChoice || node.role === 'branch'
            ? <rect x="-5" y="-5" width="10" height="10" rx="2" transform="rotate(45)" fill="var(--otv-accent)" stroke="var(--otv-stage-hud-text)" />
            : node.role === 'converge'
              ? <circle r="5" fill="var(--otv-preview-dark-bg)" stroke="var(--otv-cyan)" />
              : <rect x="-7" y="-4" width="14" height="8" rx="3" fill="var(--otv-stage-hud-text)" />}
        </g>)}
      </svg>
    </div>
  </div>;
}

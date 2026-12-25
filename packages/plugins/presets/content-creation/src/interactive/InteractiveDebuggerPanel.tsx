import { useState } from 'react';
import { Button } from './ig-ui';
import { Divider } from './ig-ui';
import { RiBugLine } from './ig-icons';
import { getInteractivePlayerCopy } from './i18n/player';
import { buildInitialVariables } from './engine';
import type { InteractiveStoryDocument, PlaySessionState, StoryVariableMap } from './types';
import { SelectDropdown } from './ig-ui';

export interface InteractiveDebuggerPanelProps {
  story: InteractiveStoryDocument;
  session: PlaySessionState;
  onLaunchDebug: (startNodeId: string, initialVariables: StoryVariableMap) => void;
  onRewindNode: (nodeId: string) => void;
  locale: 'zh-CN' | 'en-US';
}

export function InteractiveDebuggerPanel({
  story, session, onLaunchDebug, onRewindNode, locale,
}: InteractiveDebuggerPanelProps) {
  const copy = getInteractivePlayerCopy(locale);
  const [start, setStart] = useState(session.currentNodeId);
  const [variables, setVariables] = useState(() => buildInitialVariables(story.variables, session.variables));
  const labels = new Map(story.nodes.map(node => [node.id, `${node.code} ${node.title}`]));
  const traces = session.trace.slice().reverse();
  const selected = labels.has(start) ? start : story.startNodeId;
  const value = (item: number | boolean) => typeof item === 'boolean' ? (item ? '✓' : '—') : item;
  const diff = (before: number | boolean, after: number | boolean) => `${value(before)} → ${value(after)}`;
  return (
    <section className="otv-ig-debugger" data-testid="interactive-debugger" style={{ display: 'grid', gap: 'var(--od-space-12)', padding: 'var(--od-space-12)' }}>
      <strong>{copy.debugStart}</strong>
      <form style={{ display: 'flex', gap: 'var(--od-space-10)', flexWrap: 'wrap', alignItems: 'center' }}
        onSubmit={event => { event.preventDefault(); onLaunchDebug(selected, buildInitialVariables(story.variables, variables)); }}>
        <SelectDropdown
          testId="debug-start-node"
          variant="outline"
          size="sm"
          ariaLabel={copy.startScene}
          value={selected}
          style={{ minWidth: 160, maxWidth: 260 }}
          menuStyle={{ maxWidth: 320 }}
          options={story.nodes.map(node => ({ value: node.id, label: labels.get(node.id) ?? node.id }))}
          onValueChange={setStart}
        />
        {story.variables.map(variable => {
          const current = variables[variable.id] ?? variable.initialValue;
          return (
            <label key={variable.id}>{variable.name}{' '}
              {variable.type === 'boolean'
                ? <input type="checkbox" data-testid={`debug-variable-${variable.id}`} checked={!!current}
                    onChange={event => setVariables({ ...variables, [variable.id]: event.target.checked })} />
                : <input type="number" className="otv-ig-input" data-testid={`debug-variable-${variable.id}`}
                    style={{ width: 76 }} min={variable.min} max={variable.max} step="any" required
                    value={Number.isNaN(current) ? '' : Number(current)}
                    onChange={event => setVariables({ ...variables, [variable.id]: event.target.valueAsNumber })} />}
            </label>
          );
        })}
        <Button type="submit" data-testid="debug-launch" icon={<RiBugLine />} disabled={!labels.has(selected)}>
          {copy.startPreview}
        </Button>
      </form>
      <Divider />
      <strong>{copy.currentValues}</strong>
      <div className="otv-ig-debug-vars" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--od-space-12)' }}>
        {story.variables.map(({ id, name }) => {
          const last = traces.find(entry => entry.beforeVars[id] !== entry.afterVars[id]);
          return (
            <span key={id} className="otv-ig-badge" data-testid={`debug-current-${id}`}>
              {name} <b>{value(session.variables[id])}</b>{' '}
              {last && <small style={{ color: 'var(--otv-accent)' }}>{diff(last.beforeVars[id], last.afterVars[id])}</small>}
            </span>
          );
        })}
      </div>
      <strong>{copy.history}</strong>
      <div data-testid="debug-trace" style={{ maxHeight: 280, overflow: 'auto' }}>
        {traces.map(entry => (
          <article key={entry.seq} className="otv-ig-trace-row" style={{ paddingBlock: 'var(--od-space-8)' }}>
            <small>#{entry.seq} · {copy.timestamp(entry.atMs)}</small>
            <div>
              <Button size="xs" variant="secondary" disabled={!session.nodeSnapshots[entry.fromNodeId]}
                onClick={() => onRewindNode(entry.fromNodeId)}>{labels.get(entry.fromNodeId) ?? entry.fromNodeId}</Button>
              {entry.toNodeId && ` → ${labels.get(entry.toNodeId) ?? entry.toNodeId}`}
            </div>
            {story.variables.map(({ id, name }) => entry.beforeVars[id] !== entry.afterVars[id] &&
              <strong key={id}>{name} {diff(entry.beforeVars[id], entry.afterVars[id])} </strong>)}
            <div>{entry.label && `${entry.label} · `}{entry.reason}</div>
          </article>
        ))}
      </div>
    </section>
  );
}

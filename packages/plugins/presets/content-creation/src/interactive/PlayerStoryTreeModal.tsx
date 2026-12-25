import { useLayoutEffect, useRef, useState } from 'react';
import { Controls, Position, ReactFlow } from '@xyflow/react';
import { Button } from './ig-ui';
import { IconButton } from './ig-ui';
import { RiArrowGoBackLine } from './ig-icons';
import { RiCloseLine } from './ig-icons';
import { RiLockLine } from './ig-icons';
import { getInteractivePlayerCopy } from './i18n/player';
import { getSpoilerSafeTree } from './engine';
import type { InteractiveStoryDocument, PlaySessionState } from './types';
import { storyMediaUrl } from './story-media';

export interface PlayerStoryTreeModalProps {
  open: boolean;
  story: InteractiveStoryDocument;
  session: PlaySessionState;
  authorRevealAll?: boolean;
  onRewind: (nodeId: string) => void;
  onRewindLastChoice: () => void;
  onClose: () => void;
  locale: 'zh-CN' | 'en-US';
}

export function PlayerStoryTreeModal({
  open, story, session, authorRevealAll, onRewind, onRewindLastChoice, onClose, locale,
}: PlayerStoryTreeModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [ready, setReady] = useState(false);
  const [playerView, setPlayerView] = useState(false);
  const copy = getInteractivePlayerCopy(locale);
  const reveal = authorRevealAll && !playerView;
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!open || !element) {
      setReady(false);
      return;
    }
    element.showModal();
    setReady(true);
    return () => element.close();
  }, [open]);
  if (!open) return null;

  const progress = getSpoilerSafeTree(story, session);
  const tree = reveal ? getSpoilerSafeTree(story, {
    ...session, unlockedNodeIds: story.nodes.map(node => node.id),
  }) : progress;
  const roles = copy.roles;
  const ids = new Map(tree.nodes.map((node, index) => [node.nodeId, `scene-${index}`]));
  const nodes = tree.nodes.map(node => ({
    id: ids.get(node.nodeId)!,
    position: node.position,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    style: { padding: 0, width: 200, border: 'none', background: 'transparent', boxShadow: 'none', borderRadius: 'var(--otv-radius-md)' },
    data: {
      label: node.visibility !== 'unlocked' ? (
        <Button disabled variant="secondary" className="otv-ig-tree-locked" data-testid="player-tree-locked"
          icon={<RiLockLine />}>{copy.lockedScene}</Button>
      ) : (
        <Button className="otv-ig-tree-node" variant="outline"
          data-testid={`player-tree-node-${node.nodeId}`} aria-current={node.isCurrent ? 'step' : undefined}
          onClick={() => { onRewind(node.nodeId); onClose(); }}>
          {node.posterUrl && <img src={storyMediaUrl(story.projectId, undefined, node.posterUrl) || node.posterUrl} alt="" />}
          <small>{node.code} · {roles[node.role]} {node.isCurrent && copy.playingNow}</small>
          <strong>{node.title}</strong>
        </Button>
      ),
    },
  }));
  const edges = tree.edges.map(({ source, target, locked }, index) => ({
    id: `edge-${index}`, source: ids.get(source)!, target: ids.get(target)!,
    style: { stroke: 'var(--otv-text-2)', strokeDasharray: locked ? '5 5' : undefined },
  }));
  return (
    <dialog ref={dialog} className="otv-ig-tree-modal" data-testid="player-tree-modal"
      aria-label={copy.storyTree} onCancel={onClose}
      style={{ width: 'min(1440px, 94vw)', margin: 'auto', padding: 'var(--od-space-16)', maxHeight: '85dvh', overflow: 'auto', background: 'var(--otv-surface-1)',
        color: 'var(--otv-text-1)', border: '1px solid var(--otv-border)', borderRadius: 'var(--otv-radius-lg)' }}>
      <header className="otv-ig-toolbar" style={{ display: 'flex', gap: 'var(--od-space-10)', flexWrap: 'wrap', alignItems: 'center' }}>
        <strong style={{ marginInlineEnd: 'auto' }}>
          {copy.progress(progress)}
        </strong>
        {authorRevealAll && <Button size="sm" variant="outline" data-testid="tree-toggle-view"
          onClick={() => setPlayerView(!playerView)}>{reveal ? copy.playerView : copy.fullTree}</Button>}
        <Button icon={<RiArrowGoBackLine />} disabled={!session.lastChoiceNodeId} data-testid="tree-rewind-last-choice"
          onClick={() => { onRewindLastChoice(); onClose(); }}>{copy.lastChoice}</Button>
        <IconButton variant="ghost" icon={<RiCloseLine />} aria-label={copy.close} onClick={onClose} />
      </header>
      <progress style={{ marginBlock: 'var(--od-space-12)' }} max={100} value={progress.unlockPercent} />
      <div className="otv-ig-tree-graph" style={{ height: 'min(58dvh, 560px)' }}>
        {ready && <ReactFlow key={reveal ? 'author' : 'player'} nodes={nodes} edges={edges} fitView fitViewOptions={{ padding: 0.06, maxZoom: 1.1 }} minZoom={0.1}
          proOptions={{ hideAttribution: true }}
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false}
          edgesFocusable={false} deleteKeyCode={null}>
          <Controls showInteractive={false} />
        </ReactFlow>}
      </div>
    </dialog>
  );
}

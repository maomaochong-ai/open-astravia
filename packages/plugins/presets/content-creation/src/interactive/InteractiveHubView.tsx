import type { ContentCreationPluginRuntime } from '../plugin/runtime';
import { stillUrl } from './stills';
import { getInteractiveStudioCopy } from './i18n/studio';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Button } from './ig-ui';
import { IconButton } from './ig-ui';
import { Badge } from './ig-ui';
import { Divider } from './ig-ui';
import { RiAddLine } from './ig-icons';
import { RiEditLine } from './ig-icons';
import { RiPlayFill } from './ig-icons';
import { RiGitBranchLine } from './ig-icons';
import { RiUploadLine } from './ig-icons';
import { RiDeleteBinLine } from './ig-icons';
import { INTERACTIVE_TEMPLATES } from './templates';
import type { InteractiveStorySummary } from './types';
import { interactiveApi } from './api-bridge';
import { SelectDropdown } from './ig-ui';
import { difficultyLabels, TemplateTopologyPreview } from './TemplateTopologyPreview';

const HUB_POSTERS = [
  { name: 'midnight-station', focus: '50% 28%' },
  { name: 'game-cyber-boss', focus: '50% 34%' },
  { name: 'palace-reborn', focus: '50% 26%' },
  { name: 'game-fantasy-fork', focus: '50% 34%' },
  { name: 'neon-rain', focus: '50% 28%' },
  { name: 'game-anime-mystery', focus: '50% 24%' },
  { name: 'rooftop-sunset', focus: '50% 36%' },
  { name: 'game-pixel-dungeon', focus: '50% 48%' },
] as const;

const row: CSSProperties = { display: 'flex', gap: 'var(--od-space-10)', alignItems: 'center', flexWrap: 'wrap' };
const grid: CSSProperties = { display: 'grid', gap: 'var(--od-space-16)', gridTemplateColumns: 'repeat(auto-fit,minmax(min(320px,100%),1fr))' };
const panel: CSSProperties = { display: 'grid', gap: 'var(--od-space-12)', alignContent: 'start', padding: 'var(--od-space-20)',
  background: 'var(--otv-surface-1)', border: '1px solid var(--otv-border-subtle)', borderRadius: 'var(--otv-radius-lg)' };

export function ScriptImport({ zh, busy, onImport }: {
  zh: boolean;
  busy: boolean;
  onImport: (scriptText: string, title?: string) => void;
}) {
  const { hub } = getInteractiveStudioCopy(zh);
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState(false);
  return (
    <div className="otv-ig-script" style={{ display: 'grid', gap: 'var(--od-space-12)' }}>
      <h3>{hub.importScript}</h3>
      <input ref={fileInput} data-testid="interactive-script-file" type="file" hidden accept=".txt,.md,.markdown,text/plain,text/markdown"
        onChange={async event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          setReading(true);
          setError(false);
          try {
            setText(await file.text());
            setTitle(file.name.replace(/\.[^.]+$/, ''));
          } catch {
            setError(true);
          } finally {
            setReading(false);
          }
        }} />
      <textarea className="otv-ig-textarea" data-testid="interactive-script-text" rows={5}
        aria-label={hub.script} disabled={reading || busy} value={text}
        onChange={event => setText(event.target.value)}
        placeholder={hub.scriptExample} />
      {error && <span role="alert">{hub.fileError}</span>}
      <div style={row}>
        <Button variant="secondary" icon={<RiUploadLine />} disabled={busy || reading} onClick={() => fileInput.current?.click()}>
          {hub.chooseFile}
        </Button>
        <Button data-testid="interactive-import-script" icon={<RiGitBranchLine />} disabled={busy || reading || !text.trim()}
          onClick={() => onImport(text.trim(), title || undefined)}>{hub.buildTree}</Button>
      </div>
    </div>
  );
}

function TemplateLibrary({ zh, busy, onCreate }: { zh: boolean; busy: boolean; onCreate: (id: string) => void }) {
  const { hub } = getInteractiveStudioCopy(zh);
  const [kind, setKind] = useState('');
  const [category, setCategory] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [ratio, setRatio] = useState('');
  const categories = new Set(INTERACTIVE_TEMPLATES.flatMap(item => item.category ? [item.category] : []));
  const templates = INTERACTIVE_TEMPLATES.filter(item =>
    (!kind || kind === (item.kind ?? 'playable')) && (!category || category === item.category)
    && (!difficulty || difficulty === (item.difficulty ?? 'beginner')) && (!ratio || ratio === item.aspectRatio));
  const all = hub.all;
  function pills(label: string, options: Record<string, string>, value: string, select: (id: string) => void) {
    return <div role="group" aria-label={label} style={{ ...row, gap: 'var(--od-space-6)' }}>
      {Object.entries(options).map(([id, text]) => <Button key={id} size="sm" variant={value === id ? 'secondary' : 'ghost'}
        aria-pressed={value === id} onClick={() => select(id)} style={{ borderRadius: 'var(--otv-radius-pill)' }}>
        {text}
      </Button>)}
    </div>;
  }
  return <section className="otv-ig-stack">
    <h2>{hub.templates}</h2>
    <div style={{ ...row, justifyContent: 'space-between' }}>
      {pills(hub.type, { '': all, playable: hub.samples, skeleton: hub.skeletons }, kind, setKind)}
      <div style={row}>
        <SelectDropdown variant="outline" ariaLabel={hub.difficulty} value={difficulty} onValueChange={setDifficulty}
          options={[{ value: '', label: hub.allLevels }, ...Object.entries(difficultyLabels(zh)).map(([value, label]) => ({ value, label }))]} />
        <SelectDropdown variant="outline" ariaLabel={hub.ratio} value={ratio} onValueChange={setRatio}
          options={[{ value: '', label: hub.allRatios }, { value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }]} />
      </div>
    </div>
    {pills(hub.category, { '': all, ...Object.fromEntries(Array.from(categories, name => [name, name])) }, category, setCategory)}
    {!templates.length && <div className="otv-ig-empty" role="status">
      {hub.noMatches}
      <Button size="sm" variant="ghost" onClick={() => { setKind(''); setCategory(''); setDifficulty(''); setRatio(''); }}>
        {hub.clearFilters}
      </Button>
    </div>}
    <div className="otv-ig-templates" style={{ ...grid, gridTemplateColumns: 'repeat(auto-fill,minmax(min(320px,100%),1fr))' }}>
      {templates.map(template => (
        <article key={template.id} className="otv-ig-card" style={{ ...panel, padding: 'var(--od-space-16)' }}>
          <TemplateTopologyPreview template={template} zh={zh} />
          <div style={row}>
            <h3>{template.title}</h3>
            {template.category && <span className="otv-ig-chip">{template.category}</span>}
          </div>
          <p>{template.description}</p>
          <div className="otv-ig-stack">
            <span>{hub.templateStats(template)}</span>
            <small>{template.tags.join(' · ')}</small>
          </div>
          <Button variant="secondary" data-testid={`interactive-template-${template.id}`} disabled={busy} onClick={() => onCreate(template.id)}>
            {template.kind === 'skeleton' ? hub.useTemplate : hub.trySample}
          </Button>
        </article>
      ))}
    </div>
  </section>;
}

export interface InteractiveHubViewProps {
  runtime: ContentCreationPluginRuntime;
  cwd?: string | null;
  projectName: string;
  zh: boolean;
  onOpenStory: (storyId: string, play?: boolean) => void;
  onChanged?: () => void;
}

export function InteractiveHubView({ runtime, cwd: _cwd, projectName, zh, onOpenStory, onChanged }: InteractiveHubViewProps) {
  const { hub } = getInteractiveStudioCopy(zh);
  const pushToast = (message: string, _tone?: string) => runtime.notify(message);
  const [stories, setStories] = useState<InteractiveStorySummary[]>();
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const canvasPanel = useRef<HTMLElement>(null);
  const scriptPanel = useRef<HTMLElement>(null);
  const featured = INTERACTIVE_TEMPLATES.find(template => template.featured) ?? INTERACTIVE_TEMPLATES[0];
  const latestStory = stories?.[0];
  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    interactiveApi.listAllStories().then(result => {
      if (!cancelled) setStories(result.stories);
    }).catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [reload]);

  function open(_owner: string, id: string, play = false) {
    onOpenStory(id, play);
  }
  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      pushToast(error instanceof Error ? error.message : hub.operationFailed, 'error');
    } finally {
      setBusy(false);
    }
  }
  function create(body: Parameters<typeof interactiveApi.createStory>[1]) {
    void run(async () => {
      const { story } = await interactiveApi.createStory('local', body);
      onChanged?.();
      onOpenStory(story.id);
    });
  }
  const myStoriesSection = (loadError || (stories && stories.length > 0)) && (
    <section className="otv-ig-stack">
      <h2>{hub.myFilms}</h2>
      <div className="otv-ig-library" data-testid="interactive-story-list" style={grid}>
        {loadError ? (
          <Button variant="outline" onClick={() => setReload(reload + 1)}>{hub.loadFailed}</Button>
        ) : stories?.map(item => (
          <article key={`${item.projectId}:${item.id}`} className="otv-ig-card" style={panel} data-testid={`interactive-story-${item.id}`}>
            <small>{item.projectName ?? item.projectId}</small>
            <h3>{item.title}</h3>
            <span>{hub.filmStats(item)}</span>
            <span style={row}>
              <Badge dot variant={item.publishable ? 'success' : 'warning'} />
              {item.publishable ? hub.ready
                : item.errorCount ? hub.issues(item.errorCount) : hub.reviewNeeded}
            </span>
            <div style={row}>
              <Button size="sm" disabled={busy} onClick={() => open(item.projectId, item.id)}>{hub.edit}</Button>
              <Button size="sm" variant="secondary" icon={<RiPlayFill />} disabled={busy} data-testid={`interactive-play-${item.id}`}
                onClick={() => open(item.projectId, item.id, true)}>{hub.playNow}</Button>
              <IconButton variant="ghost" icon={<RiDeleteBinLine />} disabled={busy} aria-label={hub.deleteFilm}
                data-testid={`interactive-delete-${item.id}`} onClick={() => {
                  if (!window.confirm(hub.confirmDelete(item.title))) return;
                  void run(async () => {
                    await interactiveApi.deleteStory('local', item.id);
                    onChanged?.();
                    setStories(previous => previous?.filter(story => story.id !== item.id));
                  });
                }} />
            </div>
          </article>
        ))}
      </div>
    </section>
  );
  return (
    <div className="otv-ig-hub" data-testid="interactive-hub">
      <header className="otv-ig-hub-hero" aria-labelledby="otv-ig-hub-title">
        <div className="otv-ig-poster-strip" aria-hidden>
          <div className="otv-ig-poster-track" style={{ '--poster-count': HUB_POSTERS.length } as CSSProperties}>
            {[0, 1].map(copy => (
              <div className="otv-ig-poster-set" key={copy}>
                {HUB_POSTERS.map(({ name, focus }) => (
                  <img
                    key={name}
                    src={stillUrl(name)}
                    style={{ objectPosition: focus }}
                    alt=""
                    decoding="async"
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="otv-ig-hub-intro">
          <h1 id="otv-ig-hub-title">{hub.title}</h1>
          <p>{hub.subtitle}</p>
        </div>
        <div className="otv-ig-hub-actions">
          {latestStory && (
            <Button icon={<RiEditLine />} data-testid="interactive-resume-latest" disabled={busy}
              onClick={() => open(latestStory.projectId, latestStory.id)}>
              {hub.resume(latestStory.title)}
            </Button>
          )}
          <Button variant={latestStory ? 'secondary' : 'primary'} icon={<RiPlayFill />} data-testid="interactive-create-featured"
            disabled={busy} onClick={() => create({ mode: 'template', templateId: featured.id })}>
            {hub.tryFeatured}
          </Button>
          <Button variant="secondary" icon={<RiAddLine />} data-testid="interactive-create-blank"
            disabled={busy} onClick={() => create({ mode: 'blank' })}>{hub.newBlank}</Button>
          <Button variant="secondary" onClick={() => scriptPanel.current?.querySelector('textarea')?.focus()}>
            {hub.importScript}
          </Button>
          <Button variant="secondary" onClick={() => canvasPanel.current?.scrollIntoView({ block: 'center' })}>
            {hub.importCanvas}
          </Button>
        </div>
      </header>
      <div className="otv-ig-hub-body">
        {myStoriesSection}
        <TemplateLibrary zh={zh} busy={busy} onCreate={templateId => create({ mode: 'template', templateId })} />
        <Divider />
        <div style={grid}>
          <section ref={canvasPanel} className="otv-ig-card" style={panel}>
            <h3>{hub.importExisting}</h3>
            <SelectDropdown
              testId="interactive-project"
              variant="outline"
              size="sm"
              ariaLabel={hub.selectProject}
              placeholder={hub.noProjects}
              disabled
              value="local"
              style={{ width: '100%' }}
              options={[{ value: 'local', label: projectName || hub.untitled }]}
              onValueChange={() => undefined}
            />
            <SelectDropdown
              testId="interactive-canvas"
              variant="outline"
              size="sm"
              ariaLabel={hub.projectCanvas}
              placeholder={hub.noCanvases}
              disabled
              value="default"
              style={{ width: '100%' }}
              options={[{ value: 'default', label: 'Default' }]}
              onValueChange={() => undefined}
            />
            <Button data-testid="interactive-import-canvas" disabled={busy} onClick={() => void run(async () => {
              const { story } = await interactiveApi.importFromCanvas('local', {});
              onChanged?.();
              onOpenStory(story.id);
            })}>{hub.importCreate}</Button>
          </section>
          <section ref={scriptPanel} className="otv-ig-card" style={panel}>
            <ScriptImport zh={zh} busy={busy} onImport={(scriptText, title) => create({ mode: 'script', scriptText, title })} />
          </section>
        </div>
      </div>
    </div>
  );
}

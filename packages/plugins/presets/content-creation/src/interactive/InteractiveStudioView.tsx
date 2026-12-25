import type { ContentCreationPluginRuntime } from '../plugin/runtime';
import { getInteractiveStudioCopy } from './i18n/studio';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Button } from './ig-ui';
import { IconButton } from './ig-ui';
import { Badge } from './ig-ui';
import { Divider } from './ig-ui';
import {
  Dropdown, DropdownContent, DropdownGroup, DropdownGroupLabel, DropdownItem,
  DropdownSeparator, DropdownSub, DropdownSubTrigger, DropdownTrigger,
} from './ig-ui';
import { RiAddLine } from './ig-icons';
import { RiArrowDownSLine } from './ig-icons';
import { RiArrowLeftSLine } from './ig-icons';
import { RiAspectRatioLine } from './ig-icons';
import { RiCheckLine } from './ig-icons';
import { RiClapperboardLine } from './ig-icons';
import { RiDownloadLine } from './ig-icons';
import { RiFileTextLine } from './ig-icons';
import { RiFilmLine } from './ig-icons';
import { RiHomeLine } from './ig-icons';
import { RiImageAddLine } from './ig-icons';
import { RiLayoutGridLine } from './ig-icons';
import { RiMoreLine } from './ig-icons';
import { RiPencilLine } from './ig-icons';
import { RiSaveLine } from './ig-icons';
import { RiSparklingLine } from './ig-icons';
import { RiUploadLine } from './ig-icons';
import { RiVideoAddLine } from './ig-icons';
import { getStoryNodeProductionStage } from './engine';
import { INTERACTIVE_TEMPLATES } from './templates';
import { validateInteractiveStory } from './validator';
import type {
  InteractiveExportOptions, InteractiveStoryDocument, InteractiveStorySummary, MediaSwapReport,
  PlaySessionState, SimulationResult, StoryNodeGenerateRequest, StoryVariableMap, ValidationReport,
} from './types';
import { interactiveApi, InteractiveExportBlockedError } from './api-bridge';
import { createLocalSaveQueue } from './local-save-queue';
import type { AssetItem } from './production-models';
import { InteractivePlayer, type InteractivePlayerHandle } from './InteractivePlayer';
import { InteractiveDebuggerPanel } from './InteractiveDebuggerPanel';
import { ScriptImport } from './InteractiveHubView';
import { StoryGraphCanvas } from './StoryGraphCanvas';
import { StoryNodeInspector } from './StoryNodeInspector';
import { StoryVariablesAndDiagnostics } from './StoryVariablesAndDiagnostics';

export interface InteractiveStudioViewProps {
  runtime: ContentCreationPluginRuntime;
  cwd?: string | null;
  projectName: string;
  zh: boolean;
  initialStoryId?: string;
  initialMode?: 'edit' | 'split' | 'play';
  onOpenStory?: (storyId: string) => void;
  onOpenHub?: () => void;
  onBackToCanvas?: () => void;
}

interface StudioProps extends InteractiveStudioViewProps {
  onOpenStory: (storyId: string) => void;
}

type Mode = 'edit' | 'split' | 'play';
type Story = InteractiveStoryDocument;
type Format = InteractiveExportOptions['format'];
const row: CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--od-space-8)' };
const stack: CSSProperties = { display: 'grid', gap: 'var(--od-space-12)', alignContent: 'start' };
const scroll: CSSProperties = { minHeight: 0, minWidth: 0, overflow: 'auto' };

function ExportIssues({ report, zh, onFocus, onRetry, onClose }: {
  report: ValidationReport;
  zh: boolean;
  onFocus: (nodeId?: string) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { studio } = getInteractiveStudioCopy(zh);
  const dialog = useRef<HTMLDialogElement>(null);
  const [allow, setAllow] = useState(false);
  const errors = report.issues.filter(issue => issue.severity === 'error');
  const hasPlaceholderIssue = errors.some(issue => issue.code === 'unconfirmed_placeholder');
  const canAllowPlaceholders = !report.budgetExceeded && hasPlaceholderIssue
    && errors.every(issue => issue.code === 'unconfirmed_placeholder');
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} className="otv-ig-export-dialog" data-testid="interactive-export-blocked" onCancel={onClose}
      style={{ background: 'var(--otv-surface-1)', color: 'var(--otv-text-1)', width: 'min(560px, 90vw)',
        maxHeight: '80dvh', overflow: 'auto', border: '1px solid var(--otv-border)', borderRadius: 'var(--otv-radius-lg)' }}>
      <div style={stack}>
        <h2>{studio.resolveIssues}</h2>
        {report.budgetExceeded && <p>{studio.budgetExceeded}</p>}
        {report.issues.map(issue => (
          <div key={issue.id}>
            <strong>{issue.message}</strong>
            <p>{issue.fixHint}</p>
            <Button size="sm" variant="outline" onClick={() => onFocus(issue.nodeId)}>{studio.locate}</Button>
          </div>
        ))}
        {canAllowPlaceholders && (
          <label><input type="checkbox" data-testid="interactive-allow-placeholders" checked={allow}
            onChange={event => setAllow(event.target.checked)} /> {studio.allowPlaceholders}</label>
        )}
        <div style={row}>
          {canAllowPlaceholders && <Button disabled={!allow} onClick={onRetry}>{studio.exportAgain}</Button>}
          <Button variant="secondary" onClick={onClose}>{studio.cancel}</Button>
        </div>
      </div>
    </dialog>
  );
}

export function InteractiveStudioView(props: InteractiveStudioViewProps) {
  const [storyId, setStoryId] = useState(props.initialStoryId);
  useEffect(() => setStoryId(props.initialStoryId), [props.initialStoryId]);
  const openStory = (id: string) => {
    setStoryId(id);
    props.onOpenStory?.(id);
  };
  return <Studio key={storyId ?? ''} {...props} initialStoryId={storyId} onOpenStory={openStory} />;
}

function Studio({ runtime, cwd, zh, initialStoryId, initialMode, onOpenStory, onOpenHub, onBackToCanvas }: StudioProps) {
  const projectId = 'local';
  const { studio } = getInteractiveStudioCopy(zh);
  const locale = zh ? 'zh-CN' : 'en-US';
  const saves = useMemo(() => createLocalSaveQueue(), []);
  const pushToast = (message: string, _tone?: string) => runtime.notify(message);
  const [projectAssets, setProjectAssets] = useState<AssetItem[]>([]);
  const [stories, setStories] = useState<InteractiveStorySummary[]>([]);
  const [story, setStory] = useState<Story | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const manifestFile = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState<'saved' | 'pending' | 'failed'>('saved');
  const [mode, setMode] = useState<Mode>(initialMode ?? 'edit');
  const [selected, selectNode] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'basic' | 'media'>('basic');
  const [productionOpen, setProductionOpen] = useState(0);
  const [generatingNodeId, setGeneratingNodeId] = useState<string | null>(null);
  const [batchTarget, setBatchTarget] = useState<'image' | 'video'>();
  const [debug, setDebug] = useState<{ start?: string; variables?: StoryVariableMap; key: number }>({ key: 0 });
  const [session, setSession] = useState<PlaySessionState | null>(null);
  const player = useRef<InteractivePlayerHandle>(null);
  const [swap, setSwap] = useState<MediaSwapReport | null>(null);
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [blocked, setBlocked] = useState<{ format: Format; report: ValidationReport }>();
  const [showScript, setShowScript] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const latest = useRef<Story | null>(null);
  const mounted = useRef(true);
  const generationAbort = useRef<AbortController | null>(null);
  const validation = useMemo(() => story && validateInteractiveStory(story, { strictMedia: true }), [story]);
  const featured = INTERACTIVE_TEMPLATES.find(item => item.featured) ?? INTERACTIVE_TEMPLATES[0];
  const saveKey = `interactive:${projectId}:${story?.id}`;
  const stages = story?.nodes.map(getStoryNodeProductionStage) ?? [];
  const storyboardCount = stages.filter(stage => stage !== 'draft').length;
  const videoCount = stages.filter(stage => stage === 'video').length;
  const node = story?.nodes.find(item => item.id === selected) ?? null;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    async function load() {
      const result = await interactiveApi.listProjectStories(projectId);
      if (cancelled) return;
      setStories(result.stories);
      const id = initialStoryId ?? result.stories[0]?.id;
      if (!id) return;
      const response = await interactiveApi.getStory(projectId, id);
      if (cancelled) return;
      latest.current = response.story;
      setStory(response.story);
      setSelected(response.story.startNodeId);
    }
    void load().catch(error => {
      if (!cancelled) setLoadError(String(error));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [projectId, initialStoryId, reload, saves]);

  function refreshProjectAssets() {
    if (!cwd) return Promise.resolve();
    return runtime.workspace.load(cwd).then(project => {
      if (!mounted.current) return;
      setProjectAssets(project.assets.map(asset => ({
        id: asset.id,
        name: asset.name,
        kind: asset.kind,
        projectId: 'local',
        relativePath: asset.filePath ?? asset.blobId,
        url: asset.previewUrl,
        durationSec: asset.duration,
      })));
    }).catch(() => undefined);
  }

  useEffect(() => {
    void refreshProjectAssets();
  }, [cwd]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generationAbort.current?.abort();
      generationAbort.current = null;
      if (latest.current) {
        void saves.flush(`interactive:${projectId}:${latest.current.id}`);
      }
    };
  }, [projectId, saves]);

  function setSelected(id: string | null) {
    selectNode(id);
    if (id !== selected) setInspectorTab('basic');
  }
  function openNodeProduction(nodeId: string) {
    selectNode(nodeId);
    setInspectorTab('media');
    // Reopen production even after manually switching tabs on the same scene.
    setProductionOpen(previous => previous + 1);
    if (mode !== 'edit') switchMode('edit');
  }
  function apply(next: Story) {
    latest.current = next;
    setStory(next);
    setSimulation(null);
    setSwap(null);
  }
  function edit(next: Story) {
    if (busy) return;
    apply(next);
    setSaving('pending');
    const key = `interactive:${projectId}:${next.id}`;
    saves.enqueue(key, async () => {
      try {
        const result = await interactiveApi.saveStory(projectId, next.id, next);
        if (latest.current !== next) return;
        latest.current = result.story;
        setStory(result.story);
        setSaving('saved');
      } catch (error) {
        if (latest.current === next) {
          setSaving('failed');
          pushToast(studio.saveFailed, 'error');
        }
        throw error;
      }
    });
  }
  async function run(operation: () => Promise<void> | void) {
    if (busy) return;
    if (saving === 'failed' && story) edit(story);
    setBusy(true);
    try {
      await saves.flush(saveKey);
      if (saves.hasUnsavedChanges(saveKey)) return;
      await operation();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (!mounted.current) return;
      if ((error as { notified?: boolean } | null)?.notified) return;
      pushToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function open(id: string) {
    onOpenStory(id);
  }
  function importManifest(file: File) {
    void run(async () => {
      const text = await file.text();
      let manifest: unknown;
      try {
        manifest = JSON.parse(text);
      } catch {
        throw new Error(studio.invalidFile);
      }
      const result = await interactiveApi.importInteractiveManifest(projectId, { manifest });
      open(result.story.id);
    });
  }
  function renderVideos(nodeId?: string) {
    return run(async () => {
      if (!story) return;
      setRendering(true);
      try {
        const result = nodeId
          ? await interactiveApi.renderInteractiveVideos(projectId, story.id, { nodeIds: [nodeId] })
          : await interactiveApi.renderInteractiveVideos(projectId, story.id);
        apply(result.story);
        void refreshProjectAssets();
        const rendered = result.renderedNodeIds.length;
        const skipped = result.skippedNodeIds.length;
        pushToast(studio.rendered(rendered, skipped), 'success');
      } finally {
        setRendering(false);
      }
    });
  }
  function generateNodeMedia(req: StoryNodeGenerateRequest) {
    return run(async () => {
      if (!story) return;
      const controller = new AbortController();
      generationAbort.current = controller;
      setGeneratingNodeId(req.nodeId);
      try {
        const result = await interactiveApi.generateNodeMedia(projectId, story.id, req, controller.signal);
        if (!mounted.current || controller.signal.aborted) return;
        apply(result.story);
        setSwap(result.report);
        void refreshProjectAssets();
        const output = req.target === 'image' ? studio.frame : studio.video;
        const note = result.usedParentLastFrame ? studio.continued : '';
        pushToast(studio.generated(output, note), 'success');
      } finally {
        if (generationAbort.current === controller) generationAbort.current = null;
        if (mounted.current) setGeneratingNodeId(null);
      }
    });
  }
  function batchGenerate(target: 'image' | 'video') {
    return run(async () => {
      if (!story) return;
      const controller = new AbortController();
      generationAbort.current = controller;
      setBatchTarget(target);
      try {
        const result = await interactiveApi.batchGenerateMedia(projectId, story.id, {
          target, onlyMissing: true, inheritParentLastFrame: true, useCastReferences: true,
        }, controller.signal);
        if (!mounted.current || controller.signal.aborted) return;
        apply(result.story);
        void refreshProjectAssets();
        const generated = result.generatedNodeIds.length;
        const skipped = result.skippedNodeIds.length;
        const failed = result.failedNodes.length;
        pushToast(studio.batchResult(generated, skipped, failed), failed ? 'warning' : 'success');
      } finally {
        if (generationAbort.current === controller) generationAbort.current = null;
        if (mounted.current) setBatchTarget(undefined);
      }
    });
  }
  function linkNodeToCanvas(nodeId: string, nodeType: 'image' | 'video' = 'video') {
    return run(async () => {
      if (!story) return;
      const result = await interactiveApi.linkNodeToCanvas(projectId, story.id, { nodeId, canvasId: undefined, nodeType });
      if (!mounted.current) return;
      apply(result.story);
      onBackToCanvas?.();
    });
  }
  function syncNodeFromCanvas(nodeId: string) {
    return run(async () => {
      if (!story) return;
      const result = await interactiveApi.syncNodeFromCanvas(projectId, story.id, { nodeId });
      apply(result.story);
      if (result.report) setSwap(result.report);
      if (result.synced) void refreshProjectAssets();
      pushToast(result.synced ? studio.synced
        : studio.noNewOutput, result.synced ? 'success' : 'info');
    });
  }
  function create(input: Parameters<typeof interactiveApi.createStory>[1] | { mode: 'canvas' }) {
    void run(async () => {
      const response = input.mode === 'canvas'
        ? await interactiveApi.importFromCanvas(projectId, {})
        : await interactiveApi.createStory(projectId, { ...input });
      open(response.story.id);
    });
  }
  function launch(start?: string, variables?: StoryVariableMap) {
    setSession(null);
    setDebug(previous => ({ start, variables, key: previous.key + 1 }));
    setMode('split');
  }
  function switchMode(next: Mode) {
    setShowScript(false);
    setShowIssues(false);
    if (next === 'split') launch();
    else {
      setMode(next);
    }
  }
  function focusIssue(id?: string) {
    setBlocked(undefined);
    setMode('edit');
    if (id) setSelected(id);
    setShowIssues(!id);
  }
  function exportFilm(format: Format, allowPlaceholders = false) {
    if (!story) return;
    setBlocked(undefined);
    void run(async () => {
      try {
        const result = await interactiveApi.exportStory(projectId, story.id, { format, allowPlaceholders });
        if ((result as { savedByHost?: boolean }).savedByHost) return;
        const url = URL.createObjectURL(result.blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = result.filename;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        if (!(error instanceof InteractiveExportBlockedError)) throw error;
        setBlocked({ format, report: error.validation });
      }
    });
  }
  function duplicate(id: string) {
    const original = story?.nodes.find(item => item.id === id);
    if (!original || !story) return;
    const copy = structuredClone(original);
    copy.id = crypto.randomUUID();
    copy.title += studio.copySuffix;
    let index = 1;
    do { copy.code = `${original.code}-${index++}`; } while (story.nodes.some(item => item.code === copy.code));
    do { copy.position.y += 300; } while (story.nodes.some(item =>
      Math.abs(item.position.x - copy.position.x) < 240 && Math.abs(item.position.y - copy.position.y) < 230));
    if (copy.ending) copy.ending.id = crypto.randomUUID();
    for (const choice of copy.choices) {
      const next = crypto.randomUUID();
      if (copy.choiceTrigger?.timeoutChoiceId === choice.id) copy.choiceTrigger.timeoutChoiceId = next;
      const zone = copy.branchInteraction?.zones?.find(item => item.choiceId === choice.id);
      if (zone) zone.choiceId = next;
      choice.id = next;
    }
    for (const event of copy.events) {
      event.id = crypto.randomUUID();
      if (event.branches) {
        for (const branch of event.branches) branch.id = crypto.randomUUID();
      }
    }
    if (copy.subtitles) {
      for (const line of copy.subtitles) line.id = crypto.randomUUID();
    }
    edit({ ...story, nodes: [...story.nodes, copy] });
    setSelected(copy.id);
  }
  function remove(id: string) {
    if (!story || !window.confirm(studio.confirmDelete)) return;
    const nodes = story.nodes.filter(item => item.id !== id);
    edit({ ...story, nodes, startNodeId: story.startNodeId === id ? nodes[0]?.id ?? '' : story.startNodeId });
    setSelected(nodes[0]?.id ?? null);
  }

  const back = () => void run(() => {
    onBackToCanvas?.();
  });
  const script = <ScriptImport zh={zh} busy={busy} onImport={(scriptText, title) => create({ mode: 'script', scriptText, title })} />;
  const importCanvas = (
    <Button disabled={busy} size="sm" variant="secondary" data-testid="studio-import-canvas" icon={<RiFilmLine />}
      onClick={() => create({ mode: 'canvas' })}>{studio.importCanvas}</Button>
  );
  const importJson = (
    <Button size="sm" variant="secondary" disabled={busy} icon={<RiUploadLine />} data-testid="studio-import-manifest"
      title={studio.importFileTitle} onClick={() => manifestFile.current?.click()}>
      {studio.importFile}
    </Button>
  );
  const blank = <Button size="sm" disabled={busy} variant="outline" icon={<RiAddLine />} data-testid="studio-new-blank"
    onClick={() => create({ mode: 'blank' })}>{studio.newBlank}</Button>;
  const modes = { edit: studio.edit, split: studio.split, play: studio.play };
  const saveLabel = studio.saveStatus;
  const issues = validation?.issues.filter(issue => issue.severity === 'error') ?? [];
  const producing = Boolean(batchTarget || rendering);
  const fixTiming = (id: string) => run(async () => {
    if (story) apply((await interactiveApi.fixNodeTiming(projectId, story.id, id)).story);
  });
  const graph = story && <StoryGraphCanvas story={story} locale={locale} validation={validation}
    selectedNodeId={selected} activePlayNodeId={mode === 'split' ? session?.currentNodeId : undefined}
    onProduceNode={openNodeProduction} generatingNodeId={generatingNodeId}
    onChangeStory={edit} onPlayFromNode={launch} onSelectNode={setSelected} />;
  return (
    <section className="otv-ig-studio" data-testid="interactive-studio" data-mode={mode}
      style={{ minWidth: 0, minHeight: 0, height: '100%', flex: 1, display: 'flex', flexDirection: 'column' }}>
      <input type="file" hidden accept=".json,application/json" ref={manifestFile} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) importManifest(file);
      }} />
      <header className="otv-ig-topbar">
        <div className="otv-ig-topbar-left">
          <Button size="sm" variant="ghost" icon={<RiArrowLeftSLine size={16} />} disabled={busy} onClick={() => back()}>
            {studio.canvas}
          </Button>
          <Divider orientation="vertical" />
          {renaming && story ? (
            <input autoFocus className="otv-ig-input otv-ig-rename-input" aria-label={studio.filmTitle}
              data-testid="studio-title" value={story.title} disabled={busy}
              onChange={event => edit({ ...story, title: event.target.value })}
              onBlur={() => setRenaming(false)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === 'Escape') setRenaming(false); }} />
          ) : (
            <Dropdown>
              <DropdownTrigger render={
                <Button size="sm" variant="ghost" className="otv-ig-story-trigger" disabled={busy || loading}
                  data-testid="studio-story-select">
                  <span className="otv-ig-ellipsis">{story?.title ?? studio.title}</span>
                  <RiArrowDownSLine size={14} aria-hidden />
                </Button>
              } />
              <DropdownContent placement="bottom-start" positionerClassName="otv-od-positioner">
                {!!stories.length && <>
                  <DropdownGroup>
                    <DropdownGroupLabel>{studio.projectFilms}</DropdownGroupLabel>
                    {stories.map(item => (
                      <DropdownItem key={item.id} icon={item.id === story?.id ? <RiCheckLine size={14} /> : undefined}
                        onClick={() => void run(() => open(item.id))}>
                        {item.id === story?.id ? story.title : item.title}
                      </DropdownItem>
                    ))}
                  </DropdownGroup>
                  <DropdownSeparator />
                </>}
                {story && <DropdownItem icon={<RiPencilLine size={14} />} onClick={() => setRenaming(true)}>
                  {studio.rename}
                </DropdownItem>}
                <DropdownGroup>
                  <DropdownGroupLabel>{studio.newAndImport}</DropdownGroupLabel>
                  <DropdownItem icon={<RiAddLine size={14} />} data-testid="studio-new-blank" onClick={() => create({ mode: 'blank' })}>
                    {studio.newFilm}
                  </DropdownItem>
                  <DropdownSub>
                    <DropdownSubTrigger icon={<RiLayoutGridLine size={14} />} data-testid="studio-template">
                      {studio.fromTemplate}
                    </DropdownSubTrigger>
                    <DropdownContent placement="right-start" positionerClassName="otv-od-positioner">
                      {INTERACTIVE_TEMPLATES.map(template => (
                        <DropdownItem key={template.id} onClick={() => create({ mode: 'template', templateId: template.id })}>
                          {template.title}
                        </DropdownItem>
                      ))}
                    </DropdownContent>
                  </DropdownSub>
                  <DropdownItem icon={<RiFilmLine size={14} />} data-testid="studio-import-canvas" onClick={() => create({ mode: 'canvas' })}>
                    {studio.fromCanvas}
                  </DropdownItem>
                  <DropdownItem icon={<RiFileTextLine size={14} />} onClick={() => { setMode('edit'); setShowScript(v => !v); }}>
                    {studio.importScript}
                  </DropdownItem>
                  <DropdownItem icon={<RiUploadLine size={14} />} data-testid="studio-import-manifest"
                    onClick={() => manifestFile.current?.click()}>
                    {studio.importFilm}
                  </DropdownItem>
                </DropdownGroup>
              </DropdownContent>
            </Dropdown>
          )}
        </div>

        <div className="otv-ig-topbar-center">
          {story && (
            <div className="otv-ig-segmented" role="group" aria-label={studio.mode}>
              {(['edit', 'split', 'play'] as const).map(item => (
                <Button key={item} size="xs" variant="plain" data-testid={`studio-mode-${item}`}
                  aria-pressed={mode === item} disabled={busy} onClick={() => switchMode(item)}>
                  {modes[item]}
                </Button>
              ))}
            </div>
          )}
        </div>

        <div className="otv-ig-topbar-right">
          {story && <>
            {mode !== 'play' && <>
              {saving !== 'saved' && (
                <span role="status" className="otv-ig-save-hint" data-testid="studio-save-status">{saveLabel[saving]}</span>
              )}
              <Button size="sm" variant="ghost" data-testid="studio-validation"
                title={saveLabel[saving]} onClick={() => { setMode('edit'); setShowIssues(!showIssues); }}>
                <Badge dot variant={validation?.valid ? 'success' : 'warning'} />
                {validation?.budgetExceeded ? studio.partial
                  : issues.length ? studio.issues(issues.length) : studio.valid}
              </Button>
              <Dropdown>
                <DropdownTrigger render={
                  <Button size="sm" variant="secondary" icon={<RiSparklingLine size={14} />} disabled={busy || !stages.length}
                    loading={producing} data-testid="studio-batch-produce">
                    {producing ? studio.producing : studio.produce}
                    <RiArrowDownSLine size={13} aria-hidden />
                  </Button>
                } />
                <DropdownContent placement="bottom-end" positionerClassName="otv-od-positioner">
                  <DropdownGroup>
                    <DropdownGroupLabel data-testid="studio-production-progress">
                      {studio.progress(storyboardCount, videoCount, stages.length)}
                    </DropdownGroupLabel>
                    <DropdownItem icon={<RiImageAddLine size={14} />} onClick={() => void batchGenerate('image')}>
                      {studio.missingFrames}
                    </DropdownItem>
                    <DropdownItem icon={<RiSparklingLine size={14} />} onClick={() => void batchGenerate('video')}>
                      {studio.missingVideos}
                    </DropdownItem>
                  </DropdownGroup>
                  <DropdownSeparator />
                  <DropdownItem icon={<RiVideoAddLine size={14} />} data-testid="studio-render-videos"
                    onClick={() => void renderVideos()}>
                    {studio.renderPreviews}
                  </DropdownItem>
                </DropdownContent>
              </Dropdown>
            </>}
            <Dropdown>
              <DropdownTrigger render={
                <Button size="sm" variant="primary" icon={<RiDownloadLine size={14} />} disabled={busy}>
                  {studio.export}
                  <RiArrowDownSLine size={13} aria-hidden />
                </Button>
              } />
              <DropdownContent placement="bottom-end" positionerClassName="otv-od-positioner">
                <DropdownItem icon={<RiDownloadLine size={14} />} data-testid="studio-export-html"
                  onClick={() => exportFilm('html')}>
                  {studio.exportHtml}
                </DropdownItem>
                <DropdownItem icon={<RiDownloadLine size={14} />} data-testid="studio-export-zip"
                  onClick={() => exportFilm('zip')}>
                  {studio.exportZip}
                </DropdownItem>
              </DropdownContent>
            </Dropdown>
            <Dropdown>
              <DropdownTrigger render={
                <IconButton size="sm" variant="ghost" disabled={busy} icon={<RiMoreLine size={16} />}
                  aria-label={studio.moreActions} />
              } />
              <DropdownContent placement="bottom-end" positionerClassName="otv-od-positioner">
                <DropdownItem icon={<RiAspectRatioLine size={14} />} data-testid="studio-aspect"
                  shortcut={story.aspectRatio}
                  onClick={() => edit({ ...story, aspectRatio: story.aspectRatio === '16:9' ? '9:16' : '16:9' })}>
                  {studio.aspectRatio}
                </DropdownItem>
                <DropdownItem icon={<RiSaveLine size={14} />} data-testid="studio-save"
                  onClick={() => void run(() => pushToast(studio.saved, 'success'))}>
                  {studio.saveNow}
                </DropdownItem>
                <DropdownSeparator />
                <DropdownItem icon={<RiClapperboardLine size={14} />} onClick={() => back()}>
                  {studio.storyboard}
                </DropdownItem>
                <DropdownItem icon={<RiHomeLine size={14} />} onClick={() => onOpenHub?.()}>
                  {studio.hub}
                </DropdownItem>
              </DropdownContent>
            </Dropdown>
          </>}
        </div>
      </header>
      {loading ? <p>{studio.loading}</p> : loadError ? (
        <div role="alert">{loadError} <Button onClick={() => setReload(reload + 1)}>{studio.retry}</Button></div>
      ) : !story ? (
        <div className="otv-ig-empty" data-testid="studio-empty"
          style={{ ...stack, ...scroll, maxWidth: 660, margin: 'auto', padding: 'var(--od-space-24)' }}>
          <h2>{studio.start}</h2>
          {importCanvas}
          {importJson}
          <Button data-testid="studio-create-featured" disabled={busy} onClick={() => create({ mode: 'template', templateId: featured.id })}>
            {studio.tryFeatured}
          </Button>
          {blank}
          <Divider />
          {script}
        </div>
      ) : <>
        {showScript && mode === 'edit' && script}
        {showIssues && mode === 'edit' && <div data-testid="studio-issues" role="region" style={{ ...scroll, maxHeight: '22dvh' }}>
          {validation?.budgetExceeded && <p>{studio.budgetExceeded}</p>}
          {!issues.length && validation?.valid && <p>{studio.noIssues}</p>}
          {issues.map(issue => <div key={issue.id}>
            <Button variant="ghost" size="sm" onClick={() => focusIssue(issue.nodeId)}>{issue.message} · {issue.fixHint}</Button>
          </div>)}
        </div>}
        {mode === 'edit' ? (
          <div className="otv-ig-workspace" data-testid="studio-editor" inert={busy}
            style={{ ...scroll, flex: 1, display: 'grid', gridTemplateColumns: 'minmax(min(230px, 25%), 21%) minmax(0, 1fr) minmax(min(290px, 33%), 26%)', gridTemplateRows: 'minmax(300px, 1fr)' }}>
            <StoryVariablesAndDiagnostics projectAssets={projectAssets} story={story} locale={locale} validation={validation} simulation={simulation}
              simulating={simulating} onChangeStory={edit} onFocusNode={setSelected} onFixTiming={fixTiming} onPlayPath={launch}
              onRunFullSimulation={() => run(async () => {
                setSimulating(true);
                try {
                  const result = await interactiveApi.simulateStory(projectId, story.id, { enumerateAll: true });
                  setSimulation(result.simulation);
                } finally {
                  setSimulating(false);
                }
              })} />
            {graph}
            <StoryNodeInspector key={`${selected}:${productionOpen}`} initialTab={inspectorTab}
              generating={generatingNodeId === selected} onGenerateNodeMedia={generateNodeMedia}
              onLinkNodeToCanvas={linkNodeToCanvas} onSyncNodeFromCanvas={syncNodeFromCanvas}
              story={story} node={node} validation={validation} locale={locale}
              projectAssets={projectAssets ?? []} lastSwapReport={swap} onChangeStory={edit}
              onRenderNodeVideo={renderVideos}
              onPlayFromNode={launch} onDuplicateNode={duplicate} onDeleteNode={remove} onFixTiming={fixTiming}
              onSwapMedia={(id, media) => run(async () => {
                const result = await interactiveApi.swapNodeMedia(projectId, story.id, id, media);
                apply(result.story);
                setSwap(result.report);
              })} onRevertMedia={id => run(async () => apply((await interactiveApi.revertNodeMedia(projectId, story.id, id)).story))} />
          </div>
        ) : mode === 'split' ? (
          <div className="otv-ig-split" data-testid="studio-split"
            style={{ ...scroll, flex: 1, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gridTemplateRows: 'minmax(300px, 1fr)' }}>
            {graph}
            <div style={scroll}>
              <InteractivePlayer ref={player} story={story} mode="author_debug" sessionKey={String(debug.key)}
                initialStartNodeId={debug.start} initialVariables={debug.variables} locale={locale}
                onSessionChange={next => setSession(previous => previous?.nextSeq === next.nextSeq && previous.status === next.status ? previous : next)} />
              {session && <InteractiveDebuggerPanel story={story} session={session} onLaunchDebug={launch}
                onRewindNode={id => player.current?.rewind(id)} locale={locale} />}
            </div>
          </div>
        ) : (
          <InteractivePlayer story={story} mode="player" locale={locale} onExit={() => switchMode('edit')} />
        )}
        {blocked && <ExportIssues report={blocked.report} zh={zh} onFocus={focusIssue}
          onClose={() => setBlocked(undefined)} onRetry={() => exportFilm(blocked.format, true)} />}
      </>}
    </section>
  );
}

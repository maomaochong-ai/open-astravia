import { INTERACTIVE_SCHEMA_VERSION, type InteractiveStoryDocument } from "./types";

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/**
 * The runtime script evaluates conditions/effects with the same semantics as `engine.ts`
 * (single-variable comparisons and set/add/sub/toggle effects).
 */
export function exportStoryHtml(story: InteractiveStoryDocument, locale = "zh-CN"): string {
	const zh = locale.toLowerCase().startsWith("zh");
	const labels = {
		continue: zh ? "继续" : "Continue",
		restart: zh ? "重新开始" : "Restart",
		ended: zh ? "故事结束" : "The story has ended",
		locked: zh ? "条件未满足" : "Condition not met",
	};
	const payload = JSON.stringify({ story, labels }).replace(/</g, "\\u003c");
	const title = escapeHtml(story.title);
	return `<!doctype html>
<html lang="${zh ? "zh-CN" : "en"}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>
  html,body{margin:0;height:100%;background:#0b1120;color:#f4f4f6;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;}
  #ig-root{max-width:860px;margin:0 auto;padding:24px;display:flex;flex-direction:column;gap:16px;min-height:100%;box-sizing:border-box;}
  h1{font-size:22px;margin:0;}
  .ig-media{width:100%;max-height:52vh;object-fit:contain;border-radius:12px;background:#111827;display:block;}
  .ig-media-placeholder{display:flex;align-items:center;justify-content:center;min-height:220px;border:1px dashed #334155;border-radius:12px;color:#94a3b8;font-size:13px;}
  .ig-caption{display:flex;flex-direction:column;gap:6px;}
  .ig-title{font-size:16px;font-weight:600;}
  .ig-summary,.ig-dialogue{font-size:14px;color:#cbd5e1;margin:0;}
  .ig-choices{display:flex;flex-direction:column;gap:10px;}
  .ig-choice,.ig-next{padding:12px 14px;border-radius:10px;border:1px solid #334155;background:#1e293b;color:#f4f4f6;font-size:14px;text-align:left;cursor:pointer;}
  .ig-choice:hover:not(:disabled),.ig-next:hover{background:#273449;border-color:#6366f1;}
  .ig-choice:disabled{opacity:.45;cursor:default;}
  .ig-ended{font-size:14px;color:#94a3b8;}
</style>
</head>
<body>
<div id="ig-root" data-story-id="${escapeHtml(story.id)}"></div>
<script id="ig-data" type="application/json">${payload}</script>
<script>
(function () {
  var data = JSON.parse(document.getElementById('ig-data').textContent);
  var story = data.story;
  var labels = data.labels;
  var root = document.getElementById('ig-root');
  var nodesById = {};
  story.nodes.forEach(function (node) { nodesById[node.id] = node; });
  var state = { nodeId: story.startNodeId, variables: {}, ended: false };
  story.variables.forEach(function (variable) { state.variables[variable.id] = variable.initialValue; });

  function evaluate(group) {
    if (!group || !group.clauses || group.clauses.length === 0) return true;
    var results = group.clauses.map(function (clause) {
      var value = state.variables[clause.variableId];
      if (value === undefined) return false;
      var target = clause.value;
      switch (clause.op) {
        case 'eq': return value === target;
        case 'neq': return value !== target;
        case 'gt': return Number(value) > Number(target);
        case 'gte': return Number(value) >= Number(target);
        case 'lt': return Number(value) < Number(target);
        case 'lte': return Number(value) <= Number(target);
      }
      return false;
    });
    return group.mode === 'any' ? results.some(Boolean) : results.every(Boolean);
  }

  function applyEffects(effects, defs) {
    var byId = {};
    (defs || []).forEach(function (def) { byId[def.id] = def; });
    (effects || []).forEach(function (effect) {
      var def = byId[effect.variableId];
      if (!def) return;
      var current = state.variables[effect.variableId];
      if (current === undefined) current = def.initialValue;
      if (effect.op === 'toggle') { state.variables[effect.variableId] = !(current === true); return; }
      var value = effect.value === undefined ? def.initialValue : effect.value;
      if (effect.op === 'set') {
        state.variables[effect.variableId] = def.type === 'boolean' ? Boolean(value) : Number(value);
      } else if (typeof current === 'number') {
        var delta = Number(value);
        var next = effect.op === 'add' ? current + delta : current - delta;
        if (typeof def.min === 'number') next = Math.max(def.min, next);
        if (typeof def.max === 'number') next = Math.min(def.max, next);
        state.variables[effect.variableId] = next;
      }
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function render() {
    root.innerHTML = '';
    root.appendChild(el('h1', '', story.title || ''));
    var node = nodesById[state.nodeId];
    if (!node) {
      root.appendChild(el('p', 'ig-ended', labels.ended));
      return;
    }
    var media = node.media || {};
    if (media.url) {
      var tag = media.kind === 'video' ? 'video' : 'img';
      var mediaEl = document.createElement(tag);
      mediaEl.className = 'ig-media';
      mediaEl.src = media.url;
      if (tag === 'video') { mediaEl.controls = true; mediaEl.playsInline = true; } else { mediaEl.alt = node.title || ''; }
      root.appendChild(mediaEl);
    } else {
      root.appendChild(el('div', 'ig-media-placeholder', node.title || node.id));
    }
    var caption = el('div', 'ig-caption');
    caption.appendChild(el('div', 'ig-title', node.title || node.id));
    if (node.summary) caption.appendChild(el('p', 'ig-summary', node.summary));
    if (node.dialogue) caption.appendChild(el('p', 'ig-dialogue', (node.speaker ? node.speaker + ': ' : '') + node.dialogue));
    root.appendChild(caption);

    if (state.ended) {
      root.appendChild(el('p', 'ig-ended', labels.ended));
      var restart = el('button', 'ig-next', labels.restart);
      restart.type = 'button';
      restart.addEventListener('click', function () {
        state.nodeId = story.startNodeId;
        state.ended = false;
        story.variables.forEach(function (variable) { state.variables[variable.id] = variable.initialValue; });
        render();
      });
      root.appendChild(restart);
      return;
    }

    var choices = node.choices || [];
    if (choices.length > 0) {
      var list = el('div', 'ig-choices');
      choices.forEach(function (choice) {
        var unlocked = evaluate(choice.condition);
        var button = el('button', 'ig-choice', unlocked ? choice.label : (choice.lockedHint || labels.locked));
        button.type = 'button';
        button.disabled = !unlocked;
        button.addEventListener('click', function () {
          if (!unlocked) return;
          applyEffects(choice.effects, story.variables);
          if (choice.targetNodeId && nodesById[choice.targetNodeId]) state.nodeId = choice.targetNodeId;
          else state.ended = true;
          render();
        });
        list.appendChild(button);
      });
      root.appendChild(list);
    } else if (node.nextNodeId && nodesById[node.nextNodeId]) {
      var next = el('button', 'ig-next', labels.continue);
      next.type = 'button';
      next.addEventListener('click', function () {
        state.nodeId = node.nextNodeId;
        render();
      });
      root.appendChild(next);
    } else {
      state.ended = true;
      root.appendChild(el('p', 'ig-ended', labels.ended));
    }
  }

  render();
})();
</script>
</body>
</html>`;
}

export { INTERACTIVE_SCHEMA_VERSION };

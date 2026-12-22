// App wiring: UI, import/export, project system, shortcuts, assistant execution
import * as THREE from 'three';
import { S, $, $$, on, emit, log, logText, toast, history, job, modal, confirmBox, download, esc, idb, fmtBytes, nextFrame } from './core.js';
import { V, initViewport, setDisplayMode, setTool, viewPreset, frame, colorBoneViz, refreshHeat, pointerRay, attachTC, render, buildBoneViz, boneIndex } from './viewport.js';
import { parseFile, analyze, setModel, backupOriginal, exportGLB, exportOBJ, exportSTL, exportUSDZ, writeBVH, renameToConvention, autoRig, normalizeAll, limitInfluences, mirrorWeights, brushApply, smoothWeightsTopo, weightCmd, wSnap, wRestore, weld, decimate, projectUV, meshStats, extOf, SAN } from './model.js';
import { A, addClip, libCmd, curItem, selectClip, rebuildMixer, frameHook, setPlaying, step, applyTime, drawTimeline, timelineClick, reverseClip, trimClip, speedClip, setInterp, keyBone, deleteKeys, analyzeClip, fixContinuity, smoothClip, loopBlend, groundFix, retarget, drawThumb, stripRig, clipMatchesModel, seqStart, toRest } from './anim.js';
import { validateRig, detectMap, CONVENTIONS } from './bones.js';
import { PR, fillSockets, loadProp, remove as removeProp, attach as attachProp, applyInputs, gizmo } from './props.js';
import { startCamera, startVideo, stopMocap, toggleRecord } from './mocap.js';
import { BE, checkBackend, refreshFiles, initFileUI, upload, runOp, runSelectedOp, sceneInfo, OPS, selectedFiles } from './blender.js';
import { initAI, aiStatus, plan, planSmart, renderPlan } from './ai.js';
import { exportFBX as writeFBX } from './fbx.js';
import { STATES, buildState, repairForState, guessState } from './states.js';
import { TESTS, LAB, runLab, runOne, fixLab, labHTML, paintRegions } from './lab.js';
import { measureClip } from './animqa.js';
import { SR, initSmartRig, suggestMarkers, createRigFromMarkers, poseTest, importRemapSource, retargetAll, fixRemapped, drawGraph } from './smartrig.js';
import { IK, ikStart, ikStop, ikFrame } from './ik.js';
import { AG, initAutoGen, runAutoGen, importAutoGenSource, applyTweaksToLast, normalizeSource, redefineRestPose, footLockClip, loadBmapPreset } from './autogen.js';
import { AGA, initAutoGenAI, runAutoGenAI, runMeshyRig, runHy3DRig, runPresetRig, runReduceSize, buildMeshyRig, buildHy3DRig, buildPresetRig, makeMixamoModel, makeMeshOnlyModel, pairQuads } from './autogenai.js';
import { U, KINDS, restore as restoreRef, setRef, setLocked, verifyRef, setSlot, clearSlot, syncAll, compareToRef, applyResult, showVariant } from './unify.js';

let rigConv = 'mixamo';

// ================= Import =================
async function openBuffer(name, buf, { animOnly = false } = {}) {
  const J = job('Import ' + name);
  try {
    const key = await backupOriginal(name, buf); J.set(0.2, 'parse');
    const { root, animations, format } = await parseFile(name, buf); J.set(0.7);
    const info = analyze(root, name.replace(/\.\w+$/, ''), format);
    const asAnim = S.model && (animOnly || (!info.meshes.length && animations.length));
    if (asAnim) {
      if (!animations.length) throw new Error('File không có animation');
      const rig = stripRig(root); animations.forEach(c => addClip(c, { source: name, rig }));
      J.done(`${animations.length} clip → thư viện`); log(`Nhập ${animations.length} animation từ ${name} (rig nguồn ${rig.bones.length} xương)`, 'o');
      return;
    }
    info.originalKey = key; info.fileSize = buf.byteLength; info.fileName = name; const old = S.model;
    setModel(info); rebuildMixer();
    const rig = { root: info.root, bones: info.bones };
    // Open on Idle (or rest-like) clip, not e.g. Dead, so the imported pose
    // matches the source file; display mode back to Solid = original colours.
    const idleIdx = animations.findIndex(c => /(^|[|_])idle($|[|_])/i.test(c.name));
    animations.forEach((c, i) => addClip(c, { source: name, rig, select: i === (idleIdx >= 0 ? idleIdx : 0) }));
    const dm = $('#dispMode'); if (dm && dm.value !== 'solid') { dm.value = 'solid'; setDisplayMode('solid'); }
    history.push({ label: 'Mở model ' + name, undo: () => { setModel(old); rebuildMixer(); }, redo: () => { setModel(info); rebuildMixer(); } });
    J.done(`${info.meshes.length} mesh, ${info.bones.length} xương, ${animations.length} clip`);
    if (!info.meshes.length && !info.bones.length) toast('File không có mesh/xương hiển thị được', 'err');
  } catch (e) { J.fail(e); toast('Import lỗi: ' + e.message, 'err'); }
}
const openFiles = async (files, opt) => { for (const f of files) await openBuffer(f.name, await f.arrayBuffer(), opt); };
async function loadFromWorkspace(path) { const buf = await (await fetch(BE.url + '/api/files/raw?path=' + encodeURIComponent(path))).arrayBuffer(); await openBuffer(path.split('/').pop(), buf); }

// ================= Model change UI =================
on('model', m => { renderBoneTree(); fillSockets(); rtSrcFill(); renderClips(); });
on('clips', () => { renderClips(); rtSrcFill(); renderSeq(); });
on('clipSel', () => { renderClips(); drawTimeline(); });
on('weights', () => refreshHeat());
on('geometry', () => { setDisplayMode(V.mode); });
on('history', () => { $('#bUndo').disabled = !history.canUndo; $('#bRedo').disabled = !history.canRedo; });
on('boneSelect', b => { S.selBone = b; V.tcTarget = null; $$('#boneTree li').forEach(li => li.classList.toggle('sel', li.dataset.b === b.name)); const li = $(`#boneTree li[data-b="${CSS.escape(b.name)}"]`); li?.scrollIntoView({ block: 'nearest' }); if (V.tool !== 'select') setTool(V.tool); refreshHeat(); drawTimeline(); });

function renderBoneTree() {
  const ul = $('#boneTree'); const M = S.model; if (!M?.bones.length) { ul.innerHTML = '<li class="note">Chưa có xương</li>'; return; }
  const { canon } = detectMap(M.bones.map(b => b.name)); const inv = Object.fromEntries(Object.entries(canon).map(([k, v]) => [v, k]));
  const q = $('#boneFilter').value.toLowerCase(); const out = [];
  const depth = b => { let d = 0, p = b.parent; while (p && p.isBone) { d++; p = p.parent; } return d; };
  for (const b of M.bones) { if (q && !b.name.toLowerCase().includes(q)) continue; const cat = V.boneViz?.joints.find(j => j.userData.bone === b)?.userData.cat || 'o';
    const col = V.errBones.has(b.name) ? '--ce' : { l: '--cl', r: '--cr', s: '--cs', h: '--ch', g: '--cg', o: '--mu' }[cat];
    out.push(`<li data-b="${esc(b.name)}" class="${S.selBone === b ? 'sel' : ''} ${V.errBones.has(b.name) ? 'err' : ''}" style="padding-left:${4 + depth(b) * 9}px;border-left-color:var(${col})">${esc(b.name)}${inv[b.name] ? ` <small style="color:#6c7a90">${inv[b.name]}</small>` : ''}</li>`); }
  ul.innerHTML = out.join('');
}
function rtSrcFill() { const s = $('#rtSrc'); const v = s.value; s.innerHTML = S.clips.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join(''); if (v) s.value = v; if (!s.value && S.curClip) s.value = S.curClip; }
function renderClips() {
  const g = $('#clipGrid'); if (!S.clips.length) { g.innerHTML = '<div class="note">Thư viện trống. Nhập FBX Mixamo / GLB / BVH V2Fun, hoặc ghi mocap.</div>'; return; }
  g.innerHTML = S.clips.map(c => { const m = clipMatchesModel(c.clip); return `<div class="clip ${c.id === S.curClip ? 'sel' : ''}" data-id="${c.id}"><canvas></canvas><div class="nm" title="${esc(c.name)}">${esc(c.name)}</div>
    <div class="mt">${c.clip.duration.toFixed(2)}s · ${c.clip.tracks.length} tr · ${c.source === 'mocap' ? 'mocap' : esc(String(c.source).split('/').pop().slice(0, 14))} · <span style="color:${m > .5 ? '#38d98a' : '#ffb547'}">${Math.round(m * 100)}%</span></div>
    <div class="ac"><button data-a="seq" title="Thêm vào chuỗi">⊕</button><button data-a="ren" title="Đổi tên">✎</button><button data-a="dup" title="Nhân bản">⧉</button><button data-a="rt" title="Retarget → model">↻</button><button data-a="dl" title="Xuất GLB">⬇</button><button data-a="del" title="Xoá">🗑</button></div></div>`; }).join('');
  $$('#clipGrid .clip').forEach(el => drawThumb(el.querySelector('canvas'), S.clips.find(c => c.id === el.dataset.id).clip));
}
function renderSeq() { S.seq = S.seq.filter(id => S.clips.some(c => c.id === id)); $('#seqBar').innerHTML = S.seq.map((id, i) => `<span class="seqItem">${i + 1}. ${esc(S.clips.find(c => c.id === id).name)}<b data-i="${i}">×</b></span>`).join(''); }

// ================= Reports =================
function showReport(title, R, extra = '') {
  S.report = { title, R, t: new Date().toISOString() };
  const cnt = l => R.filter(r => r.level === l).length;
  return modal(title, `<p>✔ ${cnt('pass')} pass · ⚠ ${cnt('warn')} warn · ✖ ${cnt('fail')} fail</p><table class="report">${R.map(r => `<tr><td class="${r.level}">${r.level.toUpperCase()}</td><td>${esc(r.msg)}</td></tr>`).join('')}</table>${extra}`,
    extra ? [{ t: 'Đóng', v: null }, { t: 'Continuity', v: 'cont' }, { t: 'Làm mượt', v: 'smooth' }, { t: 'Loop blend', v: 'loop' }, { t: 'Ground fix', v: 'ground' }] : [{ t: 'Đóng', v: null }]);
}
function needModel() { if (!S.model) throw new Error('Chưa có model'); return S.model; }
function needClip() { const it = curItem(); if (!it) throw new Error('Chưa chọn clip'); return it; }
function addVersion(it, clip, label) { return libCmd(label + ' → ' + clip.name, () => { const n = addClip(clip, { source: it.source, rig: it.rig }); selectClip(n.id, true); return n; }); }
async function fixClip(kind) {
  const it = needClip(); let c;
  if (kind === 'cont') c = fixContinuity(it.clip);
  if (kind === 'smooth') c = smoothClip(it.clip, 2);
  if (kind === 'loop') c = loopBlend(it.clip, 6);
  if (kind === 'ground') { const r = groundFix(it); c = r.clip; log(`Ground offset ${r.offset.toFixed(3)}`); }
  addVersion(it, c, { cont: 'Quaternion continuity', smooth: 'Làm mượt', loop: 'Loop blend', ground: 'Ground fix' }[kind]);
  toast('Đã tạo bản sửa mới, bản gốc giữ nguyên', 'ok');
}
async function analyzeCurrent() { const it = needClip(); needModel(); const R = analyzeClip(it); const v = await showReport('Kiểm tra animation: ' + it.name, R, '<p class="note">Sửa lỗi luôn tạo clip MỚI (backup bản gốc trong thư viện).</p>'); if (v) await fixClip(v); }
function validateCurrent() { const M = needModel(); const R = validateRig(M); V.errBones = new Set(R.filter(r => r.level === 'fail' && r.bone).map(r => r.bone)); colorBoneViz(); renderBoneTree(); return showReport('Kiểm tra xương & trọng số', R); }

// ================= Export =================
const modelClips = () => S.clips.filter(c => clipMatchesModel(c.clip) > 0.5).map(c => c.clip);
async function doExport(fmt) {
  const M = needModel(); const base = M.name.replace(/[^\w\-]+/g, '_'); const J = job('Export ' + fmt.toUpperCase());
  try {
    toRest(M.bones); const it = curItem();
    const clips = $('#expEmbed').checked ? modelClips() : (it && clipMatchesModel(it.clip) > 0.5 ? [it.clip] : []);
    switch (fmt) {
      case 'glb': download(await exportGLB(M.root, clips, { binary: true, mixamoColon: $('#expMixamo').checked }), base + '.glb'); break;
      case 'gltf': download(JSON.stringify(await exportGLB(M.root, clips, { binary: false, mixamoColon: $('#expMixamo').checked }), null, 1), base + '.gltf', 'model/gltf+json'); break;
      case 'obj': download(exportOBJ(M.root), base + '.obj', 'text/plain'); break;
      case 'stl': download(exportSTL(M.root), base + '.stl'); break;
      case 'usdz': download(await exportUSDZ(M.root), base + '.usdz', 'model/vnd.usdz+zip'); break;
      case 'bvh': { const c = needClip(); download(writeBVH(M, c.clip, { fps: S.fps }), c.name.replace(/[^\w\-]+/g, '_') + '.bvh', 'text/plain'); break; }
      case 'json': { const c = needClip(); download(JSON.stringify(THREE.AnimationClip.toJSON(c.clip)), c.name.replace(/[^\w\-]+/g, '_') + '.anim.json', 'application/json'); break; }
      case 'png': render(); V.renderer.domElement.toBlob(b => download(b, base + '.png'), 'image/png'); break;
      case 'sprite': await spritesheet(base); break;
      case 'fbx': { const r = await writeFBX(M, clips, { fps: S.fps, mixamoColon: $('#expMixamo').checked, version: 7300 }); download(r.bytes, base + '.fbx'); log(`FBX: ${r.stats.bones} xương, ${r.stats.meshes} mesh, ${r.stats.textures} texture, ${r.stats.clips} clip`, 'o'); break; }
      case 'fbxbl': await exportFBX(M, clips, base, J); break;
    }
    applyTime(); J.done();
  } catch (e) { J.fail(e); toast(e.message, 'err'); }
}
async function exportFBX(M, clips, base, J) {
  if (!BE.ok) throw new Error('FBX cần backend + Blender (three.js không có FBX exporter). Chạy backend/server.py.');
  if (!BE.st?.blender) throw new Error('Backend không tìm thấy Blender (đặt BLENDER_PATH). Có thể xuất GLB rồi tự chuyển.');
  J.set(0.2, 'GLB tạm'); const glb = await exportGLB(M.root, clips, { binary: true, mixamoColon: $('#expMixamo').checked });
  const p = await upload(base + '_for_fbx.glb', glb); J.set(0.4, 'Blender convert');
  const j = await runOp('convert', [p], { to: 'fbx', preset: 'mixamo' }); const out = j.result?.outputs?.[0]; if (!out) throw new Error('Blender không trả file');
  const b = await (await fetch(BE.url + '/api/files/raw?path=' + encodeURIComponent(out))).blob(); download(b, out.split('/').pop());
}
async function spritesheet(base) {
  const it = needClip(); const n = 16, cols = 4, sz = 192; const sheet = document.createElement('canvas'); sheet.width = cols * sz; sheet.height = Math.ceil(n / cols) * sz; const g = sheet.getContext('2d');
  const cv = V.renderer.domElement; const s = Math.min(cv.width, cv.height); const sx = (cv.width - s) / 2, sy = (cv.height - s) / 2; setPlaying(false);
  for (let i = 0; i < n; i++) { A.time = it.clip.duration * i / n; applyTime(); render(); g.drawImage(cv, sx, sy, s, s, (i % cols) * sz, Math.floor(i / cols) * sz, sz, sz); await nextFrame(); }
  sheet.toBlob(b => download(b, base + '_' + it.name.replace(/[^\w]+/g, '_') + '_sheet.png'), 'image/png');
}

// ================= Project system =================
async function snapshotProject() {
  const M = needModel(); toRest(M.bones);
  const glb = await exportGLB(M.root, modelClips(), { binary: true });
  const others = [];
  for (const c of S.clips) if (clipMatchesModel(c.clip) <= 0.5) others.push(c.rig ? { name: c.name, source: c.source, glb: await exportGLB(c.rig.root, [c.clip], { binary: true }) } : { name: c.name, source: c.source, json: THREE.AnimationClip.toJSON(c.clip) });
  applyTime();
  return { name: M.name, t: Date.now(), glb, others, fps: S.fps, seqNames: S.seq.map(id => S.clips.find(c => c.id === id)?.name) };
}
async function saveProject(key) {
  const J = job('Lưu dự án');
  try { const p = await snapshotProject(); key = key || p.name; await idb.put('projects', key, p); S.dirty = false; J.done(key + ' · ' + fmtBytes(p.glb.byteLength)); toast('Đã lưu dự án ' + key, 'ok'); } catch (e) { J.fail(e); toast(e.message, 'err'); }
}
async function loadProject(p) {
  const J = job('Mở dự án ' + p.name);
  try {
    const { root, animations } = await parseFile(p.name + '.glb', p.glb); const info = analyze(root, p.name, 'glb');
    S.clips = []; S.curClip = null; setModel(info); rebuildMixer(); const rig = { root, bones: info.bones };
    animations.forEach(c => addClip(c, { source: 'project', rig }));
    for (const o of p.others || []) {
      if (o.glb) { const r = await parseFile(o.name + '.glb', o.glb); const sr = stripRig(r.root); r.animations.forEach(c => { c.name = o.name; addClip(c, { source: o.source, rig: sr }); }); }
      else if (o.json) addClip(THREE.AnimationClip.parse(o.json), { source: o.source });
    }
    S.seq = (p.seqNames || []).map(n => S.clips.find(c => c.name === n)?.id).filter(Boolean); renderSeq();
    if (S.clips[0]) selectClip(S.clips[0].id, true); history.clear(); S.dirty = false; J.done();
  } catch (e) { J.fail(e); toast(e.message, 'err'); }
}
async function projectsDialog() {
  const keys = await idb.keys('projects'); const bk = await idb.keys('backups');
  const box = document.createElement('div');
  box.innerHTML = `<h4>Dự án đã lưu (IndexedDB trình duyệt)</h4>${keys.length ? keys.map(k => `<div class="row"><span style="flex:1">${esc(k)}</span><button data-l="${esc(k)}">Mở</button><button data-d="${esc(k)}">Xoá</button></div>`).join('') : '<p class="note">Chưa có</p>'}
   <div class="row"><input id="pjName" placeholder="Tên dự án" value="${esc(S.model?.name || '')}"><button id="pjSave" class="primary">Lưu với tên này</button></div>
   <h4>Bản gốc đã backup khi import (${bk.length})</h4><div style="max-height:160px;overflow:auto">${bk.slice(-30).reverse().map(k => `<div class="row"><span style="flex:1;font-size:11px">${esc(k)}</span><button data-b="${esc(k)}">Tải</button><button data-o="${esc(k)}">Mở</button></div>`).join('')}</div>`;
  box.onclick = async e => { const t = e.target;
    if (t.dataset.l) { $('#modal').classList.add('hidden'); await loadProject(await idb.get('projects', t.dataset.l)); }
    if (t.dataset.d && await confirmBox('Xoá dự án?', esc(t.dataset.d))) { await idb.del('projects', t.dataset.d); toast('Đã xoá'); }
    if (t.dataset.b) { const r = await idb.get('backups', t.dataset.b); download(r.bytes, r.name); }
    if (t.dataset.o) { $('#modal').classList.add('hidden'); const r = await idb.get('backups', t.dataset.o); await openBuffer(r.name, r.bytes); }
    if (t.id === 'pjSave') { $('#modal').classList.add('hidden'); await saveProject(box.querySelector('#pjName').value.trim() || undefined); } };
  modal('Dự án & Backup', box);
}
setInterval(async () => { if (S.dirty && S.model) { try { const p = await snapshotProject(); await idb.put('projects', '__autosave__', p); log('Auto-save ' + new Date().toLocaleTimeString(), 'd'); } catch (e) { log('Auto-save lỗi: ' + e.message, 'w'); } } }, 60000);
async function offerRecovery() { try { const p = await idb.get('projects', '__autosave__'); if (p && await confirmBox('Khôi phục phiên trước?', `<p>Có bản auto-save "${esc(p.name)}" lúc ${new Date(p.t).toLocaleString()}.</p>`)) await loadProject(p); } catch { } }

// ================= Weight brush =================
let stroke = null;
function brushEvent(e, phase) {
  if (!$('#wpOn').checked || !S.model?.skinned.length) return;
  if (phase === 'down') { if (e.button !== 0 || e.altKey) return; if (!S.selBone) { toast('Chọn xương trước khi vẽ trọng số'); return; } stroke = wSnap(); V.controls.enabled = false; }
  if (!stroke) return;
  if (phase === 'up') { const a = stroke, b = wSnap(); stroke = null; V.controls.enabled = true; history.push({ label: 'Vẽ trọng số ' + S.selBone.name, undo: () => wRestore(a), redo: () => wRestore(b) }); return; }
  const hits = pointerRay(e).intersectObjects(S.model.skinned, false); if (!hits.length) return;
  const h = hits[0], m = h.object; const local = m.worldToLocal(h.point.clone()); const ws = m.getWorldScale(new THREE.Vector3()).x || 1;
  const radius = $('#wpRadius').value / 100 * 1.8 / ws * 0.5; const strength = $('#wpStrength').value / 100 * 0.35; const mode = $('.seg#wpMode button.on').dataset.m;
  const bi = boneIndex(m, S.selBone); if (bi < 0) return;
  brushApply(m, local, bi, radius, strength, mode); refreshHeat();
}

// ================= Assistant execution =================
const clickAndWait = async sel => { const b = $(sel); b.click(); await new Promise(r => setTimeout(r, 300)); };
async function execStep(s) {
  switch (s.id) {
    case 'autorig': autoRig(rigConv, s.arg); break;
    case 'rename': renameToConvention(s.arg); break;
    case 'validate': await validateCurrent(); break;
    case 'normalize': normalizeAll(); break;
    case 'mirror': mirrorWeights(true); break;
    case 'cont': await fixClip('cont'); break;
    case 'smooth': await fixClip('smooth'); break;
    case 'loop': await fixClip('loop'); break;
    case 'ground': await fixClip('ground'); break;
    case 'analyze': await analyzeCurrent(); break;
    case 'decimate': decimate(s.arg); break;
    case 'uv': projectUV('box'); break;
    case 'retarget': doRetarget(needClip().id); break;
    case 'export': await doExport(s.arg || 'glb'); break;
    case 'smoothw': $('#wpSmooth').click(); break;
    case 'sync': await clickAndWait('#syncRun'); break;
    case 'syncfbx': await clickAndWait('#syncFbx'); break;
    case 'verifylock': await clickAndWait('#syncVerify'); break;
  }
}
function doRetarget(id) {
  const it = S.clips.find(c => c.id === id); needModel(); if (!it) throw new Error('Chọn clip nguồn');
  const J = job('Retarget ' + it.name);
  try { const r = retarget(it); libCmd('Retarget ' + it.name, () => { const n = addClip(r.clip, { source: 'retarget', rig: { root: S.model.root, bones: S.model.bones } }); selectClip(n.id, true); });
    $('#mapInfo').textContent = `Đã map ${r.mapped} xương, tỉ lệ hông ${r.scale.toFixed(3)} → clip "${r.clip.name}"`; J.done(r.mapped + ' xương'); rebuildMixer(); selectClip(S.curClip, true);
  } catch (e) { J.fail(e); toast(e.message, 'err'); }
}

// ================= Wiring =================
function wire() {
  // panels & tabs
  $$('.panel h3').forEach(h => h.onclick = () => h.parentElement.classList.toggle('open'));
  $$('#tabs button').forEach(b => b.onclick = () => { $$('#tabs button').forEach(x => x.classList.toggle('on', x === b)); const p = $('#' + b.dataset.sec); p.classList.add('open'); p.scrollIntoView({ behavior: 'smooth', block: 'start' }); p.classList.add('flash'); setTimeout(() => p.classList.remove('flash'), 900);
    if (b.dataset.sec === 'sec-weight') { $('#dispMode').value = 'weight'; setDisplayMode('weight'); } });
  const T = (id, f) => $(id).addEventListener('click', async () => { try { await f(); } catch (e) { toast(e.message, 'err'); log(e.message, 'e'); } });
  // header
  T('#bUndo', () => history.undo()); T('#bRedo', () => history.redo()); T('#bSave', () => saveProject()); T('#bProjects', projectsDialog);
  $('#debugMode').onchange = e => { S.debug = e.target.checked; log('Debug mode ' + (S.debug ? 'BẬT' : 'TẮT')); };
  // import
  $('#fileOpen').onchange = e => { openFiles([...e.target.files]); e.target.value = ''; };
  $('#libImport').onchange = e => { openFiles([...e.target.files], { animOnly: !!S.model }); e.target.value = ''; };
  $('#v2Import').onchange = e => { openFiles([...e.target.files], { animOnly: !!S.model }); e.target.value = ''; };
  const vw = $('#viewWrap');
  vw.addEventListener('dragover', e => { e.preventDefault(); vw.classList.add('drag'); }); vw.addEventListener('dragleave', () => vw.classList.remove('drag'));
  vw.addEventListener('drop', e => { e.preventDefault(); vw.classList.remove('drag'); openFiles([...e.dataTransfer.files]); });
  // view
  $$('#viewTools [data-t]').forEach(b => b.onclick = () => { $$('#viewTools [data-t]').forEach(x => x.classList.toggle('on', x === b)); setTool(b.dataset.t); });
  $$('#viewTools [data-v]').forEach(b => b.onclick = () => viewPreset(b.dataset.v));
  $('#dispMode').onchange = e => setDisplayMode(e.target.value);
  $('#showBones').onchange = () => setDisplayMode(V.mode); $('#showGrid').onchange = e => V.grid.visible = e.target.checked;
  // rig
  $$('#rigPreset button').forEach(b => b.onclick = () => { $$('#rigPreset button').forEach(x => x.classList.toggle('on', x === b)); rigConv = b.dataset.r; log('Preset xương: ' + CONVENTIONS[rigConv].label); });
  T('#rigAuto', async () => { needModel(); if (await confirmBox('Auto-Rig heuristic?', `<p>Tạo ${Object.keys(CONVENTIONS[rigConv].names).length} xương chuẩn <b>${CONVENTIONS[rigConv].label}</b>, tỉ lệ ${$('#rigBody').value}, trọng số theo khoảng cách (không phải AI).</p><p>Mesh nên ở T-pose/A-pose, mặt hướng +Z. Có thể Ctrl+Z.</p>`)) { autoRig(rigConv, $('#rigBody').value); rebuildMixer(); } });
  T('#rigRename', async () => { needModel(); if (await confirmBox('Đổi tên xương?', `Đổi tên theo <b>${CONVENTIONS[rigConv].label}</b>; các track animation trong thư viện được đổi theo.`)) { const n = renameToConvention(rigConv); toast(`Đã đổi ${n} xương`); rebuildMixer(); selectClip(S.curClip, true); } });
  T('#rigValidate', validateCurrent);
  $('#boneFilter').oninput = renderBoneTree;
  $('#boneTree').onclick = e => { const li = e.target.closest('li[data-b]'); if (li) { const b = S.model.bones.find(x => x.name === li.dataset.b); if (b) emit('boneSelect', b); } };
  // weights
  const out = (i, o, f) => { const u = () => $(o).textContent = f($(i).value); $(i).oninput = u; u(); };
  out('#wpRadius', '#wpRadiusO', v => v + '%'); out('#wpStrength', '#wpStrengthO', v => v + '%'); out('#rtTarget', '#rtTargetO', v => v + '%'); out('#rtMerge', '#rtMergeO', v => (v / 1000).toFixed(3)); out('#mcSmooth', '#mcSmoothO', v => v + '%');
  $$('#wpMode button').forEach(b => b.onclick = () => $$('#wpMode button').forEach(x => x.classList.toggle('on', x === b)));
  $('#wpOn').onchange = e => { V.paintActive = e.target.checked; if (e.target.checked) { setPlaying(false); if (S.model) toRest(S.model.bones); A.mixer?.stopAllAction(); $('#dispMode').value = 'weight'; setDisplayMode('weight'); toast('Cọ trọng số: chọn xương, kéo trên mesh (pose về bind pose)'); } else selectClip(S.curClip, true); };
  const cv = $('#view'); cv.addEventListener('pointerdown', e => brushEvent(e, 'down')); cv.addEventListener('pointermove', e => { if (e.buttons & 1) brushEvent(e, 'move'); }); window.addEventListener('pointerup', e => brushEvent(e, 'up'));
  T('#wpNormalize', () => { const n = normalizeAll(); toast(`Đã chuẩn hoá ${n} đỉnh`); });
  T('#wpMirror', () => { const n = mirrorWeights(true); toast(`Mirror ${n} đỉnh (+X → −X)`); });
  T('#wpSmooth', () => { const n = weightCmd('Làm mượt trọng số theo topo', () => S.model.skinned.reduce((a, m) => a + smoothWeightsTopo(m.geometry, 2, 0.5), 0)); toast(`Đã làm mượt ${n} đỉnh`); });
  T('#wpLimitBtn', () => { const n = limitInfluences(+$('#wpLimit').value); toast(`${n} đỉnh bị cắt bớt ảnh hưởng`); });
  // retopo / uv
  const showStats = r => { $('#rtInfo').textContent = `Trước: ${r[0].t.toLocaleString()} tam giác / ${r[0].v.toLocaleString()} đỉnh\nSau: ${r[1].t.toLocaleString()} / ${r[1].v.toLocaleString()} (${Math.round(r[1].t / Math.max(1, r[0].t) * 100)}%)`; };
  T('#rtWeld', () => showStats(weld($('#rtMerge').value / 1000 / (S.model?.viewScale || 1) || 1e-6)));
  T('#rtDecimate', async () => { needModel(); const st = meshStats(); if (st.v > 80000 && !await confirmBox('Mesh lớn', `${st.v.toLocaleString()} đỉnh — Simplify trong trình duyệt có thể chậm vài phút. Tiếp tục?`)) return; const J = job('Simplify'); await nextFrame(); try { showStats(decimate($('#rtTarget').value / 100)); J.done(); } catch (e) { J.fail(e); throw e; } });
  T('#uvApply', () => { projectUV($('#uvMode').value); $('#dispMode').value = 'uv'; setDisplayMode('uv'); });
  T('#rtBlender', async () => { const M = needModel(); if (!BE.ok) throw new Error('Cần backend + Blender'); const J = job('Blender retopo'); try {
    const p = await upload(M.name + '_retopo_src.glb', await exportGLB(M.root, modelClips(), { binary: true }));
    const j = await runOp('decimate', [p], { ratio: String($('#rtTarget').value / 100), to: 'glb' }); let outp = j.result.outputs[0];
    if ($('#bkAO').checked || $('#bkNormal').checked) await runOp('bake_maps', [outp], { maps: [$('#bkAO').checked && 'ao', $('#bkNormal').checked && 'normal'].filter(Boolean).join(','), size: '1024' });
    await loadFromWorkspace(outp); J.done(outp); } catch (e) { J.fail(e); throw e; } });
  // timeline
  T('#tlPlay', () => { if (A.seqMode && A.playing) { setPlaying(false); return; } A.seqMode = false; if (!A.action) selectClip(S.curClip, true); setPlaying(!A.playing); });
  T('#tlStart', () => { A.time = A.inT ?? 0; applyTime(); }); T('#tlEnd', () => { const it = curItem(); if (it) { A.time = A.outT ?? it.clip.duration; applyTime(); } });
  T('#tlPrev', () => step(-1)); T('#tlNext', () => step(1));
  $('#tlLoop').onchange = e => A.loop = e.target.checked; $('#tlSpeed').onchange = e => A.speed = Math.max(0.05, +e.target.value || 1);
  $('#tlFps').onchange = e => { S.fps = +e.target.value; drawTimeline(); };
  $('#tlInterp').onchange = e => { try { const it = needClip(); const before = it.clip; const c = before.clone(); setInterp(c, e.target.value); libCmd('Nội suy ' + e.target.value, () => { it.clip = c; }); selectClip(it.id, true); } catch (err) { toast(err.message, 'err'); } };
  $('#tlCanvas').addEventListener('pointerdown', timelineClick);
  T('#kAdd', () => { if (IK.on) { const it = needClip(); const c = it.clip.clone(); const t = A.time; for (const b of [IK.on.u, IK.on.l]) keyBone(c, b, t, false); libCmd(`Key IK ${IK.on.limb} @${Math.round(t * S.fps)}`, () => { it.clip = c; }); selectClip(it.id, true); A.time = t; applyTime(); return; } const it = needClip(); if (!S.selBone) throw new Error('Chọn xương (click khớp hoặc cây xương) rồi xoay bằng gizmo (E)'); const b = S.selBone; const c = it.clip.clone(); const t = A.time; const { canon } = detectMap(S.model.bones.map(x => x.name));
    keyBone(c, b, t, b.name === canon.hips); libCmd(`Key ${b.name} @${Math.round(t * S.fps)}`, () => { it.clip = c; }); selectClip(it.id, true); A.time = t; applyTime(); });
  T('#kDel', () => { const it = needClip(); const c = it.clip.clone(); const n = deleteKeys(c, A.time, S.selBone?.name, S.fps); if (!n) return toast('Không có key tại frame này'); libCmd(`Xoá ${n} key @${Math.round(A.time * S.fps)}`, () => { it.clip = c; }); const t = A.time; selectClip(it.id, true); A.time = t; applyTime(); });
  T('#cTrim', () => { const it = needClip(); const a = A.inT ?? 0, b = A.outT ?? it.clip.duration; if (b - a < 1 / S.fps) throw new Error('Đặt In (Alt+click) và Out (Shift+click) trên timeline'); addVersion(it, trimClip(it.clip, a, b, S.fps), 'Cắt clip'); });
  T('#cReverse', () => { const it = needClip(); addVersion(it, reverseClip(it.clip), 'Đảo clip'); });
  T('#cBakeSpeed', () => { const it = needClip(); const k = A.speed; if (k === 1) throw new Error('Đặt Tốc độ ≠ 1 trước'); addVersion(it, speedClip(it.clip, k), 'Bake tốc độ x' + k); });
  T('#cAnalyze', analyzeCurrent);
  T('#seqPlay', seqStart);
  $('#seqBar').onclick = e => { if (e.target.dataset.i != null) { S.seq.splice(+e.target.dataset.i, 1); renderSeq(); } };
  // library
  $('#clipGrid').onclick = async e => { const el = e.target.closest('.clip'); if (!el) return; const it = S.clips.find(c => c.id === el.dataset.id); const a = e.target.dataset.a;
    try {
      if (!a) { A.seqMode = false; selectClip(it.id); return; }
      if (a === 'seq') { S.seq.push(it.id); renderSeq(); }
      if (a === 'ren') { const box = document.createElement('div'); box.innerHTML = `<input style="width:100%" value="${esc(it.name)}">`; if (await modal('Đổi tên clip', box, [{ t: 'Huỷ', v: false }, { t: 'OK', v: true, primary: true }])) { const nn = box.querySelector('input').value.trim(); const old = it.name; if (nn) { it.name = nn; it.clip.name = nn; history.push({ label: 'Đổi tên clip ' + nn, undo: () => { it.name = it.clip.name = old; emit('clips'); }, redo: () => { it.name = it.clip.name = nn; emit('clips'); } }); emit('clips'); } } }
      if (a === 'dup') { const c = it.clip.clone(); c.name = it.name + '_copy'; addVersion(it, c, 'Nhân bản'); }
      if (a === 'rt') doRetarget(it.id);
      if (a === 'dl') { const rootObj = clipMatchesModel(it.clip) > 0.5 ? S.model.root : it.rig?.root; if (!rootObj) throw new Error('Không có rig để xuất'); download(await exportGLB(rootObj, [it.clip], { binary: true, mixamoColon: $('#expMixamo').checked }), it.name.replace(/[^\w\-]+/g, '_') + '.glb'); }
      if (a === 'del') { if (await confirmBox('Xoá clip?', esc(it.name) + ' (có thể Ctrl+Z)')) libCmd('Xoá clip ' + it.name, () => { S.clips = S.clips.filter(c => c !== it); if (S.curClip === it.id) { S.curClip = null; rebuildMixer(); } }); }
    } catch (err) { toast(err.message, 'err'); } };
  T('#libExportAll', () => doExport('glb'));
  // mocap / v2fun
  T('#mcCam', startCamera); $('#mcFile').onchange = e => { if (e.target.files[0]) startVideo(e.target.files[0]); e.target.value = ''; };
  T('#mcRec', toggleRecord); T('#mcStop', () => { stopMocap(); selectClip(S.curClip, true); });
  T('#v2Export', () => { const M = needModel(); const it = needClip(); const { canon } = detectMap(M.bones.map(b => b.name)); const inv = Object.fromEntries(Object.entries(canon).map(([k, v]) => [v, k])); const names = CONVENTIONS.v2fun.names;
    download(writeBVH(M, it.clip, { fps: S.fps, nameFn: n => names[inv[n]] || n.replace(/^mixamorig\d*:?/, '') }), it.name.replace(/[^\w\-]+/g, '_') + '_v2fun.bvh', 'text/plain'); });
  T('#rtGo', () => doRetarget($('#rtSrc').value));
  // export
  T('#expGo', () => doExport($('#expFmt').value));
  // props
  $('#propPanel h4').onclick = () => $('#propPanel').classList.toggle('mini');
  $('#propFile').onchange = e => { if (e.target.files[0]) loadProp(e.target.files[0]).catch(err => toast(err.message, 'err')); e.target.value = ''; };
  $('#propSocket').onchange = e => attachProp(e.target.value); T('#propRemove', () => removeProp()); T('#propGizmo', gizmo);
  ['#pOx', '#pOy', '#pOz', '#pRx', '#pRy', '#pRz', '#pS'].forEach(id => $(id).addEventListener('change', () => applyInputs()));
  // backend
  $('#beUrl').value = localStorage.getItem('ts.beUrl') || (location.protocol.startsWith('http') ? location.origin : 'http://127.0.0.1:8787');
  T('#beCheck', checkBackend); T('#beRefresh', refreshFiles); T('#beRun', runSelectedOp); T('#beScene', sceneInfo);
  $('#beUpload').onchange = async e => { for (const f of e.target.files) await upload(f.name, await f.arrayBuffer()).catch(err => toast(err.message, 'err')); e.target.value = ''; };
  T('#beNewFbx', async () => { const M = needModel(); const J = job('Tạo FBX'); try { toRest(M.bones); const r = await writeFBX(M, modelClips(), { fps: S.fps }); const p = await upload(M.name.replace(/[^\w\-]+/g, '_') + '.fbx', r.bytes); applyTime(); J.done(p); } catch (e) { J.fail(e); throw e; } });
  T('#bePush', async () => { const M = needModel(); if (!BE.st?.addon?.reachable) throw new Error('Blender MCP addon chưa kết nối (port 9876)'); const p = await upload(M.name + '_to_blender.glb', await exportGLB(M.root, modelClips(), { binary: true, mixamoColon: true })); await runOp('addon_import', [p]); toast('Đã gửi vào Blender', 'ok'); });
  const blenderAnim = async op => {
    const sel = selectedFiles();
    if (sel.length !== 1) return toast('Tick đúng 1 file FBX/GLB trong workspace Blender');
    if (!BE.ok) return toast('Chưa kết nối backend', 'err');
    if (!BE.st?.blender) { modal('Chưa cấu hình Blender', '<p>Backend không tìm thấy Blender trên máy này (đặt <code>BLENDER_PATH</code> hoặc thêm <code>blender</code> vào PATH rồi bấm Kết nối lại).</p><p class="note">Chưa chạy test/sửa nào cả — không có kết quả giả. Phần toán Python đã có unit test chạy không cần Blender.</p>'); return; }
    const J = job(op === 'anim_qa' ? 'Test animation (Blender Python)' : 'Sửa animation (Blender Python)');
    try {
      const j = await runOp(op, sel, op === 'anim_fix' ? { smooth: '1', loop: 'auto', to: 'fbx' } : {}, J);
      J.done(j.message);
      const rep = j.result?.report;
      const rows = rep?.actions?.map(a => `<tr><td>${esc(a.name)}</td><td class="${a.score >= 70 ? 'pass' : 'fail'}"><b>${a.score}</b></td><td>${a.frames} frame @${a.fps}</td><td>${esc((a.issues || []).join('; ') || '—')}</td></tr>`).join('') || '';
      modal(op === 'anim_qa' ? 'Test animation (Blender Python)' : 'Sửa animation (Blender Python)',
        `<p>${esc(j.message)}</p>${(j.result?.outputs || []).length ? '<p>File mới: ' + j.result.outputs.map(esc).join(', ') + ' (gốc giữ nguyên)</p>' : ''}${rows ? `<table class="report"><tr><th>Action</th><th>Điểm</th><th>Frame</th><th>Lỗi</th></tr>${rows}</table>` : ''}<pre style="max-height:260px;overflow:auto">${esc(JSON.stringify(rep || j.result || {}, null, 1))}</pre>`);
    } catch (e) { J.fail(e); toast(e.message, 'err'); }
  };
  T('#beAnimQa', () => blenderAnim('anim_qa'));
  T('#beAnimFix', () => blenderAnim('anim_fix'));
  initFileUI(openBuffer); initAI(loadFromWorkspace);
  on('backend', () => aiStatus());
  // assistant
  T('#asGo', async () => { const r = await planSmart($('#asIn').value); renderPlan(r.steps, execStep, r.by); });
  $('#asIn').onkeydown = e => { if (e.key === 'Enter') $('#asGo').click(); };
  // ===== 3D Lab test =====
  V.regionPainter = paintRegions; V.frameHooks.push(ikFrame);
  initSmartRig(); // Smart Rig + Remap Mixamo + Graph Editor mini
  initAutoGen(); // Auto Gen Mocap một chạm
  initAutoGenAI(); // Auto Gen AI: retopo quad + Idle/Walk/Run/Dead + Mixamo
  window.__aga = { AGA, runAutoGenAI, runMeshyRig, runHy3DRig, runPresetRig, runReduceSize, buildMeshyRig, buildHy3DRig, buildPresetRig, makeMixamoModel, makeMeshOnlyModel, pairQuads }; // cho kiểm chứng tự động
  const chip = st => `<span class="chip ${st}">${{ pass: 'PASS', warn: 'WARN', fail: 'FAIL', wait: '…' }[st]}</span>`;
  const renderLab = () => { const res = LAB.last?.results; $('#labList').innerHTML = TESTS.map(([id, name, desc], i) => { const r = res?.[i];
      const met = r ? Object.entries(r.m || {}).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(' · ') : desc;
      return `<li data-id="${id}">${chip(r ? r.st : 'wait')}<span class="tx"><b>${i + 1}. ${esc(name)}</b><small>${esc(met)}</small></span>${r?.fix ? `<button data-fix="${id}" title="${esc(r.fix)}">Sửa</button>` : ''}</li>`; }).join(''); };
  renderLab();
  $('#labBudget').onchange = e => { LAB.budget = e.target.value; };
  T('#labRun', async () => { needModel(); const J = job('3D Lab 15 bài'); try { const r = await runLab((p, m) => J.set(p, m), () => J.cancelled); applyTime(); renderLab();
      const c = k => r.filter(x => x.st === k).length; J.done(`${c('pass')} pass · ${c('warn')} warn · ${c('fail')} fail`); } catch (e) { J.fail(e); throw e; } });
  $('#labList').onclick = async e => { const li = e.target.closest('li[data-id]'); if (!li) return; const id = li.dataset.id;
    try { if (e.target.dataset.fix) { const r = LAB.last.results.find(x => x.id === id); if (!await confirmBox('Sửa: ' + r.name, `<p>${esc(r.fix)}</p><p class="note">Có thể hoàn tác bằng Ctrl+Z.</p>`)) return;
        const J = job('Lab sửa ' + r.name); const msg = await fixLab(id); rebuildMixer(); setDisplayMode(V.mode); const r2 = await runOne(id); applyTime(); renderLab(); J.done(msg + ' → ' + r2.st.toUpperCase()); toast(`${r.name}: ${msg} → ${r2.st.toUpperCase()}`, r2.st === 'pass' ? 'ok' : ''); return; }
      const r = LAB.last?.results.find(x => x.id === id); if (!r) return;
      const tb = r.table ? `<h4>FK (gập 70° / xoắn 90°)</h4><table class="report">${r.table.fk.map(x => `<tr><td>${x[0]}</td><td class="${x[1] > 2.5 ? 'fail' : x[1] > 1.8 ? 'warn' : 'pass'}">giãn ${x[1].toFixed(2)}×</td><td>${x[2].toFixed(1)}% cạnh >1.8×</td></tr>`).join('')}</table>
        <h4>IK 2 xương</h4><table class="report">${r.table.ik.map(x => `<tr><td>${x[0]}</td><td class="${x[1] > 0.02 || x[2] ? 'fail' : 'pass'}">sai ${(x[1] * 100).toFixed(2)}%</td><td>${x[2] ? 'gập ngược ' + x[2] : 'hướng gập đúng'}</td></tr>`).join('')}</table>
        <h4>thư viện animation</h4><table class="report">${r.table.anim.map(x => `<tr><td>${x[0]}</td><td class="${!(x[1] < 2.2) ? 'fail' : x[1] > 1.8 ? 'warn' : 'pass'}">giãn ${Number(x[1]).toFixed(2)}×</td><td class="${x[2] > 0.03 ? 'fail' : 'pass'}">xuyên đất ${(x[2] * 100).toFixed(1)}%</td><td class="${x[3] > 0 ? 'fail' : 'pass'}">gối ngược ${x[3]}</td></tr>`).join('')}</table>` : '';
      const atb = r.animqa?.length ? `<h4>Animation QA từng clip (điểm ≥70 đạt)</h4><table class="report"><tr><th>Clip</th><th>Điểm</th><th>Trượt</th><th>Xuyên</th><th>Tay</th><th>Jerk</th><th>Seam</th><th>Trôi</th><th>Lỗi</th></tr>${r.animqa.map(a => `<tr><td>${esc(a.name)}<br><small>${a.dur}s</small></td><td class="${a.pass ? 'pass' : 'fail'}"><b>${a.score}</b></td><td>${a.slidePct}%</td><td>${a.pen}%H</td><td>${a.handTravel}H</td><td>${a.jerkP95}°</td><td>${a.seam}°</td><td>${a.drift}%H</td><td>${esc(a.issues.join('; ') || '—')}</td></tr>`).join('')}</table>` : '';
      modal(`${r.n}. ${r.name} — ${r.st.toUpperCase()}`, `<p class="note">${esc(r.desc)}</p><table class="report">${Object.entries(r.m || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table>${r.note ? `<p class="note">${esc(r.note)}</p>` : ''}${tb}${atb}${r.fix ? `<p>Sửa được: <b>${esc(r.fix)}</b></p>` : ''}`);
    } catch (err) { toast(err.message, 'err'); log(err.stack || err.message, 'e'); } };
  T('#labFixSafe', async () => { const res = LAB.last?.results; if (!res) throw new Error('Chạy 15 bài trước'); const safe = ['mesh', 'normals', 'uv', 'texture', 'attrs', 'detail', 'w_head', 'w_neck', 'w_arms', 'w_legs', 'w_torso'];
    const todo = res.filter(r => r.fix && safe.includes(r.id)); if (!todo.length) return toast('Không có lỗi sửa an toàn được'); if (!await confirmBox('Sửa tất cả (an toàn)?', `<ol>${todo.map(r => `<li>${esc(r.name)}: ${esc(r.fix)}</li>`).join('')}</ol><p class="note">Không tự giảm poly. Mỗi bước hoàn tác được.</p>`)) return;
    const J = job('Lab sửa tất cả'); try { for (const r of todo) { J.set(todo.indexOf(r) / todo.length, r.name); try { log(`Lab ${r.name}: ${await fixLab(r.id)}`, 'o'); } catch (e) { log(`Lab ${r.name}: ${e.message}`, 'w'); } await nextFrame(); }
      rebuildMixer(); const out = await runLab((p, m) => J.set(p, m), () => J.cancelled); applyTime(); renderLab(); const c = k => out.filter(x => x.st === k).length; J.done(`sau sửa: ${c('pass')} pass · ${c('warn')} warn · ${c('fail')} fail`); } catch (e) { J.fail(e); throw e; } });
  T('#labReport', () => { if (!LAB.last) throw new Error('Chạy 15 bài trước'); download(labHTML(LAB.last.results, LAB.last.model), `3dlab_test_${LAB.last.model.replace(/[^\w\-]+/g, '_')}.html`, 'text/html'); });
  T('#ikOn', () => { A.mixer?.stopAllAction(); setPlaying(false); ikStart($('#ikLimb').value); });
  T('#ikOff', () => { ikStop(); toast('FK: điều khiển từng xương bằng gizmo xoay (E)'); });
  // ===== animation library =====
  const stateNames = Object.keys(STATES);
  $('#stTitle').textContent = `Thư viện Animation procedural — ${stateNames.length} clip`;
  const stTab = $('#stTabCount'); if (stTab) stTab.textContent = `${stateNames.length} clip · locomotion/combat/võ hiệp/đời thường`;
  $('#stList').innerHTML = Object.entries(STATES).map(([k, v]) => `<label title="${esc((v.group || v.g || '') + ' · ' + (v.d || '') + ' · ' + (v.dur || v.duration || '') + 's' + (v.loop ? ' · loop' : ''))}"><input type="checkbox" data-st="${k}" checked> ${k} <small>${esc(v.group || v.g || '')}</small></label>`).join('');
  const refManifest = async () => { const kind = $('#stRefKind')?.value || 'human'; const file = ({ 'chibi': 'manifest-chibi.json', 'human': 'manifest.json', 'chibi-wuxia': 'manifest-chibi-wuxia.json', 'human-wuxia': 'manifest-wuxia.json' })[kind] || 'manifest-chibi-wuxia.json'; const r = await fetch('samples/reference/' + file); if (!r.ok) throw new Error('Chưa có samples/reference/' + file); return r.json(); };
  T('#stRef', async () => { const J = job('Nạp nhân vật chuẩn'); try { const mf = await refManifest(); J.set(0.3, mf.file); const buf = await (await fetch('samples/reference/' + mf.file)).arrayBuffer(); await openBuffer(mf.file, buf); J.done(`${mf.name || mf.file} · ${mf.license || ''}`); $('#stInfo').textContent = `Nhân vật chuẩn: ${mf.name || mf.file} · nguồn ${mf.source || ''} · giấy phép ${mf.license || ''}`; } catch (e) { J.fail(e); throw e; } });
  T('#stCompare', async () => { const M = needModel(); const J = job('So sánh nhân vật chuẩn'); try {
      const mf = await refManifest(); const buf = await (await fetch('samples/reference/' + mf.file)).arrayBuffer();
      const parsed = await parseFile(mf.file, buf); const ref = analyze(parsed.root, mf.name || 'Reference', parsed.format);
      const rows = [];
      for (let i = 0; i < stateNames.length; i++) { const n = stateNames[i]; if (J.cancelled) throw new Error('Đã huỷ so sánh');
        const cur = measureClip(M, { name: n, clip: buildState(M, n, S.fps) });
        let refScore = '—', refIssues = ''; try { const rr = measureClip(ref, { name: n, clip: buildState(ref, n, S.fps) }); refScore = rr.score; refIssues = rr.issues.join('; '); } catch (e) { refIssues = e.message; }
        rows.push({ n, group: STATES[n].group || STATES[n].g || '', cur: cur.score, ref: refScore, issues: cur.issues.join('; '), refIssues });
        J.set((i + 1) / stateNames.length, n); await nextFrame(); }
      const avg = k => Math.round(rows.reduce((a, r) => a + (typeof r[k] === 'number' ? r[k] : 0), 0) / rows.length);
      $('#stBlenderResult').innerHTML = `<h4>So sánh cùng clip: nhân vật hiện tại TB ${avg('cur')}/100 · nhân vật chuẩn TB ${avg('ref')}/100</h4><table class="report"><tr><th>Clip</th><th>Nhóm</th><th>Hiện tại</th><th>Chuẩn</th><th>Lỗi hiện tại</th></tr>${rows.map(r => `<tr><td>${esc(r.n)}</td><td>${esc(r.group)}</td><td class="${r.cur >= 70 ? 'pass' : 'fail'}"><b>${r.cur}</b></td><td class="${r.ref >= 70 ? 'pass' : 'warn'}"><b>${r.ref}</b></td><td>${esc(r.issues || '—')}</td></tr>`).join('')}</table>`;
      J.done(`hiện tại ${avg('cur')}/100 · chuẩn ${avg('ref')}/100`);
    } catch (e) { J.fail(e); throw e; } });
  const blenderOneTouch = async fix => { const M = needModel(); const J = job(fix ? 'Test + sửa Blender thật' : 'Test Blender thật');
    try {
      if (!BE.ok) await checkBackend();
      if (!BE.ok) throw new Error('Chưa kết nối backend — chạy python backend/server.py');
      if (!BE.st?.blender) throw new Error('Backend không tìm thấy Blender (đặt BLENDER_PATH)');
      let clips = stateClips().map(c => c.clip);
      if (!clips.length) { J.set(0.05, 'Tạo thư viện animation'); clips = stateNames.map(n => buildState(M, n, S.fps)); }
      J.set(0.15, `Xuất FBX 7300 ${clips.length} clip`); toRest(M.bones);
      const r = await writeFBX(M, clips, { fps: S.fps, mixamoColon: true, version: 7300 }); applyTime();
      const fname = M.name.replace(/[^\w\-]+/g, '_') + '_anim_library_7300.fbx';
      J.set(0.3, 'Upload workspace'); const path = await upload(fname, r.bytes);
      J.set(0.4, fix ? 'Blender anim_fix' : 'Blender anim_qa');
      const j = await runOp(fix ? 'anim_fix' : 'anim_qa', [path], fix ? { smooth: '1', loop: 'auto', to: 'fbx' } : {}, J);
      const rep = j.result?.report || {}; const acts = rep.actions || rep.after?.actions || [];
      const before = rep.before?.actions || [];
      const bmap = Object.fromEntries(before.map(a => [a.name, a.score]));
      $('#stBlenderResult').innerHTML = `<h4>Blender thật ${esc(BE.st.blender.version || '')} — ${acts.length} clip</h4><table class="report"><tr><th>Clip</th><th>Điểm</th><th>Frame</th><th>Lỗi</th></tr>${acts.map(a => `<tr><td>${esc(a.name)}</td><td class="${a.score >= 70 ? 'pass' : 'fail'}"><b>${bmap[a.name] !== undefined ? bmap[a.name] + ' → ' : ''}${a.score}</b></td><td>${a.frames} @${a.fps}</td><td>${esc((a.issues || []).join('; ') || '—')}</td></tr>`).join('')}</table>${(j.result?.outputs || []).length ? '<p class="note">File Blender xuất (FBX 7400): ' + j.result.outputs.map(esc).join(', ') + '</p>' : ''}`;
      J.done(j.message);
    } catch (e) { J.fail(e); throw e; } };
  T('#stBlender', () => blenderOneTouch(false));
  T('#stBlenderFix', () => blenderOneTouch(true));
  $('#stRepairSel').innerHTML += Object.keys(STATES).map(k => `<option>${k}</option>`).join('');
  const stateClips = () => Object.keys(STATES).map(k => S.clips.find(c => c.name === k)).filter(Boolean);
  T('#stGen', async () => { const M = needModel(); const names = $$('#stList [data-st]').filter(c => c.checked).map(c => c.dataset.st); const J = job('Tạo trạng thái');
    try { const built = []; for (const n of names) { built.push(buildState(M, n, S.fps)); J.set(built.length / names.length, n); await nextFrame(); }
      libCmd(`Tạo ${built.length} trạng thái`, () => { for (const c of built) { const old = S.clips.find(x => x.name === c.name); if (old) { old.name = old.clip.name = c.name + '_cu'; } addClip(c, { source: 'state', rig: { root: M.root, bones: M.bones } }); } });
      rebuildMixer(); const first = S.clips.find(c => c.name === built[0]?.name); if (first) selectClip(first.id, true); setPlaying(true); J.done(built.map(c => c.name).join(', '));
      $('#stInfo').textContent = 'Đã tạo: ' + built.map(c => `${c.name} ${c.duration.toFixed(2)}s${STATES[c.name].loop ? ' (loop)' : ''}`).join(' · ');
    } catch (e) { J.fail(e); throw e; } });
  T('#stRepair', () => { const it = needClip(); const M = needModel(); const st = $('#stRepairSel').value || guessState(it.name); if (!st) throw new Error('Không đoán được trạng thái từ tên "' + it.name + '" — chọn trong danh sách');
    const r = repairForState(M, it.clip, st, S.fps); const old = S.clips.find(x => x.name === st && x !== it);
    libCmd(`Sửa "${it.name}" → ${st}`, () => { if (old) old.name = old.clip.name = st + '_cu'; const n = addClip(r.clip, { source: it.source, rig: it.rig }); selectClip(n.id, true); }); toast(`${st}: ${r.notes.join(', ')}`, 'ok'); });
  T('#stCheck', async () => { needModel(); const R = [];
    for (const [k, st] of Object.entries(STATES)) { const it = S.clips.find(c => c.name === k); if (!it) { R.push({ level: 'fail', msg: `${k}: chưa có clip (bấm "Tạo / làm lại trạng thái")` }); continue; }
      const rr = analyzeClip(it).filter(r => r.level !== 'pass').filter(r => !(/Trượt chân/.test(r.msg) && ['Walk', 'Run', 'Idle', 'Dead'].includes(k))).filter(r => !(/Loop/.test(r.msg) && !st.loop));
      const bad = rr.filter(r => r.level === 'fail').length, warn = rr.length - bad;
      R.push({ level: bad ? 'fail' : warn ? 'warn' : 'pass', msg: `${k} (${it.clip.duration.toFixed(2)}s${st.loop ? ', loop' : ''}): ${rr.length ? rr.map(r => r.msg).join(' | ') : 'OK — không NaN, quaternion liên tục, không rung, chạm đất' + (st.loop ? ', loop khép kín (tại chỗ)' : ', bàn chân khoá không trượt') + (k === 'Dead' ? ' (chân trượt khi nằm duỗi là chủ ý)' : '')}` }); }
    await showReport(`Kiểm tra ${stateNames.length} animation`, R); });
  T('#stFbx', async () => { const M = needModel(); const clips = stateClips().map(c => c.clip); if (!clips.length) throw new Error('Chưa có clip trạng thái'); const J = job('FBX trạng thái');
    try { toRest(M.bones); const r = await writeFBX(M, clips, { fps: S.fps, mixamoColon: true, version: +$('#stFbxVer').value }); applyTime();
      const back = await parseFile('check.fbx', r.bytes.buffer.slice(0)); download(r.bytes, M.name.replace(/[^\w\-]+/g, '_') + `_states_${r.stats.version}.fbx`);
      J.done(`FBX ${r.stats.version}: ${clips.length} clip`); await showReport('FBX trạng thái', [{ level: 'pass', msg: `FBX ${r.stats.version} · ${r.stats.bones} xương · ${r.stats.meshes} mesh · ${fmtBytes(r.bytes.length)}` }, { level: back.animations.length === clips.length ? 'pass' : 'fail', msg: `Đọc lại: ${back.animations.map(a => a.name + ' ' + a.duration.toFixed(2) + 's').join(', ')}` }]);
    } catch (e) { J.fail(e); throw e; } });
  // ===== sync 4 sources =====
  const renderRef = () => { const r = U.ref; $('#refLock').textContent = r ? (U.locked ? '🔒 Đã khoá' : '🔓 Đang mở') : '—'; $('#refLock').className = 'pill ' + (r ? (U.locked ? 'ok' : 'warn') : 'off'); $('#refToggle').textContent = U.locked ? 'Mở khoá' : 'Khoá lại';
    $('#refInfo').textContent = r ? `${r.name} · ${r.bones} xương · SHA-256 ${r.sha.slice(0, 16)}… · ${new Date(r.t).toLocaleString()}` : 'Chưa đặt file chuẩn (FBX/GLB Mixamo đã skin)'; };
  const renderSlot = k => { const s = U.slots[k]; $('#slot_' + k).textContent = s ? `${s.name} · ${s.info.meshes} mesh, ${s.info.tris.toLocaleString()} tam giác · ${s.info.rigged ? `rig ${s.info.bones} xương (${s.info.mapped} map, ${s.info.mixamoNames} tên Mixamo)` : 'CHƯA RIG → sẽ auto-rig'} · ${s.info.clips.length} clip` : '—'; };
  restoreRef().then(renderRef);
  $('#syncRef').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await setRef(f.name, await f.arrayBuffer()); renderRef(); toast('Đã đặt & khoá file Mixamo chuẩn', 'ok'); } catch (err) { toast(err.message, 'err'); } };
  T('#refToggle', async () => { if (!U.ref) return; if (U.locked) { if (await confirmBox('Mở khoá file Mixamo chuẩn?', '<p>Khi mở khoá bạn có thể thay file chuẩn khác. Bản đang lưu vẫn không bị sửa nội dung.</p>')) await setLocked(false); } else await setLocked(true); renderRef(); });
  $$('#sec-sync input[data-slot]').forEach(inp => inp.onchange = async e => { const f = e.target.files[0]; const k = inp.dataset.slot; e.target.value = ''; if (!f) return; const J = job('Nạp ' + KINDS[k]); try { await setSlot(k, f.name, await f.arrayBuffer()); renderSlot(k); J.done(); } catch (err) { J.fail(err); toast(err.message, 'err'); } });
  $$('#sec-sync [data-clear]').forEach(b => b.onclick = () => { clearSlot(b.dataset.clear); renderSlot(b.dataset.clear); });
  T('#syncSamples', async () => { const J = job('Nạp mẫu kiểm thử'); try { const get = async p => (await fetch('samples/' + p)).arrayBuffer();
      if (!U.ref) await setRef('hoathuong_xuongrig_mixamo.fbx', await get('hoathuong_xuongrig_mixamo.fbx')); else toast('Giữ file Mixamo chuẩn đang khoá: ' + U.ref.name);
      J.set(0.3); await setSlot('tripo', 'tripo_walk.fbx', await get('tripo_walk.fbx')); J.set(0.5); await setSlot('meshy', 'meshy_lhx.glb', await get('meshy_lhx.glb')); J.set(0.8);
      await setSlot('hunyuan', 'unrigged_mesh_for_hunyuan_slot.glb', await get('unrigged_mesh_for_hunyuan_slot.glb')); renderRef(); Object.keys(U.slots).forEach(renderSlot); J.done(); } catch (e) { J.fail(e); throw e; } });
  T('#syncRun', async () => { const J = job('Đồng bộ 4 nguồn'); try {
      const r = await syncAll({ meshes: $('#syncMesh').checked, anims: $('#syncAnim').checked, body: $('#syncBody').value, fit: $('#syncFit').checked, fps: S.fps }, (p, m) => J.set(p, m));
      const old = S.model; applyResult(); history.clear();
      $('#syncVariants').innerHTML = Object.entries(r.variants).map(([k, ms]) => `<label><input type="checkbox" data-var="${k}" checked> ${KINDS[k]} (${ms.length})</label>`).join('');
      $$('#syncVariants [data-var]').forEach(c => c.onchange = () => showVariant(c.dataset.var, c.checked));
      J.done(`${r.clips.length} clip`); await showReport('Đồng bộ 4 nguồn → khung Mixamo chuẩn', U.report);
    } catch (e) { J.fail(e); throw e; } });
  T('#syncVerify', async () => { const v = await verifyRef(); const R = S.model?.lockedSkeleton ? await compareToRef(S.model) : [{ level: v.ok ? 'pass' : 'fail', msg: v.msg }]; await showReport('Kiểm tra khoá Mixamo chuẩn', R); });
  T('#syncGlb', async () => { const M = needModel(); if (!M.lockedSkeleton) throw new Error('Chạy "Đồng bộ → 1 file" trước'); toRest(M.bones); download(await exportGLB(M.root, modelClips(), { binary: true, mixamoColon: true }), M.name.replace(/[^\w\-]+/g, '_') + '.glb'); applyTime(); });
  T('#syncFbx', async () => { const M = needModel(); if (!M.lockedSkeleton) throw new Error('Chạy "Đồng bộ → 1 file" trước'); const J = job('Xuất FBX đồng bộ'); try {
      toRest(M.bones); const r = await writeFBX(M, modelClips(), { fps: S.fps, mixamoColon: true, comment: 'Mixamo ref SHA-256 ' + U.ref.sha }); applyTime();
      // verify: re-read the FBX and compare its skeleton with the locked Mixamo file
      const back = await parseFile('check.fbx', r.bytes.buffer.slice(0)); const chk = await compareToRef(analyze(back.root, 'check', 'fbx'));
      chk.unshift({ level: 'pass', msg: `FBX: ${r.stats.bones} xương, ${r.stats.meshes} mesh, ${r.stats.textures} texture, ${r.stats.clips} clip, ${fmtBytes(r.bytes.length)}; đọc lại được ${back.animations.length} clip` });
      download(r.bytes, M.name.replace(/[^\w\-]+/g, '_') + '.fbx'); J.done(); await showReport('Kiểm tra FBX vừa xuất so với Mixamo chuẩn', chk);
    } catch (e) { J.fail(e); throw e; } });
  // log
  T('#logClear', () => $('#logBox').innerHTML = ''); T('#logSave', () => download(logText(), 'tripo-studio-log.txt', 'text/plain'));
  T('#reportSave', () => { if (!S.report) throw new Error('Chưa có báo cáo — chạy Kiểm tra xương/anim'); download(JSON.stringify(S.report, null, 2), 'report.json', 'application/json'); });
  // shortcuts
  window.addEventListener('keydown', e => {
    if (e.target.matches('input,textarea,select')) return; const k = e.key.toLowerCase(); const c = e.ctrlKey || e.metaKey;
    if (c && k === 'z') { e.preventDefault(); e.shiftKey ? history.redo() : history.undo(); }
    else if (c && k === 'y') { e.preventDefault(); history.redo(); }
    else if (c && k === 's') { e.preventDefault(); saveProject(); }
    else if (k === ' ') { e.preventDefault(); $('#tlPlay').click(); }
    else if (k === 'arrowleft') step(-1); else if (k === 'arrowright') step(1);
    else if ('qwer'.includes(k) && k.length === 1) $(`#viewTools [data-t="${{ q: 'select', w: 'translate', e: 'rotate', r: 'scale' }[k]}"]`).click();
    else if (k === 'f') frame(); else if (k === 'k') $('#kAdd').click(); else if (k === 'delete') $('#kDel').click();
    else if (/^[1-7]$/.test(k)) { const sel = $('#dispMode'); sel.selectedIndex = +k - 1; setDisplayMode(sel.value); }
    else if (k === 'h' || k === '?') modal('Phím tắt', `<table class="report">${[['Space', 'Play/Pause'], ['←/→', 'Frame trước/sau'], ['Ctrl+Z / Ctrl+Y', 'Hoàn tác / Làm lại'], ['Ctrl+S', 'Lưu dự án'], ['Q W E R', 'Chọn / Di chuyển / Xoay / Tỉ lệ'], ['F', 'Focus'], ['K', 'Thêm key cho xương chọn'], ['Delete', 'Xoá key tại frame'], ['1–7', 'Chế độ hiển thị'], ['Alt+click / Shift+click timeline', 'Đặt In / Out'], ['H', 'Bảng này']].map(r => `<tr><td><b>${r[0]}</b></td><td>${r[1]}</td></tr>`).join('')}</table>`);
  });
  window.addEventListener('beforeunload', e => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
}

// ================= Boot =================
initViewport(); V.frameHooks.push(frameHook); wire(); emit('history');
renderClips(); renderBoneTree(); drawTimeline(); fillSockets();
log('TRIPO 3D Studio sẵn sàng. Kéo thả model hoặc Import. Nhấn H để xem phím tắt.', 'o');
checkBackend().then(() => aiStatus()); offerRecovery();
window.__ts = { S, V, A, openBuffer, doExport, retarget, autoRig, validateRig, analyzeClip, history, BE, runLab, runOne, fixLab, LAB, TESTS, buildState, STATES, addClip, selectClip, measureClip, parseFile, analyze, SR, suggestMarkers, createRigFromMarkers, poseTest, importRemapSource, retargetAll, fixRemapped, drawGraph, AG, runAutoGen, importAutoGenSource, applyTweaksToLast, normalizeSource, redefineRestPose, footLockClip, loadBmapPreset, detectMap, writeBVH };
